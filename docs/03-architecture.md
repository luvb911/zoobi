# Architecture

## 1. Shape

```
Browser ──────────────► Static front end (GitHub Pages / any CDN)
  │                       marketing · dashboard · admin · checkout · pay
  │  HTTPS, JSON, Bearer JWT or API key
  ▼
ZOOBI API (Node + Express)
  ├── /api/auth            sessions, TOTP
  ├── /api/merchants/:id   dashboard surface (JWT + membership + role)
  ├── /api/v1              public API (API key, idempotent)
  ├── /api/public          checkout, payment links, provider callbacks
  └── /api/admin           platform console (admin only)
  │
  ├── Domain services      orders · payments · refunds · payouts · settlements
  ├── Ledger               append-only double entry, balances derived
  ├── Provider adapters    sandbox · khalti · esewa · (fonepay, connectips stubs)
  └── Workers              webhook delivery · settlement finalisation
  │
  ▼
PostgreSQL 16  (row-level security, triggers, 30 tables)
```

## 2. Why this shape

**Static front end.** The dashboard has no server-rendered state that matters, and a
static bundle deploys anywhere, loads instantly on a Nepali mobile connection, and
cannot leak secrets because there are none in it. The API is the only trust boundary.

**One API, four surfaces.** The dashboard, the public API, checkout and the admin
console are the same domain services behind different authentication. That is why a
payment taken by a payment link and a payment taken through the API produce
byte-identical ledger entries.

**Adapters, not conditionals.** Each provider is an object with declared capabilities.
`khalti.capabilities.refunds === false`, so the refund service records a manual
completion path instead of calling a method that does not exist.

## 3. Money flow

```
Customer pays
   │
   ├─► provider.initiatePayment()        → redirect / signed form
   │
   ├─► provider.verifyPayment()          ← server-side lookup, never a redirect
   │
   └─► capturePayment()  [one SQL transaction]
         ├── lock payment row FOR UPDATE
         ├── guard: already captured? return
         ├── guard: provider amount matches order?
         ├── update payment (status, fee, net, captured_at)
         ├── post ledger transaction (balanced, idempotent)
         ├── insert platform_fees row
         ├── mark order paid, bump payment link counter
         ├── write audit log
         └── enqueue webhook events
```

Settlement is separate and later:

```
runSettlement()   → group unsettled captures per provider, net out refunds
                  → settlement row: in_transit, expected +48h
settleDueSettlements()
                  → post ledger (extinguish receivable, discharge liability, record fee cash)
                  → settlement row: settled, bank reference
                  → webhook settlement.settled
```

## 4. Data model highlights

- 30 tables, all foreign keys declared, all tenant tables indexed on `merchant_id`.
- Money columns are `bigint` minor units with `check (amount_minor > 0)`.
- `ledger_entries` has a `before update or delete` trigger that raises, so history
  cannot be rewritten even by a bug.
- `ledger_balances` is a view, not a table. Balances cannot drift because they are
  never stored.
- Unique partial indexes give idempotency for free: `payments (merchant_id,
  idempotency_key) where idempotency_key is not null`.

## 5. Concurrency

Every money mutation opens a transaction, takes `SELECT … FOR UPDATE` on the row it
is about to change, re-checks the state inside the lock, then writes. Two simultaneous
callbacks for the same payment serialise: the first captures, the second sees
`status = 'captured'` and returns the existing record without posting.

Ledger idempotency is a second line of defence: `capture:{paymentId}` as a unique
key on `ledger_transactions` means even a logic error cannot double-post.

## 6. Failure behaviour

| Failure | Behaviour |
|---|---|
| Provider unreachable | Payment marked failed with a reason, attempt logged with latency, `502` returned |
| Provider accepts but never confirms | Payment stays `pending`; verify endpoint and webhook retries resolve it |
| Duplicate callback | Idempotent capture; no second ledger entry |
| Webhook receiver down | Exponential backoff, then `dead`; visible in the dashboard |
| Database error mid-capture | Whole transaction rolls back; nothing partially applied |
| Amount mismatch from provider | Payment failed with `amount_mismatch`; no ledger entry |

## 7. Scaling path

The current shape runs in one process with in-process workers. To scale:

1. Move workers to a separate process (`dispatchDueWebhooks`, `settleDueSettlements`
   are already pure functions over the database).
2. Add read replicas for reporting queries; reporting is already isolated in
   `dashboardSummary` and `transactionsList`.
3. Replace the in-memory rate limiter with Redis when running more than one API node.
4. Partition `ledger_entries` by month once it exceeds tens of millions of rows.

None of that requires changing the domain layer, which is the point of keeping
financial logic out of the request handlers.
