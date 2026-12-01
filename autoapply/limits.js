/* Park queued rows at companies that cap applications.
 *
 * User rule: a company that caps applications must not flood the queue. One
 * listing sweep can add a hundred rows at a company whose published cap allows two
 * applications per window - that is two chances, not a hundred, and carrying the
 * rest inflates the queue and pushes real work below the fold.
 *
 * PARK, never delete. Rows get status 'skipped' with a reason and a
 * limitParked flag, so the decision is auditable and reversible if a policy turns
 * out to be different. Nothing here is inferred: every company is backed by a
 * quote in application-limits.json.
 *
 * 2026-10-24: only a rule whose action is 'park' parks. A numeric cap DEFERS
 * (deferUntil, status stays 'new') and only once the cap is actually full; an
 * advisory rule never touches a row. See the loop below.
 *
 * The RULES (application-limits.json) are public: each cap is quoted verbatim from
 * the company. The user's own usage LEDGER is private and lives in the gitignored
 * application-limits.local.json:
 *   { "used": { "<rule match>": [ { "date": "YYYY-MM-DD", "req": "what you applied to" } ] } }
 * keyed by the rule's `match` string. state.json is the main source (submitted /
 * opened / rejected rows and their 'SUBMITTED YYYY-MM-DD' note stamps); the ledger
 * covers applications made outside this pipeline.
 *
 *   node limits.js           report what would be parked
 *   node limits.js --write   apply it
 */

const fs = require('fs');
const path = require('path');
// AUTOAPPLY_STATE (2026-11-23): lets a test run point at a COPY of state.json; the default is unchanged.
const STATE = process.env.AUTOAPPLY_STATE || require('./paths.js').STATE;
const { cleanCompany } = require('./queue-rank.js');
const { localDate, addDays } = require('./local-date.js');

const CONFIG = path.join(__dirname, 'application-limits.json');
const LOCAL = path.join(__dirname, 'application-limits.local.json');
const write = process.argv.includes('--write');

const { limits } = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
// Merge the private ledger into each rule's `used` (the rules file itself carries none).
if (fs.existsSync(LOCAL)) {
  const ledger = (JSON.parse(fs.readFileSync(LOCAL, 'utf8')) || {}).used || {};
  for (const rule of limits) {
    const mine = ledger[rule.match];
    if (Array.isArray(mine)) rule.used = [...(rule.used || []), ...mine];
  }
  for (const key of Object.keys(ledger)) {
    if (!limits.some(r => r.match === key)) console.error(`application-limits.local.json: ledger key "${key}" matches no rule's "match" in application-limits.json - ignored`);
  }
}
const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const items = Object.values(s.items);
const today = localDate();

// For action:'park' rules only (Belvedere: "one position at a time"). A row is
// only parked if the RULE'S scope already has an outcome - a capped company we
// have never applied to still deserves exactly one application.
const outcomeOf = rows => {
  const has = st => rows.some(i => i.status === st);
  if (has('rejected')) return 'rejected';
  if (has('submitted')) return 'submitted';
  if (has('opened')) return 'in progress';
  return null;
};

const live = i => i.status === 'new' && !(i.deferUntil && i.deferUntil > today);

// What a rule's policy actually caps. 2026-10-24: the loop used to ignore this and
// park every queued row at a company with ANY outcome - dozens of live rows at
// companies whose caps still had free slots, and at IBM, whose rule says "not a
// hard cap".
function capOf(rule) {
  const p = rule.policy;
  if (/^advisory|not-a-hard-cap/i.test(p)) return { kind: 'advisory' };
  const n = Number.isInteger(rule.cap) ? rule.cap : Number((p.match(/max-(\d+)-/i) || [])[1]);
  if (!n) return { kind: 'none' };
  const roll = p.match(/max-\d+-[a-z-]*?per-(\d+)-(day|month)s?\b/i);
  if (roll) return { kind: 'rolling', cap: n, len: Number(roll[1]), unit: roll[2].toLowerCase() };
  if (/per-window/i.test(p) && rule.resetsOn) {
    const start = (String(rule.window || '').match(/\d{4}-\d{2}-\d{2}/) || [])[0] || '0000-00-00';
    return { kind: 'fixed', cap: n, start, end: rule.resetsOn };
  }
  if (/active|at-a-time/i.test(p)) return { kind: 'active', cap: n };
  return { kind: 'none' };
}

const addMonths = (ymd, n) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, d, 12)).toISOString().slice(0, 10);
};
// The date an application made on `d` stops counting against a window cap.
const freesOn = (cap, d) => cap.kind === 'fixed' ? cap.end
  : cap.unit === 'month' ? addMonths(d, cap.len) : addDays(d, cap.len);
const inWindow = (cap, d) => cap.kind === 'fixed' ? (d >= cap.start && d < cap.end) : freesOn(cap, d) > today;

// An ACTIVE cap has no window end, so a full one is re-checked after this many days.
const ACTIVE_RECHECK_DAYS = 7;

