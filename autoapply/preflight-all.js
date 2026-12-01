/* Batch preflight: run the live safety gate over every queued posting at once.
 *
 * preflight.js checks one URL per browser launch, which is far too slow for a
 * 50-row backlog. This reuses a single browser and prints a verdict table, so
 * the queue can be triaged against LIVE pages (closed reqs, citizenship-only,
 * clearance, wrong term) before any form is touched.
 *
 *   node preflight-all.js [status]      default status: new
 *   node preflight-all.js new --json    machine-readable, for piping
 */

const fs = require('fs');
const path = require('path');
const { assess, INTERNSHIP, CITIZEN_BLOCK, CLEARANCE_BLOCK } = require('./preflight.js');
const { PR_ACCEPTED } = require('./screen.js');
const candidate = require('./candidate.js');

// AUTOAPPLY_STATE lets a test run against a COPY of state.json (2026-11-23).
const STATE = process.env.AUTOAPPLY_STATE || path.join(__dirname, 'state.json');
const wantStatus = process.argv.find(a => !a.startsWith('-') && a !== process.argv[0] && a !== process.argv[1]) || 'new';
const asJson = process.argv.includes('--json');

// 2026-11-23: three preflight.js blockers are too broad for an auto-skip, and
// preflight.js is shared (bigtech.js, applied-copy.js), so they are re-judged here
// and DEMOTED to warnings when false. assess() itself is re-run on cleaned input,
// so its regexes are not copied:
//  - PERMANENT blocks "manager"/"senior" in titles: a "Product Manager Intern" is an
//    intern, and "Rising Senior ... Intern" is a student's class year.
//  - CITIZEN_ONLY has no permanent-resident escape (screen.js CITIZENSHIP does;
//    same PR_ACCEPTED, same BAE "Citizenship Required: Yes" hard case). The escape
//    only applies to a user who IS a permanent resident (profile.json >
//    workAuthorization.isUSPermanentResident); a citizen never gets this blocker.
//  - CLEARANCE matched "does not require an active security clearance".
const TITLE_BLOCK = 'title indicates a senior/permanent role';
const HARD_CITIZEN = /u\.?s\.?\s*citizenship\s*required\s*[:|\n\-]*\s*yes\b/i;
const PR_EXCLUDED = /(permanent residents?|green card holders?)[^.]{0,60}\b(not eligible|ineligible|do(es)? not qualify|excluded)\b/i;
const NEG_CLEARANCE = new RegExp([
  String.raw`\b(?:do(?:es)?\s*n[o']t|will\s*n[o']t|won't|is\s*n[o']t|are\s*n[o']t)\s+(?:require|need)\w*(?:(?!\b(?:but|however|must)\b)[^.;]){0,40}?\b(?:clearances?|ts\/sci|top secret|polygraph)\b`,
  String.raw`\bno\s+(?:active\s+|security\s+|government\s+|prior\s+)*clearances?\b(?:\s+(?:is\s+)?(?:required|needed|necessary))?`,
  String.raw`\b(?:active\s+)?(?:security\s+)?(?:clearances?|ts\/sci|polygraph)\b[^.;]{0,40}?\bnot\s+(?:required|needed|necessary)\b`,
].join('|'), 'gi');
function correct(v, text, title) {
  const t = text || '', keep = [], warnings = [...(v.warnings || [])];
  for (const b of v.blockers || []) {
    let why = null;
    if (b === TITLE_BLOCK) {
      let cleaned = String(title || '').replace(/\brising\s+(senior|junior)s?\b/gi, ' ');
      if (INTERNSHIP.test(cleaned)) cleaned = cleaned.replace(/\bsenior\b/gi, ' ').replace(/\b(product|program|project)\s+manager\b/gi, ' ');
      if (!assess('', cleaned).blockers.includes(TITLE_BLOCK)) why = 'the seniority word is a student year or a PM intern title';
    } else if (b === CITIZEN_BLOCK) {
      if (candidate.workAuth.permanentResident && !HARD_CITIZEN.test(t) && PR_ACCEPTED.test(t) && !PR_EXCLUDED.test(t)) why = 'the posting also names permanent residents / US persons as qualifying';
    } else if (b === CLEARANCE_BLOCK) {
      if (!assess(t.replace(NEG_CLEARANCE, ' '), title).blockers.includes(CLEARANCE_BLOCK)) why = 'every clearance mention is negated';
    }
    if (why) warnings.push(`${b} - demoted: ${why}`); else keep.push(b);
  }
  return { ...v, pass: keep.length === 0, blockers: keep, warnings };
}

