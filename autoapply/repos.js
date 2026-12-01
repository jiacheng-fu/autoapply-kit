/* Community internship repos -> state.json.
 *
 * Design rule: get as many channels as possible - a posting no channel sees
 * can never be applied to.
 *
 * monitor.js reads the big repos that publish a machine-readable listings.json
 * (SimplifyJobs, vanshb03). Most of the others publish only a README markdown
 * table, which is why they were never wired in. This parses those tables
 * generically so a new repo costs one entry in sources.json (repos:<name>,
 * format "readme-table"; "simplify-json" for a listings.json).
 *
 * Why this channel matters: it is not gated by anything. LinkedIn emails only
 * what its alerts decide to send; these repos are scraped-and-published by
 * volunteers and cost nothing to read. One of them alone carried Google's
 * summer SWE intern posting, which no other channel had surfaced.
 *
 * These repos are TECH-FOCUSED. For any other field, switch them off in
 * sources.json and list your employers in companies.json instead.
 *
 *   node repos.js            fetch, parse, report - writes nothing
 *   node repos.js --merge    also merge new rows into state.json
 *   node repos.js --json     print rows on stdout, write nothing (scan.js)
 */

// In --json mode every human-readable line must go to stderr, or it lands in
// the middle of the JSON payload on stdout and the caller cannot parse it.
const JSON_MODE = process.argv.includes('--json');
if (JSON_MODE) console.log = (...a) => console.error(...a);

const https = require('https');
const fs = require('fs');
const path = require('path');
const { FOREIGN, US_STATES, US_WORDS } = require('./preflight.js');
const { localDate } = require('./local-date.js');
const candidate = require('./candidate');
const feeds = require('./feeds.js');
const { term } = feeds;

// Reuse preflight's country lists, but applied to the LOCATION cell only.
const FOREIGN_ONLY = FOREIGN;
const US_HINT = new RegExp(`${US_STATES.source}|${US_WORDS.source}|\\bremote\\b`, 'i');

const STATE = path.join(__dirname, 'state.json');

// Every README repo was checked for HTTP 200 and a parseable table when added
// (2026-08-02). The list lives in sources.json; see its _README for the repo
// that is deliberately excluded and why. SimplifyJobs is a "simplify-json"
// entry: its README is an HTML <table> this parser cannot read, so its
// structured listings.json is loaded by fetchSimplify() instead, which is
// strictly better.
const ENTRIES = feeds.sourcesFor('repos');
const nameOf = e => e.name || String(e.id).replace(/^repos:/, '');
const SOURCES = ENTRIES.filter(e => (e.format || 'readme-table') === 'readme-table').map(e => [nameOf(e), feeds.fillUrl(e.url)]);
const SIMPLIFY = ENTRIES.filter(e => e.format === 'simplify-json').map(e => [nameOf(e), feeds.fillUrl(e.url)]);

// Degree level the user holds/pursues, for the listings.json `degrees` field.
const DEGREE_RE = (() => {
  const d = String((candidate.profile.education || {}).degree || "Bachelor's");
  if (/ph\.?d|doctor/i.test(d)) return /ph\.?d|doctor/i;
  if (/master|m\.?s\b|mba/i.test(d)) return /master/i;
  if (/associate/i.test(d)) return /associate/i;
  return /bachelor/i;
})();

