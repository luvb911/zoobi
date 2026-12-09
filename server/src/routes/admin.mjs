import express from 'express';
import { one, many, withTx } from '../db.mjs';
import { notFound, conflict, requireFields, oneOf, pagination } from '../lib.mjs';
import { requireAdmin } from '../auth.mjs';
import { auditLog } from '../services.mjs';
import { platformIntegrity } from '../ledger.mjs';
import { listProviders } from '../providers/index.mjs';

export const adminRouter = express.Router();
adminRouter.use(requireAdmin);

adminRouter.get('/overview', async (_req, res) => {
  const totals = await one(
    `select
       (select count(*) from merchants) as merchants,
       (select count(*) from merchants where status = 'live') as live_merchants,
       (select count(*) from merchants where status = 'under_review') as under_review,
       (select coalesce(sum(amount_minor),0) from payments where status in ('captured','partially_refunded','refunded')) as gmv,
       (select coalesce(sum(fee_minor),0) from payments where status in ('captured','partially_refunded','refunded')) as revenue,
       (select count(*) from payouts where status = 'pending_approval') as payouts_waiting,
       (select count(*) from kyc_submissions where status in ('submitted','under_review')) as kyc_waiting,
       (select count(*) from risk_events where status = 'open') as open_risk,
       (select count(*) from support_tickets where status = 'open') as open_tickets`);
  const recent = await many(
    `select m.id, m.name, m.status, m.created_at, m.account_type from merchants m order by m.created_at desc limit 8`);
  const integrity = await withTx((client) => platformIntegrity(client));
  res.json({ totals, recent_merchants: recent, integrity });
});

adminRouter.get('/merchants', async (req, res) => {
  const { limit, offset } = pagination(req.query, { defaultLimit: 50 });
  const status = req.query.status || null;
  const rows = await many(
    `select m.*, u.email as owner_email,
            (select coalesce(sum(p.amount_minor),0) from payments p where p.merchant_id = m.id and p.status in ('captured','partially_refunded','refunded')) as gmv
       from merchants m
       left join merchant_members mm on mm.merchant_id = m.id and mm.role = 'owner'
       left join users u on u.id = mm.user_id
      where ($1::text is null or m.status = $1)
      order by m.created_at desc limit $2 offset $3`, [status, limit, offset]);
  res.json({ data: rows, limit, offset });
});

adminRouter.get('/merchants/:id', async (req, res) => {
  const merchant = await one('select * from merchants where id = $1', [req.params.id]);
  if (!merchant) throw notFound('Merchant not found');
  const kyc = await many('select * from kyc_submissions where merchant_id = $1 order by created_at desc', [merchant.id]);
  const payments = await many('select id, amount_minor, status, provider, created_at from payments where merchant_id = $1 order by created_at desc limit 20', [merchant.id]);
  res.json({ merchant, kyc, payments });
});

adminRouter.post('/merchants/:id/approve', async (req, res) => {
  const merchant = await one('select * from merchants where id = $1', [req.params.id]);
  if (!merchant) throw notFound('Merchant not found');
  const updated = await withTx(async (client) => {
    const { rows } = await client.query(
      `update merchants set status = 'live', live_enabled = true where id = $1 returning *`, [merchant.id]);
    await client.query(
      `update kyc_submissions set status = 'approved', reviewed_by = $2, reviewed_at = now(), review_notes = $3
        where merchant_id = $1 and status in ('submitted','under_review')`,
      [merchant.id, req.user.id, req.body?.notes ?? null]);
    await client.query(
      `insert into notifications (merchant_id, kind, title, body)
       values ($1,'account','Account approved','Live payments are now enabled for your ZOOBI account.')`, [merchant.id]);
    await auditLog(client, { merchantId: merchant.id, actorUserId: req.user.id, actorType: 'admin', action: 'merchant.approved', targetType: 'merchant', targetId: merchant.id, metadata: { notes: req.body?.notes ?? null } });
    return rows[0];
  });
  res.json({ merchant: updated });
});

