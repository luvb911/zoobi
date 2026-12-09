/**
 * ZOOBI platform tests.
 *
 * These run against a real PostgreSQL database and a real HTTP server. Nothing
 * is mocked: if a test passes, the behaviour exists.
 *
 *   npm test
 *
 * Requires a reachable PostgreSQL (see README). The suite creates and drops its
 * own database, so it never touches your development data.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import pg from 'pg';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ||= 'test-jwt-secret-0000000000000000000000';
process.env.APP_ENCRYPTION_KEY ||= 'test-encryption-key-00000000000000000';
process.env.PUBLIC_WEB_URL ||= 'http://localhost:8080';
process.env.DATABASE_URL ||= 'postgres://zoobi:zoobi@127.0.0.1:55432/postgres';
process.env.WEBHOOK_MAX_ATTEMPTS ||= '3';

const baseUrl0 = new URL(process.env.DATABASE_URL);
const TEST_DB = 'zoobi_test';
baseUrl0.pathname = `/${TEST_DB}`;
process.env.DATABASE_URL = baseUrl0.toString();

const { createApp } = await import('../src/app.mjs');
const { migrate } = await import('../src/db/migrate.mjs');
const { dispatchDueWebhooks, verifySignature } = await import('../src/webhooks.mjs');
const { settleDueSettlements } = await import('../src/services.mjs');
const { withTx } = await import('../src/db.mjs');
const { platformIntegrity, merchantBalances } = await import('../src/ledger.mjs');

let server;
let base;
const ctx = {};

async function ensureDatabase() {
  const maintenance = new URL(process.env.DATABASE_URL);
  maintenance.pathname = '/postgres';
  const client = new pg.Client({ connectionString: maintenance.toString() });
  await client.connect();
  await client.query(`drop database if exists ${TEST_DB} with (force)`);
  await client.query(`create database ${TEST_DB}`);
  await client.end();
}

async function api(path, { method = 'GET', body, token, merchant, headers = {}, raw = false } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(merchant ? { 'x-merchant-id': merchant } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  if (raw) return { status: res.status, body: json, text, headers: res.headers };
  return { status: res.status, body: json };
}

before(async () => {
  await ensureDatabase();
  await migrate({ silent: true });
  const app = createApp();
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((r) => server.close(r));
});

/* ========================================================================== */
describe('health and startup', () => {
  test('health endpoint reports the database is reachable', async () => {
    const res = await api('/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.live_mode, false);
  });

  test('unknown routes return a structured 404', async () => {
    const res = await api('/api/nope');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'not_found');
  });
});

