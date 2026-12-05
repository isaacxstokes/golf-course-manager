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
// Tournaments
// ---------------------------------------------------------------------------
const BASE = `
  SELECT t.tournamentid AS id,
         t.name,
         to_char(t.startdate, 'YYYY-MM-DD') AS "startDate",
         to_char(t.enddate, 'YYYY-MM-DD') AS "endDate",
         t.entryfee AS "entryFee",
         (SELECT COUNT(*) FROM tournamentmatch m WHERE m.tournamentid = t.tournamentid)::int AS "matchCount"
  FROM tournament t`;

async function getOne(id) {
  const { rows } = await db.query(`${BASE} WHERE t.tournamentid = $1`, [id]);
  return rows[0] || null;
}

function readBody(body) {
  const c = check(body)
    .text('name', 'Tournament name', { max: 100 })
    .date('startDate', 'Start date')
    .date('endDate', 'End date')
    .num('entryFee', 'Entry fee', { min: 0, max: 99999.99, decimals: 2 });
  if (c.out.startDate && c.out.endDate && c.out.endDate < c.out.startDate) {
    c.fail('endDate', 'The end date cannot be before the start date.');
  }
  return c.done();
}

router.get(
  '/',
  wrap(async (req, res) => {
    const { rows } = await db.query(`${BASE} ORDER BY t.startdate DESC, t.tournamentid DESC`);
    res.json(rows);
  }),
);

router.post(
  '/',
  staff,
  wrap(async (req, res) => {
    const d = readBody(req.body);
    const { rows } = await db.query(
      'INSERT INTO tournament (name, startdate, enddate, entryfee) VALUES ($1, $2, $3, $4) RETURNING tournamentid AS id',
      [d.name, d.startDate, d.endDate, d.entryFee],
    );
    res.status(201).json(await getOne(rows[0].id));
  }),
);

router.put(
  '/:id',
  staff,
  wrap(async (req, res) => {
    const id = paramId(req.params.id, 'tournament');
    const d = readBody(req.body);
    const { rows } = await db.query(
      `UPDATE tournament SET name = $2, startdate = $3, enddate = $4, entryfee = $5
       WHERE tournamentid = $1 RETURNING tournamentid AS id`,
      [id, d.name, d.startDate, d.endDate, d.entryFee],
    );
    if (!rows.length) throw new ApiError(404, 'That tournament was not found.');
    res.json(await getOne(id));
  }),
);

router.delete(
  '/:id',
  admin,
  wrap(async (req, res) => {
    const id = paramId(req.params.id, 'tournament');
    const t = await getOne(id);
    if (!t) throw new ApiError(404, 'That tournament was not found.');
    await guardedDelete(req, res, {
      label: t.name,
      blocker: async () => null,
      effects: async () => [
        t.matchCount ? `its ${plural(t.matchCount, 'bracket match', 'bracket matches')} will be deleted (the rounds themselves stay)` : null,
      ],
      remove: async () => (await db.query('DELETE FROM tournament WHERE tournamentid = $1 RETURNING tournamentid', [id])).rows,
    });
  }),
);

// ---------------------------------------------------------------------------
// Bracket matches. Each match can advance to a "next match" in the same tournament.
// ---------------------------------------------------------------------------

// Labels like "Semifinal #2" so two matches in the same bracket round can be told apart.
const MATCHES_SQL = `
  WITH RECURSIVE
  labelled AS (
    SELECT m.*,
           m.bracketround || CASE WHEN COUNT(*) OVER (PARTITION BY m.tournamentid, m.bracketround) > 1
                                  THEN ' #' || ROW_NUMBER() OVER (PARTITION BY m.tournamentid, m.bracketround ORDER BY m.matchid)
                                  ELSE '' END AS label
    FROM tournamentmatch m
  ),
  depth AS (
    SELECT matchid, 0 AS d FROM tournamentmatch WHERE nextmatchid IS NULL
    UNION ALL
    SELECT m.matchid, dp.d + 1 FROM tournamentmatch m JOIN depth dp ON m.nextmatchid = dp.matchid
  ),
  totals AS (
    SELECT roundid, playerid, SUM(strokes) AS total FROM holescore GROUP BY roundid, playerid
  )
  SELECT l.matchid AS id,
         l.tournamentid AS "tournamentId",
         l.bracketround AS "bracketRound",
         l.label,
         l.roundid AS "roundId",
         CASE WHEN r.roundid IS NULL THEN NULL
              ELSE to_char(r.rounddate, 'YYYY-MM-DD') || COALESCE(' ' || to_char(r.teetime, 'HH24:MI'), '') || ' · ' || c.coursename
         END AS "roundLabel",
         l.nextmatchid AS "nextMatchId",
         nx.label AS "nextMatch",
         l.winnerplayerid AS "winnerPlayerId",
         w.firstname || ' ' || w.lastname AS winner,
         (SELECT string_agg(p.firstname || ' ' || p.lastname || COALESCE(' (' || tt.total || ')', ''), ' vs ' ORDER BY p.lastname, p.firstname)
            FROM scorecard sc
            JOIN player p ON p.playerid = sc.playerid
            LEFT JOIN totals tt ON tt.roundid = sc.roundid AND tt.playerid = sc.playerid
           WHERE sc.roundid = l.roundid) AS players
  FROM labelled l
  LEFT JOIN round r ON r.roundid = l.roundid
  LEFT JOIN course c ON c.courseid = r.courseid
  LEFT JOIN labelled nx ON nx.matchid = l.nextmatchid
  LEFT JOIN player w ON w.playerid = l.winnerplayerid
  LEFT JOIN depth dp ON dp.matchid = l.matchid`;
