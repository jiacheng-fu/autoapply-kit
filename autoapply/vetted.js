/* vetted.js - one definition of "a person (or a session) already decided this row".
 *
 * 2026-11-23: seven automated writers (cs-filter, triage, term-check, screen,
 * preflight-all, dedupe, limits) each carried their own copy of the test
 * "manual source or has a follow-up". Rows a session had re-checked live and
 * restored with mark.js matched neither, so the very next `cs-filter --write`
 * re-skipped six of them an hour after an audit restored them. User rule: a
 * false park that a person already corrected must never come back.
 *
 * mark.js now stamps `vettedBy` on every row it changes - every mark.js call is a
 * session decision - and every automated writer must skip a vetted row. The row
 * can still be closed by hand (mark.js) or found closed at apply time.
 */
const isVetted = i => !!(i && (i.vettedBy || /^manual/i.test(i.source || '') || i.followUp));
module.exports = { isVetted };
