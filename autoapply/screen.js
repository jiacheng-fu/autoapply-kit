/* Browser-based eligibility screener: term AND fit, in one pass.
 *
 * Why this exists alongside term-check.js:
 *
 * term-check.js fetches HTML with https.request and reads the markup. That
 * works on server-rendered boards and fails silently everywhere else. On
 * 2026-08-03 it had checked 260 of the 285 queued rows and returned UNKNOWN for
 * every single one - a 0% resolution rate - because 257 of those rows came from
 * community repos pointing at Workday/iCIMS/SPA boards that ship an empty shell
 * and paint the description from JS. A filter that cannot read the page is not
 * a filter, it just launders "we never looked" into "no term stated".
 *
 * This renders each posting in headless Chromium and reads the text a human
 * would see, then applies two gates:
 *
 *   TERM - is this the user's target term (profile.json > logistics.targetSeason /
 *          targetYear)? Regexes reused from term-check.js, so there is one
 *          definition of a wrong term, not two that drift apart.
 *   FIT  - is the user actually eligible? Graduate-degree-only postings,
 *          graduation windows that miss the user's date, multi-year experience
 *          bars, and citizenship / clearance / sponsorship gates judged against
 *          profile.json > workAuthorization.
 *
 * Only high-confidence rejects are auto-skipped under --write. Anything
 * arguable is printed under REVIEW and left in the queue, because a false
 * positive here silently costs an application and nobody ever finds out.
 *
 *   node screen.js --queue 40           report on the first 40 queued
 *   node screen.js --queue 40 --write   ...and skip the confident rejects
 *   node screen.js --all --write        the whole queue
 *   node screen.js <url>                one posting, verbose
 */

const fs = require('fs');
const path = require('path');

// AUTOAPPLY_STATE lets a test run against a COPY of state.json (2026-11-23).
const STATE = process.env.AUTOAPPLY_STATE || path.join(__dirname, 'state.json');
const { localDate } = require('./local-date.js');
const candidate = require('./candidate.js');
const scope = require('./role-scope.js');

// Single source of truth for term patterns - imported, never re-declared.
const { checkTerm, TARGET, WRONG, MENTIONS_2027, TERM, twoDigitYears } = require('./term-check.js');

const CONCURRENCY = 6;
const NAV_TIMEOUT = 30000;

/* ---------- fit gates ---------------------------------------------------- */

// The user's facts come from profile.json through candidate.js: graduation date
// (candidate.grad, or candidate.coopGrad for a co-op posting), degree level
// (hardFilters.excludeIfDegreeNotOffered, via role-scope.js) and work authorization
// (candidate.workAuth). A gate fires only when the posting REQUIRES something the
// user does not have.
const WA = candidate.workAuth;

