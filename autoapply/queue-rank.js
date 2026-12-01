/* Queue priority: what to apply to FIRST.
 *
 * User rule: start with the most important rows and leave unimportant ones for
 * last; important includes big tech / FAANG and other household names.
 *
 * This is NOT tiers.js. tiers.js ranks companies the user has ALREADY APPLIED TO,
 * to answer "which offer do I take" - six weighted axes over a short list. This
 * ranks hundreds of UNAPPLIED rows to answer a cruder question: "what do I spend the
 * next hour on". Coarse buckets are the right resolution for that; a six-axis score
 * for hundreds of companies would be false precision.
 *
 * Company kinds the user wants LAST are profile.json > preferences.
 * deprioritizeCompanyKinds: "trading" sorts trading firms (and quant/trading ROLES)
 * behind everything else - not excluded, just not where the time goes. "defense"
 * does the same for defense contractors when they are not excluded outright
 * (preferences.excludeDefenseContractors).
 *
 *   node queue-rank.js           show the prioritised queue
 *   node queue-rank.js --write   normalise company names + store priority
 *   node queue-rank.js --top=80 --urls   longer list, with each row's url and note head
 */

const fs = require('fs');
const path = require('path');
const { localDate } = require('./local-date.js');
const candidate = require('./candidate.js');
const scope = require('./role-scope.js');
// AUTOAPPLY_STATE (2026-11-23): lets a test run point at a COPY of state.json; the default is unchanged.
const STATE = process.env.AUTOAPPLY_STATE || path.join(__dirname, 'state.json');

const DEPRIORITIZE = new Set((Array.isArray(candidate.prefs.deprioritize) ? candidate.prefs.deprioritize : []).map(k => String(k).toLowerCase().trim()));
const DEPRIO_TRADING = DEPRIORITIZE.has('trading');
const DEPRIO_DEFENSE = DEPRIORITIZE.has('defense');

// 1 - FAANG and the household names. Apply here first, always.
// WORD BRANDS (2026-11-23): brands that are ordinary English words carry (?![a-z]) so they no longer
// prefix-match other companies - Apple Bank, IntelliGenesis, Intelliguard, Metamorphic, Metalenz, Zoomifier,
// Blockhouse and Intuitive Machines all ranked as BIG TECH, and Intuitive Surgical as bucket 1 instead of
// its SCALEUP entry. Slug names stay prefix-matched on purpose (tenstorrentuniversity,
// JPMorganChase, rivianvw.tech) - a blanket \b broke 9 of them. Measured: exactly 11 companies moved.
const BIGTECH = /^(google|alphabet|apple(?!\s*bank)(?![a-z])|amazon|aws|meta(?![a-z])|facebook|microsoft|netflix|nvidia|tesla|spacex|openai|anthropic|stripe|uber|lyft|airbnb|salesforce|oracle|adobe|intel(?![a-z])|amd|qualcomm|ibm|cisco|dell|hp\b|hewlett|vmware|broadcom|palantir|snowflake|databricks|datadog|coinbase|bloomberg|linkedin|roblox|pinterest|snap(?![a-z])|doordash|instacart|twilio|zoom(?![a-z])|servicenow|workday|atlassian|intuit(?![a-z])|paypal|block(?![a-z])|square(?![a-z])|spotify|tiktok|bytedance|waymo|anduril|figma(?![a-z])|notion(?![a-z])|reddit|discord|robinhood|palo alto|crowdstrike|arm(?![a-z])|texas instruments|micron|applied materials|lam research|western digital|seagate|marvell|analog devices|ebay|expedia|booking(?![a-z])|yelp|dropbox|box(?![a-z])|okta|mongodb|elastic(?![a-z])|hashicorp|gitlab|github|cloudflare|akamai|fastly|verkada|samsara|rippling|plaid(?![a-z])|ramp(?![a-z])|scale ai|perplexity|pure storage|everpure)/i;

