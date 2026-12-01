/* Is this posting a req the user has ALREADY applied to, re-listed under a new id?
 *
 * User rule (2026-11-20): a scan must never present a req the user already
 * applied to as new.
 *
 * Why URL/key dedupe was not enough: some employers re-list one posting per
 * location under a NEW job id. A re-listing can share nearly every JD sentence with
 * an earlier req that lists the same city among its locations - different id,
 * different title string, same job.
 *
 * Two checks, against rows at the same company whose status records an application
 * (submitted / opened / rejected):
 *   1. JD TEXT (strong): when the portal returns the posting body, >= 80% of its
 *      sentences appear verbatim in a JD saved at apply time (.jd/*<jobid>*.txt).
 *   2. TITLE (weaker): identical once years, the target season word (profile.json
 *      > logistics.targetSeason, e.g. "summer"), "intern(ship)", US place names and
 *      "different/multiple locations" are removed. Other seasons and "co-op" are
 *      KEPT, so a Spring co-op never matches a summer internship.
 *
 * Callers must not silently drop a match: bigtech.js files it as `skipped` with the
 * evidence in the note, so a wrong match is visible and can be restored.
 */
const fs = require('fs');
const path = require('path');
const preflight = require('./preflight.js');
const { norm } = require('./dedupe.js');
const { term } = require('./feeds.js');

// The target season's word(s): every applied row is for that season, so the word
// adds nothing to a title comparison.
const TARGET_SEASON = new RegExp('\\b' + term.SEASON + '\\b', 'g');

const JD_DIR = path.join(__dirname, '.jd');
const APPLIED = ['submitted', 'opened', 'rejected'];

// US_STATES is case-sensitive on purpose: only upper-case codes ("Denver, CO"),
// so the words "in", "or" and "me" in a title survive.
const STATE_CODE = new RegExp(preflight.US_STATES.source, 'g');
const PLACE = new RegExp(preflight.US_WORDS.source, 'gi');

function baseTitle(title) {
  let t = String(title || '');
  t = t.replace(STATE_CODE, ' ');
  t = t.replace(PLACE, ' ');
  t = t.toLowerCase();
  t = t.replace(/\bsw\b/g, 'software');
  t = t.replace(/\b(different|multiple|various) locations\b/g, ' ');
  t = t.replace(/\b(19|20)\d\d\b/g, ' ');
  // Only the target season goes (e.g. "summer"): every applied row is for that
  // season, so it adds nothing. Other seasons and co-op stay - a Spring co-op is a
  // different job from the summer intern with the same name ("Analyst Spring
  // Co-op" vs "Analyst Intern").
  t = t.replace(TARGET_SEASON, ' ');
  t = t.replace(/\bintern(ship)?s?\b/g, ' ');
  t = t.replace(/[^a-z0-9]+/g, ' ');
  t = t.replace(/\s+/g, ' ');
  return t.trim();
}

// The req id inside a URL ("jobId=123456", "/job/1970000000000000", "gh_jid=8000000").
function jobIdOf(url) {
  const n = norm(url || '');
  const q = n.match(/[?&][a-z_]*id=([^&]+)/);
  if (q) return q[1];
  const last = n.split('?')[0].split('/').filter(Boolean).pop();
  return last || '';
}

function sameCompany(a, b) {
  const x = String(a || '').toLowerCase().trim();
  const y = String(b || '').toLowerCase().trim();
  if (!x || !y) return false;
  if (x === y || x.startsWith(y + ' ') || y.startsWith(x + ' ')) return true;
  // Rows keep whatever company string their source used: the ATS slug
  // ("acmecorp", "acme-corp") or the display name ("Acme Corp").
  // Found 2026-11-21: a new req was never compared against an applied req at the
  // same company because the two strings differ only by a space. Compare again with
  // spaces and punctuation removed. Six characters minimum, so short names
  // cannot collide this way.
  const xs = x.replace(/[^a-z0-9]/g, '');
  const ys = y.replace(/[^a-z0-9]/g, '');
  if (xs.length < 6 || ys.length < 6) return false;
  return xs === ys;
}

function sentences(text) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  const parts = flat.split(/(?<=[.!?])\s+|\s*•\s*/);
  const out = [];
  for (const p of parts) {
    const s = p.trim();
    if (s.length > 25) out.push(s);
  }
  return out;
}

let jdFiles = null;
function savedJdFor(jobId) {
  if (!jobId || jobId.length < 5) return null;
  if (jdFiles === null) {
    try { jdFiles = fs.readdirSync(JD_DIR); } catch (e) { jdFiles = []; }
  }
  const hit = jdFiles.find(f => f.includes(jobId));
  if (!hit) return null;
  return { file: hit, text: fs.readFileSync(path.join(JD_DIR, hit), 'utf8').replace(/\s+/g, ' ') };
}

// Build once per run: the applied rows, grouped by lower-cased company.
function appliedIndex(state) {
  const rows = [];
  for (const it of Object.values(state.items || {})) {
    if (!APPLIED.includes(it.status)) continue;
    const url = it.atsUrl || it.url;
    rows.push({ company: it.company, title: it.title, status: it.status, url, id: jobIdOf(url), base: baseTitle(it.title) });
  }
  return rows;
}

/* Returns null, or { by: 'jd-text' | 'title', applied: {title,status,id,url}, why }. */
function findAppliedCopy(index, company, title, body) {
  const mine = index.filter(r => sameCompany(r.company, company));
  if (!mine.length) return null;

  if (body) {
    const sents = sentences(body);
    if (sents.length >= 8) {
      for (const r of mine) {
        const jd = savedJdFor(r.id);
        if (!jd) continue;
        let shared = 0;
        for (const s of sents) if (jd.text.includes(s)) shared++;
        if (shared / sents.length >= 0.8) {
          return { by: 'jd-text', applied: r, why: `${shared} of ${sents.length} JD sentences verbatim in .jd/${jd.file}` };
        }
      }
    }
  }

  const base = baseTitle(title);
  if (base.length >= 6) {
    const r = mine.find(x => x.base === base);
    if (r) return { by: 'title', applied: r, why: `same title once years, "summer", "intern" and US places are removed ("${base}")` };
  }
  return null;
}

module.exports = { baseTitle, jobIdOf, appliedIndex, findAppliedCopy };