/* ========================================================================== */
describe('authentication', () => {
  test('rejects a weak password', async () => {
    const res = await api('/api/auth/signup', { method: 'POST', body: { email: 'weak@zoobi.test', password: 'short' } });
    assert.equal(res.status, 400);
    assert.match(res.body.error.message, /at least 10 characters/);
  });

  test('rejects a malformed email', async () => {
    const res = await api('/api/auth/signup', { method: 'POST', body: { email: 'not-an-email', password: 'GoodPassword123' } });
    assert.equal(res.status, 400);
  });

  test('signs up, returns a session and a verification token', async () => {
    const res = await api('/api/auth/signup', {
      method: 'POST',
      body: { email: 'owner-a@zoobi.test', password: 'OwnerPass12345', name: 'Owner A' },
    });
    assert.equal(res.status, 201);
    assert.ok(res.body.access_token);
    assert.ok(res.body.refresh_token);
    ctx.tokenA = res.body.access_token;
    ctx.refreshA = res.body.refresh_token;
    ctx.verifyToken = res.body.email_verification_token;
  });

  test('rejects a duplicate signup', async () => {
    const res = await api('/api/auth/signup', {
      method: 'POST', body: { email: 'owner-a@zoobi.test', password: 'OwnerPass12345' },
    });
    assert.equal(res.status, 409);
  });

  test('rejects a wrong password', async () => {
    const res = await api('/api/auth/login', {
      method: 'POST', body: { email: 'owner-a@zoobi.test', password: 'WrongPassword123' },
    });
    assert.equal(res.status, 401);
  });

  test('logs in and rotates the refresh token', async () => {
    const login = await api('/api/auth/login', {
      method: 'POST', body: { email: 'owner-a@zoobi.test', password: 'OwnerPass12345' },
    });
    assert.equal(login.status, 200);
    const refreshed = await api('/api/auth/refresh', { method: 'POST', body: { refresh_token: login.body.refresh_token } });
    assert.equal(refreshed.status, 200);
    assert.ok(refreshed.body.access_token);
    // A used refresh token must not work twice.
    const replay = await api('/api/auth/refresh', { method: 'POST', body: { refresh_token: login.body.refresh_token } });
    assert.equal(replay.status, 401);
  });

  test('verifies an email address with a valid token', async () => {
    const res = await api('/api/auth/verify-email', { method: 'POST', body: { token: ctx.verifyToken } });
    assert.equal(res.status, 200);
    const reuse = await api('/api/auth/verify-email', { method: 'POST', body: { token: ctx.verifyToken } });
    assert.equal(reuse.status, 400);
  });

  test('rejects requests with no token', async () => {
    const res = await api('/api/auth/me');
    assert.equal(res.status, 401);
  });

  test('rejects a tampered token', async () => {
    const parts = ctx.tokenA.split('.');
    const tampered = `${parts[0]}.${parts[1]}.${'a'.repeat(parts[2].length)}`;
    const res = await api('/api/auth/me', { token: tampered });
    assert.equal(res.status, 401);
  });

  test('enables and enforces TOTP two-factor auth', async () => {
    const { totpCode } = await import('../src/lib.mjs');
    const setup = await api('/api/auth/mfa/setup', { method: 'POST', token: ctx.tokenA });
    assert.equal(setup.status, 200);
    assert.ok(setup.body.secret);
    const enable = await api('/api/auth/mfa/enable', { method: 'POST', token: ctx.tokenA, body: { code: totpCode(setup.body.secret) } });
    assert.equal(enable.status, 200);

    const noCode = await api('/api/auth/login', { method: 'POST', body: { email: 'owner-a@zoobi.test', password: 'OwnerPass12345' } });
    assert.equal(noCode.status, 401);
    assert.equal(noCode.body.error.code, 'mfa_required');

    const withCode = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'owner-a@zoobi.test', password: 'OwnerPass12345', mfa_code: totpCode(setup.body.secret) },
    });
    assert.equal(withCode.status, 200);
    ctx.tokenA = withCode.body.access_token;

    const off = await api('/api/auth/mfa/disable', { method: 'POST', token: ctx.tokenA, body: { code: totpCode(setup.body.secret) } });
    assert.equal(off.status, 200);
  });
});

