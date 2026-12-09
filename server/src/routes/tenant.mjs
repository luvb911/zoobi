import express from 'express';
import { one, many, withTx, withTenant } from '../db.mjs';
import {
  bad, notFound, conflict, forbidden, requireFields, oneOf, str, pagination,
  toMinor, computeFee, encryptSecret, randomToken, sha256, unavailable,
} from '../lib.mjs';
import { requireMerchant, requirePermission } from '../auth.mjs';
import {
  dashboardSummary, createOrder, startPayment, verifyPayment, createRefund, markRefundProcessed,
  createPaymentLink, createBeneficiary, createPayout, approvePayout, processPayout,
  topUpSandboxWallet, runSettlement, transactionsList, toCsv, merchantLedger, auditLog,
} from '../services.mjs';
import { generateApiKey } from '../auth.mjs';
import { newWebhookSecret, verifySignature } from '../webhooks.mjs';
import { listProviders } from '../providers/index.mjs';
import { merchantBalances, platformIntegrity } from '../ledger.mjs';

export const tenantRouter = express.Router({ mergeParams: true });
tenantRouter.use(requireMerchant);

const MID = (req) => req.merchantId;

/* -------------------------------------------------------------- merchant --- */
tenantRouter.get('/', async (req, res) => {
  res.json({ merchant: req.merchant, role: req.role });
});

tenantRouter.patch('/', requirePermission('manage_settings'), async (req, res) => {
  const { name, supportEmail, website, brandColor, logoUrl, settlementBank } = req.body ?? {};
  const updated = await withTx(async (client) => {
    const { rows } = await client.query(
      `update merchants set
         name = coalesce($2, name), support_email = coalesce($3, support_email),
         website = coalesce($4, website), brand_color = coalesce($5, brand_color),
         logo_url = coalesce($6, logo_url), settlement_bank = coalesce($7, settlement_bank)
       where id = $1 returning *`, [MID(req), name ?? null, supportEmail ?? null, website ?? null,
        brandColor ?? null, logoUrl ?? null, settlementBank ?? null]);
    await auditLog(client, { merchantId: MID(req), actorUserId: req.user.id, action: 'merchant.updated', targetType: 'merchant', targetId: MID(req), metadata: req.body });
    return rows[0];
  });
  res.json({ merchant: updated });
});

tenantRouter.get('/dashboard', async (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days ?? '30', 10) || 30, 1), 365);
  res.json(await dashboardSummary(MID(req), { days }));
});

tenantRouter.get('/balance', async (req, res) => {
  const balances = await withTenant(MID(req), (client) => merchantBalances(client, MID(req)));
  res.json(balances);
});

/* ---------------------------------------------------------------- orders --- */
tenantRouter.get('/orders', async (req, res) => {
  const { limit, offset } = pagination(req.query);
  const rows = await many(
    `select o.*, c.name as customer_name from orders o left join customers c on c.id = o.customer_id
      where o.merchant_id = $1 order by o.created_at desc limit $2 offset $3`, [MID(req), limit, offset]);
  res.json({ data: rows, limit, offset });
});

tenantRouter.post('/orders', requirePermission('write_payments'), async (req, res) => {
  const { amount, currency, description, receipt, customer, expiresInMinutes } = req.body ?? {};
  requireFields(req.body, ['amount']);
  const order = await createOrder(MID(req), {
    amountMinor: toMinor(amount), currency: currency || req.merchant.currency,
    description, receipt, customer, expiresInMinutes,
  });
  res.status(201).json({ order });
});

/* -------------------------------------------------------------- payments --- */
tenantRouter.get('/payments', async (req, res) => {
  const { limit, offset } = pagination(req.query);
  res.json(await transactionsList(MID(req), {
    limit, offset, status: req.query.status || null, provider: req.query.provider || null,
    from: req.query.from || null, to: req.query.to || null, search: req.query.q || null,
  }));
});

