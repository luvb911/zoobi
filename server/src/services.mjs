/**
 * ZOOBI domain services.
 *
 * Every money-moving function runs inside one SQL transaction, locks the rows it
 * depends on, and writes its ledger entry in the same transaction. If anything
 * fails, nothing moves.
 */
import { withTx, withTenant, one, many, query } from './db.mjs';
import {
  AppError, bad, notFound, conflict, forbidden, unavailable,
  computeFee, prefixedId, randomToken, encryptSecret, decryptSecret, sha256,
} from './lib.mjs';
import {
  postTransaction, captureLines, refundLines, settlementLines,
  sandboxTopUpLines, payoutLines, merchantBalances,
} from './ledger.mjs';
import { getProvider, assertProviderUsable } from './providers/index.mjs';
import { enqueueWebhook } from './webhooks.mjs';

/* ------------------------------------------------------------------ audit --- */
export async function auditLog(client, {
  merchantId = null, actorUserId = null, actorType = 'user', action,
  targetType = null, targetId = null, metadata = {}, ip = null, userAgent = null,
}) {
  const runner = client ?? { query };
  await runner.query(
    `insert into audit_logs (merchant_id, actor_user_id, actor_type, action, target_type, target_id, metadata, ip, user_agent)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [merchantId, actorUserId, actorType, action, targetType, targetId, metadata, ip, userAgent],
  );
}

/* --------------------------------------------------------------- merchants --- */
const SLUG_RE = /^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/;

export function slugify(name) {
  const base = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  return base.length >= 3 ? base : `zoobi-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5)}`;
}

export async function createMerchant({ userId, name, accountType = 'business', slug, currency = 'NPR', website = null, supportEmail = null }) {
  if (!SLUG_RE.test(slug || slugify(name))) throw bad('slug must be 3-40 characters: lowercase letters, numbers, hyphens');
  const finalSlug = slug || slugify(name);

  return withTx(async (client) => {
    const existing = await client.query('select id from merchants where lower(slug) = lower($1)', [finalSlug]);
    if (existing.rows[0]) throw conflict('That workspace URL is already taken', { slug: finalSlug });

    const { rows } = await client.query(
      `insert into merchants (name, slug, legal_name, account_type, currency, status, live_enabled, website, support_email)
       values ($1,$2,$1,$3,$4,'sandbox',false,$5,$6) returning *`,
      [name, finalSlug, accountType, currency, website, supportEmail],
    );
    const merchant = rows[0];
    await client.query(
      `insert into merchant_members (merchant_id, user_id, role, status) values ($1,$2,'owner','active')`,
      [merchant.id, userId],
    );
    // Sandbox is usable immediately: no provider contract needed for test money.
    await client.query(
      `insert into provider_accounts (merchant_id, provider, mode, status) values ($1,'sandbox','sandbox','active')`,
      [merchant.id],
    );
    await auditLog(client, { merchantId: merchant.id, actorUserId: userId, action: 'merchant.created', targetType: 'merchant', targetId: merchant.id, metadata: { name, accountType } });
    return merchant;
  });
}

export async function merchantsForUser(userId) {
  return many(
    `select m.id, m.name, m.slug, m.status, m.live_enabled, m.currency, m.account_type, mm.role, m.created_at
       from merchants m join merchant_members mm on mm.merchant_id = m.id
      where mm.user_id = $1 and mm.status = 'active'
      order by m.created_at asc`,
    [userId],
  );
}

/* ------------------------------------------------------------- dashboard --- */
export async function dashboardSummary(merchantId, { days = 30 } = {}) {
  return withTenant(merchantId, async (client) => {
    const since = new Date(Date.now() - days * 864e5);
    const totals = await client.query(
      `select
         coalesce(sum(amount_minor) filter (where status in ('captured','partially_refunded','refunded')), 0) as collected,
         count(*) filter (where status = 'captured') as successful,
         count(*) filter (where status = 'failed') as failed,
         count(*) filter (where status = 'pending') as pending,
         coalesce(sum(fee_minor) filter (where status in ('captured','partially_refunded','refunded')), 0) as fees
       from payments where merchant_id = $1 and created_at >= $2`,
      [merchantId, since],
    );
    const refunded = await client.query(
      `select coalesce(sum(amount_minor) filter (where status = 'processed'), 0) as processed,
              count(*) filter (where status = 'processed') as count
         from refunds where merchant_id = $1 and created_at >= $2`, [merchantId, since],
    );
    const payouts = await client.query(
      `select coalesce(sum(amount_minor) filter (where status = 'completed'), 0) as completed,
              count(*) filter (where status = 'completed') as count
         from payouts where merchant_id = $1 and created_at >= $2`, [merchantId, since],
    );
    const pendingSettlement = await client.query(
      `select coalesce(sum(net_minor) filter (where status in ('pending','in_transit')), 0) as net,
              count(*) filter (where status in ('pending','in_transit')) as count
         from settlements where merchant_id = $1`, [merchantId],
    );
    const series = await client.query(
      `select to_char(d.day, 'YYYY-MM-DD') as day,
              coalesce(sum(p.amount_minor) filter (where p.status in ('captured','partially_refunded','refunded')), 0) as gross,
              coalesce(sum(p.fee_minor) filter (where p.status in ('captured','partially_refunded','refunded')), 0) as fee,
              count(p.id) filter (where p.status = 'captured') as count
         from generate_series(date_trunc('day', $2::timestamptz), date_trunc('day', now()), '1 day') as d(day)
         left join payments p on p.merchant_id = $1 and date_trunc('day', p.created_at) = d.day
        group by d.day order by d.day`,
      [merchantId, since],
    );
    const methods = await client.query(
      `select coalesce(method, provider) as method, count(*) as count, coalesce(sum(amount_minor),0) as gross
         from payments where merchant_id = $1 and status in ('captured','partially_refunded','refunded')
          and created_at >= $2 group by 1 order by gross desc`,
      [merchantId, since],
    );
    const recent = await client.query(
      `select p.id, p.amount_minor, p.currency, p.status, p.method, p.provider, p.created_at,
              o.receipt, o.description, c.name as customer_name
         from payments p left join orders o on o.id = p.order_id left join customers c on c.id = o.customer_id
        where p.merchant_id = $1 order by p.created_at desc limit 8`, [merchantId],
    );
    const balances = await merchantBalances(client, merchantId);

    return {
      range_days: days,
      collected_minor: Number(totals.rows[0].collected),
      fees_minor: Number(totals.rows[0].fees),
      refunded_minor: Number(refunded.rows[0].processed),
      refund_count: Number(refunded.rows[0].count),
      payouts_minor: Number(payouts.rows[0].completed),
      payout_count: Number(payouts.rows[0].count),
      successful: Number(totals.rows[0].successful),
      failed: Number(totals.rows[0].failed),
      pending: Number(totals.rows[0].pending),
      pending_settlement_minor: Number(pendingSettlement.rows[0].net),
      pending_settlement_count: Number(pendingSettlement.rows[0].count),
      balance_pending_minor: balances.pending_minor,
      balance_wallet_minor: balances.wallet_minor,
      series: series.rows.map((r) => ({ day: r.day, gross_minor: Number(r.gross), fee_minor: Number(r.fee), count: Number(r.count) })),
      methods: methods.rows.map((r) => ({ method: r.method, count: Number(r.count), gross_minor: Number(r.gross) })),
      recent: recent.rows,
    };
  });
}

/* ----------------------------------------------------------------- orders --- */
export async function createOrder(merchantId, { amountMinor, currency = 'NPR', description, receipt, customer, notes = {}, expiresInMinutes }) {
  return withTx(async (client) => {
    const ref = receipt || prefixedId('rcpt', 12);
    const dup = await client.query('select id from orders where merchant_id = $1 and receipt = $2', [merchantId, ref]);
    if (dup.rows[0]) throw conflict('An order with that receipt already exists', { receipt: ref });

    let customerId = null;
    if (customer?.email || customer?.phone || customer?.name) {
      const found = customer.email
        ? await client.query('select id from customers where merchant_id = $1 and lower(email) = lower($2)', [merchantId, customer.email])
        : { rows: [] };
      if (found.rows[0]) {
        customerId = found.rows[0].id;
        await client.query('update customers set name = coalesce($2, name), phone = coalesce($3, phone) where id = $1',
          [customerId, customer.name ?? null, customer.phone ?? null]);
      } else {
        const created = await client.query(
          'insert into customers (merchant_id, name, email, phone) values ($1,$2,$3,$4) returning id',
          [merchantId, customer.name ?? null, customer.email ?? null, customer.phone ?? null],
        );
        customerId = created.rows[0].id;
      }
    }

    const { rows } = await client.query(
      `insert into orders (merchant_id, receipt, amount_minor, currency, description, customer_id, notes, expires_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
      [merchantId, ref, amountMinor, currency, description ?? null, customerId, notes,
        expiresInMinutes ? new Date(Date.now() + expiresInMinutes * 60000) : null],
    );
    return rows[0];
  });
}

