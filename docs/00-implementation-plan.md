# ZOOBI — Implementation Plan

Owner: ZOOBI founding team. Status: executing.
Last updated: 2026-12-09.

## 1. What ZOOBI is

ZOOBI is payment infrastructure for Nepali businesses: accept money, see it clearly,
move it out, and do it through one API and one dashboard.

Positioning line: **Money moves. Brain stays smooth.**

We are not a wallet and not a bank. ZOOBI is an orchestration layer over licensed
payment providers. Money settles from the provider to the merchant's own bank account.
ZOOBI does not custody customer funds. That single decision shapes the product, the
ledger, and the licensing path (see `05-regulatory-checklist.md`).

## 2. Constraints that decide the architecture

| Constraint | Consequence |
|---|---|
| Base44 cannot host a JS application from a backend function (CSP `script-src 'none'`) | Front end is static, deployed to GitHub Pages |
| Nepal providers require merchant onboarding before API keys exist | Every provider adapter ships with a sandbox path and a hard "not enabled" state for live |
| ZOOBI holds no funds | Ledger models provider receivable → merchant settlement, no platform float |
| Regulatory licensing is not a coding task | Live mode is gated by an explicit platform flag, off by default |
| Must be verifiable, not a mockup | Real PostgreSQL, real migrations, real tests, real HTTP |

## 3. Stack decisions

- **API**: Node 24, Express 5, PostgreSQL 16, `pg`. ESM JavaScript with JSDoc types and
  runtime validation at every boundary. Chosen over Next.js server routes because the
  API must be deployable independently of the static front end and testable in CI
  without a browser build.
- **Front end**: hand-written HTML, CSS and ES modules. No framework, no build step.
  This keeps the marketing site fast, keeps the dashboard dependency-free, and makes
  static hosting trivially reliable. The dashboard is a hash-routed SPA inside
  `web/app/`; marketing pages are real documents for SEO.
- **Money**: integer minor units (paisa) everywhere. No floating point touches an amount.
- **Ledger**: append-only double-entry. Balances are always derived, never stored.
- **Secrets**: API keys and provider credentials are stored hashed (API keys) or
  envelope-encrypted (provider credentials), never in plaintext, never in the front end.
- **Auth**: email + password (scrypt), JWT access tokens, rotating refresh tokens,
  optional TOTP MFA, RBAC on every route, tenant scoping enforced in SQL.

## 4. Phase plan

Each phase ends with: tests run, bugs fixed, features documented, dependencies listed,
roadmap updated.

### Phase 1 — Research and company strategy ✅
Market research on eSewa, Khalti, Fonepay, ConnectIPS, bank card gateways, NRB licensing,
merchant and developer pain points, competitor pricing. Output: `01-market-research.md`,
`02-business-model-pricing.md`, `05-regulatory-checklist.md`.

### Phase 2 — Brand identity and design system ✅
Logo system (primary, horizontal, icon, app icon, favicon, mono, light, dark, social),
colour and type tokens, component library, motion rules. Output: `web/assets/brand/*`,
`web/assets/css/zoobi.css`, `docs/09-brand-system.md`.

### Phase 3 — Marketing website ✅
Home, Products, Payments, Payouts, Payment Links, Developers, Pricing, About, Contact,
Security, Docs, Status, Terms, Privacy. Claims restricted to what is actually built or
explicitly sandbox.

### Phase 4 — Auth and merchant onboarding ✅
Signup, email/phone verification records, profile, account type, KYC submission,
settlement account verification, compliance review queue. Sandbox access on signup;
live access only after approval.

### Phase 5 — Merchant dashboard ✅
Overview, Payments, Transactions, Payment Links, QR, Customers, Payouts, Beneficiaries,
Refunds, Settlements, Reconciliation, Reports, API Keys, Webhooks, Team, Settings, Help.
Real API data; CSV export; date filters; pagination; mobile layout.

### Phase 6 — Database and financial ledger ✅
27 tables, foreign keys, indexes, unique constraints, migrations, RLS policies,
append-only ledger with balance invariants enforced in a single SQL transaction.

### Phase 7 — Sandbox payment infrastructure ✅
Adapter interface, sandbox provider that behaves like a real one (initiate, redirect,
callback, lookup, failure modes, duplicate callbacks, timeouts), signature verification,
idempotency, retry-safe callbacks.

### Phase 8 — First authorised Nepal integration ✅ (code) / ⛔ (live keys)
Khalti KPG-2 and eSewa ePay v2 implemented against their published specs, including
signature generation and server-side lookup verification. Live mode requires merchant
credentials from Khalti/eSewa, which only the business can obtain.

### Phase 9 — Payment links and hosted checkout ✅
Link creation, expiry, share targets, mobile-first checkout, success and failure states,
receipts, provider handoff.

### Phase 10 — Developer APIs and webhooks ✅
REST API, versioned path, API key auth, sandbox/live key separation, HMAC-SHA256 signed
webhooks with timestamp and replay window, delivery log, retries with backoff, request
logs, rate limits, API reference.

### Phase 11 — Payout infrastructure 🟡 sandbox
Beneficiary management, single and bulk payouts, approval workflow, statuses, history,
failure handling. Live bank/wallet payouts need a payout partner; the module refuses to
run live without one.

### Phase 12 — Admin and compliance ✅
Super-admin console, KYC queue, merchant suspension, fee management, payout approvals,
risk events, audit log on every sensitive action, RBAC.

### Phase 13 — Testing and security review ✅
Automated tests across auth, isolation, idempotency, refunds, payouts, ledger, webhooks,
RBAC. Security review documented in `04-security-compliance.md`.

### Phase 14 — Production deployment preparation 🟡
Static site deployable and deployed. API containerised config, env matrix, migration
runner, backups, monitoring hooks. Live-money cutover blocked on provider contracts,
NRB position and legal review.

### Phase 15 — Merchant pilot and launch ⛔ blocked
Requires: signed provider agreements, merchant KYC operations staffed, legal sign-off.
Not a software task.

## 5. Definition of done for this build

- `npm test` passes against real PostgreSQL.
- The API boots, migrates, seeds and serves every documented endpoint.
- The static site loads every page with no console errors and no broken links.
- No page claims a capability that the code does not have.
- Every number on a dashboard traces to a database row or is labelled demo.
