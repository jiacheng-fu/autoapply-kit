/* Find rows that can be silently lost.
 *
 * User rule (2026-08-10): nothing is lost and everything is tracked.
 *
 * The failures so far all share a shape: real information existed, but nothing
 * SURFACED it, so it survived only as long as someone's attention did. Portal
 * passwords. The worklist. Two half-finished applications that no email ever
 * mentioned. This looks for the remaining instances of that shape.
 *
 * Read-only. It reports; it never changes state.
 *
 *   node audit.js
 *   AUTOAPPLY_STATE=/tmp/copy.json node audit.js   (audit a copy of state.json)
 */

const fs = require('fs');
const path = require('path');
const STATE = process.env.AUTOAPPLY_STATE || require('./paths.js').STATE;
const { cleanCompany } = require('./queue-rank.js');
const { localDate, daysUntil } = require('./local-date.js');
const candidate = require('./candidate');

// Local date in the user's timezone, not UTC - in US zones the UTC date is already tomorrow by the evening (2026-10-24).
const today = localDate();
const read = f => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8')); } catch { return null; } };
const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const items = Object.values(s.items);
const creds = (read('credentials.json') || {}).accounts || [];

const findings = [];
const flag = (sev, name, detail, rows) => findings.push({ sev, name, detail, rows: rows || [] });

// Whole LOCAL calendar days since d. The old UTC-midnight arithmetic counted a
// date as 1 day old from the evening of that same day (2026-10-24).
const days = d => -daysUntil(d);
// Closed rows carry history, not obligations - same exclusion as deadlines.js / next.js.
const CLOSED = new Set(['dead', 'rejected', 'skipped', 'duplicate']);

// 1. Started but never finished. The classic case: real work done, no deadline
//    attached, so nothing would ever raise it again.
const stalled = items.filter(i => i.status === 'opened' && (!i.followUp || !i.followUp.due));
if (stalled.length) flag('HIGH', 'started-but-untracked',
  'status "opened" with NO follow-up date - real effort already spent, and nothing will ever surface these again',
  stalled.map(i => `${i.company} - ${(i.title || '').slice(0, 46)}`));

// 2. Opened a long time ago and still open.
const stale = items.filter(i => i.status === 'opened' && i.statusChanged && days(i.statusChanged) > 7);
if (stale.length) flag('MED', 'opened-over-a-week',
  'in progress for more than 7 days - either finish or mark it dead, but do not leave it ambiguous',
  stale.map(i => `${i.company} (${days(i.statusChanged)}d) - ${(i.title || '').slice(0, 40)}`));

// 3. Submitted with no acknowledgement and no follow-up: we have no idea if it
//    landed. This is how a "did it even submit?" scare happens.
const silent = items.filter(i => i.status === 'submitted' && !i.followUp);
if (silent.length) flag('MED', 'submitted-but-silent',
  'submitted with no acknowledgement recorded and no follow-up - no evidence it was received',
  silent.map(i => `${i.company} - ${(i.title || '').slice(0, 46)}`));

// 4. Account-based ATS with an application but no recorded login.
// Compare letters+digits only: a creds entry saying "Acme-Co (wd1 Workday, ...)"
// while rows say "Acmeco" made a plain substring test raise a false HIGH (11-09).
const alnum = s => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const knownCo = creds.filter(c => c.password).map(c => alnum(c.company));
// Name matching alone false-flagged 8 companies on 2026-11-12 whose logins WERE
// recorded ("Example Insurance Group" vs creds "Example Insurance"; "Example
// Company" vs "Example (..."). A Workday/iCIMS account belongs to the TENANT HOST, so match that too:
// the row's host against each creds url's host, or the tenant label against the id.
const host = u => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
const knownHost = new Set(creds.filter(c => c.password).map(c => host(c.url)).filter(Boolean));
const knownId = new Set(creds.filter(c => c.password).map(c => (c.id || '').toLowerCase()));
const noCred = new Set();
for (const i of items) {
  if (!['submitted', 'opened', 'rejected'].includes(i.status)) continue;
  if (!/myworkdayjobs\.com|icims\.com|applicantpro|lifeattiktok/i.test(i.url || '')) continue;
  const h = host(i.url);
  if (h && (knownHost.has(h) || knownId.has(h.split('.')[0]))) continue;
  const co = alnum(cleanCompany(i.company));
  if (!knownCo.some(k => k && (k.includes(co) || co.includes(k)))) noCred.add(cleanCompany(i.company));
}
if (noCred.size) flag('HIGH', 'portal-without-login',
  'application on an account-based ATS with NO recorded password - the portal is unreachable without a reset',
  [...noCred]);