tenantRouter.get('/payments/:paymentId', async (req, res) => {
  const payment = await one(
    `select p.*, o.receipt, o.description, c.name as customer_name, c.email as customer_email
       from payments p left join orders o on o.id = p.order_id left join customers c on c.id = o.customer_id
      where p.id = $1 and p.merchant_id = $2`, [req.params.paymentId, MID(req)]);
  if (!payment) throw notFound('Payment not found');
  const attempts = await many(
    'select id, provider, provider_reference, status, http_status, latency_ms, created_at from payment_attempts where payment_id = $1 order by created_at',
    [payment.id]);
  const refunds = await many('select * from refunds where payment_id = $1 order by created_at', [payment.id]);
  res.json({ payment, attempts, refunds });
});

tenantRouter.post('/payments', requirePermission('write_payments'), async (req, res) => {
  const { order_id: orderId, amount, provider, customer, return_url: returnUrl, mode } = req.body ?? {};
  if (!orderId && !amount) throw bad('Send either order_id or amount');
  const result = await startPayment({
    merchantId: MID(req), merchant: req.merchant,
    orderId: orderId ?? null,
    amountMinor: amount ? toMinor(amount) : null,
    provider: provider || 'sandbox',
    mode: mode || undefined,
    idempotencyKey: req.get('idempotency-key') || null,
    customer, returnUrl: returnUrl ?? null,
    webUrl: process.env.PUBLIC_WEB_URL,
  });
  res.status(201).json(result);
});

tenantRouter.post('/payments/:paymentId/verify', async (req, res) => {
  res.json(await verifyPayment(MID(req), req.params.paymentId, { actorUserId: req.user.id }));
});

/* --------------------------------------------------------------- refunds --- */
tenantRouter.get('/refunds', async (req, res) => {
  const { limit, offset } = pagination(req.query);
  const rows = await many(
    `select r.*, p.method, p.provider, o.receipt from refunds r
       join payments p on p.id = r.payment_id left join orders o on o.id = p.order_id
      where r.merchant_id = $1 order by r.created_at desc limit $2 offset $3`, [MID(req), limit, offset]);
  res.json({ data: rows, limit, offset });
});

tenantRouter.post('/payments/:paymentId/refunds', requirePermission('write_payouts'), async (req, res) => {
  const { amount, reason } = req.body ?? {};
  requireFields(req.body, ['amount']);
  const refund = await createRefund({
    merchantId: MID(req), paymentId: req.params.paymentId,
    amountMinor: toMinor(amount), reason: reason ?? null,
    idempotencyKey: req.get('idempotency-key') || null, userId: req.user.id,
  });
  res.status(201).json({ refund });
});

tenantRouter.post('/refunds/:refundId/process', requirePermission('write_payouts'), async (req, res) => {
  const refund = await markRefundProcessed({
    merchantId: MID(req), refundId: req.params.refundId, userId: req.user.id,
    providerRefundId: req.body?.provider_refund_id ?? null,
  });
  res.json({ refund });
});

/* --------------------------------------------------------- payment links --- */
tenantRouter.get('/payment-links', async (req, res) => {
  const rows = await many(
    'select * from payment_links where merchant_id = $1 order by created_at desc limit 100', [MID(req)]);
  res.json({ data: rows.map((l) => ({ ...l, url: `${process.env.PUBLIC_WEB_URL || ''}/app/pay.html?c=${l.short_code}` })) });
});

tenantRouter.post('/payment-links', requirePermission('write_payments'), async (req, res) => {
  const { title, description, amount, max_payments: maxPayments, expires_at: expiresAt, success_message: successMessage, customer_fields: customerFields } = req.body ?? {};
  requireFields(req.body, ['title']);
  const link = await createPaymentLink(MID(req), {
    title: str(title, 'title', { min: 2, max: 140 }), description,
    amountMinor: amount ? toMinor(amount) : null,
    maxPayments: maxPayments ? Number(maxPayments) : 1,
    expiresAt: expiresAt ?? null, successMessage, customerFields, userId: req.user.id,
  });
  res.status(201).json({ payment_link: { ...link, url: `${process.env.PUBLIC_WEB_URL || ''}/app/pay.html?c=${link.short_code}` } });
});

