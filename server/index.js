'use strict';

const path = require('path');
const http = require('http');
const https = require('https');
const express = require('express');
const config = require('./config');
const { ApiError, errorHandler } = require('./errors');
const { securityHeaders, csrfGuard, requireAuth, noStore, rateLimit } = require('./security');

const app = express();
app.disable('x-powered-by');

app.use(securityHeaders);

// Health check for hosting providers. No login, no database, no data.
app.get('/healthz', (req, res) => res.json({ ok: true }));

// Behind a hosting provider's HTTPS proxy: send anyone who arrives over plain HTTP to HTTPS.
if (config.production && config.trustProxy) {
  app.use((req, res, next) => {
    if (req.headers['x-forwarded-proto'] !== 'http') return next();
    const host = config.publicHost || req.headers.host || '';
    if (!/^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host)) return next(new ApiError(400, 'The request could not be read.'));
    res.statusCode = 308;
    res.setHeader('Location', `https://${host}${req.originalUrl}`);
    return res.end();
  });
}

app.use(rateLimit({ windowMs: 60 * 1000, max: 600, message: 'Too many requests. Please slow down.' }));

// The built web page (public/) is served without a login; it holds no data.
app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html' }));

// Everything under /api: size-limited JSON, CSRF guard, never cached.
app.use('/api', noStore, csrfGuard, express.json({ limit: '100kb' }));

app.use('/api/auth', require('./routes/auth'));

// Every route below this line requires a logged-in user; each route then checks the role.
app.use('/api', requireAuth);
app.use('/api/lookups', require('./routes/lookups'));
app.use('/api/memberships', require('./routes/memberships'));
app.use('/api/players', require('./routes/players'));
app.use('/api/courses', require('./routes/courses'));
app.use('/api/rounds', require('./routes/attachments'));
app.use('/api/rounds', require('./routes/rounds'));
const tournaments = require('./routes/tournaments');
app.use('/api/tournaments', tournaments.tournaments);
app.use('/api/matches', tournaments.matches);
app.use('/api/reports', require('./routes/reports'));

app.use('/api', (req, res, next) => next(new ApiError(404, 'That address does not exist.')));
app.use(errorHandler);

function start() {
  const server = config.tls ? https.createServer(config.tls, app) : http.createServer(app);
  server.listen(config.port, () => {
    const scheme = config.tls ? 'https' : 'http';
    console.log(`Golf Course Manager running at ${scheme}://localhost:${config.port}`);
    if (config.production && !config.tls) {
      console.log('Note: production mode without TLS_KEY_FILE/TLS_CERT_FILE; put an HTTPS proxy in front of this.');
    }
  });
  return server;
}

if (require.main === module) start();

module.exports = { app, start };
