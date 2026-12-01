# autoapply - session handoff

<!--
HOW THIS FILE WORKS (keep this comment; delete nothing else by accident)

NEXT.md and DEADLINES.md say WHAT is outstanding (generated - never edit them).
This file says what the last session LEARNED that no generated file can express:
the vetted next-queue, which eligibility traps are already ruled out, gotchas met on
this user's tenants, decisions the user can veto, and alarms that were withdrawn so
nobody re-raises them.

Rules:
- Hand-kept. Update it BEFORE ending every session (or when the user says stop).
- Newest block at the TOP. Each block is one session/run: a header with the date,
  the time range from `date +%H:%M` (never typed from memory) and what the user asked.
- Facts with evidence: verbatim quotes, req ids, where it was verified.
- When a question is ANSWERED, delete the question everywhere in this file - leave
  only the resolved answer, marked RESOLVED. Two copies of a fact is how the stale
  one gets read.
- Do not copy row details that live in state.json (notes, follow-ups) - point to the
  row instead. This file is for what does not fit on a row.
- Older blocks may be trimmed once nothing in them is still in flight; git history
  keeps them if the repo is versioned.
-->

## START HERE - <YYYY-MM-DD> <HH:MM>-<HH:MM> <TZ> (<what the user asked, in their words>)

- **Submitted:** <company - title - req id (portal/page confirmation; resume variant)>
- **Parked for the user:** <row - why - what exactly they must do - answer key is on the row>
- **Captcha sittings added:** <rows added to FINISH-LIST>
- **Vetted OUT (reasons on rows):** <company - one-line reason, e.g. "MS/PhD only", "non-US">
- **Judgment calls the user can veto:** <decision - why>
- **Gmail:** <window, tabs covered, spam checked how, what was recorded>
- **Lessons / tooling changes:** <filler or script fixed, rule added to CLAUDE.md>
- **Queue state at stop:** <what is left in FOCUS / CANDIDATE, what the next new work is>

## Standing context (keep current; not session-specific)

### Vetted next-queue
<!-- Rows already checked live and ready to apply, best first, with the check done. -->

### Ruled out (do not re-queue without reading why)
<!-- company / req - verbatim reason - date verified -->

### Per-tenant notes for this user
<!-- e.g. "Tenant X: account exists (creds id x); Use My Last Application drops HDYH" -->

### Withdrawn alarms
<!-- An alert that was investigated and is NOT a problem, with the evidence, so it is not raised again. -->

### Open questions for the user
<!-- Mirror of profile.json > openQuestionsForUser that blocks rows. Delete each when answered. -->
