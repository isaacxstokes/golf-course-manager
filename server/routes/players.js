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

const BASE = `
  SELECT p.playerid AS id,
         p.firstname AS "firstName",
         p.lastname AS "lastName",
         p.phone,
         p.email,
         p.membershipid AS "membershipId",
         CASE WHEN m.membershipid IS NULL THEN 'Guest' ELSE m.tier || ' member' END AS status,
         to_char(m.duespaidthrough, 'YYYY-MM-DD') AS "duesPaidThrough"
  FROM player p
  LEFT JOIN membership m ON m.membershipid = p.membershipid`;

async function getOne(id) {
  const { rows } = await db.query(`${BASE} WHERE p.playerid = $1`, [id]);
  return rows[0] || null;
}

async function readBody(body) {
  const c = check(body)
    .text('firstName', 'First name', { max: 50 })
    .text('lastName', 'Last name', { max: 50 })
    .phone('phone', 'Phone')
    .email('email', 'Email')
    .pick('membershipId', 'membership', { required: false });
  if (c.out.membershipId && !(await exists('SELECT 1 FROM membership WHERE membershipid = $1', [c.out.membershipId]))) {
    c.fail('membershipId', 'Please choose a valid membership.');
  }
  return c.done();
}

router.get(
  '/',
  wrap(async (req, res) => {
    const { rows } = await db.query(`${BASE} ORDER BY p.lastname, p.firstname, p.playerid`);
    res.json(rows);
  }),
);

router.post(
  '/',
  staff,
  wrap(async (req, res) => {
    const d = await readBody(req.body);
    const { rows } = await db.query(
      `INSERT INTO player (firstname, lastname, phone, email, membershipid)
       VALUES ($1, $2, $3, $4, $5) RETURNING playerid AS id`,
      [d.firstName, d.lastName, d.phone, d.email, d.membershipId],
    );
    res.status(201).json(await getOne(rows[0].id));
  }),
);

router.put(
  '/:id',
  staff,
  wrap(async (req, res) => {
    const id = paramId(req.params.id, 'player');
    const d = await readBody(req.body);
    const { rows } = await db.query(
      `UPDATE player SET firstname = $2, lastname = $3, phone = $4, email = $5, membershipid = $6
       WHERE playerid = $1 RETURNING playerid AS id`,
      [id, d.firstName, d.lastName, d.phone, d.email, d.membershipId],
    );
    if (!rows.length) throw new ApiError(404, 'That player was not found.');
    res.json(await getOne(id));
  }),
);

router.delete(
  '/:id',
  admin,
  wrap(async (req, res) => {
    const id = paramId(req.params.id, 'player');
    const p = await getOne(id);
    if (!p) throw new ApiError(404, 'That player was not found.');
    const name = `${p.firstName} ${p.lastName}`;
    await guardedDelete(req, res, {
      label: name,
      blocker: async () => {
        const { rows } = await db.query('SELECT COUNT(*)::int AS n FROM scorecard WHERE playerid = $1', [id]);
        const n = rows[0].n;
        return n
          ? `Can't delete ${name}; they have ${plural(n, 'scorecard', 'scorecards')} on record. Remove them from those rounds first.`
          : null;
      },
      effects: async () => {
        const { rows } = await db.query('SELECT COUNT(*)::int AS n FROM tournamentmatch WHERE winnerplayerid = $1', [id]);
        const n = rows[0].n;
        return [n ? `${name} will be cleared as the winner of ${plural(n, 'tournament match', 'tournament matches')}` : null];
      },
      remove: async () => (await db.query('DELETE FROM player WHERE playerid = $1 RETURNING playerid', [id])).rows,
    });
  }),
);

module.exports = router;
