'use strict';

// TEST-ONLY stand-in for the "express" package (the small subset this app uses), for use when
// the real package cannot be installed. Picked up only when NODE_PATH points at test/shims.
// On your machine, after `npm install`, require('express') is the real Express.

const http = require('http');
const fs = require('fs');
const path = require('path');

function compile(pattern) {
  const keys = [];
  const src = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, (c) => (c === ':' ? c : `\\${c}`))
    .replace(/\/:([A-Za-z0-9_]+)/g, (m, k) => {
      keys.push(k);
      return '/([^/]+)';
    })
    .replace(/\/+$/, '');
  return { keys, re: new RegExp(`^${src}/?$`) };
}

function decorate(req, res) {
  if (req.__decorated) return;
  req.__decorated = true;
  const u = new URL(req.url, 'http://localhost');
  req.originalUrl = req.url;
  req.path = u.pathname;
  req.query = Object.fromEntries(u.searchParams.entries());
  req.params = {};
  req.get = (name) => req.headers[String(name).toLowerCase()];
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.set = (name, value) => {
    res.setHeader(name, value);
    return res;
  };
  res.json = (obj) => {
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
    return res;
  };
  res.send = (body) => {
    if (typeof body === 'object' && !Buffer.isBuffer(body)) return res.json(body);
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(body);
    return res;
  };
}

function makeRouter() {
  const stack = [];

  function handle(req, res, done) {
    decorate(req, res);
    let i = 0;
    const savedUrl = req.url;
    const savedParams = req.params;

    function next(err) {
      if (i >= stack.length) {
        req.url = savedUrl;
        req.params = savedParams;
        return done(err);
      }
      const layer = stack[i++];
      const url = new URL(req.url, 'http://localhost');
      const pathname = url.pathname;

      if (layer.kind === 'use') {
        let matched = false;
        let rest = pathname;
        if (layer.prefix === '/') {
          matched = true;
        } else if (pathname === layer.prefix || pathname.startsWith(`${layer.prefix}/`)) {
          matched = true;
          rest = pathname.slice(layer.prefix.length) || '/';
        }
        if (!matched) return next(err);
        const fn = layer.fn;
        const isErrFn = fn.length === 4;
        if (err && !isErrFn) return next(err);
        if (!err && isErrFn) return next();
        const before = req.url;
        req.url = rest + url.search;
        const out = (e) => {
          req.url = before;
          next(e);
        };
        try {
          if (fn.__router) fn(req, res, out);
          else if (isErrFn) fn(err, req, res, out);
          else fn(req, res, out);
        } catch (e) {
          out(e);
        }
        return undefined;
      }

      // route layer
      if (err) return next(err);
      if (layer.method !== req.method && !(layer.method === 'GET' && req.method === 'HEAD')) return next();
      const m = layer.re.exec(pathname);
      if (!m) return next();
      req.params = {};
      layer.keys.forEach((k, idx) => {
        req.params[k] = decodeURIComponent(m[idx + 1]);
      });
      let h = 0;
      const step = (e) => {
        if (e) return next(e);
        if (h >= layer.handlers.length) return next();
        const fn = layer.handlers[h++];
        try {
          return fn(req, res, step);
        } catch (ex) {
          return step(ex);
        }
      };
      return step();
    }
    next();
  }

  handle.__router = true;
  handle.use = (a, ...rest) => {
    const prefix = typeof a === 'string' ? a.replace(/\/+$/, '') || '/' : '/';
    const fns = typeof a === 'string' ? rest : [a, ...rest];
    for (const fn of fns) stack.push({ kind: 'use', prefix, fn });
    return handle;
  };
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    handle[method] = (route, ...handlers) => {
      const { keys, re } = compile(route);
      stack.push({ kind: 'route', method: method.toUpperCase(), re, keys, handlers });
      return handle;
    };
  }
  return handle;
}

function express() {
  const router = makeRouter();
  const app = (req, res) => {
    router(req, res, (err) => {
      if (err) {
        res.statusCode = 500;
        res.end('Internal Server Error');
      } else {
        res.statusCode = 404;
        res.end(`Cannot ${req.method} ${req.path}`);
      }
    });
  };
  app.use = router.use;
  app.get = router.get;
  app.post = router.post;
  app.put = router.put;
  app.patch = router.patch;
  app.delete = router.delete;
  app.disable = () => app;
  app.set = () => app;
  app.listen = (...args) => http.createServer(app).listen(...args);
  return app;
}

express.Router = makeRouter;

express.json = ({ limit = '100kb' } = {}) => {
  const max = /kb$/i.test(String(limit)) ? parseInt(limit, 10) * 1024 : parseInt(limit, 10) || 102400;
  return (req, res, next) => {
    req.body = {};
    const type = String(req.headers['content-type'] || '');
    if (!type.includes('application/json') || ['GET', 'HEAD'].includes(req.method)) return next();
    let size = 0;
    const chunks = [];
    let failed = false;
    req.on('data', (c) => {
      if (failed) return;
      size += c.length;
      if (size > max) {
        failed = true;
        const e = new Error('request entity too large');
        e.status = 413;
        e.expose = true;
        next(e);
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (failed) return;
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return next();
      try {
        req.body = JSON.parse(text);
        next();
      } catch {
        const e = new Error('invalid json');
        e.status = 400;
        e.expose = true;
        next(e);
      }
    });
  };
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
};

express.static = (root, { index = 'index.html' } = {}) => {
  const base = path.resolve(root);
  return (req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method)) return next();
    const u = new URL(req.url, 'http://localhost');
    let rel = decodeURIComponent(u.pathname);
    if (rel.endsWith('/')) rel += index;
    const file = path.join(base, rel);
    if (!file.startsWith(base + path.sep) && file !== base) return next();
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return next();
      res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
      res.setHeader('Content-Length', st.size);
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(file).pipe(res);
    });
    return undefined;
  };
};

module.exports = express;
