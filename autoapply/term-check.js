/* Term gate: read the posting BODY, not just the title.
 *
 * A title often states no term while the description does ("Fall 2026
 * Internship", or a form asking about 20-30 hours/week during the semester), so a
 * title-only filter passes wrong-term postings. Check the body before filling.
 *
 * Target term: profile.json > logistics.targetSeason + targetYear (candidate.target),
 * e.g. Summer 2027. With targetRoles.includeCoops true, the OTHER seasons of the
 * target year (a Spring or Fall co-op) are not a wrong term; with it false they are.
 *
 *   node term-check.js <url>            check one posting
 *   node term-check.js --queue [N]      check the first N queued postings
 *   node term-check.js --queue --write  ...and mark the mismatches skipped
 */

const https = require('https');
const fs = require('fs');
const path = require('path');
const { localDate } = require('./local-date.js');
const candidate = require('./candidate.js');
// AUTOAPPLY_STATE lets a test run against a COPY of state.json (2026-11-23).
const STATE = process.env.AUTOAPPLY_STATE || path.join(__dirname, 'state.json');

/* ---------- the target term, as regex pieces --------------------------------
 * Every pattern below is built from these, so changing the profile's target
 * term moves every term check (term-check, screen, queue-rank, preflight) at once.
 *   TERM.season       regex alternation for the target season ('summer', 'fall|autumn')
 *   TERM.otherSeasons the other season words, for off-cycle / co-op checks
 *   TERM.BEFORE       two-digit years from 2020 up to the year before the target,
 *                     as a non-capturing alternation used after a literal "20"
 */
const SEASON_WORDS = { summer: ['summer'], fall: ['fall', 'autumn'], autumn: ['fall', 'autumn'], spring: ['spring'], winter: ['winter'] };
function twoDigitYears(lo, hi) {
  const out = [];
  for (let y = lo; y <= hi; y++) out.push(String(y).slice(2));
  return out.length ? '(?:' + out.join('|') + ')' : '(?!)';   // (?!) never matches
}
const TERM = (() => {
  const T = candidate.target;
  const key = String(T.season || 'Summer').toLowerCase().trim();
  const mine = SEASON_WORDS[key] || [key.replace(/[^a-z]/g, '')];
  const others = ['winter', 'spring', 'fall', 'autumn', 'summer'].filter(w => !mine.includes(w));
  const year = Number(T.year);
  const yy = String(year).slice(2);
  return {
    label: T.label,
    year,
    yy,
    season: mine.join('|'),
    otherSeasons: others,
    isSummer: key === 'summer',
    prevYY: String(year - 1).slice(2),
    BEFORE: twoDigitYears(2020, year - 1),
    tag: (mine[0][0] || '?').toUpperCase() + yy,   // 'S27'
  };
})();
const S = TERM.season, YY = TERM.yy, YEAR = TERM.year, PREV = TERM.prevYY, BEFORE = TERM.BEFORE;