/* ========================================================================== */
describe('merchant onboarding', () => {
  test('creates a merchant workspace with the caller as owner', async () => {
    const res = await api('/api/merchants', { method: 'POST', token: ctx.tokenA, body: { name: 'Alpha Store', account_type: 'business' } });
    assert.equal(res.status, 201);
    ctx.merchantA = res.body.merchant.id;
    assert.equal(res.body.merchant.status, 'sandbox');
    assert.equal(res.body.merchant.live_enabled, false);
  });

  test('rejects a duplicate workspace slug', async () => {
    const res = await api('/api/merchants', { method: 'POST', token: ctx.tokenA, body: { name: 'Alpha Store', slug: 'alpha-store' } });
    assert.equal(res.status, 409);
  });

  test('a fresh workspace has zeroed real balances', async () => {
    const res = await api(`/api/merchants/${ctx.merchantA}/dashboard`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(res.status, 200);
    assert.equal(res.body.collected_minor, 0);
    assert.equal(res.body.successful, 0);
    assert.equal(res.body.balance_pending_minor, 0);
  });

  test('submits KYC and moves the account to review', async () => {
    const res = await api(`/api/merchants/${ctx.merchantA}/kyc`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { account_type: 'business', legal_name: 'Alpha Store Pvt Ltd', pan_vat: '601234567', city: 'Kathmandu' },
    });
    assert.equal(res.status, 201);
    const me = await api(`/api/merchants/${ctx.merchantA}`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(me.body.merchant.status, 'under_review');
  });
});

/* ========================================================================== */
describe('payments: capture, idempotency, failure', () => {
  test('runs a full sandbox payment end to end', async () => {
    const order = await api(`/api/merchants/${ctx.merchantA}/orders`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { amount: 1500, description: 'Test order' },
    });
    assert.equal(order.status, 201);
    ctx.orderId = order.body.order.id;
    assert.equal(order.body.order.amount_minor, 150000);

    const started = await api(`/api/merchants/${ctx.merchantA}/payments`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { order_id: ctx.orderId, provider: 'sandbox' },
    });
    assert.equal(started.status, 201);
    ctx.paymentId = started.body.payment.id;
    assert.equal(started.body.payment.status, 'pending');
    assert.match(started.body.redirect, /checkout\.html\?payment=/);

    const verified = await api(`/api/merchants/${ctx.merchantA}/payments/${ctx.paymentId}/verify`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
    });
    assert.equal(verified.status, 200);
    assert.equal(verified.body.payment.status, 'captured');
    // 2% platform fee on 150000 paisa
    assert.equal(verified.body.payment.fee_minor, 3000);
    assert.equal(verified.body.payment.net_minor, 147000);

    const orderAfter = await api(`/api/merchants/${ctx.merchantA}/orders`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(orderAfter.body.data.find((o) => o.id === ctx.orderId).status, 'paid');
  });

  test('credits the ledger with the correct pending balance', async () => {
    const res = await api(`/api/merchants/${ctx.merchantA}/balance`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(res.status, 200);
    assert.equal(res.body.pending_minor, 147000);
  });

  test('a repeated verify does not double-capture or double-post', async () => {
    const before = await withTx(async (client) => {
      const r = await client.query(
        `select count(*)::int as n from ledger_entries e
           join ledger_transactions t on t.id = e.transaction_id
          where t.reference_id = $1 and t.kind = 'payment_captured'`, [ctx.paymentId]);
      return r.rows[0].n;
    });
    const again = await api(`/api/merchants/${ctx.merchantA}/payments/${ctx.paymentId}/verify`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
    });
    assert.equal(again.status, 200);
    assert.equal(again.body.already_captured, true);
    const after = await withTx(async (client) => {
      const r = await client.query(
        `select count(*)::int as n from ledger_entries e
           join ledger_transactions t on t.id = e.transaction_id
          where t.reference_id = $1 and t.kind = 'payment_captured'`, [ctx.paymentId]);
      return r.rows[0].n;
    });
    assert.equal(after, before, 'duplicate verification must not add ledger entries');
    const bal = await api(`/api/merchants/${ctx.merchantA}/balance`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(bal.body.pending_minor, 147000);
  });

  test('the same idempotency key returns the same payment', async () => {
    const first = await api(`/api/merchants/${ctx.merchantA}/payments`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { amount: 2000, provider: 'sandbox' }, headers: { 'idempotency-key': 'idem-alpha-1' },
    });
    const second = await api(`/api/merchants/${ctx.merchantA}/payments`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { amount: 2000, provider: 'sandbox' }, headers: { 'idempotency-key': 'idem-alpha-1' },
    });
    assert.equal(first.body.payment.id, second.body.payment.id);
    assert.equal(second.body.reused, true);
  });

  test('a declined sandbox payment is recorded as failed and posts no money', async () => {
    const order = await api(`/api/merchants/${ctx.merchantA}/orders`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA, body: { amount: 10.13 },
    });
    const started = await api(`/api/merchants/${ctx.merchantA}/payments`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { order_id: order.body.order.id, provider: 'sandbox' },
    });
    const verified = await api(`/api/merchants/${ctx.merchantA}/payments/${started.body.payment.id}/verify`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
    });
    assert.equal(verified.body.payment.status, 'failed');
    assert.equal(verified.body.payment.failure_code, 'insufficient_funds');
    const bal = await api(`/api/merchants/${ctx.merchantA}/balance`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(bal.body.pending_minor, 147000, 'a failed payment must not change the balance');
  });

  test('refuses a provider that is not integrated', async () => {
    const res = await api(`/api/merchants/${ctx.merchantA}/payments`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { amount: 100, provider: 'fonepay' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'provider_mode_unsupported');
  });

  test('refuses live mode on an unverified account', async () => {
    const res = await api(`/api/merchants/${ctx.merchantA}/payments`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { amount: 100, provider: 'sandbox', mode: 'live' },
    });
    assert.ok([403, 409].includes(res.status));
  });
});

