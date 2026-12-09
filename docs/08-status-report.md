# Status report

Date: 9 December 2026. This is the honest state of the build.

## 1. What works, verified

Verified means: exercised by the automated test suite against real PostgreSQL, or
rendered and driven in a real browser against the running API.

**Backend**
- PostgreSQL schema: 30 tables, foreign keys, unique and partial indexes, triggers.
- Double-entry ledger: append-only (trigger-enforced), balanced (checked before every
  insert), derived balances, idempotent posting.
- Authentication: scrypt passwords, JWT access tokens, rotating refresh tokens,
  TOTP two-factor, session revocation, per-endpoint rate limits.
- Tenant isolation: membership check, SQL scoping, and PostgreSQL row-level security
  verified by a direct SQL attempt from a different tenant context.
- Payments: order → provider → server-side verification → capture, with fee, net,
  ledger, audit and webhook all in one transaction.
- Idempotency: repeated verify does not double-capture; repeated idempotency key
  returns the original payment.
- Refunds: partial and full, over-refund refused with the refundable amount, manual
  completion path for providers without a refund API.
- Settlements: grouped per provider, net of refunds, in-transit then settled, with
  the ledger discharging the merchant liability.
- Webhooks: HMAC-SHA256 signature with timestamp tolerance, exponential backoff,
  delivery log, dead-letter.
- Payouts: beneficiaries, approval threshold, sandbox execution, insufficient-balance
  guard, single debit.
- Admin: merchant approval flips `live_enabled`, KYC review queue, suspension revokes
  keys, audit log on every sensitive action, global ledger integrity endpoint.
- RBAC: six roles with an explicit permission matrix, enforced per route.
- CSV export of real transaction rows.

**Front end (all pages render; no console errors)**
- Marketing site: 15 pages, consistent brand, honest capability table.
- Merchant dashboard: 22 sections, live data from the API, charts, filters, detail
  modals, refund flow, payout flow, key and webhook creation, team roles, KYC form.
- Hosted checkout: real payment loaded from the API, sandbox completion.
- Payment link page: branded, mobile-first, real order creation.
- Admin console: overview, merchants, KYC, payouts, risk, integrity, audit, settings.
- Demo workspace: when no API is configured the dashboard runs read-only on clearly
  labelled sample data and refuses writes.

**Tests:** 49 passing, 0 failing (`cd server && npm test`).

## 2. What is sandbox only

| Capability | Sandbox behaviour |
|---|---|
| Card / wallet payment | Deterministic capture or decline, no money |
| Refunds | Processed instantly against the ledger |
| Payouts | Moves test funds from a sandbox wallet |
| Settlement | Real records and ledger entries, no bank transfer |
| QR | Not generated at all (no provider) |

Every sandbox record carries `mode: 'sandbox'`, and the UI labels it.

## 3. What is connected to real providers

**Code, not credentials.** The Khalti KPG-2 and eSewa ePay v2 adapters are implemented
from each provider's published specification: initiation, redirect or signed form,
server-side lookup, status mapping. They will work when a merchant supplies their own
credentials through Settings → Providers.

No live provider call has been made from this environment, because no merchant
credentials exist here and live mode is switched off.

## 4. What requires approval or a partnership

| Item | Blocker |
|---|---|
| Live Khalti / eSewa | Merchant account and credentials from the provider |
| Fonepay | Signed agreement + DV secret; adapter is a documented stub |
| ConnectIPS | NCHL institutional onboarding via a bank |
| Card payments | Bank acquiring agreement + PCI-DSS scope |
| Live payouts | Payout partner agreement + legal position |
| Live mode at all | `LIVE_MODE_ENABLED` + platform setting + verified merchant |
| NRB position | Written legal opinion on the orchestration model |

## 5. What is incomplete

- **Invoices and subscriptions:** schema and dashboard sections exist; creation and
  recurring charging are not implemented. Recurring needs provider support that does
  not publicly exist on these rails.
- **SDKs:** none published. Advertising a JS/PHP/Python SDK that does not exist would
  be a lie, so the docs say so and point at REST.
- **QR:** no provider, so no QR. The page shows the specification, not a fake code.
- **Bulk payouts:** the batch table exists; the upload and dispatch flow is not built.
- **Fraud detection:** a velocity flag and a risk event table exist; there is no rules
  engine or scoring model.
- **Notifications:** records are written for account approval; email and SMS delivery
  are not wired.
- **File uploads for KYC:** the document table and API exist; there is no upload
  endpoint, so documents are stored as references only.
- **Operational tooling:** no log aggregation, alerting, backup drill or runbook yet.
- **Team invite acceptance:** invites are created with a token; the accept flow is not
  built.

## 6. Required before accepting real customer money

Non-negotiable, in order:

1. **A written legal opinion** on whether the orchestration model needs an NRB licence,
   and who is the merchant of record.
2. **A signed provider agreement** that explicitly permits ZOOBI's role, with
   settlement going to the merchant's own bank account.
3. **A KYC/AML policy owned by a named compliance officer**, with staffing for the
   review queue and a sanctions screening tool.
4. **A penetration test** and remediation of anything it finds.
5. **Backups, restore drill, monitoring and an incident response runbook.**
6. **Reviewed terms of service and privacy policy** (both are drafts today).
7. **A real payout partner** before enabling payouts, or the module stays off.
8. **Live mode enabled deliberately**, after the above, by two people.

## 7. Deliberate design decisions worth defending

- **No custody.** Settlement goes provider → merchant bank. It removes an entire class
  of licensing and reconciliation risk, and it is why the dashboard shows money in
  transit rather than a spendable balance.
- **Paisa integers.** No float ever touches an amount.
- **Append-only ledger with a trigger.** A bug cannot rewrite history.
- **Refuse instead of simulate.** Unimplemented providers and unpartnered payouts
  return a structured error with the requirement list.
- **Adapters declare capabilities.** A rail that cannot refund says so, and the refund
  service records a manual path rather than pretending.

## 8. How to run it

```bash
cd server && npm install
cp .env.example .env        # set DATABASE_URL, JWT_SECRET, APP_ENCRYPTION_KEY
npm run migrate && npm run seed && npm start

cd ../web && python3 -m http.server 8080
# http://localhost:8080  →  dashboard auto-detects the API on :4000
```

Seed prints a merchant login, an admin login and a test API key.
