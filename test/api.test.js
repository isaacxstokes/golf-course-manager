'use strict';

// End-to-end tests of the web API against a real database.
//   npm run setup-db -- --reset      (gives the tests the known sample data)
//   npm test
// The tests create and delete their own records, but they expect the sample data from populate.sql.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-test-secret-test-secret-123';

const { app } = require('../server/index');
const db = require('../server/db');
const { hashPassword } = require('../server/security');

let server;
let base;
const jars = {};

test.before(async () => {
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  await db.query(`DELETE FROM appuser WHERE username = 'locktest' RETURNING appuserid`);
  await db.query(`INSERT INTO appuser (username, passwordhash, role) VALUES ('locktest', $1, 'viewer') RETURNING appuserid`, [
    await hashPassword('Locktest#12345'),
  ]);
});

test.after(async () => {
  await db.query(`DELETE FROM appuser WHERE username = 'locktest' RETURNING appuserid`);
  await new Promise((r) => server.close(r));
  await db.pool.end();
});

async function call(method, path, { body, as, headers = {}, csrf = true } = {}) {
  const h = { ...headers };
  if (csrf) h['X-Requested-With'] = 'golf-app';
  if (as && jars[as]) h.Cookie = jars[as];
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* no body */
  }
  return { status: res.status, data, res };
}

async function login(user, password) {
  const r = await call('POST', '/api/auth/login', { body: { username: user, password } });
  if (r.status === 200) jars[user] = r.res.headers.get('set-cookie').split(';')[0];
  return r;
}

test('log in as each demo role', async () => {
  for (const [u, p] of [['admin', 'Admin#Golf2026'], ['staff', 'Staff#Golf2026'], ['viewer', 'Viewer#Golf2026']]) {
    const r = await login(u, p);
    assert.equal(r.status, 200, `${u} login`);
    assert.equal(r.data.role, u);
    const cookie = r.res.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
  }
});

// ---------------------------------------------------------------------------
// Security
// ---------------------------------------------------------------------------
test('security: no login means no data', async () => {
  for (const p of ['/api/players', '/api/courses', '/api/reports/round-history?playerId=1', '/api/lookups']) {
    assert.equal((await call('GET', p)).status, 401, p);
  }
});

test('security: wrong password and unknown user give the same answer', async () => {
  const a = await call('POST', '/api/auth/login', { body: { username: 'admin', password: 'nope' } });
  const b = await call('POST', '/api/auth/login', { body: { username: 'nobody', password: 'nope' } });
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.equal(a.data.error, b.data.error);
});

test('security: account locks after 5 wrong passwords, even for the right one', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await login('locktest', 'wrong')).status, 401);
  const r = await login('locktest', 'Locktest#12345');
  assert.equal(r.status, 429);
  assert.match(r.data.error, /locked/i);
});

test('security: forged, tampered and unsigned tokens are rejected', async () => {
  const good = jars.admin.split('=')[1];
  const [h, b, s] = good.split('.');
  const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const tampered = Buffer.from(JSON.stringify({ uid: 1, role: 'admin', exp: 9999999999 })).toString('base64url');
  for (const t of [`${none}.${b}.`, `${h}.${tampered}.${s}`, 'garbage']) {
    const r = await call('GET', '/api/players', { headers: { Cookie: `golf_session=${t}` } });
    assert.equal(r.status, 401);
  }
});

test('security: CSRF guard blocks changes without the header or from another origin', async () => {
  const noHeader = await call('POST', '/api/courses', { as: 'admin', body: { name: 'Evil' }, csrf: false });
  assert.equal(noHeader.status, 403);
  const foreign = await call('POST', '/api/courses', { as: 'admin', body: { name: 'Evil' }, headers: { Origin: 'https://evil.example' } });
  assert.equal(foreign.status, 403);
  const check = await call('GET', '/api/courses', { as: 'admin' });
  assert.ok(!check.data.some((c) => c.name === 'Evil'));
});

