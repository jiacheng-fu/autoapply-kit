/* Pre-submit safety gate.
 *
 * The listing feeds lie: `active` goes stale, `terms` lags, locations are
 * abbreviated, and only 34 of 14k postings carry a citizenship flag. So before
 * ANY field is filled we re-read the live posting page and verify it ourselves.
 *
 * Hard blockers abort the application outright. Warnings are surfaced but let
 * a human decide.
 *
 * Eligibility is judged against profile.json (through candidate.js): work
 * authorization (citizen / permanent resident / needs sponsorship / can obtain a
 * clearance), the target term, and hardFilters.excludeIfCountryNotUS.
 *
 *   node preflight.js <url>          check one posting and print the verdict
 */
const candidate = require('./candidate.js');
const WA = candidate.workAuth;
const HARD = (candidate.profile && candidate.profile.hardFilters) || {};

// Countries outside the US. The kit assumes the user is authorized to work in the US
// only; with hardFilters.excludeIfCountryNotUS false a non-US-only posting is a
// warning instead of a blocker.
const FOREIGN = /\b(russia|moscow|st\.? petersburg|ukraine|kyiv|belarus|kazakhstan|poland|warsaw|krakow|romania|bucharest|bulgaria|serbia|czech|prague|hungary|budapest|india|bengaluru|bangalore|hyderabad|mumbai|delhi|gurgaon|noida|pune|chennai|china|beijing|shanghai|hangzhou|japan|tokyo|osaka|korea|seoul|singapore|malaysia|kuala lumpur|indonesia|jakarta|thailand|bangkok|vietnam|hanoi|philippines|manila|taiwan|taipei|hong kong|australia|sydney|melbourne|brisbane|new zealand|auckland|canada|toronto|vancouver|montreal|ottawa|calgary|waterloo|mexico|guadalajara|brazil|sao paulo|argentina|chile|colombia|bogota|united kingdom|england|scotland|london|manchester|edinburgh|cambridge, uk|ireland|dublin|france|paris|germany|berlin|munich|hamburg|netherlands|amsterdam|belgium|brussels|spain|madrid|barcelona|portugal|lisbon|italy|milan|rome|switzerland|zurich|geneva|austria|vienna|sweden|stockholm|norway|oslo|denmark|copenhagen|finland|helsinki|estonia|tallinn|israel|tel aviv|turkey|istanbul|uae|dubai|abu dhabi|saudi|egypt|cairo|south africa|cape town|nigeria|lagos|kenya|nairobi)\b/i;