// Slots in use. 'opened' counts - it is a slot about to be spent. For a WINDOW cap
// rejections do not refund a window slot, so rejected rows count there; an ACTIVE cap (Microsoft, Amazon) frees on an outcome,
// so they do not.
// The application date is the first 'SUBMITTED YYYY-MM-DD' stamp in the notes, else
// statusChanged. The ledger (application-limits.local.json) is first-hand too, so the
// larger of the two counts wins (they describe the same applications, so they are
// never added together).
// 2026-11-23: statusChanged alone was wrong - it is the LAST status write, so a portal
// re-mark made an old application look recent. Rows carry no submittedAt field.
const SUBMIT_STAMP = /\b(?:SUBMITTED|Submitted|submitted|APPLIED|Applied)(?:\s+on)?[\s:]+(\d{4}-\d\d-\d\d)\b/;
const appliedOn = i => (String(i.notes || '').match(SUBMIT_STAMP) || [])[1] || String(i.statusChanged || '').slice(0, 10);
function usage(rule, cap, scope) {
  const sts = cap.kind === 'active' ? ['submitted', 'opened'] : ['submitted', 'opened', 'rejected'];
  const rows = scope.filter(i => sts.includes(i.status));
  if (cap.kind === 'active') return { used: rows.length, dates: [] };
  const fromState = rows.map(appliedOn).filter(d => /^\d{4}-\d\d-\d\d$/.test(d) && inWindow(cap, d));
  const fromLedger = (rule.used || []).map(u => String(u.date || '').slice(0, 10)).filter(d => /^\d{4}-\d\d-\d\d$/.test(d) && inWindow(cap, d));
  const dates = (fromLedger.length > fromState.length ? fromLedger : fromState).sort();
  return { used: dates.length, dates };
}

let parked = 0, deferred = 0;
const report = [];

// A rule missing `match` or `policy` is a FILE BUG, not a catch-all. On
// 2026-09-14 a Waymo entry was written with company/limit/quote instead of
// match/policy/evidence; `new RegExp(undefined, 'i')` is /(?:)/i, which matches
// EVERY company, so limits.js parked 100 live rows at companies that have no
// recorded cap - each with the tell-tale note "caps applications (undefined)".
// Refuse to run rather than silently delete a hundred chances.
for (const [idx, rule] of limits.entries()) {
  for (const field of ['match', 'policy', 'evidence']) {
    if (typeof rule[field] !== 'string' || !rule[field].trim()) {
      console.error(`application-limits.json: limits[${idx}] is missing "${field}".`);
      console.error(`  got: ${JSON.stringify(rule).slice(0, 200)}`);
      console.error('  Every rule needs match (regex string), policy, and evidence (the company\'s verbatim quote).');
      process.exit(1);
    }
  }
}

// PREPEND, never overwrite (2026-10-24): the old note can hold verbatim quotes.
const prepend = (i, note) => { i.notes = note + (i.notes ? ' | previous note: ' + i.notes : ''); };

for (const rule of limits) {
  // Scope is the RULE, not the exact company string (2026-10-24): grouping by
  // name split one cap into "tiktok" vs "bytedance" (or a parent vs its
  // subsidiaries), so the half with no outcome of its own was treated as uncapped.
  const re = new RegExp(rule.match, 'i');
  const scope = items.filter(i => re.test(cleanCompany(i.company)));
  const rows = scope.filter(live);
  if (!rows.length) continue;
  const label = rule.match.slice(0, 22).padEnd(22);
  const n = String(rows.length).padStart(3);

  if (rule.action === 'park') {
    const outcome = outcomeOf(scope);
    if (!outcome) {
      report.push(`  keep   ${label} ${n} row(s) - capped, but no application yet, so ONE is still worth making`);
      continue;
    }
    // Hand-vetted rows (manual source or a follow-up) are never auto-parked (2026-11-23): a row with an open
    // user-only follow-up was parked. Same guard as cs-filter/triage since 10-20.
    const toPark = rows.filter(i => !require('./vetted.js').isVetted(i)); // 2026-11-23: shared; honours mark.js vettedBy
    const spared = rows.length - toPark.length;
    report.push(`  PARK   ${label} ${String(toPark.length).padStart(3)} row(s) - already ${outcome} there (${rule.policy}${rule.suspected ? ', SUSPECTED' : ''})${spared ? `; ${spared} hand-vetted row(s) left alone` : ''}`);
    parked += toPark.length;
    if (!write) continue;
    for (const i of toPark) {
      i.status = 'skipped';
      i.statusChanged = today;
      i.limitParked = { policy: rule.policy, outcome, on: today, suspected: !!rule.suspected };
      prepend(i, `Parked by limits.js: /${rule.match}/ caps applications (${rule.policy}) and there is already a ${outcome} there, so this row is not an independent chance. ${rule.evidence}`);
    }
    continue;
  }

  const cap = capOf(rule);
  if (cap.kind === 'advisory') {
    report.push(`  advise ${label} ${n} row(s) - advisory only, never parked (${rule.policy})`);
    continue;
  }
  if (cap.kind === 'none') {
    report.push(`  info   ${label} ${n} row(s) - no numeric cap to enforce (${rule.policy})`);
    continue;
  }

  const { used, dates } = usage(rule, cap, scope);
  const where = cap.kind === 'active' ? 'active' : cap.kind === 'fixed' ? `in ${cap.start}..${cap.end}` : `in the last ${cap.len} ${cap.unit}s`;
  if (used < cap.cap) {
    report.push(`  open   ${label} ${n} row(s) - ${used} of ${cap.cap} ${where}; ${cap.cap - used} slot(s) free, nothing deferred (${rule.policy})`);
    continue;
  }
  // Full: defer to the day the oldest counted slot frees (window caps), or to a
  // re-check date (active caps have no end - an outcome or withdrawal frees one).
  const until = cap.kind === 'active' ? addDays(today, ACTIVE_RECHECK_DAYS)
    : dates.map(d => freesOn(cap, d)).sort()[used - cap.cap];
  const how = cap.kind === 'active' ? `re-check ${until} (active cap has no window end)` : `a slot frees ${until}`;
  report.push(`  DEFER  ${label} ${n} row(s) - cap FULL, ${used} of ${cap.cap} ${where}; ${how} (${rule.policy})`);
  deferred += rows.length;
  if (!write) continue;
  for (const i of rows) {
    i.deferUntil = until;
    i.limitDeferred = { policy: rule.policy, used, cap: cap.cap, until, on: today };
    prepend(i, `Deferred by limits.js until ${until}: /${rule.match}/ cap is full (${used} of ${cap.cap} ${where}, ${rule.policy}; see application-limits.json). Status left 'new'.`);
  }
}