tenantRouter.patch('/payment-links/:linkId', requirePermission('write_payments'), async (req, res) => {
  const { status, title, description } = req.body ?? {};
  if (status) oneOf(status, ['active', 'cancelled'], 'status');
  const row = await one(
    `update payment_links set status = coalesce($3, status), title = coalesce($4, title),
            description = coalesce($5, description)
      where id = $1 and merchant_id = $2 returning *`,
    [req.params.linkId, MID(req), status ?? null, title ?? null, description ?? null]);
  if (!row) throw notFound('Payment link not found');
  res.json({ payment_link: row });
});

/* ------------------------------------------------------------- customers --- */
tenantRouter.get('/customers', async (req, res) => {
  const { limit, offset } = pagination(req.query);
  const rows = await many(
    `select c.*, coalesce(sum(p.amount_minor) filter (where p.status in ('captured','partially_refunded','refunded')),0) as lifetime_minor,
            count(p.id) filter (where p.status = 'captured') as payments_count
       from customers c
       left join orders o on o.customer_id = c.id
       left join payments p on p.order_id = o.id
      where c.merchant_id = $1
      group by c.id order by c.created_at desc limit $2 offset $3`, [MID(req), limit, offset]);
  res.json({ data: rows, limit, offset });
});

/* --------------------------------------------------------- beneficiaries --- */
tenantRouter.get('/beneficiaries', async (req, res) => {
  const rows = await many('select * from beneficiaries where merchant_id = $1 order by created_at desc', [MID(req)]);
  res.json({ data: rows });
});

tenantRouter.post('/beneficiaries', requirePermission('write_payouts'), async (req, res) => {
  const { name, type, account_number: accountNumber, bank_code: bankCode, branch, wallet_provider: walletProvider } = req.body ?? {};
  requireFields(req.body, ['name', 'account_number']);
  const row = await createBeneficiary(MID(req), {
    name, type: type || 'bank', accountNumber, bankCode, branch, walletProvider, userId: req.user.id,
  });
  res.status(201).json({ beneficiary: row });
});

tenantRouter.delete('/beneficiaries/:id', requirePermission('write_payouts'), async (req, res) => {
  const row = await one(
    `update beneficiaries set status = 'archived' where id = $1 and merchant_id = $2 returning id`,
    [req.params.id, MID(req)]);
  if (!row) throw notFound('Beneficiary not found');
  res.json({ ok: true });
});

/* --------------------------------------------------------------- payouts --- */
tenantRouter.get('/payouts', async (req, res) => {
  const { limit, offset } = pagination(req.query);
  const rows = await many(
    `select p.*, b.name as beneficiary_name, b.account_number, b.bank_code
       from payouts p join beneficiaries b on b.id = p.beneficiary_id
      where p.merchant_id = $1 order by p.created_at desc limit $2 offset $3`, [MID(req), limit, offset]);
  res.json({ data: rows, limit, offset });
});

tenantRouter.post('/payouts', requirePermission('write_payouts'), async (req, res) => {
  const { beneficiary_id: beneficiaryId, amount, narration, mode } = req.body ?? {};
  requireFields(req.body, ['beneficiary_id', 'amount']);
  const payout = await createPayout({
    merchantId: MID(req), beneficiaryId, amountMinor: toMinor(amount), narration,
    idempotencyKey: req.get('idempotency-key') || null, userId: req.user.id, mode: mode || 'sandbox',
  });
  res.status(201).json({ payout });
});

