# Security and compliance

This document describes what is implemented, how it was verified, and what is still
outstanding. It is written for a technical reviewer, not for marketing.

## 1. Threat model

| Actor | Capability assumed | Primary control |
|---|---|---|
| Anonymous internet | Can call any public endpoint | Rate limits, no enumeration of ids, public endpoints expose one object per known id |
| Authenticated merchant | Valid JWT for their own workspace | Membership check + RLS + role permissions |
| Malicious merchant | Valid JWT, tries another tenant's ids | `requireMerchant` 403, SQL scoping, RLS test |
| Leaked API key | Can act as one merchant | Hashed storage, revocable, mode-scoped, rate limited, last-used timestamp |
| Compromised provider callback | Can POST a forged "success" | Never trusted: server-side lookup is the only path to capture |
| Platform insider | Database access | Audit log on sensitive actions, append-only ledger, no direct balance writes |
| Leaked database dump | Reads all rows | Passwords are scrypt, API keys are hashes, provider credentials AES-256-GCM |

## 2. Authentication and sessions

- **Passwords:** scrypt, N=16384, r=8, p=1, 64-byte key, 16-byte random salt,
  stored as `scrypt$N$r$p$salt$hash`. Verified with `timingSafeEqual`.
- **Password policy:** minimum 10 characters, at least one lowercase and one
  uppercase-or-digit. Enforced server-side, not in the browser only.
- **Access tokens:** HS256 JWT, 30-minute TTL, `iss: zoobi`, verified signature and
  expiry on every request. A tampered token is rejected (tested).
- **Refresh tokens:** 32 random bytes, stored as SHA-256 hash, 30-day TTL, rotated on
  every use, and the old one is revoked. Replay of a used refresh token returns 401
  (tested).
- **TOTP:** optional, RFC 6238, SHA-1, 6 digits, 30-second step, ±1 step window.
  Enforced at login: a correct password without a code returns `mfa_required`
  (tested).
- **Sessions:** listed per user, individually revocable.
- **Rate limits:** login 20/min, signup 10/min, public 120/min, API 300/min,
  general 240/min, each in its own bucket (namespacing was a real bug found in
  testing).

## 3. Authorisation

Three independent layers, because one is never enough for money:

1. **Route middleware.** `requireUser` → `requireMerchant` (membership row must exist
   and be active) → `requirePermission(action)`.
2. **Role matrix.** viewer 1 < support 2 < developer 3 < finance 4 < admin 5 < owner 6.
   Writing payments needs developer, moving money out needs finance, keys need
   developer, team and settings need admin, ownership transfer needs owner.
3. **Row-level security.** PostgreSQL policies on every tenant table compare
   `merchant_id` to `current_setting('app.merchant_id')`. The API sets that per
   transaction with `set_config(..., true)` so it cannot leak across pooled
   connections.

Verification: a test connects as the non-owner `zoobi_app` role, sets a different
merchant context, and asserts zero rows are visible. Another test asserts a merchant
gets 403 when sending another tenant's id in the header.

## 4. Secrets

| Secret | Storage |
|---|---|
| User password | scrypt hash |
| API key | SHA-256 hash, prefix stored for display |
| Refresh token | SHA-256 hash |
| Provider credentials | AES-256-GCM, key derived from `APP_ENCRYPTION_KEY` via SHA-256 |
| Webhook signing secret | AES-256-GCM, same envelope |
| JWT signing key | environment only |

The encryption envelope is `v1.<iv>.<tag>.<ciphertext>`, all base64url. Decryption
fails closed on a wrong key. No secret is returned by any endpoint after creation;
API keys and webhook secrets are shown exactly once.

Never stored: card numbers, CVV, wallet PINs, OTPs.

## 5. Money integrity

- Append-only ledger, enforced by a trigger that raises on UPDATE or DELETE
  (tested with both).
- `postTransaction` refuses to write unless debits equal credits, and refuses
  non-positive or non-integer amounts.
- Balances are derived from entries by a view. There is no balance column to corrupt.
- Capture, refund and settlement each post their ledger entry inside the same
  transaction as the status change, so a crash cannot leave money moved but unrecorded.
- The admin console exposes an integrity check that re-sums every transaction; the
  test suite asserts it is balanced after the full flow.

## 6. Webhooks

- Signature: `ZOOBI-Signature: t=<unix>,v1=<hex HMAC-SHA256 of "t.rawBody">`.
- Receivers must reject `|now − t| > 300s`. Tested: stale header rejected, tampered
  body rejected, correct body accepted.
- Delivery uses exponential backoff (`2^attempt × 15s`, capped at 1 hour) up to
  `WEBHOOK_MAX_ATTEMPTS`, then marks `dead`. Every attempt records status code and
  error.
- Endpoint URLs must be HTTPS, except localhost for development.

## 7. Transport and headers

- HTTPS everywhere in production (TLS terminated at the host).
- `x-content-type-options: nosniff`, `referrer-policy: strict-origin-when-cross-origin`,
  `x-frame-options: DENY`, restrictive `permissions-policy`.
- CORS is an allowlist: the configured web origin, localhost for development, and
  `*.github.io` for the static deployment. Credentials are not used cross-origin;
  tokens travel in the `Authorization` header.
- JSON body limit 1 MB; malformed JSON returns a structured 400.

## 8. What is verified by the test suite

49 tests, run against real PostgreSQL:

- authentication: weak password, bad email, duplicate signup, wrong password, token
  tampering, refresh rotation and replay, email verification single-use, TOTP
  enforcement
- tenant isolation: cross-tenant read 404, wrong tenant header 403, RLS at SQL level
- payments: full lifecycle, ledger balance after capture, duplicate verify does not
  double-post, idempotency key reuse, decline path posts nothing, unimplemented
  provider refused, live mode refused on unverified account
- refunds: partial, over-refund refused with the refundable amount, idempotent
  repeat, full refund status, ledger reflects fee that is not refunded
- API keys: missing/invalid rejected, test key works, live key blocked before
  verification, revocation takes effect
- webhooks: signed delivery verified by a real HTTP receiver, tampered body rejected,
  stale timestamp rejected
- payouts: live refused, insufficient wallet refused, sandbox payout completes and
  debits once, repeat processing does not double-debit
- settlements: run, settle, pending balance cleared, reconciliation reflects it
- ledger: global integrity balanced, entries immutable, CSV export real
- admin: merchant cannot reach admin API, KYC approval flips live_enabled, live key
  still gated by the platform flag, audit row written
- RBAC: viewer can read, cannot write payments or manage keys

## 9. Outstanding security work

| Item | Why it matters | Owner |
|---|---|---|
| Penetration test | Independent verification | External, pre-launch |
| Secret rotation runbook | Key compromise response | Engineering |
| Backup + restore drill | Data loss | Engineering |
| Log aggregation and alerting | Detection | Engineering |
| Fraud rules beyond velocity | Loss prevention | Risk |
| Data retention schedule | Legal | Compliance |
| Incident response policy | Regulatory expectation | Compliance |

## 10. Compliance position

ZOOBI does **not** claim: a PSP licence, PCI-DSS certification, ISO 27001, or NRB
approval. It is software that orchestrates licensed providers and holds no customer
funds. Whether that model needs authorisation at scale is an open legal question, and
it is treated as a launch blocker rather than an afterthought. See
`05-regulatory-checklist.md`.