// 2 - Strong scaleups and serious engineering orgs.
const SCALEUP = /^(tenstorrent|neuralink|modal(?![a-z])|replit|vercel|supabase|linear(?![a-z])|sierra(?![a-z])|decagon|glean(?![a-z])|harvey(?![a-z])|cursor(?![a-z])|anysphere|applied intuition|zoox|nuro|skydio|shield ai|epirus|astranis|rocket lab|relativity|firefly|varda|castelion|hadrian|benchling|sigma computing|cockroach|confluent|temporal(?![a-z])|grafana|sentry(?![a-z])|posthog|vanta(?![a-z])|brex(?![a-z])|mercury(?![a-z])|deel(?![a-z])|gusto|carta(?![a-z])|affirm(?![a-z])|chime(?![a-z])|plus\b|netic|spreeai|copart|capital one|liveramp|intuitive(?!\s*machines)(?![a-z])|intuitive surgical|medtronic|boston scientific|garmin|keysight|nxp|st ?micro|renesas|infineon|onsemi|skyworks|qorvo|lattice|synopsys|cadence|ansys|autodesk|unity(?![a-z])|epic games|riot games|valve(?![a-z]))/i;

// 4 - Trading firms, when preferences.deprioritizeCompanyKinds includes "trading".
// Real roles, but sorted behind everything else rather than ahead of it.
//
// Every gap between words is \s* rather than a literal space. REASON, 2026-08-08:
// this list was written against display names ("Old Mission Capital", "DRW"), but
// discovery stores whatever the ATS slug says - 'oldmissioncapital', 'drweng',
// 'engineersgate', 'towerresearchcapital'. "old mission" never matched
// "oldmissioncapital", and /drw\b/ never matched "drweng" because there is no word
// boundary inside it. So a batch of quant rows was silently sorting as bucket 3
// OTHER, i.e. ABOVE the trading bucket they were meant to sit below.
const TRADING = /(jane\s*street|citadel|jump\s*trading|akuna|\bimc\b|\bdrw|five\s*rings|optiver|susquehanna|\bsig\b|old\s*mission|tower\s*research|de\s*shaw|d\.\s*e\.\s*shaw|hudson\s*river|xtx|quant\s*lab|headlands|peak6|belvedere|wolverine|group\s*one|transmarket|cutler|virtu|\bpdt\b|aquatic|castleton|hyannis|melius|two\s*sigma|millennium|point72|balyasny|schonfeld|verition|squarepoint|qube|man\s*group|winton|\baqr\b|arrowstreet|walleye|blackedge|anthelion|engineers\s*gate|radix\s*trading|volant|trexquant|vatic|tradelink|eagle\s*seven|nucleus\s*trading|marshall\s*wace|brevan\s*howard|maven\s*securities|flow\s*traders|ronin\s*capital|chicago\s*trading|\bctc\b|first\s*new\s*york|geneva\s*trading|allston\s*trading|teza|valkyrie\s*trading)/i;

