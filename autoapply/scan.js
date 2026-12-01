/* Scheduled-scan entry point: run every discovery scanner, record what each one
 * returned as an inbox file, then fold the inbox into state.json via ingest.js.
 *
 *   node scan.js              scan + write inbox files (+ git sync if enabled) + ingest
 *   node scan.js --no-push    scan only: write inbox files, no git, no ingest (testing)
 *   node scan.js --all-feeds  ignore the sources.json fields check for this run
 *
 * Which feeds run is set in sources.json (and companies.json for the ATS boards).
 * A scanner whose feeds are all disabled is skipped with a one-line notice.
 *
 * GIT SYNC is OFF by default (state.json is gitignored in this kit). Set
 * AUTOAPPLY_GIT_SYNC=1 to commit + push the inbox files after each scan - only
 * useful in a PRIVATE repo that tracks state.json, e.g. to share one queue
 * between two machines. Never in a public fork.
 *
 * WHY SCANNERS DO NOT WRITE state.json
 * Scanners run with --json: they print rows and write nothing. scan.js drops
 * each scanner's rows into inbox/<scanner>__<stamp>__<host>.json and ingest.js
 * folds them in, URL-deduped. One writer for state.json means a scheduled scan
 * can never silently overwrite a row you marked by hand a minute earlier, and a
 * synced pair of machines only ever adds NEW files, which cannot conflict.
 */

const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const { drop, ensureDirs } = require('./inbox.js');
const { ROOT, STATE, hostId } = require('./paths.js');

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const SCAN_ONLY = process.argv.includes('--no-push');
const GIT_SYNC = process.env.AUTOAPPLY_GIT_SYNC === '1';
const ALL_FEEDS = process.argv.includes('--all-feeds');
// Per-run scanner outcomes. SCAN_STATUS overrides the path for tests.
const STATUS = process.env.SCAN_STATUS || path.join(__dirname, 'scan-status.json');

// Every discovery channel. The first name of each pair is also its id prefix
// in sources.json (monitor:*, repos:*, discover:*, bigtech:*).
// monitor.js is run here with --json: on its own it WRITES state.json, and a
// scheduled writer racing a hand-marked row loses one side's work.
const SCANNERS = [
  ['discover', 'discover.js'],
  ['repos', 'repos.js'],
  ['monitor', 'monitor.js'],
  // Added 2026-10-19: the employer boards themselves (Microsoft/Amazon/IBM/
  // Nvidia/Blue Origin). Before this, bigtech.js only ran via a hand-run
  // watch.js, and big-tech team reqs opened and closed between sessions.
  ['bigtech', 'bigtech.js'],
];

function run(script) {
  return execFileSync(process.execPath, [path.join(__dirname, script), '--json', ...(ALL_FEEDS ? ['--all-feeds'] : [])], {
    cwd: __dirname,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 20 * 60 * 1000,
    stdio: ['ignore', 'pipe', 'inherit'],   // progress goes to the terminal, JSON to us
  });
}

function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout: 120000 }).trim();
}

// null = run the scanner; a string = skip it, and why. A broken sources.json
// is NOT a reason to skip: the scanner runs, fails loudly on the same error,
// and shows up as FAILED instead of as a quiet zero.
function skipReasonOf(name) {
  try { return require('./feeds.js').scannerSkipReason(name); }
  catch (e) { console.error(`  !! sources.json: ${e.message}`); return null; }
}

// One scanner's stdout -> { ok, rows, error }. Until 2026-10-24 unparseable
// output silently became `[]` and a crashed scanner was one stderr line, while
// scan.js still exited 0 - so a broken channel read exactly like a quiet one.
// Empty stdout is a failure too: a healthy scanner with nothing prints "[]".
function parseOutput(out) {
  let rows;
  try { rows = JSON.parse(out); }
  catch (e) { return { ok: false, rows: [], error: 'unparseable output: ' + (String(out).trim().replace(/\s+/g, ' ').slice(0, 80) || '(empty stdout)') }; }
  if (!Array.isArray(rows)) return { ok: false, rows: [], error: 'output is JSON but not an array' };
  return { ok: true, rows, error: null };
}

// Run every scanner through `runner` (injectable so tests can feed fake output)
// and return { status, results }; nothing is written here. `skipOf(name)`
// returns a reason to skip a scanner (sources.json), or null.
function scanAll(scanners, runner, skipOf = () => null) {
  const status = { at: new Date().toISOString(), scanners: {} };
  const results = [];
  for (const [name, script] of scanners) {
    const why = skipOf(name);
    if (why) {
      status.scanners[name] = { ok: true, skipped: true, rows: 0, error: null, why };
      results.push({ name, ok: true, skipped: why, rows: [], error: null });
      continue;
    }
    let r;
    try { r = parseOutput(runner(script)); }
    catch (e) { r = { ok: false, rows: [], error: String(e.message).split('\n')[0].slice(0, 200) }; }
    status.scanners[name] = { ok: r.ok, rows: r.rows.length, error: r.error };
    results.push({ name, ...r });
  }
  return { status, results };
}

