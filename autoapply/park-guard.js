/* park-guard.js - refuse a note that claims an answer is missing from profile.json
 * unless it shows the search that proved it.
 *
 * Why: an application was once parked with "DOB is nowhere in
 * profile.json" while identity.dateOfBirth had been there for weeks. Nobody
 * searched; the claim was simply written, then trusted for three months, and the
 * posting closed. User rule: false parks must be impossible, not just discouraged.
 *
 * Rule enforced here, for mark.js and followup.js (the only writers of notes):
 * a note containing an absence claim about profile.json must also contain
 *   profile-search: "<term>" -> none
 * (one or more search terms, each with its empty result). Write the search, then
 * the claim. If the search finds something, the claim is false - use the answer.
 *
 * It is deliberately generic: it does not know which questions exist, so it also
 * covers questions nobody has met yet.
 */
const ABSENCE = /\b(not|nowhere|never) (in|recorded in|found in|stored in) profile(\.json)?\b|\bprofile(\.json)? (has|holds|records|says) (no|nothing)\b|\bmissing from profile(\.json)?\b|\bnot in the profile\b/i;
const EVIDENCE = /profile-search:\s*"[^"]+"\s*->\s*none/i;

function checkNote(note) {
  if (!note || !ABSENCE.test(note)) return null;
  if (EVIDENCE.test(note)) return null;
  return 'REFUSED (park-guard.js): this note says an answer is missing from profile.json but shows no search.\n'
    + 'Search profile.json first (e.g. grep -i "<term>" profile.json). If it finds the answer, USE it - do not park.\n'
    + 'If it finds nothing, add the evidence to the note, e.g.:  profile-search: "birth" -> none\n'
    + '(An application once sat parked for 3 months on a DOB that profile.json held all along.)';
}

module.exports = { checkNote, ABSENCE, EVIDENCE };
