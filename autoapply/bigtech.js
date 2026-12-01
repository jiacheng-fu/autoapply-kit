/* Big-tech watch for the target term (profile.json > logistics.targetSeason/Year).
 *
 *   node bigtech.js             check every portal, report what is open
 *   node bigtech.js --merge     add anything found into state.json
 *   node bigtech.js --all       also list postings already in state.json
 *   node bigtech.js --json      print NEW rows on stdout, write nothing (scan.js)
 *   node bigtech.js --all-feeds ignore the sources.json fields check for this run
 *
 * Each portal is a bigtech:<id> entry in sources.json: switch it off there, or
 * override its search with `query` / `queries` / `url`.
 *
 * ---------------------------------------------------------------------------
 * REWRITTEN 2026-08-05. The previous version reported "0 Summer 2027 postings"
 * on a day Microsoft had SIX live Summer 2027 intern reqs. Three separate bugs,
 * all worth remembering:
 *
 * 1. THE BIG ONE. isTarget() required /summer 2027/ to appear in the title or
 *    location. Big tech does not put the term in the title. The six live reqs
 *    were called "Software Engineer: Cloud & Distributed Backend Intern
 *    Opportunities for University Students, Redmond" - no term anywhere. So the
 *    filter rejected every real posting and the script reported a confident
 *    zero. A filter that silently excludes the thing you are looking for is
 *    worse than no filter, because it reads as evidence of absence.
 *
 *    Fixed by inverting the default. We now INCLUDE any US intern/co-op req
 *    unless the title explicitly names a wrong term. Postings that state the
 *    target term are marked CONFIRMED, the rest are marked LIKELY and still
 *    reported. The asymmetry justifies it: missing a Google req costs an
 *    entire recruiting cycle, a false positive costs thirty seconds.
 *
 * 2. Microsoft, Meta and Apple were kind:'manual', so they were never actually
 *    checked - the script just printed a URL and moved on, then counted zero.
 *    Microsoft migrated off jobs.careers.microsoft.com to
 *    apply.careers.microsoft.com (Eightfold) so the old link was dead anyway.
 *    Microsoft now has a real endpoint here. Note that its OTHER host,
 *    gcsservices.careers.microsoft.com, presents an *.azureedge.net cert and
 *    fails Node TLS verification - do not switch back to it.
 *
 * 3. No IBM at all.
 * ---------------------------------------------------------------------------
 */

const https = require('https');
const fs = require('fs');
const path = require('path');
const preflight = require('./preflight.js');
const { norm } = require('./dedupe.js');
const { localDate } = require('./local-date.js');
const { appliedIndex, findAppliedCopy } = require('./applied-copy.js');
const candidate = require('./candidate');
const feeds = require('./feeds.js');
const { term } = feeds;
const STATE = path.join(__dirname, 'state.json');

// --json (added 2026-10-19): emit NEW rows on stdout and write nothing, so
// scan.js can run this on the twice-daily schedule like discover/repos/monitor.
// Until then bigtech.js only ran when a session ran watch.js by hand, and
// Microsoft's team reqs open and close inside two weeks - two closed between
// sessions before anyone saw them.
const JSON_MODE = process.argv.includes('--json');
const log = JSON_MODE ? (...a) => console.error(...a) : (...a) => console.log(...a);

// Historical opening windows for the FOLLOWING summer, so we know when to look
// hard rather than refreshing pointlessly.
const WINDOWS = {
  Google:    'STEP + SWE Intern: typically opens Aug-Oct, closes fast. Apply within days.',
  Amazon:    'SDE Intern: opens ~Sep-Nov, rolling. Assessments (OA1/OA2) sent quickly.',
  Microsoft: 'Explore + SWE Intern: opens ~Aug-Oct.',
  Meta:      'SWE Intern: opens ~Aug-Sep.',
  Apple:     'Opens ~Sep-Dec, many separate reqs, rolling.',
  Nvidia:    'Opens ~Sep-Nov (Workday).',
  Tesla:     'Opens ~Aug-Oct.',
  IBM:       'Rolling, posts earlier than the others.'
};