// 2.5 - Big NON-tech companies. User rule: big companies that are not tech companies
// are still good targets. Before this they sat in OTHER next to thousands of unknown
// startups. Numbered 2.5 (not renumbered) so every script that sorts or filters on the
// bucket number keeps working; it sorts right after the scale-ups.
const ENTERPRISE = /^(visa\b|mastercard|american express|amex\b|jp\s*morgan|j\.\s*p\.\s*morgan|jpmorgan|chase\b|goldman sachs|morgan stanley|bank of america|wells fargo|citi(group|bank)?\b|bny\b|bank of new york|vanguard|fidelity|charles schwab|schwab\b|blackrock|state street|state farm|allstate|progressive\b|liberty mutual|nationwide|prudential|metlife|travelers|northwestern mutual|t-mobile|tmobile|verizon|at&t|comcast|charter communications|nbcuniversal|nbcu\b|disney|walt disney|warner bros|paramount|fox corporation|nintendo|electronic arts|activision|blizzard|sony|take-two|walmart|target\b|costco|lowe'?s|kroger|nike|starbucks|mcdonald|coca-cola|pepsico|procter|johnson\s*&\s*johnson|pfizer|abbvie|merck|eli lilly|unitedhealth|optum|cvs\b|cigna|humana|elevance|mckesson|cardinal health|general motors|\bgm\b|ford\b|toyota|honda|hyundai|rivian|lucid|john deere|deere\b|caterpillar|ge vernova|ge healthcare|ge aerospace|general electric|siemens|bosch|philips|abb\b|schneider electric|honeywell|3m\b|exxon|chevron|shell\b|conocophillips|delta air|united airlines|american airlines|southwest airlines|fedex|ups\b|united parcel|marriott|hilton|accenture|deloitte|pwc\b|kpmg|ernst\s*&\s*young|nokia|ericsson|kla\b|asml|globalfoundries|boeing|gulfstream|stryker|toyota|lululemon|best buy|ebay|nordstrom|macy'?s|dick'?s sporting|chewy|wayfair|dow jones|pimco)/i;

// 5 - Defense contractors, when preferences.excludeDefenseContractors is true: DROPPED
// (triage.js marks them skipped; this bucket is only a backstop so one that slips
// through can never surface near the top).
const defense = require('./defense.js');

function bucket(company) {
  const c = String(company || '').trim();
  if (defense.excluded(c)) return 5;
  if (DEPRIO_DEFENSE && defense.isDefense(c)) return 4;
  if (DEPRIO_TRADING && TRADING.test(c)) return 4;
  if (BIGTECH.test(c)) return 1;
  if (SCALEUP.test(c)) return 2;
  if (ENTERPRISE.test(c)) return 2.5;
  return 3;
}

const DEPRIO_LABEL = [...DEPRIORITIZE].join(', ').toUpperCase() || 'NONE';
const LABEL = { 1: 'BIG TECH / FAANG', 2: 'STRONG SCALEUP', 2.5: 'BIG NON-TECH COMPANY', 3: 'OTHER', 4: `DEPRIORITISED (${DEPRIO_LABEL})`, 5: 'DEFENSE (dropped)' };

// User rule: apply to the core of the field first. Within a company bucket, sort by
// how close the role is to the CORE of the user's field (role-presets.json > <preset>.
// core / .adjacent; a preset without them treats every keep match as core). For the
// software preset: plain software engineering first, then ML / data / DevOps /
// security / mobile, then everything else.
//
// Quant/trading ROLES sort last no matter who is hiring, when the user deprioritises
// "trading". The TRADING bucket above only demotes quant FIRMS; this catches the other
// half - a "Quantitative Trading Intern" at a bank or an asset manager, which used to
// score the same as any unclassified role and so could outrank a core role at a less
// famous company. Deliberately does not match "quantitative" alone: plenty of
// ordinary postings list "strong quantitative skills" in the title-adjacent blurb.
const QUANT_ROLE = /\b(quant(itative)?\s*(trader|trading|researcher|research|analyst|developer|strategist)|trading\s*(intern|analyst|associate)|trader\b|portfolio\s*manag|market\s*mak)/i;

function roleRank(title) {
  const t = String(title || '');
  // Checked FIRST: "Quantitative Developer" also matches core wording at some firms,
  // and the quant reading is the one that decides priority here.
  if (DEPRIO_TRADING && QUANT_ROLE.test(t)) return 3;
  let best = 2;
  for (const p of scope.presets) {
    if ((p.core || p.keep).some(re => re.test(t))) return 0;
    if (p.adjacent && p.adjacent.some(re => re.test(t))) best = 1;
  }
  if (best === 2 && scope.userKeep.some(re => re.test(t))) return 0;
  return best;
}

// Term. Only an explicit marker of the user's target term (profile.json >
// logistics.targetSeason / targetYear) counts as confirmed - everything else has to
// be read from the live posting by term-check.js BEFORE filling anything: a title
// with no term can sit on a posting whose body names a different term.
const { TERM } = require('./term-check.js');
const TARGET_TERM = new RegExp(`\\b(?:${TERM.season})\\s*'?\\s*(20)?${TERM.yy}\\b|\\b${TERM.year}\\s*(?:${TERM.season})\\b`, 'i');
const ANY_TARGET_YEAR = new RegExp(`\\b${TERM.year}\\b`);
const SEASON_WORD = new RegExp(`\\b(?:${TERM.season})\\b`, 'i');
// A season named in the TITLE beats whatever the feed put in `terms`: "Winter 2027 Software
// Engineer Co-op" was tagged S27 because the feed's terms field said Summer (2026-11-12).
// For a summer target, January-March starts (co-ops) are off-season too.
const OFF_SEASON = new RegExp(`\\b(${[...TERM.otherSeasons, ...(TERM.isSummer ? ['january', 'february', 'march'] : [])].join('|')})\\b`, 'i');
// Co-ops are in scope when profile.json > targetRoles.includeCoops is true. A title
// that names another season of the TARGET year (and no earlier year) is then a valid
// co-op, ranked like "target year, season unstated" instead of sinking with genuinely
// wrong terms such as "Fall 2026".
const OFFCYCLE = candidate.roles.includeCoops
  ? new RegExp(`\\b(${TERM.otherSeasons.join('|')})\\s*'?\\s*(20)?${TERM.yy}\\b|\\b${TERM.year}\\s*(${TERM.otherSeasons.join('|')})\\b`, 'i')
  : null;
const EARLIER_YEAR = new RegExp(`\\b20${TERM.BEFORE}\\b`);
function termRank(row) {
  const hay = `${row.title} ${row.terms || ''}`;
  if (OFFCYCLE && OFFCYCLE.test(row.title || '') && !EARLIER_YEAR.test(row.title || '')) return 1;   // co-op term in the target year
  if (OFF_SEASON.test(row.title || '') && !SEASON_WORD.test(row.title || '')) return 3;   // off-term
  if (TARGET_TERM.test(hay)) return 0;       // confirmed target term
  if (ANY_TARGET_YEAR.test(hay)) return 1;   // target year but season unstated
  return 2;                                  // no year at all - verify before filling
}

// Repo tables carry decoration: "Amazon ✓", "Intel ✓", bold markers, trailing
// punctuation. Left alone these split one employer across several rows and
// break every company-keyed lookup we have.
function cleanCompany(s) {
  return String(s || '')
    .replace(/[✅✓✔❌⭐\uD83C-􏰀-\uDFFF]/g, '')
    .replace(/\s*\((formerly|aka)[^)]*\)/gi, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s,.\-|]+$/, '')
    .trim();
}

