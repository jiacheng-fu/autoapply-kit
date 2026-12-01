/* Per-application follow-up state, from the Gmail scan.
 *
 * User rule (2026-08-02): when a Gmail scan finds a rejection, interview, etc.,
 * it is recorded on THAT application's row - per application, not as a giant
 * to-do list at the top.
 *
 * So the outcome of every reply lives ON its own row as `followUp`, and the
 * dashboard renders it as a badge next to the application it belongs to.
 *
 *   node followup.js                          list every follow-up
 *   node followup.js set <url> <kind> "<note>" [due=YYYY-MM-DD] [dueType=deadline|reminder]
 *       keeps the previous note after " | " (unless the new note already contains it)
 *   node followup.js replace <url> <kind> "<note>" [...]   deliberate rewrite, drops it
 *   node followup.js clear <url>
 *
 * kinds, roughly in order of how much they matter:
 *   offer       they made an offer
 *   interview   interview invited or scheduled
 *   assessment  a test to sit - usually the thing with a deadline
 *   action      something else needs doing (resubmit, verify, missing info)
 *   ack         application confirmed received - informational, no action
 *   rejected    they said no
 *
 * `rejected` is deliberately NOT the same as status 'rejected'. The status is
 * the pipeline state; this is the evidence and the date it arrived.
 */

const fs = require('fs');
const path = require('path');
const { norm } = require('./dedupe.js');
const { localDate } = require('./local-date.js');

// AUTOAPPLY_STATE lets a change to this writer be tested on a COPY of state.json.
const STATE = process.env.AUTOAPPLY_STATE || path.join(__dirname, 'state.json');
const KINDS = ['offer', 'interview', 'assessment', 'action', 'ack', 'rejected'];

const load = () => JSON.parse(fs.readFileSync(STATE, 'utf8'));
const save = s => fs.writeFileSync(STATE, JSON.stringify(s, null, 2));

// The same posting can occupy several rows (repo listing + ATS slug + aggregator
// link). Writing the follow-up to ALL of them duplicated every deadline on the
// dashboard - some postings showed three times. Write to the
// CANONICAL row only: the one furthest along the pipeline.
const CANON = { submitted: 4, opened: 3, rejected: 2, new: 1, skipped: 0, duplicate: 0, dead: 0 };

function canonical(rows) {
  return rows.slice().sort((a, b) => (CANON[b.status] || 0) - (CANON[a.status] || 0))[0];
}

// A date alone is not a time. An assessment hub's "Due On: <date>" can already be
// expired by mid-afternoon ON that date, because a date with no hour dies at the
// START of the day. So when the hour IS known, it must be stored as a field - not buried
// in prose where a generated table cannot show it and a reader has to find it.
// Format: "HH:MM TZ", 24-hour, with an explicit zone (EDT/CST/UTC/...), because
// a company's 11:59 PM ET is 10:59 PM for someone one time zone west - an hour
// earlier than it reads. User rule: record the actual TIME of deadlines and
// actions, not just the date.
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d [A-Z]{2,5}$/;

// Every rejection below used to `return console.error(...)`, which prints a
// complaint and then exits 0. A batch caller using execFileSync therefore saw a
// clean success for a write that never happened - the same silent-failure shape
// as the --note bug that destroyed 49 rows. So set() now returns false on
// refusal and the CLI exits non-zero. Found and fixed 2026-09-07 by actually
// checking `echo $?` instead of trusting the printed message.
const refuse = msg => { console.error(msg); return false; };