const US_STATES = /\b(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/;
const US_WORDS = /\b(united states|u\.?s\.?a?\b|remote.{0,20}(us|united states)|alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|nyc|san francisco|bay area|silicon valley|seattle|austin|boston|chicago|denver|atlanta|los angeles|san diego|san jose|palo alto|mountain view|sunnyvale|redmond|bellevue)\b/i;

// internships? (2026-10-24): "NVIDIA 2027 Internships: Software Engineering"
// has no whole-word "internship", so it read as a non-intern posting.
const INTERNSHIP = /\b(intern|internships?|co-?op|summer analyst|fellow|fellowship|student program|university program|early career|new grad)\b/i;

// Full-time career roles that are NOT internships
const PERMANENT = /\b(full[- ]time (permanent|regular|employee)|senior|staff|principal|lead engineer|manager|director|vp |head of|\b[3-9]\+? years|minimum of [3-9] years)\b/i;

// LIMIT OF THIS CHECK: a citizenship gate can live ONLY inside the application
// form, never in the job description - e.g. a "Job Questions" step asking "This
// position requires US Citizenship. Are you a US Citizen?". So preflight PASSING is
// not proof of eligibility; re-check every citizenship question encountered
// mid-form and abandon the application if one appears.
const CITIZEN_ONLY = /\b(must be a (u\.?s\.?|united states) citizen|u\.?s\.? citizenship (is )?required|requires? u\.?s\.? citizenship|citizens? only|sole u\.?s\.? citizen)\b/i;
const CLEARANCE = /\b(active (security )?clearance|security clearance required|ts\/sci|top secret|secret clearance|polygraph)\b/i;
// "Will not sponsor" wording - a blocker only for a user who needs sponsorship.
// Shared with screen.js / preflight-all.js so there is one definition.
const NO_SPONSORSHIP = /\b(unable to|not able to|cannot|can ?not|will not|won'?t|do(es)? not|are not able to)\s+(offer\s+|provide\s+|support\s+)?(visa\s+|immigration\s+|employment\s+)?sponsor(ship)?\b|\bno\s+(visa\s+|immigration\s+)?sponsorship\b|\bnot eligible for (visa |immigration )?sponsorship\b|\bsponsorship (is |will )?not (be )?(available|offered|provided)\b|\bwithout (the need for )?(current or future |now or in the future )?(visa |employer |immigration )?sponsorship\b/i;

// Blocker texts, exported so preflight-all.js can re-judge them by exact string.
const CITIZEN_BLOCK = 'requires US citizenship (permanent residency does not qualify)';
const CLEARANCE_BLOCK = 'requires an active security clearance';
const SPONSOR_BLOCK = 'states no visa sponsorship (profile: needs sponsorship)';

// The target term (profile.json > logistics.targetSeason / targetYear).
const T = candidate.target;
const SEASONS = { summer: ['summer'], fall: ['fall', 'autumn'], autumn: ['fall', 'autumn'], spring: ['spring'], winter: ['winter'] };
const MINE = SEASONS[String(T.season || 'Summer').toLowerCase()] || [String(T.season).toLowerCase()];
const OTHER = ['spring', 'fall', 'autumn', 'winter', 'summer'].filter(w => !MINE.includes(w));
const WRONG_TERM = new RegExp(`\\b(${OTHER.join('|')})\\s*20\\d\\d\\b`, 'i');
const TARGET_TERM = new RegExp(`(?:${MINE.join('|')})\\s*${T.year}`, 'i');
const TARGET_YEAR = new RegExp(String(T.year));

function assess(text, title = '') {
  // Strip US EEO boilerplate before location matching: "Vietnam Era Veterans'
  // Readjustment Assistance Act" appears on every Greenhouse form and was
  // flagging every US posting as possibly-foreign.
  const t = (text || '').slice(0, 20000)
    .replace(/vietnam era[^.]*/gi, '')
    .replace(/vietnam[- ]era/gi, '');
  const blockers = [], warnings = [];

  // "no longer open" is Greenhouse's exact wording; Ashby says "job not found";
  // Lever 404s; Workday renders "doesn't exist".
  if (/no longer (accepting|available|open)|position (is )?closed|posting (is )?closed|job not found|page not found|doesn't exist|couldn't find anything here/i.test(t)) {
    blockers.push('posting is closed or gone');
    return { pass: false, blockers, warnings };
  }

  // --- location -------------------------------------------------------------
  const foreignHit = t.match(FOREIGN);
  const usHit = US_STATES.test(t) || US_WORDS.test(t);
  if (foreignHit && !usHit) (HARD.excludeIfCountryNotUS === false ? warnings : blockers).push(`location appears non-US ("${foreignHit[0]}") and no US location found`);
  else if (foreignHit && usHit) warnings.push(`mentions "${foreignHit[0]}" alongside a US location - confirm the US office is selectable`);
  else if (!usHit) blockers.push('no US location could be confirmed on the page');

  // --- role type ------------------------------------------------------------
  const isIntern = INTERNSHIP.test(title) || INTERNSHIP.test(t);
  if (!isIntern) blockers.push('no internship/co-op signal found - may be a full-time role');
  // NOTE: Ashby/Workday often tag internships as "Full time" employment type, so
  // that string alone is not a blocker. Seniority language is the real signal.
  if (PERMANENT.test(title)) blockers.push('title indicates a senior/permanent role');
  else if (PERMANENT.test(t) && !isIntern) warnings.push('page contains senior/permanent-role language');

  // --- eligibility ----------------------------------------------------------
  if (!WA.citizen && CITIZEN_ONLY.test(t)) blockers.push(CITIZEN_BLOCK);
  if (CLEARANCE.test(t)) {
    if (WA.clearanceEligible) warnings.push('mentions a security clearance - the profile says you can obtain one; confirm it need not be ACTIVE already');
    else blockers.push(CLEARANCE_BLOCK);
  }
  if (WA.needsSponsorship && NO_SPONSORSHIP.test(t)) blockers.push(SPONSOR_BLOCK);

  // --- term -----------------------------------------------------------------
  const wrong = t.match(WRONG_TERM);
  const hasYear = TARGET_YEAR.test(t);
  if (wrong && !TARGET_TERM.test(t)) warnings.push(`page mentions "${wrong[0]}" - confirm it is the ${T.label} req`);
  if (!hasYear) warnings.push(`no "${T.year}" on the page - term unconfirmed`);

  return { pass: blockers.length === 0, blockers, warnings };
}

module.exports = { assess, FOREIGN, US_STATES, US_WORDS, INTERNSHIP, NO_SPONSORSHIP, CITIZEN_BLOCK, CLEARANCE_BLOCK, SPONSOR_BLOCK };

// CLI: node preflight.js <url>   (uses the puppeteer already installed one dir up)
if (require.main === module) {
  const url = process.argv[2];
  if (!url) { console.error('usage: node preflight.js <url>'); process.exit(2); }
  (async () => {
    const puppeteer = require('../node_modules/puppeteer');
    const browser = await puppeteer.launch();
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 40000 });
    await new Promise(r => setTimeout(r, 3500));
    const { text, title } = await page.evaluate(() => ({ text: document.body.innerText, title: document.title }));
    const v = assess(text, title);
    console.log('\n' + title.slice(0, 90));
    console.log(v.pass ? '  VERDICT: PASS' : '  VERDICT: BLOCKED');
    v.blockers.forEach(b => console.log('   [BLOCK] ' + b));
    v.warnings.forEach(w => console.log('   [warn ] ' + w));
    await browser.close();
    process.exit(v.pass ? 0 : 1);
  })();
}
