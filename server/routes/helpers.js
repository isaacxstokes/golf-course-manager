'use strict';

const db = require('../db');
const { ApiError } = require('../errors');

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

async function exists(sql, params) {
  const { rows } = await db.query(sql, params);
  return rows.length > 0;
}

// Deleting a row can affect other rows. This makes that deliberate and human-readable:
//   blocker()  -> a message if the delete must be refused (rows depend on it and must stay), else null
//   effects()  -> a list of things that will also be removed or unlinked; the person must confirm them
//   remove()   -> performs the delete and returns the deleted rows
// The browser first calls without ?confirm=1; if there are effects it gets a 409 listing them,
// shows them, and calls again with ?confirm=1 once the person agrees.
async function guardedDelete(req, res, { label, blocker, effects, remove }) {
  const blocked = await blocker();
  if (blocked) throw new ApiError(409, blocked, null, { blocked: true });

  const list = (await effects()).filter(Boolean);
  if (list.length && req.query.confirm !== '1') {
    throw new ApiError(409, `Deleting ${label} will also: ${list.join('; ')}.`, null, {
      needsConfirm: true,
      effects: list,
    });
  }

  const rows = await remove();
  if (!rows.length) throw new ApiError(404, 'That record was not found. It may have already been deleted.');
  res.json({ deleted: true, effects: list });
}

module.exports = { plural, exists, guardedDelete };