// Plural-safe. `\bbachelor\b` does NOT match "Bachelors" - the trailing \b
// fails on the s - so First Solar's "enrolled in a Bachelors, Master's or PhD
// program" read as PhD-only and was auto-skipped. Found 2026-08-03.
const UNDERGRAD_OK = /\b(bachelor'?s?|undergraduate|undergrad|BS\/MS|B\.?S\.?|BSc)\b/i;

// ITAR / "US person" clauses read like a citizenship bar but are not one: they
// list lawful permanent residents as qualifying, so those roles are OPEN to a
// permanent resident. Layup's posting - "(i) U.S. citizen or national, (ii) U.S.
// lawful, permanent resident" - was auto-skipped on the (i) and never read the
// (ii). Found 2026-08-03.
const PR_ACCEPTED = /(permanent resident|green card|lawful permanent|u\.?s\.?\s*person|8 U\.?S\.?C\.? § ?1157|protected individual)/i;

// "Will not sponsor" wording - one definition, in preflight.js. Only a gate for a user
// who needs sponsorship (workAuthorization.requiresSponsorshipNow / requiresSponsorshipFuture).
const { NO_SPONSORSHIP } = require('./preflight.js');

const shortGrad = g => `${String(g.monthName || '').slice(0, 3)} ${g.year}`;

// Graduation-window gates for one graduation date. Built twice: for the user's
// normal date and, when the posting is a co-op, for candidate.coopGrad (a co-op
// semester moves graduation later).
function gradGates(g) {
  const G = g.year;
  const before = twoDigitYears(2020, G - 1);        // years that close before the user graduates
  const atOrNear = twoDigitYears(G, G + 2);         // the user's year and the two after
  const late = twoDigitYears(G + 1, G + 2);         // windows that open after the user graduates
  const MENTIONS_NEAR = new RegExp(`20${atOrNear}`);
  const MENTIONS_G = new RegExp(`\\b${G}\\b`);
  const LATE = new RegExp(`\\b20${late}\\b`);
  return [
    {
      key: 'GRAD_WINDOW',
      confident: true,
      // "graduating in 2026", "class of 2026", "must graduate by December 2026" -
      // a graduate of a later year cannot satisfy any of these.
      // 2026-11-23: a FLOOR is not a closing window - "no earlier than December
      // 2026", "after May 2026", "December 2026 or later" are all met by a later
      // graduate, and each of them skipped the row. Fire only on a clause that is
      // not a floor.
      test: t => {
        if (MENTIONS_NEAR.test(t)) return false;
        const FLOOR_BEFORE = new RegExp(`\\b(no earlier than|not earlier than|not before|on or after|after)\\s+(?:the\\s+)?(?:end of\\s+)?(?:[a-z]{3,9}\\.?\\s+)?(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?(?:of\\s+)?20${before}\\b`, 'i');
        const FLOOR_AFTER = /^\s*,?\s*(?:\)\s*)?(?:or|and)\s+(?:later|after|beyond)\b|^\s*(?:onwards?|or beyond|and beyond)\b/i;
        const clauses = [...t.matchAll(new RegExp(`(graduat\\w+|class of|degree completion)[^.]{0,40}\\b20${before}\\b`, 'gi'))];
        return clauses.some(m => !(FLOOR_BEFORE.test(m[0]) || FLOOR_AFTER.test(t.slice(m.index + m[0].length, m.index + m[0].length + 30))));
      },
      why: `graduation window closes before ${shortGrad(g)}`,
    },
    {
      key: 'GRAD_WINDOW_LATE',
      confident: true,
      // The mirror case: Samsara wants a degree
      // completed "between Spring/Summer/Fall 2028 or Winter 2029". Such a window
      // opens after the user's graduation (candidate.grad), so the rule above - which only
      // looks for windows closing early - passed it straight through. Fire when a
      // completion window is stated and the user's year is not in it. Found 2026-08-04.
      // The span has to be generous: Samsara puts 116 characters of degree-list
      // between "Bachelor's degree" and "2028", so a tighter window silently
      // missed it. Require a later year nearby AND not the user's year in the same clause.
      test: t => {
        // Judge EVERY graduation clause that names a later year, each on its own.
        // Until 2026-11-22 this tested the FIRST "graduat..." clause on the page,
        // while the later year that triggered it could sit in a different clause,
        // so "Graduating in Dec 2027 or May 2028" (BNY), "December 2027 - June 2028"
        // (Activision) and "between September 2027 - July 2028" (IMC) all read as
        // late windows whenever unrelated boilerplate mentioned graduates first.
        const spans = [...t.matchAll(/(complete|completing|completion|graduat\w*|receive)[^.]{0,220}/gi)]
          .map(m => m[0]).filter(x => LATE.test(x));
        if (!spans.length) return false;
        const ok = span => {
          if (MENTIONS_G.test(span)) return true;
          // A DEADLINE is not a window. "On track to graduate by June 2029"
          // (Pinterest) is met by any earlier graduate.
          // "by / before / no later than / prior to / on or before <later year>" and
          // "<later year> or earlier/sooner" are upper bounds, never a late window.
          if (new RegExp(`\\b(by|before|no later th[ae]n|not later th[ae]n|prior to|on or before|until|up to)\\s+(?:the\\s+)?(?:end of\\s+)?(?:(?:spring|summer|fall|winter|autumn|jan\\w*|feb\\w*|mar\\w*|apr\\w*|may|jun\\w*|jul\\w*|aug\\w*|sep\\w*|oct\\w*|nov\\w*|dec\\w*)\\s+(?:of\\s+)?)?(?:\\d{1,2},?\\s+)?20${late}\\b`, 'i').test(span)) return true;
          if (new RegExp(`\\b20${late}\\b\\s*(or|and)\\s*(earlier|sooner|before)`, 'i').test(span)) return true;
          // A RANGE that straddles the user's year is fine even though the year never
          // appears literally (Serval: "between Dec 2026 - 2028", found 2026-08-04).
          for (const m of span.matchAll(/\b(?:\w{3,9}\s+)?20(\d\d)\b\s*(?:-|–|—|to|through|and)\s*(?:\w{3,9}\s+)?20(\d\d)\b/gi)) {
            const lo = 2000 + Number(m[1]), hi = 2000 + Number(m[2]);
            if (lo <= G && G <= hi) return true;
          }
          return false;
        };
        // Fire only when no later-year graduation clause admits the user's date.
        return !spans.some(ok);
      },
      why: `required graduation window starts after ${shortGrad(g)} (wants ${G + 1}/${G + 2} grads)`,
    },
  ];
}

