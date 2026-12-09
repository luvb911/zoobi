# Nepal payments: market research

Research date: December 2026. Sources are named inline. Where a figure is a
community report rather than a published rate, it says so.

## 1. The market in one paragraph

Nepal's digital payments are dominated by two wallets (eSewa, Khalti), a bank-led
QR switch (Fonepay / NEPALPAY QR), and a bank clearing network (ConnectIPS / NCHL).
Card acquiring exists through banks. There is no Stripe, and none is coming: Stripe
does not list Nepal as a supported country. A Nepali business that wants to sell
online typically needs two rails, a wallet/QR for domestic customers and a bank card
gateway for anyone abroad.

The infrastructure is real. The developer experience and the merchant's ability to
see and reconcile their own money are not.

## 2. Adoption is the actual problem

EverestRise audited 108 Kathmandu business websites in October 2026 and found that
10 of them named any way to pay online. That is roughly 9%. The bottleneck is not
customer willingness; wallets are everywhere. It is that accepting money online still
requires a merchant agreement, a bespoke integration, and a manual process behind it.

The common workaround is screenshot banking: the customer pays from a wallet, sends a
screenshot, and a human matches it to an order. That workaround has no verification,
no receipt, no refund trail and no reconciliation. It is the single clearest product
opportunity in the market.

## 3. The rails, as they actually are

### eSewa
Nepal's largest wallet by user base. Merchant integration is ePay v2, a signed form
POST. The merchant builds fields (`amount`, `total_amount`, `transaction_uuid`,
`product_code`, `success_url`, `failure_url`), signs them with HMAC-SHA256 over
`total_amount=..,transaction_uuid=..,product_code=..` using the merchant secret,
base64-encodes the signature, and posts the customer's browser to the ePay endpoint.
Confirmation is a separate server-side status call to
`/api/epay/transaction/status/`, which returns COMPLETE, PENDING, AMBIGUOUS,
NOT_FOUND, CANCELED or FULL_REFUND.

Sandbox host is `rc-epay.esewa.com.np`, live is `epay.esewa.com.np`, with the
published test product code `EPAYTEST`. eSewa does not publish merchant fees; they
are negotiated. eSewa does not publish a refund API, so refunds are handled in the
merchant portal.

Source: eSewa developer documentation (developer.esewa.com.np).

### Khalti
Khalti Payment Gateway v2 (KPG-2). Server-side initiate:
`POST {base}/epayment/initiate/` with `Authorization: Key <secret>`, an amount in
**paisa**, `purchase_order_id`, `purchase_order_name`, `return_url`, `website_url`
and optional `customer_info`. Response contains `pidx`, `payment_url` and
`expires_at`. Verification is `POST {base}/epayment/lookup/` with the `pidx`,
returning a status of Completed, Pending, Initiated, Refunded, Expired or
User canceled. Sandbox host is `dev.khalti.com/api/v2/`; sandbox test wallets are
9800000000 through 9800000005 with MPIN 1111 and OTP 987654.

Khalti's checkout is not only its own wallet: it also routes mobile banking,
e-banking and ConnectIPS, which makes a single Khalti connection reach customers who
have never opened Khalti. Khalti's published position is a one-time API charge plus a
per-payment fee set per business, with no annual maintenance fee. Community reports
in r/technepal put the one-time charge around NPR 20,000–30,000 with roughly 2% per
transaction; that is anecdotal, not a published rate.

Source: Khalti ePayment documentation (docs.khalti.com).

### Fonepay
A bank-led QR and payment switch with very wide acceptance. QR payments at merchants
are free to the merchant per Fonepay's own material. "Checkout by Fonepay" lets a
customer approve an online payment inside their own banking app. Web integration
requires a signed merchant agreement and per-merchant credentials including a data
validation (DV) secret used to sign requests.

**Not publicly integrable without a contract.** ZOOBI therefore ships a documented
adapter stub, not a fake integration.

