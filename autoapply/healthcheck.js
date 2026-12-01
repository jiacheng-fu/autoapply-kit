/* Health check. Runs unattended; reports where the user will actually see it.
 *
 * User rule: the pipeline must keep running (and say so when it does not) while
 * nobody is watching - e.g. a week away with the PC left on.
 *
 *   node healthcheck.js            check, write health.json (and regenerate NEXT.md)
 *   node healthcheck.js --no-git   same; never touch git even if AUTOAPPLY_GIT_SYNC=1
 *
 * DESIGN NOTE - where the verdict goes.
 * A desktop notification is useless to someone who is away from the machine.
 * The verdict is written to health.json, NEXT.md lists every failing check under
 * "Infrastructure failing", and run-healthcheck.ps1 shows a balloon only when the
 * SET of failing checks changes. If you keep a PRIVATE copy of this repo synced
 * to another machine, set AUTOAPPLY_GIT_SYNC=1 and health.json is committed and
 * pushed so you see it wherever you pull (remove health.json from your
 * .gitignore first). A checker whose alarm nobody hears is not a checker.
 *
 * Windows-only checks (Task Scheduler, auto-logon, resume trigger) report
 * "skipped" on other platforms instead of failing.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ROOT, INBOX, hostId } = require('./paths.js');
const { localDate, addDays } = require('./local-date.js');

// AUTOAPPLY_STATE lets a test run read a COPY of state.json; the default is unchanged.
const STATE = process.env.AUTOAPPLY_STATE || require('./paths.js').STATE;
const GIT = process.env.AUTOAPPLY_GIT_SYNC === '1' && !process.argv.includes('--no-git');
const WIN = process.platform === 'win32';
const HEALTH = path.join(__dirname, 'health.json');
const sh = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', timeout: 120000, ...opts }).trim();

// The scheduled tasks this kit expects (registration: see the header of run-monitor.ps1). Override with
// AUTOAPPLY_TASKS="Name1,Name2" if you registered them under other names.
const TASKS = (process.env.AUTOAPPLY_TASKS || 'InternshipMonitor,AutoapplyHealthCheck')
  .split(',').map(s => s.trim()).filter(Boolean);

const checks = [];
const add = (name, ok, detail) => checks.push({ name, ok, detail });
const skip = (name, why) => checks.push({ name, ok: true, skipped: true, detail: 'skipped: ' + why });

// Previous verdict, for checks that compare against the last run.
let prevHealth = null;
try { prevHealth = JSON.parse(fs.readFileSync(HEALTH, 'utf8')); } catch { prevHealth = null; }

// known-outages.json: diagnosed gaps this checker should stop re-reporting.
// Shape (see known-outages.example.json):
//   { "outages": [ { "check": "scan:no-gap-days", "days": ["YYYY-MM-DD", ...], "cause": "...", ... },
//                  { "check": "task:InternshipMonitor", "until": "YYYY-MM-DD", "cause": "..." } ] }
// An entry WITHOUT a written-down cause is ignored: the point is to silence known
// history, never to silence a fault. Dismissing a real multi-day outage as a
// false alarm is the mistake this rule prevents.
let outages = [];
try {
  outages = (JSON.parse(fs.readFileSync(path.join(__dirname, 'known-outages.json'), 'utf8')).outages || [])
    .filter(o => o && String(o.cause || '').trim().length >= 10);
} catch { /* no file - nothing is acknowledged, which is the safe default */ }
const ackedDays = check => new Set(outages.filter(o => !o.check || o.check === check).flatMap(o => o.days || []));
const ackedUntil = check => outages.find(o => o.check === check && o.until && o.until >= localDate());

