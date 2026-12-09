import crypto from 'node:crypto';
import { config } from './config.mjs';
import { query, one } from './db.mjs';
import { AppError, unauthorized, forbidden, safeEqual, sha256, randomToken } from './lib.mjs';

/* ------------------------------------------------------------- passwords --- */
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, N, r, p, salt, hash] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const expected = Buffer.from(hash, 'base64url');
    const actual = crypto.scryptSync(password, Buffer.from(salt, 'base64url'), expected.length, {
      N: Number(N), r: Number(r), p: Number(p),
    });
    return crypto.timingSafeEqual(expected, actual);
  } catch { return false; }
}

export function passwordProblems(password) {
  const problems = [];
  if (typeof password !== 'string' || password.length < 10) problems.push('at least 10 characters');
  if (!/[a-z]/.test(password || '')) problems.push('a lowercase letter');
  if (!/[A-Z0-9]/.test(password || '')) problems.push('an uppercase letter or a number');
  return problems;
}

/* ------------------------------------------------------------------ jwt --- */
const b64u = (buf) => Buffer.from(buf).toString('base64url');

export function signToken(payload, ttlSec = config.accessTokenTtlSec) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + ttlSec, iss: 'zoobi' };
  const data = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(body))}`;
  const sig = crypto.createHmac('sha256', config.jwtSecret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw unauthorized('Malformed token');
  const [h, p, s] = parts;
  const expected = crypto.createHmac('sha256', config.jwtSecret).update(`${h}.${p}`).digest('base64url');
  if (!safeEqual(expected, s)) throw unauthorized('Invalid token signature');
  let body;
  try { body = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')); } catch { throw unauthorized('Malformed token'); }
  if (!body.exp || body.exp < Math.floor(Date.now() / 1000)) throw unauthorized('Token expired');
  return body;
}

/* --------------------------------------------------------------- sessions --- */
export async function issueSession(user, { userAgent, ip } = {}) {
  const refresh = randomToken(32);
  await query(
    `insert into sessions (user_id, refresh_token_hash, user_agent, ip, expires_at)
     values ($1, $2, $3, $4, now() + ($5 || ' seconds')::interval)`,
    [user.id, sha256(refresh), userAgent?.slice(0, 300) ?? null, ip ?? null, config.refreshTokenTtlSec],
  );
  return {
    access_token: signToken({ sub: user.id, email: user.email, admin: !!user.is_platform_admin }),
    refresh_token: refresh,
    token_type: 'Bearer',
    expires_in: config.accessTokenTtlSec,
  };
}

export async function rotateSession(refreshToken, meta = {}) {
  const row = await one(
    `select s.id, s.user_id, u.email, u.is_platform_admin, u.status
       from sessions s join users u on u.id = s.user_id
      where s.refresh_token_hash = $1 and s.revoked_at is null and s.expires_at > now()`,
    [sha256(refreshToken)],
  );
  if (!row) throw unauthorized('Refresh token is invalid or expired');
  if (row.status !== 'active') throw forbidden('Account is not active');
  await query('update sessions set revoked_at = now() where id = $1', [row.id]);
  return issueSession({ id: row.user_id, email: row.email, is_platform_admin: row.is_platform_admin }, meta);
}

/* ----------------------------------------------------------- middleware --- */
export async function requireUser(req, _res, next) {
  try {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw unauthorized();
    const claims = verifyToken(token);
    const user = await one(
      `select id, email, name, phone, is_platform_admin, status, mfa_enabled, email_verified_at
         from users where id = $1`, [claims.sub],
    );
    if (!user) throw unauthorized('Account not found');
    if (user.status !== 'active') throw forbidden('Account is suspended');
    req.user = user;
    next();
  } catch (err) { next(err); }
}

export async function requireAdmin(req, _res, next) {
  if (!req.user?.is_platform_admin) return next(forbidden('Platform administrator access required'));
  next();
}

const ROLE_RANK = { viewer: 1, support: 2, developer: 3, finance: 4, admin: 5, owner: 6 };
export const can = (role, action) => {
  const rank = ROLE_RANK[role] ?? 0;
  const need = {
    read: 1,
    write_payments: 3,
    manage_keys: 3,
    write_payouts: 4,
    manage_settings: 5,
    manage_team: 5,
    manage_merchant: 6,
  }[action];
  return rank >= (need ?? 99);
};

/** Resolves the active merchant from the request and the caller's membership. */
export async function requireMerchant(req, _res, next) {
  try {
    const merchantId = req.get('x-merchant-id') || req.query.merchant_id || req.params.merchantId;
    if (!merchantId) throw new AppError(400, 'merchant_required', 'x-merchant-id header is required');
    const member = await one(
      `select m.id, m.name, m.slug, m.status, m.live_enabled, m.currency, m.fee_bps, m.fee_fixed_minor,
              mm.role
         from merchants m
         join merchant_members mm on mm.merchant_id = m.id
        where m.id = $1 and mm.user_id = $2 and mm.status = 'active'`,
      [merchantId, req.user.id],
    );
    if (!member) throw forbidden('You do not have access to this merchant account');
    req.merchant = member;
    req.merchantId = member.id;
    req.role = member.role;
    next();
  } catch (err) { next(err); }
}

export function requirePermission(action) {
  return (req, _res, next) => {
    if (!can(req.role, action)) return next(forbidden(`Your role (${req.role}) cannot perform this action`));
    next();
  };
}

/* ------------------------------------------------------------- api keys --- */
const KEY_PREFIX = { test: 'sk_test_', live: 'sk_live_' };

export function generateApiKey(mode = 'test') {
  const secret = randomToken(24).replace(/[-_]/g, '').slice(0, 32);
  const plain = `${KEY_PREFIX[mode]}${secret}`;
  return { plain, prefix: plain.slice(0, 14), hash: sha256(plain), mode };
}

export async function requireApiKey(req, _res, next) {
  try {
    const header = req.get('authorization') || '';
    const raw = header.startsWith('Bearer ') ? header.slice(7).trim() : req.get('x-api-key');
    if (!raw) throw unauthorized('API key required. Send Authorization: Bearer sk_test_...');
    const key = await one(
      `select k.id, k.merchant_id, k.mode, k.scopes, k.revoked_at,
              m.name as merchant_name, m.currency, m.fee_bps, m.fee_fixed_minor, m.status as merchant_status
         from api_keys k join merchants m on m.id = k.merchant_id
        where k.key_hash = $1`, [sha256(raw)],
    );
    if (!key || key.revoked_at) throw unauthorized('Invalid API key');
    if (key.merchant_status === 'suspended') throw forbidden('Merchant account is suspended');
    if (key.mode === 'live' && !config.liveModeEnabled) {
      throw new AppError(403, 'live_mode_disabled',
        'Live mode is not enabled on this platform yet. Use a test key.');
    }
    req.apiKey = key;
    req.merchantId = key.merchant_id;
    req.merchant = { id: key.merchant_id, currency: key.currency, fee_bps: key.fee_bps, fee_fixed_minor: key.fee_fixed_minor };
    await query('update api_keys set last_used_at = now() where id = $1', [key.id]).catch(() => {});
    next();
  } catch (err) { next(err); }
}
