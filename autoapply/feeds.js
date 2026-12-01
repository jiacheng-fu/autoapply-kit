/* feeds.js - which discovery feeds run, and the target-term patterns they share.
 *
 * sources.json lists every feed (community listing repos, ATS boards, big-tech
 * APIs) with `enabled` and a `fields` hint; companies.json lists the ATS boards
 * discover.js sweeps. Scanners ask this module what to run instead of carrying
 * hard-coded lists, so a user outside software can switch off the tech-only
 * feeds and add their own employers without editing code.
 *
 * It also builds the term regexes from profile.json's target term
 * (logistics.targetSeason / targetYear, read through candidate.js), so no
 * scanner hard-codes a season or a year.
 *
 * Named feeds.js, not sources.js: require('./sources') would load this file
 * instead of sources.json.
 */
const fs = require('fs');
const path = require('path');
const candidate = require('./candidate');

const SOURCES_FILE = path.join(__dirname, 'sources.json');
const COMPANIES_FILE = path.join(__dirname, 'companies.json');
const ALL_FEEDS = process.argv.includes('--all-feeds') || process.env.AUTOAPPLY_ALL_FEEDS === '1';

function readJson(file, what) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (e) { throw new Error(`autoapply/${path.basename(file)} is missing - restore it from git (it lists the ${what}).`); }
  try { return JSON.parse(raw); }
  catch (e) { throw new Error(`autoapply/${path.basename(file)} is not valid JSON: ${e.message}`); }
}

let cfg = null;
function config() {
  if (!cfg) {
    const j = readJson(SOURCES_FILE, 'discovery feeds');
    cfg = { matchFieldsToProfile: j.matchFieldsToProfile !== false, sources: Array.isArray(j.sources) ? j.sources.filter(Boolean) : [] };
  }
  return cfg;
}

/** The role presets this profile targets, lower-cased. */
function userFields() {
  return [candidate.roles.preset, ...(candidate.roles.alsoPresets || [])]
    .filter(Boolean).map(s => String(s).toLowerCase());
}

// The scanners' own title gates (repos.js NON_SWE, monitor.js NON_TECHNICAL,
// bigtech.js OFF_SCOPE, adjacent.js OFF, watch.js SOFTWARE) were written for a
// software search. They only apply when every targeted preset is software or
// data; for any other field they are skipped and cs-filter.js / triage.js
// (driven by role-presets.json) make the call downstream.
const SOFTWARE_PRESETS = ['software', 'data'];
const softwareOnly = (() => {
  const f = userFields();
  return f.length > 0 && f.every(p => SOFTWARE_PRESETS.includes(p));
})();

/** null when `fields` fits the user's presets, else a one-line reason it does not. */
function fieldMismatch(fields) {
  if (ALL_FEEDS || !config().matchFieldsToProfile) return null;
  const mine = userFields();
  if (!mine.length || mine.includes('custom')) return null;
  if (!Array.isArray(fields) || !fields.length) return null;
  const f = fields.map(x => String(x).toLowerCase());
  if (f.includes('any') || f.some(x => mine.includes(x))) return null;
  return `fields [${f.join(', ')}] do not match your preset(s) [${mine.join(', ')}] (--all-feeds to run it anyway)`;
}

/** Why a sources.json entry must not run, or null. An id not listed at all runs. */
function skipReason(entry) {
  if (!entry) return null;
  if (entry.enabled === false) return 'disabled in sources.json';
  return fieldMismatch(entry.fields);
}

function notice(id, why, log) { (log || console.error)(`  [skip] ${id}: ${why}`); }

/** Every runnable entry whose id starts with `<prefix>:`; prints a notice for each skipped one. */
function sourcesFor(prefix, log) {
  const out = [];
  for (const s of config().sources) {
    if (!String(s.id || '').startsWith(prefix + ':')) continue;
    const why = skipReason(s);
    if (why) { notice(s.id, why, log); continue; }
    out.push(s);
  }
  return out;
}

/** For feeds defined in code (bigtech portals, ATS types): may `id` run? Prints the notice if not. */
function feedEnabled(id, log) {
  const why = skipReason(config().sources.find(x => x.id === id));
  if (why) { notice(id, why, log); return false; }
  return true;
}