tenantRouter.post('/payouts/:payoutId/approve', requirePermission('write_payouts'), async (req, res) => {
  const payout = await approvePayout({
    merchantId: MID(req), payoutId: req.params.payoutId, userId: req.user.id,
    ip: req.ip, userAgent: req.get('user-agent'),
  });
  res.json({ payout });
});

tenantRouter.post('/payouts/:payoutId/process', requirePermission('write_payouts'), async (req, res) => {
  const payout = await processPayout({ merchantId: MID(req), payoutId: req.params.payoutId, userId: req.user.id });
  res.json({ payout });
});

tenantRouter.post('/sandbox/topup', async (req, res) => {
  const { amount } = req.body ?? {};
  requireFields(req.body, ['amount']);
  const balances = await topUpSandboxWallet({ merchantId: MID(req), amountMinor: toMinor(amount), userId: req.user.id });
  res.json({ balances, real_money: false });
});

/* ----------------------------------------------------------- settlements --- */
tenantRouter.get('/settlements', async (req, res) => {
  const rows = await many('select * from settlements where merchant_id = $1 order by created_at desc limit 100', [MID(req)]);
  res.json({ data: rows });
});

tenantRouter.post('/settlements/run', requirePermission('write_payouts'), async (req, res) => {
  res.json(await runSettlement({ merchantId: MID(req), provider: req.body?.provider ?? null, userId: req.user.id }));
});

tenantRouter.get('/reconciliation', async (req, res) => {
  const data = await withTenant(MID(req), async (client) => {
    const byProvider = await client.query(
      `select provider, count(*) as count, coalesce(sum(amount_minor),0) as gross,
              coalesce(sum(fee_minor),0) as fee, coalesce(sum(net_minor),0) as net,
              count(*) filter (where settlement_id is null) as unsettled
         from payments where merchant_id = $1 and status in ('captured','partially_refunded','refunded')
        group by provider order by gross desc`, [MID(req)]);
    const settled = await client.query(
      `select coalesce(sum(net_minor) filter (where status = 'settled'),0) as settled,
              coalesce(sum(net_minor) filter (where status = 'in_transit'),0) as in_transit
         from settlements where merchant_id = $1`, [MID(req)]);
    return { by_provider: byProvider.rows, settlements: settled.rows[0] };
  });
  res.json(data);
});

/* --------------------------------------------------------------- ledger --- */
tenantRouter.get('/ledger', async (req, res) => {
  res.json({ data: await merchantLedger(MID(req), { limit: 200 }) });
});

/* -------------------------------------------------------------- reports --- */
tenantRouter.get('/reports/transactions.csv', async (req, res) => {
  const rows = await transactionsList(MID(req), {
    limit: 5000, offset: 0, status: req.query.status || null,
    from: req.query.from || null, to: req.query.to || null,
  });
  const csv = toCsv(rows.data, [
    { label: 'payment_id', key: 'id' },
    { label: 'receipt', key: 'receipt' },
    { label: 'created_at', key: 'created_at' },
    { label: 'status', key: 'status' },
    { label: 'provider', key: 'provider' },
    { label: 'method', key: 'method' },
    { label: 'amount_npr', value: (r) => (r.amount_minor / 100).toFixed(2) },
    { label: 'fee_npr', value: (r) => (r.fee_minor / 100).toFixed(2) },
    { label: 'net_npr', value: (r) => (r.net_minor / 100).toFixed(2) },
    { label: 'currency', key: 'currency' },
    { label: 'customer', key: 'customer_name' },
  ]);
  res.type('text/csv').set('content-disposition', 'attachment; filename="zoobi-transactions.csv"').send(csv);
});

/* ------------------------------------------------------------- api keys --- */
tenantRouter.get('/api-keys', async (req, res) => {
  const rows = await many(
    `select id, name, key_prefix, mode, scopes, last_used_at, revoked_at, created_at
       from api_keys where merchant_id = $1 order by created_at desc`, [MID(req)]);
  res.json({ data: rows });
});

