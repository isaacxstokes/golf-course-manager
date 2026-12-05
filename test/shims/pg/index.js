'use strict';

// TEST-ONLY stand-in for the "pg" package, used when the real package cannot be installed
// (for example in an offline sandbox). It drives the real PostgreSQL through the `psql`
// command-line client, one persistent session per connection so transactions work.
//
// It is only picked up when NODE_PATH points at test/shims. The application itself always
// does require('pg') and, on your machine after `npm install`, gets the real driver.
//
// Supported: Pool/Client .query(text, params), pool.connect() with BEGIN/COMMIT, pool.end().
// Statements must be SELECT/WITH/VALUES, or INSERT/UPDATE/DELETE ... RETURNING, or plain
// statements with no parameters (schema files, BEGIN, COMMIT).

const { spawn } = require('child_process');

const types = { setTypeParser() {} };

function literal(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number' || typeof v === 'bigint') {
    if (!Number.isFinite(Number(v))) throw new Error('non-finite number parameter');
    return String(v);
  }
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (Buffer.isBuffer(v)) return `'\\x${v.toString('hex')}'::bytea`;
  if (Array.isArray(v)) {
    const items = v.map((x) => {
      if (x === null || x === undefined) return 'NULL';
      if (typeof x === 'number') return String(x);
      return `"${String(x).replace(/(["\\])/g, '\\$1')}"`;
    });
    return `'{${items.join(',').replace(/'/g, "''")}}'`;
  }
  const s = String(v);
  if (s.includes('\u0000')) throw new Error('NUL byte in parameter');
  return `'${s.replace(/'/g, "''")}'`;
}

function interpolate(text, params) {
  if (!params || !params.length) return text;
  return text.replace(/\$(\d+)/g, (m, n) => {
    const i = Number(n) - 1;
    if (i < 0 || i >= params.length) throw new Error(`no parameter $${n}`);
    return literal(params[i]);
  });
}

const sessions = new Set();
process.on('exit', () => {
  for (const s of sessions) s.kill();
});

class Session {
  constructor(cfg) {
    const env = { ...process.env };
    if (cfg.database) env.PGDATABASE = cfg.database;
    if (cfg.user) env.PGUSER = cfg.user;
    if (cfg.password) env.PGPASSWORD = cfg.password;
    if (cfg.host && cfg.host !== 'localhost') env.PGHOST = cfg.host;
    if (cfg.host && cfg.host !== 'localhost' && cfg.port) env.PGPORT = String(cfg.port);
    this.child = spawn('sh', ['-c', 'exec psql -X -q -t -A -v ON_ERROR_STOP=0 -v VERBOSITY=verbose 2>&1'], { env });
    this.buffer = '';
    this.waiter = null;
    this.chain = Promise.resolve();
    this.counter = 0;
    this.child.stdout.on('data', (d) => {
      this.buffer += d.toString();
      this.flush();
    });
    sessions.add(this.child);
  }

  flush() {
    if (!this.waiter) return;
    const marker = this.waiter.marker;
    const i = this.buffer.indexOf(marker);
    if (i < 0) return;
    const chunk = this.buffer.slice(0, i);
    this.buffer = this.buffer.slice(i + marker.length).replace(/^\r?\n/, '');
    const { resolve } = this.waiter;
    this.waiter = null;
    resolve(chunk);
  }

  run(sql) {
    const job = this.chain.then(
      () =>
        new Promise((resolve) => {
          const marker = `__END_${++this.counter}__`;
          this.waiter = { marker, resolve };
          this.child.stdin.write(`${sql}\n\\echo ${marker}\n`);
        }),
    );
    this.chain = job.catch(() => {});
    return job;
  }

  kill() {
    this.child.kill();
    sessions.delete(this.child);
  }
}

function parseError(chunk) {
  const m = chunk.match(/^ERROR:\s+([0-9A-Z]{5}):\s+(.*)$/m);
  if (!m) return null;
  const err = new Error(m[2]);
  err.code = m[1];
  const c = chunk.match(/^CONSTRAINT NAME:\s+(\S+)/m);
  if (c) err.constraint = c[1];
  const d = chunk.match(/^DETAIL:\s+(.*)$/m);
  if (d) err.detail = d[1];
  return err;
}

async function runQuery(session, text, params) {
  const sql = interpolate(text, params).trim().replace(/;\s*$/, '');
  const isRead = /^(select|with|values)\b/i.test(sql);
  const isDml = /^(insert|update|delete)\b/i.test(sql) && /\breturning\b/i.test(sql);
  if (isRead || isDml) {
    const chunk = await session.run(`WITH __q AS (${sql}) SELECT coalesce(json_agg(__q), '[]'::json) FROM __q;`);
    const err = parseError(chunk);
    if (err) throw err;
    const json = chunk.trim();
    const rows = JSON.parse(json);
    // The real driver returns BYTEA columns as Buffers; psql's JSON shows them as "\\x<hex>".
    for (const row of rows) {
      for (const [k, val] of Object.entries(row)) {
        if (typeof val === 'string' && /^\\x([0-9a-f]{2})+$/i.test(val)) row[k] = Buffer.from(val.slice(2), 'hex');
      }
    }
    return { rows, rowCount: rows.length };
  }
  const chunk = await session.run(`${sql};`);
  const err = parseError(chunk);
  if (err) throw err;
  return { rows: [], rowCount: 0 };
}

class Client {
  constructor(cfg = {}) {
    this.cfg = cfg;
    this.session = null;
  }

  async connect() {
    this.session = new Session(this.cfg);
  }

  query(text, params) {
    if (!this.session) this.session = new Session(this.cfg);
    return runQuery(this.session, text, params);
  }

  async end() {
    if (this.session) this.session.kill();
    this.session = null;
  }
}

class Pool {
  constructor(cfg = {}) {
    this.cfg = cfg;
    this.free = [];
    this.all = new Set();
  }

  on() {}

  acquire() {
    const s = this.free.pop() || new Session(this.cfg);
    this.all.add(s);
    return s;
  }

  async query(text, params) {
    const s = this.acquire();
    try {
      return await runQuery(s, text, params);
    } finally {
      this.free.push(s);
    }
  }

  async connect() {
    const s = this.acquire();
    return {
      query: (text, params) => runQuery(s, text, params),
      release: () => this.free.push(s),
    };
  }

  async end() {
    for (const s of this.all) s.kill();
    this.all.clear();
    this.free = [];
  }
}

module.exports = { Pool, Client, types };