// 5. Assessments with no deadline recorded. An assessment that expires quietly is
//    the most expensive thing to lose.
const undated = items.filter(i => i.followUp && i.followUp.kind === 'assessment' && !i.followUp.due);
if (undated.length) flag('HIGH', 'assessment-without-deadline',
  'an assessment with no due date - these expire silently',
  undated.map(i => `${i.company} - ${(i.title || '').slice(0, 46)}`));

// 6. Queued rows we have never verified the term on. Aggregators strip it, and
//    three separate rows this week turned out to be the wrong term.
const unver = items.filter(i => i.status === 'new' && !i.termChecked && !(i.deferUntil && i.deferUntil > today));
if (unver.length) flag('LOW', 'term-never-verified',
  `${unver.length} queued rows never term-checked - aggregators strip the term from titles, so these cannot be trusted until opened`,
  [`run: node term-check.js --queue 40 --write`]);

// 7. Rows with a status that implies a decision but no note explaining it.
const unexplained = items.filter(i => ['rejected', 'dead'].includes(i.status) && !String(i.notes || '').trim());
if (unexplained.length > 0) flag('LOW', 'decision-without-reason',
  'marked rejected/dead with no note - the reason is lost, so it cannot be revisited or learned from',
  [`${unexplained.length} row(s)`]);

// 8. Follow-ups that are pure reminders and long past: they will sit in NEXT.md
//    forever unless re-dated or resolved.
const rotting = items.filter(i => i.followUp && i.followUp.due && i.followUp.due < today && !CLOSED.has(i.status)
  && i.followUp.dueType !== 'deadline' && days(i.followUp.due) > 14);
if (rotting.length) flag('MED', 'reminder-rotting',
  'self-set reminder more than 14 days past - re-date it or resolve it, or it becomes background noise',
  rotting.map(i => `${i.company} (${days(i.followUp.due)}d late)`));

// 9. Submitted without a tailored resume. The tailoring system (resume/tailor/)
//    makes the right variant a single command: `node resume-for.js <url> --jd <file>`
//    before attaching. Submitted rows with no resumeVariant recorded either
//    skipped the step or used an unrecorded PDF - and if an interview comes, we
//    must know what the company is holding. Rows you imported from before you
//    used this kit can be exempted by setting `tailoringSince: "YYYY-MM-DD"` at
//    the top level of state.json; only submissions on/after it are checked.
const TAILOR_SINCE = s.tailoringSince || '0000-00-00';
const untailored = items.filter(i => i.status === 'submitted'
  && (!i.statusChanged || i.statusChanged >= TAILOR_SINCE) && !i.resumeVariant);
if (untailored.length) flag('MED', 'submitted-without-tailored-resume',
  'submitted with no resumeVariant on the row - run `node resume-for.js <url> --jd <file>` BEFORE attaching, or record resume=default-fallback in notes if tailoring failed',
  untailored.map(i => `${i.company} - ${(i.title || '').slice(0, 46)}`));

// 9b. Submitted at TIER 0 with no reason given. Check 9 only asks whether the
//     tailoring step RAN, so applications once passed it
//     while going out with the untailored canonical resume - `resume-for.js`
//     was being called without --jd, and on a generic title tier 0 resolves to
//     the `default` profile, which is a reorder of nothing. User rule: this must
//     never happen again. resume-for.js now refuses tier 0 unless given
//     --no-jd "<reason>", so an unexplained tier 0 means the row predates the
//     guardrail or someone worked around it. Either way, say so.
const tier0 = items.filter(i => i.status === 'submitted'
  && (!i.statusChanged || i.statusChanged >= TAILOR_SINCE)
  && i.resumeVariant && !/\+jd$/.test(i.resumeVariant) && !i.resumeTier0Reason);