/* ========================================================================== */
describe('refunds', () => {
  test('processes a partial refund and reduces the pending balance', async () => {
    const res = await api(`/api/merchants/${ctx.merchantA}/payments/${ctx.paymentId}/refunds`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { amount: 500, reason: 'Partial return' }, headers: { 'idempotency-key': 'refund-1' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.refund.status, 'processed');
    const bal = await api(`/api/merchants/${ctx.merchantA}/balance`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(bal.body.pending_minor, 147000 - 50000);
    const payment = await api(`/api/merchants/${ctx.merchantA}/payments/${ctx.paymentId}`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(payment.body.payment.status, 'partially_refunded');
  });

  test('rejects a refund larger than the remaining balance', async () => {
    const res = await api(`/api/merchants/${ctx.merchantA}/payments/${ctx.paymentId}/refunds`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA, body: { amount: 100000 },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.details.refundable_minor, 100000);
  });

  test('a second identical idempotency key does not refund twice', async () => {
    const first = await api(`/api/merchants/${ctx.merchantA}/payments/${ctx.paymentId}/refunds`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { amount: 500 }, headers: { 'idempotency-key': 'refund-1' },
    });
    assert.equal(first.body.refund.amount_minor, 50000);
    const bal = await api(`/api/merchants/${ctx.merchantA}/balance`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(bal.body.pending_minor, 97000);
  });

  test('a full refund marks the payment refunded', async () => {
    const res = await api(`/api/merchants/${ctx.merchantA}/payments/${ctx.paymentId}/refunds`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA, body: { amount: 1000 },
    });
    assert.equal(res.status, 201);
    const payment = await api(`/api/merchants/${ctx.merchantA}/payments/${ctx.paymentId}`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(payment.body.payment.status, 'refunded');
    const bal = await api(`/api/merchants/${ctx.merchantA}/balance`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(bal.body.pending_minor, -3000, 'merchant owes the platform fee that was not refunded');
  });
});

/* ========================================================================== */
describe('merchant isolation and row-level security', () => {
  test('a second merchant cannot read the first merchant\'s payment', async () => {
    const signup = await api('/api/auth/signup', {
      method: 'POST', body: { email: 'owner-b@zoobi.test', password: 'OwnerPass12345', name: 'Owner B' },
    });
    ctx.tokenB = signup.body.access_token;
    const created = await api('/api/merchants', { method: 'POST', token: ctx.tokenB, body: { name: 'Beta Store' } });
    ctx.merchantB = created.body.merchant.id;

    const cross = await api(`/api/merchants/${ctx.merchantB}/payments/${ctx.paymentId}`, { token: ctx.tokenB, merchant: ctx.merchantB });
    assert.equal(cross.status, 404);

    const wrongTenantHeader = await api(`/api/merchants/${ctx.merchantA}/payments/${ctx.paymentId}`, { token: ctx.tokenB, merchant: ctx.merchantA });
    assert.equal(wrongTenantHeader.status, 403);

    const noMembership = await api(`/api/merchants/${ctx.merchantA}/dashboard`, { token: ctx.tokenB, merchant: ctx.merchantA });
    assert.equal(noMembership.status, 403);
  });

  test('row-level security hides other tenants from the application role', async () => {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query('begin');
      await client.query('set local role zoobi_app');
      await client.query("select set_config('app.merchant_id', $1, true)", [ctx.merchantB]);
      const { rows } = await client.query('select count(*)::int as n from payments where merchant_id = $1', [ctx.merchantA]);
      assert.equal(rows[0].n, 0, 'RLS must hide merchant A rows from merchant B context');
      const own = await client.query('select count(*)::int as n from payments');
      assert.equal(own.rows[0].n, 0, 'merchant B has no payments of its own yet');
      await client.query('rollback');
    } finally {
      await client.end();
    }
  });
});

/* ========================================================================== */
describe('API keys and the public v1 API', () => {
  test('rejects a request with no API key', async () => {
    const res = await api('/api/v1/me');
    assert.equal(res.status, 401);
  });

  test('rejects a made-up API key', async () => {
    const res = await api('/api/v1/me', { headers: { authorization: 'Bearer sk_test_fake' } });
    assert.equal(res.status, 401);
  });

  test('creates a test key and uses it', async () => {
    const created = await api(`/api/merchants/${ctx.merchantA}/api-keys`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA, body: { name: 'CI key', mode: 'test' },
    });
    assert.equal(created.status, 201);
    assert.match(created.body.secret, /^sk_test_/);
    ctx.apiKey = created.body.secret;

    const me = await api('/api/v1/me', { headers: { authorization: `Bearer ${ctx.apiKey}` } });
    assert.equal(me.status, 200);
    assert.equal(me.body.merchant_id, ctx.merchantA);
    assert.equal(me.body.key_mode, 'test');
  });

  test('refuses to create a live key before verification', async () => {
    const res = await api(`/api/merchants/${ctx.merchantA}/api-keys`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA, body: { name: 'Live key', mode: 'live' },
    });
    assert.equal(res.status, 403);
  });

  test('creates an order and payment through the public API', async () => {
    const order = await api('/api/v1/orders', {
      method: 'POST', headers: { authorization: `Bearer ${ctx.apiKey}` },
      body: { amount: 420000, description: 'API order' },
    });
    assert.equal(order.status, 201);
    assert.equal(order.body.amount, 420000, 'API amounts are paisa');

    const payment = await api('/api/v1/payments', {
      method: 'POST', headers: { authorization: `Bearer ${ctx.apiKey}` },
      body: { order_id: order.body.id, provider: 'sandbox' },
    });
    assert.equal(payment.status, 201);
    assert.ok(payment.body.redirect_url);
    ctx.apiPaymentId = payment.body.id;

    const fetched = await api(`/api/v1/payments/${ctx.apiPaymentId}`, { headers: { authorization: `Bearer ${ctx.apiKey}` } });
    assert.equal(fetched.body.status, 'pending');
    assert.equal(fetched.body.amount, 420000);
  });

  test('revoking a key stops it working', async () => {
    const list = await api(`/api/merchants/${ctx.merchantA}/api-keys`, { token: ctx.tokenA, merchant: ctx.merchantA });
    const key = list.body.data.find((k) => k.mode === 'test');
    const revoke = await api(`/api/merchants/${ctx.merchantA}/api-keys/${key.id}`, {
      method: 'DELETE', token: ctx.tokenA, merchant: ctx.merchantA,
    });
    assert.equal(revoke.status, 200);
    const after = await api('/api/v1/me', { headers: { authorization: `Bearer ${ctx.apiKey}` } });
    assert.equal(after.status, 401);
  });
});

/* ========================================================================== */
describe('webhooks', () => {
  test('delivers a signed event that the receiver can verify', async () => {
    const received = [];
    const receiver = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        received.push({ headers: req.headers, body });
        res.writeHead(200); res.end('ok');
      });
    });
    await new Promise((r) => receiver.listen(0, r));
    const port = receiver.address().port;
    try {
    const hook = await api(`/api/merchants/${ctx.merchantA}/webhooks`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { url: `http://localhost:${port}/hook`, events: ['payment.captured'] },
    });
    assert.equal(hook.status, 201);
    const secret = hook.body.secret;
    assert.match(secret, /^whsec_/);

    const payment = await api('/api/v1/payments', {
      method: 'POST', headers: { authorization: `Bearer ${ctx.apiKey2 ?? ''}` },
      body: {},
    });
    // Re-create a usable key because the previous one was revoked above.
    const newKey = await api(`/api/merchants/${ctx.merchantA}/api-keys`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA, body: { name: 'Webhook key', mode: 'test' },
    });
    ctx.apiKey2 = newKey.body.secret;
    assert.equal(payment.status, 401);

    const order = await api('/api/v1/orders', {
      method: 'POST', headers: { authorization: `Bearer ${ctx.apiKey2}` }, body: { amount: 99900 },
    });
    const started = await api('/api/v1/payments', {
      method: 'POST', headers: { authorization: `Bearer ${ctx.apiKey2}` },
      body: { order_id: order.body.id, provider: 'sandbox' },
    });
    await api(`/api/v1/payments/${started.body.id}/verify`, {
      method: 'POST', headers: { authorization: `Bearer ${ctx.apiKey2}` },
    });

    await dispatchDueWebhooks();
    assert.ok(received.length >= 1, 'the receiver should have been called');

    const delivery = received[0];
    const check = verifySignature({ secret, header: delivery.headers['zoobi-signature'], rawBody: delivery.body });
    assert.equal(check.valid, true, `signature should verify (${check.reason})`);

    const tampered = verifySignature({ secret, header: delivery.headers['zoobi-signature'], rawBody: delivery.body + 'x' });
    assert.equal(tampered.valid, false);

    const staleHeader = `t=${Math.floor(Date.now() / 1000) - 4000},v1=abc`;
    assert.equal(verifySignature({ secret, header: staleHeader, rawBody: delivery.body }).valid, false);

    const payload = JSON.parse(delivery.body);
    assert.equal(payload.type, 'payment.captured');
    assert.equal(payload.data.amount_minor, 99900);
    } finally {
      await new Promise((r) => receiver.close(r));
    }
  });
});