/* --------------------------------------------------------------- payments --- */
async function loadCredentials(client, merchantId, providerId, mode) {
  const { rows } = await client.query(
    `select pa.id, pa.config,
            coalesce(json_object_agg(pc.key_name, pc.value_encrypted) filter (where pc.key_name is not null), '{}'::json) as secrets
       from provider_accounts pa
       left join provider_credentials pc on pc.provider_account_id = pa.id
      where pa.merchant_id = $1 and pa.provider = $2 and pa.mode = $3 and pa.status <> 'disabled'
      group by pa.id`,
    [merchantId, providerId, mode],
  );
  if (!rows[0]) return null;
  const creds = {};
  for (const [k, v] of Object.entries(rows[0].secrets || {})) creds[k] = decryptSecret(v);
  return { accountId: rows[0].id, config: rows[0].config || {}, ...creds };
}

export async function startPayment({
  merchantId, merchant, orderId = null, paymentLinkId = null, amountMinor = null,
  provider: providerId = 'sandbox', mode, idempotencyKey = null, customer = null,
  returnUrl = null, webUrl = null,
}) {
  const provider = getProvider(providerId);
  const effectiveMode = mode || (providerId === 'sandbox' ? 'sandbox' : (merchant.live_enabled ? 'live' : 'sandbox'));
  assertProviderUsable(provider, effectiveMode);
  if (effectiveMode === 'live' && !merchant.live_enabled) {
    throw forbidden('This account is not enabled for live payments. Complete verification first.');
  }

  const result = await withTx(async (client) => {
    let order = null;
    if (orderId) {
      const { rows } = await client.query('select * from orders where id = $1 and merchant_id = $2 for update', [orderId, merchantId]);
      order = rows[0];
      if (!order) throw notFound('Order not found');
      if (order.status === 'paid') throw conflict('This order is already paid', { order_id: order.id });
      if (order.status === 'cancelled') throw conflict('This order was cancelled');
      if (order.expires_at && new Date(order.expires_at) < new Date()) throw conflict('This order has expired');
    }
    const amount = order ? order.amount_minor : amountMinor;
    if (!amount || amount <= 0) throw bad('amount is required (in paisa)');

    if (idempotencyKey) {
      const existing = await client.query(
        'select * from payments where merchant_id = $1 and idempotency_key = $2', [merchantId, idempotencyKey],
      );
      if (existing.rows[0]) return { payment: existing.rows[0], reused: true };
    }

    const { rows } = await client.query(
      `insert into payments (merchant_id, order_id, payment_link_id, provider, amount_minor, currency,
                             status, mode, idempotency_key)
       values ($1,$2,$3,$4,$5,$6,'created',$7,$8) returning *`,
      [merchantId, order?.id ?? null, paymentLinkId, providerId, amount,
        order?.currency || merchant.currency || 'NPR', effectiveMode, idempotencyKey],
    );
    const payment = rows[0];
    if (order) await client.query("update orders set status = 'attempted' where id = $1", [order.id]);
    return { payment, order, reused: false };
  });

  if (result.reused) return { payment: result.payment, redirect: null, reused: true };

  const { payment, order } = result;
  const creds = await withTx((client) => loadCredentials(client, merchantId, providerId, effectiveMode));
  const base = webUrl || process.env.PUBLIC_WEB_URL || 'http://localhost:8080';
  const started = Date.now();

  try {
    const init = await provider.initiatePayment({
      payment: { ...payment, customer_name: customer?.name, customer_email: customer?.email, customer_phone: customer?.phone },
      order,
      credentials: creds || {},
      webUrl: base,
      returnUrl: returnUrl || `${base}/app/checkout.html?payment=${payment.id}`,
      failureUrl: `${base}/app/checkout.html?payment=${payment.id}&failed=1`,
    });

    const updated = await withTx(async (client) => {
      const { rows } = await client.query(
        `update payments set provider_payment_id = $2, status = 'pending' where id = $1 returning *`,
        [payment.id, init.providerReference],
      );
      await client.query(
        `insert into payment_attempts (payment_id, provider, provider_reference, status, request, response, http_status, latency_ms)
         values ($1,$2,$3,'initiated',$4,$5,$6,$7)`,
        [payment.id, providerId, init.providerReference,
          { amount_minor: payment.amount_minor, mode: effectiveMode },
          { redirect_url: init.redirectUrl, expires_at: init.expiresAt }, 200, Date.now() - started],
      );
      return rows[0];
    });

    return { payment: updated, redirect: init.redirectUrl, method: init.method, fields: init.fields ?? null };
  } catch (err) {
    await withTx(async (client) => {
      await client.query(`update payments set status = 'failed', failure_code = $2, failure_reason = $3 where id = $1`,
        [payment.id, err.code || 'provider_error', err.message]);
      await client.query(
        `insert into payment_attempts (payment_id, provider, status, response, http_status, latency_ms)
         values ($1,$2,'failed',$3,$4,$5)`,
        [payment.id, providerId, { error: err.message, code: err.code }, err.httpStatus || 502, Date.now() - started],
      );
    });
    throw new AppError(err.httpStatus || 502, err.code || 'provider_error', err.message, err.details);
  }
}

