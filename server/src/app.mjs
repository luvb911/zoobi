import express from 'express';
import { AppError } from './lib.mjs';
import { ProviderError } from './providers/base.mjs';
import { config } from './config.mjs';
import { authRouter } from './routes/auth.mjs';
import { tenantRouter } from './routes/tenant.mjs';
import { merchantsRouter } from './routes/merchants.mjs';
import { adminRouter } from './routes/admin.mjs';
import { publicRouter } from './routes/public.mjs';
import { v1Router } from './routes/v1.mjs';
import { requireUser } from './auth.mjs';
import { query } from './db.mjs';

/* ----------------------------------------------------------- rate limits --- */
const buckets = new Map();
function rateLimit({ windowMs = config.rateLimit.windowMs, max = config.rateLimit.max, keyFn, name = 'default' } = {}) {
  return (req, res, next) => {
    const key = `${name}:${keyFn ? keyFn(req) : `${req.ip}:${req.path.split('/').slice(0, 4).join('/')}`}`;
    const now = Date.now();
    const bucket = buckets.get(key) ?? { count: 0, reset: now + windowMs };
    if (now > bucket.reset) { bucket.count = 0; bucket.reset = now + windowMs; }
    bucket.count += 1;
    buckets.set(key, bucket);
    res.set('x-ratelimit-limit', String(max));
    res.set('x-ratelimit-remaining', String(Math.max(max - bucket.count, 0)));
    res.set('x-ratelimit-reset', String(Math.ceil(bucket.reset / 1000)));
    if (bucket.count > max) {
      res.set('retry-after', String(Math.ceil((bucket.reset - now) / 1000)));
      return next(new AppError(429, 'rate_limited', 'Too many requests. Slow down and retry shortly.'));
    }
    next();
  };
}
// Keep the map from growing without bound.
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets) if (now > v.reset + 60_000) buckets.delete(k);
}, 60_000).unref();

/* ------------------------------------------------------------------ cors --- */
const allowlist = new Set([
  config.publicWebUrl,
  'http://localhost:8080', 'http://127.0.0.1:8080',
  'http://localhost:4000', 'http://127.0.0.1:4000',
  ...(process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
]);

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(express.json({
    limit: '1mb',
    verify: (req, _res, buf) => { req.rawBody = buf?.toString('utf8'); },
  }));

  app.use((req, res, next) => {
    const origin = req.get('origin');
    if (origin && (allowlist.has(origin) || origin.endsWith('.github.io'))) {
      res.set('access-control-allow-origin', origin);
      res.set('vary', 'origin');
      res.set('access-control-allow-headers', 'authorization, content-type, x-merchant-id, idempotency-key, x-api-key');
      res.set('access-control-allow-methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      res.set('access-control-expose-headers', 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  app.use((req, res, next) => {
    res.set('x-content-type-options', 'nosniff');
    res.set('referrer-policy', 'strict-origin-when-cross-origin');
    res.set('x-frame-options', 'DENY');
    res.set('permissions-policy', 'geolocation=(), microphone=(), camera=()');
    next();
  });

  app.get('/health', async (_req, res) => {
    try {
      await query('select 1');
      res.json({ ok: true, service: 'zoobi-api', version: '0.1.0', env: config.env, live_mode: config.liveModeEnabled, time: new Date().toISOString() });
    } catch (err) {
      res.status(503).json({ ok: false, error: 'database_unavailable' });
    }
  });

  // Credential endpoints get a tighter budget than the rest of the API.
  app.use('/api/auth/login', rateLimit({ name: 'login', max: 20, windowMs: 60_000 }));
  app.use('/api/auth/signup', rateLimit({ name: 'signup', max: 10, windowMs: 60_000 }));
  app.use('/api/public', rateLimit({ name: 'public', max: 120, windowMs: 60_000 }));
  app.use('/api/v1', rateLimit({ name: 'v1', max: 300, windowMs: 60_000, keyFn: (req) => req.get('authorization')?.slice(-12) || req.ip }));
  app.use('/api', rateLimit({ name: 'api' }));

  app.use('/api/auth', authRouter);
  app.use('/api/admin', requireUser, adminRouter);
  app.use('/api/merchants', requireUser, merchantsRouter);
  app.use('/api/merchants/:merchantId', requireUser, tenantRouter);
  app.use('/api/public', publicRouter);
  app.use('/api/v1', v1Router);

  app.use((req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: `No route for ${req.method} ${req.path}` } });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({
        error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
      });
    }
    if (err instanceof ProviderError) {
      return res.status(err.httpStatus || 502).json({
        error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
      });
    }
    if (err?.code === '23505') {
      return res.status(409).json({ error: { code: 'duplicate', message: 'That record already exists' } });
    }
    if (err?.code === '23503') {
      return res.status(400).json({ error: { code: 'invalid_reference', message: 'A referenced record does not exist' } });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'invalid_json', message: 'Request body is not valid JSON' } });
    }
    console.error('[error]', err?.stack || err);
    res.status(500).json({ error: { code: 'internal_error', message: 'Something went wrong on our side. The request was not completed.' } });
  });

  return app;
}
