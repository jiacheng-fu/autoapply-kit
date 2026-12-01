/* Fold the scanners' inbox files into state.json (scan.js runs this after every scan).
 *
 *   node ingest.js           merge inbox -> state.json, archive the files
 *   node ingest.js --no-git  never touch git, even when AUTOAPPLY_GIT_SYNC=1
 *
 * GIT SYNC is OFF by default. With AUTOAPPLY_GIT_SYNC=1 it pulls first and then
 * commits + pushes state.json and the inbox - only for a PRIVATE repo that
 * tracks state.json (it is gitignored in this kit).
 *
 * ingest.js is the only path by which scan results reach state.json. Scanners
 * only ever add files under inbox/, so a pull can never conflict.
 *
 * Merging is idempotent: rows are keyed exactly as state.json keys them, and an
 * existing key is skipped. Re-running after a half-finished run is safe, and a
 * row you already marked submitted can never be resurrected as 'new'.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { ROOT, STATE, hostId } = require('./paths.js');
const { pending, archive } = require('./inbox.js');
const { norm } = require('./dedupe.js');

const GIT = process.env.AUTOAPPLY_GIT_SYNC === '1' && !process.argv.includes('--no-git');
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', timeout: 120000 }).trim();

const hostOf = u => { try { return new URL(u).host.toLowerCase(); } catch { return ''; } };

// A stable per-req id read out of a posting URL, used to give a second req that
// shares a company+title key a key of its own. In order: an id query param that
// norm() kept (gh_jid, jobid...), the Workday req id after the last '_', a UUID
// (Lever/Ashby/dreamworkhq), the longest digit run that is not a bare year (so
// Amazon's /jobs/1234567/...-summer-2027-usa yields the req, not "2027"), and
// last a short hash of the normalised URL - Jobvite's /job/oAVOAfwD has no
// digits, but the hash is still identical on every scan.
function jobIdOf(u) {
  const n = norm(u);
  if (!n) return '';
  const q = n.match(/[?&](?:gh_jid|jobid|job_id|id|reqid|req_id|jid)=([^&]+)/);
  if (q) return q[1];
  const segs = n.split('?')[0].split('/').slice(1);
  if (/\.myworkdayjobs\.com$/.test(hostOf(u)) && segs.length) {
    const last = segs[segs.length - 1];
    // same reposting-suffix rule as norm(): R26-8321-2 is R26-8321
    return last.slice(last.lastIndexOf('_') + 1).replace(/(\d)-\d{1,2}$/, '$1');
  }
  const uuid = segs.find(g => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(g));
  if (uuid) return uuid;
  const runs = (segs.join('/').match(/\d{4,}/g) || []).filter(r => !/^(19|20)\d\d$/.test(r));
  const best = runs.reduce((a, r) => (r.length >= a.length ? r : a), '');
  return best || crypto.createHash('sha1').update(n).digest('hex').slice(0, 8);
}

/* Fold one scan row into `s`; returns what happened to it.
 *
 * The URL is checked BEFORE the key (2026-10-24). Key-first dropped every
 * DIFFERENT req that shared a company+title: the 10-24 scan discarded 952 URLs
 * found nowhere in state.json as "dup-by-key" - sibling reqs at AMD, Cloudflare,
 * Stripe, Waymo and Scale AI that differ only by job id, each hidden behind the
 * first one to take the key.
 *
 * A key collision becomes a NEW row under `key|<job id>` only when the URL is on
 * the same host as the row holding the key (or its resolved atsUrl) AND carries
 * a different job id - the same board, demonstrably another req. Cross-host
 * collisions stay dup-by-key: of the 509 in that scan, 491 were a dreamworkhq/
 * simplify copy that cannot be told apart from the req it mirrors, and most of
 * the other 18 were one req on two hosts (a gh_jid on both greenhouse and the
 * company's own careers site; a JR- req on Workday and on the company's site).
 * Same host + same id is one req in two URL shapes (Workday R26-1234 vs
 * R26-1234-2; iCIMS /jobs/5018/<slug> vs /jobs/5018/job). */
function mergeRow(s, row, knownUrls) {
  if (!row || !row.key || !row.url) return 'malformed';
  const u = norm(row.url);
  if (u && knownUrls.has(u)) return 'dupUrl';
  const holder = s.items[row.key];
  let key = row.key;
  if (holder) {
    const theirs = [holder.url, holder.atsUrl].filter(Boolean);
    if (!theirs.map(hostOf).includes(hostOf(row.url))) return 'dupKeyHost';
    const id = jobIdOf(row.url);
    if (!id || theirs.map(jobIdOf).includes(id)) return 'dupKey';
    key = `${row.key}|${id}`;
    if (s.items[key]) return 'dupKey';
    row = { ...row, key };   // company and title stay exactly as scanned
  }
  s.items[key] = row;
  if (u) knownUrls.add(u);
  return holder ? 'disambiguated' : 'added';
}

