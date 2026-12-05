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
  SELECT c.courseid AS id,
         c.coursename AS name,
         (SELECT COUNT(*) FROM hole h WHERE h.courseid = c.courseid)::int AS "holeCount",
         (SELECT COALESCE(SUM(h.par), 0) FROM hole h WHERE h.courseid = c.courseid)::int AS "totalPar",
         (SELECT COALESCE(SUM(h.yardage), 0) FROM hole h WHERE h.courseid = c.courseid)::int AS "totalYardage",
         (SELECT COUNT(*) FROM round r WHERE r.courseid = c.courseid)::int AS "roundCount"
  FROM course c`;

async function getOne(id) {
  const { rows } = await db.query(`${BASE} WHERE c.courseid = $1`, [id]);
  return rows[0] || null;
}

const readCourse = (body) => check(body).text('name', 'Course name', { max: 30 }).done();

router.get(
  '/',
  wrap(async (req, res) => {
    const { rows } = await db.query(`${BASE} ORDER BY c.coursename`);
    res.json(rows);
  }),
);

router.post(
  '/',
  staff,
  wrap(async (req, res) => {
    const d = readCourse(req.body);
    const { rows } = await db.query('INSERT INTO course (coursename) VALUES ($1) RETURNING courseid AS id', [d.name]);
    res.status(201).json(await getOne(rows[0].id));
  }),
);

router.put(
  '/:id',
  staff,
  wrap(async (req, res) => {
    const id = paramId(req.params.id, 'course');
    const d = readCourse(req.body);
    const { rows } = await db.query('UPDATE course SET coursename = $2 WHERE courseid = $1 RETURNING courseid AS id', [id, d.name]);
    if (!rows.length) throw new ApiError(404, 'That course was not found.');
    res.json(await getOne(id));
  }),
);

router.delete(
  '/:id',
  admin,
  wrap(async (req, res) => {
    const id = paramId(req.params.id, 'course');
    const c = await getOne(id);
    if (!c) throw new ApiError(404, 'That course was not found.');
    await guardedDelete(req, res, {
      label: `the ${c.name} course`,
      blocker: async () =>
        c.roundCount
          ? `Can't delete the ${c.name} course; it has ${plural(c.roundCount, 'round', 'rounds')} on record.`
          : null,
      effects: async () => [c.holeCount ? `its ${plural(c.holeCount, 'hole', 'holes')} will be deleted` : null],
      remove: async () => (await db.query('DELETE FROM course WHERE courseid = $1 RETURNING courseid', [id])).rows,
    });
  }),
);

// ---------------------------------------------------------------------------
// Holes (each hole belongs to one course and is identified by its number, 1-9)
// ---------------------------------------------------------------------------
const HOLE_COLS = `holenumber AS "holeNumber", par, yardage, handicaprating AS "handicapRating"`;

function readHole(body, { withNumber }) {
  const c = check(body);
  if (withNumber) c.int('holeNumber', 'Hole number', { min: 1, max: 9 });
  c.int('par', 'Par', { min: 3, max: 5 })
    .int('yardage', 'Yardage', { min: 1, max: 800 })
    .int('handicapRating', 'Handicap rating', { min: 1, max: 9 });
  return c.done();
}

async function requireCourse(req) {
  const id = paramId(req.params.courseId, 'course');
  const c = await getOne(id);
  if (!c) throw new ApiError(404, 'That course was not found.');
  return c;
}

function paramHole(value) {
  if (!/^[1-9]$/.test(String(value))) throw new ApiError(404, 'That hole was not found.');
  return Number(value);
}

router.get(
  '/:courseId/holes',
  wrap(async (req, res) => {
    const c = await requireCourse(req);
    const { rows } = await db.query(`SELECT ${HOLE_COLS} FROM hole WHERE courseid = $1 ORDER BY holenumber`, [c.id]);
    res.json(rows);
  }),
);

router.post(
  '/:courseId/holes',
  staff,
  wrap(async (req, res) => {
    const c = await requireCourse(req);
    const d = readHole(req.body, { withNumber: true });
    const { rows } = await db.query(
      `INSERT INTO hole (courseid, holenumber, par, yardage, handicaprating)
       VALUES ($1, $2, $3, $4, $5) RETURNING ${HOLE_COLS}`,
      [c.id, d.holeNumber, d.par, d.yardage, d.handicapRating],
    );
    res.status(201).json(rows[0]);
  }),
);

router.put(
  '/:courseId/holes/:holeNumber',
  staff,
  wrap(async (req, res) => {
    const c = await requireCourse(req);
    const n = paramHole(req.params.holeNumber);
    const d = readHole(req.body, { withNumber: false });
    const { rows } = await db.query(
      `UPDATE hole SET par = $3, yardage = $4, handicaprating = $5
       WHERE courseid = $1 AND holenumber = $2 RETURNING ${HOLE_COLS}`,
      [c.id, n, d.par, d.yardage, d.handicapRating],
    );
    if (!rows.length) throw new ApiError(404, 'That hole was not found.');
    res.json(rows[0]);
  }),
);

router.delete(
  '/:courseId/holes/:holeNumber',
  admin,
  wrap(async (req, res) => {
    const c = await requireCourse(req);
    const n = paramHole(req.params.holeNumber);
    await guardedDelete(req, res, {
      label: `hole ${n} of the ${c.name} course`,
      // Scores are matched to holes by (course, hole number) rather than by a foreign key, so the
      // application guards this relationship: a hole that has scores recorded must stay.
      blocker: async () => {
        const { rows } = await db.query(
          `SELECT COUNT(*)::int AS n FROM holescore hs JOIN round r ON r.roundid = hs.roundid
           WHERE r.courseid = $1 AND hs.holenumber = $2`,
          [c.id, n],
        );
        return rows[0].n
          ? `Can't delete hole ${n} of the ${c.name} course; ${plural(rows[0].n, 'recorded score uses', 'recorded scores use')} it.`
          : null;
      },
      effects: async () => [],
      remove: async () =>
        (await db.query('DELETE FROM hole WHERE courseid = $1 AND holenumber = $2 RETURNING holenumber', [c.id, n])).rows,
    });
  }),
);

module.exports = router;