adminRouter.post('/merchants/:id/reject', async (req, res) => {
  requireFields(req.body, ['reason']);
  const updated = await withTx(async (client) => {
    const { rows } = await client.query(
      `update merchants set status = 'rejected', live_enabled = false where id = $1 returning *`, [req.params.id]);
    if (!rows[0]) throw notFound('Merchant not found');
    await client.query(
      `update kyc_submissions set status = 'rejected', reviewed_by = $2, reviewed_at = now(), review_notes = $3
        where merchant_id = $1 and status in ('submitted','under_review')`,
      [req.params.id, req.user.id, req.body.reason]);
    await auditLog(client, { merchantId: req.params.id, actorUserId: req.user.id, actorType: 'admin', action: 'merchant.rejected', metadata: { reason: req.body.reason } });
    return rows[0];
  });
  res.json({ merchant: updated });
});

adminRouter.post('/merchants/:id/suspend', async (req, res) => {
  const updated = await withTx(async (client) => {
    const { rows } = await client.query(
      `update merchants set status = 'suspended', live_enabled = false where id = $1 returning *`, [req.params.id]);
    if (!rows[0]) throw notFound('Merchant not found');
    await client.query('update api_keys set revoked_at = now() where merchant_id = $1 and revoked_at is null', [req.params.id]);
    await auditLog(client, { merchantId: req.params.id, actorUserId: req.user.id, actorType: 'admin', action: 'merchant.suspended', metadata: { reason: req.body?.reason ?? null } });
    return rows[0];
  });
  res.json({ merchant: updated });
});

adminRouter.post('/merchants/:id/reactivate', async (req, res) => {
  const updated = await withTx(async (client) => {
    const { rows } = await client.query(
      `update merchants set status = 'sandbox', live_enabled = false where id = $1 returning *`, [req.params.id]);
    if (!rows[0]) throw notFound('Merchant not found');
    await auditLog(client, { merchantId: req.params.id, actorUserId: req.user.id, actorType: 'admin', action: 'merchant.reactivated' });
    return rows[0];
  });
  res.json({ merchant: updated });
});

adminRouter.get('/kyc', async (req, res) => {
  const rows = await many(
    `select k.*, m.name as merchant_name, m.slug, u.email as submitter_email
       from kyc_submissions k join merchants m on m.id = k.merchant_id
       left join users u on u.id = k.submitted_by
      where ($1::text is null or k.status = $1)
      order by k.created_at desc limit 100`, [req.query.status || null]);
  res.json({ data: rows });
});

adminRouter.post('/kyc/:id/review', async (req, res) => {
  const { decision, notes } = req.body ?? {};
  requireFields(req.body, ['decision']);
  oneOf(decision, ['approved', 'rejected', 'more_info'], 'decision');
  const row = await withTx(async (client) => {
    const { rows } = await client.query(
      `update kyc_submissions set status = $2, reviewed_by = $3, reviewed_at = now(), review_notes = $4
        where id = $1 returning *`, [req.params.id, decision, req.user.id, notes ?? null]);
    if (!rows[0]) throw notFound('Submission not found');
    if (decision === 'approved') {
      await client.query(`update merchants set status = 'live', live_enabled = true where id = $1`, [rows[0].merchant_id]);
    } else if (decision === 'more_info') {
      await client.query(`update merchants set status = 'pending_kyc' where id = $1`, [rows[0].merchant_id]);
    } else {
      await client.query(`update merchants set status = 'rejected', live_enabled = false where id = $1`, [rows[0].merchant_id]);
    }
    await auditLog(client, { merchantId: rows[0].merchant_id, actorUserId: req.user.id, actorType: 'admin', action: `kyc.${decision}`, targetType: 'kyc_submission', targetId: req.params.id, metadata: { notes: notes ?? null } });
    return rows[0];
  });
  res.json({ submission: row });
});

