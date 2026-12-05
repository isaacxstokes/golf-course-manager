'use strict';

const { ApiError } = require('./errors');

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function isRealDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// Collects every problem with a request body so the form can show them all at once.
// Usage: const v = check(req.body).text('name', 'Name', { max: 30 }).date(...); const data = v.done();
class Checker {
  constructor(body) {
    this.body = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    this.errors = {};
    this.out = {};
  }

  fail(field, message) {
    if (!this.errors[field]) this.errors[field] = message;
    return this;
  }

  raw(field) {
    const v = this.body[field];
    return v === undefined || v === null ? '' : v;
  }

  text(field, label, { max = 100, required = true } = {}) {
    let v = this.raw(field);
    if (typeof v === 'number') v = String(v);
    if (typeof v !== 'string') return this.fail(field, `${label} must be text.`);
    v = v.trim();
    if (!v) {
      if (required) this.fail(field, `${label} is required.`);
      this.out[field] = null;
      return this;
    }
    if (CONTROL_CHARS.test(v)) return this.fail(field, `${label} contains characters that are not allowed.`);
    if (v.length > max) return this.fail(field, `${label} can be at most ${max} characters.`);
    this.out[field] = v;
    return this;
  }

  email(field, label, { required = false } = {}) {
    this.text(field, label, { max: 100, required });
    const v = this.out[field];
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) this.fail(field, `${label} does not look like an email address.`);
    return this;
  }

  phone(field, label, { required = false } = {}) {
    this.text(field, label, { max: 20, required });
    const v = this.out[field];
    if (v && !/^[0-9+().\-x\s]{7,20}$/i.test(v)) this.fail(field, `${label} may only contain digits, spaces and + ( ) - . x`);
    return this;
  }

  int(field, label, { min = -2147483648, max = 2147483647, required = true } = {}) {
    const v = this.raw(field);
    if (v === '') {
      if (required) this.fail(field, `${label} is required.`);
      this.out[field] = null;
      return this;
    }
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? Number(v.trim()) : NaN;
    if (!Number.isInteger(n)) return this.fail(field, `${label} must be a whole number.`);
    if (n < min || n > max) return this.fail(field, `${label} must be between ${min} and ${max}.`);
    this.out[field] = n;
    return this;
  }

  num(field, label, { min = 0, max = 99999, decimals = 2, required = true } = {}) {
    const v = this.raw(field);
    if (v === '') {
      if (required) this.fail(field, `${label} is required.`);
      this.out[field] = null;
      return this;
    }
    const s = String(v).trim();
    if (!/^-?\d+(\.\d+)?$/.test(s)) return this.fail(field, `${label} must be a number.`);
    const n = Number(s);
    const places = (s.split('.')[1] || '').length;
    if (places > decimals) return this.fail(field, `${label} can have at most ${decimals} decimal place${decimals === 1 ? '' : 's'}.`);
    if (n < min || n > max) return this.fail(field, `${label} must be between ${min} and ${max}.`);
    this.out[field] = n;
    return this;
  }

  date(field, label, { required = true } = {}) {
    const v = this.raw(field);
    if (v === '') {
      if (required) this.fail(field, `${label} is required.`);
      this.out[field] = null;
      return this;
    }
    if (!isRealDate(v)) return this.fail(field, `${label} must be a real date (YYYY-MM-DD).`);
    this.out[field] = v;
    return this;
  }

  time(field, label, { required = false } = {}) {
    const v = this.raw(field);
    if (v === '') {
      if (required) this.fail(field, `${label} is required.`);
      this.out[field] = null;
      return this;
    }
    if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return this.fail(field, `${label} must be a time like 08:30.`);
    this.out[field] = v;
    return this;
  }

  oneOf(field, label, list, { required = true } = {}) {
    const v = this.raw(field);
    if (v === '') {
      if (required) this.fail(field, `Please choose a ${label.toLowerCase()}.`);
      this.out[field] = null;
      return this;
    }
    if (!list.includes(v)) return this.fail(field, `${label} must be one of: ${list.join(', ')}.`);
    this.out[field] = v;
    return this;
  }

  // A choice from a drop-down. The browser sends an internal key; the person never types one.
  pick(field, label, { required = true } = {}) {
    const v = this.raw(field);
    if (v === '') {
      if (required) this.fail(field, `Please choose a ${label.toLowerCase()}.`);
      this.out[field] = null;
      return this;
    }
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > 2147483647) return this.fail(field, `Please choose a valid ${label.toLowerCase()}.`);
    this.out[field] = n;
    return this;
  }

  done() {
    if (Object.keys(this.errors).length) {
      throw new ApiError(400, 'Please fix the highlighted fields.', this.errors);
    }
    return this.out;
  }
}

const check = (body) => new Checker(body);

// Path/query ids: positive integers only.
function paramId(value, what = 'item') {
  if (typeof value !== 'string' || !/^\d{1,10}$/.test(value) || Number(value) < 1 || Number(value) > 2147483647) {
    throw new ApiError(404, `That ${what} was not found.`);
  }
  return Number(value);
}

module.exports = { check, paramId, isRealDate };
