'use strict';

const express = require('express');
const db = require('../db');
const { ApiError, wrap } = require('../errors');
const { check, paramId } = require('../validate');
const { requireRole } = require('../security');
const { guardedDelete, plural, exists } = require('./helpers');

const router = express.Router();
const staff = requireRole('staff');
const admin = requireRole('admin');

// ---------------------------------------------------------------------------
// Rounds
// ---------------------------------------------------------------------------
const BASE = `
  SELECT r.roundid AS id,
         to_char(r.rounddate, 'YYYY-MM-DD') AS "roundDate",
         to_char(r.teetime, 'HH24:MI') AS "teeTime",
         r.courseid AS "courseId",
         c.coursename AS course,
         COUNT(sc.playerid)::int AS "playerCount",
         COALESCE(string_agg(p.firstname || ' ' || p.lastname, ', ' ORDER BY p.lastname, p.firstname), '') AS players,
         (SELECT t.name || ' (' || m.bracketround || ')'
            FROM tournamentmatch m JOIN tournament t ON t.tournamentid = m.tournamentid
           WHERE m.roundid = r.roundid) AS tournament
  FROM round r
  JOIN course c ON c.courseid = r.courseid
  LEFT JOIN scorecard sc ON sc.roundid = r.roundid
  LEFT JOIN player p ON p.playerid = sc.playerid`;
const GROUP = 'GROUP BY r.roundid, c.coursename';

async function getOne(id) {
  const { rows } = await db.query(`${BASE} WHERE r.roundid = $1 ${GROUP}`, [id]);
  return rows[0] || null;
}

async function readBody(body) {
  const c = check(body)
    .date('roundDate', 'Date')
    .time('teeTime', 'Tee time', { required: false })
    .pick('courseId', 'course');
  if (c.out.courseId && !(await exists('SELECT 1 FROM course WHERE courseid = $1', [c.out.courseId]))) {
    c.fail('courseId', 'Please choose a valid course.');
  }
  return c.done();
}

router.get(
  '/',
  wrap(async (req, res) => {
    const { rows } = await db.query(
      `${BASE} ${GROUP} ORDER BY r.rounddate DESC, r.teetime DESC NULLS LAST, r.roundid DESC`,
    );
    res.json(rows);
  }),
);

router.post(
  '/',
  staff,
  wrap(async (req, res) => {
    const d = await readBody(req.body);
    const { rows } = await db.query(
      'INSERT INTO round (rounddate, teetime, courseid) VALUES ($1, $2, $3) RETURNING roundid AS id',
      [d.roundDate, d.teeTime, d.courseId],
    );
    res.status(201).json(await getOne(rows[0].id));
  }),
);

router.put(
  '/:id',
  staff,
  wrap(async (req, res) => {
    const id = paramId(req.params.id, 'round');
    const d = await readBody(req.body);
    const { rows } = await db.query(
      'UPDATE round SET rounddate = $2, teetime = $3, courseid = $4 WHERE roundid = $1 RETURNING roundid AS id',
      [id, d.roundDate, d.teeTime, d.courseId],
    );
    if (!rows.length) throw new ApiError(404, 'That round was not found.');
    res.json(await getOne(id));
  }),
);

router.delete(
  '/:id',
  admin,
  wrap(async (req, res) => {
    const id = paramId(req.params.id, 'round');
    const r = await getOne(id);
    if (!r) throw new ApiError(404, 'That round was not found.');
    await guardedDelete(req, res, {
      label: `the ${r.course} round on ${r.roundDate}`,
      blocker: async () => null,
      effects: async () => {
        const { rows } = await db.query(
          `SELECT (SELECT COUNT(*) FROM scorecard WHERE roundid = $1)::int AS cards,
                  (SELECT COUNT(*) FROM holescore WHERE roundid = $1)::int AS scores,
                  (SELECT COUNT(*) FROM tournamentmatch WHERE roundid = $1)::int AS matches,
                  (SELECT COUNT(*) FROM roundattachment WHERE roundid = $1)::int AS files`,
          [id],
        );
        const { cards, scores, matches, files } = rows[0];
        return [
          cards ? `${plural(cards, 'scorecard', 'scorecards')} and ${plural(scores, 'hole score', 'hole scores')} will be deleted` : null,
          files ? `${plural(files, 'attached file', 'attached files')} will be deleted` : null,
          matches ? 'the tournament match played as this round will lose its round link' : null,
        ];
      },
      remove: async () => (await db.query('DELETE FROM round WHERE roundid = $1 RETURNING roundid', [id])).rows,
    });
  }),
);