// Every URL already known, in normalised form. A repo and an ATS feed describe
// the same posting with different keys, so key-only dedupe is not enough - that
// is the whole reason dedupe.js exists. atsUrl too (2026-10-24), as dedupe.js
// does: an aggregator row's resolved ATS link IS that req.
const knownUrlsOf = s => new Set(Object.values(s.items).flatMap(i => [norm(i.url), norm(i.atsUrl)]).filter(Boolean));

function main() {
  if (GIT) {
    try { git('pull', '--rebase'); console.log('pulled.'); }
    catch (e) { console.error('pull failed: ' + String(e.message).split('\n')[0]); }
  } else {
    console.log('git sync off (set AUTOAPPLY_GIT_SYNC=1 to pull/commit/push state.json + inbox).');
  }

  // healthcheck.js writes health.json. Ingest is a moment someone is actually
  // reading the terminal, so a failing or stale check is repeated here.
  try {
    const h = JSON.parse(fs.readFileSync(path.join(__dirname, 'health.json'), 'utf8'));
    const ageH = (Date.now() - new Date(h.at).getTime()) / 3.6e6;
    if (!h.ok) {
      console.error(`\n!! HEALTH FAILING (${h.at}): ${h.failed.join(', ')}`);
      for (const c of h.checks.filter(c => !c.ok)) console.error(`   ${c.name}: ${c.detail}`);
      console.error('');
    } else if (ageH > 14) {
      console.error(`\n!! HEALTHCHECK SILENT for ${ageH.toFixed(0)}h (last health ${h.at}).`);
      console.error('   The machine running the scheduled scan may be off, asleep, or logged out. Scans may not be running.\n');
    } else {
      console.log(`health: ok (${ageH.toFixed(1)}h ago)`);
    }
  } catch { /* no health.json yet - not an error */ }

  const files = pending();
  if (!files.length) { console.log('inbox empty - nothing to ingest.'); process.exit(0); }

  const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const knownUrls = knownUrlsOf(s);

  const c = { added: 0, disambiguated: 0, dupKey: 0, dupKeyHost: 0, dupUrl: 0, malformed: 0 };
  let consumed = 0;
  for (const f of files) {
    let payload;
    try { payload = JSON.parse(fs.readFileSync(f, 'utf8')); }
    catch { console.error('  unreadable, left in place: ' + path.basename(f)); continue; }

    for (const row of payload.rows || []) {
      const r = mergeRow(s, row, knownUrls);
      c[r]++;
      // Say it out loud (2026-10-22): two hand-dropped rows had no `key`,
      // were skipped in silence, and the summary read "0 new" as if they were dups.
      if (r === 'malformed') console.error(`  !! DROPPED row with no ${!row ? 'body' : !row.key ? 'key' : 'url'}: ${row && (row.company + ' :: ' + row.title)}`);
    }
    archive(f);
    consumed++;
    console.log(`  ingested ${path.basename(f)} (${(payload.rows || []).length} row(s), from ${payload.host || '?'})`);
  }

  const added = c.added + c.disambiguated;
  s.lastIngest = { at: new Date().toISOString(), host: hostId(), added, files: consumed };
  fs.writeFileSync(STATE, JSON.stringify(s, null, 2));

  console.log(`\n${consumed} file(s) ingested: ${added} new (${c.disambiguated} a second req under a taken company+title, keyed key|<job id>), ` +
    `${c.dupKey + c.dupKeyHost} dup-by-key (${c.dupKeyHost} on another host - probable aggregator/mirror copy), ${c.dupUrl} dup-by-url` +
    (c.malformed ? `, ${c.malformed} MALFORMED (dropped)` : ''));

  if (added) {
    console.log('\nNext: node triage.js --write && node cs-filter.js --write && node queue-rank.js --write');
  }

  if (GIT) {
    try {
      git('add', '--', 'autoapply/state.json', 'autoapply/inbox');
      const staged = git('diff', '--cached', '--name-only');
      if (staged) {
        git('commit', '-m', `ingest on ${hostId()}: +${added} row(s) from ${consumed} scan file(s)`);
        git('push');
        console.log('pushed.');
      }
    } catch (e) {
      console.error('git step failed: ' + String(e.message).split('\n')[0]);
    }
  }
}

// Guarded (2026-10-24) so the merge can be replayed against a copy of state:
// a bare require() used to pull, ingest the live inbox and push.
if (require.main === module) main();

module.exports = { mergeRow, jobIdOf, knownUrlsOf };