test('security: roles (viewer reads, staff edits, admin deletes)', async () => {
  assert.equal((await call('GET', '/api/players', { as: 'viewer' })).status, 200);
  assert.equal((await call('POST', '/api/courses', { as: 'viewer', body: { name: 'Nope' } })).status, 403);
  const made = await call('POST', '/api/courses', { as: 'staff', body: { name: 'Role Test' } });
  assert.equal(made.status, 201);
  assert.equal((await call('DELETE', `/api/courses/${made.data.id}`, { as: 'staff' })).status, 403);
  assert.equal((await call('DELETE', `/api/courses/${made.data.id}`, { as: 'admin' })).status, 200);
});

test('security: SQL injection text is stored as plain text and harms nothing', async () => {
  const evil = "Robert'); DROP TABLE player;--";
  const made = await call('POST', '/api/players', { as: 'admin', body: { firstName: evil, lastName: 'Tables' } });
  assert.equal(made.status, 201);
  assert.equal(made.data.firstName, evil);
  const list = await call('GET', '/api/players', { as: 'admin' });
  assert.ok(list.data.length >= 12);
  assert.equal((await call('DELETE', `/api/players/${made.data.id}`, { as: 'admin' })).status, 200);
  const inj = await call('GET', '/api/reports/round-history?playerId=1%20OR%201=1', { as: 'admin' });
  assert.equal(inj.status, 400);
});

test('security: errors never leak SQL or stack traces', async () => {
  const r = await call('POST', '/api/rounds', { as: 'admin', body: { roundDate: '2026-02-30', courseId: 1 } });
  assert.equal(r.status, 400);
  assert.ok(!/select|insert|at .*\.js|stack/i.test(JSON.stringify(r.data)));
});