// Early-career wording added 2026-08-09, same reason as the note in discover.js.
// 2026-10-24: `intern(ship)?\b` rejected "Internships" - NVIDIA's real US reqs
// are titled "NVIDIA 2027 Internships: Software Engineering" - and `co-?op\b`
// rejected "Co-ops". Both now take the plural and a leading \b, as discover.js.
const INTERN      = /\bintern(ship)?s?\b|\bco-?ops?\b|early[\s-]?career|new[\s-]?grad(uate)?|university[\s-]?grad(uate)?|campus[\s-]?hire|graduate[\s-]?program|emerging[\s-]?talent/i;
// Explicit wrong terms. Judged on TITLE ONLY - a target-term posting can
// legitimately mention the previous year in its body (deadlines, school year).
// Another season in any year, the target season in a past year, or a bare past
// year (2010 .. target year - 1).
const PAST_YEARS = term.yearsBefore(2010);
const WRONG_TERM  = new RegExp(`\\b(${term.OTHER})\\s*'?\\s*20\\d\\d|${term.SEASON}\\s*'?\\s*${PAST_YEARS}|\\b${PAST_YEARS}\\b`, 'i');
const CONFIRMED_TERM = new RegExp(`${term.SEASON}\\s*'?\\s*(${term.century})?${term.yy}|(${term.century})?${term.yy}\\s+${term.SEASON}`, 'i');
const CONFIRMED = 'CONFIRMED ' + term.year;
// 2026-10-24: was an unanchored substring list ("india" hit Indianapolis,
// "dublin" hit Dublin OH) with no US rescue, and its `bMEXb` had lost its
// backslashes so it never matched. Now preflight's word-bounded list plus the
// tokens it lacks (Amazon writes "Zapopan, Jalisco, MEX" and "Toronto, Ontario,
// CAN; NVIDIA "UK Bristol", "Armenia Yerevan"), and isUS() rescues a location
// that also names a US place. A state code counts only in "City, ST" position:
// a bare US_STATES match reads "DE-Berlin" (DE = Germany) as Delaware.
const FOREIGN = new RegExp(preflight.FOREIGN.source + '|\\b(costa rica|jalisco|zapopan|uk|armenia|yerevan|MEX|CAN|BRA|IND|GBR|DEU)\\b', 'i');
const US_ST_AFTER_COMMA = new RegExp(',\\s*' + preflight.US_STATES.source + '(?=\\s*($|[,;|()]|\\d{5}))');
const isUS = s => preflight.US_WORDS.test(s) || US_ST_AFTER_COMMA.test(s);
// Non-software roles, kept out of the queue for a software/data profile
// (feeds.softwareOnly). For any other field this gate is off and the portals'
// searches default to plain "intern"; cs-filter.js / triage.js decide scope.
const OFF_SCOPE = /\b(finance|financial|account(ant|ing)?|sales|marketing|recruit|hr|human resources|legal|communications|business development|consultant|consulting|supply chain|logistics|(?<!technical )program manager|designer|design|data cent(er|re) tech|mechanical|electrical|civil|chemical|accounting)\b/i;
// Positive US test. Used where the portal reports a bare country (IBM), because
// a blocklist can never enumerate every country and a miss means a foreign req
// reaches the queue. IBM's country field made every one of its intern roles
// look domestic until this was added - they were Belgium, Singapore, Taiwan,
// Canada, Mexico and Brazil.
const US_HINT = /united states|\bu\.?s\.?a?\b/i;

/* Returns null to reject, or a classification string.
 * requireUS: the portal reports a country, so demand an explicit US match
 * rather than merely failing to match the FOREIGN blocklist. */
function classify(title, location, requireUS) {
  const t = String(title || '');
  const loc = String(location || '');
  if (!INTERN.test(t)) return null;
  if (feeds.softwareOnly && OFF_SCOPE.test(t)) return null;
  // Rescue on the LOCATION only: titles carry tokens like "CO-OP" that
  // US_STATES would read as Colorado.
  if ((FOREIGN.test(loc) || FOREIGN.test(t)) && !isUS(loc)) return null;
  if (requireUS && !US_HINT.test(loc)) return null;
  if (CONFIRMED_TERM.test(t) || CONFIRMED_TERM.test(loc)) return CONFIRMED;
  if (WRONG_TERM.test(t)) return null;          // says a term, and it is not the target
  return 'LIKELY (term not stated)';             // the normal big-tech case
}

