# ZOOBI

Payment infrastructure, born in Nepal. **Money moves. Brain stays smooth.**

This repository is the ZOOBI platform: marketing site, merchant dashboard, developer
portal, super-admin console, hosted checkout, and the payment API that sits behind them.

## Layout

```
web/                Static front end (no build step). Deployable to any static host.
  index.html        Marketing site entry
  app/              Merchant dashboard, admin console, checkout, payment pages
  assets/brand/     Logo system (SVG)
server/             REST API: Node + Express + PostgreSQL
  db/migrations/    SQL schema, indexes, constraints, RLS
  src/              Application source
  test/             Automated tests (real PostgreSQL, not mocks)
docs/               Research, business model, architecture, security, API, roadmap
```

## Run it locally

```bash
cd server
npm install
cp .env.example .env          # then edit
npm run migrate               # create schema
npm run seed                  # demo merchant + sandbox data
npm start                     # http://localhost:4000
```

Serve the front end:

```bash
cd web && python3 -m http.server 8080
# open http://localhost:8080
```

Point the front end at your API with `web/assets/js/config.js` (`ZOOBI_CONFIG.apiBase`).
Without an API the dashboard runs in **Demo workspace** mode, clearly labelled, using
locally generated sandbox records. It never presents demo numbers as real money.

## Tests

```bash
cd server && npm test
```

Tests spin up a real PostgreSQL instance, run the migrations, and exercise auth,
merchant isolation, idempotency, refunds, payouts, webhook signatures and ledger
invariants.

## What is real and what is not

See `docs/08-status-report.md`. Short version: the ledger, API, auth, webhooks,
idempotency and refunds are real working software. Live money movement needs a
licensed provider relationship and, where applicable, NRB authorisation. Nothing in
this repository pretends otherwise.