const DEGREE = scope.DEGREE;   // which graduate-only postings are out of reach

const GATES_BEFORE_GRAD = [
  {
    key: 'PHD_ONLY',
    confident: true,
    test: t => DEGREE.phd && /\b(ph\.?d\.?|doctoral|doctorate)\b/i.test(t) && !UNDERGRAD_OK.test(t),
    why: 'requires a PhD and never mentions bachelor/undergraduate',
  },
  {
    key: 'MASTERS_ONLY',
    confident: true,
    // "Master's degree required" with no undergrad path offered.
    // 2026-11-23: \b added - "algorithms required", "MS Teams required" and
    // "terms minimum" all matched as "ms required" / "ms minimum".
    test: t => DEGREE.masters && /\b(master'?s?|M\.?S\.?)\s*(degree)?\s*(is\s*)?(required|or higher|minimum)/i.test(t)
      && !UNDERGRAD_OK.test(t),
    why: "requires a Master's and never mentions bachelor/undergraduate",
  },
];

const GATES_AFTER_GRAD = [
  {
    key: 'EXPERIENCE_BAR',
    confident: false, // often boilerplate copied from a senior req
    test: t => {
      const m = t.match(/\b([2-9]|1\d)\+?\s*years?\s+of\s+(professional\s+|industry\s+|relevant\s+|software\s+)?(work\s+)?experience/i);
      return !!m;
    },
    why: 'asks for multiple years of professional experience',
  },
  {
    key: 'CITIZENSHIP',
    confident: true,
    test: t => {
      if (WA.citizen) return false;   // a citizen passes every citizenship gate
      // HARD signal: a spec table that states citizenship is required outright.
      // This is NOT cancelled by PR_ACCEPTED. BAE Systems lists BOTH
      // "U.S. Person Required: Yes" AND "U.S. Citizenship Required: Yes", and
      // because "U.S. Person" is in PR_ACCEPTED the escape hatch swallowed a
      // genuine citizenship bar and the role read as eligible. A posting that
      // separately demands citizenship means it, whatever else it also says.
      // Found 2026-08-04.
      if (/u\.?s\.?\s*citizenship\s*required\s*[:|\n\-]*\s*yes\b/i.test(t)) return true;
      const prose = /(must be|require[sd]?|restricted to)[^.]{0,60}u\.?s\.?\s*citizen/i.test(t)
        || /u\.?s\.?\s*citizenship\s*(is\s*)?required/i.test(t);
      // Prose bars ARE cancelled when the same posting names permanent residents
      // as qualifying - the ordinary ITAR "US person" case (SpaceX, Layup) - but
      // only for a user who IS a permanent resident.
      return prose && !(WA.permanentResident && PR_ACCEPTED.test(t));
    },
    why: WA.permanentResident
      ? 'requires US citizenship, with no permanent-resident path (profile: permanent resident, not a citizen)'
      : 'requires US citizenship (profile: not a US citizen)',
  },
  {
    key: 'US_PERSON',
    confident: false,
    // Export-control ("U.S. person") roles admit citizens and permanent residents
    // only. A REVIEW, not an auto-skip: the wording is often boilerplate.
    test: t => !WA.citizen && !WA.permanentResident
      && /(must|required to|need to)\s+(be|qualify as)\s+(a\s+)?u\.?s\.?\s*persons?\b|u\.?s\.?\s*person\s*(status\s*)?(is\s*)?required|\bITAR\b|export[- ]controlled/i.test(t),
    why: 'mentions export control / "U.S. person" - open only to citizens and permanent residents',
  },
  {
    key: 'CLEARANCE',
    // Also the spec-table form. BAE lists "Clearance Level - Must Be Able To
    // Obtain | Secret", which never says the words "security clearance".
    // A non-citizen cannot obtain a US clearance, so for them this is a hard stop;
    // a clearance-eligible user gets a REVIEW instead (check whether it must
    // already be ACTIVE).
    confident: !WA.clearanceEligible,
    test: t => /(active|current|obtain|maintain)[^.]{0,40}security clearance/i.test(t)
      || /(secret|ts\/sci|top secret)\s+clearance/i.test(t)
      || /clearance level[^|\n]{0,40}(must be able to obtain|must currently possess)\s*[:|\n\-]*\s*(secret|top secret|ts\/sci|confidential)\b/i.test(t),
    why: WA.clearanceEligible
      ? 'requires a security clearance - you can obtain one; confirm it does not need to be ACTIVE already'
      : 'requires a security clearance, which the profile says you cannot obtain',
  },
  {
    key: 'NO_SPONSORSHIP',
    confident: true,
    test: t => WA.needsSponsorship && NO_SPONSORSHIP.test(t),
    why: 'states it will not sponsor work authorization, and the profile needs sponsorship',
  },
  {
    key: 'DEAD',
    confident: true,
    // Deliberately NOT a bare /404/ - that matches a suite number, a job code
    // or a street address. "page not found" already catches the real 404s,
    // including TikTok's "404 Page not found".
    test: t => /(no longer accepting|position (has been )?(closed|filled)|posting (has )?expired|job (is )?no longer available|page not found|this job is no longer)/i.test(t)
      && t.length < 4000,
    why: 'posting is closed or gone',
  },
];

// Same gate order as before the profile refactor: degree, graduation, experience,
// work authorization, closed.
const GATES = [...GATES_BEFORE_GRAD, ...gradGates(candidate.grad), ...GATES_AFTER_GRAD];
// Co-op postings are judged against the co-op graduation date when the user takes
// co-ops and has one (profile.json > education.coopExpectedGraduationDate).
const COOP_GATES = candidate.roles.includeCoops && candidate.coopGrad
  ? [...GATES_BEFORE_GRAD, ...gradGates(candidate.coopGrad), ...GATES_AFTER_GRAD]
  : null;
const IS_COOP = /\bco-?op\b/i;

/* ---------- screening ---------------------------------------------------- */

function classify(text, opts = {}) {
  const gates = opts.coop && COOP_GATES ? COOP_GATES : GATES;
  const hits = [];
  for (const g of gates) {
    try { if (g.test(text)) hits.push(g); } catch { /* a bad regex must not kill the run */ }
  }
  // Run BOTH term gates against the rendered text. Delegating the wrong-term
  // half to checkTerm() would re-fetch the page statically and hit exactly the
  // blindness this file exists to fix.
  const right = TARGET.test(text);
  const wrongHit = WRONG.map(re => (text.match(re) || [])[0]).find(Boolean);
  // Target wins ties: a target-term req may legitimately mention earlier dates
  // (application opens, prior cohort) without being an earlier-year role.
  const term = right ? 'OK' : (wrongHit ? 'WRONG_TERM' : null);
  return { hits, term, wrongHit };
}

// A whole-row watchdog. page.goto has its own timeout, but everything AFTER it -
// the settle wait, page.evaluate, page.title, and the checkTerm fetch - can hang
// indefinitely. On 2026-08-04 a single row did exactly that at 139/140 and, because
// state.json was only written at the very end, it took 138 completed screens with
// it. Never let one posting stall the run.
const ROW_TIMEOUT = 75000;
function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise(resolve => { timer = setTimeout(() => resolve({
      status: 0, title: '', text: '',
      verdict: 'UNKNOWN', why: `row watchdog fired after ${ms / 1000}s (${label})`, confident: false
    }), ms); }),
  ]);
}

