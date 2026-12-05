'use strict';

// Load a local .env file if there is one (Node 20.12+). Missing file is fine.
try {
  process.loadEnvFile();
} catch {
  /* no .env file */
}

const crypto = require('crypto');
const fs = require('fs');

const env = process.env;
const production = env.NODE_ENV === 'production';

let secret = env.SESSION_SECRET;
if (!secret) {
  if (production) {
    console.error('SESSION_SECRET must be set when NODE_ENV=production.');
    process.exit(1);
  }
  secret = crypto.randomBytes(32).toString('hex');
  console.warn('[config] SESSION_SECRET is not set; using a random one (you will be logged out on restart).');
} else if (secret.length < 32) {
  console.error('SESSION_SECRET must be at least 32 characters long.');
  process.exit(1);
}

let tls = null;
if (env.TLS_KEY_FILE && env.TLS_CERT_FILE) {
  tls = { key: fs.readFileSync(env.TLS_KEY_FILE), cert: fs.readFileSync(env.TLS_CERT_FILE) };
}

const db = env.DATABASE_URL
  ? { connectionString: env.DATABASE_URL }
  : {
      host: env.PGHOST || 'localhost',
      port: Number(env.PGPORT) || 5432,
      database: env.PGDATABASE || 'golf',
      user: env.PGUSER || undefined,
      password: env.PGPASSWORD || undefined,
    };

// Set TRUST_PROXY=1 only when the app sits behind ONE hosting-provider HTTPS proxy (Render, Fly,
// Railway...). It makes the app trust the proxy's X-Forwarded-For / X-Forwarded-Proto headers.
const trustProxy = env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true';

module.exports = {
  port: Number(env.PORT) || 3000,
  production,
  trustProxy,
  publicHost: env.PUBLIC_HOST || null,
  secret,
  sessionSeconds: 2 * 60 * 60,
  tls,
  secureCookies: production || Boolean(tls),
  db,
};
