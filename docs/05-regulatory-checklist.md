# Regulatory and partnership checklist

**Status: unresolved. This is a launch blocker, not a formality.**
Nothing in this repository constitutes legal advice. The figures below are drawn from
public reporting and must be confirmed with Nepal Rastra Bank and a Nepali lawyer.

## 1. The legal frame

- **Payment and Settlement Act, 2075 (2019)** governs payment systems, payment service
  providers and payment system operators in Nepal.
- **NRB Licensing Policy for institutions performing payment-related work** sets out
  the categories, capital requirements and application process.
- **NRB Unified Directives** add operational requirements: KYC, AML/CFT, reporting,
  security, and consumer protection.
- **Privacy:** the Individual Privacy Act 2075 and the Right to Information Act frame
  data handling. A dedicated data protection statute has been in draft; confirm its
  current status before launch.

## 2. The two licence categories that matter

| Category | What it covers | Reported capital threshold |
|---|---|---|
| **PSP** (Payment Service Provider) | Mediating payment for goods/services by card or other electronic means; issuing payment instruments | Reported around NPR 50 million for non-card instruments, higher for card-based; figures have been revised upward repeatedly — **verify current numbers with NRB** |
| **PSO** (Payment System Operator) | Operating the network/switch itself | Reported thresholds have been raised substantially (hundreds of millions) — **verify** |

Licences are reported to require renewal (five-year cycles have been reported) and to
carry reserve and reporting obligations.

**Do not quote these numbers to a partner or an investor without confirming them with
NRB first.** They change, and being wrong in a meeting is worse than saying "we are
confirming that".

## 3. ZOOBI's intended position

Operate as a **software and orchestration layer** over already-licensed providers:

- ZOOBI does not issue a payment instrument.
- ZOOBI does not hold customer funds. Settlement flows provider → merchant bank.
- ZOOBI does not operate a switch or clearing network.
- ZOOBI does not perform currency conversion or remittance.
- ZOOBI's payout module refuses live transfers until a licensed partner is the
  principal of the transfer.

If that position holds, no PSP licence is required to ship the software. If a
regulator takes the view that routing many merchants' payments through one integration
is itself "mediating payment", the position fails and licensing becomes mandatory.

**This is the single most important open question in the business.** It must be
answered by a written opinion from Nepali counsel, referencing the current NRB
licensing policy, before any live transaction.

## 4. Partner checklist (per provider)

For each rail, before live traffic:

- [ ] Signed merchant agreement naming ZOOBI's role explicitly
- [ ] Written confirmation that ZOOBI may onboard sub-merchants, or that each merchant
      holds its own merchant account with the provider (the safer model)
- [ ] Settlement destination confirmed: merchant's own bank account, not ZOOBI's
- [ ] Fee schedule in writing, including refund and chargeback treatment
- [ ] Sandbox credentials issued and tested end to end
- [ ] Live credentials issued, stored encrypted, rotated on a schedule
- [ ] Refund process agreed (API, portal, or manual with an SLA)
- [ ] Webhook or polling mechanism agreed, with retry semantics
- [ ] Escalation contact and outage process

| Provider | Agreement | Sandbox | Live | Notes |
|---|---|---|---|---|
| Khalti | ☐ | ☐ | ☐ | KPG-2 documented publicly; merchant account required |
| eSewa | ☐ | ☐ | ☐ | ePay v2 documented; refunds are portal-only |
| Fonepay | ☐ | ☐ | ☐ | Requires DV secret and signed agreement |
| ConnectIPS / NCHL | ☐ | ☐ | ☐ | Institutional onboarding via a bank |
| Card acquirer | ☐ | ☐ | ☐ | PCI-DSS scope review required |
| Payout partner | ☐ | ☐ | ☐ | Required before any live payout |

## 5. KYC / AML programme

The software supports the workflow. The programme needs humans and documents:

- [ ] Written KYC policy: what is collected per account type, and why
- [ ] Document verification procedure and evidence retention
- [ ] Beneficial ownership checks for companies
- [ ] Sanctions and PEP screening process (tooling not yet selected)
- [ ] Transaction monitoring rules beyond the velocity flag implemented today
- [ ] Suspicious transaction reporting procedure and named officer
- [ ] Record retention period confirmed by counsel
- [ ] Staff training and access controls for the review queue

## 6. Data protection

- [x] Data minimisation: no card data, no PINs, no OTPs stored
- [x] Encryption in transit; encryption at rest for credentials and webhook secrets
- [x] Access control and audit logging
- [ ] Privacy impact assessment
- [ ] Retention schedule per data category
- [ ] Data subject request procedure (access, correction, deletion)
- [ ] Breach notification procedure and timelines
- [ ] Cross-border transfer position if any hosting or provider is outside Nepal

## 7. Consumer protection and disclosure

- [ ] Terms of service reviewed by counsel (current text is a draft)
- [ ] Privacy policy reviewed by counsel (current text is a draft)
- [ ] Fee disclosure on checkout: platform fee and provider fee shown separately
- [ ] Refund policy per merchant, surfaced at checkout
- [ ] Complaint handling process with response times
- [ ] Clear statement on the checkout that ZOOBI is a technology provider, not the
      merchant of record

## 8. Technical compliance gates before live money

These are enforced in code, not just in a checklist:

| Gate | Implementation |
|---|---|
| Live mode master switch | `LIVE_MODE_ENABLED` env + `platform_settings.live_mode_enabled`; both must be on |
| Merchant verification | `merchants.live_enabled` only set by an admin approval action |
| Live API keys | Refused unless the merchant is verified |
| Live payouts | Hard-refused with a 503 and the requirement list |
| Provider credentials | Encrypted, never returned, per-merchant, per-mode |
| Audit trail | Every sensitive action logged with actor and IP |

## 9. Decisions that need a human, not code

1. Whether ZOOBI needs a PSP licence for the orchestration model.
2. Whether ZOOBI can onboard sub-merchants under a provider agreement, or whether each
   merchant must hold their own provider account.
3. Who is the merchant of record on the checkout page.
4. Whether cross-border collection (Indian customers paying a Nepali merchant) is in
   scope at launch. If yes, foreign exchange and reporting rules apply.
5. Retention period for transaction records.
6. Whether the payout module can operate at all without a licensed partner as
   principal.

Each of these changes the product, not just the paperwork. They are listed here so
they cannot be quietly skipped.