module.exports = { bucket, cleanCompany, roleRank, termRank, LABEL };

// Everything below is the CLI report. Guarded so other scripts can import the
// helpers above without triggering a long dump on every require().
if (require.main !== module) return;

const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const items = Object.values(s.items);
const write = process.argv.includes('--write');

let renamed = 0;
for (const i of items) {
  const c = cleanCompany(i.company);
  if (c && c !== i.company) { if (write) i.company = c; renamed++; }
  if (write) i.priority = bucket(c);
}

// deferUntil parks a row without pretending it was rejected (2026-08-09). Early-career /
// new-grad reqs are real roles at real targets, but full-time positions for a cohort the
// user is not in yet (cs-filter.js defers them until that cohort's hiring opens). Keeping
// them as 'new' would bury unactionable rows among the internships the user can apply to
// today; marking them 'skipped' would lose them.
const today = localDate();
const deferred = i => i.deferUntil && i.deferUntil > today;
const STALE_DAYS = 60;

// FOCUS - what the queue session may apply to at all (profile.json > preferences.focusTiers).
// Long-tail batches returned far fewer next steps (any reply from the company, automatic OAs
// included) than applications to big companies, so volume down the long tail is wasted. So:
//   tier 0 FOCUS      bucket 1 and 2.5 - apply, after the usual live/term/eligibility check
//   tier 1 CANDIDATE  bucket 2 or 3 AND first seen <= FRESH_DAYS ago - apply ONLY after confirming
//                     at the posting that it is a structured intern program at an established
//                     company; record the evidence on the row as "program-check: <what you saw>"
//   tier 2 OUT        everything else - do not apply unless the user names the row or the company
// No automatic "structured program" signal is used: multi-posting count and enterprise ATS were
// both tried and neither separated the long-tail rows that got a response from the rest, so
// that call is the session's, made at the posting.
// With preferences.focusTiers = false every row is tier 0 and only the ordering below applies.
const FRESH_DAYS = 14;
const FOCUS = candidate.prefs.focusTiers !== false;
const daysAgo = d => Math.round((Date.parse(today) - Date.parse(d)) / 86400000);
const focusTier = (b, seen) => !FOCUS ? 0 : (b === 1 || b === 2.5) ? 0 : ((b === 2 || b === 3) && seen && daysAgo(seen) <= FRESH_DAYS) ? 1 : 2;
const FOCUS_LABEL = { 0: 'FOCUS - apply', 1: 'CANDIDATE - fresh, confirm a structured program first', 2: 'OUT - only if the user names it' };

