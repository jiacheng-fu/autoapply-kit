/* Backlog triage: keep the queue to roles actually worth applying to.
 *
 * Loosening the filters for a wide sweep pulls in a lot of noise (for a software
 * user: tax, quant research, hardware). Those never get applied to, but they crowd
 * the dashboard and make the queue look wrong.
 *
 * The scope is the user's field from profile.json > targetRoles, compiled from
 * role-presets.json by role-scope.js. Each preset may carry a coarse `triage` block
 * (the software preset does); a preset without one leaves scoping to cs-filter.js,
 * which runs next. With several presets a row is off only if EVERY preset says so.
 *
 *   node triage.js           report only
 *   node triage.js --write   mark OFF rows as skipped
 *   node triage.js --restore-report   READ-ONLY: rows this script skipped that today's rules keep
 */

const fs = require('fs');
const path = require('path');
// AUTOAPPLY_STATE lets a test run against a COPY of state.json (2026-11-23).
const STATE = process.env.AUTOAPPLY_STATE || path.join(__dirname, 'state.json');
const { localDate } = require('./local-date.js');
const candidate = require('./candidate.js');
const scope = require('./role-scope.js');

// Per-preset rules live in role-presets.json > <preset>.triage:
//   off        title-only out-of-scope rules; first match is the reason
//   keep       rescues that win over `off` (unless keepUnless matches - for software,
//              a quant/trading title is not rescued by "software engineer")
//   companyOff company-name rules. A consultancy's plainly titled "Technology Intern"
//              (e-discovery / document review consulting) is consulting work.
//              2026-10-24: OFF used to run over company + title, so the COMPANY NAME
//              alone skipped software rows - RF-SMART "Software Developer Internship"
//              hit \bRF\b, PA Consulting "Software and AI Systems Intern" hit
//              'consulting', Verizon COMMUNICATIONS' AI/ML intern hit 'communications'.
//              OFF is title-only now; companyOff is the one explicit company rule, and
//              it yields to an engineering word in the title (companyOffUnlessTitle).
function triagePreset(title, company, t) {
  for (const re of t.keep) if (re.test(title)) {
    if (!t.keepUnless || !t.keepUnless.test(title)) return null;
  }
  for (const { re, why } of t.off) if (re.test(title)) return why;
  if (!t.companyOffUnlessTitle || !t.companyOffUnlessTitle.test(title)) {
    for (const { re, why } of t.companyOff) if (re.test(company)) return why;
  }
  return null;
}

const classify = (title, company = '') => {
  // 2026-11-23: strip zero-width characters first (cs-filter has done this since 11-17); 'Cybersec\u200burity'
  // otherwise reads as no security word and its '(SOC)' falls to the system-on-chip rule.
  title = String(title || '').replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, '');
  company = String(company || '');
  // Programs restricted to a group the user is not part of (profile.json >
  // hardFilters.ineligibleProgramPatterns). Checked before any keep: applying
  // would be an untrue application whatever the role is.
  for (const { re, why } of scope.ineligiblePrograms) if (re.test(title)) return why;
  if (scope.userKeep.some(re => re.test(title))) return null;
  let first = null;
  for (const p of scope.presets) {
    if (!p.triage) return null;   // this field leaves the call to cs-filter.js
    const why = triagePreset(title, company, p.triage);
    if (!why) return null;        // in scope for at least one field
    first = first || why;
  }
  return first;
};

// Every preset's off rules, for the "skipped on the company name" diagnosis below.
const OFF_ALL = [...scope.ineligiblePrograms, ...scope.presets.flatMap(p => (p.triage ? p.triage.off : []))];

// 2026-11-23: exported for cs-filter.js --restore-report; requiring this file
// used to RUN it (read state, print the report). CommonJS allows a top-level return.
module.exports = { classify };
if (require.main !== module) return;

const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const write = process.argv.includes('--write');
const defense = require('./defense.js');

// --restore-report (2026-11-23, READ-ONLY): every 'skipped' row whose NEWEST note
// is this script's that today's rules no longer skip. The 10-24 title-only fix
// (company names like Verizon "Communications" no longer match) was never
// re-applied to rows skipped before it. The repos.js "company backfilled"
// stamp is mechanical, so it is looked through. Lists only; never restores.
if (process.argv.includes('--restore-report')) {
  if (write) { console.error('--restore-report is read-only; drop --write'); process.exit(2); }
  const newestNote = n => String(n || '').replace(/^company backfilled [^|]*\| previous note: /, '');
  const cs = require('./cs-filter.js').classify;
  const back = Object.values(s.items).filter(i => i.status === 'skipped'
    && /^Auto-triaged out of scope:/.test(newestNote(i.notes)) && !classify(i.title || '', i.company || ''));
  console.log(`skipped by triage (newest note) but KEPT by the current rules: ${back.length}\n`);
  console.log(['url', 'company', 'title', 'was', 'cause', 'cs-filter', 'defense'].join('\t'));
  for (const i of back) {
    const was = (newestNote(i.notes).match(/^Auto-triaged out of scope: ([^.]*)\./) || [])[1] || '?';
    const byName = OFF_ALL.some(({ re }) => re.test(`${i.company || ''} ${i.title || ''}`)) && !OFF_ALL.some(({ re }) => re.test(i.title || ''));
    const v = cs(i.title);
    console.log([i.url, i.company, i.title, was, byName ? 'company name' : 'older rule', v.keep ? 'keep' : (v.defer ? 'defer' : 'SKIP: ' + v.why), defense.excluded(i.company) ? 'DEFENSE' : ''].join('\t'));
  }
  console.log('\n(read-only - nothing was changed)');
  return;
}

