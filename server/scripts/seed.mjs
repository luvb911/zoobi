#!/usr/bin/env node
/**
 * Seeds a realistic demo workspace. Everything it creates is sandbox data:
 * no real provider is contacted and no real money exists.
 */
import { withTx, query, one, closePool } from '../src/db.mjs';
import { migrate } from '../src/db/migrate.mjs';
import { hashPassword } from '../src/auth.mjs';
import { createMerchant, createOrder, startPayment, capturePayment, createRefund, createBeneficiary, createPayout, processPayout, topUpSandboxWallet, runSettlement } from '../src/services.mjs';
import { generateApiKey } from '../src/auth.mjs';
import { encryptSecret } from '../src/lib.mjs';
import { newWebhookSecret } from '../src/webhooks.mjs';

const DEMO_EMAIL = process.env.SEED_DEMO_EMAIL || 'demo@zoobi.test';
const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'ZoobiDemo!2026';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL || 'admin@zoobi.test';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || 'ZoobiAdmin!2026';

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const rand = (min, max) => Math.floor(min + Math.random() * (max - min));

async function upsertUser(email, password, name, isAdmin = false) {
  const existing = await one('select id from users where lower(email) = lower($1)', [email]);
  if (existing) {
    if (isAdmin) await query('update users set is_platform_admin = true where id = $1', [existing.id]);
    return existing.id;
  }
  return withTx(async (client) => {
    const { rows } = await client.query(
      `insert into users (email, password_hash, name, email_verified_at, is_platform_admin)
       values (lower($1),$2,$3, now(), $4) returning id`,
      [email, hashPassword(password), name, isAdmin]);
    await client.query('insert into profiles (user_id, display_name) values ($1,$2)', [rows[0].id, name]);
    return rows[0].id;
  });
}