if (tier0.length) flag('MED', 'submitted-at-tier-0-without-reason',
  'submitted with a TIER 0 (title-only) resume and no --no-jd reason recorded - the JD was free at apply time because the browser was already on the posting, so this is the tailoring system being fed nothing',
  tier0.map(i => `${i.company} - ${(i.title || '').slice(0, 40)} [${i.resumeVariant}]`));

// 10-14: FALSE PARKS. Added after an application was staged to step
//     4 of 6, parked on a DOB that profile.json had held for weeks, re-filed
//     'skipped' by limits.js under an ADVISORY rule, and closed unnoticed because
//     every report treats 'skipped' as closed. The same audit found 53 more false
//     parks from three causes (dedupe merging different jobs, a zero-width char
//     defeating the role filter, retired rules). User rule: false parks must be
//     impossible. Each check below would have surfaced one of them.
const firstNote = i => String(i.notes || '').split(' | previous note: ')[0];
const allText = i => String(i.notes || '') + ' || ' + String((i.followUp && i.followUp.note) || '');
const LIVE = new Set(['new', 'opened', 'submitted', 'rejected']);

// Park markers. Notes that hand work to the human say "USER ONLY" / "NEEDS USER"
// (or "ask the user"); these regexes are how every check below recognises a park.
const ASK_USER = /USER ONLY|NEEDS (THE )?USER|USER \((one|two)|ask (the )?user|your call|only you/i;

// 10. A skipped row that still has work or an ask on it - the false-park shape.
const PARK_WORDS = new RegExp(ASK_USER.source + '|STOPPED AT STEP|staged|draft saved|step \\d of \\d|not dead, not ineligible|2 clicks from done', 'i');
const hidden = items.filter(i => i.status === 'skipped' && ((i.followUp && i.followUp.kind === 'action') || PARK_WORDS.test(firstNote(i))));
if (hidden.length) flag('HIGH', 'parked-but-hidden',
  'status "skipped" but the row holds an open action or a half-done application (the false-park shape). next.js now lists these, but decide each one: finish it, or mark it dead with the reason',
  hidden.map(i => `${i.company} - ${(i.title || '').slice(0, 40)} :: ${firstNote(i).slice(0, 70)}`));

// 11. limits.js park left behind by a rule that does not park (advisory or window caps).
let limitRules = [];
try { limitRules = (read('application-limits.json') || {}).limits || []; } catch { limitRules = []; }
const ruleFor = i => limitRules.find(r => { try { return new RegExp(r.match, 'i').test(cleanCompany ? cleanCompany(i.company || '') : (i.company || '')); } catch { return false; } });
const badLimit = items.filter(i => i.status === 'skipped' && i.limitParked && /Parked by limits\.js/.test(firstNote(i)) && (ruleFor(i) || {}).action !== 'park');
if (badLimit.length) flag('HIGH', 'limit-park-under-non-park-rule',
  'skipped by limits.js under a rule whose action is NOT park (advisory, or a window cap that should DEFER) - restore to new (with deferUntil for a full window); `node limits.js` lists them',
  badLimit.map(i => `${i.company} - ${(i.title || '').slice(0, 40)} [${(i.limitParked || {}).policy || '?'}]`));

// 12. A park whose stated blocker profile.json now answers. Each entry: the
//     claim's wording in a note -> the profile path that answers it.
// candidate.profile is profile.json (or profile.example.json before setup).
const prof = candidate.profile || {};
const at = p => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), prof);
// Each entry: [wording of a blocker in a note, profile paths that may answer it].
// The first path that exists wins. Add your own here as profile.json grows;
// check 12b below already covers every learnedAnswers entry generically.
const ANSWERED = [
  [/\bDOB\b|date of birth|birth (month|day|date)/i, ['identity.dateOfBirth']],
  [/middle name/i, ['identity.middleName', 'learnedAnswers.middleName']],
  [/(family|household|relative).{0,60}(health ?care|HCP)/i, ['learnedAnswers.familyHealthcareProfessional']],
  [/(relative|family).{0,60}government official/i, ['learnedAnswers.familyGovernmentOfficial']],
  [/political contribution/i, ['learnedAnswers.politicalContributions']],
  [/(rate|rating).{0,40}(skill|proficien)|(skill|proficien).{0,40}(rate|rating|experience level)/i, ['answerBank.selfRatings', 'learnedAnswers.selfRatings']],
  [/spoken language|language proficiency/i, ['answerBank.languagesSpoken']],
  [/reason for leaving/i, ['learnedAnswers.reasonForLeaving']],
  [/salary|compensation expectation|pay expectation/i, ['learnedAnswers.compensationExpectationIntern', 'logistics.salaryExpectation']],
  [/accommodation/i, ['learnedAnswers.assessmentAccommodation']],
  [/(why|motivation).{0,30}(essay|us\b|company)/i, ['learnedAnswers.writtenEssays', 'voiceProfile']],
];
const answerPath = paths => paths.find(p => at(p) !== undefined && at(p) !== null);
const PARKED_STATUS = new Set(['new', 'opened', 'skipped']);
// 2026-12-01: a SKIPPED row whose latest note is a recorded DECISION (offer bar, location/pay rule,
// ineligible, closed) is not a park, even when that note quotes "salary" or says "the user's decision" -
// those rows were flagged every run although nothing was waiting. A decision note that itself claims an
// answer is missing from profile.json is still checked.
const DECIDED = /^\s*(SKIPPED|VETTED OUT|INELIGIBLE|CLOSED|DEAD|RE-SCREENED|LOCATION(\/PAY)? RULE|OFFER BAR)\b/i;
const decided = i => i.status === 'skipped' && DECIDED.test(firstNote(i)) && !(i.followUp && i.followUp.kind === 'action')
  && !/not in profile|nowhere in profile|unrecorded/i.test(firstNote(i));