const buckets = {};
let marked = 0;
// DEFENSE CONTRACTORS - dropped by COMPANY, whatever the title, and even on hand-vetted /
// parked rows, but ONLY when the user opted in (profile.json > preferences.
// excludeDefenseContractors). List: defense.js. Only 'new' and 'opened' rows are touched -
// submitted/live applications are never changed here.
const DEFENSE_BUCKET = 'defense contractor (preferences.excludeDefenseContractors)';
if (candidate.prefs.excludeDefense) {
  for (const it of Object.values(s.items)) {
    if (!['new', 'opened'].includes(it.status) || !defense.isDefense(it.company)) continue;
    (buckets[DEFENSE_BUCKET] = buckets[DEFENSE_BUCKET] || []).push(it);
    if (write) {
      it.status = 'skipped';
      it.statusChanged = localDate();
      it.notes = 'DROPPED - defense contractor: profile.json > preferences.excludeDefenseContractors is true (list in defense.js).' + (it.notes ? ' | previous note: ' + it.notes : '');
      if (it.followUp) { it.followUpCleared = it.followUp; delete it.followUp; }
      marked++;
    }
  }
}
const vetted = require('./vetted.js').isVetted; // 2026-11-23: shared; honours mark.js vettedBy
for (const k of Object.keys(s.items)) {
  const it = s.items[k];
  if (it.status !== 'new') continue;
  // Hand-vetted rows (manual source or a follow-up) are never auto-skipped -
  // see the matching guard in cs-filter.js (2026-10-20).
  if (vetted(it)) continue;
  const why = classify(it.title || '', it.company || '');
  if (!why) continue;
  (buckets[why] = buckets[why] || []).push(it);
  if (write) {
    it.status = 'skipped';
    it.statusChanged = localDate();
    // PREPEND, never overwrite (2026-10-20): the old note can hold verbatim quotes.
    it.notes = `Auto-triaged out of scope: ${why}. Target scope: ${scope.label} (profile.json > targetRoles).` + (it.notes ? ' | previous note: ' + it.notes : '');
    marked++;
  }
}

console.log(`scope: ${scope.label}  (presets: ${scope.names.join(', ')})`);
for (const [why, rows] of Object.entries(buckets).sort((a, b) => b[1].length - a[1].length)) {
  console.log(`\n${why}  (${rows.length})`);
  rows.slice(0, 6).forEach(r => console.log(`   - ${r.company} :: ${String(r.title || '').slice(0, 58)}`));
  if (rows.length > 6) console.log(`   ... +${rows.length - 6} more`);
}

const counts = {};
for (const it of Object.values(s.items)) counts[it.status] = (counts[it.status] || 0) + 1;
console.log(`\n${Object.values(buckets).reduce((n, r) => n + r.length, 0)} off-scope row(s); ${marked} marked.`);
console.log('pipeline', JSON.stringify(counts));

if (write) {
  fs.writeFileSync(STATE, JSON.stringify(s, null, 2));
  console.log('state.json written');
} else {
  // REPORT ONLY (2026-10-24): rows this script skipped earlier that the current
  // rules would no longer skip. Listed for a human decision - never restored here.
  const back = Object.values(s.items).filter(i => i.status === 'skipped'
    && /Auto-triaged out of scope/.test(i.notes || '') && !classify(i.title || '', i.company || ''));
  // The old company+title haystack still fires = the company name was the cause.
  const byName = back.filter(i => OFF_ALL.some(({ re }) => re.test(`${i.company || ''} ${i.title || ''}`)));
  const older = back.filter(i => !byName.includes(i));
  if (back.length) console.log(`\ncurrently SKIPPED by triage but would no longer be (${back.length}) - NOT changed:`);
  if (byName.length) {
    console.log(`  skipped on the COMPANY NAME alone (${byName.length})`);
    byName.forEach(i => console.log(`   ${i.company} | ${i.title} | ${i.url}`));
  }
  if (older.length) {
    console.log(`  skipped under an older rule set (${older.length})`);
    older.forEach(i => console.log(`   ${i.company} | ${i.title} | ${i.url}`));
  }
  console.log('(report only - pass --write to apply)');
}