const MATCH_ORDER = 'ORDER BY dp.d DESC NULLS FIRST, r.rounddate NULLS LAST, l.matchid';

async function getMatch(id) {
  const { rows } = await db.query(`${MATCHES_SQL} WHERE l.matchid = $1`, [id]);
  return rows[0] || null;
}

async function requireTournament(req) {
  const id = paramId(req.params.tournamentId, 'tournament');
  const t = await getOne(id);
  if (!t) throw new ApiError(404, 'That tournament was not found.');
  return t;
}

// Validates a match form. `selfId` is the match being edited (null when creating).
async function readMatch(body, tournamentId, selfId) {
  const c = check(body)
    .text('bracketRound', 'Bracket round', { max: 30 })
    .pick('roundId', 'round', { required: false })
    .pick('nextMatchId', 'next match', { required: false })
    .pick('winnerPlayerId', 'winner', { required: false });
  const { roundId, nextMatchId, winnerPlayerId } = c.out;

  if (roundId && !(await exists('SELECT 1 FROM round WHERE roundid = $1', [roundId]))) {
    c.fail('roundId', 'Please choose a valid round.');
  }

  if (nextMatchId) {
    const { rows } = await db.query('SELECT tournamentid FROM tournamentmatch WHERE matchid = $1', [nextMatchId]);
    if (!rows.length || rows[0].tournamentid !== tournamentId) {
      c.fail('nextMatchId', 'The next match must be another match in this same tournament.');
    } else if (selfId && nextMatchId === selfId) {
      c.fail('nextMatchId', 'A match cannot advance to itself.');
    } else if (selfId) {
      // Follow the chain of "next match" links from the chosen match; if it leads back here we would loop.
      const { rows: loop } = await db.query(
        `WITH RECURSIVE chain AS (
           SELECT matchid, nextmatchid FROM tournamentmatch WHERE matchid = $1
           UNION ALL
           SELECT m.matchid, m.nextmatchid FROM tournamentmatch m JOIN chain ch ON m.matchid = ch.nextmatchid
         )
         SELECT 1 FROM chain WHERE matchid = $2`,
        [nextMatchId, selfId],
      );
      if (loop.length) c.fail('nextMatchId', 'That would make the bracket loop back on itself.');
    }
  }

  if (winnerPlayerId) {
    if (!roundId) {
      c.fail('winnerPlayerId', 'Choose the round that was played before choosing a winner.');
    } else if (
      !(await exists('SELECT 1 FROM scorecard WHERE roundid = $1 AND playerid = $2', [roundId, winnerPlayerId]))
    ) {
      c.fail('winnerPlayerId', 'The winner must be one of the players in the chosen round.');
    }
  }
  return c.done();
}

router.get(
  '/:tournamentId/matches',
  wrap(async (req, res) => {
    const t = await requireTournament(req);
    const { rows } = await db.query(`${MATCHES_SQL} WHERE l.tournamentid = $1 ${MATCH_ORDER}`, [t.id]);
    res.json(rows);
  }),
);

router.post(
  '/:tournamentId/matches',
  staff,
  wrap(async (req, res) => {
    const t = await requireTournament(req);
    const d = await readMatch(req.body, t.id, null);
    const { rows } = await db.query(
      `INSERT INTO tournamentmatch (bracketround, tournamentid, roundid, nextmatchid, winnerplayerid)
       VALUES ($1, $2, $3, $4, $5) RETURNING matchid AS id`,
      [d.bracketRound, t.id, d.roundId, d.nextMatchId, d.winnerPlayerId],
    );
    res.status(201).json(await getMatch(rows[0].id));
  }),
);

// Update and delete address a match directly.
const matches = express.Router();

matches.put(
  '/:id',
  staff,
  wrap(async (req, res) => {
    const id = paramId(req.params.id, 'match');
    const existing = await getMatch(id);
    if (!existing) throw new ApiError(404, 'That match was not found.');
    const d = await readMatch(req.body, existing.tournamentId, id);
    await db.query(
      `UPDATE tournamentmatch SET bracketround = $2, roundid = $3, nextmatchid = $4, winnerplayerid = $5
       WHERE matchid = $1 RETURNING matchid`,
      [id, d.bracketRound, d.roundId, d.nextMatchId, d.winnerPlayerId],
    );
    res.json(await getMatch(id));
  }),
);

matches.delete(
  '/:id',
  admin,
  wrap(async (req, res) => {
    const id = paramId(req.params.id, 'match');
    const m = await getMatch(id);
    if (!m) throw new ApiError(404, 'That match was not found.');
    await guardedDelete(req, res, {
      label: `the ${m.label} match`,
      blocker: async () => null,
      effects: async () => {
        const { rows } = await db.query('SELECT COUNT(*)::int AS n FROM tournamentmatch WHERE nextmatchid = $1', [id]);
        return [rows[0].n ? `${plural(rows[0].n, 'match feeds', 'matches feed')} into it and will no longer advance anywhere` : null];
      },
      remove: async () => (await db.query('DELETE FROM tournamentmatch WHERE matchid = $1 RETURNING matchid', [id])).rows,
    });
  }),
);

module.exports = { tournaments: router, matches };
