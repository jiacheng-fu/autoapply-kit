/* Daily internship monitor.
 *
 * Pulls the community listing repos that publish a listings.json (sources.json
 * monitor:*), merges/dedupes them, applies the profile's eligibility rules
 * (target term, work authorization, degree level), and diffs against state.json
 * so each run reports only what is genuinely NEW. Nothing here submits anything -
 * it builds the work queue. These feeds are TECH-FOCUSED; switch them off in
 * sources.json if your field is not.
 *
 *   node monitor.js            standalone run: WRITES state.json (new rows, closes vanished ones)
 *   node monitor.js --json     print eligible rows, write nothing (what scan.js runs)
 *   node monitor.js --reset    wipe state and re-seed (everything shows as new)
 */

// In --json mode all human output must go to stderr, or it lands inside the
// JSON payload on stdout and the caller cannot parse it.
const JSON_MODE = process.argv.includes('--json');
if (JSON_MODE) console.log = (...a) => console.error(...a);

const https = require('https');
const fs = require('fs');
const path = require('path');
const { localDate } = require('./local-date.js');
const { norm } = require('./dedupe.js');
const candidate = require('./candidate');
const feeds = require('./feeds.js');
const { term } = feeds;

const DIR = __dirname;
const STATE = path.join(DIR, 'state.json');

// The listings.json feeds, from sources.json (monitor:<name>). `name` is what
// lands in each row's `source`, and what the close loop below matches on.
const SOURCES = feeds.sourcesFor('monitor').map(e => ({ name: e.name || String(e.id).replace(/^monitor:/, ''), url: feeds.fillUrl(e.url) }));

// ---- eligibility rules -----------------------------------------------------
const TERM = term.label;                     // e.g. "Summer 2027", as the feeds spell it

// 'wide' = shotgun: hard eligibility only, plus non-technical roles removed.
// 'strict' = SWE-titled roles in software categories only (software profiles).
// Default is wide: false positives are cheap (decline the interview), false
// negatives are expensive (a missed posting is gone).
const MODE = process.env.MODE || 'wide';

// Never technical, never worth an application regardless of mode - for a
// software/data profile. For any other field this gate is off (see feeds.js
// softwareOnly) and role filtering is left to cs-filter.js / triage.js.
const NON_TECHNICAL = /\b(marketing|sales|recruit|talent acquisition|accounting|audit|tax|legal|counsel|paralegal|human resources|people ops|nurse|teacher|driver|warehouse|barista|retail|custodial|facilities|communications intern|public relations|social media)\b/i;

// strict mode: SWE and SWE-adjacent categories only (quant, hardware and product out).
const CATEGORY_ALLOW = ['Software', 'Software Engineering', 'AI/ML/Data', 'Data Science, AI & Machine Learning'];

// \bquant(?!um) catches quantitative/quantrepreneur while keeping quantum-computing SWE roles.
const TITLE_EXCLUDE = /\b(quant(?!um)|trading|trader|market maker|hardware|asic|rtl|fpga|verilog|analog|mechanical|electrical|civil|chemical|biomedical|optical|photonic|manufactur|supply chain|marketing|sales|recruit|talent|finance|accounting|audit|legal|counsel|human resources|people ops|product manager|product management|ux designer|ui designer|graphic design|technical writer|skillbridge|military|veteran|part-?time student|research scientist|postdoc|apprentice|risk|compliance|actuarial)\b/i;

// UK/EU-style programmes that are not US summer internships
const FOREIGN_PROGRAM = /\b(placement|insight (programme|program|experience)|graduate (programme|scheme)|year in industry|sandwich)\b/i;

// grad/PhD-only postings - dropped only for an undergraduate profile.
const UNDERGRAD = !/master|ph\.?d|doctor|mba/i.test(String((candidate.profile.education || {}).degree || ''));
const GRAD_ONLY = /\b(ph\.?d|doctoral|graduate student|masters? student|m\.?s\.? student|mba)\b/i;

// a term in the title that is explicitly NOT the target season
const WRONG_TERM = new RegExp(`\\b(${term.OTHER})\\s*20\\d\\d\\b`, 'i');

// The degree level the feeds' `degrees` field must offer.
const DEGREE = (() => {
  const d = String((candidate.profile.education || {}).degree || "Bachelor's");
  if (/ph\.?d|doctor/i.test(d)) return { re: /ph\.?d|doctor/i, label: 'PhD' };
  if (/master|mba/i.test(d)) return { re: /master/i, label: "Master's" };
  if (/associate/i.test(d)) return { re: /associate/i, label: "Associate's" };
  return { re: /bachelor/i, label: "Bachelor's" };
})();