const answered = [];
for (const i of items) {
  if (!PARKED_STATUS.has(i.status)) continue;
  if (decided(i)) continue;
  const t = firstNote(i) + ' || ' + String((i.followUp && i.followUp.note) || '');
  if (!(ASK_USER.test(t) || /not in profile|nowhere in profile|unrecorded|park/i.test(t))) continue;
  for (const [re, paths] of ANSWERED) {
    const p = re.test(t) && answerPath(paths);
    if (p) { answered.push(`${i.company} - ${(i.title || '').slice(0, 36)} :: "${(t.match(re) || [''])[0]}" -> ${p}`); break; }
  }
}
// 12b. GENERIC version (2026-11-23, so it is not limited to the list above): any
//      QUOTED question in a parked note is compared with every question recorded in
//      profile.json > learnedAnswers. A strong word overlap means the answer probably
//      exists already - read it before asking the user. New answers are picked up
//      automatically; nothing here needs updating when profile.json grows.
const STOP = new Set('that this with your have been from will what when where which their there about would could should other into than them they does were also only just more most such very this those these some any each your yours you are is the and for not but'.split(' '));
const words = s => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length >= 4 && !STOP.has(w));
const laQs = [];
for (const [k, v] of Object.entries((prof && prof.learnedAnswers) || {})) if (v && typeof v === 'object' && typeof v.question === 'string') laQs.push([k, new Set(words(v.question))]);
for (const i of items) {
  if (!PARKED_STATUS.has(i.status)) continue;
  if (decided(i)) continue;
  const t2 = firstNote(i) + ' || ' + String((i.followUp && i.followUp.note) || '');
  if (!(ASK_USER.test(t2) || /park|not in profile/i.test(t2))) continue;
  const quotes = (t2.match(/['"\u2018\u201c][^'"\u2019\u201d]{25,300}\?['"\u2019\u201d]?/g) || []);
  let hit = null;
  for (const q of quotes) {
    const qw = words(q); if (qw.length < 4) continue;
    for (const [k, set] of laQs) { const ov = qw.filter(w => set.has(w)).length; if (ov >= 4 && ov / qw.length >= 0.6) { hit = [q.slice(0, 60), k, ov + '/' + qw.length]; break; } }
    if (hit) break;
  }
  if (hit && !answered.some(a => a.startsWith(`${i.company} - ${(i.title || '').slice(0, 36)}`))) answered.push(`${i.company} - ${(i.title || '').slice(0, 36)} :: ${hit[0]}... ~ learnedAnswers.${hit[1]} (${hit[2]} words)`);
}
if (answered.length) flag('HIGH', 'blocker-already-answered',
  'parked on a question profile.json now answers - finish these (and never write "not in profile.json" without searching it first; CLAUDE.md)',
  answered);

