'use strict';

const express = require('express');
const db = require('../db');
const { ApiError, wrap } = require('../errors');
const { check } = require('../validate');

const router = express.Router();

// Each report runs one parameterized SQL statement. The database does the joining, grouping,
// averaging and filtering; the application only passes the person's choices in as parameters
// and shows labels (names, dates, courses) rather than internal keys.

// ---------------------------------------------------------------------------
// Report 1: Player Round History
// For one player: every round they have played, with total strokes, putts and score to par.
// Joins: player, scorecard, round, course, holescore, hole (6 tables).
// ---------------------------------------------------------------------------
router.get(
  '/round-history',
  wrap(async (req, res) => {
    const { playerId } = check(req.query).pick('playerId', 'player').done();

    const who = await db.query('SELECT firstname || \' \' || lastname AS name FROM player WHERE playerid = $1', [playerId]);
    if (!who.rows.length) throw new ApiError(404, 'That player was not found.');

    const { rows } = await db.query(
      `SELECT to_char(r.rounddate, 'YYYY-MM-DD') AS date,
              COALESCE(to_char(r.teetime, 'HH24:MI'), '') AS "teeTime",
              c.coursename AS course,
              COUNT(hs.holenumber)::int AS "holesPlayed",
              SUM(hs.strokes)::int AS "totalStrokes",
              SUM(hs.putts)::int AS "totalPutts",
              SUM(hs.strokes - h.par)::int AS "toPar"
         FROM player p
         JOIN scorecard sc ON sc.playerid = p.playerid
         JOIN round r ON r.roundid = sc.roundid
         JOIN course c ON c.courseid = r.courseid
         LEFT JOIN holescore hs ON hs.roundid = sc.roundid AND hs.playerid = sc.playerid
         LEFT JOIN hole h ON h.courseid = r.courseid AND h.holenumber = hs.holenumber
        WHERE p.playerid = $1
        GROUP BY r.roundid, r.rounddate, r.teetime, c.coursename
        ORDER BY r.rounddate, r.teetime NULLS LAST`,
      [playerId],
    );

    res.json({
      title: 'Player Round History',
      subtitle: `Every round played by ${who.rows[0].name}`,
      parameters: [{ label: 'Player', value: who.rows[0].name }],
      columns: [
        { key: 'date', label: 'Date' },
        { key: 'teeTime', label: 'Tee time' },
        { key: 'course', label: 'Course' },
        { key: 'holesPlayed', label: 'Holes scored', align: 'right' },
        { key: 'totalStrokes', label: 'Total strokes', align: 'right' },
        { key: 'totalPutts', label: 'Total putts', align: 'right' },
        { key: 'toPar', label: 'To par', align: 'right', format: 'signed' },
      ],
      rows,
    });
  }),
);

// ---------------------------------------------------------------------------
// Report 2: Course Leaderboard
// For one course and a date range: each player's average score over complete nine-hole rounds,
// showing only players with at least N rounds there (default 2).
// Uses GROUP BY with aggregates (COUNT, AVG, MIN) and HAVING. Joins: holescore, round, hole,
// course, player (5 tables).
// ---------------------------------------------------------------------------
router.get(
  '/course-leaderboard',
  wrap(async (req, res) => {
    const c = check(req.query)
      .pick('courseId', 'course')
      .date('from', 'From date')
      .date('to', 'To date')
      .int('minRounds', 'Minimum rounds', { min: 1, max: 50, required: false });
    if (c.out.from && c.out.to && c.out.to < c.out.from) c.fail('to', 'The "to" date cannot be before the "from" date.');
    const d = c.done();
    const minRounds = d.minRounds || 2;

    const course = await db.query('SELECT coursename AS name FROM course WHERE courseid = $1', [d.courseId]);
    if (!course.rows.length) throw new ApiError(404, 'That course was not found.');

    const { rows } = await db.query(
      `SELECT c.coursename AS course,
              p.firstname || ' ' || p.lastname AS player,
              COUNT(*)::int AS "roundsPlayed",
              ROUND(AVG(t.total), 1) AS "avgScore",
              MIN(t.total)::int AS "bestRound",
              ROUND(AVG(t.topar), 1) AS "avgToPar"
         FROM (SELECT hs.roundid, hs.playerid,
                      SUM(hs.strokes) AS total,
                      SUM(hs.strokes - h.par) AS topar
                 FROM holescore hs
                 JOIN round r2 ON r2.roundid = hs.roundid
                 JOIN hole h ON h.courseid = r2.courseid AND h.holenumber = hs.holenumber
                GROUP BY hs.roundid, hs.playerid
               HAVING COUNT(*) = 9) t
         JOIN round r ON r.roundid = t.roundid
         JOIN course c ON c.courseid = r.courseid
         JOIN player p ON p.playerid = t.playerid
        WHERE c.courseid = $1
          AND r.rounddate BETWEEN $2::date AND $3::date
        GROUP BY c.coursename, p.playerid, p.firstname, p.lastname
       HAVING COUNT(*) >= $4::int
        ORDER BY AVG(t.total), p.lastname, p.firstname`,
      [d.courseId, d.from, d.to, minRounds],
    );

    res.json({
      title: 'Course Leaderboard',
      subtitle: `Average score on the ${course.rows[0].name} course, players with ${minRounds} or more complete rounds`,
      parameters: [
        { label: 'Course', value: course.rows[0].name },
        { label: 'From', value: d.from },
        { label: 'To', value: d.to },
        { label: 'Minimum rounds', value: String(minRounds) },
      ],
      columns: [
        { key: 'course', label: 'Course' },
        { key: 'player', label: 'Player' },
        { key: 'roundsPlayed', label: 'Rounds', align: 'right' },
        { key: 'avgScore', label: 'Average score', align: 'right' },
        { key: 'bestRound', label: 'Best round', align: 'right' },
        { key: 'avgToPar', label: 'Average to par', align: 'right', format: 'signed' },
      ],
      rows,
    });
  }),
);