// --- 1. scheduled tasks still enabled and last run succeeded ----------------
for (const task of TASKS) {
  if (!WIN) { skip(`task:${task}`, 'not Windows - check your cron/launchd job yourself'); continue; }
  try {
    const out = sh('powershell', ['-NoProfile', '-Command',
      `$t=Get-ScheduledTask -TaskName '${task}';$i=Get-ScheduledTaskInfo -TaskName '${task}';` +
      `Write-Output ($t.State.ToString()+'|'+$i.LastTaskResult+'|'+$i.LastRunTime+'|'+$i.NextRunTime)`]);
    const [state, result, last, next] = out.split('|');
    // A task is healthy when it is enabled and its last run did not fail.
    //
    // Accepting 'Running' and result 267009 ("task is currently running") is
    // correct - the tasks share aligned schedules and a health run can genuinely
    // catch another mid-run.
    //
    // But this check alone cannot see the worst failure: after an unattended
    // reboot to the login screen, LogonType=Interactive tasks never run, and a
    // task that never ran still reports State=Ready, LastTaskResult=0. Never
    // soften an alarm here to make it quiet - see task:survives-reboot and
    // scan:no-gap-days below, which exist to catch exactly that failure.
    //
    // 'Disabled' is the state that genuinely matters - it will never fire again.
    const stateOk = state === 'Ready' || state === 'Running';
    // 2026-10-24: 2147946720 (0x800710E0, "the operator or administrator has
    // refused the request") is what Task Scheduler records when a trigger fires
    // while the previous instance is still running and gets refused. With
    // State=Running that is the same situation as 267009, not a failure.
    const resultOk = result === '0' || result === '267009' || (state === 'Running' && result === '2147946720');
    add(`task:${task}`, stateOk && resultOk, `state=${state} result=${result} last=${last} next=${next}`);
  } catch (e) {
    add(`task:${task}`, false, 'could not query (is the task registered? see docs): ' + String(e.message).split('\n')[0].slice(0, 80));
  }
}

// --- 2. the scan actually ran recently --------------------------------------
// The scan task runs twice daily, so anything older than ~26h means it has
// silently stopped - which is exactly the failure this whole file exists for.
const MONITOR_LOG = path.join(__dirname, 'monitor.log');
try {
  const ageH = (Date.now() - fs.statSync(MONITOR_LOG).mtimeMs) / 3.6e6;
  add('scan:recent', ageH < 26, `monitor.log last written ${ageH.toFixed(1)}h ago`);
} catch {
  add('scan:recent', false, 'monitor.log missing - has the scheduled scan ever run? (run-monitor.ps1 writes it)');
}

// --- 2b. every scanner in the last scan returned something parseable ---------
// A fresh monitor.log proves the task ran, not that the scanners worked: before
// 2026-10-24 scan.js exited 0 with a crashed scanner reading as "0 rows". It
// now writes scan-status.json per run; absent until the first scan.
try {
  const st = JSON.parse(fs.readFileSync(path.join(__dirname, 'scan-status.json'), 'utf8'));
  const bad = Object.entries(st.scanners || {}).filter(([, v]) => !v.ok);
  add('scan:scanners', !bad.length, bad.length
    ? `last scan ${st.at}: ${bad.map(([n, v]) => `${n} (${String(v.error || 'failed').slice(0, 60)})`).join('; ')}`
    : `last scan ${st.at}: ${Object.keys(st.scanners || {}).length} scanner(s) ok`);
} catch { /* no scan yet - scan:recent still covers liveness */ }

// --- 2c. NO BLANK DAYS in the recent past -----------------------------------
// "Did anything run recently" is not enough: after a multi-day outage closes,
// the next run turns every recency check green while the missed days stay
// missed. A check that only asks about the last 26h cannot see a hole that has
// already closed. This asks whether any of the last 6 finished days had NO scan
// at all. run-monitor.ps1 stamps each run as "yyyy-MM-dd HH:mm:ss" in
// monitor.log. Days before the first logged run are not counted, and days
// written up in known-outages.json (check "scan:no-gap-days") do not re-fail -
// they are unrecoverable history. NEW blank days still fail loudly.
try {
  const log = fs.readFileSync(MONITOR_LOG, 'utf8');
  const ran = [...log.matchAll(/^(\d{4}-\d{2}-\d{2}) \d{2}:\d{2}:\d{2}/gm)].map(m => m[1]);
  const have = new Set(ran);
  const firstRun = ran.slice().sort()[0];
  const acked = ackedDays('scan:no-gap-days');
  // Skip today - a blank day is only a miss once it is over. LOCAL days: a UTC
  // list made "yesterday" mean local today from the evening on (fixed 2026-10-24).
  const today = localDate();
  const blank = [];
  const oldNews = [];
  for (let i = 1; i <= 6; i++) {
    const d = addDays(today, -i);
    if (!firstRun || d < firstRun || have.has(d)) continue;
    (acked.has(d) ? oldNews : blank).push(d);
  }
  add('scan:no-gap-days', blank.length === 0, blank.length
    ? `NEW day(s) with no scan at all: ${blank.join(', ')} - was the machine off or logged out? (see task:survives-reboot)`
    : `a scan ran on every recent day${oldNews.length ? ` (${oldNews.length} acknowledged outage day(s) ignored: ${oldNews.join(', ')})` : ''}`);
} catch { /* no monitor.log - scan:recent already fails for that */ }

