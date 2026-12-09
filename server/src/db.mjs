import pg from 'pg';
import { config } from './config.mjs';

// Return bigint (int8) as JS number. Our money values are paisa and stay well
// inside Number.MAX_SAFE_INTEGER (9e15 paisa = 90 trillion NPR).
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));

let pool;

export function getPool() {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: config.databaseUrl,
      max: Number(process.env.PG_POOL_MAX || 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
    pool.on('error', (err) => console.error('[pg] idle client error', err.message));
  }
  return pool;
}

export async function query(text, params) {
  const res = await getPool().query(text, params);
  return res;
}

export async function one(text, params) {
  const res = await getPool().query(text, params);
  return res.rows[0] ?? null;
}

export async function many(text, params) {
  const res = await getPool().query(text, params);
  return res.rows;
}

/** Run fn inside a single SQL transaction. Rolls back on any throw. */
export async function withTx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    try { await client.query('rollback'); } catch { /* connection already dead */ }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Tenant-scoped transaction. Sets the RLS session variables so that even a
 * mistaken query cannot read another merchant's rows. `admin` opens the
 * cross-tenant window used only by the platform console.
 */
export async function withTenant(merchantId, fn, { admin = false } = {}) {
  return withTx(async (client) => {
    await client.query("select set_config('app.merchant_id', $1, true)", [merchantId ? String(merchantId) : '']);
    await client.query("select set_config('app.is_admin', $1, true)", [admin ? 'on' : 'off']);
    return fn(client);
  });
}

export async function closePool() {
  if (pool) { await pool.end(); pool = null; }
}