// for postings whose terms field is untagged, the title must actually read as an internship
// Early-career wording added 2026-08-09, same reason as the note in discover.js.
// internships? (2026-10-24): "\binternship\b" does not match "Internships", so
// plural-titled programmes with an untagged term were silently dropped.
const IS_INTERNSHIP = /\b(intern|interns|internships?|co-?op|fellow|fellowship|summer analyst)\b|early[\s-]?career|new[\s-]?grad(uate)?|university[\s-]?grad(uate)?|campus[\s-]?hire|graduate[\s-]?program|emerging[\s-]?talent/i;

const TITLE_INCLUDE = /\b(software|swe|engineer|engineering|developer|development|programmer|backend|back-end|frontend|front-end|full-?stack|platform|infrastructure|devops|sre|site reliability|security|appsec|machine learning|\bml\b|\bai\b|data engineer|compiler|systems|cloud|distributed|api)\b/i;

// Location rules are shared with preflight.js so the two can never drift apart.
// (monitor.js previously had its own list that was missing Russia entirely.)
const { FOREIGN, US_STATES: PF_STATES, US_WORDS: PF_WORDS } = require('./preflight.js');
const NON_US = FOREIGN;
const US_HINT = { test: s => PF_STATES.test(s) || PF_WORDS.test(s) };

function atsOf(url) {
  const u = (url || '').toLowerCase();
  if (u.includes('myworkdayjobs')) return 'Workday';
  if (u.includes('greenhouse.io')) return 'Greenhouse';
  if (u.includes('lever.co')) return 'Lever';
  if (u.includes('ashbyhq')) return 'Ashby';
  if (u.includes('icims')) return 'iCIMS';
  if (u.includes('smartrecruiters')) return 'SmartRecruiters';
  if (u.includes('oraclecloud')) return 'Oracle';
  if (u.includes('taleo')) return 'Taleo';
  return 'Other';
}

// date_posted is a unix timestamp, but 4709 of 18417 listings (2026-10-24) sit
// at EXACTLY 00:00 UTC - a date-only value. localDate() would move every one of
// those back a day, so those keep their UTC date; real timestamps get the user's timezone (local-date.js).
const postedDate = ts => ts % 86400 === 0
  ? new Date(ts * 1000).toISOString().slice(0, 10)
  : localDate(new Date(ts * 1000));