// Both word orders. ByteDance/TikTok title their reqs "... - 2027 Summer", year
// first, which the season-first pattern alone never matched - so every one of
// their postings read as "no term stated" and sat unverified at the top of the
// queue. Found 2026-08-03.
// 2026-11-23: also "Summer Internship 2027", "Summer Intern 2027", "Summer
// Internship Program 2027" and "Summer of 2027". ES&S and Interactive Brokers
// title their reqs that way; TARGET missed them, so a 2026 datePosted in the page
// JSON became a confident WRONG_TERM skip (proven 11-22).
const TARGET = new RegExp(`((?:${S})\\s*'?\\s*(20)?${YY}\\b|\\b${YEAR}\\s+(?:${S})\\b|\\b(?:${S})\\s+(?:(?:intern(?:ship)?s?|program|co-?op)\\s+){1,2}(?:of\\s+)?(?:${YEAR}|'${YY})\\b|\\b(?:${S})\\s+of\\s+(?:${YEAR}|'${YY})\\b)`, 'i');
// A wrong term stated near the top of a posting is decisive.
const MONTH = '(?:january|february|march|april|may|june|july|august|september|october|november|december)';
// The year before the target: any of its terms is wrong.
const PREV_SEASON = [
  new RegExp(`fall\\s*(20)?${PREV}\\s*(internship|co-?op|program)`, 'i'),
  new RegExp(`winter\\s*(20)?${PREV}\\s*(internship|co-?op|program)`, 'i'),
  new RegExp(`summer\\s*(20)?${PREV}\\s*(internship|co-?op|program)`, 'i'),
  new RegExp(`\\b(fall|spring|winter)\\s*(20)?${PREV}\\b`, 'i'),
];
// Co-op terms (2026-11-30): with targetRoles.includeCoops true, a Spring/Fall/Winter
// term in the TARGET year is a valid co-op, not a wrong term - until that edit every
// Spring co-op the scanners found was auto-skipped as WRONG_TERM. With includeCoops
// false the other seasons of the target year are wrong again. Co-op applications use
// the co-op resume (resume-for.js --coop) and candidate.coopGrad.
const OFF_CYCLE_WRONG = candidate.roles.includeCoops ? [] : [
  new RegExp(`(${TERM.otherSeasons.join('|')})\\s*(20)?${YY}\\s*(internship|co-?op|program)`, 'i'),
];
// The four DATE-RANGE patterns. 2026-11-23: they also match an earlier-year
// application window, interview month or datePosted inside a target-term posting
// (Maverick "November 1, 2026 - November 30, 2026"). They stay decisive only when the
// page never mentions the target year; otherwise the row is UNKNOWN for a human.
const RANGE = [
  // Ramp, 2026-08-02: "our 12 or 16-week Fall Program (August/September 2026 -
  // December 2026)". The season and the year are separated by the word
  // "Program", so none of the season patterns fired and a Fall 2026 role sat at
  // the top of the Summer 2027 queue. Match season-then-program-then-year...
  // 2026-11-23: the FIRST year after the program word must be the old one -
  // "Summer Internship 2027 - DevOps","datePosted":"2026" (ES&S) matched here.
  new RegExp(`(fall|spring|winter|summer)\\s+(program|internship|cohort|session)(?:(?!20\\d\\d)[^.]){0,60}20${BEFORE}\\b`, 'i'),
  // ...and any explicit date range that both starts AND ends before the target year,
  // which cannot be a target-term internship whatever it calls itself.
  new RegExp(`${MONTH}[^.]{0,25}20${BEFORE}\\s*[-–—to]+\\s*${MONTH}[^.]{0,10}20${BEFORE}\\b`, 'i'),
  // Fundwell, 2026-08-02: "Duration: June - August 2026 (3 months)". The year is
  // stated ONCE, after the second month, so the pattern above - which wants a
  // year after both - never fired, and a dead Summer 2026 listing sat in the
  // queue as an open action for days. Match a month-to-month range that carries
  // a single trailing year.
  new RegExp(`${MONTH}\\s*[-–—]\\s*${MONTH}\\s*,?\\s*20${BEFORE}\\b`, 'i'),
  new RegExp(`${MONTH}\\s+to\\s+${MONTH}\\s*,?\\s*20${BEFORE}\\b`, 'i'),
];
// Year-first, the mirror of the TARGET fix above. ByteDance/TikTok title reqs
// "... - 2026 Summer" and "... - 2026 Start", neither of which any pattern
// above matched, so earlier-year reqs sat in the queue reading as "no term
// stated". Found 2026-08-03.
const YEAR_FIRST = [new RegExp(`\\b20${BEFORE}\\s+(summer|fall|spring|winter|start)\\b`, 'i')];

const WRONG = [...PREV_SEASON.slice(0, 1), ...OFF_CYCLE_WRONG, ...PREV_SEASON.slice(1), ...RANGE, ...YEAR_FIRST];
const WRONG_RANGE = RANGE;
const WRONG_SEASON = WRONG.filter(re => !WRONG_RANGE.includes(re));
const MENTIONS_2027 = new RegExp(`\\b${YEAR}\\b`);   // name kept for importers: "mentions the TARGET year"
// Part-time-during-term wording is a strong tell for a school-year co-op.
const SCHOOL_YEAR = /(15|20)\s*-\s*(25|30|35)\s*hours per week|part.?time during the (semester|school year|internship)/i;