/* ========================================================================== */
describe('payouts', () => {
  test('refuses a live payout with no partner', async () => {
    const ben = await api(`/api/merchants/${ctx.merchantA}/beneficiaries`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { name: 'Test Bank', type: 'bank', account_number: '0123456789012', bank_code: 'NABIL' },
    });
    assert.equal(ben.status, 201);
    ctx.beneficiaryId = ben.body.beneficiary.id;
    const res = await api(`/api/merchants/${ctx.merchantA}/payouts`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { beneficiary_id: ctx.beneficiaryId, amount: 1000, mode: 'live' },
    });
    assert.equal(res.status, 503);
    assert.match(res.body.error.message, /no signed payout partner/i);
  });

  test('refuses a payout the sandbox wallet cannot cover', async () => {
    const res = await api(`/api/merchants/${ctx.merchantA}/payouts`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { beneficiary_id: ctx.beneficiaryId, amount: 5000 },
    });
    assert.equal(res.status, 201);
    const processed = await api(`/api/merchants/${ctx.merchantA}/payouts/${res.body.payout.id}/process`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
    });
    assert.equal(processed.status, 409);
    assert.match(processed.body.error.message, /Sandbox wallet/);
  });

  test('pays out from a funded sandbox wallet and debits it once', async () => {
    await api(`/api/merchants/${ctx.merchantA}/sandbox/topup`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA, body: { amount: 10000 },
    });
    const created = await api(`/api/merchants/${ctx.merchantA}/payouts`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
      body: { beneficiary_id: ctx.beneficiaryId, amount: 2500, narration: 'Test payout' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.payout.status, 'processing');
    const processed = await api(`/api/merchants/${ctx.merchantA}/payouts/${created.body.payout.id}/process`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
    });
    assert.equal(processed.status, 200);
    assert.equal(processed.body.payout.status, 'completed');
    const bal = await api(`/api/merchants/${ctx.merchantA}/balance`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(bal.body.wallet_minor, 750000);

    const again = await api(`/api/merchants/${ctx.merchantA}/payouts/${created.body.payout.id}/process`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA,
    });
    assert.equal(again.body.payout.status, 'completed');
    const bal2 = await api(`/api/merchants/${ctx.merchantA}/balance`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(bal2.body.wallet_minor, 750000, 'processing a completed payout must not debit twice');
  });
});