// --- 3. will the tasks survive a reboot while the user is away? --------------
// The real question behind a multi-day outage, and it is NOT simply "is
// LogonType Interactive". After an unexpected shutdown and an unclean reboot, a
// PC sits at the login screen; Interactive tasks need a logged-in session, so
// nothing runs until someone logs in.
//
// The textbook fix is LogonType=S4U, but it does not work on Windows Home
// editions: S4U needs the "log on as a batch job" right, and Home ships no
// secpol.msc to grant it - an S4U task registers fine and then silently never
// runs. (On Pro/Enterprise S4U may work; this check passes either way once a
// session exists.)
//
// That leaves the practical mitigation: an interactive session must exist after
// an unattended reboot, i.e. auto-logon (enable-autologon.ps1). If that is on,
// Interactive tasks are fine and this check passes. If it is off, the machine is
// one crash away from another silent multi-day outage. Set
// AUTOAPPLY_SKIP_AUTOLOGON_CHECK=1 if you deliberately do not want auto-logon.
if (!WIN) skip('task:survives-reboot', 'not Windows');
else if (process.env.AUTOAPPLY_SKIP_AUTOLOGON_CHECK === '1') skip('task:survives-reboot', 'AUTOAPPLY_SKIP_AUTOLOGON_CHECK=1');
else {
  try {
    const out = sh('powershell', ['-NoProfile', '-Command',
      "$k='HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon';" +
      "$a=(Get-ItemProperty -Path $k -Name AutoAdminLogon -ErrorAction SilentlyContinue).AutoAdminLogon;" +
      'Write-Output ("auto=" + $a)']);
    const auto = /auto=1/.test(out);
    add('task:survives-reboot', auto,
      auto
        ? 'auto-logon is on, so a session exists after a reboot and the Interactive tasks still fire'
        : 'auto-logon OFF and tasks are Interactive - after an unattended reboot NOTHING runs until someone logs in. ' +
          'S4U is unavailable on Windows Home editions; run enable-autologon.ps1 (elevated) to close this, or set AUTOAPPLY_SKIP_AUTOLOGON_CHECK=1.');
  } catch (e) {
    add('task:survives-reboot', false, 'could not read logon config: ' + String(e.message).split('\n')[0].slice(0, 50));
  }
}

// --- 3b. catch-up trigger after hibernate ------------------------------------
// What happens if the PC hibernates? Badly.
// Hibernate is S4 - the machine is powered OFF, and wake timers only wake from
// sleep, so WakeToRun does nothing. Every scheduled slot passed while hibernating
// is simply missed. "Shut down" counts too when Fast Startup is enabled, since
// that makes it a hybrid hibernate.
//
// StartWhenAvailable already re-runs missed tasks after resume, but on Windows's
// own timing and only once. So the tasks also subscribe to Power-Troubleshooter
// EventID 1 ("the system has returned from a low power state"), which fires on
// resume from both sleep and hibernate, with a 2 minute delay to let the network
// come back. That turns an overnight hibernate into a catch-up run.
//
// Checked here because it is invisible: a missing trigger looks exactly like a
// healthy task right up until the day it silently skips.
if (!WIN) skip('task:resume-catchup', 'not Windows');
else {
  try {
    const names = TASKS.map(t => `'${t.replace(/'/g, "''")}'`).join(',');
    const out = sh('powershell', ['-NoProfile', '-Command',
      `(Get-ScheduledTask -TaskName ${names} | ForEach-Object { ` +
      '$e = $_.Triggers | Where-Object { $_.CimClass.CimClassName -eq "MSFT_TaskEventTrigger" -and $_.Enabled }; ' +
      '$_.TaskName + "=" + [bool]$e }) -join ";"']);
    const missing = out.split(';').filter(s => /=False/i.test(s)).map(s => s.split('=')[0]);
    add('task:resume-catchup', missing.length === 0,
      missing.length
        ? `${missing.join(', ')} lack the resume trigger - anything missed during hibernate will NOT be caught up`
        : 'every task re-runs on resume from sleep/hibernate');
  } catch (e) {
    add('task:resume-catchup', false, 'could not read triggers: ' + String(e.message).split('\n')[0].slice(0, 50));
  }
}