// SimplifyJobs publishes the structured data behind its README. Unlike every
// README table, rows carry an EXPLICIT terms array, a sponsorship field that
// names citizenship requirements outright, and a degrees list - so term
// confidence is real, and citizenship-gated roles are dropped here from data
// (for a user who is not a citizen) instead of discovered mid-form later.
async function fetchSimplify(name, url) {
  const r = await get(url);
  if (r.status !== 200) { console.log(`  [${name}] HTTP ${r.status} - skipped`); return []; }
  let list;
  try { list = JSON.parse(r.body); } catch (e) { console.log(`  [${name}] bad JSON - skipped`); return []; }
  const rows = [];
  let dropCitizen = 0, dropSponsor = 0, dropDegree = 0;
  for (const x of list) {
    if (!x.active || !x.is_visible) continue;
    if (!Array.isArray(x.terms) || !x.terms.includes(term.label)) continue;
    if (/citizen/i.test(x.sponsorship || '') && !candidate.workAuth.citizen) { dropCitizen++; continue; }
    if (/does not offer sponsorship/i.test(x.sponsorship || '') && candidate.workAuth.needsSponsorship) { dropSponsor++; continue; }
    if (Array.isArray(x.degrees) && x.degrees.length && !x.degrees.some(d => DEGREE_RE.test(d))) { dropDegree++; continue; }
    rows.push({
      company: x.company_name, title: x.title, url: x.url,
      locations: Array.isArray(x.locations) ? x.locations.join('; ') : String(x.locations || ''),
      termsExplicit: term.label
    });
  }
  console.log(`  [${name}] ${rows.length} ${term.label} row(s) from listings.json (dropped ${dropCitizen} citizenship-gated, ${dropSponsor} no-sponsorship, ${dropDegree} wrong degree level)`);
  return rows;
}

const get = url => new Promise(resolve => {
  const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 20000 }, res => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.resume(); return resolve(get(res.headers.location));
    }
    let b = ''; res.on('data', d => b += d); res.on('end', () => resolve({ status: res.statusCode, body: b }));
  });
  req.on('error', () => resolve({ status: 0, body: '' }));
  req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: '' }); });
});