### ConnectIPS / NCHL
Nepal Clearing House Limited runs ConnectIPS, the bank account payment and clearing
network. Merchant access is issued through banks and NCHL onboarding; the merchant
specification is behind an authenticated portal, not public. Treat any integration as
a partnership project, not a code project.

### Cards
Visa and Mastercard acquiring is offered by Nepali banks. Any integration involves
PCI-DSS scope. ZOOBI's position: never touch a card number. If cards are added, they
are tokenised at the acquirer.

## 4. What businesses complain about

Collected from public developer and merchant discussions, and consistent with what
the audit data implies:

1. **Approval friction.** Merchant onboarding takes days to weeks, with documents
   submitted by email and no status visibility.
2. **Integration cost.** A one-time API fee plus a bespoke integration for each rail,
   each with different signing, different status vocabularies, different error codes.
3. **No unified view.** Money lands in two or three places. Reconciling them is manual.
4. **Settlement opacity.** "When will this reach my bank?" is answered by a phone call.
5. **Refunds are a support ticket.** Several rails have no refund API at all.
6. **Webhooks are unreliable or absent.** Merchants poll, or trust a browser redirect.
7. **No sandbox worth using.** Test credentials are hard to get, so integrations are
   debugged in production.
8. **Screenshot fraud.** Unverifiable manual payments are the norm.

## 5. What developers complain about

- Signatures documented by example rather than specification, so implementations are
  copied from blog posts and drift.
- Amount units differ: paisa in one API, rupees-with-decimals in another.
- Callback payloads that cannot be trusted, forcing a second lookup anyway.
- No idempotency, so a retried request risks a double charge.
- Error responses as HTML or bare strings rather than structured codes.
- No request logs, so failures are invisible from the merchant side.

ZOOBI's design is a direct answer to that list: one amount unit (paisa), one error
shape, idempotency on every write, signed webhooks, a delivery log, and adapters that
declare their capabilities instead of assuming parity.

## 6. Competitor landscape

| Player | What they are | Strength | Gap ZOOBI targets |
|---|---|---|---|
| eSewa | Wallet + ePay gateway | Largest wallet base | No refund API, no modern developer surface, no unified dashboard |
| Khalti | Wallet + KPG-2 gateway | Broad method coverage via one integration | Single-rail; no payout infrastructure; dashboard is merchant-facing only |
| Fonepay | Bank QR switch | Ubiquity, free merchant QR | Contract-gated integration, no developer-first product |
| ConnectIPS | Bank clearing | Trust, bank coverage | Institutional onboarding, not self-serve |
| Bank card gateways | Acquiring | International cards | Per-bank integration, PCI scope, slow onboarding |
| Regional PSPs (Razorpay etc.) | Full-stack PSP | Mature product | Not licensed or operable in Nepal |

Nobody in Nepal currently offers: a self-serve sandbox, a documented REST API with
idempotency and signed webhooks, a merchant dashboard that reconciles across
providers, and a payout workflow with approvals.

## 7. What is realistically buildable vs. what needs a partner

**Buildable as software (done or in progress in this repository):**
orders, hosted checkout, payment links, provider adapters, server-side verification,
idempotency, refunds with a manual completion path, double-entry ledger, settlements,
reconciliation, reporting, webhooks with retries, API keys, RBAC, KYC workflow, admin
console, audit logging.

**Needs a commercial agreement:**
live Khalti credentials, live eSewa credentials, Fonepay, ConnectIPS, card acquiring,
bank payouts, wallet payouts.

**Needs licensing or a legal position:**
holding customer funds, operating a wallet, merchant-of-record activity, cross-border
collection, and arguably any payout service where ZOOBI rather than a partner is the
principal. See `05-regulatory-checklist.md`.

## 8. Conclusion

The defensible position is not "another wallet". It is the orchestration and
reconciliation layer that Nepali businesses currently build badly, for themselves,
one screenshot at a time. That layer needs no float, no custody, and no licence to
start, which is exactly why it is the right first product.