function fetchText(url, depth = 0) {
  return new Promise(resolve => {
    // Two hard-won details:
    //  1. Pick the module by protocol. https.request() on an http: URL throws
    //     ERR_INVALID_PROTOCOL *synchronously*, outside the promise's error
    //     handling, which killed an entire 45-row batch and lost its writes.
    //  2. Wrap the whole thing. A malformed URL in a community-repo row should
    //     cost one row, never the run.
    if (depth > 5) return resolve('');
    let mod, u;
    try {
      u = new URL(url);
      mod = u.protocol === 'http:' ? require('http') : https;
      if (!/^https?:$/.test(u.protocol)) return resolve('');
    } catch { return resolve(''); }
    try {
      const req = mod.request(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 20000 }, res => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          try { return resolve(fetchText(new URL(res.headers.location, url).href, depth + 1)); }
          catch { return resolve(''); }
        }
        let b = ''; res.setEncoding('utf8');
        res.on('data', c => b += c);
        res.on('end', () => resolve(b));
        // lifeattiktok.com resets the connection mid-body: 'end' never fires,
        // no 'error' is raised, and with nothing left on the event loop Node
        // exits 0 - silently, mid-batch, before the final write. Both 40-row
        // runs on 2026-08-10 died this way at the first TikTok row. 'close'
        // always fires, and a second resolve() is a no-op when 'end' won.
        res.on('close', () => resolve(b));
        res.on('error', () => resolve(''));
      });
      req.on('error', () => resolve(''));
      req.on('timeout', () => { req.destroy(); resolve(''); });
      req.end();
    } catch { resolve(''); }
  });
}