console.log(report.join('\n') || '  nothing matched');
console.log(`\n${parked} row(s) ${write ? 'parked' : 'would be parked'}, ${deferred} row(s) ${write ? 'deferred' : 'would be deferred'}`);

// READ-ONLY (2026-11-23): rows the pre-10-24 limits.js parked as 'skipped' although their rule never parks
// (advisory, or a numeric cap that should only DEFER). Nothing here writes; `--restore-list` prints one
// tab-separated RESTORE line per row: url, company, title, policy, proposed action, reason.
{
  const ruleOf = i => limits.find(r => new RegExp(r.match, 'i').test(cleanCompany(i.company)));
  const wrong = items.filter(i => i.status === 'skipped' && i.limitParked && /Parked by limits\.js/.test(String(i.notes || '').split(' | previous note: ')[0]) && (ruleOf(i) || {}).action !== 'park'); // 2026-11-23: a row re-skipped since with its own reason (scope, term) is not a limits park any more
  const byRule = new Map();
  for (const i of wrong) {
    const rule = ruleOf(i);
    if (!byRule.has(rule)) byRule.set(rule, []);
    byRule.get(rule).push(i);
  }
  const lines = [];
  console.log(`\nWRONGLY PARKED (read-only): ${wrong.length} skipped+limitParked row(s) whose rule does not park`);
  for (const [rule, rows] of byRule) {
    let proposal = 'new', why;
    if (!rule) why = 'no rule in application-limits.json matches this company any more';
    else {
      const cap = capOf(rule);
      const scope = items.filter(i => new RegExp(rule.match, 'i').test(cleanCompany(i.company)));
      if (cap.kind === 'advisory') why = `advisory rule (${rule.policy}) - it never parks a row`;
      else if (cap.kind === 'none') why = `no numeric cap to enforce (${rule.policy})`;
      else {
        const { used, dates } = usage(rule, cap, scope);
        const where = cap.kind === 'active' ? 'active' : cap.kind === 'fixed' ? `in ${cap.start}..${cap.end}` : `in the last ${cap.len} ${cap.unit}s`;
        if (used < cap.cap) why = `${used} of ${cap.cap} ${where} - ${cap.cap - used} slot(s) free today`;
        else if (cap.kind === 'active') { proposal = 'keep skipped'; why = `active cap FULL (${used} of ${cap.cap}) - re-check when an application ends`; }
        else {
          const until = dates.map(d => freesOn(cap, d)).sort()[used - cap.cap];
          proposal = `new + deferUntil=${until}`;
          why = `cap FULL, ${used} of ${cap.cap} ${where}; a slot frees ${until}`;
        }
      }
    }
    console.log(`  ${String(rows.length).padStart(3)}  /${rule ? rule.match.slice(0, 30) : '(none)'}/ -> ${proposal}: ${why}`);
    for (const i of rows) lines.push(['RESTORE', i.url, cleanCompany(i.company), i.title, rule ? rule.policy : '(none)', proposal, why].join('\t'));
  }
  if (process.argv.includes('--restore-list')) console.log(lines.join('\n'));
  else if (lines.length) console.log('  (pass --restore-list for one tab-separated line per row)');
}
if (write) {
  fs.writeFileSync(STATE, JSON.stringify(s, null, 2));
  const remaining = items.filter(live).length;
  console.log(`state.json written; ${remaining} row(s) still queued`);
} else {
  console.log('(report only - pass --write to apply)');
}