// 13. A real job with no live row: every copy is a duplicate (a circular duplicate
//     chain), or a duplicate points at a DIFFERENT company (one company's posting was
//     marked a duplicate of another's by the dedupe id-param bug).
let normFn = null;
try { normFn = require('./dedupe.js').norm; } catch { normFn = null; }
if (normFn) {
  const groups = new Map();
  for (const i of items) { const k = normFn(i.url); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); }
  const orphans = [];
  for (const [, g] of groups) if (g.length > 1 && g.every(i => i.status === 'duplicate') && !g.some(i => /DO NOT APPLY|already (applied|submitted)|DUPLICATE of [^.]*SUBMITTED/i.test(String(i.notes || '')))) orphans.push(`${g[0].company} - ${(g[0].title || '').slice(0, 44)} (${g.length} copies, all duplicate)`);
  if (orphans.length) flag('HIGH', 'job-with-no-live-row',
    'every row for this job is marked duplicate, so nothing tracks it - promote one copy to new',
    orphans);
}
// 13b. Rows sharing one URL identity although their URLs name DIFFERENT job ids -
//      a dedupe.js norm() collision (11-23: SuccessFactors career_job_req_id and
//      Greenhouse embed token were missing from ID_PARAMS, so reqs from several
//      SuccessFactors companies all looked like one job and were marked duplicates
//      of each other).
const jobIds = u => new Set([...(String(u).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || []).map(x => x.toLowerCase()), ...(String(u).match(/\d{5,}/g) || [])]); // uuids + plain numeric ids of 5+ digits; a '-3810' location suffix or a slug year is not a different job
const collisions = [];
if (normFn) {
  const byKey = new Map();
  for (const i of items) { const k = normFn(i.url); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(i); }
  for (const [, g] of byKey) {
    if (g.length < 2) continue;
    const sets = g.map(i => jobIds(i.url));
    const disjoint = sets.some((a, x) => sets.some((b, y) => y > x && a.size && b.size && ![...a].some(v => b.has(v))));
    if (disjoint && g.some(i => i.status === 'duplicate')) collisions.push(`${g.length} rows share one identity but name different job ids: ${g.slice(0, 3).map(i => i.company + ' ' + (String(i.url).match(/(token|career_job_req_id|jobId|gh_jid)=\d+/) || [''])[0]).join('; ')}`);
  }
}
if (collisions.length) flag('HIGH', 'url-identity-collision',
  'different jobs collapsed into one identity by dedupe.js norm() - their duplicate marks (and any mark.js/followup.js write on that identity) hit the wrong rows',
  collisions);

