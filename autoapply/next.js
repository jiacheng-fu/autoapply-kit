/* Generate NEXT.md - the single always-current worklist.
 *
 * User rule (2026-08-10): context is not storage. Anything that must survive a
 * context reset is tracked in a FILE.
 *
 * It had already gone wrong twice. Portal passwords were lost
 * because they lived only in a conversation, until creds.js gave them a file.
 * Then the same failure mode hit the worklist: state.json HAS every deadline,
 * but nothing rendered them into one place, so remembering what mattered
 * depended on whoever was still holding context.
 *
 * This file is generated, never hand-edited - it is derived from state.json,
 * health.json, credentials.json and portal-status.json, so it cannot drift from
 * the truth the way a hand-kept TODO does. Regenerate it after anything that
 * changes state:
 *
 *   node next.js            print and write NEXT.md
 *
 * CLAUDE.md tells every new session to run this FIRST. That is the part that
 * makes it survive a context reset.
 */

const fs = require('fs');
const path = require('path');
// AUTOAPPLY_STATE lets a test run read a COPY of state.json; the default is unchanged.
const STATE = process.env.AUTOAPPLY_STATE || require('./paths.js').STATE;
const { localDate, addDays } = require('./local-date.js');

// Local date in the user's timezone (profile.json > logistics.timezone). The UTC date rolls over in the evening, so a
// deadline due tonight at 23:59 was listed under MISSED DEADLINE (fixed 2026-10-24).
const today = localDate();
const read = f => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8')); } catch { return null; } };

const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const items = Object.values(s.items);
const health = read('health.json');
const creds = read('credentials.json');
const portals = read('portal-status.json');

// A closed row's date is history, not an obligation - the same exclusion as
// deadlines.js. Until 2026-10-24 this listed ~30 follow-ups on dead/rejected/
// skipped rows that DEADLINES.md correctly left out.
const CLOSED = new Set(['dead', 'rejected', 'skipped', 'duplicate']);
// EXCEPT a rejected row that still carries a live action/interview/offer follow-up
// A row that is rejected but WAITLISTED can carry a dated check that would
// otherwise never surface. Every other rejected row's follow-up is kind 'rejected'.
const LIVE_ON_REJECTED = new Set(['action', 'interview', 'offer']);
// ...and a SKIPPED row with a live action is a park with work still on it; it must surface too.
const isOpenObligation = i => !CLOSED.has(i.status) || ((i.status === 'rejected' || i.status === 'skipped') && LIVE_ON_REJECTED.has(i.followUp.kind));
const dated = items.filter(i => i.followUp && i.followUp.due && isOpenObligation(i))
  .sort((a, b) => a.followUp.due.localeCompare(b.followUp.due));
// A date the COMPANY set can be missed. A date I set as a nudge cannot - calling
// both 'OVERDUE' is the crying-wolf failure again, and the user caught it: three
// 'missed' items turned out to be reminders on applications that are still open.
const isDeadline = i => i.followUp.dueType === 'deadline';

// When the hour is known, a deadline passes at that hour. The zone label is read
// LITERALLY: "22:23 EDT" is UTC-4 even on a date after DST ends,
// i.e. 21:23 EST - the earlier, pessimistic instant. Never assume the label
// matches the local zone's current offset. Unknown label -> fall back to the date.
const TZ_OFF = { CDT: -5, CST: -6, EDT: -4, EST: -5, MDT: -6, MST: -7, PDT: -7, PST: -8, UTC: 0, GMT: 0 };
const dueInstant = f => {
  const m = /^(\d{2}):(\d{2}) ([A-Z]{2,5})$/.exec(f.dueTime || '');
  if (!m || !(m[3] in TZ_OFF)) return null;
  const [y, mo, d] = f.due.split('-').map(Number);
  return Date.UTC(y, mo - 1, d, Number(m[1]) - TZ_OFF[m[3]], Number(m[2]));
};
const lapsed = i => {
  const t = isDeadline(i) ? dueInstant(i.followUp) : null;
  return t !== null ? t <= Date.now() : i.followUp.due < today;
};
const overdue = dated.filter(i => isDeadline(i) && lapsed(i));
const slipped = dated.filter(i => !isDeadline(i) && lapsed(i));
const soon = dated.filter(i => !lapsed(i) && i.followUp.due <= addDays(today, 7));
const later = dated.filter(i => !lapsed(i) && i.followUp.due > addDays(today, 7));

