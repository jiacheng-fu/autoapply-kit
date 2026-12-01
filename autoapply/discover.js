/* Direct-from-source job discovery.
 *
 * The community repos lag and miss postings entirely (one Full-Stack SWE req
 * was found only by following a cross-link). These are the ATS vendors' own
 * public JSON endpoints, so they see a posting the moment it goes live rather
 * than when a volunteer adds a row to a GitHub table.
 *
 *   node discover.js              sweep every board in companies.json
 *   node discover.js --merge      also write new hits into state.json
 *   node discover.js --json       print rows on stdout, write nothing (scan.js)
 *   node discover.js --all-feeds  ignore the fields check for this run
 *   node discover.js --help       this text
 *
 * The boards come from companies.json ({ name, ats, slug, host?, site?, fields,
 * enabled? }). A board whose `fields` share nothing with profile.json >
 * targetRoles is skipped (counted in one line), and each ATS type can be
 * switched off in sources.json (discover:greenhouse, discover:workday, ...).
 * probe-slug.js / bulk-probe.js find the ATS slug for a new company.
 *
 * NOT included, deliberately:
 *   LinkedIn - returns HTTP 999 to automated requests; scraping while signed in
 *              risks the account. Use LinkedIn job-alert EMAILS instead and read
 *              them from Gmail (see the note at the bottom).
 *   Indeed   - behind Cloudflare, public jobs API discontinued. Same email route.
 */

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  const src = require('fs').readFileSync(__filename, 'utf8');
  console.log(src.slice(0, src.indexOf('*/') + 2));
  process.exit(0);
}

// In --json mode every human-readable line must go to stderr, or it lands in
// the middle of the JSON payload on stdout and the caller cannot parse it.
const JSON_MODE = process.argv.includes('--json');
if (JSON_MODE) console.log = (...a) => console.error(...a);

const https = require('https');
const fs = require('fs');
const path = require('path');
const { FOREIGN, US_STATES, US_WORDS } = require('./preflight.js');
const { norm } = require('./dedupe.js');
const { localDate } = require('./local-date.js');
const feeds = require('./feeds.js');
const { term } = feeds;

// ---------------------------------------------------------------------------
// Company boards: companies.json. ATS types: sources.json (discover:<ats>).
// ---------------------------------------------------------------------------
const ATS_TYPES = ['greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workday'];
const ENABLED_ATS = new Set(ATS_TYPES.filter(a => feeds.feedEnabled('discover:' + a)));
const { run: BOARDS, skipped: SKIPPED } = feeds.companies();
const boardsOf = ats => ENABLED_ATS.has(ats) ? BOARDS.filter(c => c.ats === ats) : [];
const GREENHOUSE = boardsOf('greenhouse');
const LEVER = boardsOf('lever');
const ASHBY = boardsOf('ashby');
const SMARTRECRUITERS = boardsOf('smartrecruiters');
const WORKDAY = boardsOf('workday');
const unknownAts = BOARDS.filter(c => !ATS_TYPES.includes(c.ats));
if (unknownAts.length) console.error(`  !! companies.json: unsupported ats on ${unknownAts.map(c => `${c.name || c.slug} (${c.ats})`).join(', ')} - supported: ${ATS_TYPES.join(', ')}`);
if (SKIPPED.fields || SKIPPED.disabled) {
  console.error(`  [skip] companies.json: ${SKIPPED.fields} board(s) outside your fields [${feeds.userFields().join(', ')}], ${SKIPPED.disabled} disabled` +
    (SKIPPED.fields ? ' (--all-feeds to sweep them anyway)' : ''));
}
const WORKDAY_SEARCH = feeds.fillUrl(feeds.feedOptions('discover:workday').searchText || 'intern {YEAR}');

