/* Company scoring + follow-up action tracking.
 *
 * Two questions this answers:
 *   1. If two of these say yes, which do I take?
 *   2. What has come back that I actually need to DO?
 *
 * User rule (2026-08-02): rank by return-offer potential, career potential etc.
 * An internship is likely to roll into the real job if it converts, so the
 * metric has to be more sophisticated than brand.
 *
 * So rank is COMPUTED from six weighted sub-scores, not hand-assigned. Change a
 * weight and the whole order re-derives. Every score is 0-10.
 *
 *   ret   Return-offer likelihood. Does this internship convert to a full-time
 *         job? Weighted highest because that is the actual goal.
 *   car   Career potential. Where the FULL-TIME job leads in 5-10 years: what
 *         you learn, who you meet, what you can do next.
 *   brand Recruiter legibility. Does the name open doors on its own?
 *   comp  Compensation, intern and full-time trajectory.
 *   fit   Fit to YOU specifically - your experience, projects and interests.
 *         Not "is it a good job".
 *   stab  Company stability. Will the offer and the company still exist?
 *
 * The scores live in company-scores.json (yours; copy company-scores.example.json
 * to start). Weights and tier labels can be overridden there too.
 *
 * IMPORTANT - what these numbers are and are not:
 * Almost no company publishes intern conversion rates, so `ret` is an INFORMED
 * ESTIMATE from how each firm hires, not measured data. `conf` records how much
 * to trust the row. Treat the score as a way to make reasoning explicit and
 * arguable, not as a measurement. If you disagree with a number, edit it - that
 * is the point of storing them separately instead of one opaque rank.
 *
 * The single most useful thing this model surfaces: return-offer likelihood is
 * often INVERSELY correlated with brand. A steady mid-size employer would very
 * likely convert you; a household name might not. A weak-brand internship you
 * convert can beat a strong-brand one you don't - but only if the full-time job
 * is worth having, which is exactly what `car` is there to penalise.
 *
 * Accepted offer: if profile.json > logistics.acceptedOffer is set ({company,
 * role, payHourly, ...}), the report prints it as the baseline and counts which
 * applications score above it - the question "is this one worth switching for?".
 *
 *   node tiers.js            print the ranked list + open actions
 *   node tiers.js --actions  just the to-do list
 *   node tiers.js --table    compact score table, no prose
 */

const fs = require('fs');
const path = require('path');
const { localDate, daysUntil } = require('./local-date.js');
const candidate = require('./candidate');
// AUTOAPPLY_STATE lets a test run read a COPY of state.json; the default is unchanged.
const STATE = process.env.AUTOAPPLY_STATE || path.join(__dirname, 'state.json');

// Your scores, else the shipped example (fictional companies - nothing matches
// until you add your own).
const SCORES_FILE = ['company-scores.json', 'company-scores.example.json']
  .map(f => path.join(__dirname, f)).find(f => fs.existsSync(f));
let CONFIG = {};
try { CONFIG = SCORES_FILE ? JSON.parse(fs.readFileSync(SCORES_FILE, 'utf8')) : {}; }
catch (e) { console.error(`tiers.js: ${SCORES_FILE} is not valid JSON (${e.message}) - no companies scored.`); CONFIG = {}; }

// Default tuning for "this rolls into the real job". Return offer and career
// potential carry half the weight between them; brand alone carries 15%.
const WEIGHTS = Object.assign({ ret: 0.25, car: 0.25, brand: 0.15, comp: 0.15, fit: 0.10, stab: 0.10 }, CONFIG.weights || {});

// key: lowercase substring matched against the company field in state.json.
// Headcount/valuation figures are approximate and only need order-of-magnitude.
const COMPANIES = {};
for (const [k, v] of Object.entries(CONFIG.companies || {})) {
  if (k.startsWith('_') || !v || typeof v !== 'object') continue;
  COMPANIES[k.toLowerCase()] = v.alias ? { alias: String(v.alias).toLowerCase() } : { ...v, s: { ...(v.s || {}) } };
}

const TIER_LABEL = Object.assign({
  1: 'Big tech / household name',
  2: 'Elite specialist firm',
  3: 'Hot unicorn / scaleup',
  4: 'Established public company',
  5: 'Early startup, consultancy or non-core role'
}, CONFIG.tiers || {});

const score = s => Object.entries(WEIGHTS).reduce((t, [k, w]) => t + (s[k] || 0) * w, 0);

