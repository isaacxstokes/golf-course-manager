'use strict';

const crypto = require('crypto');
const { promisify } = require('util');
const config = require('./config');
const db = require('./db');
const { ApiError, wrap } = require('./errors');

const scrypt = promisify(crypto.scrypt);

// ---------------------------------------------------------------------------
// Password hashing: scrypt (memory-hard, built into Node) with a random salt per password.
// Stored as  scrypt$N$r$p$salt$hash  so the cost can be raised later without breaking old hashes.
// ---------------------------------------------------------------------------
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

async function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
  });
  return crypto.timingSafeEqual(actual, expected);
}

// A hash to compare against when the username does not exist, so a missing user and a wrong
// password take the same time and cannot be told apart.
let dummyHash;
async function dummyVerify(password) {
  if (!dummyHash) dummyHash = await hashPassword('not-a-real-password');
  await verifyPassword(password, dummyHash);
}

// Password rules enforced when accounts are created.
function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < 10) return 'Password must be at least 10 characters.';
  if (password.length > 200) return 'Password is too long.';
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    return 'Password must include a lowercase letter, an uppercase letter and a number.';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Session token: a signed JWT (HS256) kept in an HttpOnly cookie, so page scripts cannot read it.
// ---------------------------------------------------------------------------
const b64url = (buf) => Buffer.from(buf).toString('base64url');

function signToken(payload) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = b64url(JSON.stringify({ ...payload, iat: now, exp: now + config.sessionSeconds }));
  const sig = crypto.createHmac('sha256', config.secret).update(`${header}.${body}`).digest();
  return `${header}.${body}.${b64url(sig)}`;
}

function verifyToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  let parsedHeader;
  try {
    parsedHeader = JSON.parse(Buffer.from(header, 'base64url').toString());
  } catch {
    return null;
  }
  if (!parsedHeader || parsedHeader.alg !== 'HS256') return null; // never accept "none" or other algorithms
  const expected = crypto.createHmac('sha256', config.secret).update(`${header}.${body}`).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

const COOKIE = config.secureCookies ? '__Host-golf_session' : 'golf_session';

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sessionCookie(value, maxAgeSeconds) {
  const attrs = [`${COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSeconds}`];
  if (config.secureCookies) attrs.push('Secure');
  return attrs.join('; ');
}

function setSession(res, user) {
  const token = signToken({ uid: user.id, role: user.role });
  res.setHeader('Set-Cookie', sessionCookie(token, config.sessionSeconds));
}

function clearSession(res) {
  res.setHeader('Set-Cookie', sessionCookie('', 0));
}

// ---------------------------------------------------------------------------
// Authentication and roles
//   viewer: look at everything and run reports
//   staff:  viewer + add and edit records
//   admin:  staff + delete records
// ---------------------------------------------------------------------------
const RANK = { viewer: 1, staff: 2, admin: 3 };

const requireAuth = wrap(async (req, res, next) => {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  const payload = verifyToken(token);
  if (!payload) throw new ApiError(401, 'Please log in.');
  // Look the user up every time, so a deleted account or changed role takes effect immediately.
  const { rows } = await db.query('SELECT appuserid AS id, username, role FROM appuser WHERE appuserid = $1', [payload.uid]);
  if (!rows.length) throw new ApiError(401, 'Please log in.');
  req.user = rows[0];
  next();
});

const requireRole = (minimum) => (req, res, next) => {
  if (!req.user || RANK[req.user.role] < RANK[minimum]) {
    return next(new ApiError(403, 'Your account is not allowed to do that.'));
  }
  return next();
};

// ---------------------------------------------------------------------------
// CSRF defence for a cookie-based session:
//  1. the cookie is SameSite=Strict (browsers do not send it on cross-site requests),
//  2. every change must carry a custom header that a foreign page cannot add without our
//     permission (we send no CORS headers), and
//  3. if the browser sends an Origin header it must be this site.
// ---------------------------------------------------------------------------
function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-requested-with') !== 'golf-app') {
    return next(new ApiError(403, 'Request blocked for your protection. Please reload the page.'));
  }
  const origin = req.get('origin');
  if (origin) {
    let host;
    try {
      host = new URL(origin).host;
    } catch {
      host = null;
    }
    if (host !== req.get('host')) return next(new ApiError(403, 'Request blocked for your protection. Please reload the page.'));
  }
  return next();
}

// ---------------------------------------------------------------------------
// Security headers (a small, dependency-free version of what "helmet" sets).
// ---------------------------------------------------------------------------
function securityHeaders(req, res, next) {
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ].join('; '),
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (config.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  next();
}

function noStore(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  next();
}

// ---------------------------------------------------------------------------
// Rate limiting (in memory, per client address). Slows down password guessing and floods.
// ---------------------------------------------------------------------------
// The address a request really came from. Behind one trusted proxy the proxy appends the real
// client address to X-Forwarded-For, so we take the LAST entry (earlier ones can be forged).
function clientIp(req) {
  if (config.trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string') {
      const last = forwarded.split(',').pop().trim();
      if (last) return last;
    }
  }
  return req.socket.remoteAddress || 'unknown';
}

function rateLimit({ windowMs, max, message }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, list] of hits) {
      const kept = list.filter((t) => t > cutoff);
      if (kept.length) hits.set(key, kept);
      else hits.delete(key);
    }
  }, Math.min(windowMs, 60000));
  timer.unref();

  return (req, res, next) => {
    const key = clientIp(req);
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => t > now - windowMs);
    if (list.length >= max) {
      const retry = Math.ceil((list[0] + windowMs - now) / 1000);
      res.setHeader('Retry-After', String(retry));
      return next(new ApiError(429, message || 'Too many requests. Please slow down.'));
    }
    list.push(now);
    hits.set(key, list);
    return next();
  };
}

module.exports = {
  hashPassword,
  verifyPassword,
  dummyVerify,
  passwordProblem,
  signToken,
  verifyToken,
  parseCookies,
  setSession,
  clearSession,
  requireAuth,
  requireRole,
  csrfGuard,
  securityHeaders,
  noStore,
  rateLimit,
  clientIp,
  COOKIE,
};
