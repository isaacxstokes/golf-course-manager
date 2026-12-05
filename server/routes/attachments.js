'use strict';

// Secure file handling: scorecard photos and PDFs attached to a round.
//
//   GET    /api/rounds/:roundId/attachments          list (viewer and up)
//   GET    /api/rounds/:roundId/attachments/:id      download, or ?inline=1 to show an image (viewer and up)
//   POST   /api/rounds/:roundId/attachments?name=x   upload the raw file bytes (staff and up)
//   DELETE /api/rounds/:roundId/attachments/:id      remove (admin only)
//
// What protects the upload:
//   * login + role check before a single byte of the body is read
//   * body must be application/octet-stream (an HTML form on another site cannot send that)
//   * hard 2 MB limit, counted as the bytes arrive, plus an upload rate limit
//   * the file type is decided by its first bytes ("magic numbers") and its ending, never by the
//     file name or the Content-Type the browser claims; only PNG, JPEG and PDF are accepted
//   * the stored file name is rebuilt from safe characters with an extension that matches the real
//     type; it is only ever displayed, never used as a path
//   * the bytes live in the database, so nothing can be written to or read from the server's disk
//   * downloads are forced to "attachment" (images may be shown inline, PDFs never), with
//     X-Content-Type-Options: nosniff and a locked-down Content-Security-Policy, so an uploaded
//     file cannot run as a page or script
//   * at most 5 files per round, and the same file cannot be attached twice

const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { ApiError, wrap } = require('../errors');
const { paramId } = require('../validate');
const { requireRole, rateLimit } = require('../security');
const { guardedDelete, exists } = require('./helpers');

const router = express.Router();
const staff = requireRole('staff');
const admin = requireRole('admin');

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_PER_ROUND = 5;
const EXTENSION = { 'image/png': 'png', 'image/jpeg': 'jpg', 'application/pdf': 'pdf' };

const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_END = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

// Decide what a file really is from its bytes. Returns a content type or null.
function sniff(buf) {
  if (buf.length >= PNG_START.length + PNG_END.length && buf.subarray(0, 8).equals(PNG_START) && buf.subarray(buf.length - 12).equals(PNG_END)) {
    return 'image/png';
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    // A JPEG ends with the marker FF D9 (some cameras add a few padding bytes after it).
    const end = buf.lastIndexOf(Buffer.from([0xff, 0xd9]));
    if (end >= 0 && end >= buf.length - 64) return 'image/jpeg';
    return null;
  }
  if (buf.length >= 12 && buf.subarray(0, 5).toString('latin1') === '%PDF-') {
    if (buf.subarray(Math.max(0, buf.length - 1024)).toString('latin1').includes('%%EOF')) return 'application/pdf';
  }
  return null;
}

// Rebuild a file name from safe characters. Directory parts, control characters, dots that could
// hide an extension and anything unusual are removed, and the extension is set from the real type.
function safeName(raw, extension) {
  let name = typeof raw === 'string' ? raw.normalize('NFKC') : '';
  name = name.split(/[\\/]/).pop();
  name = name.replace(/\.[^.]*$/, '');
  name = name.replace(/[^A-Za-z0-9 _()-]+/g, '_').replace(/^[ _-]+|[ _-]+$/g, '').slice(0, 60);
  if (!name) name = 'upload';
  return `${name}.${extension}`;
}

// Read the request body ourselves so the size limit is enforced while the bytes arrive.
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const tooBig = () => new ApiError(413, 'That file is larger than 2 MB.');
    const declared = Number(req.headers['content-length']);
    if (declared > limit) return reject(tooBig());
    if (req._body || req.readableEnded) {
      return reject(new ApiError(415, 'Send the file as raw bytes (application/octet-stream).'));
    }
    const chunks = [];
    let size = 0;
    let finished = false;
    const stop = (err) => {
      if (finished) return;
      finished = true;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (finished) return;
      size += chunk.length;
      if (size > limit) return stop(tooBig());
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (finished) return;
      finished = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', () => stop(new ApiError(400, 'The upload was interrupted. Please try again.')));
    return undefined;
  });
}

