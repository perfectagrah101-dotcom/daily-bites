'use strict';

class ValidationError extends Error {
  constructor(fields, message = 'Please check the highlighted fields.') {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
    this.code = 'validation_error';
    this.fields = fields || {};
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function cleanText(value, max = 200) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function cleanMultiline(value, max = 500) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, max);
}

function isValidEmail(value) {
  if (typeof value !== 'string') return false;
  const email = value.trim();
  return email.length <= 120 && EMAIL_RE.test(email);
}

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

// Ghana-friendly: accepts +233 20 123 4567, 0201234567, 020 123 4567, etc.
function normalizePhone(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  let digits = String(value).replace(/\D/g, '');
  if (digits.startsWith('233') && digits.length === 12) digits = `0${digits.slice(3)}`;
  if (digits.length === 9) digits = `0${digits}`;
  return digits;
}

function isValidPhone(value) {
  return /^0\d{9}$/.test(normalizePhone(value));
}

function luhnCheck(value) {
  const digits = String(value).replace(/\D/g, '');
  if (digits.length < 12 || digits.length > 19) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

function cardBrand(value) {
  const digits = String(value).replace(/\D/g, '');
  if (/^4/.test(digits)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(digits)) return 'Mastercard';
  if (/^3[47]/.test(digits)) return 'American Express';
  if (/^6(?:011|5)/.test(digits)) return 'Discover';
  return 'Card';
}

// Accepts MM/YY or MM/YYYY. An expiry is valid through the last day of its month.
function parseExpiry(value, now = new Date()) {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/);
  if (!match) return null;
  const month = Number(match[1]);
  let year = Number(match[2]);
  if (match[2].length === 2) year += 2000;
  if (month < 1 || month > 12) return null;
  const endOfMonth = Date.UTC(year, month, 1);
  if (!Number.isFinite(endOfMonth) || endOfMonth <= now.getTime()) return null;
  return { month, year };
}

function isValidIsoDate(value) {
  if (typeof value !== 'string') return false;
  const match = value.match(ISO_DATE_RE);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isoDate(date) {
  return new Date(date).toISOString().slice(0, 10);
}

function addDays(value, days) {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date;
}

function earliestCateringDate(now, leadDays) {
  return isoDate(addDays(now, leadDays));
}

function daysBetweenIso(fromIso, toIso) {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((to - from) / 86400000);
}

module.exports = {
  ValidationError,
  cleanText,
  cleanMultiline,
  isValidEmail,
  normalizeEmail,
  normalizePhone,
  isValidPhone,
  luhnCheck,
  cardBrand,
  parseExpiry,
  isValidIsoDate,
  isoDate,
  addDays,
  earliestCateringDate,
  daysBetweenIso,
};
