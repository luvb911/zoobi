# Business model and pricing

## 1. What ZOOBI sells

Three layers, deliberately separable:

1. **Orchestration** — one API and one dashboard over multiple Nepali rails.
   Charged as a platform fee on captured volume.
2. **Tooling** — payment links, checkout, settlements, reconciliation, reporting,
   team roles. Included in the platform fee; the point is to make the fee easy to
   justify.
3. **Payout workflow** — beneficiary management and approvals. Free to run in
   sandbox; monetisable only when a payout partner exists (a per-transfer fee shared
   with the partner).

## 2. Revenue streams, ranked by how soon they can exist

| Stream | Prerequisite | Realistic timing |
|---|---|---|
| Platform fee on captured volume | Verified merchants + a live provider | First revenue |
| Monthly plan for advanced features | Enough merchants to segment | After ~50 active merchants |
| Payout fee | Payout partner agreement | Blocked on partnership |
| Enterprise contracts | Reference customers | After a pilot |
| API usage tiers | Volume that stresses infrastructure | Later |

## 3. Unit economics

The arithmetic that matters. For a captured payment of gross **G** at a ZOOBI fee of
**z** basis points and a provider fee of **p** basis points:

- ZOOBI revenue = G × z / 10000
- Provider cost = G × p / 10000 (passed to the merchant, not absorbed by ZOOBI)
- Merchant receives = G − provider fee − ZOOBI fee

Because the provider fee is passed through, ZOOBI's gross margin on the platform fee
is close to 100% minus infrastructure. That is the structural reason this model works
at small volume: the marginal cost of one more merchant is a database row, not a
licence.

**Illustrative at 2% platform fee:**

| Monthly captured volume | ZOOBI revenue | Rough monthly infra | Contribution |
|---|---|---|---|
| Rs 5,00,000 | Rs 10,000 | Rs 3,000–8,000 | Break-even |
| Rs 50,00,000 | Rs 1,00,000 | Rs 8,000–15,000 | Healthy |
| Rs 5,00,00,000 | Rs 10,00,000 | Rs 25,000–60,000 | Strong |

Infrastructure figures are planning estimates for a managed Postgres plus a small
application host. They are not quotes.

**Sensitivity.** At 1.6% the break-even volume roughly doubles. At 2.4% ZOOBI starts
to look expensive next to a provider's own 2%, which is the ceiling that matters:
merchants compare the total take rate, not ZOOBI's line in isolation.

## 4. Published plan structure

| Plan | Platform fee | Monthly | Intended for |
|---|---|---|---|
| Sandbox | 0 | Rs 0 | Anyone evaluating or building |
| Starter | 2.2% | Rs 0 | First live merchants |
| Growth | 2.0% | Rs 0 | Default; team features and webhook tooling |
| Business | 1.6% | Rs 0 | Volume, payout approvals, reconciliation exports |
| Enterprise | Custom | Custom | Contractual SLAs, dedicated onboarding |

No monthly fee on self-serve plans on purpose: a monthly fee is a reason to churn in
a month with no sales, and Nepali SMB revenue is seasonal.

## 5. What ZOOBI must never do on price

- **Do not invent provider fees.** Nepali provider rates are negotiated per merchant
  and several are unpublished. The pricing page shows the provider column as
  illustrative and says so.
- **Do not absorb provider fees silently.** Merchants must see both lines.
- **Do not promise a rate ZOOBI cannot honour** before a provider agreement sets the
  cost side.

## 6. Go-to-market sequencing

1. **Design partners (0–10 merchants).** Free platform fee for six months in exchange
   for a real integration, a case study and honest feedback. Target: Nepali SaaS and
   ecommerce businesses that already take wallet payments manually.
2. **Developer-first acquisition.** The API and sandbox are the marketing. Publish the
   docs, the failure-injection sandbox, and a public status page.
3. **Agency channel.** Nepali web agencies build most SMB storefronts. One integration
   per agency reaches dozens of merchants.
4. **Reference pricing.** Publish the plan table before launch so the first
   conversation is about integration, not negotiation.

## 7. Risks to the model

| Risk | Effect | Mitigation |
|---|---|---|
| Provider refuses to allow orchestration | No live product | Get written consent in the merchant agreement early |
| NRB treats orchestration as licensable PSP activity | Licensing capital requirement | Legal opinion before launch; keep no-custody architecture |
| Merchant concentration | Revenue fragility | Cap any single merchant at 25% of volume |
| Fee compression | Margin | Compete on reconciliation and payouts, not on rate |
| Provider outage | Support load | Adapter isolation, health checks, status page |