// 14. Skipped by a filter whose input was poisoned or whose rule is retired.
//     (a) A zero-width character in the title hid a keyword from the role filter
//         (cs-filter.js), so an in-scope title was rejected as "no signal".
//     (b) The skip note asserts a class standing that is NOT the one in
//         profile.json > education.classStanding (a retired standing rule, or a
//         registrar credit-hour label used instead of the user's chosen answer).
const ZW = /[\u200b-\u200f\u2060\ufeff]/;
const FILTER_REJECT = /no [a-z -]{0,30}signal|not an? [a-z -]{0,30}role|out of scope|not in (your|the user's) field/i;
const STANDINGS = ['freshman', 'sophomore', 'junior', 'senior'];
const myStanding = String(candidate.classStanding || '').toLowerCase();
const otherStandings = STANDINGS.filter(x => myStanding && !myStanding.includes(x));
const WRONG_STANDING = otherStandings.length
  ? new RegExp('class standing.{0,20}\\b(' + otherStandings.join('|') + ')\\b'
    + (myStanding.includes('senior') ? '' : "|\\b(the user is|user's|they are) (in (their) )?(final|senior|4th|fourth) year"), 'i')
  : null;
// A row whose latest note starts "RE-SCREENED" has already been re-decided by hand on the clean title (2026-12-01:
// 35 rows re-screened; their notes quote the old filter wording, which re-triggered this check).
const poisoned = items.filter(i => i.status === 'skipped' && !/^\s*RE-SCREENED\b/i.test(firstNote(i))
  && ((ZW.test(i.title || '') && FILTER_REJECT.test(firstNote(i))) || (WRONG_STANDING && WRONG_STANDING.test(firstNote(i)))));
if (poisoned.length) flag('HIGH', 'skipped-on-a-bad-input',
  `skipped because a hidden zero-width character hid a keyword from the role filter, or under a class standing other than profile.json's ("${candidate.classStanding || 'unset'}") - re-screen`,
  poisoned.map(i => `${i.company} - ${(i.title || '').replace(new RegExp(ZW.source, 'g'), '').slice(0, 44)} :: ${firstNote(i).slice(0, 50)}`));

// 15. A submitted row still carrying the park that held it before the submit. Rows
//     had been submitted for days or weeks while their old "USER ..." action
//     follow-up stayed open, so NEXT.md showed finished applications as owed by the user
//     (crying wolf). mark.js now closes such a follow-up on submit; this catches the rows
//     written before that, or by another path.
//     Shape: kind 'action', set no later than the day the row became submitted, whose note
//     reads as a pre-submit park. Content matters because some rows were parked and
//     submitted on the SAME day, and statusChanged also moves on a re-verify (a real
//     post-submit questionnaire must not be flagged).
const PRE_SUBMIT = new RegExp(ASK_USER.source + '|\\bBLOCKED\\b|blocks (this|step)|STOPPED at step|then submit|before .{0,40}can go out|\\bPARKED\\b', 'i');
const stalePark = items.filter(i => i.status === 'submitted' && i.followUp && i.followUp.kind === 'action' && i.followUp.on && i.statusChanged && i.followUp.on <= i.statusChanged && PRE_SUBMIT.test(String(i.followUp.note || '')));
if (stalePark.length) flag('HIGH', 'submitted-but-still-parked',
  'submitted, yet the action follow-up set BEFORE the submit is still open, so NEXT.md lists it as owed - close it (`followup.js replace <url> ack "RESOLVED ..."`) or, if it really is a post-submit task, re-set it with today\'s date',
  stalePark.map(i => `${i.company} - ${(i.title || '').slice(0, 40)} :: set ${i.followUp.on}, submitted ${i.statusChanged} :: ${String(i.followUp.note || '').slice(0, 50)}`));

// 16. A saved form filler that still CHOOSES a retired answer. 2026-11-30: a hand-edited filler
//     still picked 'High School or GED' for highest education three days after the user switched
//     that answer to Bachelor's, and three others still picked an old class standing. Fillers get
//     reused for the next req at the same company, so a retired answer in one ships again silently.
//     Comments are stripped first, so a filler that only MENTIONS the old rule (e.g. "the old Some
//     College") is not flagged. Read-only: it lists files, it never edits them.
//
//     The list is PROFILE-DRIVEN:
//       - class standing: any standing other than profile.json > education.classStanding, in the
//         forms a filler uses to SELECT an option (an anchored regex literal or a quoted option).
//       - profile.json > retiredAnswers: [{ "pattern": "<regex source>", "flags": "i", "why": "..." }]
//         - add one whenever you change an answer you have already used on real applications.
const RETIRED_IN_FILLER = [];
for (const st of otherStandings) {
  // 2026-11-30: the regex-literal forms tolerate a leading \s* ('/^\s*X\s*$/' slipped past the first version).
  const S = st[0].toUpperCase() + st.slice(1);
  RETIRED_IN_FILLER.push([new RegExp('\\/\\^(\\\\s\\*)?' + S + '(\\\\s\\*)?\\$\\/|[\'"]\\d(st|nd|rd|th) year \\(' + S + '\\)[\'"]|[\'"]' + S + '[\'"]\\s*[\\],)]'),
    `class standing ${S} (profile.json says ${candidate.classStanding})`]);
}
// Options are worded per tenant ('I have obtained my high school diploma or GED', 'High School Diploma/GED',
// 'High School/GED'), so a retiredAnswers pattern should be broad ("high school") - a filler that only
// EXCLUDES the option is a rare false positive; a missed retired answer is a false claim on a locked application.
for (const r of (Array.isArray(prof.retiredAnswers) ? prof.retiredAnswers : [])) {
  if (!r || !r.pattern) continue;
  try { RETIRED_IN_FILLER.push([new RegExp(r.pattern, r.flags || ''), r.why || r.pattern]); }
  catch (e) { flag('LOW', 'bad-retiredAnswers-pattern', `profile.json > retiredAnswers has an invalid regex: ${r.pattern}`, [String(e.message)]); }
}
// Fillers built by fillers/build.js embed the whole profile as `const P = {...};`. That JSON is
// the CURRENT truth (and holds the retiredAnswers patterns themselves), so cut it out before
// matching - only answers written into the filler's own code can be stale.
function stripEmbeddedProfile(code) {
  const m = /const P = (\/\*@PROFILE\*\/\s*)?\{/.exec(code);
  if (!m) return code;
  let i = m.index + m[0].length - 1;
  let depth = 0;
  let quote = null;
  for (; i < code.length; i++) {
    const ch = code[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) break; }
  }
  return code.slice(0, m.index) + 'const P = {}' + code.slice(i + 1);
}
const fillerHits = [];
for (const dir of ['../.playwright-mcp']) {
  let files = [];
  try { files = fs.readdirSync(path.join(__dirname, dir)).filter(f => f.endsWith('.js')); } catch (e) { continue; }
  for (const f of files) {
    const raw = stripEmbeddedProfile(fs.readFileSync(path.join(__dirname, dir, f), 'utf8'));
    const code = raw.split('\n').map(l => l.replace(/(^|\s)\/\/.*$/, '')).join('\n');
    const why = RETIRED_IN_FILLER.filter(([re]) => re.test(code)).map(([, w]) => w);
    if (why.length) fillerHits.push(`${dir.replace('../', '')}/${f} :: ${why.join('; ')}`);
  }
}
if (fillerHits.length) flag('MED', 'filler-encodes-retired-answer',
  'a saved form filler still selects an answer a later rule retired - fix the filler (or delete it) before reusing it on the next req',
  fillerHits);

const order = { HIGH: 0, MED: 1, LOW: 2 };
findings.sort((a, b) => order[a.sev] - order[b.sev]);

console.log(`AUDIT ${new Date().toISOString().slice(0, 16).replace('T', ' ')}Z — ${items.length} rows\n`);
if (!findings.length) console.log('no tracking gaps found');
for (const f of findings) {
  console.log(`[${f.sev}] ${f.name} — ${f.detail}`);
  f.rows.slice(0, 12).forEach(r => console.log(`        ${r}`));
  if (f.rows.length > 12) console.log(`        ... +${f.rows.length - 12} more`);
  console.log('');
}
const high = findings.filter(f => f.sev === 'HIGH').length;
console.log(`${findings.length} finding(s); ${high} high severity`);
process.exit(0);