// A closed posting often REDIRECTS rather than 404s: a dead Greenhouse job lands
// on <board>?error=true, and that board page lists the company's OTHER target-term
// jobs, so the term gate read it as PASS. Flag a landing on an error URL, or on
// the board root the job URL sat under. 2026-10-24.
function redirectedAway(requested, finalUrl) {
  try {
    const a = new URL(requested), b = new URL(finalUrl);
    if (/[?&]error=true\b/i.test(b.search)) return true;
    const trim = p => p.replace(/\/+$/, '').toLowerCase();
    const pa = trim(a.pathname), pb = trim(b.pathname);
    // Requested a specific posting (numeric or uuid id segment), landed on a parent path.
    const hadId = /\/(\d{5,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/|$)/i.test(pa + '/');
    return hadId && pb.length < pa.length && pa.startsWith(pb + '/');
  } catch { return false; }
}

async function screenOne(page, url, opts = {}) {
  try {
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
    const status = res ? res.status() : 0;
    // SPA boards paint the description after load; give them a beat.
    await new Promise(r => setTimeout(r, 2500));
    const text = await page.evaluate(() => document.body ? document.body.innerText : '');
    const title = await page.title();
    const finalUrl = page.url();
    // 403/429 mean "this scraper was blocked", NOT "this posting is gone".
    // tesla.com serves 403 to headless Chromium while the four Fall 2026 roles
    // behind it were perfectly alive in a real browser. Marking those dead would
    // have silently deleted live rows from the queue, so this is a REVIEW, never
    // a confident auto-skip. Found 2026-08-04.
    if (status === 403 || status === 429) {
      return { status, title, text, verdict: 'BOT_BLOCKED', why: `HTTP ${status} to the headless screener - open it in a real browser`, confident: false };
    }
    // Only 404/410 say the posting is GONE (2026-10-24). A 500/502/503 is a
    // board having a bad minute; it used to mark live rows dead.
    if (status === 404 || status === 410) return { status, title, text, verdict: 'DEAD', why: `HTTP ${status}`, confident: true };
    if (status >= 400) return { status, title, text, verdict: 'UNKNOWN', why: `HTTP ${status} - transient or unexplained, look again`, confident: false };
    if (redirectedAway(url, finalUrl)) {
      return { status, title, text, verdict: 'DEAD_REDIRECT', why: `posting redirected to ${finalUrl.slice(0, 90)} - likely closed, confirm by hand`, confident: false };
    }
    if (!text || text.length < 200) return { status, title, text, verdict: 'UNKNOWN', why: 'page rendered almost no text', confident: false };

    // A co-op posting is judged against the co-op graduation date (candidate.coopGrad).
    const coop = opts.coop ?? IS_COOP.test(title);
    const { hits, term } = classify(text, { coop });
    // Wrong-term detection is delegated so the patterns stay in one file.
    const t = await checkTerm(url).catch(() => ({ verdict: 'UNKNOWN' }));
    // The browser saw the real text, so a rendered target term outranks the
    // static fetcher's silence.
    let termVerdict = term === 'OK' ? 'OK' : t.verdict;
    let noTermWhy = 'rendered fine, but states no term';
    // 2026-11-23: a static WRONG_TERM that rests only on an earlier-year date range
    // (an application window, a datePosted) is not decisive when the rendered page
    // mentions the target year - term-check.js applies the same rule to the text it saw.
    if (termVerdict === 'WRONG_TERM' && t.range && MENTIONS_2027.test(text)) {
      termVerdict = 'UNKNOWN';
      noTermWhy = `static fetch: ${t.why}, but the rendered posting mentions ${TERM.year} - read it by hand`;
    }

    if (hits.length) {
      const worst = hits.find(h => h.confident) || hits[0];
      return { status, title, text, verdict: worst.key, why: worst.why, confident: !!worst.confident, all: hits.map(h => h.key), termVerdict };
    }
    if (termVerdict === 'WRONG_TERM') return { status, title, text, verdict: 'WRONG_TERM', why: t.why, confident: true, termVerdict };
    if (termVerdict === 'OK') return { status, title, text, verdict: 'PASS', why: `${TERM.label} confirmed on the rendered page`, confident: true, termVerdict };
    return { status, title, text, verdict: 'NO_TERM', why: noTermWhy, confident: false, termVerdict };
  } catch (e) {
    return { status: 0, title: '', text: '', verdict: 'UNKNOWN', why: 'load failed: ' + e.message.slice(0, 60), confident: false };
  }
}

/* ---------- runner ------------------------------------------------------- */

if (require.main === module) (async () => {
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const all = args.includes('--all');
  const n = parseInt(args.find(a => /^\d+$/.test(a)) || '40', 10);
  const single = args.find(a => /^https?:\/\//.test(a));

  // Required here, not at the top, so preflight-all.js and tests can import the gates without a browser.
  const puppeteer = require('puppeteer');
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });

  if (single) {
    const page = await browser.newPage();
    const r = await screenOne(page, single);
    console.log(JSON.stringify({ url: single, ...r, text: undefined }, null, 2));
    await browser.close();
    return;
  }

  const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const { bucket, cleanCompany, roleRank } = require('./queue-rank.js');
  // Hand-vetted rows (manual source or a follow-up) are never auto-screened - a
  // person already read the live posting. Same guard as cs-filter.js/triage.js
  // (2026-10-24).
  const vetted = require('./vetted.js').isVetted; // 2026-11-23: shared; honours mark.js vettedBy
  let rows = Object.values(s.items).filter(i => i.status === 'new' && i.url && !i.screened && !vetted(i));
  rows.sort((a, b) => bucket(cleanCompany(a.company)) - bucket(cleanCompany(b.company))
    || roleRank(a.title) - roleRank(b.title)
    || cleanCompany(a.company).localeCompare(cleanCompany(b.company)));
  if (!all) rows = rows.slice(0, n);

  console.log(`screening ${rows.length} posting(s) in a real browser, ${CONCURRENCY} at a time\n`);

  const pages = [];
  for (let i = 0; i < CONCURRENCY; i++) pages.push(await browser.newPage());
  for (const p of pages) {
    await p.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36');
    // Images/fonts/media are pure latency here; the text is all that matters.
    await p.setRequestInterception(true);
    p.on('request', req => ['image', 'font', 'media', 'stylesheet'].includes(req.resourceType()) ? req.abort() : req.continue());
  }

  const results = [];
  let idx = 0, done = 0;
  await Promise.all(pages.map(async page => {
    while (idx < rows.length) {
      const row = rows[idx++];
      // Read the EMPLOYER's posting when resolve-aggregators.js found one - the
      // aggregator copy can be stale or stripped of the term line.
      const target = row.atsUrl || row.url;
      const r = await withTimeout(screenOne(page, target, { coop: IS_COOP.test(String(row.title || '')) }), ROW_TIMEOUT, target.slice(0, 60));
      results.push({ row, r });
      done++;
      const tag = r.verdict === 'PASS' ? 'pass ' : (r.confident ? 'SKIP ' : 'review');
      console.log(`[${String(done).padStart(3)}/${rows.length}] ${tag} ${cleanCompany(row.company).slice(0, 18).padEnd(18)} ${String(row.title).slice(0, 42).padEnd(42)} ${r.verdict} - ${r.why}`);
      if (write) {
        row.screened = localDate();
        row.screenVerdict = r.verdict;
        // PREPEND, never overwrite (2026-10-24): 16 rows lost earlier notes,
        // verbatim quotes included, to the two plain assignments that were here.
        const prepend = note => { row.notes = note + (row.notes ? ' | previous note: ' + row.notes : ''); };
        if (r.confident && r.verdict !== 'PASS') {
          row.status = r.verdict === 'DEAD' ? 'dead' : 'skipped';
          row.statusChanged = row.screened;
          prepend(`Auto-screened out: ${r.why}. (screen.js, rendered page)`);
        } else if (r.verdict === 'PASS') {
          row.terms = TERM.label;
          row.confidence = 'confirmed';
          row.termChecked = row.screened;
          row.termVerdict = 'OK';
          prepend('Term confirmed on the rendered posting (screen.js).');
        }
        // Checkpoint every row. A single hanging posting used to cost the whole
        // run's results because the only write was after the loop. Writing here
        // is cheap next to a browser page load, and it means a kill -9 loses at
        // most one row.
        fs.writeFileSync(STATE, JSON.stringify(s, null, 2));
      }
    }
  }));

  await browser.close();

  if (write) fs.writeFileSync(STATE, JSON.stringify(s, null, 2));

  const tally = {};
  for (const { r } of results) tally[r.verdict] = (tally[r.verdict] || 0) + 1;
  console.log('\n--- SUMMARY ---');
  for (const [k, v] of Object.entries(tally).sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(4)}  ${k}`);

  const review = results.filter(x => !x.r.confident && x.r.verdict !== 'PASS');
  if (review.length) {
    console.log(`\n--- LEFT IN THE QUEUE FOR A HUMAN (${review.length}) ---`);
    for (const { row, r } of review.slice(0, 60)) {
      console.log(`  ${cleanCompany(row.company).slice(0, 20).padEnd(20)} ${String(row.title).slice(0, 44).padEnd(44)} ${r.verdict} - ${r.why}`);
    }
  }
  console.log(write ? '\nstate.json updated.' : '\n(report only - pass --write to apply)');
})();

// PR_ACCEPTED / NO_SPONSORSHIP exported (2026-11-23) so preflight-all.js uses this one definition.
module.exports = { screenOne, classify, redirectedAway, PR_ACCEPTED, NO_SPONSORSHIP, GATES, COOP_GATES };
