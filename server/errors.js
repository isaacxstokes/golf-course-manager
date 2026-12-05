'use strict';

// An error that is safe to show to the person using the app.
class ApiError extends Error {
  constructor(status, message, fields = null, extra = null) {
    super(message);
    this.status = status;
    this.fields = fields;
    this.extra = extra;
  }
}

// Express 4 does not catch rejected promises in async handlers. Wrap every route in this.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Friendly wording for the database rules in schema.sql (constraint name -> message).
const CONSTRAINT_MESSAGES = {
  course_coursename_key: 'A course with that name already exists.',
  tournamentmatch_roundid_key: 'That round is already linked to another tournament match.',
  scorecard_pkey: 'That player is already on this round.',
  hole_pkey: 'That hole number already exists for this course.',
  holescore_pkey: 'A score for that hole was already entered.',
  appuser_username_key: 'That username is already taken.',
  roundattachment_roundid_sha256_key: 'That exact file is already attached to this round.',
  roundattachment_contenttype_check: 'Only PNG, JPEG and PDF files are accepted.',
  roundattachment_sizebytes_check: 'Files must be between 1 byte and 2 MB.',
  membership_tier_check: 'Membership type must be Individual, Family or Junior.',
  membership_check: 'Dues-paid-through date cannot be before the join date.',
  hole_holenumber_check: 'Hole number must be between 1 and 9.',
  hole_par_check: 'Par must be 3, 4 or 5.',
  hole_yardage_check: 'Yardage must be greater than zero.',
  hole_handicaprating_check: 'Handicap rating must be between 1 and 9.',
  holescore_holenumber_check: 'Hole number must be between 1 and 9.',
  holescore_strokes_check: 'Strokes must be at least 1.',
  holescore_putts_check: 'Putts cannot be negative.',
  holescore_check: 'Putts cannot be more than strokes.',
  scorecard_handicapattime_check: 'Handicap must be between 0 and 54.',
  tournament_entryfee_check: 'Entry fee cannot be negative.',
  tournament_check: 'A tournament cannot end before it starts.',
  tournamentmatch_check: 'A match cannot advance to itself.',
};

// Turn a PostgreSQL error into something a person can read. Anything unexpected becomes a
// generic 500 (details go to the server log only, never to the browser).
function translateDbError(err) {
  const known = CONSTRAINT_MESSAGES[err.constraint];
  switch (err.code) {
    case '23505': // unique_violation
      return new ApiError(409, known || 'That value already exists.');
    case '23503': // foreign_key_violation
      return new ApiError(
        409,
        known || 'That record is still in use by other records, or one of the items you picked no longer exists.',
      );
    case '23514': // check_violation
      return new ApiError(400, known || 'One of the values is outside the allowed range.');
    case '23502': // not_null_violation
      return new ApiError(400, 'A required value is missing.');
    case '22007': // invalid_datetime_format
    case '22008': // datetime_field_overflow
      return new ApiError(400, 'That date or time is not valid.');
    case '22P02': // invalid_text_representation
    case '22003': // numeric_value_out_of_range
      return new ApiError(400, 'One of the numbers is not valid.');
    case 'P0001': // RAISE EXCEPTION from the four-player trigger
      if (/at most 4 players/i.test(err.message)) {
        return new ApiError(409, 'A round can have at most 4 players.');
      }
      return null;
    default:
      return null;
  }
}

// Express error-handling middleware (must have 4 parameters).
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let apiErr = err instanceof ApiError ? err : null;

  if (!apiErr && err && err.code) apiErr = translateDbError(err);

  // Bad JSON, body too large, etc. from the body parser.
  if (!apiErr && err && err.status && err.status >= 400 && err.status < 500 && err.expose) {
    apiErr = new ApiError(err.status === 413 ? 413 : 400, err.status === 413 ? 'That request is too large.' : 'The request could not be read.');
  }

  if (!apiErr) {
    console.error('[error]', req.method, req.path, err && err.stack ? err.stack : err);
    apiErr = new ApiError(500, 'Something went wrong on the server. Please try again.');
  }

  const body = { error: apiErr.message };
  if (apiErr.fields) body.fields = apiErr.fields;
  if (apiErr.extra) Object.assign(body, apiErr.extra);
  res.status(apiErr.status).json(body);
}

module.exports = { ApiError, wrap, errorHandler, translateDbError };