/** Server-side verification. Never trust a browser callback. */
export async function verifyPayment(merchantId, paymentId, { actorUserId = null } = {}) {
  const payment = await one(
    `select p.*, m.fee_bps, m.fee_fixed_minor, m.currency as merchant_currency
       from payments p join merchants m on m.id = p.merchant_id
      where p.id = $1 and p.merchant_id = $2`, [paymentId, merchantId],
  );
  if (!payment) throw notFound('Payment not found');
  if (payment.status === 'captured' || payment.status === 'partially_refunded') {
    return { payment, already_captured: true };
  }
  if (!payment.provider_payment_id) throw conflict('This payment was never sent to a provider');

  const provider = getProvider(payment.provider);
  const creds = await withTx((client) => loadCredentials(client, merchantId, payment.provider, payment.mode));
  const check = await provider.verifyPayment({
    providerReference: payment.provider_payment_id, payment, credentials: creds || {},
  });

  if (check.status === 'captured') {
    const captured = await capturePayment({ merchantId, paymentId, verification: check, actorUserId });
    return { payment: captured, already_captured: false };
  }
  if (check.status === 'failed' || check.status === 'cancelled') {
    const updated = await withTx(async (client) => {
      const { rows } = await client.query(
        `update payments set status = $2, failure_code = $3, failure_reason = $4
          where id = $1 and status not in ('captured','partially_refunded','refunded') returning *`,
        [paymentId, check.status === 'failed' ? 'failed' : 'cancelled',
          check.failureCode || null, check.failureReason || 'Provider reported the payment did not complete'],
      );
      return rows[0] ?? payment;
    });
    return { payment: updated, already_captured: false };
  }
  return { payment, already_captured: false, pending: true };
}

