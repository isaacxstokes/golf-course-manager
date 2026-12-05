'use strict';

const express = require('express');
const db = require('../db');
const { ApiError, wrap } = require('../errors');
const { check } = require('../validate');
const { verifyPassword, dummyVerify, setSession, clearSession, requireAuth, rateLimit } = require('../security');

const router = express.Router();

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

// Same message for every kind of login failure, so an attacker cannot tell which usernames exist.
const BAD_LOGIN = 'That username or password is not right.';

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many login attempts. Please wait a few minutes and try again.',
});

router.post(
  '/login',
  loginLimiter,
  wrap(async (req, res) => {
    const raw = req.body && typeof req.body === 'object' ? req.body : {};
    const username = typeof raw.username === 'string' ? raw.username.trim().toLowerCase() : '';
    const password = typeof raw.password === 'string' ? raw.password : '';
    if (!username || !password || username.length > 50 || password.length > 200) throw new ApiError(401, BAD_LOGIN);

    const { rows } = await db.query(
      `SELECT appuserid AS id, username, role, passwordhash AS "passwordHash",
              (lockeduntil IS NOT NULL AND lockeduntil > now()) AS locked,
              CEIL(GREATEST(EXTRACT(EPOCH FROM (lockeduntil - now())), 0) / 60)::int AS "lockMinutes"
         FROM appuser WHERE username = $1`,
      [username],
    );
    const user = rows[0];

    if (!user) {
      await dummyVerify(password); // spend the same time as a real check
      throw new ApiError(401, BAD_LOGIN);
    }

    if (user.locked) {
      throw new ApiError(
        429,
        `This account is temporarily locked after too many wrong passwords. Try again in ${user.lockMinutes} minute${user.lockMinutes === 1 ? '' : 's'}.`,
      );
    }

    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok) {
      await db.query(
        `UPDATE appuser
            SET failedlogins = CASE WHEN failedlogins + 1 >= $2 THEN 0 ELSE failedlogins + 1 END,
                lockeduntil = CASE WHEN failedlogins + 1 >= $2 THEN now() + ($3 || ' minutes')::interval ELSE lockeduntil END
          WHERE appuserid = $1 RETURNING appuserid`,
        [user.id, MAX_FAILURES, String(LOCK_MINUTES)],
      );
      throw new ApiError(401, BAD_LOGIN);
    }

    await db.query('UPDATE appuser SET failedlogins = 0, lockeduntil = NULL WHERE appuserid = $1 RETURNING appuserid', [user.id]);
    setSession(res, user);
    res.json({ username: user.username, role: user.role });
  }),
);

router.post('/logout', (req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

router.get(
  '/me',
  requireAuth,
  (req, res) => {
    res.json({ username: req.user.username, role: req.user.role });
  },
);

module.exports = router;