// set() used to REPLACE the note outright. One call once wiped a long row
// history (prep notes, meeting ids, a "told once, do not re-raise" marker); it
// was only noticed while recording the next follow-up, and restored from git. Every earlier session had been keeping
// history by hand-concatenating "<new> | <old>", which works until one call
// forgets. So set() now KEEPS the previous note under the new one unless the new
// note already contains it (the hand-concatenated style, so no duplication).
// A DELIBERATE rewrite - e.g. deleting a resolved "ASK THE USER" per CLAUDE.md - uses
// `replace`, which is the old behaviour, and says how much it dropped.
function set(url, kind, note, due, dueType, dueTime, replace = false) {
  if (!KINDS.includes(kind)) return refuse('kind must be one of: ' + KINDS.join(', '));
  if (dueType && !['deadline', 'reminder'].includes(dueType)) return refuse("dueType must be 'deadline' or 'reminder'");
  if (dueTime && !TIME_RE.test(dueTime)) return refuse(`dueTime must be 24-hour "HH:MM TZ" (e.g. "22:59 EDT"), got: ${dueTime}`);
  if (dueTime && !due && !(Object.values(load().items).find(i => norm(i.url) === norm(url)) || {}).followUp?.due) {
    return refuse('dueTime needs a due date - a time with no date cannot be scheduled');
  }
  const s = load();
  const t = norm(url);
  const hits = Object.values(s.items).filter(i => norm(i.url) === t);
  if (!hits.length) return refuse('no row with that URL: ' + url);
  const today = localDate();
  const target = canonical(hits);
  const prev = target.followUp || {};
  let full = note || '';
  let kept = '';
  if (prev.note && !full.includes(prev.note)) {
    if (replace) kept = ` (replaced: previous note of ${prev.note.length} chars dropped)`;
    else { full = full ? full + ' | ' + prev.note : prev.note; kept = ` (kept previous note, ${prev.note.length} chars)`; }
  }
  target.followUp = { kind, on: today, note: full };
  // The DATE carries over too when the event is the same (same kind) and no new
  // date was given. Until 2026-11-16 only dueType/dueTime were carried, so a
  // note-only `set` silently deleted the due date - it wiped a video-interview
  // DEADLINE out of DEADLINES.md, caught only by read-back.
  // A different kind is a new event (e.g. assessment -> rejected): no carry-over.
  const keptDue = due || (kind === prev.kind ? prev.due : null);
  if (keptDue) target.followUp.due = keptDue;
  // Carry over what a re-set cannot express, instead of silently stripping it.
  // dueType is the deadline-vs-reminder distinction from CLAUDE.md - dropping
  // it on rewrite would quietly turn a company deadline into "just a nudge".
  // detail is the long-form handoff text some rows carry.
  // 2026-11-23: dueType and dueTime describe the DATE, so they carry over only when
  // the date does. A kind change used to drop the due date but keep dueType, which
  // left a row as a dateless 'deadline' (audit 11-23).
  const sameEvent = kind === prev.kind;
  const keptType = dueType || (sameEvent ? prev.dueType : null);
  if (keptType && (keptDue || dueType)) target.followUp.dueType = keptType;
  // A carried-over hour would be a LIE once the date moves, so dueTime survives a
  // re-set only when the due date is unchanged. Better to lose the hour and show
  // "time unknown" than to show a confident wrong one.
  const keptTime = dueTime || (!sameEvent || (due && due !== prev.due) ? null : prev.dueTime);
  if (keptTime) target.followUp.dueTime = keptTime;
  if (prev.detail) target.followUp.detail = prev.detail;
  // clear stale copies left on the other rows for this posting
  for (const h of hits) if (h !== target) delete h.followUp;
  // set() now SAVES. It used to only mutate its own in-memory copy, so the CLI
  // duplicated the whole write loop afterwards just to persist - and that copy
  // wrote to every matching row, which is what re-created the duplicate badges
  // minutes after I had cleaned them up.
  save(s);
  console.log(`${kind.padEnd(11)} ${target.company.slice(0, 26)} :: ${target.title.slice(0, 40)}${kept}`);
  return true;
}

// clear() used to print "cleared 0", exit 0 and rewrite state.json for a URL
// that matched nothing - a mistyped URL looked like a success while the real
// follow-up stayed on the dashboard (2026-10-24). And with no URL at all, norm()
// returns '' and matched every row that has no url. Both now refuse.
function clear(url) {
  if (!url) return refuse('usage: node followup.js clear <url>');
  const s = load();
  const t = norm(url);
  const hits = Object.values(s.items).filter(i => norm(i.url) === t);
  if (!hits.length) return refuse('no row with that URL: ' + url);
  const had = hits.filter(i => i.followUp);
  if (!had.length) { console.log(`no follow-up on ${hits.length} matching row(s) - nothing written`); return true; }
  for (const i of had) delete i.followUp;
  save(s);
  console.log('cleared', had.length);
  return true;
}