function writeStatus(status, file = STATUS) {
  try { fs.writeFileSync(file, JSON.stringify(status, null, 2)); }
  catch (e) { console.error(`!! could not write ${file}: ${e.message}`); }
}

const failedOf = status => Object.entries(status.scanners).filter(([, v]) => !v.ok).map(([k]) => k);

function main() {
  ensureDirs();
  // Hash the CONTENT rather than stat the mtime. What matters is whether the
  // queue actually changed, not whether the file was touched: a scanner that
  // rewrites state.json byte-for-byte has done no harm, while mtime would cry
  // wolf. Verified 2026-08-03 across four cases - behaves, zero-byte append,
  // real mutation, identical rewrite - and only the real mutation warns.
  // This guard is the only thing between a regression and silently overwriting
  // rows marked by hand while the scan ran.
  const hashState = () => fs.existsSync(STATE)
    ? require('crypto').createHash('sha1').update(fs.readFileSync(STATE)).digest('hex')
    : 'absent';
  const stateBefore = hashState();
  console.log(`scan @ ${stamp}  host=${hostId()}`);

  let total = 0, files = [];
  const { status, results } = scanAll(SCANNERS, run, skipReasonOf);
  for (const { name, ok, skipped, rows, error } of results) {
    if (skipped) { console.log(`  ${name.padEnd(10)} skipped - ${skipped}`); continue; }
    if (!ok) { console.error(`  ${name.padEnd(10)} FAILED: ${String(error).slice(0, 120)}`); continue; }
    const file = drop(name, rows, stamp);
    if (file) files.push(file);
    total += rows.length;
    console.log(`  ${name.padEnd(10)} ${String(rows.length).padStart(4)} row(s)${file ? ' -> ' + path.basename(file) : ' (nothing)'}`);
  }
  writeStatus(status);
  const failed = failedOf(status);
  // Exit non-zero on ANY failed scanner, after the healthy ones are dropped and
  // ingested, so the scheduled task's last result shows it instead of 0.
  const code = failed.length ? 1 : 0;
  const loud = () => {
    if (failed.length) console.error(`\n!! SCAN FAILED: ${failed.length}/${SCANNERS.length} scanner(s) - ${failed.join(', ')}. See ${path.basename(STATUS)}.`);
  };

  // Guard the invariant rather than trusting it: if a scanner ever starts writing
  // state.json again, this is how we find out on the first run instead of after a
  // silent overwrite.
  const stateAfter = hashState();
  if (stateAfter !== stateBefore) {
    console.error('\n!! WARNING: state.json was modified by a scanner. It must not be.');
    console.error('   Only ingest.js (and the mark/followup scripts) write that file. Investigate before syncing.');
  }

  console.log(`\n${total} row(s) in ${files.length} inbox file(s).`);

  if (SCAN_ONLY) { console.log('--no-push: stopping here (inbox written, not ingested).'); loud(); process.exit(code); }
  if (!files.length) { console.log('nothing new to ingest.'); loud(); process.exit(code); }

  if (!GIT_SYNC) {
    console.log('git sync off (set AUTOAPPLY_GIT_SYNC=1 to commit + push inbox files).');
  } else {
    try {
      git('add', '--', 'autoapply/inbox');
      const staged = git('diff', '--cached', '--name-only');
      if (!staged) {
        console.log('nothing staged; skipping commit.');
      } else {
        git('commit', '-m', `scan ${stamp}: ${total} row(s) from ${hostId()}`);
        // Pull first so a push cannot be rejected for being behind. --rebase keeps
        // the history linear; there is nothing to conflict on because a scan only
        // ever adds files under inbox/.
        //
        // --autostash because an unattended scan must not fail just because
        // something else in the tree is dirty. Observed 2026-08-03: an edited
        // script left the working tree unstaged, "cannot pull with rebase" aborted
        // the pull, and the push only succeeded because the remote happened not to
        // have moved.
        try { git('pull', '--rebase', '--autostash'); }
        catch (e) { console.error('pull --rebase failed: ' + String(e.message).split('\n')[0]); }
        git('push');
        console.log('pushed.');
      }
    } catch (e) {
      console.error('git step failed: ' + String(e.message).split('\n')[0]);
      console.error('Inbox files are written and will be picked up by ingest below.');
    }
  }

  // Ingest immediately. A staging directory nobody drains is just a place for
  // findings to rot - one scan once left 2,795 rows sitting unread until
  // someone happened to look. The inbox files are still written, because they
  // are a useful record of what each scan actually returned, and ingest.js
  // archives them once consumed.
  try {
    console.log('\ningesting...');
    execFileSync(process.execPath, [path.join(__dirname, 'ingest.js')], { cwd: __dirname, stdio: 'inherit' });
  } catch (e) {
    console.error('ingest failed - run `node ingest.js` by hand: ' + String(e.message).split('\n')[0]);
    loud();
    process.exit(1);
  }
  loud();
  process.exit(code);
}

// Guarded (2026-10-24) so parseOutput/scanAll can be tested with fake output;
// a bare require() used to run every scanner and push.
if (require.main === module) main();

module.exports = { parseOutput, scanAll, writeStatus, failedOf };