// "Only the user can do this" vs "the agent can just do it" is the distinction that
// actually matters when picking up work, so it is computed rather than guessed.
const HUMAN_ONLY = /assessment|proctor|captcha|2fa|apple id|sign ?in|NDA|rate|interview|essay|why (this|do you)/i;
const isHuman = i => i.followUp.kind === 'assessment' || HUMAN_ONLY.test(i.followUp.note || '');

const line = i => {
  // `tag` was computed here and then never rendered, so every line looked
  // equally urgent and the deadline-vs-reminder distinction - the whole point of
  // dueType - was invisible in NEXT.md. Fixed 2026-09-07.
  const tag = i.followUp.dueType === 'deadline' ? '**DEADLINE**' : '`reminder`';
  const who = isHuman(i) ? 'YOU' : 'agent';
  // The hour, when it is known, belongs on the line itself. A date alone reads as
  // "some time that day" and that assumption has now cost two assessments.
  const at = i.followUp.dueTime ? ` ${i.followUp.dueTime}` : '';
  const first = String(i.followUp.note || '').split(/(?<=\.)\s/)[0].slice(0, 150);
  return `- **${i.followUp.due}${at}** · ${tag} · \`${who}\` · **${(i.company || '?').slice(0, 26)}** — ${(i.title || '').slice(0, 52)}\n  ${first}`;
};

const counts = {};
items.forEach(i => { counts[i.status] = (counts[i.status] || 0) + 1; });

const failing = health && health.checks ? health.checks.filter(c => !c.ok) : [];
const credGaps = (creds && creds.accounts || []).filter(a => a.url && !a.password);

const out = [];
out.push('# NEXT — live worklist');
out.push('');
out.push(`_Generated by \`node next.js\` on ${new Date().toISOString().slice(0, 16).replace('T', ' ')}Z. Do not hand-edit; regenerate instead._`);
out.push('');
out.push(`**${counts.submitted || 0} submitted · ${counts.new || 0} queued · ${counts.rejected || 0} rejected · ${counts.opened || 0} in progress**`);
out.push('');
out.push('_Before attaching a resume to ANY application: `node resume-for.js <url> --jd <file>` —_');
out.push('_builds the right tailored variant (~2s, verified truthful) and records it on_');
out.push('_the row. `--jd` is required (`--no-jd "<reason>"` if the JD is unreachable). Rules: `resume/tailor/README.md`._');
out.push('');

if (overdue.length) {
  out.push('## MISSED DEADLINE — company-imposed');
  out.push('');
  overdue.forEach(i => out.push(line(i)));
  out.push('');
}

if (slipped.length) {
  out.push('## Parked — my own reminder slipped, nothing lost');
  out.push('');
  slipped.forEach(i => out.push(line(i)));
  out.push('');
}

out.push('## Due within 7 days');
out.push('');
out.push(soon.length ? soon.map(line).join('\n') : '_nothing due this week_');
out.push('');

const humanSoon = [...overdue, ...soon].filter(isHuman);
if (humanSoon.length) {
  out.push('## Only the user can do these');
  out.push('');
  humanSoon.forEach(i => out.push(`- **${i.followUp.due}** ${i.company} — ${(i.title || '').slice(0, 50)}`));
  out.push('');
}

if (failing.length) {
  out.push('## Infrastructure failing');
  out.push('');
  failing.forEach(c => out.push(`- \`${c.name}\` — ${c.detail}`));
  out.push('');
}

if (credGaps.length) {
  out.push('## Portals with an application but NO recorded login');
  out.push('');
  credGaps.forEach(a => out.push(`- **${a.company}** — ${String(a.note || '').slice(0, 130)}`));
  out.push('');
}

// Oldest per-portal read, not the top-level checkedAt, which every
// `portals.js --only` run resets (2026-10-24, same fix as healthcheck.js).
const portalTimes = portals && portals.portals ? Object.values(portals.portals).map(p => p.checkedAt).filter(Boolean).sort() : [];
if (portalTimes.length) {
  const ageD = ((Date.now() - new Date(portalTimes[0]).getTime()) / 864e5).toFixed(1);
  out.push(`_Oldest portal read is ${ageD} days old (\`node portals.js\`)._`);
  out.push('');
}

if (later.length) {
  out.push('## Later');
  out.push('');
  later.forEach(i => out.push(`- ${i.followUp.due} · ${i.company} — ${(i.title || '').slice(0, 46)}`));
  out.push('');
}

const md = out.join('\n');
fs.writeFileSync(path.join(__dirname, 'NEXT.md'), md);
console.log(md);
console.error(`\n[written to autoapply/NEXT.md — ${overdue.length} overdue, ${soon.length} due this week]`);