// Resolve aliases, compute every score once, then assign rank by sorted score.
// Rank is DERIVED - editing a weight or a sub-score re-orders everything.
const RESOLVED = {};
for (const [key, v] of Object.entries(COMPANIES)) {
  const target = v.alias ? COMPANIES[v.alias] : v;
  if (target && !target.alias) RESOLVED[key] = target;
}
// User rule (2026-08-02): less of the deprioritized kinds (e.g. quant/trading),
// more of the core target roles.
//
// `fit` means fit to THE USER, so a stated lack of background and interest has
// to move it - otherwise the model is scoring some hypothetical candidate.
// Capped rather than zeroed, because the roles applied to at such firms may
// still be core roles (a software role at a trading firm is still software).
// Which kinds count comes from profile.json > preferences.deprioritizeCompanyKinds,
// matched against each entry's `tags`.
const DEPRIORITIZED = new Set((candidate.prefs.deprioritize || []).map(x => String(x).toLowerCase()));
for (const c of new Set(Object.values(RESOLVED))) {
  if ((c.tags || []).some(t => DEPRIORITIZED.has(String(t).toLowerCase())) && typeof c.s.fit === 'number') c.s.fit = Math.min(c.s.fit, 5);
}

const UNIQUE = [...new Set(Object.values(RESOLVED))];
UNIQUE.forEach(c => { c.score = score(c.s); });
const byScore = (a, b) =>
  b.score - a.score            // headline score
  || b.s.car - a.s.car         // ties: the job you end up in matters more...
  || b.s.ret - a.s.ret         // ...then whether you get to keep it
  || a.name.localeCompare(b.name);

// Rejected companies are still scored - the history stays honest - but they are
// ranked SEPARATELY. Leaving them in the main order punched gaps in the list
// (no #8, no #16) that read as a bug rather than as "you were rejected there".
const rejected = c => c.rejected === true || /REJECTED/.test(c.kind || '');
UNIQUE.filter(c => !rejected(c)).sort(byScore).forEach((c, i) => { c.rank = i + 1; });
UNIQUE.filter(rejected).sort(byScore).forEach((c, i) => { c.rank = 900 + i; });

function classify(company) {
  const c = String(company || '').toLowerCase();
  // longest key first, so 'example trading' wins over a stray shorter alias substring
  const keys = Object.keys(RESOLVED).sort((a, b) => b.length - a.length);
  for (const k of keys) if (c.includes(k)) return RESOLVED[k];
  return { name: company, rank: 99, tier: 9, kind: 'Unclassified', conf: 'none',
           size: 'unknown', s: {}, score: 0, note: 'Not yet scored.' };
}

function load() { return JSON.parse(fs.readFileSync(STATE, 'utf8')); }

function submittedRanked() {
  const s = load();
  const subs = Object.values(s.items).filter(i => i.status === 'submitted');
  // One entry per COMPANY, not per posting - a company with three submitted rows
  // listed three times makes the order unreadable. Unscored companies all share
  // rank 99, so they are keyed by name (keying by rank merged them into one).
  const byCo = new Map();
  for (const i of subs) {
    const t = classify(i.company);
    const key = t.rank < 99 ? 'r' + t.rank : 'u:' + String(i.company || '').toLowerCase();
    if (!byCo.has(key)) byCo.set(key, { t, roles: [] });
    byCo.get(key).roles.push(i.title);
  }
  return { subs, ordered: [...byCo.values()].sort((a, b) => a.t.rank - b.t.rank) };
}

const bar = n => '#'.repeat(Math.round(n)) + '.'.repeat(10 - Math.round(n));

function table() {
  const { ordered } = submittedRanked();
  console.log('\n  #  COMPANY                      SCORE  RET CAR BRD CMP FIT STB  CONF');
  for (const e of ordered) {
    const t = e.t, s = t.s;
    if (t.rank >= 99) { console.log(`  -  ${String(t.name).slice(0, 27).padEnd(28)}   not scored`); continue; }
    console.log(
      `${String(t.rank).padStart(3)}  ${t.name.slice(0, 27).padEnd(28)} ${t.score.toFixed(2).padStart(5)}  ` +
      `${String(s.ret).padStart(3)} ${String(s.car).padStart(3)} ${String(s.brand).padStart(3)} ` +
      `${String(s.comp).padStart(3)} ${String(s.fit).padStart(3)} ${String(s.stab).padStart(3)}   ${t.conf}`);
  }
  console.log('\n  RET return-offer odds  CAR career potential  BRD brand  CMP comp  FIT fit to you  STB stability');
  console.log('  weights: ' + Object.entries(WEIGHTS).map(([k, w]) => `${k} ${w * 100}%`).join(', '));
  console.log('  CONF = how much to trust the row. Conversion rates are estimates, not published data.\n');
}