adminRouter.get('/payouts', async (req, res) => {
  const rows = await many(
    `select p.*, b.name as beneficiary_name, b.account_number, m.name as merchant_name
       from payouts p join beneficiaries b on b.id = p.beneficiary_id join merchants m on m.id = p.merchant_id
      where ($1::text is null or p.status = $1) order by p.created_at desc limit 100`, [req.query.status || null]);
  res.json({ data: rows });
});

adminRouter.post('/payouts/:id/approve', async (req, res) => {
  const row = await withTx(async (client) => {
    const { rows } = await client.query(
      `update payouts set status = 'processing', approved_by = $2, approved_at = now()
        where id = $1 and status = 'pending_approval' returning *`, [req.params.id, req.user.id]);
    if (!rows[0]) throw conflict('Payout is not awaiting approval');
    await auditLog(client, { merchantId: rows[0].merchant_id, actorUserId: req.user.id, actorType: 'admin', action: 'payout.approved_by_admin', targetType: 'payout', targetId: rows[0].id });
    return rows[0];
  });
  res.json({ payout: row });
});

adminRouter.get('/audit-logs', async (req, res) => {
  const { limit, offset } = pagination(req.query, { defaultLimit: 100 });
  const rows = await many(
    `select a.*, u.email as actor_email, m.name as merchant_name from audit_logs a
       left join users u on u.id = a.actor_user_id left join merchants m on m.id = a.merchant_id
      where ($1::text is null or a.action = $1)
      order by a.created_at desc limit $2 offset $3`, [req.query.action || null, limit, offset]);
  res.json({ data: rows, limit, offset });
});

adminRouter.get('/risk-events', async (_req, res) => {
  const rows = await many(
    `select r.*, m.name as merchant_name from risk_events r join merchants m on m.id = r.merchant_id
      order by case r.severity when 'high' then 0 when 'medium' then 1 else 2 end, r.created_at desc limit 100`);
  res.json({ data: rows });
});

adminRouter.post('/risk-events/:id/resolve', async (req, res) => {
  oneOf(req.body?.status || 'resolved', ['reviewing', 'resolved', 'dismissed'], 'status');
  const row = await one(
    `update risk_events set status = $2 where id = $1 returning *`, [req.params.id, req.body?.status || 'resolved']);
  if (!row) throw notFound('Risk event not found');
  res.json({ risk_event: row });
});

adminRouter.get('/integrity', async (_req, res) => {
  res.json(await withTx((client) => platformIntegrity(client)));
});

adminRouter.get('/settings', async (_req, res) => {
  const rows = await many('select key, value, updated_at from platform_settings order by key');
  res.json({ data: rows });
});

adminRouter.patch('/settings/:key', async (req, res) => {
  requireFields(req.body, ['value']);
  const row = await one(
    `insert into platform_settings (key, value) values ($1,$2)
     on conflict (key) do update set value = excluded.value, updated_at = now() returning *`,
    [req.params.key, JSON.stringify(req.body.value)]);
  await auditLog(null, { actorUserId: req.user.id, actorType: 'admin', action: 'platform.setting_changed', metadata: { key: req.params.key, value: req.body.value } });
  res.json({ setting: row });
});

adminRouter.get('/providers', (_req, res) => res.json({ providers: listProviders() }));

adminRouter.get('/support-tickets', async (_req, res) => {
  const rows = await many('select * from support_tickets order by created_at desc limit 100');
  res.json({ data: rows });
});

adminRouter.patch('/support-tickets/:id', async (req, res) => {
  oneOf(req.body?.status || 'resolved', ['open', 'pending', 'resolved', 'closed'], 'status');
  const row = await one('update support_tickets set status = $2 where id = $1 returning *', [req.params.id, req.body?.status || 'resolved']);
  if (!row) throw notFound('Ticket not found');
  res.json({ ticket: row });
});