function get(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'node' } }, res => {
      if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 5) {
        res.resume();
        return resolve(get(res.headers.location, redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      let b = '';
      res.setEncoding('utf8');
      res.on('data', c => b += c);
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

// Returns {ok:boolean, reason:string} so rejections are explainable, not silent.
function evaluate(x) {
  const title = x.title || '';
  const locs = (x.locations || []).join(' ');

  if (!x.active) return { ok: false, reason: 'inactive' };
  if (x.sponsorship === 'U.S. Citizenship is Required' && !candidate.workAuth.citizen) return { ok: false, reason: 'requires US citizenship (profile is not a US citizen)' };
  if (/does not offer sponsorship/i.test(x.sponsorship || '') && candidate.workAuth.needsSponsorship) return { ok: false, reason: 'no visa sponsorship (profile needs sponsorship)' };
  if (!(x.degrees || []).some(d => DEGREE.re.test(d))) return { ok: false, reason: `not open to ${DEGREE.label}` };

  // NON_TECHNICAL and the `fit` regex below held literal backspace bytes where
  // \b was meant, so neither ever matched; restored 2026-10-24. A clear software
  // word rescues the title, same as cs-filter.js: "Driver Development",
  // "Retail Technology Software", "Legal Tech Developer" are engineering roles,
  // and so are "Media & Web Development - Marketing" and PM (in scope 10-20).
  if (feeds.softwareOnly && NON_TECHNICAL.test(title) && !/\b(software|developer|swe|programmer|engineer(ing)?|web development|product manager|artificial intelligence)\b/i.test(title)) return { ok: false, reason: 'non-technical role' };

  if (MODE === 'strict') {
    const cat = x.category || '';
    if (!CATEGORY_ALLOW.some(c => cat === c || cat.includes(c))) return { ok: false, reason: 'category: ' + (cat || 'none') };
  }

  // A clear SWE role title outranks the soft exclusions: "Software Engineer Intern -
  // AI Hardware" is a SWE job, not a hardware job. Only the hard list always wins.
  const STRONG_SWE = /\b(software engineer|software developer|software development|swe|backend|back-end|frontend|front-end|full-?stack|machine learning engineer|ml engineer|devops|sre|site reliability|platform engineer|infrastructure engineer|security engineer|data engineer)\b/i;
  const HARD_EXCLUDE = /\b(quant(?!um)|trader|market maker|marketing|sales|recruit|talent|accounting|audit|legal|counsel|human resources|people ops|product manager|product management|ux designer|ui designer|graphic design|technical writer|actuarial|skillbridge|military|veteran|part-?time student|postdoc|apprentice)\b/i;

  if (MODE === 'strict') {
    if (HARD_EXCLUDE.test(title)) return { ok: false, reason: 'hard-excluded (non-SWE discipline)' };
    if (TITLE_EXCLUDE.test(title) && !STRONG_SWE.test(title)) return { ok: false, reason: 'title excluded (no SWE signal)' };
  }
  if (FOREIGN_PROGRAM.test(title)) return { ok: false, reason: 'UK/EU-style programme, not a US summer internship' };
  if (UNDERGRAD && GRAD_ONLY.test(title)) return { ok: false, reason: 'grad/PhD-only' };
  if (WRONG_TERM.test(title)) return { ok: false, reason: `explicitly non-${term.season.toLowerCase()} term in title` };
  if (MODE === 'strict' && !TITLE_INCLUDE.test(title)) return { ok: false, reason: 'title not SWE-like' };

  if (NON_US.test(locs) && !US_HINT.test(locs)) return { ok: false, reason: 'non-US location: ' + locs.slice(0, 40) };

  const terms = x.terms || [];
  if (terms.some(t => t === TERM)) return { ok: true, reason: 'match', confidence: 'confirmed' };

  // The terms field lags badly early in the season, so untagged postings are kept
  // in a separate bucket. But an untagged posting must at least READ as an
  // internship - otherwise full-time job reqs leak in.
  const stalePrev = terms.some(t => term.PREV_YEAR_RE.test(t));
  const untagged = terms.length === 0 || terms.includes('N/A') || term.YEAR_RE.test(title);
  if (untagged && !stalePrev && IS_INTERNSHIP.test(title)) {
    return { ok: true, reason: 'term not tagged', confidence: 'unconfirmed' };
  }

  return { ok: false, reason: 'term: ' + (terms.join(',') || 'none') };
}

(async () => {
  // Every monitor:* feed switched off in sources.json is a choice, not a
  // failure: say so and exit cleanly (an empty array under --json).
  if (!SOURCES.length) {
    console.error('monitor.js: no monitor:* feed is enabled in sources.json - nothing to fetch.');
    if (JSON_MODE) process.stdout.write('[]');
    return;
  }
  const reset = process.argv.includes('--reset');
  let state = { lastRun: null, runs: 0, items: {} };
  if (!reset && fs.existsSync(STATE)) {
    try { state = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (e) { console.error('state.json unreadable, starting fresh'); }
  }

  // Dedupe on company + normalised title (the same req is often posted once per
  // location and you only apply once) - but ONLY AFTER eligibility is decided,
  // otherwise an inactive duplicate can knock out a perfectly good posting.
  const normTitle = t => (t || '').toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(summer|fall|spring|winter|20\d\d|us|usa|remote|hybrid|onsite|i{1,3}|1|2|3)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();

  // Which feeds actually answered. The close loop below may only judge rows from
  // these: before 2026-10-24 a run with ONE failed feed carried on and marked
  // every row from that feed dead with no note (simulated: 897 rows when
  // SimplifyJobs fails). An empty array counts as a failure for the same reason.
  const all = [];
  const fetched = new Set();
  const failed = [];
  for (const s of SOURCES) {
    try {
      const data = await get(s.url);
      if (!Array.isArray(data) || !data.length) throw new Error('feed returned no listings');
      for (const x of data) all.push({ ...x, _source: s.name });
      fetched.add(s.name);
      console.log(`  ${s.name.padEnd(13)} ${String(data.length).padStart(6)} listings`);
    } catch (e) {
      failed.push(s.name);
      console.error(`  ${s.name.padEnd(13)} FETCH FAILED: ${e.message}`);
    }
  }
  if (!all.length) { console.error('no listings fetched - aborting so state is not clobbered'); process.exit(1); }

  // evaluate first, then dedupe among survivors (confirmed term wins over untagged)
  const merged = new Map();
  for (const x of all) {
    const v = evaluate(x);
    if (!v.ok) continue;
    const k = ((x.company_name || '').trim().toLowerCase()) + '|' + normTitle(x.title);
    const prev = merged.get(k);
    if (!prev || (prev._v.confidence !== 'confirmed' && v.confidence === 'confirmed')) {
      merged.set(k, { ...x, _v: v });
    }
  }

  // --json: emit every eligible posting as a row and write NOTHING. Added
  // 2026-08-03 so the scheduled scan can report findings without touching
  // state.json. Without this, the twice-daily scan task would keep writing the
  // queue while rows are being marked by hand, and one side's work would be lost.
  // A failed feed is reported on stderr above but is NOT fatal here: scan.js
  // treats a non-zero exit as "no rows", which would also throw away the feed
  // that did answer. Nothing is judged in this mode, so nothing can be killed.
  if (JSON_MODE) {
    const today = localDate();
    const rows = [];
    for (const [k, x] of merged) {
      rows.push({
        key: k, company: x.company_name, title: x.title, url: x.url,
        ats: atsOf(x.url), locations: (x.locations || []).join('; '),
        terms: (x.terms || []).join(', '), confidence: x._v.confidence,
        source: x._source,
        datePosted: x.date_posted ? postedDate(x.date_posted) : null,
        firstSeen: today, status: 'new', statusChanged: today, notes: ''
      });
    }
    process.stdout.write(JSON.stringify(rows));
    return;
  }

  let added = 0, reactivated = 0, closed = 0, eligible = 0, keptDead = 0, sameUrl = 0, stillListed = 0;
  const newItems = [];
  const liveKeys = new Set();
  const today = localDate();
  // Rows are keyed company|title, but the feeds rename companies ("Acme" vs
  // "Acme" plus a check-mark badge) and other channels key by ATS slug, so the same posting can be
  // in state under another key. Simulated 2026-10-24: every one of the 115 "NEW"
  // rows this path would add was already in state by URL. ingest.js skips those
  // (dup-by-url); so does this now.
  const knownUrls = new Set(Object.values(state.items).map(i => norm(i.url)).filter(Boolean));
  // Prefix of the note this script writes when it closes a row (see the close
  // loop). It is how the revive branch tells its own closures from a human's.
  const AUTO = 'AUTO-CLOSED ';
  const AUTO_RE = /^AUTO-CLOSED [^|]*(\| previous note: )?/;

  for (const [k, x] of merged) {
    const v = x._v;
    eligible++;
    liveKeys.add(k);

    const prev = state.items[k];
    if (!prev && knownUrls.has(norm(x.url))) { sameUrl++; continue; }
    if (!prev) {
      state.items[k] = {
        key: k,
        company: x.company_name,
        title: x.title,
        url: x.url,
        ats: atsOf(x.url),
        locations: (x.locations || []).join('; '),
        terms: (x.terms || []).join(', '),
        confidence: v.confidence,
        fit: /\b(software|swe|backend|frontend|full-?stack|developer|platform|infrastructure|devops|sre|security engineer|machine learning engineer|data engineer|compiler)\b/i.test(x.title||'') ? 'core' : 'adjacent',
        source: x._source,
        datePosted: x.date_posted ? postedDate(x.date_posted) : null,
        firstSeen: today,
        status: 'new',
        statusChanged: today,
        notes: ''
      };
      added++;
      newItems.push(state.items[k]);
    } else if (prev.status === 'dead') {
      // A dead row WITH a note was closed by a decision, not by this script.
      // Reviving it undid choices: simulated 2026-10-24, one run would have
      // reopened 18 rows the user had closed by hand, with a note. Only this
      // script's own AUTO-CLOSED note (still the latest one - mark.js puts a new
      // note first) or no note at all is safe to reverse.
      if (prev.notes && !prev.notes.startsWith(AUTO)) { keptDead++; continue; }
      prev.notes = String(prev.notes || '').replace(AUTO_RE, '');
      prev.status = 'new';
      prev.statusChanged = today;
      reactivated++;
    }
  }

  // Anything previously queued that has vanished from the feeds is closed.
  //
  // ONLY close rows this run could actually have seen. The GitHub repos are the
  // only feeds this script pulls, so without the source guard every posting
  // added by discover.js (which sweeps the ATS APIs directly) is absent from
  // liveKeys and gets killed. That silently marked 123 live postings dead on a
  // single scheduled run and would have emptied the backlog on every run after.
  //
  // 'duplicate' is also protected: a duplicate is bookkeeping, not a dead job,
  // and flipping it to dead loses the link back to the row that was applied to.
  //
  // 'rejected' and 'deferred' added 2026-10-24: a rejection is a company's
  // decision on a real application, and flipping it to dead erased that (6 rows
  // in one simulated run).
  const PROTECTED = ['submitted', 'skipped', 'dead', 'duplicate', 'opened', 'rejected', 'deferred'];
  // A row may only be judged by the run that could actually have seen it.
  //
  // This regex used to be /repo|github|summer|listing/, which was meant to mean
  // "came from a community repo". On 2026-08-02 repos.js was added, writing
  // sources like "repos.js speedyapply" for eight OTHER repos that monitor.js
  // does not pull - and every one of them matched /repo/. They were absent from
  // liveKeys by definition, so a single run silently marked 255 live CS
  // postings dead with no note. That is the same failure the comment above
  // describes at 123 rows; a loose pattern re-created it.
  //
  // Match the sources this file actually fetches, by name, and nothing else.
  // And only the sources that actually FETCHED this run - a feed that failed
  // saw nothing, so its rows are not absent, just unseen.
  const MY_SOURCES = SOURCES.filter(s => fetched.has(s.name)).map(s => s.name.toLowerCase());
  const seenThisRun = src => {
    if (!src) return !failed.length;             // legacy rows with no source: only a complete run
    const s = String(src).toLowerCase();
    return MY_SOURCES.some(n => s.includes(n));
  };
  // "Vanished" means gone from the feed, not "absent from liveKeys": a row whose
  // URL is still listed and active was simply keyed differently, or fails this
  // file's eligibility rules (45 rows on 2026-10-24, incl. rows re-queued by hand
  // after a scope change). Ineligible is triage's call; dead is not the word.
  const liveUrls = new Set(all.filter(x => x.active).map(x => norm(x.url)).filter(Boolean));
  for (const [k, it] of Object.entries(state.items)) {
    if (liveKeys.has(k)) continue;
    if (PROTECTED.includes(it.status)) continue;
    if (!seenThisRun(it.source)) continue;      // discover.js rows are not this run's to judge
    if (liveUrls.has(norm(it.url))) { stillListed++; continue; }
    it.status = 'dead';
    it.statusChanged = today;
    // Say why (audit.js flags a dead row with no note), carrying the old note
    // the way mark.js does, so a row re-queued by hand keeps its history.
    it.notes = `${AUTO}${today} by monitor.js: inactive or gone from the ${it.source || 'repo'} feed.` +
      (it.notes ? ' | previous note: ' + it.notes : '');
    closed++;
  }

  state.lastRun = new Date().toISOString();
  state.runs = (state.runs || 0) + 1;
  // indent 2 like every other writer; 1 reformatted the whole file in the diff
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2));

  const byStatus = {};
  for (const it of Object.values(state.items)) byStatus[it.status] = (byStatus[it.status] || 0) + 1;

  console.log('');
  console.log(`  eligible now : ${eligible}`);
  console.log(`  NEW this run : ${added}`);
  if (reactivated) console.log(`  reopened     : ${reactivated}`);
  if (keptDead) console.log(`  kept dead    : ${keptDead} (relisted, but closed with a note - not reopened)`);
  if (sameUrl) console.log(`  already held : ${sameUrl} (same URL is in state under another key - not added)`);
  if (closed) console.log(`  closed       : ${closed}`);
  if (stillListed) console.log(`  not closed   : ${stillListed} (URL still listed and active in the feed)`);
  console.log('  pipeline     : ' + Object.entries(byStatus).map(([k, v]) => `${k}=${v}`).join('  '));

  if (newItems.length) {
    console.log('');
    console.log('  --- new ---');
    for (const n of newItems.slice(0, 40)) {
      console.log(`   [${n.ats}]${n.confidence === 'unconfirmed' ? '[?term]' : ''} ${n.company} - ${n.title.slice(0, 58)}`);
    }
    if (newItems.length > 40) console.log(`   ...and ${newItems.length - 40} more`);
  }
  console.log('');
  console.log('  dashboard: node serve.js   ->  http://localhost:7777');
  if (failed.length) {
    console.error(`\n!! FEED FAILED: ${failed.join(', ')}. Rows from it were NOT judged this run - re-run once it answers.`);
    process.exitCode = 1;
  }
})();