// --- 4. portals checked, and every portal has a credential ------------------
// User rule (2026-08-10): logins are saved, and checking portals from time to
// time is the standard flow. Two failure modes, both silent: a password quietly
// stops working, or an application changes state and only the portal knows. Two
// applications once sat at "Not Submitted" for weeks that no email ever mentioned.
let creds = [];
let credsRead = false;
try {
  creds = JSON.parse(fs.readFileSync(path.join(__dirname, 'credentials.json'), 'utf8')).accounts || [];
  credsRead = true;
} catch { creds = []; }
try {
  const p = JSON.parse(fs.readFileSync(path.join(__dirname, 'portal-status.json'), 'utf8'));
  const portals = p.portals || {};
  // Freshness is the OLDEST per-portal read, not the top-level checkedAt:
  // portals.js resets that on every run, so `--only <id>` made every portal look
  // freshly checked (fixed 2026-10-24). Only credentialed Workday portals count,
  // because they are the only kind portals.js has a driver for; the rest are
  // listed as "not covered" rather than silently passing.
  const accts = creds
    // (passwordless) = emailed-code portal, no driver; (no-account) = the
    // application went in as a guest and there is no login to check (see
    // portals.js). Neither is a Workday portal this check can hold to account.
    .filter(a => a.url && a.password && !/^\((passwordless|no-account)\)$/.test(a.password));
  const isWd = u => /myworkdayjobs\.com|myworkdaysite\.com/i.test(u);
  const wd = accts.filter(a => isWd(a.url));
  const notCovered = accts.filter(a => !isWd(a.url)).map(a => a.id);
  const never = wd.filter(a => !(portals[a.id] && portals[a.id].checkedAt)).map(a => a.id);
  const read = wd.filter(a => portals[a.id] && portals[a.id].checkedAt)
    .map(a => ({ id: a.id, ageH: (Date.now() - new Date(portals[a.id].checkedAt).getTime()) / 3.6e6 }))
    .sort((a, b) => b.ageH - a.ageH);
  const oldest = read[0];
  const stale = read.filter(r => r.ageH >= 24 * 7).map(r => r.id);
  const bad = Object.entries(portals).filter(([, v]) => !v.ok).map(([k]) => k);
  const unread = Object.entries(portals).filter(([, v]) => v.ok && (v.statusRead === false || v.partial)).map(([k]) => k);
  const parts = [];
  if (bad.length) parts.push(`login FAILING at: ${bad.join(', ')} - run creds.js to fix, do not leave it`);
  if (never.length) parts.push(`NEVER checked: ${never.join(', ')}`);
  if (stale.length) parts.push(`not checked in 7+ days: ${stale.join(', ')}`);
  if (!parts.length) parts.push(`all ${wd.length} Workday portal logins valid, oldest read ${oldest ? `${oldest.ageH.toFixed(0)}h ago (${oldest.id})` : 'n/a'}`);
  if (unread.length) parts.push(`status not read / partial at: ${unread.join(', ')}`);
  if (notCovered.length) parts.push(`not covered (no driver): ${notCovered.join(', ')}`);
  add('portals:checked', !bad.length && !never.length && !stale.length, parts.join('; '));
} catch (e) {
  // A brand-new install has no portals yet - that is not a failure.
  const wdAccounts = creds.filter(a => a.url && a.password && /myworkdayjobs\.com|myworkdaysite\.com/i.test(a.url));
  if (!wdAccounts.length) skip('portals:checked', 'no Workday logins recorded yet');
  else add('portals:checked', false, 'portal-status.json missing or unreadable - run `node portals.js` (' + String(e.message).split('\n')[0].slice(0, 50) + ')');
}

