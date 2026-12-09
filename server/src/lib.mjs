import crypto from 'node:crypto';
import { config } from './config.mjs';

/** Typed HTTP error. Never leaks internals to the client. */
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const bad = (msg, details) => new AppError(400, 'invalid_request', msg, details);
export const unauthorized = (msg = 'Authentication required') => new AppError(401, 'unauthorized', msg);
export const forbidden = (msg = 'Not allowed') => new AppError(403, 'forbidden', msg);
export const notFound = (msg = 'Not found') => new AppError(404, 'not_found', msg);
export const conflict = (msg, details) => new AppError(409, 'conflict', msg, details);
export const tooMany = (msg = 'Too many requests') => new AppError(429, 'rate_limited', msg);
export const unavailable = (msg, details) => new AppError(503, 'unavailable', msg, details);

export function assert(cond, err) { if (!cond) throw err; }

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
export function randomId(len = 16) {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}
export const prefixedId = (prefix, len = 16) => `${prefix}_${randomId(len)}`;
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const hmacHex = (key, msg) => crypto.createHmac('sha256', key).update(msg).digest('hex');
export const hmacBase64 = (key, msg) => crypto.createHmac('sha256', key).update(msg).digest('base64');

export function safeEqual(a, b) {
  const A = Buffer.from(String(a));
  const B = Buffer.from(String(b));
  if (A.length !== B.length) return false;
  return crypto.timingSafeEqual(A, B);
}

/* ---------------------------------------------------------------- crypto --- */
const KEY = crypto.createHash('sha256').update(config.encryptionKey).digest();

/** AES-256-GCM envelope. Used for provider credentials and webhook secrets. */
export function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${c.getAuthTag().toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptSecret(payload) {
  const [v, ivB, tagB, dataB] = String(payload).split('.');
  if (v !== 'v1') throw new Error('unsupported secret format');
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(ivB, 'base64url'));
  d.setAuthTag(Buffer.from(tagB, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(dataB, 'base64url')), d.final()]).toString('utf8');
}

/* ----------------------------------------------------------------- money --- */
export function toMinor(value) {
  if (value === null || value === undefined || value === '') throw bad('amount is required');
  const n = typeof value === 'string' ? Number(value.replace(/,/g, '')) : Number(value);
  if (!Number.isFinite(n)) throw bad('amount must be a number');
  const minor = Math.round(n * 100);
  if (!Number.isSafeInteger(minor)) throw bad('amount is out of range');
  return minor;
}

export function fromMinor(minor) {
  return Number(minor) / 100;
}

export function formatNPR(minor) {
  return new Intl.NumberFormat('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(minor) / 100);
}

export function computeFee(amountMinor, bps, fixedMinor = 0) {
  const variable = Math.round((amountMinor * bps) / 10000);
  const fee = variable + Number(fixedMinor || 0);
  return Math.min(fee, amountMinor);
}

/* ------------------------------------------------------------ validation --- */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const isEmail = (v) => typeof v === 'string' && EMAIL_RE.test(v.trim());
export const isPhoneNP = (v) => typeof v === 'string' && /^(\+?977)?9[6-8]\d{8}$/.test(v.replace(/[\s-]/g, ''));

export function requireFields(body, fields) {
  const missing = fields.filter((f) => body?.[f] === undefined || body?.[f] === null || body?.[f] === '');
  if (missing.length) throw bad(`Missing required field(s): ${missing.join(', ')}`, { missing });
}

export function oneOf(value, allowed, field) {
  if (!allowed.includes(value)) throw bad(`${field} must be one of: ${allowed.join(', ')}`);
  return value;
}

export function str(value, field, { min = 0, max = 500 } = {}) {
  if (typeof value !== 'string') throw bad(`${field} must be text`);
  const v = value.trim();
  if (v.length < min) throw bad(`${field} must be at least ${min} characters`);
  if (v.length > max) throw bad(`${field} must be at most ${max} characters`);
  return v;
}

export function pagination(query, { defaultLimit = 25, maxLimit = 100 } = {}) {
  const limit = Math.min(Math.max(parseInt(query.limit ?? defaultLimit, 10) || defaultLimit, 1), maxLimit);
  const offset = Math.max(parseInt(query.offset ?? 0, 10) || 0, 0);
  return { limit, offset };
}

/* ------------------------------------------------------------------ totp --- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function totpSecret(len = 20) {
  const b = crypto.randomBytes(len);
  let out = '';
  let bits = 0, val = 0;
  for (const byte of b) {
    val = (val << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return out;
}
function b32decode(s) {
  let bits = 0, val = 0; const out = [];
  for (const ch of s.replace(/=+$/, '').toUpperCase()) {
    const idx = B32.indexOf(ch);
    if (idx === -1) continue;
    val = (val << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
export function totpCode(secret, timeStep = Math.floor(Date.now() / 30000)) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(timeStep));
  const h = crypto.createHmac('sha1', b32decode(secret)).update(counter).digest();
  const o = h[h.length - 1] & 0x0f;
  const code = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(code % 1_000_000).padStart(6, '0');
}
export function totpVerify(secret, token, window = 1) {
  if (!/^\d{6}$/.test(String(token || ''))) return false;
  const step = Math.floor(Date.now() / 30000);
  for (let i = -window; i <= window; i++) {
    if (safeEqual(totpCode(secret, step + i), token)) return true;
  }
  return false;
}

export const nowIso = () => new Date().toISOString();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