// ---------------------------------------------------------------------------
// "Early career" / "new grad" added 2026-08-09: big tech uses those words for
// student roles (some call it that instead of intern). That was a hole: Roblox
// lists "[2027] Software Engineer, Early Career" and NONE of the four scanners
// matched it, so it was dropped at the source and could never reach the queue
// no matter how good the downstream filters were.
// EVERY alternative needs BOTH boundaries. `co-?op` was unanchored and so
// matched "Coop" inside **Coop**erative: OpenAI's "Software Engineer,
// Cooperative AI" and "Software Engineer, Backend (Cooperative AI)" - full-time
// $266K-$455K senior reqs - were pulled into the queue on 2026-08-08 and sat
// there as applyable rows until 2026-09-07. Likewise a bare leading `intern`
// matches "wINTERNship", the affinity-program title triage.js exists to kill.
// The sibling scanners (bulk-probe.js, probe-slug.js, adjacent.js) already
// wrap their whole group in \b(...)\b and were never affected.
// The `s?` on each is not decoration: anchoring alone would have made this
// STRICTER than before and started dropping real reqs, because a trailing \b
// after "intern" rejects "Software Engineering INTERNS" and a \b after
// "grad(uate)" rejects "NEW GRADUATES". Both spellings are common in real
// titles, and the old unanchored pattern missed the first of those too.
const INTERN = /\bintern(ship)?s?\b|\bco-?ops?\b|\bsummer analysts?\b|\bearly[\s-]?careers?\b|\bnew[\s-]?grad(uate)?s?\b|\buniversity[\s-]?grad(uate)?s?\b|\bcampus[\s-]?hires?\b|\bgraduate[\s-]?programs?\b|\bemerging[\s-]?talent\b/i;
// 2026-10-24: was an unanchored substring list with no US rescue, so "india"
// dropped Indianapolis/Indiana, and dublin/vancouver/canada dropped Dublin OH,
// Vancouver WA and multi-location rows like "Canada; Santa Clara, CA". Now
// preflight's word-bounded FOREIGN, and a row is dropped only when it has a
// foreign signal AND no US one - the same rule as repos.js.
// Two refinements, both from that day's live data: UK/Armenia are absent from
// preflight's list (12 NVIDIA rows read "UK Bristol"/"Armenia Yerevan"), and a
// state code rescues only in "City, ST" position - a bare US_STATES match read
// Snowflake's "DE-Berlin-Trion Building" (DE = Germany) as Delaware.
const FOREIGN_X = new RegExp(FOREIGN.source + '|\\b(uk|armenia|yerevan)\\b', 'i');
const US_ST_AFTER_COMMA = new RegExp(',\\s*' + US_STATES.source + '(?=\\s*($|[,;|()]|\\d{5}))');
const isUS = loc => US_WORDS.test(loc) || US_ST_AFTER_COMMA.test(loc);
const nonUS = loc => FOREIGN_X.test(loc) && !isUS(loc);

