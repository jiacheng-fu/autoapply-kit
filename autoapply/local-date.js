/* Local dates, in the user's own timezone (profile.json > logistics.timezone,
 * read through candidate.js; default America/New_York).
 *
 * `new Date().toISOString().slice(0, 10)` is the UTC date. In US timezones it
 * rolls over to TOMORROW in the evening (e.g. from 19:00 local in US Central time),
 * so rows got statusChanged dates a day ahead, NEXT.md listed a deadline due
 * tonight at 23:59 as "MISSED", and day-gap checks inspected an unfinished day.
 * Found 2026-10-24: 37 call sites in 23 files. Use these instead. Intl handles
 * DST, so nothing hardcodes a UTC offset.
 *
 * candidate.js must never require this file (it would be circular).
 */
let TZ = 'America/New_York';
try {
  const tz = require('./candidate').tz;
  if (tz) TZ = tz;
} catch { /* no profile at all yet - keep the default */ }

let fmt;
try {
  fmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
} catch {
  // An invalid IANA name in profile.json would otherwise crash every script.
  console.error(`local-date.js: unknown timezone "${TZ}" in profile.json > logistics.timezone - using America/New_York.`);
  TZ = 'America/New_York';
  fmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
}

/** 'YYYY-MM-DD' for the given instant (default: now) in the user's timezone. */
function localDate(d = new Date()) { return fmt.format(d); }

/** 'YYYY-MM-DD' n days from `from` (a 'YYYY-MM-DD' string or Date), calendar-wise. */
function addDays(from, n) {
  const base = typeof from === 'string' ? from : localDate(from);
  const [y, m, day] = base.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, day + n, 12));
  return t.toISOString().slice(0, 10);
}

/** Whole calendar days from local today to 'YYYY-MM-DD' (negative = past). */
function daysUntil(ymd, now = new Date()) {
  const [a, b] = [localDate(now), ymd].map(s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); });
  return Math.round((b - a) / 86400000);
}

module.exports = { TZ, localDate, addDays, daysUntil };
