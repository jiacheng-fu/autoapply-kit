/* Keep only roles in the user's field in the queue.
 *
 * User rule: the queue holds only titles in the user's field (profile.json >
 * targetRoles). The field is a preset in role-presets.json - "software" is the
 * original computer-science scope; finance, mechanical, marketing and the rest are
 * the same machinery with different words. Several presets can be combined
 * (targetRoles.alsoPresets): a title is kept if ANY of them keeps it.
 *
 * The community repos are broad on purpose - they carry every intern posting a
 * volunteer could find, so a "2027 Gas Turbine Product Engineering Internship"
 * and an "Equipment Engineering Technician Intern - Wet Process" sit in the
 * same table as backend SWE roles. queue-rank's roleRank() only sorts; it never
 * removes. This removes.
 *
 * Design: KILL is checked BEFORE KEEP, because the disqualifying word is the
 * specific one. "Chip Simulation Software Intern" contains "software" but the
 * job is silicon; "Data Analytics Intern - People Analytics" contains "data"
 * but the job is HR reporting. A keep-first order would rescue both.
 * Exception (2026-10-24): a kill rule marked rescue:'domain' (compliance, content,
 * manufacturing...) yields to the preset's clear field word - see role-presets.json
 * > software.rescue._note. Silicon never does.
 *
 *   node cs-filter.js            report what would go
 *   node cs-filter.js --write    apply it
 *   node cs-filter.js --restore-report   READ-ONLY: rows this filter skipped that today's rules keep
 *   node cs-filter.js --test "Title" ["Title 2" ...]   READ-ONLY: show the decision for titles
 */

const fs = require('fs');
const path = require('path');
// AUTOAPPLY_STATE lets a test run against a COPY of state.json (2026-11-23).
const STATE = process.env.AUTOAPPLY_STATE || path.join(__dirname, 'state.json');
const { localDate } = require('./local-date.js');
const candidate = require('./candidate.js');
const scope = require('./role-scope.js');