// 2026-10-24: get() used to resolve null on ANY failure and every loop just
// `continue`d, so whole boards vanished without a trace (andurilindustries read
// 0 rows, then 59 five minutes later; another board was HTTP 422 on every run).
// Now a non-2xx or unparseable reply is a failure, 5xx/429/timeouts/network
// errors are retried once, and a board that still fails lands in FAILED, which
// is printed as "FAILED BOARDS:" on stderr at the end of every run.
const FAILED = [];
function get1(url, opts) {
  return new Promise(resolve => {
    const req = https.request(url, {
      method: opts.method || 'GET',
      headers: Object.assign({ 'User-Agent': 'node', 'Accept': 'application/json' }, opts.headers || {}),
      timeout: 20000
    }, res => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', c => b += c);
      res.on('end', () => {
        const st = res.statusCode;
        if (st < 200 || st >= 300) return resolve({ why: 'HTTP ' + st, retry: st >= 500 || st === 429 });
        try { resolve({ data: JSON.parse(b) }); } catch (e) { resolve({ why: 'reply was not JSON' }); }
      });
    });
    req.on('error', e => resolve({ why: e.code || e.message, retry: true }));
    req.on('timeout', () => { resolve({ why: 'timeout', retry: true }); req.destroy(); });
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

// opts.board labels the failure; opts.ok(data) says whether the reply has the
// shape the caller needs (a 200 with no job list is a failure, not a zero).
async function get(url, opts = {}) {
  let r = await get1(url, opts);
  if (r.retry) { await new Promise(s => setTimeout(s, 2000)); r = await get1(url, opts); }
  if (!r.why && opts.ok && !opts.ok(r.data)) r = { why: 'reply had no job list' };
  if (r.why) { if (opts.board) FAILED.push(`${opts.board} (${r.why})`); return null; }
  return r.data;
}

const hits = [];
const seenUrls = new Set();
const add = (company, title, location, url, source) => {
  if (!INTERN.test(title)) return;
  if (nonUS(location || '')) return;
  // URL-first dedupe within the sweep (2026-10-24): Workday paging can hand
  // back the same posting twice.
  const u = norm(url);
  if (u && seenUrls.has(u)) return;
  if (u) seenUrls.add(u);
  hits.push({ company, title: title.trim(), location: (location || '').trim(), url, source });
};
const nameOf = c => c.name || c.slug;

// 2026-10-24: URL first, then key. Keying on company+title alone skipped a
// DIFFERENT req that shares a title (same family as ingest's bug). A key that
// is already held by a different URL gets that URL's job id appended instead.
const baseKey = h => h.company.toLowerCase() + '|' +
  h.title.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const jobIdOf = url => {
  const n = norm(url);
  const q = n.match(/[?&][a-z_]*id=([^&]+)/);
  return q ? q[1] : (n.split('?')[0].split('/').filter(Boolean).pop() || n);
};
// key -> Set of normalised URLs already filed under it
function keyOwners(items) {
  const owners = new Map();
  for (const [k, it] of Object.entries(items || {})) {
    owners.set(k, new Set([norm(it.url), norm(it.atsUrl)].filter(Boolean)));
  }
  return owners;
}
function keyFor(h, owners) {
  const k = baseKey(h), u = norm(h.url);
  const held = owners.get(k);
  const key = (!held || held.has(u)) ? k : k + '|' + jobIdOf(h.url);
  if (!owners.has(key)) owners.set(key, new Set());
  owners.get(key).add(u);
  return key;
}

// The row shape every channel emits. A title naming the target year is taken
// as the target term (confirmed); anything else is left for term-check.js.
const rowOf = (h, key, today) => ({
  key, company: h.company, title: h.title, url: h.url, ats: h.source,
  locations: h.location, terms: term.YEAR_RE.test(h.title) ? term.label : '',
  confidence: term.YEAR_RE.test(h.title) ? 'confirmed' : 'unconfirmed',
  source: 'discover.js direct API', firstSeen: today,
  status: 'new', statusChanged: today, notes: ''
});

(async () => {
  // --- Greenhouse: whole board as JSON --------------------------------------
  for (const c of GREENHOUSE) {
    const d = await get(`https://boards-api.greenhouse.io/v1/boards/${c.slug}/jobs`, { board: 'greenhouse:' + c.slug, ok: d => d && Array.isArray(d.jobs) });
    if (!d) continue;
    for (const j of d.jobs) add(nameOf(c), j.title || '', (j.location || {}).name || '', j.absolute_url, 'greenhouse');
  }

  // --- Lever ----------------------------------------------------------------
  for (const c of LEVER) {
    const d = await get(`https://api.lever.co/v0/postings/${c.slug}?mode=json`, { board: 'lever:' + c.slug, ok: Array.isArray });
    if (!d) continue;
    for (const j of d) add(nameOf(c), j.text || '', (j.categories || {}).location || '', j.hostedUrl, 'lever');
  }

  // --- Ashby ----------------------------------------------------------------
  for (const c of ASHBY) {
    const d = await get(`https://api.ashbyhq.com/posting-api/job-board/${c.slug}`, { board: 'ashby:' + c.slug, ok: d => d && Array.isArray(d.jobs) });
    if (!d) continue;
    for (const j of d.jobs) add(nameOf(c), j.title || '', j.location || '', j.jobUrl || j.applyUrl, 'ashby');
  }

  // --- SmartRecruiters: public postings API, 100 per page -------------------
  // Same endpoint adjacent.js reads. `totalFound` bounds the paging; capped at
  // 300 like Workday.
  for (const c of SMARTRECRUITERS) {
    let total = Infinity;
    for (let offset = 0; offset < Math.min(total, 300); offset += 100) {
      const d = await get(`https://api.smartrecruiters.com/v1/companies/${c.slug}/postings?limit=100&offset=${offset}`,
        { board: 'smartrecruiters:' + c.slug + (offset ? ` page@${offset}` : ''), ok: d => d && Array.isArray(d.content) });
      if (!d) break;
      if (offset === 0) total = Number(d.totalFound) || 0;
      for (const j of d.content) {
        const loc = [j.location && j.location.city, j.location && j.location.region, j.location && j.location.country].filter(Boolean).join(', ');
        add(nameOf(c), j.name || '', loc, `https://jobs.smartrecruiters.com/${c.slug}/${j.id}`, 'smartrecruiters');
      }
      if (d.content.length < 100) break;
    }
  }

  // --- Workday: CXS search endpoint ----------------------------------------
  // Paged 2026-10-24. Reading only limit:20/offset:0 meant NVIDIA (193 matches,
  // the first 20 all China/Taiwan/Germany) gave 0 rows on every run, and
  // Salesforce read 20 of 36. Workday reports `total` on the FIRST page only
  // (later pages say 0), and an offset past the end wraps back to page 1, so
  // the loop is bounded by page one's total. Capped at 300 per board.
  const WD_CAP = 300;
  for (const c of WORKDAY) {
    const { host, slug: tenant, site } = c;
    let total = Infinity;
    for (let offset = 0; offset < Math.min(total, WD_CAP); offset += 20) {
      const d = await get(`https://${host}/wday/cxs/${tenant}/${site}/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appliedFacets: {}, limit: 20, offset, searchText: WORKDAY_SEARCH }),
        board: 'workday:' + tenant + (offset ? ` page@${offset}` : ''),
        ok: d => d && Array.isArray(d.jobPostings)
      });
      if (!d) break;
      if (offset === 0) total = d.total || 0;
      for (const j of d.jobPostings) {
        // NOTE: locationsText can read "2 Locations" and hide a foreign one, so the
        // path is checked too - that is how a Salesforce "US" hit turned out to be Bangalore.
        // Only the path's LOCATION segment (/job/<location>/<title>_<id>) since
        // 2026-10-24: the title slug can carry a token like "CO" (Co-op) that the
        // US rescue in nonUS() would read as a state.
        const segs = String(j.externalPath || '').split('/');
        const primary = segs.length > 3 ? segs[2].replace(/-/g, ' ') : '';
        const loc = [j.locationsText || '', primary].filter(Boolean).join(' | ');
        add(nameOf(c), j.title || '', loc, `https://${host}/en-US/${site}${j.externalPath || ''}`, 'workday');
      }
      if (d.jobPostings.length < 20) break;
    }
    if (total > WD_CAP && total !== Infinity) console.log(`  workday:${tenant} has ${total} matches; read the first ${WD_CAP}`);
  }

  // report
  const byYear = hits.filter(h => term.YEAR_RE.test(h.title));
  console.log(`swept greenhouse=${GREENHOUSE.length} lever=${LEVER.length} ashby=${ASHBY.length} smartrecruiters=${SMARTRECRUITERS.length} workday=${WORKDAY.length}`);
  console.log(`internship postings found: ${hits.length}   explicitly ${term.year}: ${byYear.length}\n`);
  for (const h of hits.slice(0, 40)) {
    console.log(`  [${h.source}] ${h.company} - ${h.title.slice(0, 54)}`);
    console.log(`      ${h.location.slice(0, 40)}  ${h.url ? h.url.slice(0, 78) : ''}`);
  }
  // stderr in every mode: scan.js inherits stderr, and under --json stdout must
  // stay a bare array.
  console.error(`\nFAILED BOARDS: ${FAILED.length ? FAILED.length + '  ' + FAILED.join(', ') : 'none'}`);

  const STATE = path.join(__dirname, 'state.json');
  if (process.argv.includes('--merge')) {
    const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
    const today = localDate();
    const owners = keyOwners(s.items);
    const knownUrls = new Set([...owners.values()].flatMap(set => [...set]));
    let added = 0;
    for (const h of hits) {
      const u = norm(h.url);
      if (u && knownUrls.has(u)) continue;        // same posting, already tracked
      const key = keyFor(h, owners);
      if (s.items[key]) continue;
      s.items[key] = rowOf(h, key, today);
      if (u) knownUrls.add(u);
      added++;
    }
    fs.writeFileSync(STATE, JSON.stringify(s, null, 2));
    console.log(`\nmerged ${added} new item(s) into state.json`);
  }

  // --json: print findings as rows and write NOTHING. scan.js drops them into
  // the inbox and ingest.js merges them - see inbox.js for why scanners never
  // write state.json themselves.
  if (JSON_MODE) {
    const today = localDate();
    // state.json is READ (never written) so a same-title req gets a key that
    // ingest's key check will not mistake for the row already there.
    let items = {};
    try { items = JSON.parse(fs.readFileSync(STATE, 'utf8')).items || {}; } catch (e) { /* no state yet */ }
    const owners = keyOwners(items);
    const rows = hits.map(h => rowOf(h, keyFor(h, owners), today));
    process.stdout.write(JSON.stringify(rows));
  }
})();

/* LinkedIn and Indeed, the legitimate route
 * ----------------------------------------
 * Create job alerts on both sites for the searches you care about (e.g. "<your
 * field> intern <target season and year>"). They email new postings on a
 * schedule. Those emails land in Gmail, which Claude can already read, so the
 * postings can be parsed out and merged here with no scraping and no risk to
 * the LinkedIn account. The alert names the employer; probe-slug.js then finds
 * that employer's own board for companies.json. This also catches a hiring
 * manager posting a role directly, which never reaches the community repos.
 */
