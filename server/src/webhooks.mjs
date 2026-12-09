/**
 * Webhook delivery.
 *
 * Signature scheme (same shape as the industry standard, documented publicly):
 *   ZOOBI-Signature: t=<unix>,v1=<hex hmac-sha256 of `${t}.${rawBody}`>
 * Receivers must reject timestamps older than 5 minutes to stop replays.
 */
import crypto from 'node:crypto';
import { many, query } from './db.mjs';
import { config } from './config.mjs';
import { encryptSecret, decryptSecret, prefixedId } from './lib.mjs';

export const WEBHOOK_TOLERANCE_SEC = 300;

export function signPayload(secret, timestamp, rawBody) {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

export function verifySignature({ secret, header, rawBody, toleranceSec = WEBHOOK_TOLERANCE_SEC, now = Date.now() }) {
  const parts = Object.fromEntries(String(header || '').split(',').map((p) => p.split('=').map((s) => s.trim())));
  const t = Number(parts.t);
  const v1 = parts.v1;
  if (!t || !v1) return { valid: false, reason: 'malformed_header' };
  if (Math.abs(now / 1000 - t) > toleranceSec) return { valid: false, reason: 'timestamp_out_of_tolerance' };
  const expected = signPayload(secret, t, rawBody);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(v1, 'utf8');
  if (a.length !== b.length) return { valid: false, reason: 'signature_mismatch' };
  return crypto.timingSafeEqual(a, b) ? { valid: true } : { valid: false, reason: 'signature_mismatch' };
}

export function newWebhookSecret() {
  return `whsec_${crypto.randomBytes(24).toString('base64url')}`;
}

/** Queue one event for every active endpoint subscribed to it. */
export async function enqueueWebhook(client, merchantId, eventType, data) {
  const { rows: endpoints } = await client.query(
    `select id, events from webhook_endpoints
      where merchant_id = $1 and status = 'active'
        and (cardinality(events) = 0 or $2 = any(events))`,
    [merchantId, eventType],
  );
  if (!endpoints.length) return 0;
  const payload = { id: prefixedId('evt', 20), type: eventType, created_at: new Date().toISOString(), data };
  for (const endpoint of endpoints) {
    await client.query(
      `insert into webhook_events (merchant_id, endpoint_id, event_type, payload)
       values ($1,$2,$3,$4)`,
      [merchantId, endpoint.id, eventType, payload],
    );
  }
  return endpoints.length;
}

/** One delivery attempt. Never throws: failure is recorded, retried later. */
export async function deliverWebhookEvent(event) {
  const endpoint = await query('select * from webhook_endpoints where id = $1', [event.endpoint_id]);
  const target = endpoint.rows[0];
  if (!target || target.status !== 'active') {
    await query(`update webhook_events set status = 'dead', last_error = 'endpoint inactive' where id = $1`, [event.id]);
    return { delivered: false, reason: 'endpoint_inactive' };
  }

  const body = JSON.stringify(event.payload);
  const timestamp = Math.floor(Date.now() / 1000);
  const secret = decryptSecret(target.secret_encrypted);
  const signature = signPayload(secret, timestamp, body);

  let statusCode = null;
  let error = null;
  try {
    const res = await fetch(target.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'ZOOBI-Webhooks/1.0',
        'zoobi-signature': `t=${timestamp},v1=${signature}`,
        'zoobi-event': event.event_type,
        'zoobi-event-id': event.payload?.id ?? event.id,
      },
      body,
      signal: AbortSignal.timeout(config.webhookTimeoutMs),
    });
    statusCode = res.status;
    if (!res.ok) error = `HTTP ${res.status}`;
  } catch (err) {
    error = `${err.name}: ${err.message}`;
  }

  const attempts = event.attempts + 1;
  const delivered = !error;
  if (delivered) {
    await query(
      `update webhook_events set status = 'delivered', attempts = $2, last_status_code = $3,
              delivered_at = now(), last_error = null where id = $1`,
      [event.id, attempts, statusCode],
    );
    return { delivered: true, statusCode };
  }

  const backoffSec = Math.min(2 ** attempts * 15, 3600);
  const dead = attempts >= config.webhookMaxAttempts;
  await query(
    `update webhook_events set status = $2, attempts = $3, last_status_code = $4, last_error = $5,
            next_attempt_at = now() + ($6 || ' seconds')::interval where id = $1`,
    [event.id, dead ? 'dead' : 'pending', attempts, statusCode, error, backoffSec],
  );
  return { delivered: false, error, attempts, dead };
}

/** Worker tick. */
export async function dispatchDueWebhooks(limit = 25) {
  const due = await many(
    `select * from webhook_events where status = 'pending' and next_attempt_at <= now()
      order by next_attempt_at asc limit $1`, [limit],
  );
  const out = [];
  for (const event of due) out.push(await deliverWebhookEvent(event));
  return out;
}

export { encryptSecret, decryptSecret };