async function main() {
  await migrate({ silent: true });
  console.log('[seed] schema ready');

  const adminId = await upsertUser(ADMIN_EMAIL, ADMIN_PASSWORD, 'ZOOBI Admin', true);
  const demoUserId = await upsertUser(DEMO_EMAIL, DEMO_PASSWORD, 'Anisha Shrestha');

  let merchant = await one('select * from merchants where slug = $1', ['himalayan-threads']);
  if (!merchant) {
    merchant = await createMerchant({
      userId: demoUserId, name: 'Himalayan Threads', accountType: 'business',
      slug: 'himalayan-threads', website: 'https://himalayan-threads.example',
      supportEmail: 'help@himalayan-threads.example',
    });
  }
  console.log(`[seed] merchant ${merchant.id}`);

  const already = await one('select count(*)::int as n from payments where merchant_id = $1', [merchant.id]);
  if (already.n > 0) {
    console.log(`[seed] merchant already has ${already.n} payments, skipping data generation`);
  } else {
    const names = ['Sita Rai', 'Bikash Gurung', 'Prakash Thapa', 'Maya Tamang', 'Sunil Karki',
      'Rojina Shrestha', 'Anil Maharjan', 'Kritika Poudel', 'Dipesh Adhikari', 'Nisha Bhandari'];
    const products = ['Cotton Kurta — Indigo', 'Pashmina Shawl', 'Dhaka Topi', 'Hemp Tote Bag',
      'Handwoven Jacket', 'Merino Beanie', 'Linen Shirt', 'Silk Scarf'];

    for (let i = 0; i < 46; i++) {
      const daysAgo = rand(0, 29);
      const amount = rand(9, 320) * 100 + pick([0, 0, 0, 50]);
      const name = pick(names);
      const order = await createOrder(merchant.id, {
        amountMinor: amount, description: pick(products),
        customer: { name, email: `${name.split(' ')[0].toLowerCase()}${rand(1, 99)}@example.com`, phone: `98${rand(10000000, 99999999)}` },
      });
      await query(`update orders set created_at = now() - ($2 || ' days')::interval where id = $1`, [order.id, daysAgo]);

      const started = await startPayment({
        merchantId: merchant.id,
        merchant: { ...merchant, fee_bps: merchant.fee_bps, fee_fixed_minor: merchant.fee_fixed_minor },
        orderId: order.id, provider: 'sandbox', mode: 'sandbox',
      });
      await query(`update payments set created_at = now() - ($2 || ' days')::interval where id = $1`, [started.payment.id, daysAgo]);

      const roll = Math.random();
      if (roll < 0.84) {
        await capturePayment({ merchantId: merchant.id, paymentId: started.payment.id, verification: { method: pick(['sandbox_wallet', 'khalti_wallet', 'esewa_wallet']) } });
        await query(`update payments set captured_at = now() - ($2 || ' days')::interval where id = $1`, [started.payment.id, daysAgo]);
      } else if (roll < 0.94) {
        await query(`update payments set status = 'failed', failure_code = $2, failure_reason = $3 where id = $1`,
          [started.payment.id, 'insufficient_funds', 'The customer had insufficient funds']);
      }
    }
    console.log('[seed] generated 46 sandbox payments');

    // A few refunds on captured payments
    const captured = await query(
      `select id, amount_minor from payments where merchant_id = $1 and status = 'captured' order by created_at desc limit 4`,
      [merchant.id]);
    for (const [i, p] of captured.rows.entries()) {
      await createRefund({
        merchantId: merchant.id, paymentId: p.id,
        amountMinor: i === 0 ? p.amount_minor : Math.floor(p.amount_minor / 3),
        reason: i === 0 ? 'Customer cancelled the order' : 'Item arrived damaged',
        idempotencyKey: `seed-refund-${i}`, userId: demoUserId,
      });
    }
    console.log('[seed] created refunds');
  }

  // Beneficiaries + sandbox wallet + a completed payout
  let beneficiary = await one('select * from beneficiaries where merchant_id = $1 limit 1', [merchant.id]);
  if (!beneficiary) {
    beneficiary = await createBeneficiary(merchant.id, {
      name: 'Himalayan Threads — Nabil Bank', type: 'bank',
      accountNumber: '0112345678901', bankCode: 'NABIL', branch: 'Lazimpat',
    });
    await topUpSandboxWallet({ merchantId: merchant.id, amountMinor: 5_000_000 });
    const payout = await createPayout({
      merchantId: merchant.id, beneficiaryId: beneficiary.id, amountMinor: 1_250_000,
      narration: 'Weekly supplier settlement', userId: demoUserId,
    });
    await processPayout({ merchantId: merchant.id, payoutId: payout.id, userId: demoUserId });
    console.log('[seed] sandbox payout completed');
  }

  // Settlement run so the dashboard has a settlement to show
  const unsettled = await one(
    `select count(*)::int as n from payments where merchant_id = $1 and status = 'captured' and settlement_id is null`,
    [merchant.id]);
  if (unsettled.n > 0) {
    await runSettlement({ merchantId: merchant.id, userId: demoUserId });
    await query(`update settlements set expected_at = now() - interval '1 hour' where merchant_id = $1 and status = 'in_transit'`, [merchant.id]);
    console.log('[seed] settlement created');
  }

  // API key (test)
  const keyCount = await one('select count(*)::int as n from api_keys where merchant_id = $1', [merchant.id]);
  let plainKey = null;
  if (keyCount.n === 0) {
    const key = generateApiKey('test');
    await query(
      `insert into api_keys (merchant_id, name, key_prefix, key_hash, mode, created_by)
       values ($1,'Default test key',$2,$3,'test',$4)`,
      [merchant.id, key.prefix, key.hash, demoUserId]);
    plainKey = key.plain;
  }

  // Webhook endpoint so the delivery log has something to show
  const hookCount = await one('select count(*)::int as n from webhook_endpoints where merchant_id = $1', [merchant.id]);
  if (hookCount.n === 0) {
    await query(
      `insert into webhook_endpoints (merchant_id, url, secret_encrypted, events, description)
       values ($1,$2,$3,$4,$5)`,
      [merchant.id, 'http://localhost:4010/webhook', encryptSecret(newWebhookSecret()),
        ['payment.captured', 'refund.processed', 'payout.completed', 'settlement.settled'],
        'Local test receiver']);
  }

  // A risk event and a support ticket for the admin console
  const riskCount = await one('select count(*)::int as n from risk_events where merchant_id = $1', [merchant.id]);
  if (riskCount.n === 0) {
    await query(
      `insert into risk_events (merchant_id, kind, severity, details)
       values ($1,'velocity','medium',$2)`,
      [merchant.id, { note: '14 payments from 3 devices within 20 minutes', amount_minor: 1_840_000 }]);
    await query(
      `insert into support_tickets (merchant_id, user_id, subject, body, priority)
       values ($1,$2,'How do I add a second team member?','I want my accountant to see reports only.','normal')`,
      [merchant.id, demoUserId]);
  }

  console.log('\n================ ZOOBI SEED COMPLETE ================');
  console.log(`Merchant dashboard : ${merchant.slug}`);
  console.log(`Owner login        : ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  console.log(`Admin login        : ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}`);
  if (plainKey) console.log(`Test API key       : ${plainKey}  (shown once, store it)`);
  console.log('=====================================================\n');
}

main().then(closePool).catch(async (err) => { console.error(err); await closePool(); process.exit(1); });