// ---------------------------------------------------------------------------
// Scorecards (one player in one round)
// ---------------------------------------------------------------------------
async function requireRound(req) {
  const id = paramId(req.params.roundId, 'round');
  const r = await getOne(id);
  if (!r) throw new ApiError(404, 'That round was not found.');
  return r;
}

const CARD_SQL = `
  SELECT sc.playerid AS "playerId",
         p.firstname || ' ' || p.lastname AS player,
         sc.handicapattime AS handicap,
         COUNT(hs.holenumber)::int AS "holesEntered",
         SUM(hs.strokes)::int AS "totalStrokes",
         SUM(hs.putts)::int AS "totalPutts"
  FROM scorecard sc
  JOIN player p ON p.playerid = sc.playerid
  LEFT JOIN holescore hs ON hs.roundid = sc.roundid AND hs.playerid = sc.playerid
  WHERE sc.roundid = $1`;
const CARD_GROUP = 'GROUP BY sc.playerid, p.firstname, p.lastname, sc.handicapattime';

async function getCard(roundId, playerId) {
  const { rows } = await db.query(`${CARD_SQL} AND sc.playerid = $2 ${CARD_GROUP}`, [roundId, playerId]);
  return rows[0] || null;
}

router.get(
  '/:roundId/scorecards',
  wrap(async (req, res) => {
    const r = await requireRound(req);
    const { rows } = await db.query(`${CARD_SQL} ${CARD_GROUP} ORDER BY p.lastname, p.firstname`, [r.id]);
    res.json(rows);
  }),
);

router.post(
  '/:roundId/scorecards',
  staff,
  wrap(async (req, res) => {
    const r = await requireRound(req);
    const c = check(req.body).pick('playerId', 'player').num('handicap', 'Handicap', { min: 0, max: 54, decimals: 1, required: false });
    if (c.out.playerId && !(await exists('SELECT 1 FROM player WHERE playerid = $1', [c.out.playerId]))) {
      c.fail('playerId', 'Please choose a valid player.');
    }
    const d = c.done();
    await db.query('INSERT INTO scorecard (roundid, playerid, handicapattime) VALUES ($1, $2, $3) RETURNING playerid', [
      r.id,
      d.playerId,
      d.handicap,
    ]);
    res.status(201).json(await getCard(r.id, d.playerId));
  }),
);

router.put(
  '/:roundId/scorecards/:playerId',
  staff,
  wrap(async (req, res) => {
    const r = await requireRound(req);
    const playerId = paramId(req.params.playerId, 'player');
    const d = check(req.body).num('handicap', 'Handicap', { min: 0, max: 54, decimals: 1, required: false }).done();
    const { rows } = await db.query(
      'UPDATE scorecard SET handicapattime = $3 WHERE roundid = $1 AND playerid = $2 RETURNING playerid',
      [r.id, playerId, d.handicap],
    );
    if (!rows.length) throw new ApiError(404, 'That player is not on this round.');
    res.json(await getCard(r.id, playerId));
  }),
);

router.delete(
  '/:roundId/scorecards/:playerId',
  admin,
  wrap(async (req, res) => {
    const r = await requireRound(req);
    const playerId = paramId(req.params.playerId, 'player');
    const card = await getCard(r.id, playerId);
    if (!card) throw new ApiError(404, 'That player is not on this round.');
    await guardedDelete(req, res, {
      label: `${card.player}'s scorecard for the ${r.course} round on ${r.roundDate}`,
      blocker: async () => null,
      effects: async () => [
        card.holesEntered ? `${plural(card.holesEntered, 'hole score', 'hole scores')} will be deleted` : null,
      ],
      remove: async () =>
        (await db.query('DELETE FROM scorecard WHERE roundid = $1 AND playerid = $2 RETURNING playerid', [r.id, playerId])).rows,
    });
  }),
);