// ---------------------------------------------------------------------------
// Report 3: Tournament Standings
// For one tournament: each bracket match, who played (with their stroke totals), who won, and
// which match the winner advances to. Joins: tournament, tournamentmatch (twice), round, course,
// scorecard, player, holescore (8 tables).
// ---------------------------------------------------------------------------
router.get(
  '/tournament-standings',
  wrap(async (req, res) => {
    const { tournamentId } = check(req.query).pick('tournamentId', 'tournament').done();

    const t = await db.query(
      `SELECT name, to_char(startdate, 'YYYY-MM-DD') AS "startDate", to_char(enddate, 'YYYY-MM-DD') AS "endDate"
         FROM tournament WHERE tournamentid = $1`,
      [tournamentId],
    );
    if (!t.rows.length) throw new ApiError(404, 'That tournament was not found.');

    const { rows } = await db.query(
      `WITH RECURSIVE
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
       SELECT l.label AS "match",
              COALESCE(to_char(r.rounddate, 'YYYY-MM-DD'), 'Not played yet') AS "datePlayed",
              COALESCE(c.coursename, '') AS course,
              COALESCE((SELECT string_agg(p.firstname || ' ' || p.lastname || COALESCE(' (' || tt.total || ')', ''),
                                          ' vs ' ORDER BY p.lastname, p.firstname)
                          FROM scorecard sc
                          JOIN player p ON p.playerid = sc.playerid
                          LEFT JOIN totals tt ON tt.roundid = sc.roundid AND tt.playerid = sc.playerid
                         WHERE sc.roundid = l.roundid), '') AS players,
              COALESCE(w.firstname || ' ' || w.lastname, '') AS winner,
              COALESCE(nx.label, CASE WHEN l.nextmatchid IS NULL THEN 'Championship match' ELSE '' END) AS "advancesTo"
         FROM tournament t
         JOIN labelled l ON l.tournamentid = t.tournamentid
         LEFT JOIN round r ON r.roundid = l.roundid
         LEFT JOIN course c ON c.courseid = r.courseid
         LEFT JOIN player w ON w.playerid = l.winnerplayerid
         LEFT JOIN labelled nx ON nx.matchid = l.nextmatchid
         LEFT JOIN depth dp ON dp.matchid = l.matchid
        WHERE t.tournamentid = $1
        ORDER BY dp.d DESC, r.rounddate NULLS LAST, l.matchid`,
      [tournamentId],
    );

    const info = t.rows[0];
    res.json({
      title: 'Tournament Standings',
      subtitle: `${info.name}, ${info.startDate} to ${info.endDate}`,
      parameters: [{ label: 'Tournament', value: info.name }],
      columns: [
        { key: 'match', label: 'Match' },
        { key: 'datePlayed', label: 'Date played' },
        { key: 'course', label: 'Course' },
        { key: 'players', label: 'Players (total strokes)' },
        { key: 'winner', label: 'Winner' },
        { key: 'advancesTo', label: 'Advances to' },
      ],
      rows,
    });
  }),
);

module.exports = router;