// Workday ships NO readable body: the entire posting lives in the CONTENT
// ATTRIBUTE of <meta name="description">. Stripping tags deletes attributes with
// them, so strip() returned an EMPTY STRING for every Workday posting - 22,470
// bytes in, 0 out. Every wd1/wd5/wd12 row therefore came back "no term stated in
// the posting", and the only thing term-check could actually see was the row
// title - which is precisely the aggregator-stripped title this check exists to
// distrust. Found 2026-09-07: a Workday posting's raw HTML plainly said "Ability
// to obtain a Secret clearance" while the stripped text was blank.
// So: harvest the meta descriptions FIRST, then strip.
const META = /<meta[^>]+(?:name|property)=["'](?:description|og:description|twitter:description)["'][^>]*content=["']([^"']*)["']/gi;
const META_REVERSED = /<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["'](?:description|og:description|twitter:description)["']/gi;

const entities = t => t
  .replace(/&nbsp;/g, ' ').replace(/&#39;|&rsquo;|&apos;/g, "'")
  .replace(/&quot;|&ldquo;|&rdquo;/g, '"').replace(/&#8211;|&ndash;/g, '-')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const strip = html => {
  const metas = [];
  for (const re of [META, META_REVERSED]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(html))) if (m[1] && m[1].length > 40) metas.push(m[1]);
  }
  // 2026-11-23: the posting's OWN title lives in its JSON-LD JobPosting, inside a
  // <script> that is stripped below. A DraftKings req is "Software Engineer Intern
  // (Summer 2027)" there while its JD prose still says "Summer 2026 Internship
  // Program" (copied from last year), so it was skipped WRONG_TERM. Only when the
  // page carries exactly ONE JobPosting - a board page lists many.
  const postings = [];
  for (const b of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const j = JSON.parse(b[1]);
      for (const o of [].concat(j['@graph'] || j)) if (o && /JobPosting/.test(String(o['@type'])) && o.title) postings.push(String(o.title));
    } catch { /* malformed JSON-LD costs nothing */ }
  }
  if (postings.length === 1) metas.unshift(postings[0]);
  const body = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  // Meta first: on an SPA it is the ONLY real text, and TARGET checks the head.
  return entities([...new Set(metas)].join(' ') + ' ' + body).replace(/\s+/g, ' ').trim();
};

async function checkTerm(url) {
  const html = await fetchText(url);
  if (!html) return { url, verdict: 'UNKNOWN', why: 'fetch failed' };
  const text = strip(html);
  // The term is USUALLY stated early, so the head is checked first - but not
  // only. Ramp buried "12 or 16-week Fall Program (August/September 2026 -
  // December 2026)" well past 3000 chars of nav and JSON, so a head-only scan
  // returned "no term stated" for a posting that states its term plainly.
  // TARGET already searches the whole document; WRONG must too, or the
  // asymmetry silently favours applying.
  const head = text.slice(0, 3000);
  // 2026-11-23: date-range patterns are dropped when the page mentions the target year (see WRONG_RANGE).
  const usable = t => MENTIONS_2027.test(t) ? WRONG_SEASON : WRONG;
  const first = (pats, t) => pats.map(re => (t.match(re) || [])[0]).find(Boolean);
  let wrongHit = first(usable(text), head) || first(usable(text), text);
  let rangeHit = MENTIONS_2027.test(text) ? (first(WRONG_RANGE, head) || first(WRONG_RANGE, text)) : null;
  let rightHit = (text.match(TARGET) || [])[0];

  // Last resort: scan the RAW html. Ashby (and other SPA boards) ship the whole
  // job description inside a JSON blob in a <script>, which strip() deletes
  // before any pattern runs - so a posting that plainly states "Fall Program
  // (August/September 2026 - December 2026)" read as "no term stated".
  // Only consulted when the visible text was silent, since the raw payload can
  // also mention unrelated postings.
  if (!rightHit && !wrongHit) {
    const raw = html.replace(/\\u002F/gi, '/').replace(/\\"/g, '"');
    wrongHit = first(usable(raw), raw);
    if (!rangeHit && MENTIONS_2027.test(raw)) rangeHit = first(WRONG_RANGE, raw);
    rightHit = (raw.match(TARGET) || [])[0];
    // If the raw payload claims both, believe neither - it is probably a board
    // page listing several roles. Leave it UNKNOWN for a human to read.
    if (rightHit && wrongHit) return { url, verdict: 'UNKNOWN', why: 'raw payload mentions both terms - read it by hand' };
  }

  const schoolYear = SCHOOL_YEAR.test(text);

  if (rightHit) return { url, verdict: 'OK', why: `mentions ${rightHit}` };
  // `range` (2026-11-23) tells screen.js the hit was only an earlier-year date range,
  // which it drops when the RENDERED page mentions the target year (this static fetch may not).
  if (wrongHit) return { url, verdict: 'WRONG_TERM', why: `posting says "${wrongHit}"`, range: !WRONG_SEASON.some(re => re.test(wrongHit)) };
  if (schoolYear) return { url, verdict: 'WRONG_TERM', why: 'part-time-during-term wording implies a school-year co-op' };
  if (rangeHit) return { url, verdict: 'UNKNOWN', why: `earlier-year date "${rangeHit}" but the posting also mentions ${YEAR} - read it by hand` };
  return { url, verdict: 'UNKNOWN', why: 'no term stated in the posting' };
}

(async () => {
  // Same guard idiom as queue-rank.js. Without it, `require('./term-check')`
  // runs this CLI against the *caller's* argv - so screen.js importing checkTerm
  // would kick off a second, unasked-for queue pass that can write state.json.
  if (require.main !== module) return;
  const args = process.argv.slice(2);
  if (!args.includes('--queue')) {
    const url = args[0];
    if (!url) { console.error('usage: node term-check.js <url> | --queue [N] [--write]'); process.exit(1); }
    console.log(JSON.stringify(await checkTerm(url), null, 2));
    return;
  }
  const write = args.includes('--write');
  const n = parseInt(args.find(a => /^\d+$/.test(a)) || '25', 10);
  const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  // Take rows in the same priority order the queue is worked in, not hash order.
  // With hundreds of queued rows, "the first 25" is meaningless unless it means
  // "the 25 the user is about to apply to".
  const { bucket, cleanCompany, roleRank } = require('./queue-rank.js');
  const prio = args.indexOf('--priority') > -1 ? Number(args[args.indexOf('--priority') + 1]) : null;
  // Hand-vetted rows (manual source or a follow-up) are never auto-checked - same
  // guard as screen.js/cs-filter.js/triage.js (2026-11-23).
  const vetted = require('./vetted.js').isVetted; // 2026-11-23: shared; honours mark.js vettedBy
  let rows = Object.values(s.items).filter(i => i.status === 'new' && i.url && !vetted(i));
  if (prio !== null) rows = rows.filter(i => bucket(cleanCompany(i.company)) === prio);
  // A row that comes back UNKNOWN stays 'new', so without this every rerun
  // re-fetched the same rows from the top of the queue and never advanced past
  // them. Record the verdict on the row and skip anything already seen.
  // --only-unknown re-examines rows that were already checked and came back
  // UNKNOWN. Added 2026-09-07 after the meta-description fix: strip() had been
  // returning an empty string for every Workday posting, so 151 wd1/wd5/wd12
  // rows were stamped "no term stated in the posting" when the posting stated it
  // plainly. Those rows are not unchecked (so --queue skips them) and they are
  // not all rows (so --recheck is far too broad and would re-fetch thousands).
  if (args.includes('--only-unknown')) rows = rows.filter(i => i.termVerdict === 'UNKNOWN');
  else if (!args.includes('--recheck')) rows = rows.filter(i => !i.termChecked);
  rows.sort((a, b) => bucket(cleanCompany(a.company)) - bucket(cleanCompany(b.company))
    || roleRank(a.title) - roleRank(b.title)
    || cleanCompany(a.company).localeCompare(cleanCompany(b.company)));
  rows = rows.slice(0, n);
  let wrong = 0;
  for (const r of rows) {
    const v = await checkTerm(r.url);
    const tag = v.verdict === 'OK' ? 'ok  ' : v.verdict === 'WRONG_TERM' ? 'WRONG' : '?   ';
    console.log(`${tag} ${r.company} :: ${String(r.title || '').slice(0, 46)}  -- ${v.why}`);
    if (write) {
      // Stamp every checked row, not just the rejects, so reruns advance and so
      // the dashboard can tell "confirmed target term" from "never looked".
      r.termChecked = localDate();
      r.termVerdict = v.verdict;
      // PREPEND, never overwrite (2026-11-23) - same idiom as screen.js.
      const prepend = note => { r.notes = note + (r.notes ? ' | previous note: ' + r.notes : ''); };
      if (v.verdict === 'WRONG_TERM') {
        r.status = 'skipped';
        r.statusChanged = r.termChecked;
        prepend(`Auto-triaged: wrong term. ${v.why}. Target is ${TERM.label}.`);
        wrong++;
      } else if (v.verdict === 'OK') {
        r.terms = TERM.label;
        r.confidence = 'confirmed';
        prepend(`Term verified from the live posting: ${v.why}.`);
      }
      // Save after EVERY row, not once at the end. A single fetch that kills
      // the process (see the 'close' note in fetchText) used to cost the whole
      // batch: 2026-08-10, two 40-row runs each checked ~28 rows and wrote
      // nothing. Verdicts already paid for must not be lost to the next crash.
      fs.writeFileSync(STATE, JSON.stringify(s, null, 2));
    }
  }
  if (write) {
    fs.writeFileSync(STATE, JSON.stringify(s, null, 2));
    const ok = rows.filter(r => r.termVerdict === 'OK').length;
    console.log(`\nchecked ${rows.length}: ${ok} confirmed ${TERM.label}, ${wrong} wrong term, ${rows.length - ok - wrong} no term stated`);
  }
  else console.log('\n(report only - pass --write to apply)');
})();

// TARGET/WRONG are exported so screen.js matches on the identical patterns
// instead of keeping a second copy that drifts. TERM is the target-term regex
// toolkit queue-rank.js / preflight.js / screen.js build their own checks from.
module.exports = { checkTerm, TARGET, WRONG, WRONG_RANGE, MENTIONS_2027, TERM, twoDigitYears };
