# API reference (summary)

The full, navigable reference is `web/docs.html`. This file is the machine-readable
summary for reviewers and for the repository.

Base URL: `https://<your-host>/api/v1`
Auth: `Authorization: Bearer sk_test_…` or `sk_live_…`
Amounts: integer **paisa**. `150000` = Rs 1,500.00.
Errors: `{ "error": { "code", "message", "details?" } }`

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/me` | Key and merchant identity |
| GET | `/providers` | Every rail with real status and capabilities |
| GET | `/balance` | Pending (in transit) and sandbox wallet |
| POST | `/orders` | Create an order |
| GET | `/orders/:id` | Fetch an order |
| POST | `/payments` | Start a payment, returns redirect |
| GET | `/payments/:id` | Payment state |
| POST | `/payments/:id/verify` | Force server-side verification (idempotent) |
| GET | `/transactions` | Paginated transaction list |
| POST | `/refunds` | Partial or full refund |
| POST | `/payment-links` | Create a shareable link |
| GET | `/payment-links/:id` | Link state |
| POST | `/payouts` | Create a payout instruction |

## Dashboard API (JWT + `x-merchant-id`)

`/api/merchants/:id/` plus: `dashboard`, `balance`, `orders`, `payments`,
`payments/:pid`, `payments/:pid/verify`, `payments/:pid/refunds`, `refunds`,
`refunds/:id/process`, `payment-links`, `customers`, `beneficiaries`, `payouts`,
`payouts/:id/approve`, `payouts/:id/process`, `sandbox/topup`, `settlements`,
`settlements/run`, `reconciliation`, `ledger`, `reports/transactions.csv`, `api-keys`,
`webhooks`, `webhooks/events`, `team`, `team/invite`, `kyc`, `audit-logs`, `providers`.

## Admin API

`/api/admin/` plus: `overview`, `merchants`, `merchants/:id`, `merchants/:id/approve`,
`merchants/:id/reject`, `merchants/:id/suspend`, `merchants/:id/reactivate`, `kyc`,
`kyc/:id/review`, `payouts`, `payouts/:id/approve`, `audit-logs`, `risk-events`,
`risk-events/:id/resolve`, `integrity`, `settings`, `settings/:key`, `providers`,
`support-tickets`.

## Public API (no auth, for checkout)

`/api/public/` plus: `config`, `links/:code`, `links/:code/pay`, `payments/:id`,
`payments/:id/complete` (sandbox only), `payments/:id/verify`, `webhooks/:provider`,
`providers`, `support`.

## Idempotency

Send `Idempotency-Key` on any POST that creates money movement. Same key returns the
original object. Keys are scoped per merchant and per endpoint.

## Webhooks

`ZOOBI-Signature: t=<unix>,v1=<hex hmac-sha256 of "t.rawBody">`. Reject older than
300 seconds. Events: `payment.captured`, `refund.processed`, `payout.completed`,
`settlement.settled`.
