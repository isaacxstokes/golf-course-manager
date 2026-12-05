'use strict';

const express = require('express');
const db = require('../db');
const { wrap } = require('../errors');

const router = express.Router();

// Everything the drop-down lists need, in one call. Each option is { id, label }: the browser
// shows the label and sends the id back, so nobody ever has to type or see a key.
router.get(
  '/',
  wrap(async (req, res) => {
    const [memberships, players, courses, rounds, tournaments, range] = await Promise.all([
      db.query(
        `SELECT m.membershipid AS id,
                m.tier || ' · joined ' || to_char(m.joindate, 'YYYY-MM-DD') ||
                  COALESCE(' (' || NULLIF(string_agg(p.firstname || ' ' || p.lastname, ', ' ORDER BY p.lastname, p.firstname), '') || ')', ' (no players yet)') AS label
           FROM membership m LEFT JOIN player p ON p.membershipid = m.membershipid
          GROUP BY m.membershipid ORDER BY m.joindate, m.membershipid`,
      ),
      db.query(
        `SELECT playerid AS id, firstname || ' ' || lastname AS label
           FROM player ORDER BY lastname, firstname, playerid`,
      ),
      db.query('SELECT courseid AS id, coursename AS label FROM course ORDER BY coursename'),
      db.query(
        `SELECT r.roundid AS id,
                to_char(r.rounddate, 'YYYY-MM-DD') || COALESCE(' ' || to_char(r.teetime, 'HH24:MI'), '') || ' · ' || c.coursename AS label
           FROM round r JOIN course c ON c.courseid = r.courseid
          ORDER BY r.rounddate DESC, r.teetime DESC NULLS LAST, r.roundid DESC`,
      ),
      db.query('SELECT tournamentid AS id, name AS label FROM tournament ORDER BY startdate DESC, tournamentid DESC'),
      db.query(
        `SELECT to_char(MIN(rounddate), 'YYYY-MM-DD') AS min, to_char(MAX(rounddate), 'YYYY-MM-DD') AS max FROM round`,
      ),
    ]);
    res.json({
      memberships: memberships.rows,
      players: players.rows,
      courses: courses.rows,
      rounds: rounds.rows,
      tournaments: tournaments.rows,
      roundDates: range.rows[0],
    });
  }),
);

module.exports = router;