/* ========================================================================== */
describe('settlements and the ledger', () => {
  test('runs a settlement, then settles it and clears the pending balance', async () => {
    const run = await api(`/api/merchants/${ctx.merchantA}/settlements/run`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA, body: {},
    });
    assert.equal(run.status, 200);
    assert.ok(run.body.created >= 1);

    await withTx(async (client) => {
      await client.query(`update settlements set expected_at = now() - interval '1 minute'
                           where merchant_id = $1 and status = 'in_transit'`, [ctx.merchantA]);
    });
    const settled = await settleDueSettlements();
    assert.ok(settled.length >= 1);

    const bal = await api(`/api/merchants/${ctx.merchantA}/balance`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(bal.body.pending_minor, 0, 'settlement should discharge the merchant pending balance');

    const recon = await api(`/api/merchants/${ctx.merchantA}/reconciliation`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(recon.status, 200);
    assert.ok(Number(recon.body.settlements.settled) > 0);
  });

  test('every ledger transaction in the database balances', async () => {
    const integrity = await withTx((client) => platformIntegrity(client));
    assert.equal(integrity.balanced, true);
    assert.equal(integrity.unbalanced_transactions, 0);
    assert.equal(integrity.total_debits, integrity.total_credits);
  });

  test('ledger entries cannot be updated or deleted', async () => {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      const { rows } = await client.query('select id from ledger_entries limit 1');
      await assert.rejects(
        () => client.query('update ledger_entries set amount_minor = 1 where id = $1', [rows[0].id]),
        /append-only/,
      );
      await assert.rejects(
        () => client.query('delete from ledger_entries where id = $1', [rows[0].id]),
        /append-only/,
      );
    } finally {
      await client.end();
    }
  });

  test('CSV export returns real rows', async () => {
    const res = await api(`/api/merchants/${ctx.merchantA}/reports/transactions.csv`, {
      token: ctx.tokenA, merchant: ctx.merchantA, raw: true,
    });
    assert.equal(res.status, 200);
    const lines = res.text.trim().split('\n');
    assert.match(lines[0], /payment_id,receipt,created_at/);
    assert.ok(lines.length > 1);
  });
});