/** The sources.json entry for `id` ({} when absent), for optional overrides. */
function feedOptions(id) {
  return config().sources.find(x => x.id === id) || {};
}

/** Whole-scanner check for scan.js / watch.js: null if it should run, else why not.
 *  A scanner with no entries in sources.json runs (it decides for itself). */
function scannerSkipReason(prefix) {
  const mine = config().sources.filter(s => String(s.id || '').startsWith(prefix + ':'));
  if (!mine.length) return null;
  if (mine.some(s => !skipReason(s))) return null;
  return `all ${mine.length} of its feed(s) are disabled or do not match your fields in sources.json`;
}

/** Substitute {YEAR}, {PREV_YEAR}, {YY} from the target term. */
function fillUrl(u) {
  const y = candidate.target.year;
  return String(u || '')
    .replace(/\{YEAR\}/g, String(y))
    .replace(/\{PREV_YEAR\}/g, String(y - 1))
    .replace(/\{YY\}/g, candidate.target.yy);
}

/** companies.json, split into what runs and what was skipped (counted, not listed). */
function companies(log) {
  const list = readJson(COMPANIES_FILE, 'ATS company boards');
  if (!Array.isArray(list)) throw new Error('autoapply/companies.json must be a JSON array of { name, ats, slug, ... }.');
  const run = [];
  const skipped = { disabled: 0, fields: 0, malformed: 0 };
  list.forEach((c, i) => {
    if (!c || !c.ats || !c.slug || (c.ats === 'workday' && (!c.host || !c.site))) {
      skipped.malformed++;
      (log || console.error)(`  !! companies.json entry #${i + 1} (${c && (c.name || c.slug)}) needs ats + slug (+ host + site for workday) - ignored`);
      return;
    }
    if (c.enabled === false) { skipped.disabled++; return; }
    if (fieldMismatch(c.fields)) { skipped.fields++; return; }
    run.push(c);
  });
  return { run, skipped, total: list.length };
}

// ---------------------------------------------------------------------------
// Target-term patterns. For the default profile (Summer 2027) every regex the
// scanners build from these is identical to the literal it replaced.
// ---------------------------------------------------------------------------
const SEASON_WORDS = { summer: ['summer'], fall: ['fall', 'autumn'], spring: ['spring'], winter: ['winter'] };
const seasonKey = (() => {
  const s = String(candidate.target.season || 'Summer').toLowerCase().trim();
  return s === 'autumn' ? 'fall' : s;
})();
const targetWords = SEASON_WORDS[seasonKey] || [seasonKey.replace(/[^a-z0-9 -]/g, '')];
const otherWords = Object.keys(SEASON_WORDS).filter(k => k !== seasonKey).flatMap(k => SEASON_WORDS[k]);

/** '(?:2020|2021|...)' for from..to inclusive; a never-matching group when empty. */
function yearsAlt(from, to) {
  const ys = [];
  for (let y = from; y <= to; y++) ys.push(y);
  return ys.length ? '(?:' + ys.join('|') + ')' : '(?!)';
}

const term = {
  label: candidate.target.label,                 // "Summer 2027"
  season: candidate.target.season,               // "Summer"
  year: candidate.target.year,                   // 2027
  prevYear: candidate.target.year - 1,           // 2026
  yy: candidate.target.yy,                       // "27"
  century: String(candidate.target.year).slice(0, 2),
  SEASON: '(?:' + targetWords.join('|') + ')',   // regex source: the target season word(s)
  OTHER: otherWords.join('|'),                   // regex source: every other season word
  seasonWords: targetWords,
  /** regex source matching any year from `from` to the year before the target */
  yearsBefore: from => yearsAlt(from, candidate.target.year - 1),
  YEAR_RE: new RegExp(String(candidate.target.year)),
  PREV_YEAR_RE: new RegExp(String(candidate.target.year - 1)),
};

module.exports = {
  config, sourcesFor, feedEnabled, feedOptions, scannerSkipReason, fillUrl, companies,
  fieldMismatch, userFields, softwareOnly, term, yearsAlt, ALL_FEEDS,
};