test('security: response headers', async () => {
  const r = await call('GET', '/api/players', { as: 'admin' });
  assert.match(r.res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(r.res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.res.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.res.headers.get('cache-control'), 'no-store');
  assert.equal(r.res.headers.get('x-powered-by'), null);
});

// ---------------------------------------------------------------------------
// CRUD for every entity (create, retrieve, update, delete), with names instead of IDs
// ---------------------------------------------------------------------------
test('Membership CRUD', async () => {
  const c = await call('POST', '/api/memberships', { as: 'staff', body: { tier: 'Family', joinDate: '2026-11-01', duesPaidThrough: '2027-11-01' } });
  assert.equal(c.status, 201);
  const id = c.data.id;
  const u = await call('PUT', `/api/memberships/${id}`, { as: 'staff', body: { tier: 'Individual', joinDate: '2026-11-01', duesPaidThrough: '' } });
  assert.equal(u.data.tier, 'Individual');
  assert.ok((await call('GET', '/api/memberships', { as: 'viewer' })).data.some((m) => m.id === id));
  assert.equal((await call('POST', '/api/memberships', { as: 'staff', body: { tier: 'Gold', joinDate: '2026-11-01' } })).status, 400);
  assert.equal((await call('DELETE', `/api/memberships/${id}`, { as: 'admin' })).status, 200);
});

test('Membership delete explains that its players become guests, then does it', async () => {
  const m = (await call('POST', '/api/memberships', { as: 'staff', body: { tier: 'Individual', joinDate: '2026-11-01' } })).data;
  const p = (await call('POST', '/api/players', { as: 'staff', body: { firstName: 'Temp', lastName: 'Member', membershipId: m.id } })).data;
  assert.equal(p.status, 'Individual member');
  const first = await call('DELETE', `/api/memberships/${m.id}`, { as: 'admin' });
  assert.equal(first.status, 409);
  assert.equal(first.data.needsConfirm, true);
  assert.match(first.data.effects.join(' '), /guest/i);
  assert.equal((await call('DELETE', `/api/memberships/${m.id}?confirm=1`, { as: 'admin' })).status, 200);
  const players = (await call('GET', '/api/players', { as: 'admin' })).data;
  assert.equal(players.find((x) => x.id === p.id).status, 'Guest');
  assert.equal((await call('DELETE', `/api/players/${p.id}`, { as: 'admin' })).status, 200);
});

test('Player CRUD and guarded delete', async () => {
  const c = await call('POST', '/api/players', { as: 'staff', body: { firstName: 'Pat', lastName: 'Tester', phone: '515-555-0199', email: 'pat@example.com' } });
  assert.equal(c.status, 201);
  const u = await call('PUT', `/api/players/${c.data.id}`, { as: 'staff', body: { firstName: 'Patricia', lastName: 'Tester', phone: '', email: '' } });
  assert.equal(u.data.firstName, 'Patricia');
  assert.equal((await call('POST', '/api/players', { as: 'staff', body: { firstName: '', lastName: 'x' } })).status, 400);
  assert.equal((await call('DELETE', `/api/players/${c.data.id}`, { as: 'admin' })).status, 200);
  // Ben Carter has scorecards, so he cannot be deleted
  const ben = (await call('GET', '/api/players', { as: 'admin' })).data.find((p) => p.firstName === 'Ben');
  const blocked = await call('DELETE', `/api/players/${ben.id}`, { as: 'admin' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.blocked, true);
  assert.match(blocked.data.error, /Ben Carter/);
});

test('Course, Hole, Round, Scorecard, HoleScore: full chain', async () => {
  const course = (await call('POST', '/api/courses', { as: 'staff', body: { name: 'Test Nine' } })).data;
  assert.equal((await call('POST', '/api/courses', { as: 'staff', body: { name: 'Test Nine' } })).status, 409); // duplicate name
  const renamed = await call('PUT', `/api/courses/${course.id}`, { as: 'staff', body: { name: 'Test Nine B' } });
  assert.equal(renamed.data.name, 'Test Nine B');

  // Hole
  const h = await call('POST', `/api/courses/${course.id}/holes`, { as: 'staff', body: { holeNumber: 1, par: 4, yardage: 350, handicapRating: 3 } });
  assert.equal(h.status, 201);
  assert.equal((await call('POST', `/api/courses/${course.id}/holes`, { as: 'staff', body: { holeNumber: 1, par: 4, yardage: 350, handicapRating: 3 } })).status, 409);
  assert.equal((await call('POST', `/api/courses/${course.id}/holes`, { as: 'staff', body: { holeNumber: 2, par: 7, yardage: 350, handicapRating: 3 } })).status, 400);
  const hu = await call('PUT', `/api/courses/${course.id}/holes/1`, { as: 'staff', body: { par: 5, yardage: 500, handicapRating: 1 } });
  assert.equal(hu.data.par, 5);
  assert.equal((await call('GET', `/api/courses/${course.id}/holes`, { as: 'viewer' })).data.length, 1);

  // Round and scorecard
  const ben = (await call('GET', '/api/players', { as: 'admin' })).data.find((p) => p.firstName === 'Ben');
  const round = (await call('POST', '/api/rounds', { as: 'staff', body: { roundDate: '2026-11-20', teeTime: '09:30', courseId: course.id } })).data;
  assert.equal(round.course, 'Test Nine B');
  const ru = await call('PUT', `/api/rounds/${round.id}`, { as: 'staff', body: { roundDate: '2026-11-21', teeTime: '', courseId: course.id } });
  assert.equal(ru.data.roundDate, '2026-11-21');
  const card = await call('POST', `/api/rounds/${round.id}/scorecards`, { as: 'staff', body: { playerId: ben.id, handicap: '6.5' } });
  assert.equal(card.status, 201);
  assert.equal((await call('POST', `/api/rounds/${round.id}/scorecards`, { as: 'staff', body: { playerId: ben.id } })).status, 409);
  const cu = await call('PUT', `/api/rounds/${round.id}/scorecards/${ben.id}`, { as: 'staff', body: { handicap: '7.1' } });
  assert.equal(cu.status, 200);

  // Hole scores (the grid)
  const grid = `/api/rounds/${round.id}/scorecards/${ben.id}/holes`;
  const bad = await call('PUT', grid, { as: 'staff', body: { holes: [{ holeNumber: 1, strokes: 3, putts: 5 }] } });
  assert.equal(bad.status, 400);
  assert.ok(bad.data.fields['putts-1']);
  const nohole = await call('PUT', grid, { as: 'staff', body: { holes: [{ holeNumber: 2, strokes: 4, putts: 2 }] } });
  assert.equal(nohole.status, 400);
  const ok = await call('PUT', grid, { as: 'staff', body: { holes: [{ holeNumber: 1, strokes: 6, putts: 2 }] } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.holes.find((x) => x.holeNumber === 1).strokes, 6);

  // Guards: hole with scores and course with rounds cannot be deleted
  const holeBlock = await call('DELETE', `/api/courses/${course.id}/holes/1`, { as: 'admin' });
  assert.equal(holeBlock.status, 409);
  assert.equal(holeBlock.data.blocked, true);
  const courseBlock = await call('DELETE', `/api/courses/${course.id}`, { as: 'admin' });
  assert.equal(courseBlock.status, 409);
  assert.equal(courseBlock.data.blocked, true);

  // Clear the score, remove the scorecard (confirm), delete round, hole, course
  await call('PUT', grid, { as: 'staff', body: { holes: [{ holeNumber: 1, strokes: '', putts: '' }] } });
  assert.equal((await call('GET', grid, { as: 'viewer' })).data.holes[0].strokes, null);
  assert.equal((await call('DELETE', `/api/rounds/${round.id}/scorecards/${ben.id}`, { as: 'admin' })).status, 200);
  assert.equal((await call('DELETE', `/api/rounds/${round.id}`, { as: 'admin' })).status, 200);
  assert.equal((await call('DELETE', `/api/courses/${course.id}/holes/1`, { as: 'admin' })).status, 200);
  assert.equal((await call('DELETE', `/api/courses/${course.id}`, { as: 'admin' })).status, 200);
});

test('a round holds at most four players', async () => {
  const players = (await call('GET', '/api/players', { as: 'admin' })).data;
  const round = (await call('POST', '/api/rounds', { as: 'staff', body: { roundDate: '2026-11-22', courseId: 1 } })).data;
  const results = [];
  for (const p of players.slice(0, 5)) results.push((await call('POST', `/api/rounds/${round.id}/scorecards`, { as: 'staff', body: { playerId: p.id } })).status);
  assert.deepEqual(results, [201, 201, 201, 201, 409]);
  const del = await call('DELETE', `/api/rounds/${round.id}`, { as: 'admin' });
  if (del.status === 409) assert.equal((await call('DELETE', `/api/rounds/${round.id}?confirm=1`, { as: 'admin' })).status, 200);
});

test('Tournament and TournamentMatch CRUD', async () => {
  const t = (await call('POST', '/api/tournaments', { as: 'staff', body: { name: 'Test Open', startDate: '2026-12-01', endDate: '2026-12-02', entryFee: '15' } })).data;
  assert.equal(t.entryFee, 15);
  assert.equal((await call('POST', '/api/tournaments', { as: 'staff', body: { name: 'Bad', startDate: '2026-12-05', endDate: '2026-12-02', entryFee: '1' } })).status, 400);
  const tu = await call('PUT', `/api/tournaments/${t.id}`, { as: 'staff', body: { name: 'Test Open II', startDate: '2026-12-01', endDate: '2026-12-02', entryFee: '20.50' } });
  assert.equal(tu.data.entryFee, 20.5);

  const final = (await call('POST', `/api/tournaments/${t.id}/matches`, { as: 'staff', body: { bracketRound: 'Final' } })).data;
  const semi = (await call('POST', `/api/tournaments/${t.id}/matches`, { as: 'staff', body: { bracketRound: 'Semifinal', nextMatchId: final.id } })).data;
  assert.equal(semi.nextMatch, 'Final');
  const loop = await call('PUT', `/api/matches/${final.id}`, { as: 'staff', body: { bracketRound: 'Final', nextMatchId: semi.id } });
  assert.equal(loop.status, 400); // would make the bracket loop
  const list = await call('GET', `/api/tournaments/${t.id}/matches`, { as: 'viewer' });
  assert.deepEqual(list.data.map((m) => m.label), ['Semifinal', 'Final']);

  const blocked = await call('DELETE', `/api/matches/${final.id}`, { as: 'admin' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.needsConfirm, true); // the semifinal feeds into it
  assert.equal((await call('DELETE', `/api/matches/${final.id}?confirm=1`, { as: 'admin' })).status, 200);
  assert.equal((await call('DELETE', `/api/tournaments/${t.id}?confirm=1`, { as: 'admin' })).status, 200);
});

// ---------------------------------------------------------------------------
// Reports (checked against hand-verified totals from the sample data)
// ---------------------------------------------------------------------------
test('report: Player Round History for Ben Carter', async () => {
  const ben = (await call('GET', '/api/players', { as: 'viewer' })).data.find((p) => p.firstName === 'Ben');
  const r = await call('GET', `/api/reports/round-history?playerId=${ben.id}`, { as: 'viewer' });
  assert.equal(r.status, 200);
  assert.equal(r.data.rows.length, 7);
  assert.ok(r.data.rows.every((x) => x.holesPlayed === 9));
  assert.equal((await call('GET', '/api/reports/round-history', { as: 'viewer' })).status, 400);
  assert.equal((await call('GET', '/api/reports/round-history?playerId=99999', { as: 'viewer' })).status, 404);
});

test('report: Course Leaderboard for Red (HAVING at least 2 rounds)', async () => {
  const red = (await call('GET', '/api/courses', { as: 'viewer' })).data.find((c) => c.name === 'Red');
  const r = await call('GET', `/api/reports/course-leaderboard?courseId=${red.id}&from=2026-01-01&to=2026-12-31&minRounds=2`, { as: 'viewer' });
  const got = r.data.rows.map((x) => [x.player, x.roundsPlayed, x.avgScore]);
  assert.deepEqual(got, [['Ben Carter', 4, 40.5], ['Hannah Brooks', 2, 41], ['Maria Lopez', 3, 43], ['Priya Patel', 2, 45]]);
  const strict = await call('GET', `/api/reports/course-leaderboard?courseId=${red.id}&from=2026-01-01&to=2026-12-31&minRounds=4`, { as: 'viewer' });
  assert.deepEqual(strict.data.rows.map((x) => x.player), ['Ben Carter']);
  const backwards = await call('GET', `/api/reports/course-leaderboard?courseId=${red.id}&from=2026-12-31&to=2026-01-01`, { as: 'viewer' });
  assert.equal(backwards.status, 400);
});

test('report: Tournament Standings for the Summer Club Championship', async () => {
  const t = (await call('GET', '/api/tournaments', { as: 'viewer' })).data.find((x) => x.name === 'Summer Club Championship');
  const r = await call('GET', `/api/reports/tournament-standings?tournamentId=${t.id}`, { as: 'viewer' });
  assert.equal(r.data.rows.length, 3);
  const final = r.data.rows[r.data.rows.length - 1];
  assert.equal(final.match, 'Final');
  assert.equal(final.winner, 'Ben Carter');
});

// ---------------------------------------------------------------------------
// Secure file handling (scorecard photos and PDFs attached to a round)
// ---------------------------------------------------------------------------
const { sniff, safeName } = require('../server/routes/attachments');

const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_END = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
const fakePng = (seed) => Buffer.concat([PNG_START, Buffer.from(`pixels-${seed}`), PNG_END]);
const fakeJpeg = (seed) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`jpeg-${seed}`), Buffer.from([0xff, 0xd9])]);
const fakePdf = (seed) => Buffer.from(`%PDF-1.4\n% ${seed}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);

async function upload(roundId, bytes, { as = 'staff', name = 'scorecard.png', type = 'application/octet-stream', csrf = true } = {}) {
  const h = { 'Content-Type': type };
  if (csrf) h['X-Requested-With'] = 'golf-app';
  if (as && jars[as]) h.Cookie = jars[as];
  const res = await fetch(`${base}/api/rounds/${roundId}/attachments?name=${encodeURIComponent(name)}`, { method: 'POST', headers: h, body: bytes });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* no body */
  }
  return { status: res.status, data, res };
}

async function makeRound(date) {
  const course = (await call('GET', '/api/courses', { as: 'viewer' })).data[0];
  const r = await call('POST', '/api/rounds', { as: 'staff', body: { roundDate: date, courseId: course.id } });
  assert.equal(r.status, 201);
  return r.data;
}

test('files: the file type comes from the bytes, and names are rebuilt safely', () => {
  assert.equal(sniff(fakePng(1)), 'image/png');
  assert.equal(sniff(fakeJpeg(1)), 'image/jpeg');
  assert.equal(sniff(fakePdf(1)), 'application/pdf');
  assert.equal(sniff(Buffer.from('<script>alert(1)</script>')), null);
  assert.equal(sniff(Buffer.from('MZ\x90\x00 this is a Windows program')), null);
  assert.equal(sniff(PNG_START), null, 'a PNG header with no ending is rejected');
  assert.equal(sniff(Buffer.from('%PDF-1.4 but never ends')), null);
  assert.equal(safeName('../../etc/passwd', 'png'), 'passwd.png');
  assert.equal(safeName('..\\..\\windows\\system32\\evil.exe', 'png'), 'evil.png');
  assert.equal(safeName('<img src=x onerror=alert(1)>.png', 'png'), 'img src_x onerror_alert(1).png');
  assert.equal(safeName('', 'pdf'), 'upload.pdf');
  assert.equal(safeName('.htaccess', 'jpg'), 'upload.jpg');
  assert.equal(safeName('a\u0000b.php', 'png'), 'a_b.png');
  assert.ok(safeName('x'.repeat(500), 'png').length <= 64);
});

test('files: upload, list, download, and delete as the right roles', async () => {
  const round = await makeRound('2030-01-01');
  const url = `/api/rounds/${round.id}/attachments`;
  const png = fakePng('one');

  const up = await upload(round.id, png, { name: '../../Scorecard <1>.exe' });
  assert.equal(up.status, 201);
  assert.equal(up.data.type, 'image/png');
  assert.equal(up.data.name, 'Scorecard _1.png', 'the extension follows the real type, not the claimed name');
  assert.equal(up.data.size, png.length);
  assert.equal(up.data.uploadedBy, 'staff');

  const list = await call('GET', url, { as: 'viewer' });
  assert.equal(list.status, 200);
  assert.equal(list.data.length, 1);
  assert.equal('data' in list.data[0], false, 'the list never includes the file bytes');

  const dl = await fetch(`${base}${url}/${up.data.id}`, { headers: { Cookie: jars.viewer } });
  assert.equal(dl.status, 200);
  assert.deepEqual(Buffer.from(await dl.arrayBuffer()), png, 'the downloaded bytes are identical');
  assert.equal(dl.headers.get('content-type'), 'image/png');
  assert.match(dl.headers.get('content-disposition'), /^attachment; filename="Scorecard _1\.png"$/);
  assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
  assert.match(dl.headers.get('content-security-policy'), /sandbox/);
  assert.equal(dl.headers.get('cache-control'), 'no-store');

  const inline = await fetch(`${base}${url}/${up.data.id}?inline=1`, { headers: { Cookie: jars.viewer } });
  assert.match(inline.headers.get('content-disposition'), /^inline;/);

  const pdf = await upload(round.id, fakePdf('a'), { name: 'notes.html' });
  assert.equal(pdf.data.type, 'application/pdf');
  assert.equal(pdf.data.name, 'notes.pdf');
  const pdfInline = await fetch(`${base}${url}/${pdf.data.id}?inline=1`, { headers: { Cookie: jars.viewer } });
  assert.match(pdfInline.headers.get('content-disposition'), /^attachment;/, 'PDFs are never shown inline');

  const jpg = await upload(round.id, fakeJpeg('a'), { name: 'photo.png' });
  assert.equal(jpg.data.type, 'image/jpeg');
  assert.equal(jpg.data.name, 'photo.jpg');

  assert.equal((await call('DELETE', `${url}/${up.data.id}`, { as: 'viewer' })).status, 403);
  assert.equal((await call('DELETE', `${url}/${up.data.id}`, { as: 'staff' })).status, 403);
  assert.equal((await call('DELETE', `${url}/${up.data.id}`, { as: 'admin' })).status, 200);
  assert.equal((await call('GET', `${url}/${up.data.id}`, { as: 'viewer' })).status, 404);
  assert.equal((await call('DELETE', `/api/rounds/${round.id}?confirm=1`, { as: 'admin' })).status, 200);
});

test('files: dangerous or malformed uploads are refused', async () => {
  const round = await makeRound('2030-01-02');
  const url = `/api/rounds/${round.id}/attachments`;

  assert.equal((await upload(round.id, fakePng('x'), { as: null })).status, 401, 'login required');
  assert.equal((await upload(round.id, fakePng('x'), { as: 'viewer' })).status, 403, 'viewers cannot upload');
  assert.equal((await upload(round.id, fakePng('x'), { csrf: false })).status, 403, 'CSRF header required');
  assert.equal((await upload(round.id, Buffer.from('{}'), { type: 'application/json' })).status, 415, 'must be raw bytes');
  assert.equal((await upload(round.id, fakePng('x'), { type: 'multipart/form-data; boundary=x' })).status, 415);

  const html = await upload(round.id, Buffer.from('<html><script>alert(document.cookie)</script></html>'), { name: 'evil.png', type: 'application/octet-stream' });
  assert.equal(html.status, 415, 'HTML renamed to .png is not an image');
  const exe = await upload(round.id, Buffer.from('MZ\x90\x00\x03\x00\x00\x00'), { name: 'scorecard.pdf' });
  assert.equal(exe.status, 415, 'a program renamed to .pdf is not a PDF');
  const truncated = await upload(round.id, PNG_START, { name: 'cut-off.png' });
  assert.equal(truncated.status, 415, 'a PNG with no ending is refused');
  assert.equal((await upload(round.id, Buffer.alloc(0))).status, 400, 'empty file');

  const big = Buffer.concat([PNG_START, Buffer.alloc(2 * 1024 * 1024), PNG_END]);
  assert.equal((await upload(round.id, big)).status, 413, 'over 2 MB');

  assert.equal((await upload(999999, fakePng('x'))).status, 404, 'unknown round');
  assert.equal((await call('GET', `${url}/999999`, { as: 'viewer' })).status, 404);
  assert.equal((await call('GET', `${url}/abc`, { as: 'viewer' })).status, 404);

  assert.equal((await call('GET', url, { as: 'viewer' })).data.length, 0, 'nothing was stored');
  assert.equal((await call('DELETE', `/api/rounds/${round.id}`, { as: 'admin' })).status, 200);
});

test('files: no duplicates, five per round, and an attachment cannot be read through another round', async () => {
  const round = await makeRound('2030-01-03');
  const other = await makeRound('2030-01-04');
  const url = `/api/rounds/${round.id}/attachments`;

  const first = await upload(round.id, fakePng('dup'));
  assert.equal(first.status, 201);
  const again = await upload(round.id, fakePng('dup'));
  assert.equal(again.status, 409);
  assert.match(again.data.error, /already attached/);

  for (let i = 0; i < 4; i += 1) assert.equal((await upload(round.id, fakePng(`n${i}`))).status, 201);
  const sixth = await upload(round.id, fakePng('n-extra'));
  assert.equal(sixth.status, 409);
  assert.match(sixth.data.error, /at most 5/);

  assert.equal((await call('GET', `/api/rounds/${other.id}/attachments/${first.data.id}`, { as: 'viewer' })).status, 404);
  assert.equal((await call('DELETE', `/api/rounds/${other.id}/attachments/${first.data.id}`, { as: 'admin' })).status, 404);

  // Deleting the round warns about the files, then removes them with it.
  const warn = await call('DELETE', `/api/rounds/${round.id}`, { as: 'admin' });
  assert.equal(warn.status, 409);
  assert.ok(warn.data.effects.some((e) => /5 attached files will be deleted/.test(e)));
  assert.equal((await call('DELETE', `/api/rounds/${round.id}?confirm=1`, { as: 'admin' })).status, 200);
  const left = await db.query('SELECT COUNT(*)::int AS n FROM roundattachment WHERE roundid = $1', [round.id]);
  assert.equal(left.rows[0].n, 0, 'attachments are removed with their round');
  assert.equal((await call('DELETE', `/api/rounds/${other.id}`, { as: 'admin' })).status, 200);
  assert.ok(url);
});

// ---------------------------------------------------------------------------
// Deployment: production mode behind a hosting provider's HTTPS proxy
// ---------------------------------------------------------------------------
const path = require('node:path');
const { spawn } = require('node:child_process');

test('deployment: production + TRUST_PROXY redirects HTTP, sets secure cookies, and limits by real client address', async () => {
  const port = 3200 + Math.floor(Math.random() * 600);
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, NODE_ENV: 'production', TRUST_PROXY: '1', PORT: String(port), SESSION_SECRET: 'p'.repeat(48) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  try {
    for (let i = 0; i < 100 && !/running at/.test(log); i += 1) await new Promise((r) => setTimeout(r, 100));
    assert.match(log, /running at/, `server did not start: ${log}`);
    const url = `http://127.0.0.1:${port}`;
    const viaProxy = (extra = {}) => ({ redirect: 'manual', headers: { 'X-Forwarded-Proto': 'https', 'X-Requested-With': 'golf-app', ...extra } });

    const health = await fetch(`${url}/healthz`, viaProxy());
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });

    const plain = await fetch(`${url}/api/players`, { redirect: 'manual', headers: { 'X-Forwarded-Proto': 'http' } });
    assert.equal(plain.status, 308, 'plain HTTP is sent to HTTPS');
    assert.equal(plain.headers.get('location'), `https://127.0.0.1:${port}/api/players`);

    const login = await fetch(`${url}/api/auth/login`, {
      ...viaProxy({ 'Content-Type': 'application/json' }),
      method: 'POST',
      body: JSON.stringify({ username: 'viewer', password: 'Viewer#Golf2026' }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie');
    assert.match(cookie, /^__Host-golf_session=/);
    assert.match(cookie, /; Secure/);
    assert.match(cookie, /HttpOnly/);
    assert.match(login.headers.get('strict-transport-security'), /max-age=\d+/);

    // Login attempts are counted per real client address (the LAST X-Forwarded-For entry), so
    // forging the first entry does not help, and a different client is not affected.
    const attempt = (forwarded) =>
      fetch(`${url}/api/auth/login`, {
        ...viaProxy({ 'Content-Type': 'application/json', 'X-Forwarded-For': forwarded }),
        method: 'POST',
        body: JSON.stringify({ username: 'nobody', password: 'Wrong#Password1' }),
      });
    let last = 0;
    for (let i = 0; i < 25 && last !== 429; i += 1) last = (await attempt(`10.0.0.${i}, 203.0.113.7`)).status;
    assert.equal(last, 429, 'the same real address is limited even when the forged part changes');
    assert.equal((await attempt('203.0.113.99')).status, 401, 'a different address is not limited');
  } finally {
    child.kill();
  }
});
