'use strict';

const express = require('express');
const db = require('../db');
const { ApiError, wrap } = require('../errors');
const { check, paramId } = require('../validate');
const { requireRole } = require('../security');
const { guardedDelete, plural } = require('./helpers');

const router = express.Router();
const staff = requireRole('staff');
const admin = requireRole('admin');

const BASE = `
  SELECT m.membershipid AS id,
         m.tier,
         to_char(m.joindate, 'YYYY-MM-DD') AS "joinDate",
         to_char(m.duespaidthrough, 'YYYY-MM-DD') AS "duesPaidThrough",
         COUNT(p.playerid)::int AS "memberCount",
         COALESCE(string_agg(p.firstname || ' ' || p.lastname, ', ' ORDER BY p.lastname, p.firstname), '') AS members
  FROM membership m
  LEFT JOIN player p ON p.membershipid = m.membershipid`;

async function getOne(id) {
  const { rows } = await db.query(`${BASE} WHERE m.membershipid = $1 GROUP BY m.membershipid`, [id]);
  return rows[0] || null;
}

function readBody(body) {
  const c = check(body)
    .oneOf('tier', 'Membership type', ['Individual', 'Family', 'Junior'])
    .date('joinDate', 'Join date')
    .date('duesPaidThrough', 'Dues paid through', { required: false });
  const { joinDate, duesPaidThrough } = c.out;
  if (joinDate && duesPaidThrough && duesPaidThrough < joinDate) {
    c.fail('duesPaidThrough', 'Dues-paid-through date cannot be before the join date.');
  }
  return c.done();
}

router.get(
  '/',
  wrap(async (req, res) => {
    const { rows } = await db.query(`${BASE} GROUP BY m.membershipid ORDER BY m.joindate, m.membershipid`);
    res.json(rows);
  }),
);

router.post(
  '/',
  staff,
  wrap(async (req, res) => {
    const d = readBody(req.body);
    const { rows } = await db.query(
      'INSERT INTO membership (tier, joindate, duespaidthrough) VALUES ($1, $2, $3) RETURNING membershipid AS id',
      [d.tier, d.joinDate, d.duesPaidThrough],
    );
    res.status(201).json(await getOne(rows[0].id));
  }),
);

router.put(
  '/:id',
  staff,
  wrap(async (req, res) => {
    const id = paramId(req.params.id, 'membership');
    const d = readBody(req.body);
    const { rows } = await db.query(
      `UPDATE membership SET tier = $2, joindate = $3, duespaidthrough = $4
       WHERE membershipid = $1 RETURNING membershipid AS id`,
      [id, d.tier, d.joinDate, d.duesPaidThrough],
    );
    if (!rows.length) throw new ApiError(404, 'That membership was not found.');
    res.json(await getOne(id));
  }),
);

router.delete(
  '/:id',
  admin,
  wrap(async (req, res) => {
    const id = paramId(req.params.id, 'membership');
    const m = await getOne(id);
    if (!m) throw new ApiError(404, 'That membership was not found.');
    await guardedDelete(req, res, {
      label: `the ${m.tier} membership that started ${m.joinDate}`,
      blocker: async () => null,
      effects: async () => [
        m.memberCount
          ? `${plural(m.memberCount, 'player', 'players')} (${m.members}) will become guests with no membership`
          : null,
      ],
      remove: async () => (await db.query('DELETE FROM membership WHERE membershipid = $1 RETURNING membershipid', [id])).rows,
    });
  }),
);

module.exports = router;
