#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool, closePool } from '../db.mjs';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../db/migrations');

export async function migrate({ silent = false } = {}) {
  const pool = getPool();
  await pool.query(`create table if not exists schema_migrations (
    version text primary key, applied_at timestamptz not null default now())`);
  const applied = new Set((await pool.query('select version from schema_migrations')).rows.map((r) => r.version));
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.sql')).sort();

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await fs.readFile(path.join(dir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(sql);
      await client.query('insert into schema_migrations (version) values ($1)', [file]);
      await client.query('commit');
      if (!silent) console.log(`[migrate] applied ${file}`);
    } catch (err) {
      await client.query('rollback');
      throw new Error(`migration ${file} failed: ${err.message}`);
    } finally {
      client.release();
    }
  }
  if (!silent) console.log('[migrate] up to date');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  migrate().then(closePool).catch((e) => { console.error(e.message); process.exit(1); });
}