// Any submitted application on an account-based ATS should have a recorded login.
// Greenhouse/Lever/Ashby create no account, so they are correctly excluded.
try {
  const st = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  // Letters+digits only, same as audit.js: a creds entry saying "Acme-Co (wd1 Workday, ...)"
  // while rows say "Acmeco" kept this check falsely FAILING (11-09). Also match the tenant
  // HOST, since a Workday/iCIMS account belongs to the tenant, not the display name.
  const alnum = s => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const host = u => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
  const known = creds.filter(c => c.password).map(c => alnum(c.company));
  const knownHost = new Set(creds.filter(c => c.password).map(c => host(c.url)).filter(Boolean));
  const gaps = new Set();
  for (const i of Object.values(st.items || {})) {
    if (!['submitted', 'opened', 'rejected'].includes(i.status)) continue;
    if (!/myworkdayjobs\.com|icims\.com|applicantpro/i.test(i.url || '')) continue;
    if (knownHost.has(host(i.url))) continue;
    const co = alnum(i.company);
    if (!known.some(k => k && (k.includes(co) || co.includes(k)))) gaps.add(i.company);
  }
  const list = [...gaps].filter(Boolean);
  add('portals:credentialed', list.length === 0,
    list.length ? `${list.length} portal(s) with an application but NO recorded login: ${list.slice(0, 6).join(', ')}`
      : `every account-based application has a recorded login${credsRead ? '' : ' (no credentials.json yet)'}`);
} catch (e) {
  add('portals:credentialed', false, 'check failed: ' + String(e.message).split('\n')[0].slice(0, 60));
}

// --- 5. git: only when the user opted into git sync -------------------------
// state.json is gitignored in this kit, so by default there is nothing to push.
// With AUTOAPPLY_GIT_SYNC=1 (a PRIVATE repo you sync between machines) this
// checks that the branch is pushed and state.json carries no uncommitted edits.
if (process.env.AUTOAPPLY_GIT_SYNC !== '1') skip('git:pushed', 'AUTOAPPLY_GIT_SYNC is not 1');
else {
  try {
    sh('git', ['fetch', '--quiet']);
    const ahead = sh('git', ['rev-list', '--count', '@{u}..HEAD']);
    // "In sync with origin" said nothing about the working tree: state.json could
    // carry a day of uncommitted edits and this still passed (fixed 2026-10-24).
    const dirty = sh('git', ['status', '--porcelain', '--', path.relative(ROOT, STATE).replace(/\\/g, '/')])
      .split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('??'));
    const parts = [ahead === '0' ? 'in sync with upstream' : `${ahead} commit(s) NOT pushed`];
    if (dirty.length) parts.push(`state.json has UNCOMMITTED changes (${dirty.join('; ')}) - not backed up until committed`);
    add('git:pushed', ahead === '0' && !dirty.length, parts.join('; '));
  } catch (e) {
    add('git:pushed', false, 'git check failed: ' + String(e.message).split('\n')[0].slice(0, 60));
  }
}

// --- 6. the queue is intact -------------------------------------------------
// A collapsing row count means something ate the queue. Submissions are the
// irreplaceable part - they cannot be re-derived by scanning. Compared with the
// PREVIOUS health run rather than fixed numbers, so it works from day one:
// fail if submitted rows went DOWN at all, or total rows fell by more than 20%.
let queueNow = null;
try {
  const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const n = Object.keys(s.items || {}).length;
  const sub = Object.values(s.items || {}).filter(i => i.status === 'submitted').length;
  queueNow = { rows: n, submitted: sub };
  const prev = prevHealth && prevHealth.queue;
  const problems = [];
  if (prev && sub < prev.submitted) problems.push(`submitted rows DROPPED ${prev.submitted} -> ${sub}`);
  if (prev && prev.rows > 50 && n < prev.rows * 0.8) problems.push(`rows fell ${prev.rows} -> ${n} (>20%)`);
  add('queue:intact', !problems.length,
    `${n} rows, ${sub} submitted` + (prev ? ` (last run: ${prev.rows} rows, ${prev.submitted} submitted)` : ' (first run - baseline recorded)')
    + (problems.length ? ' - ' + problems.join('; ') + ' - restore from a state.backup-*.json or git history' : ''));
} catch (e) {
  add('queue:intact', false, 'state.json unreadable: ' + String(e.message).slice(0, 60));
}