function report() {
  const { subs, ordered } = submittedRanked();
  console.log(`\n=== ${subs.length} APPLICATIONS AT ${ordered.length} COMPANIES, RANKED ===`);
  console.log('Rank is computed from six weighted scores, not assigned by hand.');
  console.log('Weights: ' + Object.entries(WEIGHTS).map(([k, w]) => `${k} ${w * 100}%`).join(', '));
  console.log(`Scores from ${SCORES_FILE ? path.basename(SCORES_FILE) : '(no company-scores file)'}` + (SCORES_FILE && /example/.test(SCORES_FILE) ? ' - copy it to company-scores.json and score YOUR companies' : '') + '\n');
  // The accepted offer is the bar every other application is measured against.
  const offer = candidate.acceptedOffer;
  if (offer && offer.company) {
    const o = classify(offer.company);
    const above = ordered.filter(e => e.t.rank < 99 && e.t.score > (o.score || 0) && e.t !== o);
    console.log(`ACCEPTED OFFER: ${offer.company}${offer.role ? ' - ' + offer.role : ''}${offer.payHourly ? ` ($${offer.payHourly}/hr)` : ''}  score ${o.rank < 99 ? o.score.toFixed(2) : 'UNSCORED - add it to company-scores.json'}`);
    if (o.rank < 99) console.log(`  ${above.length} applied-to compan${above.length === 1 ? 'y scores' : 'ies score'} above it${above.length ? ': ' + above.map(e => e.t.name).join(', ') : ''}`);
    if (candidate.prefs.offerBar) console.log(`  offer bar (profile.json > preferences.offerBar): ${JSON.stringify(candidate.prefs.offerBar)}`);
    console.log('');
  }
  for (const e of ordered) {
    const t = e.t, s = t.s;
    if (t.rank >= 99) {   // not in company-scores.json yet: one line, no fake bars
      console.log(`--. ${t.name}  [not scored - add it to company-scores.json]  ${e.roles.length} role(s): ${e.roles.map(r => r.slice(0, 44)).join(' | ')}
`);
      continue;
    }
    console.log(`${String(t.rank).padStart(2)}. ${t.name}  [${t.kind}]  score ${t.score.toFixed(2)}${t.conf === 'none' ? '  (!! UNVERIFIED)' : ''}`);
    console.log(`    ${t.size}`);
    console.log(`    return offer ${bar(s.ret)} ${s.ret}/10     career ${bar(s.car)} ${s.car}/10`);
    console.log(`    brand        ${bar(s.brand)} ${s.brand}/10     comp   ${bar(s.comp)} ${s.comp}/10`);
    console.log(`    fit to you   ${bar(s.fit)} ${s.fit}/10     stable ${bar(s.stab)} ${s.stab}/10`);
    console.log(`    ${e.roles.length} role(s): ${e.roles.map(r => r.slice(0, 44)).join(' | ')}`);
    console.log(`    ${t.note}\n`);
  }
  const actions = (load().actions || []).filter(a => a.status !== 'done');
  console.log(`=== ${actions.length} OPEN ACTION(S) ===`);
  if (!actions.length) console.log('   nothing outstanding');
  for (const a of actions) {
    // daysUntil, not (UTC-midnight due - now): in the evening that read 0d left
    // for a deadline that is tomorrow locally (2026-10-24, see local-date.js).
    const days = a.due ? daysUntil(a.due) : null;
    console.log(`   [${a.due || 'no deadline'}${days !== null ? `, ${days}d left` : ''}] ${a.company} - ${a.what}`);
    if (a.link) console.log(`      ${a.link}`);
    if (a.notes) console.log(`      ${a.notes}`);
  }
  console.log('');
}

function addAction(a) {
  const s = load();
  s.actions = s.actions || [];
  if (s.actions.some(x => x.company === a.company && x.what === a.what)) return false;
  s.actions.push({ status: 'open', added: localDate(), ...a });
  fs.writeFileSync(STATE, JSON.stringify(s, null, 2));
  return true;
}

if (require.main === module) {
  if (process.argv.includes('--actions')) {
    for (const a of (load().actions || []).filter(x => x.status !== 'done')) {
      console.log(`[${a.due || '-'}] ${a.company}: ${a.what}  ${a.link || ''}`);
    }
  } else if (process.argv.includes('--table')) table();
  else report();
}

module.exports = { classify, addAction, report, table, COMPANIES, WEIGHTS, TIER_LABEL };
