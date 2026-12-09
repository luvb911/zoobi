/**
 * Runtime configuration. Fails fast on anything that would silently weaken
 * security in production.
 */
const env = process.env;

function required(name) {
  const v = env[name];
  if (!v) {
    if (env.NODE_ENV === 'test') return `test-${name.toLowerCase()}-do-not-use-in-production-000000`;
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return v;
}

export const config = {
  env: env.NODE_ENV || 'development',
  port: Number(env.PORT || 4000),
  databaseUrl: env.DATABASE_URL || 'postgres://zoobi:zoobi@localhost:5432/zoobi',
  jwtSecret: required('JWT_SECRET'),
  encryptionKey: required('APP_ENCRYPTION_KEY'),
  publicWebUrl: env.PUBLIC_WEB_URL || 'http://localhost:8080',
  publicApiUrl: env.PUBLIC_API_URL || `http://localhost:${env.PORT || 4000}`,
  liveModeEnabled: env.LIVE_MODE_ENABLED === 'true',
  webhookMaxAttempts: Number(env.WEBHOOK_MAX_ATTEMPTS || 6),
  webhookTimeoutMs: Number(env.WEBHOOK_TIMEOUT_MS || 8000),
  accessTokenTtlSec: 60 * 30,
  refreshTokenTtlSec: 60 * 60 * 24 * 30,
  rateLimit: { windowMs: 60_000, max: 240 },
};

export const isProd = config.env === 'production';