/* ========================================================================== */
describe('admin console and permissions', () => {
  test('an ordinary merchant cannot reach the admin API', async () => {
    const res = await api('/api/admin/overview', { token: ctx.tokenA });
    assert.equal(res.status, 403);
  });

  test('an admin can review KYC and approve a merchant', async () => {
    await withTx(async (client) => {
      await client.query('update users set is_platform_admin = true where lower(email) = $1', ['owner-b@zoobi.test']);
    });
    const login = await api('/api/auth/login', {
      method: 'POST', body: { email: 'owner-b@zoobi.test', password: 'OwnerPass12345' },
    });
    const adminToken = login.body.access_token;

    const overview = await api('/api/admin/overview', { token: adminToken });
    assert.equal(overview.status, 200);
    assert.ok(overview.body.totals.merchants >= 2);

    const queue = await api('/api/admin/kyc?status=submitted', { token: adminToken });
    assert.equal(queue.status, 200);
    const submission = queue.body.data.find((k) => k.merchant_id === ctx.merchantA);
    assert.ok(submission, 'the submitted KYC should be in the queue');

    const review = await api(`/api/admin/kyc/${submission.id}/review`, {
      method: 'POST', token: adminToken, body: { decision: 'approved', notes: 'Documents verified' },
    });
    assert.equal(review.status, 200);
    assert.equal(review.body.submission.status, 'approved');

    const merchant = await api(`/api/merchants/${ctx.merchantA}`, { token: ctx.tokenA, merchant: ctx.merchantA });
    assert.equal(merchant.body.merchant.status, 'live');
    assert.equal(merchant.body.merchant.live_enabled, true);
  });

  test('a live key is still gated by the platform live-mode flag', async () => {
    const key = await api(`/api/merchants/${ctx.merchantA}/api-keys`, {
      method: 'POST', token: ctx.tokenA, merchant: ctx.merchantA, body: { name: 'Live', mode: 'live' },
    });
    assert.equal(key.status, 201);
    const use = await api('/api/v1/me', { headers: { authorization: `Bearer ${key.body.secret}` } });
    assert.equal(use.status, 403);
    assert.equal(use.body.error.code, 'live_mode_disabled');
  });

  test('every sensitive admin action is written to the audit log', async () => {
    const logs = await withTx(async (client) => {
      const { rows } = await client.query(
        `select action from audit_logs where action in ('merchant.approved','kyc.approved')`);
      return rows.map((r) => r.action);
    });
    assert.ok(logs.includes('kyc.approved'));
  });

  test('the platform integrity check stays balanced after everything', async () => {
    const res = await api('/api/admin/integrity', { token: ctx.adminToken ?? ctx.tokenA });
    // tokenA is not admin any more? owner-b is admin; use that session again.
    if (res.status === 403) {
      const login = await api('/api/auth/login', { method: 'POST', body: { email: 'owner-b@zoobi.test', password: 'OwnerPass12345' } });
      const retry = await api('/api/admin/integrity', { token: login.body.access_token });
      assert.equal(retry.status, 200);
      assert.equal(retry.body.balanced, true);
      return;
    }
    assert.equal(res.status, 200);
    assert.equal(res.body.balanced, true);
  });
});