// 2026-10-24: a non-2xx reply is a failure too (a JSON error body used to parse
// as data), and 5xx/429/timeouts/network errors are retried once. The reason is
// kept in lastFail for the ENDPOINT FAILED line.
let lastFail = '';
function req1(url, opts) {
  return new Promise(resolve => {
    const r = https.request(url, {
      method: opts.method || 'GET',
      headers: Object.assign({
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Accept': 'application/json'
      }, opts.headers || {}),
      timeout: 25000
    }, res => {
      let b = ''; res.setEncoding('utf8');
      res.on('data', c => b += c);
      res.on('end', () => {
        const st = res.statusCode;
        if (st < 200 || st >= 300) return resolve({ why: 'HTTP ' + st, retry: st >= 500 || st === 429 });
        try { resolve({ data: JSON.parse(b) }); } catch (e) { resolve({ why: 'reply was not JSON' }); }
      });
    });
    r.on('error', e => resolve({ why: e.code || e.message, retry: true }));
    r.on('timeout', () => { resolve({ why: 'timeout', retry: true }); r.destroy(); });
    if (opts.body) r.write(opts.body);
    r.end();
  });
}
async function req(url, opts = {}) {
  let r = await req1(url, opts);
  if (r.retry) { await new Promise(s => setTimeout(s, 2000)); r = await req1(url, opts); }
  if (r.why) { lastFail = r.why; return null; }
  return r.data;
}

// Search text per portal: sources.json `query` wins; otherwise software-focused
// for a software/data profile and plain "intern" for any other field.
const queryFor = (id, softwareDefault) => feeds.fillUrl(feeds.feedOptions(id).query || (feeds.softwareOnly ? softwareDefault : 'intern'));

/* ---- per-company fetchers. Each returns [{title, location, url}], or null
 * when the endpoint could not be read at all (2026-10-24: they used to return
 * [] on failure, so the ENDPOINT FAILED branch below could never run and a dead
 * endpoint printed "0 scanned | 0 NEW"). A list that was only partly read
 * carries .partial = reason. ---- */

async function microsoft() {
  // apply.careers.microsoft.com (Eightfold). Verified 2026-08-05.
  const out = [];
  const q = encodeURIComponent(queryFor('bigtech:microsoft', 'intern'));
  const page = start => req('https://apply.careers.microsoft.com/api/pcsx/search'
    + '?domain=microsoft.com&location=United%20States&start=' + start
    + '&sort_by=timestamp&query=' + q);
  for (let start = 0; start < 100; start += 10) {
    let d = await page(start);
    let list = (d && d.data && d.data.positions) || [];
    // One retry: on 2026-10-19 the loop stopped at 30 while a manual
    // walk of the same endpoint returned 37, i.e. one page came back empty.
    if (!list.length) { await new Promise(r => setTimeout(r, 1500)); d = await page(start); list = (d && d.data && d.data.positions) || []; }
    if (!d || !d.data) {
      if (!out.length) return null;
      out.partial = `page start=${start} failed (${d ? 'no data in reply' : lastFail})`;
      break;
    }
    if (!list.length) break;
    for (const p of list) {
      out.push({
        title: p.name,
        location: (p.locations || []).join('; '),
        url: 'https://apply.careers.microsoft.com/careers/job/' + p.id
      });
    }
  }
  return out;
}

async function amazon() {
  const q = encodeURIComponent(queryFor('bigtech:amazon', 'software development engineer intern')).replace(/%20/g, '+');
  const d = await req('https://www.amazon.jobs/en/search.json'
    + '?base_query=' + q + '&result_limit=100');
  if (!d || !Array.isArray(d.jobs)) return null;
  return d.jobs.map(j => ({
    title: j.title,
    location: j.normalized_location || j.location || '',
    url: j.job_path ? 'https://www.amazon.jobs' + j.job_path : 'https://www.amazon.jobs'
  }));
}

