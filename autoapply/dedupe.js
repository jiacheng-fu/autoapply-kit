/* URL-level duplicate guard.
 *
 * The same posting arrives under different keys because the community repos use
 * the display name ("PDT Partners") while discover.js uses the ATS slug
 * ("pdtpartners"), and the titles differ too ("Software Engineer Intern" vs
 * "Summer 2027 Software Engineering Intern"). Key-based dedupe cannot catch that.
 * The apply URL can.
 *
 * Missing that match nearly caused a second application to one req.
 *
 *   node dedupe.js          report only
 *   node dedupe.js --write  mark duplicates of an already-actioned row
 */

const fs = require('fs');
const path = require('path');
// AUTOAPPLY_STATE (2026-11-23): lets a test run point at a COPY of state.json; the default is unchanged.
const STATE = process.env.AUTOAPPLY_STATE || path.join(__dirname, 'state.json');

// Strip tracking params and trailing slashes so the same job compares equal.
//
// KEEP job-identifying query params. Databricks puts the whole job id in
// ?gh_jid=, so blanket-stripping the query string collapsed two unrelated
// postings (a PhD research role and a PM role) into one "duplicate".
// rid + org: Taleo Business Edition (phf.tbe.taleo.net/.../viewRequisition?org=COSTCO&cws=41&rid=10994)
// identifies a req ONLY by query params, so without them every TBE posting collapsed into one
// identity - found 2026-11-03 when one TBE req's follow-up landed on another req's row.
// career_job_req_id + company, token (2026-11-23): SAP SuccessFactors (career4.successfactors.com/career?company=X&career_job_req_id=N)
// and the Greenhouse embed (boards.greenhouse.io/embed/job_app?for=X&token=N) also identify a req only by query params, so every
// SF posting on one host and every embed posting collapsed into one identity - ~37 different jobs were marked duplicate of each other.
// `for` (the embed's board) is deliberately NOT added: a Greenhouse token is a global job id, and some embed URLs omit `for`.
// opportunityid (2026-11-23): UKG/UltiPro (recruiting*.ultipro.com, *.rec.pro.ukg.net) names a job ONLY by
// ?opportunityId=<uuid> on a board-wide .../OpportunityDetail path, so every posting on one board was one
// identity - a 'Software Engineering Intern' became a duplicate of an 'Audio Systems Engineer Intern' on the
// same board, a 'Cyber Security Intern' of a 'Capital Project Analyst Intern'. Found by grouping every state URL
// by norm() and listing query params whose values differ inside a group: opportunityid was the only one.
const ID_PARAMS = ['gh_jid', 'jobid', 'job_id', 'id', 'reqid', 'req_id', 'jid', 'lever-source', 'rid', 'org', 'career_job_req_id', 'company', 'token', 'opportunityid'];

// Host aliases: the same Greenhouse board is reachable at both boards.greenhouse.io
// and job-boards.greenhouse.io. discover.js records one, the apply page uses the
// other, so mark.js could not find the row it had just submitted.
const HOST_ALIAS = { 'boards.greenhouse.io': 'job-boards.greenhouse.io' };