// --- 7. inbox is not growing without bound ----------------------------------
try {
  const files = fs.existsSync(INBOX) ? fs.readdirSync(INBOX).filter(f => f.endsWith('.json')) : [];
  const mb = files.reduce((t, f) => t + fs.statSync(path.join(INBOX, f)).size, 0) / 1e6;
  // ingest.js archives each scan file once consumed; only flag a pile-up big
  // enough to matter.
  add('inbox:size', mb < 200, `${files.length} pending file(s), ${mb.toFixed(1)} MB`);
} catch (e) {
  add('inbox:size', false, String(e.message).slice(0, 60));
}

// --- 8. disk space (the drive holding this repo) -----------------------------
try {
  const st = fs.statfsSync(ROOT);
  const gb = (st.bavail * st.bsize) / 1e9;
  add('disk:free', gb > 2, `${gb.toFixed(1)} GB free on the drive holding this repo`);
} catch (e) {
  skip('disk:free', 'fs.statfsSync unavailable (Node < 18.15): ' + String(e.message).slice(0, 40));
}

// --- acknowledged outages ----------------------------------------------------
// A failing check with a known-outages.json entry { check, until, cause } stays
// visible as ACKNOWLEDGED until that date, then fails again by itself.
for (const c of checks) {
  if (c.ok) continue;
  const o = ackedUntil(c.name);
  if (o) { c.ok = true; c.acknowledged = true; c.detail = `ACKNOWLEDGED until ${o.until} (${String(o.cause).slice(0, 80)}): ${c.detail}`; }
}

// --- report -----------------------------------------------------------------
const failed = checks.filter(c => !c.ok);
const report = {
  at: new Date().toISOString(),
  host: hostId(),
  ok: failed.length === 0,
  failed: failed.map(f => f.name),
  queue: queueNow || (prevHealth && prevHealth.queue) || null,
  checks,
};
fs.writeFileSync(HEALTH, JSON.stringify(report, null, 2));

console.log(`health @ ${report.at}`);
for (const c of checks) console.log(`  ${c.ok ? (c.skipped ? 'skip' : 'ok  ') : 'FAIL'}  ${c.name.padEnd(22)} ${c.detail}`);
console.log(failed.length ? `\n${failed.length} CHECK(S) FAILING` : '\nall checks passing');

// Keep NEXT.md current without anyone remembering to. The healthcheck runs on a
// schedule, so regenerating here means the worklist is never stale even if a
// session ends abruptly - which is the exact failure this is meant to prevent.
try { sh(process.execPath, [path.join(__dirname, 'next.js')]); } catch (e) { console.error('next.js failed: ' + String(e.message).split(String.fromCharCode(10))[0]); }

if (GIT) {
  try {
    sh('git', ['add', '--', 'autoapply/health.json', 'autoapply/NEXT.md']);
    if (sh('git', ['diff', '--cached', '--name-only'])) {
      sh('git', ['-c', 'user.name=autoapply', '-c', 'user.email=noreply@local',
        'commit', '-m', `health ${report.ok ? 'ok' : 'FAILING: ' + report.failed.join(',')}`]);
      try { sh('git', ['pull', '--rebase', '--autostash']); } catch {}
      sh('git', ['push']);
      console.log('pushed health.json');
    }
  } catch (e) {
    console.error('git step failed (are health.json/NEXT.md still gitignored?): ' + String(e.message).split('\n')[0]);
  }
}

process.exit(failed.length ? 1 : 0);
