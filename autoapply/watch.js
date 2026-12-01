/* One command that runs the whole discovery cycle and shouts about anything urgent.
 *
 * Built because the big-tech window for a summer internship (roughly Aug-Oct of
 * the year before) is the thing that actually matters, and Google/Meta reqs can
 * close within days of opening. Missing one by a week is worse than every other
 * failure mode in this system.
 *
 * Order matters:
 *   1. monitor.js   community repos          (always --json: READ-ONLY; scan.js ingests)
 *   2. discover.js  direct ATS APIs          (companies.json)
 *   3. bigtech.js   Apple/Amazon/Google/MSFT/Meta/Nvidia/Tesla portals
 *   4. dedupe.js    collapse the same posting found by several sources
 *   5. term-check   drop anything whose BODY names the wrong term
 *   6. triage       drop anything out of scope
 *   7. ALERT        write priority.json + print a loud banner
 *
 * Stages 1-3 honour sources.json: a scanner whose feeds are all switched off
 * is skipped with a one-line notice.
 *
 *   node watch.js            full cycle, read only where it can be
 *   node watch.js --write    let each stage persist its findings
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { norm } = require('./dedupe.js');
const feeds = require('./feeds.js');
const { term } = feeds;
const STATE = path.join(__dirname, 'state.json');
const PRIORITY = path.join(__dirname, 'priority.json');

if (!fs.existsSync(STATE)) {
  console.error('watch.js: no autoapply/state.json yet - run `node autoapply/setup.js` first.');
  process.exit(1);
}

const write = process.argv.includes('--write');
const ALL_FEEDS = process.argv.includes('--all-feeds') ? ['--all-feeds'] : [];
// A crash used to come back as a "(x failed: ...)" string that the per-stage
// line filters then dropped, so a dead stage printed "(no summary)" and the
// cycle still looked clean (2026-10-24). Now it is said out loud, collected,
// and the cycle exits non-zero. Progress on stderr still streams live.
const failures = [];
const run = (file, args = []) => {
  const r = spawnSync(process.execPath, [path.join(__dirname, file), ...args], {
    encoding: 'utf8', timeout: 600000, cwd: __dirname,
    maxBuffer: 64 * 1024 * 1024,                 // monitor --json alone is over the 1 MB default
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  if (r.error || r.status !== 0) {
    const why = r.error ? r.error.message : `exit ${r.status}${r.signal ? ' ' + r.signal : ''}`;
    failures.push(`${file}: ${why}`);
    console.error(`!! ${file} FAILED (${why}) - this stage's output below is incomplete`);
  }
  return r.stdout || '';
};

const line = s => console.log(s);
const rule = () => line('-'.repeat(70));

// null = run the stage's scanner; a string = skip it (all its feeds are off).
// A broken sources.json does not skip anything: the scanner fails loudly instead.
const skipOf = prefix => {
  try { return feeds.scannerSkipReason(prefix); }
  catch (e) { console.error(`!! sources.json: ${e.message}`); return null; }
};

line('\n' + '='.repeat(70));
line('  INTERNSHIP WATCH CYCLE   ' + new Date().toISOString().slice(0, 16).replace('T', ' ') + '   target: ' + term.label);
line('='.repeat(70));

rule(); line('1. community repos');
// ALWAYS --json. Without it monitor.js takes its standalone path, which WRITES
// state.json - so this "read only" command could, in one simulated run
// (2026-10-24), revive 18 rows closed by hand, turn 6 rejected rows dead and
// close 420 more. --json reports and writes nothing; its rows reach the queue
// through scan.js -> inbox -> ingest.js, with URL dedupe.
const monSkip = skipOf('monitor');
if (monSkip) {
  line(`  skipped - ${monSkip}`);
} else {
  let monRows = null;
  try { monRows = JSON.parse(run('monitor.js', ['--json', ...ALL_FEEDS])); } catch { /* reported by run() */ }
  if (Array.isArray(monRows)) {
    const st = JSON.parse(fs.readFileSync(STATE, 'utf8'));
    const held = new Set(Object.values(st.items).map(i => norm(i.url)).filter(Boolean));
    const fresh = monRows.filter(r => !st.items[r.key] && !held.has(norm(r.url)));
    line(`  ${monRows.length} eligible listings; ${fresh.length} not yet in state.json` +
      (fresh.length ? '  (node scan.js ingests them)' : ''));
    fresh.slice(0, 10).forEach(r => line(`   + ${r.company} - ${String(r.title).slice(0, 58)}`));
  } else {
    if (!failures.some(f => f.startsWith('monitor.js'))) failures.push('monitor.js: output was not JSON');
    line('  (monitor.js produced no usable output - see the error above)');
  }
}

rule(); line('2. direct ATS sweep');
const discSkip = skipOf('discover');
if (discSkip) line(`  skipped - ${discSkip}`);
else line(run('discover.js', [...(write ? ['--merge'] : []), ...ALL_FEEDS]).split('\n').filter(l => /swept|internship postings|merged/.test(l)).join('\n') || '(no summary)');