const norm = u => {
  if (!u) return '';
  try {
    const p = new URL(u);
    const host = HOST_ALIAS[p.host.toLowerCase()] || p.host.toLowerCase();
    // gh_jid duplicates the path id on Greenhouse, so drop it once the path has one
    const pathHasId = /\/jobs\/\d+/.test(p.pathname);
    // Param names are matched case-insensitively: IBM writes ?jobId=123456
    // (camelCase), and searchParams.get('jobid') misses it - which collapsed
    // all 43 IBM JobDetail URLs into ONE identity on 2026-08-24, so a single
    // resume-for.js stamp landed on 43 rows and mark.js would have marked
    // every IBM req submitted at once.
    const lcParams = {};
    p.searchParams.forEach((v, k) => { if (!(k.toLowerCase() in lcParams)) lcParams[k.toLowerCase()] = v; });
    const ids = ID_PARAMS
      .map(k => {
        if (pathHasId && k === 'gh_jid') return null;
        // 2026-11-23: an embed URL may or may not repeat its token as gh_jid - same job, one identity.
        if (k === 'gh_jid' && lcParams.token && lcParams.token === lcParams.gh_jid) return null;
        const v = lcParams[k]; return v ? `${k}=${v}` : null;
      })
      .filter(Boolean).sort().join('&');
    let pathname = p.pathname;
    // SmartRecruiters (and others) append a human-readable slug to the numeric
    // req id: .../SomeCompany/744000000000000 is the SAME posting as
    // .../SomeCompany/744000000000000-summer-2027-software-engineering-internship.
    // Without this, the queue offered a second application to a req already
    // submitted and acknowledged. Keep only the numeric id.
    pathname = pathname.replace(/\/(\d{6,})-[a-z0-9-]+$/i, '/$1');
    // Apple, 2026-08-10. Their URLs come in two shapes for the SAME req:
    //   /details/200000000/software-undergrad-engineering-internships
    //   /details/200000000-3810/software-undergrad-engineering-internship
    // The -3810 is a locale/site suffix on the REQ ID itself, not part of it, so
    // the rule above (which only strips a slug AFTER the id) left them looking
    // like two different jobs, and an already-submitted req came back as new.
    // Strip a short numeric suffix from the id.
    pathname = pathname.replace(/\/(\d{6,})-\d{1,5}(?=\/|$)/, '/$1');
    // ...and on jobs.apple.com the trailing slug is decorative AND unstable -
    // the same req appeared as both ".../internships" and ".../internship".
    // The numeric req id is the identity there, so drop everything after it.
    if (/(^|\.)jobs\.apple\.com$/i.test(host)) {
      pathname = pathname.replace(/(\/details\/\d{6,})(\/.*)?$/i, '$1');
    }
    // Workday, 2026-10-19. Within one tenant the REQ ID is the identity; the
    // locale (/en-US/), the site name ("AcmeCareers" vs "acmecareers", or
    // Expedia's "private" vs "search"), the location slug ("San-Jose-California"
    // vs "San-Jose%2C-California") and a reposting suffix (R123456-1 vs R123456,
    // which Candidate Home displays as one req) all vary. Two reqs each sat in
    // the queue twice as 'new' after being actioned, one URL shape apart.
    // Collapse to tenant + req id.
    if (/\.myworkdayjobs\.com$/i.test(host)) {
      const segs = pathname.split('/').filter(Boolean);
      for (let i = segs.length - 1; i >= 0; i--) {
        const m = segs[i].match(/_([A-Za-z]*-?\d+)(?:-\d{1,2})?$/);
        if (m) return `${host}/job/${m[1]}`.toLowerCase();
      }
    }
    const base = (host + pathname).replace(/\/(apply|application)\/?$/, '').replace(/\/+$/, '');
    return (base + (ids ? '?' + ids : '')).toLowerCase();
  } catch (e) { return String(u).split('?')[0].replace(/\/+$/, '').toLowerCase(); }
};

const RANK = { submitted: 4, opened: 3, skipped: 2, dead: 1, duplicate: 0, new: 0 };

// Guarded: mark.js imports norm() from here, and without this the whole report
// ran (and could have written state) on every require.
function run(write) {
  const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const byUrl = new Map();
  // A row is indexed under its own URL AND under the real ATS URL that
  // resolve-aggregators.js found behind an aggregator link, so a dreamworkhq
  // copy collides with the Greenhouse/Workday row it points at. (2026-10-19: a
  // submitted req came back weeks later as "one question from done" under its
  // aggregator URL.)
  for (const k of Object.keys(s.items)) {
    const it = s.items[k];
    const keys = new Set([norm(it.url), norm(it.atsUrl)].filter(Boolean));
    for (const u of keys) {
      if (!byUrl.has(u)) byUrl.set(u, []);
      byUrl.get(u).push(it);
    }
  }

  // Hand-vetted rows (manual source or a follow-up) are never auto-marked (2026-11-23), as in cs-filter/triage since 10-20.
  const vetted = require('./vetted.js').isVetted; // 2026-11-23: shared; honours mark.js vettedBy
  let marked = 0, groups = 0, spared = 0;
  for (const [u, rows] of byUrl) {
    if (rows.length < 2) continue;
    groups++;
    // keep the row with the most advanced status; everything else is a duplicate
    // On a tie, keep the direct ATS row over an aggregator copy of it.
    rows.sort((a, b) => (RANK[b.status] || 0) - (RANK[a.status] || 0) || (a.atsUrl ? 1 : 0) - (b.atsUrl ? 1 : 0));
    const keep = rows[0];
    console.log(`\n${u}`);
    console.log(`  KEEP [${keep.status}] ${keep.company} :: ${keep.title.slice(0, 55)}`);
    for (const r of rows.slice(1)) {
      const hand = r.status === 'new' && vetted(r);
      console.log(`  DUP  [${r.status}] ${r.company} :: ${r.title.slice(0, 55)}${hand ? '  (hand-vetted - left alone)' : ''}`);
      if (hand) { spared++; continue; }
      if (write && r.status === 'new') {
        r.status = 'duplicate';
        r.statusChanged = keep.statusChanged || r.statusChanged;
        // PREPEND, never overwrite (2026-11-23): the old note can hold verbatim quotes - mark.js convention.
        const note = `Duplicate of "${keep.company} :: ${keep.title}" (same URL, status ${keep.status}).`;
        r.notes = note + (r.notes ? ' | previous note: ' + r.notes : '');
        marked++;
      }
    }
  }

  console.log(`\n${groups} duplicate URL group(s); ${marked} row(s) marked; ${spared} hand-vetted row(s) left alone.`);
  if (write) {
    fs.writeFileSync(STATE, JSON.stringify(s, null, 2));
    console.log('state.json written');
  } else {
    console.log('(report only - pass --write to apply)');
  }
}

if (require.main === module) run(process.argv.includes('--write'));

module.exports = { norm, run };