// 2026-11-12: the top of bucket 1 was padded with rows that were not applyable - copies of
// reqs already applied to (same company + same title, usually an aggregator mirror), non-US
// reqs, and off-term rows. They now sink to the end of their bucket (_x = 1) instead of
// leading it. Nothing is deleted - this only changes the order.
const normTitle = t => String(t || '').toLowerCase().replace(/engineering/g, 'engineer')
  .replace(new RegExp(`(?:${TERM.season})|${TERM.year}|${TERM.year - 1}|intern(ship)?|\\bus\\b|\\busa\\b|\\(.*?\\)|\\[.*?\\]|[^a-z0-9]+`, 'g'), ' ')
  .replace(/\s+/g, ' ').trim();
// Companies on HOLD by the user's own standing rule (profile.json > preferences.holds:
// [{ "company": "<regex>", "reason": "<why>" }]) - e.g. a referral that must be filed before
// applying, a portal that only the user can get through, or a company they want to decide
// on themselves. They sink to the end of their tier instead of leading the queue.
// Application CAPS are not listed here: limits.js defers a capped company's rows
// (deferUntil) once its quoted cap is actually full.
const HOLD = (((candidate.profile || {}).preferences || {}).holds || []).map((h, idx) => {
  if (!h || typeof h.company !== 'string' || !h.company.trim()) {
    // An empty regex matches EVERY company (the application-limits.json lesson, 2026-09-14).
    console.error(`profile.json > preferences.holds[${idx}] needs a non-empty "company" regex: ${JSON.stringify(h)}`);
    process.exit(1);
  }
  return [new RegExp(h.company, 'i'), 'held: ' + (h.reason || 'preferences.holds')];
});
// 2026-11-23: 'dead' excluded - a dead row was closed, not applied to, so it sank never-applied
// queued rows as copy-of-applied. Applied = submitted/opened/rejected, the same notion as applied-copy.js.
const appliedKey = new Set(items.filter(i => ['submitted', 'opened', 'rejected'].includes(i.status))
  .map(i => cleanCompany(i.company).toLowerCase() + '|' + normTitle(i.title)));
// 2026-11-20: normTitle keeps place names, so a req re-listed per location under a
// new id ("Software Developer Intern 2027 - <city>" = one already applied to) led the
// queue. applied-copy.js also drops US places; same sink-don't-delete treatment.
const { appliedIndex, findAppliedCopy } = require('./applied-copy.js');
const appliedIdx = appliedIndex(s);
const NON_US = /\b(UK|United Kingdom|England|London|Bristol|Cambridge, UK|Edinburgh|Canada|Toronto|Vancouver|Ontario|Montreal|Quebec|Ottawa|India|Bangalore|Bengaluru|Hyderabad|Pune|Ireland|Dublin|Germany|Berlin|Munich|Poland|Warsaw|Zurich|Switzerland|Singapore|China|Shanghai|Beijing|Taiwan|Taipei|Hsinchu|Japan|Tokyo|Israel|Tel Aviv|Mexico|Netherlands|Amsterdam|Paris|France|Sweden|Finland|Spain|Madrid|Australia|Sydney|Brazil|Belgrade|Serbia|Korea|Seoul)\b/;
const queue = items.filter(i => i.status === 'new' && !deferred(i))
  .map(i => {
    const dup = appliedKey.has(cleanCompany(i.company).toLowerCase() + '|' + normTitle(i.title))
      || !!findAppliedCopy(appliedIdx, cleanCompany(i.company), i.title, null);
    const nonUS = NON_US.test(`${i.title} ${i.locations || ''}`) && !/\b(United States|USA|US\b|Remote - US)\b/.test(i.locations || '');
    const t = termRank(i);
    const hold = (HOLD.find(([re]) => re.test(cleanCompany(i.company))) || [])[1];
    return { ...i, _b: bucket(cleanCompany(i.company)), _r: roleRank(i.title), _t: t, _x: (dup || nonUS || t === 3 || hold) ? 1 : 0, _why: [dup && 'copy-of-applied', nonUS && 'non-US', t === 3 && 'off-term', hold].filter(Boolean).join(',') };
  })
  // Deprioritised roles and firms sort last on BOTH axes before anything else is
  // considered: company prestige does not rescue a quant role, and a famous firm does
  // not pull a trading job up the list.
  // RECENCY (2026-11-17, user rule: big AND recent rows first; a row found months ago is
  // probably closed). A row first seen more than STALE_DAYS ago sinks below every fresher
  // row, big tech included. Within a band, newest first replaces the old alphabetical tie-break.
  .map(i => {
    const seen = String(i.firstSeen || i.datePosted || '').slice(0, 10);
    return { ...i, _seen: seen, _stale: !seen || daysAgo(seen) > STALE_DAYS ? 1 : 0, _f: focusTier(i._b, seen) };
  })
  .sort((a, b) => a._f - b._f                  // FOCUS tier first (2026-11-23)
    || a._x - b._x                   // then rows a session can apply to now, before held/copy/non-US/off-term
    || (a._r === 3) - (b._r === 3)   // deprioritised (quant) ROLES last, whoever is hiring
    || (a._b === 4) - (b._b === 4)   // deprioritised FIRMS next-to-last
    || a._stale - b._stale           // then recent finds before stale ones (2026-11-17)
    || a._b - b._b                   // then big tech before everything
    || a._x - b._x                   // then applyable before copy/non-US/off-term (2026-11-12)
    || a._r - b._r                   // then core roles before adjacent before other
    || a._t - b._t                   // confirmed target term before unverified
    || b._seen.localeCompare(a._seen)  // then newest first (2026-11-17)
    || cleanCompany(a.company).localeCompare(cleanCompany(b.company))
    || String(a.title || '').localeCompare(String(b.title || '')));

