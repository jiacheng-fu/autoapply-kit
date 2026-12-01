#!/usr/bin/env node
/*
 * clean.js - prune regenerable debris from the repo.
 *
 * Written 2026-10-19 after a manual cleanup recovered ~1.1 GB. The debris is
 * not a one-off: .playwright-mcp/ alone regrew to 312 MB of browser snapshots
 * in under three months, because every browser_snapshot writes a page-*.yml and
 * every session writes a console-*.log.
 *
 * DRY RUN BY DEFAULT.  node clean.js           # report only
 *                      node clean.js --write    # actually delete
 *                      node clean.js --write --archive-days 60
 *
 * ---------------------------------------------------------------------------
 * THE DANGEROUS PART, AND WHY THIS FILE EXISTS
 * ---------------------------------------------------------------------------
 * .playwright-mcp/ is gitignored, so ANYTHING deleted from it is gone for good
 * - there is no git history to restore from. It is almost entirely debris, BUT
 * it also holds the form-filling helpers built by fillers/build.js and any you
 * hand-wrote (wd-work-history.js, ...). A naive `rm -rf .playwright-mcp`
 * destroys the hand-written ones silently.
 *
 * So: this script deletes NON-.js files from that directory and never a .js.
 * If you add a helper there, give it a .js extension and it survives.
 *
 * Likewise these are NEVER touched, and must stay that way:
 *   secrets/                 gitignored credentials
 *   autoapply/credentials.json  portal logins, gitignored
 *   autoapply/*.log          monitor.log + health.log: the scheduled tasks' only
 *                            history, gitignored, and healthcheck's scan:recent
 *                            reads monitor.log - deleting it fails that check
 *   node_modules/ .git/
 *   any folder named in AUTOAPPLY_CLEAN_SKIP (comma-separated folder names) -
 *   use it for your own unrelated work kept in this folder (a website repo,
 *   design drafts) so it is never walked.
 *
 * If the user has said to KEEP something this would delete, add its folder to
 * AUTOAPPLY_CLEAN_SKIP rather than re-proposing the deletion each session.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const WRITE = process.argv.includes('--write');
const argDays = process.argv.indexOf('--archive-days');
const ARCHIVE_DAYS = argDays > -1 ? Number(process.argv[argDays + 1]) : 30;

let freed = 0;
let count = 0;
const lines = [];

function sizeOf(p) {
  try { return fs.statSync(p).size; } catch { return 0; }
}

function kill(p, why) {
  const s = sizeOf(p);
  freed += s;
  count++;
  if (WRITE) {
    try { fs.unlinkSync(p); } catch (e) { lines.push(`  FAILED ${p}: ${e.message}`); return; }
  }
  if (count <= 8) lines.push(`  ${(s / 1024).toFixed(0).padStart(7)} KB  ${path.relative(ROOT, p)}  (${why})`);
}

function walk(dir, fn) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, fn);
    else fn(p, e.name);
  }
}

console.log(WRITE ? 'clean.js - DELETING' : 'clean.js - DRY RUN (pass --write to delete)');
console.log('');

// 1. .playwright-mcp: everything except the hand-written .js helpers.
const PW = path.join(ROOT, '.playwright-mcp');
const keptJs = [];
walk(PW, (p, name) => {
  if (name.endsWith('.js')) { keptJs.push(name); return; }
  kill(p, 'browser debris');
});

// 2. Consumed scan records older than ARCHIVE_DAYS. ingest.js moves a file here
//    only once it has been read into state.json, so these are already applied.
const ARCHIVE = path.join(__dirname, 'inbox', 'archive');
const cutoff = Date.now() - ARCHIVE_DAYS * 86400e3;
walk(ARCHIVE, (p) => {
  try { if (fs.statSync(p).mtimeMs < cutoff) kill(p, `archive >${ARCHIVE_DAYS}d`); } catch {}
});

// 3. Regenerated logs, anywhere but the dirs we never touch.
//    .playwright-mcp is skipped because step 1 already took its logs; walking it
//    again counted 53 files twice and, with --write, failed each second unlink.
//    The autoapply/ root logs are NOT regenerated - they are the scheduled
//    tasks' history (2026-10-24: this loop was deleting monitor.log and
//    health.log, which are gitignored and cannot be recovered).
const SKIP = ['node_modules', '.git', 'secrets', '.playwright-mcp',
  ...String(process.env.AUTOAPPLY_CLEAN_SKIP || '').split(',').map(s => s.trim()).filter(Boolean)];
const keptLogs = [];
(function logs(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (SKIP.includes(e.name)) continue;
      // 2026-11-23 audit: on macOS/Linux, a Windows-style --user-data-dir in .mcp.json
      // becomes a literal repo-root folder whose NAME is that whole Windows path (drive letter, AppData, ms-playwright-mcp).
      // They ARE the live browser profiles (portal sessions); Chrome's LevelDB keeps
      // *.log files inside them, and deleting those corrupts the profile.
      if (/^[A-Za-z]:\\/.test(e.name) || e.name.includes('ms-playwright-mcp') || /^mcp-chrome-|^profile-resume$/.test(e.name)) continue;
      logs(path.join(dir, e.name));
    } else if (e.name.endsWith('.log')) {
      if (path.relative(dir, __dirname) === '') { keptLogs.push(e.name); continue; }
      kill(path.join(dir, e.name), 'regenerated log');
    }
  }
})(ROOT);

lines.forEach((l) => console.log(l));
if (count > 8) console.log(`  ... and ${count - 8} more`);
console.log('');
console.log(`${count} file(s), ${(freed / 1048576).toFixed(1)} MB ${WRITE ? 'freed' : 'would be freed'}`);
console.log(`kept ${keptJs.length} helper script(s) in .playwright-mcp: ${keptJs.join(', ') || '(none)'}`);
console.log(`kept ${keptLogs.length} scheduled-task log(s) in autoapply/: ${keptLogs.join(', ') || '(none)'}`);
if (!WRITE && count) console.log('\nre-run with --write to delete.');