async function ibm() {
  // POST Elasticsearch-style. Verified 2026-08-05.
  // Do NOT post_filter on field_keyword_08 - that field is job CATEGORY
  // (Software Engineering, Cloud, Consulting), not intern status, and
  // filtering on 'Intern' there returns a misleading zero.
  // Paged by `from` since 2026-10-24: size:100 read 100 of a live total of 196.
  const query = queryFor('bigtech:ibm', 'intern');
  const body = from => JSON.stringify({
    appId: 'careers', scopes: ['careers2'],
    query: { bool: { must: [{ simple_query_string: {
      query,
      fields: ['keywords^1', 'body^1', 'url^2', 'description^2', 'h1s_content^2', 'title^3', 'field_text_01']
    } }] } },
    size: 100, from, sort: [{ _score: 'desc' }, { pageviews: 'desc' }], lang: 'zz',
    // field_keyword_05 is COUNTRY. field_keyword_18 is job type and returns the
    // literal string "Internship", which is what made every foreign IBM role
    // look domestic in the first version of this rewrite.
    // Requesting a field name IBM does not know silently empties the whole
    // _source, so only ask for these.
    // 'body' (the full JD) added 2026-11-20 for applied-copy.js; verified that
    // IBM knows the field and still returns the rest of _source with it.
    _source: ['_id', 'title', 'url', 'description', 'language', 'entitled',
              'field_keyword_05', 'field_keyword_17', 'field_keyword_08',
              'field_keyword_18', 'field_keyword_19', 'body']
  });
  const out = [];
  for (let from = 0; from < 1000; from += 100) {
    const d = await req('https://www-api.ibm.com/search/api/v2', {
      method: 'POST', body: body(from),
      headers: { 'Content-Type': 'application/json', 'Origin': 'https://www.ibm.com',
                 'Referer': 'https://www.ibm.com/careers/search' }
    });
    const hits = d && d.hits && d.hits.hits;
    if (!Array.isArray(hits)) {
      if (!out.length) return null;
      out.partial = `from=${from} failed (${d ? 'no hits in reply' : lastFail})`;
      break;
    }
    for (const h of hits) {
      const s = h._source || {};
      out.push({ title: s.title, location: s.field_keyword_05 || '', url: s.url, body: s.body || '' });
    }
    const total = (d.hits.total && d.hits.total.value) || 0;
    if (hits.length < 100 || from + 100 >= total) break;
  }
  return out;
}

// Paged since 2026-10-24: one 20-row page per search read 40 of NVIDIA's
// 788 + 193 matches, and its US reqs were never in the first 20. Workday gives
// `total` on the FIRST page only (later pages say 0) and wraps an offset past
// the end back to page 1, so page one's total bounds the loop. 300 per search.
const WD_CAP = 300;
async function workday(id, host, tenant, site) {
  const out = [], failed = [], capped = [];
  const opt = feeds.feedOptions(id).queries;
  const searches = (Array.isArray(opt) && opt.length ? opt : (feeds.softwareOnly ? ['software intern', 'intern {YEAR}'] : ['intern {YEAR}', 'intern'])).map(feeds.fillUrl);
  for (const searchText of searches) {
    let total = Infinity;
    for (let offset = 0; offset < Math.min(total, WD_CAP); offset += 20) {
      const d = await req(`https://${host}/wday/cxs/${tenant}/${site}/jobs`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appliedFacets: {}, limit: 20, offset, searchText })
      });
      if (!d || !Array.isArray(d.jobPostings)) {
        failed.push(`"${searchText}" offset ${offset} (${d ? 'no jobPostings in reply' : lastFail})`);
        break;
      }
      if (offset === 0) total = d.total || 0;
      for (const j of d.jobPostings) {
        // locationsText is often just "2 Locations"; the externalPath's first
        // segment is the primary location (China-Shanghai, Germany-Munich), so
        // append it for the FOREIGN test. Three NVIDIA "new" reqs on 2026-10-19
        // were Shanghai/Taipei/Munich hidden behind "2 Locations".
        const primary = String(j.externalPath || '').split('/')[2] || '';
        out.push({ title: j.title, location: [j.locationsText || '', primary.replace(/-/g, ' ')].filter(Boolean).join(' | '),
                   url: `https://${host}/en-US/${site}${j.externalPath}` });
      }
      if (d.jobPostings.length < 20) break;
    }
    if (total > WD_CAP && total !== Infinity) capped.push(`"${searchText}" read ${WD_CAP} of ${total}`);
  }
  if (failed.length && !out.length) { lastFail = failed.join(', '); return null; }
  if (failed.length) out.partial = failed.join(', ');
  if (capped.length) out.capped = capped.join(', ');
  return out;
}

