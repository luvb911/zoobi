import express from 'express';
import { one, many } from '../db.mjs';
import { requireApiKey } from '../auth.mjs';
import {
  bad, notFound, requireFields, pagination, computeFee, toMinor,
} from '../lib.mjs';
import {
  createOrder, startPayment, verifyPayment, createRefund, createPaymentLink,
  createPayout, transactionsList,
} from '../services.mjs';
import { merchantBalances } from '../ledger.mjs';
import { withTenant } from '../db.mjs';
import { listProviders } from '../providers/index.mjs';

/**
 * Public REST API. Versioned at /api/v1.
 * Amounts are integers in paisa (1 NPR = 100 paisa).
 */
export const v1Router = express.Router();
v1Router.use(requireApiKey);

/** Public API amounts are integer paisa. Reject anything else rather than guess. */
function paisa(value, field = 'amount') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw bad(`${field} must be a positive integer in paisa (1 NPR = 100 paisa). Received ${JSON.stringify(value)}`);
  }
  return n;
}

const present = (p) => ({
  id: p.id,
  status: p.status,
  amount: Number(p.amount_minor),
  currency: p.currency,
  fee: Number(p.fee_minor ?? 0),
  net: Number(p.net_minor ?? 0),
  provider: p.provider,
  method: p.method ?? null,
  mode: p.mode,
  order_id: p.order_id ?? null,
  created_at: p.created_at,
  captured_at: p.captured_at ?? null,
});

v1Router.get('/me', async (req, res) => {
  res.json({
    merchant_id: req.apiKey.merchant_id,
    merchant_name: req.apiKey.merchant_name,
    key_mode: req.apiKey.mode,
    currency: req.merchant.currency,
    fee_bps: req.merchant.fee_bps,
  });
});

v1Router.get('/providers', (_req, res) => res.json({ data: listProviders() }));

v1Router.get('/balance', async (req, res) => {
  const balances = await withTenant(req.merchantId, (client) => merchantBalances(client, req.merchantId));
  res.json({
    pending: balances.pending_minor,
    sandbox_wallet: balances.wallet_minor,
    currency: req.merchant.currency,
    note: 'ZOOBI does not custody funds. `pending` is captured money awaiting provider settlement to your bank.',
  });
});

/* ---------------------------------------------------------------- orders --- */
v1Router.post('/orders', async (req, res) => {
  const { amount, currency, description, receipt, customer } = req.body ?? {};
  requireFields(req.body, ['amount']);
  const amountMinor = paisa(amount);
  const order = await createOrder(req.merchantId, {
    amountMinor, currency: currency || req.merchant.currency, description, receipt, customer,
  });
  res.status(201).json({
    id: order.id, receipt: order.receipt, amount: Number(order.amount_minor),
    currency: order.currency, status: order.status, created_at: order.created_at,
  });
});

v1Router.get('/orders/:id', async (req, res) => {
  const order = await one('select * from orders where id = $1 and merchant_id = $2', [req.params.id, req.merchantId]);
  if (!order) throw notFound('Order not found');
  res.json({ ...order, amount: Number(order.amount_minor), amount_minor: undefined });
});

/* -------------------------------------------------------------- payments --- */
v1Router.post('/payments', async (req, res) => {
  const { order_id: orderId, amount, provider } = req.body ?? {};
  if (!orderId && amount === undefined) throw bad('Send order_id or amount');
  const result = await startPayment({
    merchantId: req.merchantId, merchant: req.merchant,
    orderId: orderId ?? null,
    amountMinor: amount !== undefined ? paisa(amount) : null,
    provider: provider || 'sandbox',
    mode: req.apiKey.mode === 'live' ? 'live' : 'sandbox',
    idempotencyKey: req.get('idempotency-key') || null,
    customer: req.body?.customer ?? null,
    webUrl: process.env.PUBLIC_WEB_URL,
  });
  res.status(201).json({
    ...present(result.payment),
    redirect_url: result.redirect,
    redirect_method: result.method ?? null,
    redirect_fields: result.fields ?? null,
  });
});

v1Router.get('/payments/:id', async (req, res) => {
  const payment = await one('select * from payments where id = $1 and merchant_id = $2', [req.params.id, req.merchantId]);
  if (!payment) throw notFound('Payment not found');
  res.json(present(payment));
});

v1Router.post('/payments/:id/verify', async (req, res) => {
  const result = await verifyPayment(req.merchantId, req.params.id, {});
  res.json(present(result.payment));
});

v1Router.get('/transactions', async (req, res) => {
  const { limit, offset } = pagination(req.query, { defaultLimit: 20, maxLimit: 100 });
  const result = await transactionsList(req.merchantId, {
    limit, offset, status: req.query.status || null, provider: req.query.provider || null,
    from: req.query.from || null, to: req.query.to || null,
  });
  res.json({ data: result.data.map(present), total: result.total, limit, offset });
});

/* --------------------------------------------------------------- refunds --- */
v1Router.post('/refunds', async (req, res) => {
  const { payment_id: paymentId, amount, reason } = req.body ?? {};
  requireFields(req.body, ['payment_id', 'amount']);
  const refund = await createRefund({
    merchantId: req.merchantId, paymentId,
    amountMinor: paisa(amount),
    reason: reason ?? null, idempotencyKey: req.get('idempotency-key') || null,
  });
  res.status(201).json({
    id: refund.id, payment_id: refund.payment_id, amount: Number(refund.amount_minor),
    status: refund.status, note: refund.note ?? null, created_at: refund.created_at,
  });
});

/* --------------------------------------------------------- payment links --- */
v1Router.post('/payment-links', async (req, res) => {
  const { title, description, amount, max_payments: maxPayments } = req.body ?? {};
  requireFields(req.body, ['title']);
  const link = await createPaymentLink(req.merchantId, {
    title, description, amountMinor: amount !== undefined ? paisa(amount) : null,
    maxPayments: maxPayments ?? 1,
  });
  res.status(201).json({
    id: link.id, short_code: link.short_code, title: link.title,
    amount: link.amount_minor, currency: link.currency,
    url: `${process.env.PUBLIC_WEB_URL}/app/pay.html?c=${link.short_code}`,
    status: link.status,
  });
});

v1Router.get('/payment-links/:id', async (req, res) => {
  const link = await one('select * from payment_links where id = $1 and merchant_id = $2', [req.params.id, req.merchantId]);
  if (!link) throw notFound('Payment link not found');
  res.json({ ...link, url: `${process.env.PUBLIC_WEB_URL}/app/pay.html?c=${link.short_code}` });
});

/* --------------------------------------------------------------- payouts --- */
v1Router.post('/payouts', async (req, res) => {
  const { beneficiary_id: beneficiaryId, amount, narration } = req.body ?? {};
  requireFields(req.body, ['beneficiary_id', 'amount']);
  const payout = await createPayout({
    merchantId: req.merchantId, beneficiaryId,
    amountMinor: paisa(amount),
    narration, idempotencyKey: req.get('idempotency-key') || null,
    mode: 'sandbox',
  });
  res.status(201).json({
    id: payout.id, reference: payout.reference, amount: Number(payout.amount_minor),
    status: payout.status, mode: payout.mode, created_at: payout.created_at,
  });
});