/** The single place a payment becomes money. Idempotent. */
export async function capturePayment({ merchantId, paymentId, verification, actorUserId = null }) {
  return withTx(async (client) => {
    const { rows } = await client.query(
      `select p.*, m.fee_bps, m.fee_fixed_minor from payments p
         join merchants m on m.id = p.merchant_id
        where p.id = $1 and p.merchant_id = $2 for update`, [paymentId, merchantId],
    );
    const payment = rows[0];
    if (!payment) throw notFound('Payment not found');
    if (payment.status === 'captured' || payment.status === 'partially_refunded') return payment;

    if (verification.amountMinor && verification.amountMinor !== payment.amount_minor) {
      await client.query(`update payments set status='failed', failure_code='amount_mismatch',
        failure_reason=$2 where id=$1`, [paymentId, `Provider reported ${verification.amountMinor} paisa`]);
      throw new AppError(409, 'amount_mismatch', 'Provider-reported amount does not match the order amount');
    }

    const fee = computeFee(payment.amount_minor, payment.fee_bps, payment.fee_fixed_minor);
    const { rows: updatedRows } = await client.query(
      `update payments set status = 'captured', fee_minor = $2, net_minor = $3,
              captured_at = now(), method = coalesce($4, method), failure_code = null, failure_reason = null
        where id = $1 returning *`,
      [paymentId, fee, payment.amount_minor - fee, verification.method ?? null],
    );
    const updated = updatedRows[0];

    await postTransaction(client, {
      merchantId,
      kind: 'payment_captured',
      referenceType: 'payment',
      referenceId: paymentId,
      idempotencyKey: `capture:${paymentId}`,
      description: `Payment captured ${payment.amount_minor} paisa, fee ${fee}`,
      lines: captureLines({ grossMinor: payment.amount_minor, feeMinor: fee }),
      currency: payment.currency,
    });

    if (fee > 0) {
      await client.query(
        `insert into platform_fees (merchant_id, payment_id, kind, amount_minor, currency, bps)
         values ($1,$2,'processing',$3,$4,$5)`, [merchantId, paymentId, fee, payment.currency, payment.fee_bps],
      );
    }
    if (payment.order_id) {
      await client.query("update orders set status = 'paid' where id = $1", [payment.order_id]);
    }
    if (payment.payment_link_id) {
      await client.query(
        `update payment_links set payments_count = payments_count + 1,
                status = case when payments_count + 1 >= max_payments then 'paid' else status end
          where id = $1`, [payment.payment_link_id],
      );
    }
    await auditLog(client, {
      merchantId, actorUserId, actorType: actorUserId ? 'user' : 'system',
      action: 'payment.captured', targetType: 'payment', targetId: paymentId,
      metadata: { amount_minor: payment.amount_minor, fee_minor: fee, provider: payment.provider },
    });
    await enqueueWebhook(client, merchantId, 'payment.captured', {
      id: paymentId, amount_minor: payment.amount_minor, fee_minor: fee,
      net_minor: payment.amount_minor - fee, currency: payment.currency,
      status: 'captured', provider: payment.provider, order_id: payment.order_id,
    });
    return updated;
  });
}