const counts = {}, roles = {}, terms = {};
queue.forEach(i => {
  counts[i._b] = (counts[i._b] || 0) + 1;
  roles[i._r] = (roles[i._r] || 0) + 1;
  terms[i._t] = (terms[i._t] || 0) + 1;
});
console.log(`\n${queue.length} queued rows (${renamed} company names normalised) - scope: ${scope.label}, target: ${TERM.label}\n`);
for (const b of [1, 2, 2.5, 3, 4, 5]) console.log(`  ${String(counts[b] || 0).padStart(4)}  ${LABEL[b]}`);
const flagged = queue.filter(i => i._x).length;
console.log(`  (${flagged} rows sunk to the end of their bucket: copy of an applied req, non-US, off-term, or held)`);
console.log(`\n  role:  ${roles[0] || 0} core, ${roles[1] || 0} adjacent, ${roles[2] || 0} other${DEPRIO_TRADING ? `, ${roles[3] || 0} quant/trading (deprioritised)` : ''}`);
console.log(`  term:  ${terms[0] || 0} confirmed ${TERM.label}, ${terms[1] || 0} says ${TERM.year} (season unknown), ${terms[2] || 0} NO year - must verify`);

const tiers = {};
queue.forEach(i => { tiers[i._f] = (tiers[i._f] || 0) + 1; });
console.log('\n  focus: ' + (FOCUS ? [0, 1, 2].map(f => `${tiers[f] || 0} ${FOCUS_LABEL[f]}`).join(' | ') : 'off (preferences.focusTiers = false) - every row listed'));
console.log(`\n--- TOP OF QUEUE (${FOCUS ? 'tier 0 FOCUS, then tier 1 CANDIDATE; tier 2 OUT is never listed' : 'all rows'}) ---`);
const TERM_TAG = { 0: TERM.tag, 1: `${TERM.yy}?`, 2: ' ? ', 3: 'OFF' };
const N = Number((process.argv.find(a => /^--top=\d+$/.test(a)) || '--top=40').split('=')[1]);
for (const i of queue.filter(i => i._f < 2).slice(0, N)) {
  console.log(`${i._f ? 'C' : 'F'}[${i._b}][${TERM_TAG[i._t]}] ${cleanCompany(i.company).slice(0, 20).padEnd(21)} ${String(i.title || '').slice(0, 50).padEnd(52)} ${(i.locations || '').slice(0, 18)}${i._why ? '  <' + i._why + '>' : ''}`);
  // 2026-11-30: --urls prints the row's url and the head of its note, so a queue session can act on a row
  // without re-matching titles to state.json by hand.
  if (process.argv.includes('--urls')) console.log(`      ${i.url}\n      seen ${i._seen || '?'} | ${String(i.notes || '').replace(/\s+/g, ' ').slice(0, 160)}`);
}

if (write) {
  fs.writeFileSync(STATE, JSON.stringify(s, null, 2));
  console.log('\nstate.json written');
}
