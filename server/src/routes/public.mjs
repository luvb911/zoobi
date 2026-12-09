import express from 'express';
import { one, many, withTx } from '../db.mjs';
import { bad, notFound, conflict, requireFields, toMinor, unavailable } from '../lib.mjs';
import { createOrder, startPayment, verifyPayment, getPublicLink } from '../services.mjs';
import { listProviders, getProvider } from '../providers/index.mjs';
import { config } from '../config.mjs';

export const publicRouter = express.Router();

publicRouter.get('/config', async (_req, res) => {
  const setting = await one(`select value from platform_settings where key = 'live_mode_enabled'`);
  res.json({
    live_mode_enabled: config.liveModeEnabled && setting?.value === true,
    default_currency: 'NPR',
    providers: listProviders(),
    web_url: config.publicWebUrl,
  });
});

/* ------------------------------------------------------- hosted pay page --- */
publicRouter.get('/links/:code', async (req, res) => {
  const link = await getPublicLink(req.params.code);
  res.json({
    link: {
      short_code: link.short_code, title: link.title, description: link.description,
      amount_minor: link.amount_minor, currency: link.currency, customer_fields: link.customer_fields,
      success_message: link.success_message,
    },
    merchant: { name: link.merchant_name, logo_url: link.logo_url, brand_color: link.brand_color },
    methods: listProviders().filter((p) => p.capabilities.payments).map((p) => ({ id: p.id, name: p.displayName, methods: p.methods, status: p.status })),
  });
});

publicRouter.post('/links/:code/pay', async (req, res) => {
  const link = await getPublicLink(req.params.code);
  const { customer, amount, provider } = req.body ?? {};
  const amountMinor = link.amount_minor ?? toMinor(amount);
  if (!amountMinor) throw bad('Enter an amount to pay');

  const order = await createOrder(link.merchant_id, {
    amountMinor, currency: link.currency,
    description: link.title, customer,
  });
  const result = await startPayment({
    merchantId: link.merchant_id,
    merchant: { id: link.merchant_id, currency: link.currency, live_enabled: false },
    orderId: order.id, paymentLinkId: link.id, amountMinor,
    provider: provider || 'sandbox', mode: 'sandbox',
    webUrl: config.publicWebUrl,
    returnUrl: `${config.publicWebUrl}/app/checkout.html?payment=`,
  });
  res.status(201).json({ payment_id: result.payment.id, redirect: result.redirect, method: result.method, fields: result.fields ?? null });
});

/* ----------------------------------------------------- checkout session --- */
publicRouter.get('/payments/:paymentId', async (req, res) => {
  const payment = await one(
    `select p.id, p.amount_minor, p.currency, p.status, p.provider, p.mode, p.method, p.created_at,
            o.description, o.receipt, m.name as merchant_name, m.brand_color, m.logo_url
       from payments p left join orders o on o.id = p.order_id join merchants m on m.id = p.merchant_id
      where p.id = $1`, [req.params.paymentId]);
  if (!payment) throw notFound('Payment not found');
  res.json({ payment });
});

/** Sandbox-only completion. Mirrors what a real provider redirect would trigger. */
publicRouter.post('/payments/:paymentId/complete', async (req, res) => {
  const payment = await one('select id, provider, mode, merchant_id from payments where id = $1', [req.params.paymentId]);
  if (!payment) throw notFound('Payment not found');
  if (payment.provider !== 'sandbox') {
    throw unavailable('Only sandbox payments can be completed here. Real payments are confirmed by the provider.', {
      verify_endpoint: `/api/public/payments/${payment.id}/verify`,
    });
  }
  const result = await verifyPayment(payment.merchant_id, payment.id, {});
  res.json(result);
});

publicRouter.post('/payments/:paymentId/verify', async (req, res) => {
  const payment = await one('select merchant_id from payments where id = $1', [req.params.paymentId]);
  if (!payment) throw notFound('Payment not found');
  res.json(await verifyPayment(payment.merchant_id, req.params.paymentId, {}));
});

/* --------------------------------------------------- provider callbacks --- */
publicRouter.post('/webhooks/:provider', async (req, res) => {
  const provider = getProvider(req.params.provider);
  const reference = req.body?.pidx || req.body?.transaction_uuid || req.body?.reference || req.query.pidx;
  if (!reference) throw bad('No provider reference in callback');

  const payment = await one(
    'select id, merchant_id from payments where provider = $1 and provider_payment_id = $2',
    [provider.id, String(reference)]);
  if (!payment) {
    // Always 200 so the provider stops retrying something we cannot match.
    return res.json({ ok: true, matched: false });
  }
  // Never trust the callback body: re-verify server side against the provider.
  try {
    const result = await verifyPayment(payment.merchant_id, payment.id, {});
    res.json({ ok: true, matched: true, status: result.payment?.status });
  } catch (err) {
    res.status(200).json({ ok: true, matched: true, deferred: true, note: 'verification pending, will retry' });
  }
});

publicRouter.get('/providers', (_req, res) => res.json({ providers: listProviders() }));

publicRouter.post('/support', async (req, res) => {
  const { email, subject, message } = req.body ?? {};
  requireFields(req.body, ['email', 'subject', 'message']);
  await withTx(async (client) => {
    await client.query(
      `insert into support_tickets (subject, body, priority) values ($1,$2,'normal')`,
      [subject, `From: ${email}\n\n${message}`]);
  });
  res.status(201).json({ ok: true, message: 'Thanks. The ZOOBI team will reply by email.' });
});