function list() {
  const s = load();
  const rank = Object.fromEntries(KINDS.map((k, i) => [k, i]));
  const rows = Object.values(s.items).filter(i => i.followUp);
  rows.sort((a, b) => (rank[a.followUp.kind] - rank[b.followUp.kind])
    || (a.followUp.due || 'zzzz').localeCompare(b.followUp.due || 'zzzz'));
  if (!rows.length) return console.log('no follow-ups recorded');
  for (const r of rows) {
    const f = r.followUp;
    const when = f.due ? 'due ' + f.due + (f.dueTime ? ' ' + f.dueTime : '') : f.on;
    console.log(`${f.kind.toUpperCase().padEnd(11)} ${when.padEnd(24)} ${r.company.slice(0, 24).padEnd(25)} ${r.title.slice(0, 34)}`);
    if (f.note) console.log(`            ${f.note.slice(0, 110)}`);
  }
  console.log(`\n${rows.length} follow-up(s)`);
}

const [, , cmd, ...rest] = process.argv;

// Anything that is not a known command used to fall through to list(). That made
// a mistyped WRITE look like a success: on 2026-09-07,
// `followup.js <url> --days 3 --type reminder --note "..."` printed the entire
// follow-up list plus a plausible "171 follow-up(s)" total and recorded NOTHING,
// silently dropping four parked rows. A bare URL or an unknown flag is always a
// mistake, never a request to list - so say so and exit non-zero.
const USAGE = 'usage:\n' +
  '  node followup.js set <url> <kind> "<note>" [due=YYYY-MM-DD] [dueType=deadline|reminder] [dueTime="HH:MM TZ"]\n' +
  '      (set KEEPS the previous note after " | " unless your note already contains it)\n' +
  '  node followup.js replace <url> <kind> "<note>" [same keys]   (deliberate rewrite: drops the previous note)\n' +
  '  node followup.js clear <url>\n' +
  '  node followup.js                 (list)\n' +
  '  kinds: ' + KINDS.join(', ') + '\n' +
  'NOTE: arguments are POSITIONAL. --note / --days / --type are NOT supported.';

if (cmd === 'set' || cmd === 'replace') {
  const [url, kind, note, ...extra] = rest;
  const bad = [url, kind, note, ...extra].filter(a => typeof a === 'string' && a.startsWith('--'));
  if (bad.length) {
    console.error('flags are not supported here: ' + bad.join(' ') + '\n' + USAGE);
    process.exit(1);
  }
  // An unrecognised key=value used to be dropped in silence - the same shape as
  // the --note bug that destroyed 49 rows of notes. A typo like `duetime=22:59`
  // must fail loudly, not half-succeed.
  const KEYS = ['due', 'dueType', 'dueTime'];
  const kv = {};
  for (const a of extra) {
    const k = a.slice(0, a.indexOf('='));
    if (a.indexOf('=') < 0 || !KEYS.includes(k)) {
      console.error(`unrecognised argument: ${a}\n(keys are case-sensitive: ${KEYS.join(', ')})\n` + USAGE);
      process.exit(1);
    }
    kv[k] = a.slice(a.indexOf('=') + 1);
  }
  const guard = require('./park-guard.js').checkNote(note); // 2026-11-23: no unsearched 'not in profile.json' claims
  if (guard) { console.error(guard); process.exit(1); }
  if (!set(url, kind, note, kv.due || null, kv.dueType || null, kv.dueTime || null, cmd === 'replace')) process.exit(1);
} else if (cmd === 'clear') { if (!clear(rest[0])) process.exit(1); }
else if (cmd === undefined) list();
else {
  console.error('unknown command: ' + cmd + '\n' + USAGE);
  process.exit(1);
}