// ---------------------------------------------------------------------------
// Hole scores: the nine holes of one player's scorecard
// ---------------------------------------------------------------------------
async function holeGrid(roundId, playerId) {
  const { rows } = await db.query(
    `SELECT g.n AS "holeNumber", h.par, h.yardage, hs.strokes, hs.putts
       FROM round r
      CROSS JOIN generate_series(1, 9) AS g(n)
       LEFT JOIN hole h ON h.courseid = r.courseid AND h.holenumber = g.n
       LEFT JOIN holescore hs ON hs.roundid = r.roundid AND hs.playerid = $2 AND hs.holenumber = g.n
      WHERE r.roundid = $1
      ORDER BY g.n`,
    [roundId, playerId],
  );
  return rows;
}

async function requireCard(req) {
  const r = await requireRound(req);
  const playerId = paramId(req.params.playerId, 'player');
  const card = await getCard(r.id, playerId);
  if (!card) throw new ApiError(404, 'That player is not on this round.');
  return { r, card };
}

router.get(
  '/:roundId/scorecards/:playerId/holes',
  wrap(async (req, res) => {
    const { r, card } = await requireCard(req);
    res.json({ round: { date: r.roundDate, course: r.course }, player: card.player, holes: await holeGrid(r.id, card.playerId) });
  }),
);

// Save the whole grid at once. A hole with strokes is created or updated; a hole left blank is deleted.
router.put(
  '/:roundId/scorecards/:playerId/holes',
  staff,
  wrap(async (req, res) => {
    const { r, card } = await requireCard(req);
    const input = req.body && Array.isArray(req.body.holes) ? req.body.holes : null;
    if (!input || input.length === 0 || input.length > 9) throw new ApiError(400, 'No scores were sent.');

    const defined = new Set(
      (await db.query('SELECT holenumber FROM hole WHERE courseid = $1', [r.courseId])).rows.map((x) => x.holenumber),
    );

    const errors = {};
    const toSave = [];
    const toClear = [];
    const seen = new Set();
    for (const raw of input) {
      const c = check(raw)
        .int('holeNumber', 'Hole number', { min: 1, max: 9 })
        .int('strokes', 'Strokes', { min: 1, max: 20, required: false })
        .int('putts', 'Putts', { min: 0, max: 20, required: false });
      const n = c.out.holeNumber;
      const key = (f) => `${f}-${n ?? 'x'}`;
      if (Object.keys(c.errors).length) {
        for (const [f, msg] of Object.entries(c.errors)) errors[key(f)] = msg;
        continue;
      }
      if (seen.has(n)) {
        errors[key('strokes')] = 'This hole was sent twice.';
        continue;
      }
      seen.add(n);
      const { strokes, putts } = c.out;
      if (strokes === null) {
        if (putts !== null) errors[key('strokes')] = `Enter the strokes for hole ${n}, or clear its putts.`;
        else toClear.push(n);
        continue;
      }
      if (putts !== null && putts > strokes) {
        errors[key('putts')] = 'Putts cannot be more than strokes.';
        continue;
      }
      if (!defined.has(n)) {
        errors[key('strokes')] = `The ${r.course} course has no hole ${n} set up yet, so a score cannot be recorded for it.`;
        continue;
      }
      toSave.push({ n, strokes, putts });
    }
    if (Object.keys(errors).length) throw new ApiError(400, 'Please fix the highlighted scores.', errors);

    // All-or-nothing: either every change is saved or none is.
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      if (toClear.length) {
        await client.query(
          'DELETE FROM holescore WHERE roundid = $1 AND playerid = $2 AND holenumber = ANY($3::int[]) RETURNING holenumber',
          [r.id, card.playerId, toClear],
        );
      }
      for (const s of toSave) {
        await client.query(
          `INSERT INTO holescore (roundid, playerid, holenumber, strokes, putts)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (roundid, playerid, holenumber) DO UPDATE SET strokes = EXCLUDED.strokes, putts = EXCLUDED.putts
           RETURNING holenumber`,
          [r.id, card.playerId, s.n, s.strokes, s.putts],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* connection already gone */
      }
      throw err;
    } finally {
      client.release();
    }

    res.json({ player: card.player, holes: await holeGrid(r.id, card.playerId) });
  }),
);

module.exports = router;