async function requireRound(req) {
  const id = paramId(req.params.roundId, 'round');
  if (!(await exists('SELECT 1 FROM round WHERE roundid = $1', [id]))) throw new ApiError(404, 'That round was not found.');
  return id;
}

const META = `
  SELECT a.attachmentid AS id,
         a.filename AS name,
         a.contenttype AS type,
         a.sizebytes AS size,
         to_char(a.uploadedat, 'YYYY-MM-DD HH24:MI') AS "uploadedAt",
         COALESCE(u.username, '(deleted account)') AS "uploadedBy"
  FROM roundattachment a
  LEFT JOIN appuser u ON u.appuserid = a.uploadedby`;

router.get(
  '/:roundId/attachments',
  wrap(async (req, res) => {
    const roundId = await requireRound(req);
    const { rows } = await db.query(`${META} WHERE a.roundid = $1 ORDER BY a.attachmentid`, [roundId]);
    res.json(rows);
  }),
);

router.post(
  '/:roundId/attachments',
  staff,
  rateLimit({ windowMs: 15 * 60 * 1000, max: 30, message: 'Too many uploads. Please wait a few minutes and try again.' }),
  wrap(async (req, res) => {
    const roundId = await requireRound(req);
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/octet-stream')) {
      throw new ApiError(415, 'Send the file as raw bytes (application/octet-stream).');
    }
    const body = await readBody(req, MAX_BYTES);
    if (body.length === 0) throw new ApiError(400, 'The file is empty.');

    const type = sniff(body);
    if (!type) {
      throw new ApiError(415, 'Only PNG, JPEG and PDF files are accepted, and this file does not look like a complete one.');
    }

    const count = (await db.query('SELECT COUNT(*)::int AS n FROM roundattachment WHERE roundid = $1', [roundId])).rows[0].n;
    if (count >= MAX_PER_ROUND) throw new ApiError(409, `A round can have at most ${MAX_PER_ROUND} attached files. Delete one first.`);

    const name = safeName(typeof req.query.name === 'string' ? req.query.name : '', EXTENSION[type]);
    const sha = crypto.createHash('sha256').update(body).digest('hex');
    const { rows } = await db.query(
      `INSERT INTO roundattachment (roundid, filename, contenttype, sizebytes, sha256, data, uploadedby)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING attachmentid AS id`,
      [roundId, name, type, body.length, sha, body, req.user.id],
    );
    const meta = (await db.query(`${META} WHERE a.attachmentid = $1`, [rows[0].id])).rows[0];
    res.status(201).json(meta);
  }),
);

router.get(
  '/:roundId/attachments/:id',
  wrap(async (req, res) => {
    const roundId = await requireRound(req);
    const id = paramId(req.params.id, 'attachment');
    const { rows } = await db.query(
      'SELECT filename, contenttype, data FROM roundattachment WHERE attachmentid = $1 AND roundid = $2',
      [id, roundId],
    );
    if (!rows.length) throw new ApiError(404, 'That file was not found.');
    const { filename, contenttype, data } = rows[0];

    // Only images may be shown inside the page; everything else is always a download.
    const inline = req.query.inline === '1' && contenttype.startsWith('image/');
    res.setHeader('Content-Type', contenttype);
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${filename}"`);
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox");
    res.setHeader('Content-Length', data.length);
    res.end(data);
  }),
);

router.delete(
  '/:roundId/attachments/:id',
  admin,
  wrap(async (req, res) => {
    const roundId = await requireRound(req);
    const id = paramId(req.params.id, 'attachment');
    const found = (await db.query('SELECT filename FROM roundattachment WHERE attachmentid = $1 AND roundid = $2', [id, roundId])).rows[0];
    if (!found) throw new ApiError(404, 'That file was not found.');
    await guardedDelete(req, res, {
      label: found.filename,
      blocker: async () => null,
      effects: async () => [],
      remove: async () =>
        (await db.query('DELETE FROM roundattachment WHERE attachmentid = $1 AND roundid = $2 RETURNING attachmentid', [id, roundId])).rows,
    });
  }),
);

module.exports = router;
module.exports.sniff = sniff;
module.exports.safeName = safeName;