tenantRouter.post('/api-keys', requirePermission('manage_keys'), async (req, res) => {
  const { name, mode } = req.body ?? {};
  requireFields(req.body, ['name']);
  const m = oneOf(mode || 'test', ['test', 'live'], 'mode');
  if (m === 'live' && !req.merchant.live_enabled) {
    throw forbidden('Live keys need a verified account. Finish onboarding first.');
  }
  const key = generateApiKey(m);
  const row = await withTx(async (client) => {
    const { rows } = await client.query(
      `insert into api_keys (merchant_id, name, key_prefix, key_hash, mode, created_by)
       values ($1,$2,$3,$4,$5,$6) returning id, name, key_prefix, mode, created_at`,
      [MID(req), str(name, 'name', { min: 2, max: 60 }), key.prefix, key.hash, m, req.user.id]);
    await auditLog(client, { merchantId: MID(req), actorUserId: req.user.id, action: 'api_key.created', targetType: 'api_key', targetId: rows[0].id, metadata: { mode: m } });
    return rows[0];
  });
  res.status(201).json({ api_key: row, secret: key.plain, warning: 'This secret is shown once. Store it now.' });
});

tenantRouter.delete('/api-keys/:id', requirePermission('manage_keys'), async (req, res) => {
  const row = await one(
    `update api_keys set revoked_at = now() where id = $1 and merchant_id = $2 returning id`,
    [req.params.id, MID(req)]);
  if (!row) throw notFound('API key not found');
  await auditLog(null, { merchantId: MID(req), actorUserId: req.user.id, action: 'api_key.revoked', targetType: 'api_key', targetId: row.id });
  res.json({ ok: true });
});

/* -------------------------------------------------------------- webhooks --- */
tenantRouter.get('/webhooks', async (req, res) => {
  const rows = await many(
    `select id, url, events, status, description, created_at from webhook_endpoints
      where merchant_id = $1 order by created_at desc`, [MID(req)]);
  res.json({ data: rows });
});

tenantRouter.post('/webhooks', requirePermission('manage_keys'), async (req, res) => {
  const { url, events, description } = req.body ?? {};
  requireFields(req.body, ['url']);
  if (!/^https:\/\/|^http:\/\/localhost/.test(url)) throw bad('Webhook URLs must use HTTPS (http is allowed only for localhost)');
  const secret = newWebhookSecret();
  const row = await withTx(async (client) => {
    const { rows } = await client.query(
      `insert into webhook_endpoints (merchant_id, url, secret_encrypted, events, description)
       values ($1,$2,$3,$4,$5) returning id, url, events, status, description, created_at`,
      [MID(req), url, encryptSecret(secret), events ?? [], description ?? null]);
    await auditLog(client, { merchantId: MID(req), actorUserId: req.user.id, action: 'webhook.created', targetType: 'webhook_endpoint', targetId: rows[0].id, metadata: { url } });
    return rows[0];
  });
  res.status(201).json({ webhook: row, secret, warning: 'Signing secret shown once. Use it to verify the ZOOBI-Signature header.' });
});

tenantRouter.patch('/webhooks/:id', requirePermission('manage_keys'), async (req, res) => {
  const { status, url, events } = req.body ?? {};
  if (status) oneOf(status, ['active', 'disabled'], 'status');
  const row = await one(
    `update webhook_endpoints set status = coalesce($3,status), url = coalesce($4,url), events = coalesce($5,events)
      where id = $1 and merchant_id = $2 returning id, url, events, status`, [req.params.id, MID(req), status ?? null, url ?? null, events ?? null]);
  if (!row) throw notFound('Webhook endpoint not found');
  res.json({ webhook: row });
});

tenantRouter.delete('/webhooks/:id', requirePermission('manage_keys'), async (req, res) => {
  await one('delete from webhook_endpoints where id = $1 and merchant_id = $2 returning id', [req.params.id, MID(req)]);
  res.json({ ok: true });
});

