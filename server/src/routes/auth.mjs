import express from 'express';
import { one, many, query, withTx } from '../db.mjs';
import {
  AppError, bad, conflict, unauthorized, forbidden, requireFields, str, isEmail,
  randomToken, sha256, totpSecret, totpVerify,
} from '../lib.mjs';
import {
  hashPassword, verifyPassword, passwordProblems, issueSession, rotateSession,
  requireUser, signToken,
} from '../auth.mjs';
import { auditLog } from '../services.mjs';

export const authRouter = express.Router();

authRouter.post('/signup', async (req, res) => {
  const { email, password, name } = req.body ?? {};
  requireFields(req.body, ['email', 'password']);
  if (!isEmail(email)) throw bad('Enter a valid email address');
  const problems = passwordProblems(password);
  if (problems.length) throw bad(`Password needs ${problems.join(', ')}`);

  const existing = await one('select id from users where lower(email) = lower($1)', [email]);
  if (existing) throw conflict('An account with that email already exists');

  const user = await withTx(async (client) => {
    const { rows } = await client.query(
      `insert into users (email, password_hash, name) values (lower($1), $2, $3) returning id, email, name, is_platform_admin`,
      [email, hashPassword(password), str(name ?? '', 'name', { max: 120 })],
    );
    await client.query('insert into profiles (user_id, display_name) values ($1,$2)', [rows[0].id, name ?? null]);
    const token = randomToken(24);
    await client.query(
      `insert into verification_tokens (user_id, kind, token_hash, expires_at)
       values ($1,'email',$2, now() + interval '24 hours')`, [rows[0].id, sha256(token)],
    );
    await auditLog(client, { actorUserId: rows[0].id, action: 'user.signed_up', targetType: 'user', targetId: rows[0].id, ip: req.ip });
    return { ...rows[0], verification_token: token };
  });

  const session = await issueSession(user, { userAgent: req.get('user-agent'), ip: req.ip });
  res.status(201).json({
    user: { id: user.id, email: user.email, name: user.name },
    ...session,
    // In production this is emailed. Surfaced here so the flow is testable end to end.
    email_verification_token: process.env.NODE_ENV === 'production' ? undefined : user.verification_token,
  });
});

authRouter.post('/login', async (req, res) => {
  const { email, password, mfa_code: mfaCode } = req.body ?? {};
  requireFields(req.body, ['email', 'password']);
  const user = await one('select * from users where lower(email) = lower($1)', [email]);
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw unauthorized('Email or password is incorrect');
  }
  if (user.status !== 'active') throw forbidden('This account is suspended');
  if (user.mfa_enabled) {
    if (!mfaCode) throw new AppError(401, 'mfa_required', 'Enter your 6-digit authenticator code');
    if (!totpVerify(user.mfa_secret, mfaCode)) throw unauthorized('That code is not valid');
  }
  await query('update users set last_login_at = now() where id = $1', [user.id]);
  const session = await issueSession(user, { userAgent: req.get('user-agent'), ip: req.ip });
  res.json({
    user: { id: user.id, email: user.email, name: user.name, is_platform_admin: user.is_platform_admin },
    ...session,
  });
});

authRouter.post('/refresh', async (req, res) => {
  const { refresh_token: refreshToken } = req.body ?? {};
  requireFields(req.body, ['refresh_token']);
  res.json(await rotateSession(refreshToken, { userAgent: req.get('user-agent'), ip: req.ip }));
});

authRouter.post('/logout', requireUser, async (req, res) => {
  const { refresh_token: refreshToken } = req.body ?? {};
  if (refreshToken) {
    await query('update sessions set revoked_at = now() where refresh_token_hash = $1 and user_id = $2',
      [sha256(refreshToken), req.user.id]);
  }
  res.json({ ok: true });
});

authRouter.get('/me', requireUser, async (req, res) => {
  const profile = await one('select * from profiles where user_id = $1', [req.user.id]);
  const merchants = await many(
    `select m.id, m.name, m.slug, m.status, m.live_enabled, m.currency, mm.role
       from merchants m join merchant_members mm on mm.merchant_id = m.id
      where mm.user_id = $1 and mm.status = 'active' order by m.created_at`, [req.user.id]);
  res.json({ user: req.user, profile, merchants });
});

authRouter.post('/verify-email', async (req, res) => {
  const { token } = req.body ?? {};
  requireFields(req.body, ['token']);
  const row = await one(
    `select * from verification_tokens
      where token_hash = $1 and kind = 'email' and consumed_at is null and expires_at > now()`,
    [sha256(token)],
  );
  if (!row) throw bad('That verification link is invalid or has expired');
  await withTx(async (client) => {
    await client.query('update verification_tokens set consumed_at = now() where id = $1', [row.id]);
    await client.query('update users set email_verified_at = now() where id = $1', [row.user_id]);
  });
  res.json({ ok: true, verified: true });
});

authRouter.post('/mfa/setup', requireUser, async (req, res) => {
  if (req.user.mfa_enabled) throw conflict('Two-factor authentication is already enabled');
  const secret = totpSecret();
  await query('update users set mfa_secret = $2 where id = $1', [req.user.id, secret]);
  const label = encodeURIComponent(`ZOOBI:${req.user.email}`);
  res.json({
    secret,
    otpauth_url: `otpauth://totp/${label}?secret=${secret}&issuer=ZOOBI&algorithm=SHA1&digits=6&period=30`,
  });
});

authRouter.post('/mfa/enable', requireUser, async (req, res) => {
  const { code } = req.body ?? {};
  requireFields(req.body, ['code']);
  const user = await one('select mfa_secret from users where id = $1', [req.user.id]);
  if (!user?.mfa_secret) throw bad('Start two-factor setup first');
  if (!totpVerify(user.mfa_secret, code)) throw bad('That code is not valid. Check your authenticator app.');
  await query('update users set mfa_enabled = true where id = $1', [req.user.id]);
  await auditLog(null, { actorUserId: req.user.id, action: 'user.mfa_enabled', targetType: 'user', targetId: req.user.id });
  res.json({ ok: true, mfa_enabled: true });
});

authRouter.post('/mfa/disable', requireUser, async (req, res) => {
  const { code } = req.body ?? {};
  requireFields(req.body, ['code']);
  const user = await one('select mfa_secret, mfa_enabled from users where id = $1', [req.user.id]);
  if (!user?.mfa_enabled) throw bad('Two-factor authentication is not enabled');
  if (!totpVerify(user.mfa_secret, code)) throw bad('That code is not valid');
  await query('update users set mfa_enabled = false, mfa_secret = null where id = $1', [req.user.id]);
  await auditLog(null, { actorUserId: req.user.id, action: 'user.mfa_disabled', targetType: 'user', targetId: req.user.id });
  res.json({ ok: true, mfa_enabled: false });
});

authRouter.get('/sessions', requireUser, async (req, res) => {
  const rows = await many(
    `select id, user_agent, ip, created_at, expires_at, revoked_at from sessions
      where user_id = $1 order by created_at desc limit 20`, [req.user.id]);
  res.json({ data: rows });
});

authRouter.delete('/sessions/:id', requireUser, async (req, res) => {
  await query('update sessions set revoked_at = now() where id = $1 and user_id = $2', [req.params.id, req.user.id]);
  res.json({ ok: true });
});

export { signToken };