rule(); line('3. BIG TECH portals');
const btSkip = skipOf('bigtech');
if (btSkip) line(`  skipped - ${btSkip}`);
else {
  const bt = run('bigtech.js', [...(write ? ['--merge'] : []), ...ALL_FEEDS]);
  line(bt.split('\n').filter(l => l.trim()).slice(-14).join('\n'));
}

rule(); line('4. duplicate collapse');
line(run('dedupe.js', write ? ['--write'] : []).split('\n').slice(-2).join('\n'));

if (write) {
  rule(); line('5. wrong-term sweep (reads posting bodies)');
  line(run('term-check.js', ['--queue', '40', '--write']).split('\n').slice(-2).join('\n'));

  rule(); line('6. scope triage');
  line(run('triage.js', ['--write']).split('\n').slice(-3).join('\n'));
}

// ---------------------------------------------------------------------------
// Priority alert. A posting is URGENT if it is big tech, or explicitly the
// target term, and in scope - because those close fastest.
// ---------------------------------------------------------------------------
rule();
const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const queued = Object.values(s.items).filter(i => i.status === 'new' && i.url);

// Urgent means "a role the user would actually take, that closes fast". For a
// software/data profile that is a SOFTWARE title: a first pass keyed only on
// company/term dragged in bank risk programs, food-company demand science and
// consulting - all the target term, none of them SWE. For any other field the
// scope check comes from role-presets.json (the user's preset keep/kill lists,
// plus profile.json targetRoles.keep/kill) when available.
const BIGTECH = /^(google|amazon|apple|microsoft|meta|nvidia|tesla|netflix|openai|anthropic)$/i;
const SOFTWARE = /software|swe\b|developer|full.?stack|backend|front.?end|infrastructure|platform|compiler|systems engineer|machine learning engineer|data engineer|security engineer/i;
const NOT_SOFTWARE = /hardware|cad tools|design verification|analyst|consult|risk|marketing|sales|supply chain|demand science|actuar|audit|tax/i;
const TARGET_TERM = new RegExp(term.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

// Scope for a non-software profile: role-presets.json (owned by the filters)
// is optional here - without it every title is in scope.
function presetScope() {
  const keep = [];
  const kill = [];
  try {
    const presets = JSON.parse(fs.readFileSync(path.join(__dirname, 'role-presets.json'), 'utf8'));
    for (const p of feeds.userFields()) {
      const def = presets[p];
      if (!def) continue;
      keep.push(...(def.keep || []));
      kill.push(...(def.kill || []));
    }
  } catch { /* no role-presets.json - no extra scope check */ }
  const cand = require('./candidate');
  keep.push(...(cand.roles.keep || []));
  kill.push(...(cand.roles.kill || []));
  const re = list => {
    const ok = list.filter(src => { try { new RegExp(src, 'i'); return true; } catch { return false; } });
    return ok.length ? new RegExp(ok.map(x => '(?:' + x + ')').join('|'), 'i') : null;
  };
  return { keep: re(keep), kill: re(kill) };
}
const scope = feeds.softwareOnly ? null : presetScope();
const inScope = t => {
  if (feeds.softwareOnly) return !NOT_SOFTWARE.test(t) && SOFTWARE.test(t);
  if (scope.kill && scope.kill.test(t)) return false;
  return scope.keep ? scope.keep.test(t) : true;
};

const urgent = queued.filter(i => {
  const t = String(i.title || '');
  if (!inScope(t)) return false;
  return BIGTECH.test(String(i.company).trim()) || i.ats === 'bigtech' || TARGET_TERM.test(String(i.terms || ''));
});

fs.writeFileSync(PRIORITY, JSON.stringify({
  generated: new Date().toISOString(),
  urgentCount: urgent.length,
  urgent: urgent.map(i => ({ company: i.company, title: i.title, url: i.url, ats: i.ats }))
}, null, 2));

const openActions = (s.actions || []).filter(a => a.status !== 'done');

if (urgent.length) {
  line('');
  line('*'.repeat(70));
  line(`  ${urgent.length} PRIORITY POSTING(S) OPEN - APPLY NOW`);
  line('*'.repeat(70));
  urgent.forEach(i => line(`  ${i.company} - ${i.title}\n     ${i.url}`));
} else {
  line(`no priority postings open. Big tech ${term.label} reqs typically land Aug-Oct of ${term.prevYear}.`);
}

if (openActions.length) {
  line('');
  line(`${openActions.length} follow-up(s) waiting on you:`);
  openActions.forEach(a => line(`  [due ${a.due || '-'}] ${a.company}: ${a.what}`));
}

const counts = {};
for (const i of Object.values(s.items)) counts[i.status] = (counts[i.status] || 0) + 1;
line('');
line('pipeline ' + JSON.stringify(counts));
line('dashboard http://localhost:7777');
line('');
if (failures.length) {
  console.error(`!! ${failures.length} stage(s) FAILED - the cycle above is incomplete:`);
  failures.forEach(f => console.error('   ' + f));
  process.exitCode = 1;
}