const PORTALS = [
  { id: 'bigtech:microsoft', co: 'Microsoft', fetch: microsoft },
  { id: 'bigtech:amazon',    co: 'Amazon',    fetch: amazon },
  { id: 'bigtech:ibm',       co: 'IBM',       fetch: ibm, requireUS: true },
  { id: 'bigtech:nvidia',    co: 'Nvidia',    fetch: () => workday('bigtech:nvidia', 'nvidia.wd5.myworkdayjobs.com', 'nvidia', 'NVIDIAExternalCareerSite') },
  // Blue Origin posts ONE umbrella "Engineering Intern - Undergraduate" req per
  // term with Software Development as a discipline, so the target-term req is
  // exactly the catch-it-day-one case this watch exists for. Its export-control
  // rule requires a U.S. person (citizen or permanent resident), so it is only
  // swept for a profile that is one.
  { id: 'bigtech:blueorigin', co: 'Blue Origin', usPersonOnly: true, fetch: () => workday('bigtech:blueorigin', 'blueorigin.wd5.myworkdayjobs.com', 'blueorigin', 'BlueOrigin') },
  // Tesla left Workday: tesla.wd12.myworkdayjobs.com returns 422 (checked
  // 2026-08-06). Careers now live on tesla.com's own system behind Akamai bot
  // protection - curl gets 403, so no fetch() here; a silent zero from the dead
  // tenant is exactly the failure mode that hid the six Microsoft reqs.
  { id: 'bigtech:tesla',     co: 'Tesla',     manual: 'https://www.tesla.com/careers/search/?query=intern&site=US' },
  // No usable public JSON. Printed loudly so they are checked, not skipped
  // silently the way the old version did.
  { id: 'bigtech:google',    co: 'Google',    manual: 'https://www.google.com/about/careers/applications/jobs/results/?employment_type=INTERN&q=software%20engineering%20intern' },
  { id: 'bigtech:meta',      co: 'Meta',      manual: 'https://www.metacareers.com/jobs?q=software%20engineer%20intern&is_intern=true' },
  { id: 'bigtech:apple',     co: 'Apple',     manual: 'https://jobs.apple.com/en-us/search?team=internships-STDNT-INTRN' }
];

const keyOf = (co, title) => co.toLowerCase() + '|' +
  String(title).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
// The req id inside a URL, for keying a different req that shares a title.
const jobIdOf = url => {
  const n = norm(url);
  const q = n.match(/[?&][a-z_]*id=([^&]+)/);
  return q ? q[1] : (n.split('?')[0].split('/').filter(Boolean).pop() || n);
};