tenantRouter.get('/webhooks/events', async (req, res) => {
  const { limit, offset } = pagination(req.query);
  const rows = await many(
    `select e.id, e.event_type, e.status, e.attempts, e.last_status_code, e.last_error,
            e.next_attempt_at, e.delivered_at, e.created_at, w.url
       from webhook_events e join webhook_endpoints w on w.id = e.endpoint_id
      where e.merchant_id = $1 order by e.created_at desc limit $2 offset $3`, [MID(req), limit, offset]);
  res.json({ data: rows, limit, offset });
});

/* ------------------------------------------------------------------ team --- */
tenantRouter.get('/team', async (req, res) => {
  const members = await many(
    `select mm.id, mm.role, mm.status, mm.created_at, u.email, u.name, u.last_login_at
       from merchant_members mm join users u on u.id = mm.user_id
      where mm.merchant_id = $1 order by mm.created_at`, [MID(req)]);
  const invites = await many(
    `select id, email, role, expires_at, accepted_at, created_at from team_invites
      where merchant_id = $1 and accepted_at is null order by created_at desc`, [MID(req)]);
  res.json({ members, invites });
});

tenantRouter.post('/team/invite', requirePermission('manage_team'), async (req, res) => {
  const { email, role } = req.body ?? {};
  requireFields(req.body, ['email', 'role']);
  oneOf(role, ['admin', 'developer', 'finance', 'support', 'viewer'], 'role');
  const token = randomToken(24);
  await withTx(async (client) => {
    await client.query(
      `insert into team_invites (merchant_id, email, role, token_hash, invited_by, expires_at)
       values ($1, lower($2), $3, $4, $5, now() + interval '7 days')`,
      [MID(req), email, role, sha256(token), req.user.id]);
    await auditLog(client, { merchantId: MID(req), actorUserId: req.user.id, action: 'team.invited', metadata: { email, role } });
  });
  res.status(201).json({ ok: true, invite_token: process.env.NODE_ENV === 'production' ? undefined : token });
});

tenantRouter.patch('/team/:memberId', requirePermission('manage_team'), async (req, res) => {
  const { role } = req.body ?? {};
  requireFields(req.body, ['role']);
  oneOf(role, ['owner', 'admin', 'developer', 'finance', 'support', 'viewer'], 'role');
  const row = await one(
    `update merchant_members set role = $3 where id = $1 and merchant_id = $2 returning id, role`,
    [req.params.memberId, MID(req), role]);
  if (!row) throw notFound('Team member not found');
  await auditLog(null, { merchantId: MID(req), actorUserId: req.user.id, action: 'team.role_changed', metadata: { member_id: row.id, role } });
  res.json({ member: row });
});

tenantRouter.delete('/team/:memberId', requirePermission('manage_team'), async (req, res) => {
  const target = await one('select user_id, role from merchant_members where id = $1 and merchant_id = $2', [req.params.memberId, MID(req)]);
  if (!target) throw notFound('Team member not found');
  if (target.role === 'owner') throw forbidden('The workspace owner cannot be removed');
  await one(`update merchant_members set status = 'removed' where id = $1 returning id`, [req.params.memberId]);
  await auditLog(null, { merchantId: MID(req), actorUserId: req.user.id, action: 'team.removed', metadata: { member_id: req.params.memberId } });
  res.json({ ok: true });
});

/* ------------------------------------------------------------------- kyc --- */
tenantRouter.get('/kyc', async (req, res) => {
  const rows = await many(
    'select * from kyc_submissions where merchant_id = $1 order by created_at desc', [MID(req)]);
  const documents = await many('select * from merchant_documents where merchant_id = $1 order by created_at desc', [MID(req)]);
  res.json({ submissions: rows, documents });
});