// The degree gate killed GM "Autonomous Driving Software Engineer - Bachelor's &
// Master's" and Dimensional "Undergraduate & Master's": a title that ALSO names the
// undergrad path is open to an undergraduate. "New Graduate" is not a graduate
// student either - new-grad reqs are DEFERRED until the user's new-grad cohort opens,
// never skipped (2026-10-24).
const UNDERGRAD = /\b(bachelor'?s?|undergrad(uate)?s?)\b/i;
const BS = /\bB\.?S\.?\b|\bBSc\b/;   // case-sensitive: "BS/MS", "B.S."
const NEW_GRAD = /\b((new|recent|university|college)[- ]grad(uate)?s?|new[- ]?grads?|early[- ]career)\b/i;
const NEW_GRAD_ALL = new RegExp(NEW_GRAD.source, 'gi');   // for .replace only - a /g regex's .test() is stateful
const INTERN = /\b(intern|interns|internship|co-?op)\b/i;

// New-grad hiring for a graduating class opens around August of the academic year in
// which the user graduates (a December or May graduate is recruited the August before).
// The cohort is named for the first full year after graduation.
const g = candidate.grad;
const NEW_GRAD_DEFER = `${g.month >= 8 ? g.year : g.year - 1}-08-01`;
const NEW_GRAD_COHORT = g.month >= 8 ? g.year + 1 : g.year;

// Strip zero-width / soft-hyphen characters first (2026-11-17). Some feeds ship
// titles like "Cybersec<U+200B>urity Intern" and "Infrastruc<U+200B>ture", which
// look normal on screen but defeat every \b(cyber ?security|infrastructure)\b
// test - so Cybersecurity internships were skipped as "no signal". 129 rows in
// one state file carried such characters.
const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g;
const clean = title => String(title || '').replace(ZERO_WIDTH, '');

function gradGateHit(t) {
  if (!scope.GRAD_GATE_RE) return false;
  if (UNDERGRAD.test(t) || BS.test(t)) return false;
  return scope.GRAD_GATE_RE.test(t.replace(NEW_GRAD_ALL, ' '));
}

// What a KEEP match turns into: kept, or - for a full-time new-grad title - deferred
// until that cohort's hiring opens. Once that date has passed the user IS that cohort,
// so the title is simply kept.
function kept(t) {
  if (NEW_GRAD.test(t) && !INTERN.test(t) && NEW_GRAD_DEFER > localDate()) {
    return { keep: false, defer: NEW_GRAD_DEFER, why: `new-grad/early-career role, not an internship - deferred to the ${NEW_GRAD_COHORT} cohort` };
  }
  return { keep: true };
}

function classifyPreset(t, p) {
  for (const k of p.kill) {
    if (k.gate) {
      if (gradGateHit(t)) return { keep: false, why: k.why };
      continue;
    }
    const m = t.match(k.re);
    if (!m) continue;
    // `continue`, not `break` (2026-10-24): a rescued row must still face the
    // later rules - the graduate gate above all.
    const r = p.rescue;
    if (k.rescue === 'strong' && r.strong && r.strong.test(t)) continue;
    if (k.rescue === 'tooling' && r.toolingRole && r.toolingContext && r.toolingRole.test(t) && r.toolingContext.test(t)) continue;
    if (k.rescue === 'domain' && r.clear && r.clear.test(t) && !(r.clearExcept && r.clearExcept.test(t))) continue;
    return { keep: false, why: k.why || `"${m[0]}" is outside ${p.label}` };
  }
  for (const re of p.keep) if (re.test(t)) return kept(t);
  return { keep: false, why: p.noSignal };
}

function classify(title) {
  const t = clean(title);
  for (const re of scope.userKill) if (re.test(t)) return { keep: false, why: `matches your targetRoles.kill /${re.source}/` };
  if (scope.userKeep.some(re => re.test(t))) {
    if (gradGateHit(t)) return { keep: false, why: scope.GRAD_GATE_WHY };
    return kept(t);
  }
  const verdicts = scope.presets.map(p => classifyPreset(t, p));
  // Union of fields: kept by any preset wins; then a deferral; else the main preset's reason.
  return verdicts.find(v => v.keep) || verdicts.find(v => v.defer) || verdicts[0];
}

// 2026-11-23: the 10-24 KEEP-before-KILL fix, the 11-17 zero-width stripping and
// the new KEEP vocabulary were never re-applied to rows skipped BEFORE them. A row
// is a candidate when it is 'skipped' and its NEWEST note is this filter's (a
// later human/vetting note means someone else decided). The repos.js
// "company backfilled" stamp is mechanical, so it is looked through.
const newestNote = n => String(n || '').replace(/^company backfilled [^|]*\| previous note: /, '');
// The KEEP words that rescue a title today, for the report's "kept by" column.
const keptBy = title => {
  const t = clean(title);
  const re = [...scope.userKeep, ...scope.presets.flatMap(p => p.keep)].find(r => r.test(t));
  return re ? t.match(re)[0] : '';
};
function restoreCandidates(s) {
  return Object.values(s.items)
    .filter(i => i.status === 'skipped' && scope.SKIP_NOTE.test(newestNote(i.notes)))
    .map(i => ({ i, v: classify(i.title), was: (newestNote(i.notes).match(/^(?:Not a CS role|Out of scope for [^:]*): ([^|]*?)\.(?: \||$)/) || [])[1] || '?' }))
    .filter(x => x.v.keep || x.v.defer);
}

if (require.main === module && process.argv.includes('--test')) {
  // READ-ONLY: try titles against the current scope without touching state.json.
  const titles = process.argv.slice(2).filter(a => !a.startsWith('--'));
  console.log(`scope: ${scope.label}  (presets: ${scope.names.join(', ')})\n`);
  for (const title of titles) {
    const v = classify(title);
    const tag = v.keep ? 'KEEP ' : v.defer ? 'DEFER' : 'SKIP ';
    console.log(`${tag} ${title}${v.keep ? '' : '  -- ' + (v.defer ? `${v.why} (until ${v.defer})` : `${scope.skipPrefix}: ${v.why}`)}`);
  }
} else if (require.main === module && process.argv.includes('--restore-report')) {
  // READ-ONLY (2026-11-23): lists, never restores. Restoring is a human call via mark.js.
  if (process.argv.includes('--write')) { console.error('--restore-report is read-only; drop --write'); process.exit(2); }
  const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const list = restoreCandidates(s);
  // triage.js runs before this filter in watch.js, and defense contractors are
  // dropped by company when the user opts in - show both so a keep is a real keep.
  const triage = require('./triage.js').classify;
  const defense = require('./defense.js');
  const keep = list.filter(x => x.v.keep), defer = list.filter(x => x.v.defer);
  console.log(`skipped by cs-filter (newest note) but KEPT by the current rules: ${keep.length}; new-grad -> would defer: ${defer.length}\n`);
  console.log(['url', 'company', 'title', 'was', 'kept by', 'triage', 'defense'].join('\t'));
  for (const x of keep) console.log([x.i.url, x.i.company, x.i.title, x.was, keptBy(x.i.title), triage(x.i.title || '', x.i.company || '') || 'ok', defense.excluded(x.i.company) ? 'DEFENSE' : ''].join('\t'));
  console.log('\n(read-only - nothing was changed)');
} else if (require.main === module) {
  const write = process.argv.includes('--write');
  const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  // Hand-vetted rows are never auto-killed: a person already read the live
  // posting. 2026-10-20 this filter re-killed a vetted talent-pool req ("Summer
  // 2027 Internships" - no field keyword in a generic title) and OVERWROTE its
  // verbatim eligibility note in the process.
  const vetted = require('./vetted.js').isVetted; // 2026-11-23: shared; honours mark.js vettedBy
  const rows = Object.values(s.items).filter(i => i.status === 'new' && !vetted(i));
  const dropped = [], keptRows = [], deferred = [];
  for (const r of rows) {
    const v = classify(r.title);
    if (v.defer) {
      // Already parked at least that long: nothing to do (keeps re-runs from
      // stacking the same note).
      if (!(r.deferUntil && r.deferUntil >= v.defer)) deferred.push({ r, why: v.why, until: v.defer });
      continue;
    }
    (v.keep ? keptRows : dropped).push({ r, why: v.why });
  }
  const byReason = {};
  dropped.forEach(d => (byReason[d.why] = byReason[d.why] || []).push(d.r));
  console.log(`scope: ${scope.label}  (presets: ${scope.names.join(', ')}; profile.json > targetRoles)`);
  console.log(`${rows.length} queued -> keep ${keptRows.length}, drop ${dropped.length}, defer ${deferred.length}\n`);
  for (const [why, list] of Object.entries(byReason).sort((a, b) => b[1].length - a[1].length)) {
    console.log(`${why}  (${list.length})`);
    list.slice(0, 4).forEach(r => console.log(`   - ${String(r.company || '').slice(0, 18)} :: ${String(r.title || '').slice(0, 52)}`));
    if (list.length > 4) console.log(`   ... ${list.length - 4} more`);
  }
  if (deferred.length) {
    console.log(`new-grad -> deferUntil ${NEW_GRAD_DEFER}, status stays 'new'  (${deferred.length})`);
    deferred.slice(0, 4).forEach(d => console.log(`   - ${String(d.r.company || '').slice(0, 18)} :: ${String(d.r.title || '').slice(0, 52)}`));
    if (deferred.length > 4) console.log(`   ... ${deferred.length - 4} more`);
  }
  if (write) {
    const today = localDate();
    for (const d of dropped) {
      d.r.status = 'skipped';
      d.r.statusChanged = today;
      // PREPEND, never overwrite: the old note can hold verbatim quotes.
      d.r.notes = `${scope.skipPrefix}: ${d.why}.` + (d.r.notes ? ' | previous note: ' + d.r.notes : '');
    }
    for (const d of deferred) {
      d.r.deferUntil = d.until;
      d.r.notes = `Deferred by cs-filter.js ${today} until ${d.until}: ${d.why}.` + (d.r.notes ? ' | previous note: ' + d.r.notes : '');
    }
    fs.writeFileSync(STATE, JSON.stringify(s, null, 2));
    console.log(`\n${dropped.length} row(s) skipped, ${deferred.length} deferred; state.json written`);
  } else {
    // REPORT ONLY (2026-10-24): rows this filter skipped earlier that the current
    // rules would keep. Listed for a human decision - never restored here.
    // 2026-11-23: same definition as --restore-report (newest note only); counts here.
    const restore = restoreCandidates(s);
    if (restore.length) {
      console.log(`\ncurrently SKIPPED by this filter but would now be kept/deferred (${restore.length}) - NOT changed; full list: --restore-report`);
      const by = {};
      for (const x of restore) (by[x.was] = by[x.was] || []).push(x);
      for (const [was, list] of Object.entries(by).sort((a, b) => b[1].length - a[1].length)) console.log(`  was "${was}" (${list.length})`);
    }
    console.log('\n(report only - pass --write to apply)');
  }
}

module.exports = { classify, restoreCandidates, keptBy, NEW_GRAD_DEFER };
