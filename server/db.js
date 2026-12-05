'use strict';

const { Pool, types } = require('pg');
const config = require('./config');

// Make the driver hand back plain JSON-friendly values.
types.setTypeParser(1082, (v) => v); // DATE    -> 'YYYY-MM-DD' (no timezone shifting)
types.setTypeParser(1083, (v) => v); // TIME    -> 'HH:MM:SS'
types.setTypeParser(1700, (v) => parseFloat(v)); // NUMERIC -> number
types.setTypeParser(20, (v) => parseInt(v, 10)); // BIGINT  -> number (COUNT, SUM)

const pool = new Pool(config.db);

// An idle client can fail (database restarted, network drop). Log it instead of crashing.
pool.on('error', (err) => console.error('[db] idle client error:', err.message));

// Every query in the application goes through here, and every value goes in as a
// bound parameter ($1, $2, ...). No SQL is ever built by joining user input into text.
function query(text, params) {
  return pool.query(text, params);
}

module.exports = { query, pool };