/* ---------------------------------------------------------------- refunds --- */
export async function createRefund({ merchantId, paymentId, amountMinor, reason = null, idempotencyKey = null, userId = null }) {
  return withTx(async (client) => {
    const { rows } = await client.query(
      `select * from payments where id = $1 and merchant_id = $2 for update`, [paymentId, merchantId],
    );
    const payment = rows[0];
    if (!payment) throw notFound('Payment not found');
    if (!['captured', 'partially_refunded'].includes(payment.status)) {
      throw conflict(`Only captured payments can be refunded (this one is ${payment.status})`);
    }
    if (idempotencyKey) {
      const dup = await client.query('select * from refunds where merchant_id = $1 and idempotency_key = $2', [merchantId, idempotencyKey]);
      if (dup.rows[0]) return dup.rows[0];
    }
    const refunded = await client.query(
      `select coalesce(sum(amount_minor),0) as total from refunds
        where payment_id = $1 and status in ('created','processing','processed')`, [paymentId],
    );
    const already = Number(refunded.rows[0].total);
    const remaining = payment.amount_minor - already;
    if (amountMinor <= 0) throw bad('Refund amount must be positive');
    if (amountMinor > remaining) {
      throw conflict(`Refund exceeds the refundable balance of ${remaining} paisa`, { refundable_minor: remaining });
    }

    const provider = getProvider(payment.provider);
    let status = 'processing';
    let providerRefundId = null;
    let note = null;

    if (provider.capabilities.refunds) {
      try {
        const res = await provider.refundPayment({ payment, refund: { amount_minor: amountMinor }, amountMinor });
        status = 'processed';
        providerRefundId = res.providerRefundId;
      } catch (err) {
        if (err.code === 'refund_not_supported') { status = 'processing'; note = err.message; }
        else throw new AppError(err.httpStatus || 502, err.code || 'refund_failed', err.message);
      }
    } else {
      note = `${provider.displayName} does not expose a refund API. Complete the refund in the ${provider.displayName} merchant dashboard, then mark it processed here.`;
    }

    const { rows: created } = await client.query(
      `insert into refunds (merchant_id, payment_id, amount_minor, reason, status, provider_refund_id, idempotency_key, created_by, processed_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
      [merchantId, paymentId, amountMinor, reason, status, providerRefundId, idempotencyKey, userId,
        status === 'processed' ? new Date() : null],
    );
    const refund = created[0];

    if (status === 'processed') {
      await postRefundLedger(client, { merchantId, payment, refund });
      await client.query(
        `update payments set status = $2 where id = $1`,
        [paymentId, already + amountMinor >= payment.amount_minor ? 'refunded' : 'partially_refunded'],
      );
      await enqueueWebhook(client, merchantId, 'refund.processed', {
        id: refund.id, payment_id: paymentId, amount_minor: amountMinor, status: 'processed',
      });
    }
    await auditLog(client, {
      merchantId, actorUserId: userId, action: 'refund.created', targetType: 'refund', targetId: refund.id,
      metadata: { payment_id: paymentId, amount_minor: amountMinor, status, note },
    });
    return { ...refund, note };
  });
}

async function postRefundLedger(client, { merchantId, payment, refund }) {
  await postTransaction(client, {
    merchantId, kind: 'refund_processed', referenceType: 'refund', referenceId: refund.id,
    idempotencyKey: `refund:${refund.id}`,
    description: `Refund of ${refund.amount_minor} paisa for payment ${payment.id}`,
    lines: refundLines({ amountMinor: refund.amount_minor }), currency: payment.currency,
  });
}

/** Finance records a refund that was completed manually in the provider portal. */
export async function markRefundProcessed({ merchantId, refundId, userId = null, providerRefundId = null }) {
  return withTx(async (client) => {
    const { rows } = await client.query(
      `select r.*, p.currency, p.amount_minor as payment_amount
         from refunds r join payments p on p.id = r.payment_id
        where r.id = $1 and r.merchant_id = $2 for update`, [refundId, merchantId],
    );
    const refund = rows[0];
    if (!refund) throw notFound('Refund not found');
    if (refund.status === 'processed') return refund;

    await client.query(
      `update refunds set status = 'processed', processed_at = now(),
              provider_refund_id = coalesce($2, provider_refund_id) where id = $1`,
      [refundId, providerRefundId],
    );
    await postRefundLedger(client, { merchantId, payment: { id: refund.payment_id, currency: refund.currency }, refund });
    const total = await client.query(
      `select coalesce(sum(amount_minor),0) as total from refunds where payment_id = $1 and status = 'processed'`,
      [refund.payment_id],
    );
    await client.query(`update payments set status = $2 where id = $1`,
      [refund.payment_id, Number(total.rows[0].total) >= refund.payment_amount ? 'refunded' : 'partially_refunded']);
    await enqueueWebhook(client, merchantId, 'refund.processed', {
      id: refundId, payment_id: refund.payment_id, amount_minor: refund.amount_minor, status: 'processed',
    });
    await auditLog(client, {
      merchantId, actorUserId: userId, action: 'refund.marked_processed', targetType: 'refund', targetId: refundId,
      metadata: { amount_minor: refund.amount_minor },
    });
    return { ...refund, status: 'processed' };
  });
}

/* ---------------------------------------------------------- payment links --- */
export async function createPaymentLink(merchantId, { title, description = null, amountMinor = null, currency = 'NPR', maxPayments = 1, expiresAt = null, customerFields = null, successMessage = null, userId = null }) {
  return withTx(async (client) => {
    const { rows } = await client.query('select zoobi_short_code(9) as code');
    const code = rows[0].code;
    const { rows: created } = await client.query(
      `insert into payment_links (merchant_id, short_code, title, description, amount_minor, currency,
              max_payments, expires_at, customer_fields, success_message)
       values ($1,$2,$3,$4,$5,$6,$7,$8,coalesce($9,'{"name":true,"email":true,"phone":false}'::jsonb),$10)
       returning *`,
      [merchantId, code, title, description, amountMinor, currency, maxPayments, expiresAt, customerFields, successMessage],
    );
    await auditLog(client, { merchantId, actorUserId: userId, action: 'payment_link.created', targetType: 'payment_link', targetId: created[0].id });
    return created[0];
  });
}

export async function getPublicLink(code) {
  const link = await one(
    `select l.*, m.name as merchant_name, m.logo_url, m.brand_color, m.status as merchant_status
       from payment_links l join merchants m on m.id = l.merchant_id
      where l.short_code = $1`, [code],
  );
  if (!link) throw notFound('This payment link does not exist');
  if (link.status === 'cancelled') throw conflict('This payment link was cancelled');
  if (link.expires_at && new Date(link.expires_at) < new Date()) throw conflict('This payment link has expired');
  if (link.payments_count >= link.max_payments) throw conflict('This payment link has already been paid');
  return link;
}

/* ----------------------------------------------------------- beneficiaries --- */
export async function createBeneficiary(merchantId, { name, type = 'bank', accountNumber, bankCode = null, branch = null, walletProvider = null, userId = null }) {
  if (type === 'bank' && !bankCode) throw bad('bankCode is required for bank beneficiaries');
  if (type === 'wallet' && !walletProvider) throw bad('walletProvider is required for wallet beneficiaries');
  return withTx(async (client) => {
    const { rows } = await client.query(
      `insert into beneficiaries (merchant_id, name, type, account_number, bank_code, branch, wallet_provider)
       values ($1,$2,$3,$4,$5,$6,$7) returning *`,
      [merchantId, name, type, accountNumber, bankCode, branch, walletProvider],
    );
    await auditLog(client, { merchantId, actorUserId: userId, action: 'beneficiary.created', targetType: 'beneficiary', targetId: rows[0].id });
    return rows[0];
  });
}

/* ---------------------------------------------------------------- payouts --- */
export async function createPayout({ merchantId, beneficiaryId, amountMinor, narration = null, idempotencyKey = null, userId = null, mode = 'sandbox' }) {
  if (mode === 'live') {
    throw unavailable(
      'Live payouts are not available yet. ZOOBI has no signed payout partner, so no live transfer can be made.',
      { requires: ['payout partner agreement', 'NRB position confirmed by counsel'], sandbox_alternative: 'Use a sandbox payout to test the workflow.' },
    );
  }
  return withTx(async (client) => {
    const ben = await client.query(
      "select id from beneficiaries where id = $1 and merchant_id = $2 and status = 'active'",
      [beneficiaryId, merchantId],
    );
    if (!ben.rows[0]) throw notFound('Beneficiary not found');
    if (idempotencyKey) {
      const dup = await client.query('select * from payouts where merchant_id = $1 and idempotency_key = $2', [merchantId, idempotencyKey]);
      if (dup.rows[0]) return dup.rows[0];
    }
    const threshold = await client.query(
      `select (value #>> '{}')::bigint as v from platform_settings where key = 'payout_approval_threshold_minor'`,
    ).catch(() => ({ rows: [] }));
    const approvalThreshold = Number(threshold.rows[0]?.v ?? 5_000_000);
    const status = amountMinor >= approvalThreshold ? 'pending_approval' : 'processing';
    const reference = prefixedId('po', 12);

    const { rows } = await client.query(
      `insert into payouts (merchant_id, reference, beneficiary_id, amount_minor, mode, status, narration, idempotency_key, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
      [merchantId, reference, beneficiaryId, amountMinor, mode, status, narration, idempotencyKey, userId],
    );
    await auditLog(client, {
      merchantId, actorUserId: userId, action: 'payout.created', targetType: 'payout', targetId: rows[0].id,
      metadata: { amount_minor: amountMinor, status, mode },
    });
    return rows[0];
  });
}

export async function approvePayout({ merchantId, payoutId, userId, ip, userAgent }) {
  return withTx(async (client) => {
    const { rows } = await client.query('select * from payouts where id = $1 and merchant_id = $2 for update', [payoutId, merchantId]);
    const payout = rows[0];
    if (!payout) throw notFound('Payout not found');
    if (payout.status !== 'pending_approval') throw conflict(`Payout is ${payout.status}, not awaiting approval`);
    await client.query(`update payouts set status = 'processing', approved_by = $2, approved_at = now() where id = $1`, [payoutId, userId]);
    await auditLog(client, {
      merchantId, actorUserId: userId, action: 'payout.approved', targetType: 'payout', targetId: payoutId,
      metadata: { amount_minor: payout.amount_minor }, ip, userAgent,
    });
    return { ...payout, status: 'processing' };
  });
}

/** Executes a sandbox payout against the sandbox wallet. Live is refused upstream. */
export async function processPayout({ merchantId, payoutId, userId = null }) {
  return withTx(async (client) => {
    const { rows } = await client.query('select * from payouts where id = $1 and merchant_id = $2 for update', [payoutId, merchantId]);
    const payout = rows[0];
    if (!payout) throw notFound('Payout not found');
    if (payout.status === 'completed') return payout;
    if (!['processing', 'created'].includes(payout.status)) throw conflict(`Payout is ${payout.status} and cannot be processed`);
    if (payout.mode !== 'sandbox') throw unavailable('Live payouts require a payout partner agreement');

    const balances = await merchantBalances(client, merchantId, payout.currency);
    if (balances.wallet_minor < payout.amount_minor) {
      throw conflict(`Sandbox wallet has ${balances.wallet_minor} paisa; this payout needs ${payout.amount_minor} paisa.`,
        { wallet_minor: balances.wallet_minor, required_minor: payout.amount_minor });
    }

    const ref = prefixedId('sbxpo', 16);
    await postTransaction(client, {
      merchantId, kind: 'payout_sent', referenceType: 'payout', referenceId: payoutId,
      idempotencyKey: `payout:${payoutId}`,
      description: `Sandbox payout ${payout.reference}`,
      lines: payoutLines({ amountMinor: payout.amount_minor }), currency: payout.currency,
    });
    const { rows: updated } = await client.query(
      `update payouts set status = 'completed', provider_reference = $2 where id = $1 returning *`,
      [payoutId, ref],
    );
    await auditLog(client, {
      merchantId, actorUserId: userId, actorType: userId ? 'user' : 'system',
      action: 'payout.completed', targetType: 'payout', targetId: payoutId,
      metadata: { amount_minor: payout.amount_minor, reference: ref },
    });
    await enqueueWebhook(client, merchantId, 'payout.completed', {
      id: payoutId, amount_minor: payout.amount_minor, status: 'completed', reference: payout.reference,
    });
    return updated[0];
  });
}

/** Test funds for the sandbox wallet. Explicitly not real money. */
export async function topUpSandboxWallet({ merchantId, amountMinor, userId = null }) {
  return withTx(async (client) => {
    await postTransaction(client, {
      merchantId, kind: 'sandbox_topup', referenceType: 'sandbox', referenceId: merchantId,
      description: 'Sandbox wallet top-up (test funds, not real money)',
      lines: sandboxTopUpLines({ amountMinor }),
    });
    await auditLog(client, {
      merchantId, actorUserId: userId, action: 'sandbox.topup', metadata: { amount_minor: amountMinor, real_money: false },
    });
    return merchantBalances(client, merchantId);
  });
}

/* ------------------------------------------------------------ settlements --- */
export async function runSettlement({ merchantId, provider = null, userId = null }) {
  return withTx(async (client) => {
    // Refunded money never reaches the merchant, so it must not be settled.
    const { rows: payments } = await client.query(
      `select p.provider, p.currency,
              count(*) as count,
              sum(p.amount_minor) as gross,
              sum(p.fee_minor) as fee,
              coalesce((
                select sum(r.amount_minor) from refunds r
                 join payments p2 on p2.id = r.payment_id
                where p2.merchant_id = $1 and p2.provider = p.provider
                  and p2.settlement_id is null and r.status = 'processed'
              ), 0) as refunded
         from payments p
        where p.merchant_id = $1 and p.status in ('captured','partially_refunded','refunded')
          and p.settlement_id is null and p.captured_at is not null
          and ($2::text is null or p.provider = $2)
        group by p.provider, p.currency`,
      [merchantId, provider],
    );
    if (!payments.length) return { created: 0, settlements: [] };

    const created = [];
    for (const group of payments) {
      const refunded = Number(group.refunded);
      const gross = Math.max(Number(group.gross) - refunded, 0);
      // A refunded payment earns no fee; a partial refund keeps the original fee.
      const fee = Math.min(Number(group.fee), gross);
      const net = gross - fee;
      const { rows } = await client.query(
        `insert into settlements (merchant_id, provider, period_start, period_end, gross_minor, fee_minor, net_minor,
                status, expected_at)
         values ($1,$2, now() - interval '1 day', now(), $3,$4,$5,'in_transit', now() + interval '48 hours')
         returning *`,
        [merchantId, group.provider, gross, fee, net],
      );
      const settlement = rows[0];
      await client.query(
        `update payments set settlement_id = $1
          where merchant_id = $2 and provider = $3 and settlement_id is null and captured_at is not null
            and status in ('captured','partially_refunded','refunded')`,
        [settlement.id, merchantId, group.provider],
      );
      created.push(settlement);
    }
    await auditLog(client, {
      merchantId, actorUserId: userId, action: 'settlement.run', metadata: { count: created.length, provider },
    });
    return { created: created.length, settlements: created };
  });
}

/** Worker: mark settlements that have reached their expected date as settled. */
export async function settleDueSettlements() {
  const due = await many(
    `select * from settlements where status = 'in_transit' and expected_at <= now() limit 50`,
  );
  const results = [];
  for (const settlement of due) {
    try {
      const done = await withTx(async (client) => {
        const { rows } = await client.query(
          `select * from settlements where id = $1 and status = 'in_transit' for update`, [settlement.id],
        );
        const s = rows[0];
        if (!s) return null;
        const lines = settlementLines({ grossMinor: s.gross_minor, feeMinor: s.fee_minor });
        if (lines.length >= 2) {
          await postTransaction(client, {
            merchantId: s.merchant_id, kind: 'settlement_completed', referenceType: 'settlement', referenceId: s.id,
            idempotencyKey: `settle:${s.id}`,
            description: `Settlement ${s.provider} ${s.gross_minor} gross / ${s.fee_minor} fee`,
            lines, currency: 'NPR',
          });
        }
        const { rows: updated } = await client.query(
          `update settlements set status = 'settled', settled_at = now(),
                  bank_reference = $2 where id = $1 returning *`,
          [s.id, `STL-${s.id.slice(0, 8).toUpperCase()}`],
        );
        await enqueueWebhook(client, s.merchant_id, 'settlement.settled', {
          id: s.id, provider: s.provider, net_minor: s.net_minor, status: 'settled',
        });
        return updated[0];
      });
      if (done) results.push(done);
    } catch (err) {
      console.error('[settlement] failed', settlement.id, err.message);
    }
  }
  return results;
}

/* --------------------------------------------------------------- reporting --- */
export async function transactionsList(merchantId, { limit = 25, offset = 0, status = null, provider = null, from = null, to = null, search = null } = {}) {
  return withTenant(merchantId, async (client) => {
    const { rows } = await client.query(
      `select p.id, p.amount_minor, p.fee_minor, p.net_minor, p.currency, p.status, p.method, p.provider,
              p.mode, p.created_at, p.captured_at, p.failure_reason,
              o.receipt, o.description, c.name as customer_name, c.email as customer_email
         from payments p
         left join orders o on o.id = p.order_id
         left join customers c on c.id = o.customer_id
        where p.merchant_id = $1
          and ($2::text is null or p.status = $2)
          and ($3::text is null or p.provider = $3)
          and ($4::timestamptz is null or p.created_at >= $4)
          and ($5::timestamptz is null or p.created_at <= $5)
          and ($6::text is null or o.receipt ilike '%' || $6 || '%' or c.name ilike '%' || $6 || '%' or p.id::text ilike '%' || $6 || '%')
        order by p.created_at desc limit $7 offset $8`,
      [merchantId, status, provider, from, to, search, limit, offset],
    );
    const count = await client.query(
      `select count(*) as total from payments p left join orders o on o.id = p.order_id
        left join customers c on c.id = o.customer_id
        where p.merchant_id = $1
          and ($2::text is null or p.status = $2) and ($3::text is null or p.provider = $3)
          and ($4::timestamptz is null or p.created_at >= $4) and ($5::timestamptz is null or p.created_at <= $5)
          and ($6::text is null or o.receipt ilike '%' || $6 || '%' or c.name ilike '%' || $6 || '%' or p.id::text ilike '%' || $6 || '%')`,
      [merchantId, status, provider, from, to, search],
    );
    return { data: rows, total: Number(count.rows[0].total), limit, offset };
  });
}

export function toCsv(rows, columns) {
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = columns.map((c) => c.label).join(',');
  const body = rows.map((r) => columns.map((c) => esc(typeof c.value === 'function' ? c.value(r) : r[c.key])).join(','));
  return [head, ...body].join('\n');
}

export async function merchantLedger(merchantId, { limit = 100 } = {}) {
  return withTenant(merchantId, async (client) => {
    const { rows } = await client.query(
      `select t.id, t.kind, t.description, t.reference_type, t.reference_id, t.created_at,
              json_agg(json_build_object('code', a.code, 'direction', e.direction, 'amount_minor', e.amount_minor)
                       order by e.direction desc) as entries
         from ledger_transactions t
         join ledger_entries e on e.transaction_id = t.id
         join ledger_accounts a on a.id = e.account_id
        where t.merchant_id = $1
        group by t.id order by t.created_at desc limit $2`,
      [merchantId, limit],
    );
    return rows;
  });
}

export async function ensureWebhookSecret(merchantId) {
  const existing = await one('select id from webhook_endpoints where merchant_id = $1 limit 1', [merchantId]);
  return !!existing;
}

export { withTx, withTenant, one, many, query };
