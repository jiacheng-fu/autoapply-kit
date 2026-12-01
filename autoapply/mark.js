/* Mark a posting's status - BY URL ONLY.
 *
 * Twice an ad-hoc "match on company name" one-liner flagged the wrong row as
 * submitted - a sibling posting at the same company that was never applied to.
 * A company has many postings; the apply URL identifies exactly one. This tool
 * refuses to guess.
 *
 *   node mark.js <url> <status> ["notes"]
 *   node mark.js https://job-boards.greenhouse.io/x/jobs/123 submitted "Verified 21/21."
 */

const fs = require('fs');
const path = require('path');
const { norm } = require('./dedupe.js');
const { localDate } = require('./local-date.js');
// AUTOAPPLY_STATE lets a change to this writer be tested on a COPY (CLAUDE.md "only reads" rule).
const STATE = process.env.AUTOAPPLY_STATE || path.join(__dirname, 'state.json');

// 'rejected' added 2026-08-02. It was previously folded into 'dead', which
// conflated two different things: a posting that vanished vs. a company that
// read the application and said no. Only the second one carries a lesson.
const VALID = ['new', 'opened', 'submitted', 'skipped', 'dead', 'duplicate', 'rejected'];

// Statuses that record something the user DID or a company DECIDED. Losing the
// only row that holds one loses the application itself.
const RECORDS = ['submitted', 'opened', 'rejected'];

const desc = h => `[${h.status}] ${h.company} :: ${h.title}  ${h.url}`;

function mark(url, status, notes) {
  if (!url) throw new Error('url required');
  if (!VALID.includes(status)) throw new Error('status must be one of ' + VALID.join('|'));
  const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const target = norm(url);
  const hits = Object.values(s.items).filter(i => norm(i.url) === target);
  if (!hits.length) return { ok: false, reason: 'no row with that URL', url };
  const exact = hits.find(i => i.url === url);

  // Which rows move. norm() collapses a Workday URL to tenant+req id, so the
  // en-US and plain copies of one req are the SAME group - and 'duplicate' used
  // to be applied to the whole group, original included. 2026-10-20: marking the
  // en-US copy of a Workday req duplicate also demoted the submitted row, and
  // the old "a duplicate stays a duplicate" rule then made `mark.js <url>
  // submitted` a silent no-op, so the repair could not be done with this tool.
  let rows;
  if (status === 'duplicate') {
    // 'duplicate' names ONE row - the copy - so it needs that row's exact URL.
    if (!exact) return { ok: false, reason: "'duplicate' applies to one row only: pass that row's exact url", matches: hits.map(desc) };
    // Never let the group lose its only record of an application.
    if (hits.length > 1 && RECORDS.includes(exact.status) && !hits.some(h => h !== exact && h.status === exact.status)) {
      return { ok: false, reason: `refusing: this is the only '${exact.status}' row for this posting. Mark the other copy '${exact.status}' first if this one is really the duplicate.`, matches: hits.map(desc) };
    }
    rows = [exact];
  } else {
    // duplicates of the same URL stay bookkeeping; the live rows move together.
    // If EVERY match is a duplicate, promote one so a repair is possible.
    const live = hits.filter(h => h.status !== 'duplicate');
    rows = live.length ? live : [exact || hits[0]];
  }
  if (hits.length > 1) {
    console.error(`WARNING: ${hits.length} rows share this URL's identity; changed ${rows.length}:\n` +
      hits.map(h => `  ${rows.includes(h) ? '->' : '  '} ${desc(h)}`).join('\n'));
  }

  const today = localDate();
  for (const h of rows) {
    const wasStatus = h.status;
    h.status = status;
    h.statusChanged = today;
    // 2026-11-23: every mark.js call is a session decision - automated filters must not undo it (vetted.js).
    h.vettedBy = { on: today, status };
    // KEEP the old note: marking a row rejected once replaced its whole
    // answer key with one line; it was only recovered from git. Same rule as
    // cs-filter.js / triage.js - never overwrite, carry the previous note along.
    if (notes) h.notes = (h.notes && !notes.includes(h.notes.slice(0, 80)))
      ? notes + ' | previous note: ' + h.notes : notes;
    // A submit CLOSES the park that was holding it. Submitted rows once still
    // carried their pre-submit "USER ..." action follow-up, so NEXT.md listed
    // finished applications under "Only the user can do these". At the moment a row FIRST
    // becomes submitted, any action on it is the park (post-submit tasks are set after this
    // call). A row that was already submitted - a portal re-verify, say - keeps its action,
    // which may be a real post-submit task.
    if (status === 'submitted' && wasStatus !== 'submitted' && h.followUp && h.followUp.kind === 'action') {
      const was = String(h.followUp.note || '').replace(/\s+/g, ' ').slice(0, 300);
      h.followUp = { kind: 'ack', on: today, note: 'RESOLVED - SUBMITTED ' + today + ', so the pre-submit ask (set ' + (h.followUp.on || '?') + ') is closed. It was: ' + was };
      console.error('closed the pre-submit action follow-up on ' + h.company + ' :: ' + h.title);
    }
  }
  fs.writeFileSync(STATE, JSON.stringify(s, null, 2));
  return { ok: true, updated: rows.map(h => `[${h.status}] ${h.company} :: ${h.title}`) };
}

if (require.main === module) {
  const argv = process.argv.slice(2);

  // The note is POSITIONAL. Before 2026-09-07 a `--note "..."` call was accepted
  // in silence: `notes` became the literal string "--note", the status still
  // updated, and the success line looked normal - so 21 rows lost their notes in
  // a single session, including the verbatim eligibility quotes that are the
  // whole point of the field. audit.js could not see it either, because its
  // decision-without-reason check only looks for an EMPTY note and "--note" is
  // not empty. Now the flag form is accepted properly, and any other unknown
  // flag is a hard error rather than a silent truncation.
  const flag = name => {
    const i = argv.indexOf('--' + name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const flagNote = flag('note');
  const positional = argv.filter((a, i) =>
    !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
  const unknown = argv.filter(a => a.startsWith('--') && a !== '--note');
  if (unknown.length) {
    console.error('unknown flag(s): ' + unknown.join(' ') +
      '\nusage: node mark.js <url> <status> "<notes>"   (the note is positional; --note also works)');
    process.exit(1);
  }

  const [url, status, positionalNote] = positional;
  const notes = flagNote !== undefined ? flagNote : positionalNote;
  const guard = require('./park-guard.js').checkNote(notes); // 2026-11-23: no unsearched 'not in profile.json' claims
  if (guard) { console.error(guard); process.exit(1); }
  try {
    const r = mark(url, status, notes);
    console.log(JSON.stringify(r, null, 2));
    if (!r.ok) process.exit(1);
  } catch (e) { console.error(String(e.message)); process.exit(1); }
}

module.exports = { mark };