(async () => {
  const showAll = process.argv.includes('--all');
  let state = { items: {} };
  try { state = JSON.parse(fs.readFileSync(STATE, 'utf8')); }
  catch (e) {
    if (fs.existsSync(STATE)) throw e;          // unreadable state is an error, not "empty"
    log('(no state.json yet - every posting counts as new; run node autoapply/setup.js)');
  }
  if (!state.items) state.items = {};
  // 2026-10-24: URL first, then key. Key-only matching (within a scan AND
  // against state) collapsed different reqs that share a title into one.
  const byUrl = new Map();
  for (const it of Object.values(state.items)) {
    for (const u of [norm(it.url), norm(it.atsUrl)]) if (u && !byUrl.has(u)) byUrl.set(u, it);
  }
  const taken = new Set();                     // keys handed out to NEW rows this run
  // User rule (2026-11-20): a scan must never report a req the user already
  // applied to as new. Some employers (IBM especially) re-list one posting per
  // location under a NEW job id, so URL/key dedupe misses it. A posting that
  // matches an applied req (JD text, or title minus years/term/place) is NOT
  // counted as new; it is filed as skipped with the evidence, so a wrong match
  // stays visible. See applied-copy.js.
  const appliedIdx = appliedIndex(state);
  const copies = [];

  const fresh = [];
  const known = [];
  const manuals = [];
  const failed = [];

  for (const p of PORTALS) {
    if (!feeds.feedEnabled(p.id, log)) continue;
    if (p.usPersonOnly && !(candidate.workAuth.citizen || candidate.workAuth.permanentResident)) {
      log(`  [skip] ${p.id}: export-controlled (U.S. citizen or permanent resident only) and profile.json is neither`);
      continue;
    }
    if (p.manual) { manuals.push(Object.assign({}, p, { manual: feeds.feedOptions(p.id).url || p.manual })); continue; }

    let list = [];
    lastFail = '';
    try { list = await p.fetch(); } catch (e) { list = null; lastFail = e.message; }
    if (list === null) {
      log(`${p.co.padEnd(10)} ENDPOINT FAILED (${lastFail || 'unknown'}) - check by hand`);
      failed.push(p.co);
      continue;
    }

    const hits = [];
    for (const j of list) {
      const cls = classify(j.title, j.location, p.requireUS);
      if (cls) hits.push(Object.assign({ co: p.co, cls }, j));
    }
    const seen = new Set();
    const uniq = hits.filter(h => { const id = norm(h.url) || keyOf(h.co, h.title); return !seen.has(id) && seen.add(id); });

    let newCount = 0;
    let copyCount = 0;
    for (const h of uniq) {
      const existing = byUrl.get(norm(h.url));
      if (existing) { known.push(Object.assign({ status: existing.status }, h)); continue; }
      const k = keyOf(h.co, h.title);
      // Key held by a different URL = a different req with the same title.
      h.key = (state.items[k] || taken.has(k)) ? k + '|' + jobIdOf(h.url) : k;
      if (state.items[h.key]) { known.push(Object.assign({ status: state.items[h.key].status }, h)); continue; }
      taken.add(h.key);
      const copy = findAppliedCopy(appliedIdx, h.co, h.title, h.body);
      if (copy) { h.copyOf = copy; copies.push(h); copyCount++; continue; }
      fresh.push(h); newCount++;
    }
    log(`${p.co.padEnd(10)} ${String(list.length).padStart(3)} scanned | ${String(uniq.length).padStart(2)} intern-relevant | ${newCount} NEW`
        + (copyCount ? ` | ${copyCount} copy of an applied req` : '')
        + (list.partial ? `  PARTIAL: ${list.partial}` : '') + (list.capped ? `  (${list.capped})` : ''));
  }
  if (failed.length) log(`\nENDPOINTS FAILED: ${failed.join(', ')} - nothing was read from them, which is not the same as zero postings.`);

  for (const p of manuals) {
    log(`${p.co.padEnd(10)} NO PUBLIC API - CHECK BY HAND`);
    log(`${''.padEnd(10)} ${p.manual}`);
    log(`${''.padEnd(10)} ${WINDOWS[p.co] || ''}`);
  }

  if (known.length && showAll) {
    log(`\n${known.length} already in state.json:`);
    known.forEach(h => log(`   [${String(h.status).padEnd(9)}] ${h.co} - ${h.title}`));
  } else if (known.length) {
    log(`\n${known.length} already in state.json (run with --all to list).`);
  }

  log(`\n${fresh.length} NEW big-tech posting(s):`);
  fresh.forEach(f => log(`   [${f.cls}] ${f.co} - ${f.title}\n      ${f.location}\n      ${f.url}`));

  if (!fresh.length) {
    log('   none. Manual-check portals above are NOT covered by that count.');
  }

  if (copies.length) {
    log(`\n${copies.length} posting(s) look like a req you ALREADY APPLIED TO - not counted as new, filed as skipped:`);
    copies.forEach(c => log(`   ${c.co} - ${c.title}\n      ${c.url}\n      = [${c.copyOf.applied.status}] ${c.copyOf.applied.id} "${c.copyOf.applied.title}" - ${c.copyOf.why}`));
  }
  const confirmedOf = x => x.cls === CONFIRMED;
  const copyRow = (c, today) => ({
    key: c.key, company: c.co, title: c.title, url: c.url, ats: 'bigtech',
    locations: c.location || '', terms: confirmedOf(c) ? term.label : '',
    confidence: confirmedOf(c) ? 'confirmed' : 'unconfirmed',
    source: 'bigtech.js', firstSeen: today, status: 'skipped', statusChanged: today,
    notes: `COPY OF AN APPLIED REQ (bigtech.js ${today}, by ${c.copyOf.by}): ${c.copyOf.why}. Applied row: [${c.copyOf.applied.status}] ${c.copyOf.applied.id} "${c.copyOf.applied.title}" ${c.copyOf.applied.url}. If this is really a different job, mark it new.`
  });
  const freshRow = (f, today) => ({
    key: f.key, company: f.co, title: f.title, url: f.url, ats: 'bigtech',
    locations: f.location || '', terms: confirmedOf(f) ? term.label : '',
    confidence: confirmedOf(f) ? 'confirmed' : 'unconfirmed',
    source: 'bigtech.js', firstSeen: today, status: 'new', statusChanged: today,
    notes: 'BIG TECH - prioritise, these close fast. ' +
           (confirmedOf(f) ? `Title states ${term.label}.`
                           : 'Term NOT stated in title - verify on the posting before applying.')
  });

  if (JSON_MODE) {
    const today = localDate();
    process.stdout.write(JSON.stringify(copies.map(c => copyRow(c, today)).concat(fresh.map(f => freshRow(f, today)))));
    return;
  }

  if (process.argv.includes('--merge') && (fresh.length || copies.length)) {
    const today = localDate();
    let added = 0;
    for (const c of copies) {
      if (state.items[c.key]) continue;
      state.items[c.key] = copyRow(c, today);
      added++;
    }
    for (const f of fresh) {
      if (state.items[f.key]) continue;
      state.items[f.key] = freshRow(f, today);
      added++;
    }
    fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
    log(`\nmerged ${added} into state.json`);
  }
})();