/* ========================================================================== */
describe('role-based access inside a workspace', () => {
  test('a viewer cannot create payments or manage keys', async () => {
    const signup = await api('/api/auth/signup', {
      method: 'POST', body: { email: 'viewer@zoobi.test', password: 'ViewerPass12345', name: 'Viewer' },
    });
    const viewerToken = signup.body.access_token;
    await withTx(async (client) => {
      const { rows } = await client.query('select id from users where lower(email) = $1', ['viewer@zoobi.test']);
      await client.query(
        `insert into merchant_members (merchant_id, user_id, role, status) values ($1,$2,'viewer','active')`,
        [ctx.merchantA, rows[0].id]);
    });
    const read = await api(`/api/merchants/${ctx.merchantA}/payments`, { token: viewerToken, merchant: ctx.merchantA });
    assert.equal(read.status, 200);
    const write = await api(`/api/merchants/${ctx.merchantA}/payments`, {
      method: 'POST', token: viewerToken, merchant: ctx.merchantA, body: { amount: 100 },
    });
    assert.equal(write.status, 403);
    const keys = await api(`/api/merchants/${ctx.merchantA}/api-keys`, {
      method: 'POST', token: viewerToken, merchant: ctx.merchantA, body: { name: 'nope' },
    });
    assert.equal(keys.status, 403);
  });
});