if (require.main === module) (async () => {
  // --write only ever moves 'new' rows (2026-11-23): 'opened' rows are
  // half-done applications, and a skip there silently drops one.
  if (process.argv.includes('--write') && wantStatus !== 'new') {
    console.error(`--write only applies to status "new" rows, not "${wantStatus}" - report-only runs are fine`);
    process.exit(2);
  }
  const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));

  // The queue reached 478 rows on 2026-08-02, which is hours of sequential page
  // loads. These flags let a run target the part of the queue that is actually
  // going to be applied to next, in priority order.
  //   --priority N   only queue-rank bucket N (1 = big tech, 2 = scaleup, ...)
  //   --core         only core titles for the user's field (queue-rank roleRank 0)
  //   --limit N      stop after N rows
  //   --write        record the verdict on each row (blocked -> dead/skipped)
  const arg = k => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : null; };
  const wantPriority = arg('--priority') ? Number(arg('--priority')) : null;
  const limit = arg('--limit') ? Number(arg('--limit')) : null;
  const coreOnly = process.argv.includes('--core');
  const persist = process.argv.includes('--write');
  const { bucket, cleanCompany, roleRank } = require('./queue-rank.js');

  let rows = Object.values(s.items).filter(i => i.status === wantStatus);
  if (wantPriority !== null) rows = rows.filter(i => bucket(cleanCompany(i.company)) === wantPriority);
  if (coreOnly) rows = rows.filter(i => roleRank(i.title) === 0);
  rows.sort((a, b) => roleRank(a.title) - roleRank(b.title)
    || cleanCompany(a.company).localeCompare(cleanCompany(b.company)));
  if (limit) rows = rows.slice(0, limit);
  if (!rows.length) { console.error(`no rows with status "${wantStatus}" matching the filters`); process.exit(2); }

  const puppeteer = require('../node_modules/puppeteer');
  const browser = await puppeteer.launch();
  const out = [];

  for (const [n, row] of rows.entries()) {
    const rec = { company: row.company, title: row.title, url: row.url, ats: row.ats };
    let page;
    try {
      page = await browser.newPage();
      await page.setDefaultNavigationTimeout(40000);
      await page.goto(row.url, { waitUntil: 'domcontentloaded' });
      await new Promise(r => setTimeout(r, 3000));
      const { text, title } = await page.evaluate(() => ({
        text: document.body.innerText, title: document.title,
      }));
      Object.assign(rec, correct(assess(text, title), text, title));
    } catch (e) {
      // A fetch failure is NOT a pass. Treat it as blocked so nothing is
      // applied to on the strength of a page we never actually read.
      rec.pass = false;
      rec.blockers = ['could not load page: ' + e.message.split('\n')[0].slice(0, 70)];
      rec.warnings = [];
    } finally {
      if (page) await page.close().catch(() => {});
    }
    out.push(rec);
    if (!asJson) {
      const tag = rec.pass ? 'PASS   ' : 'BLOCKED';
      console.log(`${String(n + 1).padStart(2)}/${rows.length} ${tag} ${rec.company} :: ${rec.title.slice(0, 46)}`);
      (rec.blockers || []).forEach(b => console.log(`         [BLOCK] ${b}`));
      (rec.warnings || []).forEach(w => console.log(`         [warn ] ${w}`));
    }
  }

  await browser.close();

  // Persist verdicts so a blocked row leaves the queue permanently. A posting
  // that is closed or gone is 'dead'; one that loaded fine but fails an
  // eligibility rule is 'skipped'. Passing rows are left untouched at 'new'.
  if (persist) {
    const { norm } = require('./dedupe.js');
    const { localDate } = require('./local-date.js');
    const today = localDate();
    let changed = 0, unknown = 0, vettedKept = 0;
    // Hand-vetted rows (manual source or a follow-up) are never auto-skipped -
    // same guard as screen.js/cs-filter.js/triage.js (2026-11-23).
    const vetted = require('./vetted.js').isVetted; // 2026-11-23: shared; honours mark.js vettedBy
    // Only persist blockers that are DECISIVE. "no US location could be
    // confirmed" fires on any JS-heavy page whose body text had not rendered
    // when we read it - it wrongly skipped live reqs on the first run.
    // Absence of evidence is not a blocker; it is a reason to look again.
    // "could not load page" (a timeout, a DNS blip) is the same: UNKNOWN, not
    // gone. It used to mark the row dead (2026-10-24).
    const SOFT = /no US location could be confirmed|no internship\/co-op signal|could not load page/i;
    for (const rec of out) {
      if (rec.pass) continue;
      const hard = (rec.blockers || []).filter(b => !SOFT.test(b));
      if (!hard.length) { if ((rec.blockers || []).some(b => /could not load page/i.test(b))) unknown++; continue; }
      const gone = hard.some(b => /closed or gone/i.test(b));
      for (const item of Object.values(s.items)) {
        if (item.status !== wantStatus || norm(item.url) !== norm(rec.url)) continue;
        if (vetted(item)) { vettedKept++; continue; }
        item.status = gone ? 'dead' : 'skipped';
        item.statusChanged = today;
        // PREPEND with the real date (2026-10-24): this used to OVERWRITE the
        // note with a hardcoded "Live preflight 2026-08-02".
        item.notes = `Live preflight ${today}: ` + (rec.blockers || []).join('; ') + (item.notes ? ' | previous note: ' + item.notes : '');
        changed++;
      }
    }
    fs.writeFileSync(STATE, JSON.stringify(s, null, 2));
    console.log(`\n${changed} row(s) updated in state.json; ${unknown} page(s) did not load and were left unchanged; ${vettedKept} hand-vetted row(s) not touched`);
  }

  if (asJson) console.log(JSON.stringify(out, null, 2));
  else {
    const pass = out.filter(r => r.pass).length;
    console.log(`\n${pass} pass / ${out.length - pass} blocked, of ${out.length}`);
  }
})();

module.exports = { correct };