// Strip markdown/HTML down to readable text.
const text = s => String(s || '')
  .replace(/<img[^>]*>/gi, '')
  .replace(/<[^>]+>/g, '')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/[*_`]/g, '')
  .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ').trim();

// The apply link is the last real URL in the row. Image sources are excluded -
// speedyapply puts an <img> button inside the apply anchor, and every row also
// links the company's marketing site, so "first URL" would be wrong.
function applyUrl(row) {
  const withoutImgSrc = row.replace(/src\s*=\s*"[^"]*"/gi, '');
  const urls = [...withoutImgSrc.matchAll(/https?:\/\/[^\s)"'>\]]+/g)].map(m => m[0]);
  const real = urls.filter(u => !/\.(png|jpg|jpeg|gif|svg)$/i.test(u) && !/imgur|shields\.io|badge/i.test(u));
  // Simplify-style rows carry BOTH the direct ATS link and a simplify.jobs
  // wrapper, wrapper last. Prefer the direct link so the URL key matches what
  // the other repos and the ATS scanners produce; fall back to the wrapper
  // only when it is the row's sole link.
  const direct = real.filter(u => !/simplify\.jobs/i.test(u));
  const pick = direct.length ? direct : real;
  return pick.length ? pick[pick.length - 1].replace(/[.,]+$/, '') : null;
}

// Early-career wording added 2026-08-09, same reason as the note in discover.js:
// big tech ships new-grad and early-career reqs with no "intern" anywhere in the
// title, and this filter silently discarded every one of them at the source.
// Plural too (2026-10-24): "2027 Software Engineering Internships" has no
// whole-word "internship" in it, so it was dropped as not-intern.
const INTERNISH = /\b(intern|internships?|co-?op)\b|early[\s-]?career|new[\s-]?grad(uate)?|university[\s-]?grad(uate)?|campus[\s-]?hire|graduate[\s-]?program|emerging[\s-]?talent/i;
// Another season (any year), or the target season in a PAST year.
const WRONG_TERM = new RegExp(`\\b(${term.OTHER})\\s*20\\d\\d|${term.SEASON}\\s*${term.yearsBefore(2020)}\\b`, 'i');
// A title that names the target term outright is in scope even when it ALSO
// names another term (2026-10-24): "Fall 2026/Summer 2027" offers either start,
// and was dropped as wrong-term because WRONG_TERM saw the other half. Not over
// a PAST target-season term, though - "Summer 2027 (For SNC Summer 2026 Interns
// Only)" names a returning cohort a new applicant was never in, so those rows
// must stay dropped.
const TARGET_TERM = new RegExp(`\\b${term.SEASON}\\s*(?:of\\s*)?${term.year}\\b|\\b${term.year}\\s*${term.SEASON}\\b`, 'i');
const PAST_TARGET_SEASON = new RegExp(`${term.SEASON}\\s*${term.yearsBefore(2020)}\\b`, 'i');
// Software-search noise. Applied only when the profile targets software/data
// (feeds.softwareOnly); for any other field, role filtering is left to
// cs-filter.js / triage.js and role-presets.json.
const NON_SWE = /\b(quantitative (research(er)?|trad(er|ing))|trader|mechanical|civil|chemical|biomed|materials|optics|marketing|sales|recruit|hr\b|finance intern|accounting|legal|design|ux|ui\/ux artist)\b/i;
const PHD = /\bph\.?d\b/i;
const PHD_OK = DEGREE_RE.source.includes('ph');

// Column order is NOT stable across repos. sndsh404 is
// "Company | Role | Location | Apply | Added"; Chieler is
// "Company | Role | Posted | Applied | Link" with no location column at all.
// Reading cells[2] as the location put a POSTING DATE into the location field
// of 262 rows - and because the eligibility gate below tests that field against
// a list of foreign countries, a date never matches, so every one of those rows
// skipped the location check silently. Map columns by header instead, and leave
// location EMPTY when the table has none rather than inventing one.
function headerMap(cells) {
  const map = {};
  cells.forEach((c, i) => {
    const h = text(c).toLowerCase();
    if (/^company|organi[sz]ation|employer/.test(h)) map.company = i;
    else if (/^(role|position|title|job)/.test(h)) map.title = i;
    else if (/^location|^office|^city/.test(h)) map.location = i;
  });
  return map;
}

// A company cell of just '↳' means "same company as the row above" - the
// SimplifyJobs/vanshb03 convention for listing several reqs under one name.
// Before 2026-10-24 it was taken literally: 52 rows carried the company '↳',
// so their keys collided with each other and with nothing real, and company-
// level checks (application caps, exclusion lists) never matched them.
const CONTINUATION = /^\s*↳\s*$/;

// Repo cells decorate the company name: zshah101's "Amazon ✓" and "TruStage 🆁",
// flags like 🆕🛂🇺🇸, zero-width spaces ("Global<ZWSP>Foundries"). Keys were
// built from the raw cell, so by 2026-10-24 329 keys carried a '✓' and "amazon
// ✓|..." was a different company from "amazon|...". One helper for both the
// --json and --merge paths; existing keys in state.json are left as they are.
const cleanCompany = c => String(c || '')
  .replace(/[✓✔\u{1F100}-\u{1F1FF}\uFE0F\u200B-\u200D\u2060\uFEFF]|\p{Extended_Pictographic}/gu, '')
  .replace(/^\s*↳\s*/, '')
  .replace(/\s+/g, ' ').trim();
const keyOf = r => cleanCompany(r.company).toLowerCase() + '|' +
  r.title.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

function parseTable(md) {
  const rows = [];
  let map = null;
  let lastCompany = null;
  for (const line of md.split('\n')) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1);
    if (cells.length < 3) continue;
    if (/^\s*[-: ]+$/.test(cells.join(''))) continue;              // separator row
    const joined = cells.map(text).join(' ').toLowerCase();
    if (/^(company|organi[sz]ation|employer)\b/.test(joined)) {    // header row
      map = headerMap(cells);
      lastCompany = null;
      continue;
    }
    const m = map || { company: 0, title: 1 };
    let company = text(cells[m.company ?? 0]);
    if (CONTINUATION.test(company)) company = lastCompany || '';
    else if (company) lastCompany = company;
    const url = applyUrl(line);
    if (!url) continue;
    const title = text(cells[m.title ?? 1]);
    if (!company || !title) continue;
    const locations = m.location !== undefined ? text(cells[m.location]) : '';
    rows.push({ company, title, url, locations });
  }
  return rows;
}

// Row shape shared by --json and --merge.
const rowOf = (r, today) => {
  const confirmed = !!(r.termsExplicit || term.YEAR_RE.test(r.title));
  return {
    key: keyOf(r),
    company: cleanCompany(r.company), title: r.title, url: r.url, ats: 'repo',
    locations: r.locations,
    terms: r.termsExplicit || (term.YEAR_RE.test(r.title) ? term.label : ''),
    confidence: confirmed ? 'confirmed' : 'unconfirmed',
    source: 'repos.js ' + r.src, firstSeen: today, status: 'new',
    statusChanged: today, notes: ''
  };
};

(async () => {
  const all = [];
  for (const [name, url] of SOURCES) {
    const r = await get(url);
    if (r.status !== 200) { console.log(`  [${name}] HTTP ${r.status} - skipped`); continue; }
    const rows = parseTable(r.body);
    console.log(`  [${name}] ${rows.length} row(s) parsed`);
    rows.forEach(x => all.push({ ...x, src: name }));
  }
  for (const [name, url] of SIMPLIFY) {
    (await fetchSimplify(name, url)).forEach(x => all.push({ ...x, src: name }));
  }

  // Filter to roles the user can actually take. Same rules the rest of the
  // pipeline uses, applied here so junk never reaches the queue.
  const keep = [];
  const drop = { term: 0, notIntern: 0, nonSwe: 0, phd: 0, nonUs: 0 };
  for (const r of all) {
    const hay = `${r.title} ${r.locations}`;
    if (!INTERNISH.test(r.title)) { drop.notIntern++; continue; }
    if (WRONG_TERM.test(hay) && !(TARGET_TERM.test(r.title) && !PAST_TARGET_SEASON.test(hay))) { drop.term++; continue; }
    if (PHD.test(r.title) && !PHD_OK) { drop.phd++; continue; }
    if (feeds.softwareOnly && NON_SWE.test(r.title)) { drop.nonSwe++; continue; }
    // Location. Drop only on a POSITIVE foreign signal, never on absence of a
    // US one. preflight's assess() blocks "no US location could be confirmed",
    // which is right before submitting but wrong here: a repo cell reading
    // "Remote" or "" contains no state name and would discard a valid US role.
    // Ambiguity is resolved later by preflight against the live posting.
    if (r.locations && FOREIGN_ONLY.test(r.locations) && !US_HINT.test(r.locations)) {
      drop.nonUs++; continue;
    }
    keep.push(r);
  }

  console.log(`\n${all.length} row(s) across ${SOURCES.length + SIMPLIFY.length} feed(s) -> ${keep.length} eligible`);
  console.log(`dropped: ${drop.notIntern} not-intern, ${drop.term} wrong-term, ${drop.nonSwe} non-SWE${feeds.softwareOnly ? '' : ' (off: not a software profile)'}, ${drop.phd} PhD, ${drop.nonUs} non-US`);

  // --json: emit rows on stdout and write NOTHING; scan.js -> inbox -> ingest.js
  // merges them. Must run before the --merge early-return below.
  if (JSON_MODE) {
    const today = localDate();
    process.stdout.write(JSON.stringify(keep.map(r => rowOf(r, today))));
    return;
  }

  if (!process.argv.includes('--merge')) {
    console.log('\n(report only - pass --merge to write)');
    keep.slice(0, 25).forEach(r => console.log(`  ${r.company.slice(0, 22).padEnd(23)} ${r.title.slice(0, 52)}`));
    return;
  }

  // Dedupe by URL as well as key, the way ingest.js does. Key-only dedupe let
  // the 2026-10-24 run add 1,013 rows, 932 of them reqs already tracked under a
  // slightly different company or title string (they were removed again).
  const { norm } = require('./dedupe.js');
  const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const seenUrls = new Set(Object.values(s.items).map(i => norm(i.url)));
  const today = localDate();
  let added = 0;
  for (const r of keep) {
    const key = keyOf(r);
    if (s.items[key] || seenUrls.has(norm(r.url))) continue;
    seenUrls.add(norm(r.url));
    s.items[key] = rowOf(r, today);
    added++;
  }
  fs.writeFileSync(STATE, JSON.stringify(s, null, 2));
  console.log(`\nmerged ${added} new item(s) into state.json`);
})();