tenantRouter.post('/kyc', requirePermission('manage_settings'), async (req, res) => {
  const { account_type: accountType, legal_name: legalName, pan_vat: panVat, registration_number: registrationNumber, address, city, documents } = req.body ?? {};
  requireFields(req.body, ['account_type', 'legal_name']);
  const submission = await withTx(async (client) => {
    const { rows } = await client.query(
      `insert into kyc_submissions (merchant_id, account_type, legal_name, pan_vat, registration_number,
              address, city, payload, status, submitted_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'submitted',$9) returning *`,
      [MID(req), accountType, legalName, panVat ?? null, registrationNumber ?? null,
        address ?? null, city ?? null, { documents: documents ?? [] }, req.user.id]);
    for (const doc of documents ?? []) {
      await client.query(
        `insert into merchant_documents (merchant_id, kind, file_name, file_url) values ($1,$2,$3,$4)`,
        [MID(req), doc.kind ?? 'other', doc.file_name ?? 'document', doc.file_url ?? '']);
    }
    await client.query("update merchants set status = 'under_review', legal_name = $2 where id = $1", [MID(req), legalName]);
    await auditLog(client, { merchantId: MID(req), actorUserId: req.user.id, action: 'kyc.submitted', targetType: 'kyc_submission', targetId: rows[0].id });
    return rows[0];
  });
  res.status(201).json({ submission });
});

/* ---------------------------------------------------------------- audit --- */
tenantRouter.get('/audit-logs', async (req, res) => {
  const { limit, offset } = pagination(req.query);
  const rows = await many(
    `select a.*, u.email as actor_email from audit_logs a left join users u on u.id = a.actor_user_id
      where a.merchant_id = $1 order by a.created_at desc limit $2 offset $3`, [MID(req), limit, offset]);
  res.json({ data: rows, limit, offset });
});

/* -------------------------------------------------------------- providers --- */
tenantRouter.get('/providers', async (req, res) => {
  const accounts = await many(
    'select id, provider, mode, status, external_merchant_id, created_at from provider_accounts where merchant_id = $1', [MID(req)]);
  res.json({ available: listProviders(), configured: accounts });
});

tenantRouter.post('/providers', requirePermission('manage_settings'), async (req, res) => {
  const { provider, mode, credentials, external_merchant_id: externalMerchantId } = req.body ?? {};
  requireFields(req.body, ['provider']);
  const m = oneOf(mode || 'sandbox', ['sandbox', 'live'], 'mode');
  if (m === 'live' && !req.merchant.live_enabled) throw forbidden('Live provider credentials require a verified account');
  const known = listProviders().find((p) => p.id === provider);
  if (!known) throw bad(`Unknown provider "${provider}"`);
  if (known.status === 'not_integrated') {
    throw unavailable(`${known.displayName} is not integrated. ${known.reason}`, { requires: known.requires });
  }
  const result = await withTx(async (client) => {
    const { rows } = await client.query(
      `insert into provider_accounts (merchant_id, provider, mode, status, external_merchant_id)
       values ($1,$2,$3,'pending',$4)
       on conflict (merchant_id, provider, mode) do update
         set external_merchant_id = coalesce(excluded.external_merchant_id, provider_accounts.external_merchant_id)
       returning *`, [MID(req), provider, m, externalMerchantId ?? null]);
    const account = rows[0];
    for (const [keyName, value] of Object.entries(credentials ?? {})) {
      if (!value) continue;
      await client.query(
        `insert into provider_credentials (provider_account_id, key_name, value_encrypted)
         values ($1,$2,$3)
         on conflict (provider_account_id, key_name) do update set value_encrypted = excluded.value_encrypted, rotated_at = now()`,
        [account.id, keyName, encryptSecret(value)]);
    }
    await client.query("update provider_accounts set status = 'active' where id = $1", [account.id]);
    await auditLog(client, { merchantId: MID(req), actorUserId: req.user.id, action: 'provider.configured', metadata: { provider, mode: m } });
    return account;
  });
  res.status(201).json({ provider_account: result, note: 'Credentials are encrypted at rest and never returned by the API.' });
});
