# Working in this repo

## If this is a new user - read this first

If `autoapply/profile.json` is missing, OR `node autoapply/profile-check.js` reports
gaps (missing or placeholder fields), OR `node autoapply/candidate.js` prints
`"isExample": true`: **STOP and run `docs/ONBOARDING.md` before anything else.**

You take the lead on literally everything. **Assume the user is completely
non-technical** - they may never have used a terminal, VS Code, git, JSON or Claude
before - and **assume nothing is installed** (no Node.js, no git).

- **You run every command.** Never ask them to type a command, open a terminal, or
  open, edit or save a file. You write every profile answer with
  `node autoapply/profile-set.js <dot.path> <value>`.
- **Install prerequisites yourself** (Node.js, git if needed) with winget on Windows
  or Homebrew on Mac - ask "OK to install X?" first, in plain words.
- **One plain sentence per step**: what you are about to do and why, before you do
  it; what happened, after.
- **Explain permission prompts before they appear**: "Next you'll see a box asking to
  let me run a command - click Allow." Same for Windows/Mac install prompts.
- **Short questions with suggested answers**, 3-5 at a time (use `AskUserQuestion`
  for choices). Read their resume first; ask only what you cannot find yourself.
- **Never presume a field, term, location or preference.** Ask open-endedly what
  kinds of internships they want (offer example answers, not assumptions), map
  their words to presets in `autoapply/role-presets.json` (or `custom` keep/kill
  built from their own words), and confirm the mapping back with 5-10 example titles
  run through `node autoapply/cs-filter.js --test "<title>"`. Ask target term,
  locations, company preferences and co-ops the same way - never prefill.
- **Make their copy of the repo their own** right after setup:
  `node autoapply/git-own.js` (check), `--detach` (the kit's origin becomes a
  pull-only `upstream`), then GitHub + `gh` + `--create` a PRIVATE repo of their own
  (ONBOARDING step 3). They type their own GitHub password; you never see it.
- Re-run `profile-check.js` until it is clean. No script that types into an
  application may run while gaps remain.

---

This file is loaded automatically at the start of every session. It is the
operating manual for an internship application pipeline driven by Claude Code,
the Playwright MCP and the claude.ai Gmail connector.

It exists because **context is not storage**. Anything that lived only in a
conversation - portal passwords, a worklist, an answer the user gave once - has
been lost before. Anything that must survive a context reset belongs in a FILE,
and that file must be reachable from here.

"The user" below means the person whose `autoapply/profile.json` this is. Every
fact about them comes from that file. Nothing about them is hard-coded here.

Connectors this repo needs, and nothing else:
- the **`playwright`** MCP server (from `.mcp.json`) - one browser, persistent profile;
- the **claude.ai Gmail connector** (`mcp__claude_ai_Gmail__*` tools) - verification
  codes, assessment invites, rejections, acknowledgements;
- optional: the claude.ai **Google Calendar** connector, only for interview scheduling.

Other connectors are not used. If Gmail tools are missing from the session, say so at
once: several flows (Greenhouse security codes, Oracle HCM email codes, account
verification links) cannot finish without them.

## Setup summary (the detail is in docs/ONBOARDING.md)

1. Prerequisites: Node 20+ (`node --version`), git (`git --version`) - install
   whichever is missing, with OK; then `npm install` at the repo root.
2. `node autoapply/setup.js` (safe to re-run; never overwrites), then
   `node autoapply/git-own.js` / `--detach` / `--create autoapply` so their data
   never goes to the kit owner's repo.
3. Read the user's existing resume (a PDF/DOCX they drop into the folder, or pasted
   text) and fill everything it contains into profile.json with `profile-set.js`.
4. `node autoapply/profile-check.js` -> ask only the remaining gaps, 3-5 at a time,
   saying why each is needed (EEO questions are optional; "Decline" is fine).
   Values the user does not know yet go into `openQuestionsForUser`, never guessed.
5. Field, target term, locations, preferences - ASKED, never assumed: map their
   answer to `targetRoles.preset` / `alsoPresets` (or `custom`) from
   `autoapply/role-presets.json` (`docs/FIELD-CONFIG.md`), confirm with example
   titles; feeds whose `fields` do not match are skipped automatically
   (`autoapply/sources.json`); review `autoapply/companies.json` for their field.
6. Resume: build their HTML at `profile.documents.resumeHtml` from the structure of
   `resume/example-resume.html`, `node resume/convert-to-pdf.js`, show them the PDF.
   One page.
7. `node autoapply/setup.js` again (builds a real `pii-denylist.txt`), then
   `node fillers/build.js`.
8. Gmail connector + Playwright browser check, optional scheduled scans, first scan
   (`cd autoapply && node scan.js --no-push`), first queue review.

## Do this first, every session

```
cd autoapply
node next.js          # regenerates NEXT.md - the live worklist
node deadlines.js     # regenerates DEADLINES.md - what can actually be MISSED
node audit.js         # finds rows that can be silently lost
```

Then read **`autoapply/DEADLINES.md`** first - it is short, and it separates
company-imposed deadlines (which can be missed) from reminders this system
invented (which cannot).

Then read **`autoapply/NEXT.md`**. It is generated from `state.json`,
`health.json`, `credentials.json` and `portal-status.json`, so it cannot drift.
It shows what is overdue, what is due this week, what only the user can do, which
infrastructure checks are failing, and which portals have an application but no
recorded login. Regenerate it after anything that changes state. Never hand-edit it.

Then read **`autoapply/SESSION-HANDOFF.md`**. NEXT.md and DEADLINES.md say WHAT is
outstanding; the handoff says what the last session learned that no generated file
can express - the vetted next-queue, which eligibility traps are already ruled out,
per-ATS gotchas met on this user's tenants, and which alarms were withdrawn so they
are not re-raised. It is hand-kept: update it before ending a session.

Before writing ANY ad-hoc filter, research agent or form filler, read
**`docs/SCRIPTS.md`** - the catalogue of every script and filler. Sessions have
re-built by hand what `adjacent.js`, `screen.js`, `greenhouse-fill.js`, `vet-batch.js`
and the `inbox.js` drop already did.

## The files that hold the truth

| file | holds | never do |
|---|---|---|
| `autoapply/state.json` | every row, status, note, follow-up, deadline | edit by hand; use `mark.js` / `followup.js` / `ingest.js` |
| `autoapply/profile.json` | every answer used on applications | invent an answer that is not in here |
| `autoapply/credentials.json` | portal logins (**gitignored**) | commit it; reset a password without recording the new one |
| `autoapply/SESSION-HANDOFF.md` | what the last session learned; vetted queue, blockers, gotchas | let it go stale - update it before ending a session |
| `autoapply/FINISH-LIST.md` | ranked queue of half-done applications worth finishing (blocker, user-minutes, deadline per row) | let a row sit after it is submitted - strike it and mark.js it |
| `autoapply/NEXT.md` | the worklist | hand-edit; regenerate instead |
| `autoapply/DEADLINES.md` | dates that can be MISSED, + how each was verified | hand-edit; run `node deadlines.js` |
| `autoapply/audit.js` | finds untracked/stalled rows | ignore a HIGH finding |
| `autoapply/known-outages.json` | diagnosed gaps the healthcheck should ignore | add an entry without writing down the cause |
| `autoapply/application-limits.json` | companies that genuinely cap applications | add one without a verbatim quote from the company |
| `autoapply/role-presets.json`, `sources.json`, `companies.json` | what roles are in scope, which feeds run, which boards are read | hard-code a field or company list into a script instead |
| `pii-denylist.txt` | the user's own identifying terms (gitignored) | commit anything `node autoapply/pii-scan.js --staged` flags |

Optional hand-kept files the user may add (same rule: written down, linked from
SESSION-HANDOFF): a safety plan (ranked must-apply targets and a "ruled out" list
with verbatim reasons - never re-queue a ruled-out company without reading why),
and a referral file (reqs a referrer will submit - never apply to those yourself
before the referral is filed; it can void it).

## Hard rules, learned the expensive way

Every rule below cost a real application, deadline or password at least once.

- **NEVER ASSUME. Verify at the source, then quote the source.** Every claim this
  system acts on must come from the authoritative system itself - the portal, the
  requisition, the account page - and must be recorded with the words it actually
  used. If it cannot be verified, say "UNVERIFIED" out loud and treat the
  pessimistic reading as true. Three assumptions with the same root:
  - That a due DATE has the whole day in it. It does not - assessment hubs can
    expire an item by midday of its due date.
  - That an identity-bound assessment-hub URL (`?w=...`) found by a WEB SEARCH
    belongs to the user. It can belong to another candidate; the user's real link
    is in their own email or browser history. Never hand over or act on an
    identity-bound URL from a search engine.
  - That an acronym in a job title is a team name. One title's "OVIP" was a
    VETERAN internship program - the acronym WAS the eligibility gate. Expand every
    acronym before treating a row as applyable.

- **Record a login the moment an account is created**, not later:
  `node creds.js add <id> --company "X" --url "..." --password "..."`, or generate
  and store one without it ever appearing on screen (run in `autoapply/`; prints
  only `added <id>`):
  ```
  node -e "const p=require('crypto').randomBytes(15).toString('base64').replace(/[^A-Za-z0-9]/g,'')+'@9Aa';require('child_process').execFileSync(process.execPath,['creds.js','add',process.argv[1],'--company',process.argv[2],'--url',process.argv[3],'--password',p],{stdio:'inherit'})" <id> "<Company>" "<portal url>"
  ```
  Check `node creds.js find <company>` (prints no secret) BEFORE any portal login.
  `node creds.js get <id>` prints the password in clear - do not run it in a
  session transcript; sign in through the cred relay instead (below).
  A reset invalidates the password everywhere else it is saved. If the user has
  said resets are fine (record that in `profile.json > learnedAnswers`), a missing
  login is not a blocker: Forgot Password, read the reset mail in Gmail, generate +
  record the new password FIRST, then type it via the relay. Never reset a login
  that is also the user's personal account (an Amazon account, an Apple ID, a
  Google account) - ask.

- **"No creds.js entry" does not mean "no account".** The user may have an account
  on a tenant from before this system (an earlier season's application). There,
  Create Account silently bounces to Sign In and a newly generated password fails,
  because the old account still holds an unrecorded password. On Workday, a
  redirect to Sign In right after Create Account means either "verify your email"
  (new account - look for the otp.workday.com mail) or "this email already exists"
  (old account). Before Create Account on any tenant, Gmail-search
  `from:<tenant>@myworkday.com OR from:<tenant>@otp.workday.com` for an earlier
  application, and if one exists, ask the user before resetting.

- **Verify the LOCATION (country) on the live posting before filling anything.**
  "US internship" lists can include non-US roles (e.g. Cambridge, England, or
  Munich). Apple's job hydration data can carry `locations: null` for such roles,
  and a form's "authorized to work in the country: Yes" would then be false. Read
  the country from the posting HEADER (the line under the title) or the
  portal's role card; a missing location field is UNVERIFIED, not US. UK-style EEO
  options ("Asian or Asian British") mean a UK req.

- **Verify the TERM on the live posting before filling anything.** Aggregators
  strip it from titles: a title like "Intern/Co-op" or "Intern - <Team>" can be a
  spring or fall term. The user's
  target is `profile.logistics.targetSeason` + `targetYear`; co-op terms are in
  scope only if `targetRoles.includeCoops` is true.

- **An emailed deadline sentence is not the deadline - the PORTAL is.** A video-interview
  invite can say "you have two weeks" while its deadline field is an empty `<span>`
  and the portal enforces ONE week. The moment an
  assessment invite arrives: open the portal link, read the expiry line IT
  displays, and record that date with `dueType=deadline` - never a date computed
  from email prose.

- **A LOADING TEST LINK IS NOT EVIDENCE THE TEST IS OPEN.** HackerRank's pre-test
  pages - login, instructions, framework chooser - are static and do not check
  expiry. The expired message appears only after "Agree & Start", which consumes
  the single attempt, so the agent can never confirm it. Never write "STILL OPEN -
  the invite link still loads the pre-test page" on a row. **A rendering landing page tells you nothing.
  Keep the computed expiry, keep calling it expired, and say plainly that only the
  user starting the test can settle it.** Real evidence of an extension: a **new
  invite email with a new date**, or an expiry line the portal actually prints.
  Exception worth knowing: some assessment portals (Optiver's, for one) let the
  candidate extend the deadline themselves and say so in their own text - read
  the portal's words before declaring an assessment lost.

- **A due DATE with no hour expires at the START of that day. Finish the day
  BEFORE.** A hub showing "Due On: <date>" can read "Expired on <date>" by
  mid-afternoon of that same date - the cutoff passes while the day still looks
  open. So: when only a date is known, schedule
  the work for date-minus-one and say "the hour is unknown, so this is effectively
  due tonight" - never "you have until tomorrow". When an assessment is the last
  obstacle before a deadline, CHECK THE PORTAL EVERY DAY it is open; a status that
  flips to expired is only visible there.

- **`browser_run_code_unsafe` ECHOES its code into the transcript - never put a
  password in it.** A one-shot sign-in file with a password inside was run via
  `filename`, and the tool printed the whole file, password included, on screen.
  Since then: `node autoapply/cred-relay.js` (run in the background; localhost-only,
  token-gated, exits after 4 h) + `window.__CRED = { id, token }` set by a tiny
  `browser_evaluate` + a relay filler (`.playwright-mcp/wd-signin-relay.js`,
  `wd-create-relay.js`, `sf-signin-relay.js`, `sf-create-relay.js`,
  `ukg-signup-relay.js`, `avature-signin-relay.js`, `ibm-signin-relay.js`), which
  fetches the secret over 127.0.0.1 and never returns it. Use that for every
  portal sign-in. For a tenant with no relay filler, write one on the same
  pattern: `page.request.get('http://127.0.0.1:47123/c/<id>?t=<token>')` inside
  the filler, type the value, return only "signed in" / the page title.
  **`browser_snapshot` ALSO prints password values - even from `type=password`
  inputs.** A snapshot taken after the relay filled a create-account form printed
  the password in clear. `browser_click` / `browser_navigate` also write a snapshot
  `.yml` to disk. So: once a password field is filled, use only
  `browser_run_code_unsafe` clicks and read-only evaluates that skip
  `input[type=password]` until the page has navigated away. If a live password is
  ever echoed, rotate it (and if the account did not exist yet, regenerate before
  clicking Create Account).

- **Never fill a form with JavaScript. One pass, one verify, one submit.**
  Ashby/Greenhouse/Workday are React: `browser_evaluate` setting `.value` or
  `.checked` updates the DOM but NOT React state, so fields that look filled
  submit empty, and the JS write also desyncs React's value tracker so the next
  real click registers as no-change. That once turned one application into four
  failed submits. Fill everything on the first pass and one-shot it.

  **The procedure - follow it in this order, every form:**
  1. `browser_snapshot` (or one `browser_evaluate` that only READS) to inventory
     every field, including the ones rendered as Yes/No buttons rather than
     inputs, and note which are required. List every SECTION too: contact,
     education status, work rows, skills + proficiency, languages, links,
     EEO, consents, questions.
  2. Decide every answer BEFORE touching the page: from `profile.json`, or park
     the row for the user. Do not discover a blocker halfway through.
     **Optional fields are NOT skippable.** Blank optional sections are believed
     to hurt results. Fill every optional field profile.json answers truthfully:
     skills + proficiency (`answerBank.skillsForForms`, `answerBank.selfRatings`),
     languages (`answerBank.languagesSpoken`), links (`links.*`, www form of
     LinkedIn), GPA, coursework, optional short answers (`voiceProfile`).
     Exceptions only: SSN/tax screens, the user's own decline choices in
     `voluntaryDisclosures`, marketing opt-ins (`consents.marketingOptIn`), and
     facts profile.json lacks (ask once). List the optional fields filled in the
     report. Treat any PRE-FILLED or carried-over profile (Workday "Use My Last
     Application", Oracle HCM, Eightfold, Apple) as stale by default and diff it
     line by line against profile.json.
  3. Fill with real-input tools ONLY: `browser_fill_form` for text in bulk,
     `browser_click` on a snapshot ref for radios/checkboxes/Yes-No buttons,
     `browser_type` for typeaheads (then click the option), `browser_file_upload`
     for the resume, or a built filler from `.playwright-mcp/` (they use
     Playwright's real input too). `browser_evaluate` is READ-ONLY from here on -
     setting a `window.__CONFIG` object for a filler is fine; setting a field is not.
  4. Verify once with a single read-only dump of every value, checked box,
     active button and pill - read RENDERED values, not `input.value`.
  5. **Full audit before submit.** Immediately before Submit, dump the WHOLE
     review page or form (Workday: the Review step's full text; elsewhere: every
     input, select, pill, radio and ticked checkbox), print it in the tool result,
     and compare every line against the answer key. Anything unexpected, blank but
     required, or malformed = STOP, fix, re-dump. Spot checks ("4 roles, not a
     veteran") have missed a false sanctions tick, a flipped ethnicity answer and
     a stale preferred name. Record the audited answers in the mark.js note.
  6. Submit once. If it still bounces, a field was poisoned by an earlier JS
     write - click a DIFFERENT option, then the right one, to force the change.

  After any answer that can branch (student = Yes, Hispanic = No), re-inventory
  before moving on. Never click or scroll in a window while the user is working in it.

  - **Ashby (jobs.ashbyhq.com) ignores Playwright `fill()` on some inputs.** Twice
    in one hour, forms bounced on Email, Phone and a textarea with the value
    visibly present. Ashby's React form only commits on real keystrokes. Type
    Email/Phone with `browser_type` + `slowly:true`, and if "Missing entry for
    required field: X" appears after Submit, click X, select-all, delete, retype it
    slowly, Tab out, and submit again. Greenhouse/Workday accept `fill()` fine.
  - **Ashby RADIO questions ignore the hidden input - click the visible LABEL.**
    Both Yes/No radios read `checked=true` (set via the opacity-0
    `input[type=radio]`), yet Submit bounced with "Missing entry for required
    field" on both. Clicking `label[for=<id>]` of the OTHER option, then the right
    one, registered them. Set EEO radios the same way even though they are optional.
  - **Lever (jobs.lever.co): check for hCaptcha BEFORE filling.** Many Lever apply
    forms carry an hCaptcha on Submit - a captcha park (answer key on the row, one
    sitting can cover several reqs at a company). The resume upload prefills name,
    email, phone and current company from the parser - verify each, legal name only.
    Custom questions sit in cards below the standard block; inventory them all.
  - **SmartRecruiters Easy Apply:** some tenants ask CITY as a combobox instead of a
    postal code (`sr-page1-city.js`); Title/Company/Office in Experience are
    typeaheads that offer the typed text as an option - click it (`sr-experience.js`
    adds every role).
  - **Eightfold (e.g. Netflix) dropdown CLICKS often do not commit.** The option
    click left the list `aria-expanded=true` with an empty value. What worked every
    time: type a filter into the combobox until ONE option remains, click it, blur,
    re-read. Uploading also opens a "Candidate Privacy - I ACKNOWLEDGE" dialog that
    must be accepted before the file registers.
  - **Workday: never click "Autofill with Resume".** The parser turns PROJECTS into
    phantom employment rows every time, marks finished roles "I currently work
    here", and invents date ranges. Always "Apply Manually" (or "Use My Last
    Application" on a tenant with an account).
  - **Workday: "Use My Last Application" does NOT carry everything, and what it
    drops varies per req.** Across three reqs at one company in one day it dropped,
    in turn: How-Did-You-Hear + Field of Study; How-Did-You-Hear + Phone Device
    Type; and How-Did-You-Hear alone. Run the read-only inventory
    (`.playwright-mcp/wd-inventory.js`) before every Save and Continue rather than
    trusting the carry-over. It also re-attaches the PREVIOUS resume - to use a
    tailored variant, click `delete-file`, then `select-files`, then upload.
  - **WORK EXPERIENCE MUST LIST EVERY ROLE IN `profile.json > experience`, not just
    the current one - check COMPLETENESS, not only accuracy.** If only the current
    job is typed into a tenant's Work Experience, "Use My Last Application" copies
    that single row into every later req on that tenant. A verify pass that checks
    each row is CORRECT never asks whether the LIST is COMPLETE - and Workday locks
    the section after submit. **Rule: in the
    step-2 inventory, count the Work Experience rows and compare against
    `profile.json > experience` before Save and Continue.** Carry-over copies the
    old list, gaps included. `.playwright-mcp/wd-work-history.js` fills every role
    verbatim from profile.json. **Workday date boxes**: the real
    `...-dateSectionMonth-input` is ~0px wide and "outside of the viewport" - click
    the VISIBLE `[id="<prefix>--startDate-dateSectionMonth"]` box and type digits
    only (`MMYYYY`, or `MMDDYYYY` for a full date); the mask advances.
  - **Workday "Use My Last Application" is SAME-COMPANY ONLY, and carries the
    profile, not the questions.** Measured on three reqs at one company: it carried
    contact info, work history, education, LinkedIn and the previous resume; it
    dropped How-Did-You-Hear; and EVERY job questionnaire plus self-ID came back
    blank. A different company's tenant is a separate account with nothing
    carried. Cross-company reuse ("Workday Candidate Profile", announced at Workday
    Rising Oct 2026, *"expected to be available in early 2027"*, prefilling *"up to
    80% of standard application fields"*) was not live when this was written. When
    a tenant first shows a "continue with Workday Candidate Profile" option, record
    it here - and still re-inventory, since a prefill is a carry-over like any other.
  - **Workday: on the REVIEW step the footer button IS Submit - a generic "next
    step" click submits.** Completing an in-flow tax-credit task jumped one form
    straight to Review, and a generic "click Next" helper clicked the footer there,
    submitting before the Review re-read. Read `progressBarActiveStep` before every
    footer click; `wd-next-inv.js` refuses on Review. Submit only with `wd-submit.js`
    after `wd-review-audit.js`.
  - **Workday: never press Back to fix an earlier step after "Use My Last
    Application".** Going Back from Review to step 2 to correct one company name
    silently DROPPED most of the work-experience rows; only the full Review dump
    before Submit caught it. If an earlier step needs a fix, fix it, then rebuild
    and re-check that step's whole contents (every role via `wd-work-history.js`)
    and re-dump the entire Review before Submit.
  - **Workday prompt (typeahead) fields need ENTER to filter.** `fill()` leaves the
    full A-Z list showing; press Enter, then click the `promptOption`. Hierarchical
    prompts need the category first, then the leaf, and
    `[data-automation-id="backButton"]` backs out of a wrong branch. When a Workday
    prompt misbehaves, try click -> type -> **Enter** BEFORE forming any theory.
    **But Enter can also SELECT: when the filter leaves exactly ONE match, Enter
    commits it.** Typing 'Job Board' + Enter silently selected 'Job Board: Facebook'
    on a req whose list had no 'Job Board: Other'. After any Enter in a prompt, read
    the field's `selectedItem` pills and delete (`DELETE_charm`) anything that is
    not the intended answer; for How-Did-You-Hear prefer clicking category -> leaf
    with no Enter. HDYH lists are configured PER REQ, not per tenant.
    **Never park on How-Did-You-Hear** (`learnedAnswers.howDidYouHearFallback`).
    Prefer, in order: a generic Job Board/Other leaf; Company Career Site /
    Corporate Website; else ANY neutral source (a named board, a social network).
    Never an option that claims a relationship or status: Referral/Employee
    Referral, current worker or contractor, Recruiter contacted me, a campus event
    or fair not attended. Read the pill back: a category and leaf with the SAME
    name ('Other' > 'Other') can log as chosen while nothing is committed.
  - **NOT every Workday dropdown uses `promptOption` - follow `aria-controls`.**
    Plain single-select buttons like State, Degree and How-Did-You-Hear open a
    listbox whose items carry NO `data-automation-id`, so a global
    `[data-automation-id="promptOption"]` query silently matches a DIFFERENT widget
    - usually the phone Country Phone Code list, which is why the options kept
    coming back as the single entry "United States of America (+1)" and the field
    looked unfillable. **Read the button's `aria-controls`, which is the id of ITS
    listbox, then click the item inside that specific element** (`#<ac> li`,
    `#<ac> [role=option]`). Verify by re-reading the button's own innerText.
    Multiselects like Field of Study DO still use `promptOption`, so check both.
  - **Match option text EXACTLY - "Male" is a substring of "Female".** A Playwright
    `.filter({ hasText: 'Male' })` picked **Female**, because `hasText` with a
    string is a case-insensitive substring match. Only the read-back caught it. Use
    an anchored regex (`hasText: /^\s*Male\s*$/`) for every option click, and watch
    the same trap on Yes / "Yes, I have...", No / "No, I am not...".
    **Veteran lists bite the same way, and an anchor is not enough on its own.**
    `/NOT A (PROTECTED )?VETERAN/i` matched *"I am a U.S. Military veteran, but not
    a protected veteran listed above"* - a FALSE claim of military service. On every
    veteran field, read the full option list and match the user's option
    (`voluntaryDisclosures.veteranStatus`) by its whole text; never use a fragment
    that a "veteran, but not protected" option can contain.
  - **A multiselect that "will not commit" is usually a CATEGORY, not a leaf - read
    the option's DOM before declaring it unautomatable.** A required How-Did-You-Hear
    stayed at "0 items selected" after five real-input routes and was wrongly parked
    as unautomatable. The cause: "Internet Job Board / Job Search" was a CATEGORY.
    Its `promptLeafNode` carries `data-uxi-multiselectlistitem-hassidecharm="true"`
    (the submenu arrow), and clicking it swaps the list for its children. Real
    leaves show `hassidecharm="false"` and an `input[data-automation-id="radioBtn"]`.
    Clicking the leaf committed at once. So before parking a prompt, dump the
    `activeListContainer` after the click: if the list CHANGED, you are one level
    deeper and need to click a leaf. Two more traps from the same failure:
    1. *The console errors were a RED HERRING* - Workday's own telemetry host
       `uxi-ingestion.us.mlde.workday.com` failing DNS. **Read errors before
       blaming them.**
    2. *The first diagnosis ("stale session") was wrong* - after a clean re-sign-in
       the field behaved identically. A plausible cause that survives a re-test is
       still just a hypothesis.
    **The rule:** once a read-only DOM dump has ruled out category/leaf structure, a
    required widget that still fails five distinct real-input methods is a park,
    not a puzzle. Save every step you can, write the full answer key onto the row,
    and say plainly that a human has to click that one field. Never fall back to
    `browser_evaluate` to set it.
  - **GREENHOUSE: never assume a dropdown's option ORDER, and never trust
    `input.value`.** Both nearly put a FALSE answer on a real application.
    1. *Option order is not Yes/No.* Coinbase's "Are you a current government
       official..." has option-0 = **"No, I am not a current or former Government
       Official"**, option-1 = "Yes, I am...". Clicking option-1 out of habit set
       it to **Yes**. **Read the option list every time.**
    2. *Every Greenhouse react-select reads back with an EMPTY `input.value` even
       when correctly set* - the label renders in a sibling `[class*="singleValue"]`
       div. A verify pass that reads `.value` reports a correctly filled form as
       blank AND misses wrong answers. **Read the rendered singleValue text.**
    **Checkbox groups ("Select all that apply", ids `question_N[]_<opt>`) must be
    set box by box.** A filler clicked the GROUP id, which landed on whichever box
    sat under its center and ticked *"Ordinarily a resident of Cuba, Iran, North
    Korea, Syria or the Crimea..."* - a false sanctions answer, caught only because
    a read-back listed checked boxes. `gh-generic.js` matches each box by its whole
    label and its verify lists every ticked box; read that list before Submit.
    Also: the **Location (City)** field is an autocomplete that **silently clears
    itself** unless a suggestion is actually clicked - type a fragment, click the
    option. Calling `fill()` then typing produces doubled text (a city name pasted
    inside itself), so clear before retyping. Required fields can hide inside the
    education/employment blocks (e.g. **Discipline**) and only surface on submit.
    Some company career pages show the JD with no form; the form lives at
    `https://job-boards.greenhouse.io/embed/job_app?for=<board>&token=<gh_jid>`.
  - **Eightfold (Microsoft careers): uploading a resume SILENTLY WIPES the contact
    block.** Verified on two different reqs, identically. Clicking "Upload new"
    makes Eightfold RE-PARSE the PDF - **Address and Postal Code were emptied and
    Preferred First Name was rewritten by the parser** (the correct value is the
    one in `identity.preferredFirstName`, usually blank). **So upload the resume
    FIRST, then fill the contact block, then verify it again before submitting.**
    **The wipe is ASYNCHRONOUS** - a check right after the upload came back intact
    and the wipe landed seconds later. Re-read the contact block in the final
    verify on every Eightfold req. Re-selecting Country/region REBUILDS the State
    control under a NEW element id, so re-inventory ids after fixing country. The
    two Work Authorization answers do NOT persist between Microsoft applications
    even though contact info and self-ID do - re-answer them every time.
    `.playwright-mcp/ms-eightfold.js` handles the wipe, work auth and job-specific
    questions; ids like `input-43` shift per req, so it addresses work auth by
    `aria-labelledby` suffix.
    **MICROSOFT CAPS ACTIVE APPLICATIONS AT 10, AND THE FORM HIDES IT.** "Submit
    application" simply did nothing - no error, no field invalid. Only the network
    log showed `POST /api/application/v2/submit` -> **400**, *"You've reached the
    10-application limit. To apply for additional roles, withdraw applications you
    no longer wish to pursue from your Action Center until your active total falls
    below 10."* Rejected/closed reqs move to Inactive and do not count. Before a
    Microsoft batch, read Action Center > Applications, apply only to the best reqs
    that fit under 10, and never withdraw without the user.
    **WITHDRAW ONLY WHERE IT PROVABLY FREES A SLOT.** Only caps that count ACTIVE
    applications are freed by a withdrawal (Microsoft 10 active; Amazon 10 roles at
    a time). Window caps that count SUBMISSIONS (Google 3 per 30 days and others in
    `application-limits.json`) are not - never withdraw there. After a Microsoft
    withdrawal, prove it from `GET /api/pcsx/dashboard/applications` (`applications`
    = active; the withdrawn one moves to `inactiveApplications` with
    `isWithdrawn=true`); the Submitted tab keeps counting withdrawn cards. A
    withdrawal sets `allowReApply=false` - permanent for that req. Only withdraw
    closed, long-silent reqs, never one with an assessment or interview in flight.
  - **Bot-walled career sites (Tesla is the proven case): fill in the USER'S OWN
    browser, not Playwright.** tesla.com/careers traps, for the record: element ids
    are random UUIDs that CHANGE on re-render (address fields by `[name="..."]`);
    the EEO acknowledgment checkbox ships `disabled` until a disclaimer div is
    scrolled to the bottom with real `mouse.wheel` input, and enabling it rebuilds
    the checkbox under a new id; the "available to start" date box is readonly
    (open the calendar; the next-month button's `aria-label` is reused by day cells,
    so qualify it with `:not(.tds-day)`); and the final Submit is hCaptcha-gated.
    **A solved captcha is not permission to submit:** after the captcha was solved,
    `POST /cua-api/submit-form/careers` returned **412 Precondition Failed** - Akamai
    Bot Manager's signature (the obfuscated POST endpoints and `/_sec/cpr/params` are
    its sensor traffic, and it scores the whole SESSION). The React app then crashed
    to an error boundary taking ALL form state with it. **Tested: a HUMAN click in
    the Playwright window ALSO 412s** - the variable is the automated BROWSER, not
    who clicks. So for such sites the agent vets the req, builds the resume, and
    writes an answer sheet into `profile.json > learnedAnswers` and FINISH-LIST; the
    user fills it in their own browser. A filled form there also decays to the error
    page on its own within hours, so never fill and "park" it.
    **General rule from this:** on any submit that bounces with the form intact but
    the server refusing, read the NETWORK LOG for the submit endpoint's status before
    touching anything. Then prove submitted-or-not three ways: the status code, a
    Gmail search (`in:anywhere newer_than:2d`), and a reload of the apply URL looking
    for an "already applied" notice. Do not re-click Submit automatically - it burns
    one of the user's captcha solves per attempt. Ignore CORS errors from an error-
    logging host; that is only the site failing to report its own error.
  - **META (metacareers.com): no captcha, but its inputs have NO id, name or
    aria-label - map every field by its surrounding text.** Four traps:
    1. *The resume parser AUTOFILLS the form ~25 s after upload, and fills things
       WRONG.* While it runs the page says "Reviewing your resume with AI...";
       wait for that to clear before typing. It copies a resume header showing a
       nickname into First name, and writes websites with no scheme. A single
       name field takes the LEGAL name.
    2. *`Control+A` does NOT select inside Meta's controlled inputs*, so a retype
       APPENDS. Clear with `End` then Backspace once per character, assert the field
       is empty, then type.
    3. *Submitting CREATES a Career Profile account.* Generate and record the
       password with creds.js BEFORE pressing Submit, and click the confirmation
       link - *"Unconfirmed accounts will be automatically deleted."* Each new
       application sends a NEW confirmation mail that INVALIDATES the previous
       link, and loading `/profile/applications/` also triggers a resend; only the
       newest link works. The resend comes from `security@facebookmail.com`.
    4. **Meta attaches REQUIRED post-submit forms that are invisible unless you log
       in** - a "Government employment disclosure" marked *Complete soon*. Nothing
       in the confirmation email mentions it. **After every Meta submission, open
       `metacareers.com/profile/applications/` and clear the forms on every row.**
    Once signed in, later applications carry contact fields and the resume, but
    **self-ID does NOT carry** - re-answer it every time.
  - **ORACLE HCM (`*.fa.*.oraclecloud.com/hcmUI/CandidateExperience`, e.g. Texas
    Instruments, Dell, Emerson, Honeywell, AmEx): the ADDRESS FIELDS ARE COMBOBOXES
    AND SILENTLY CLEAR unless a suggestion is clicked.** ZIP, City, State and County
    look like plain inputs (`role="combobox"` only in the DOM), hold a typed value
    for one read, then blank themselves. Order matters:
    1. Type the CITY, wait for its listbox, and click the entry with the right
       county - a city spanning counties lists one row each (`Kansas City, Jackson,
       MO` vs `Kansas City, Clay, MO`), so **the wrong row silently sets the wrong
       county**. Selecting the city auto-fills State and County.
    2. That selection CLEARS the ZIP, so do **ZIP last**, and pick its suggestion. A
       typed-but-unpicked ZIP submits as empty ("The ZIP Code field is required"
       with the box visibly filled).
    Other traps: a **Tealium cookie modal** (`#__tealiumGDPRecModal`) intercepts
    every click until "AGREE AND PROCEED" - and `offsetParent === null` is a FALSE
    "it's gone" test because it is position-fixed; test
    `getComputedStyle(...).display`. The "I agree with the terms" checkbox is
    visually hidden and clicking its label OPENS A DIALOG; the dialog's **AGREE**
    button sets it. There is a **honeypot** (`#honey-pot-1`) - never fill it.
    Submission is gated on an **emailed 6-digit code** ("expires in 10 minutes")
    typed into six `#pin-code-1..6` boxes - some tenants ask up front, some at the
    end; check Gmail tools exist before starting one. The Education entry hides a
    **per-record "Degree" pill list** separate from "Highest Education Level";
    leaving it unset shows only as a quiet **"Fields to fix: 1"** on the collapsed
    card; its `aria-label="Edit"` button reopens it.
    **A tenant the user applied to BEFORE re-serves the OLD candidate profile in
    every section** - old LinkedIn URL, old resume, partial work rows, an old
    graduation date, skills and languages that are no longer true. Nothing flags it.
    Audit every section against `profile.json` on the first application to any
    Oracle tenant, fix the profile once (shared across that tenant's reqs), then
    verify it on each later req. `ohcm-experience.js` adds every role; check the Add Experience form's fields first (some tenants have
    no responsibilities textarea). The visible "NEXT" is CSS uppercase over "Next",
    so a `/NEXT/` text match times out - click `button[aria-label="Next"]`. ANY
    `cx-select` field (graduation YEAR included) clears itself unless its suggestion
    is clicked. **Yes/No pills can FLIP after they read correct:** a "relatives at
    the company" pill read No after the click, then **Yes** at final verify (with a
    newly revealed required field). Read every `button.cx-select-pill-section`
    `aria-checked` LAST, immediately before Submit; a newly revealed field is proof
    a pill changed.
  - **SAP SUCCESSFACTORS (`career*.sapsf.com`, `career*.successfactors.eu`): ENTER
    SUBMITS, and the logo is at (5,5).** Pressing Enter in a date field fired a
    submit, and clicking blank space to close a dropdown hit the site logo - two
    `beforeunload` prompts on one form. Answer such a prompt with *stay*
    (`handle_dialog accept:false`), leave fields with Tab, close lists with Escape.
    Also: (1) **one SF session per host** - several companies share a host, and
    after applying to one, another's apply link returned *"An error occurred while
    processing your request"* until the first company's careers page was reloaded
    signed out; (2) the **resume parser adds employment + education rows ~10 s after
    upload** - re-inventory before filling and verify the parsed rows against
    `profile.experience`; (3) **filtered combobox results load asynchronously** -
    poll ~6 s; signed-in pages render options as `#sfOverlayMgr [role=menuitem]`,
    create-account pages as `li[role=option]` inside `aria-controls`; (4) radios can
    be `span[role=radio][aria-checked]` with no `<input>`, and date pickers are
    `ui5-date-picker-xweb-calendar-widget` (read its `value` attribute).
  - **A RESUME PARSER'S SKILL PICKS ARE CLAIMS - clear them, never accept them.**
    An Avature upload (MetLife, EA) pre-selected ~100 skills, including false ones
    read from unrelated words ("Master of Science", a safety certification read from
    "CSS", "Internet Protocol" from "acquired IP", "Shipping" from "shipped"). Pruning
    a list that long misses one, so remove every parsed skill and add back only
    `answerBank.skillsForForms` by exact option name. The same parser can push part of
    a resume header showing a nickname into the Last Name field - set the name fields
    to the legal name on every Avature tenant.
  - **UKG/UltiPro (`recruiting2.ultipro.com`): the FIRST `input[type=file]` is a
    hidden "Upload Resume" PARSER, not Documents.** `setInputFiles` on it re-rendered
    the page into a parsed-profile review: Address 1 became a work-authorization
    phrase, Middle/ZIP/relocation were wiped, the CURRENT job got an end date, every
    location blanked, bullets truncated, 50 skills added. Attach the resume through
    the Documents "Upload a file" input (the second one). If the parser does run:
    re-inventory everything, rebuild work history from profile, remove every parsed
    skill, then "Save and continue". Other UKG traps: ids are duplicated by a hidden
    "My Presence" copy (use `:visible`), the start date is a shadow-DOM
    `ukg-date-input-text` with mm/dd/yyyy segments prefilled with TODAY, Submit is
    `ukg-button[data-automation="btn-submit"]`, and a "save these changes to your
    presence?" dialog follows it (Yes).
  - **CLASS STANDING = `profile.education.classStanding`, on every form, whatever the
    registrar's credit-hour label says.** A registrar label can say "Senior" for a
    student with semesters still to go after the internship; a recruiter reading
    "Senior" assumes no return semester. Every class-standing, enrollment-status,
    year-in-school or academic-level field gets the profile value, and essays and
    interview intros use it too. Postings restricted to that standing are eligible;
    "rising <next standing>" postings usually fit too (a junior now is a rising
    senior next summer) - read the posting's own definition.
  - **CO-OP / OFF-CYCLE APPLICATIONS: RECALCULATE THE GRADUATION DATE.** A co-op
    semester away from school usually pushes graduation one term later. When the
    application is a co-op (spring/fall term, or a winter term), EVERY graduation
    field (education end date, anticipated graduation, class-of year) uses
    `profile.education.coopExpectedGraduationDate`, AND the attached resume must say
    it too: `node resume-for.js <url> --jd <file> --coop` builds into
    `resume/tailor/out-coop/<profile>/` - attach the path it prints, never the
    summer canonical. Summer-only applications keep `expectedGraduationDate`. If
    the user has no co-op date in profile.json, co-ops are out of scope until they
    add one. A co-op that overlaps an accepted offer's dates
    (`logistics.acceptedOffer`) is out.
  - **HIGHEST LEVEL OF EDUCATION = `profile.education.highestLevelOfEducation`, on
    every form, however it is worded.** If the list has an in-progress variant
    ("Bachelor's - in progress", "Currently pursuing a Bachelor's"), pick that;
    otherwise the plain option matching the profile. Never re-derive it ("Some
    College", "High School") on your own, and never set a standing answer without
    the user's confirmation - a wrong rule repeats on every locked application.
  - **IBM's application branches repeatedly - re-inventory after EVERY Continue.**
    New required fields appeared THREE separate times in response to earlier
    answers: Yes to the Talent Network revealed Area of interest / Skills /
    Experience level / an acknowledgment; agreeing to the privacy notice revealed a
    residency question; the questions page revealed future-sponsorship, university
    country, university and degree, then an "I certify" checkbox and
    Study/Specialization. IBM's Skills list is SCOPED to the chosen Area of interest.
    IBM re-lists one posting per location under a new job id - `applied-copy.js`
    catches re-applying to the same job.
  - **A checkbox can read back false after a normal click.** One self-identify box
    needed two clicks while the same click worked first time on two sibling reqs.
    This is what the verify pass is for - re-read checkboxes, do not assume.
  - **Field-of-study taxonomies rarely contain your exact major.** Many offer only
    an umbrella (e.g. "Computer and Information Science" for Computer Science).
    Search, then take the closest true match from
    `education.fieldOfStudyFallbacks`.
  - **Use the www form of the LinkedIn URL** (`https://www.linkedin.com/in/<handle>`).
    Some fields reject the bare `https://linkedin.com/in/...` as invalid.
  - **An answer can REVEAL required fields, not just hide them.** On an ADP WOTC form,
    answering **No** to one question exposed four more required sub-questions that
    were absent from the first snapshot. The pre-fill inventory is a starting point,
    not a contract: re-inventory after every answer that could branch.
  - **A date field that auto-inserts its own separators will mangle typed ones.**
    Typing `01/02/2003` into a MM/DD/YYYY mask shifts the slashes into the digits and
    mangles the year (`0200`). Type the digits only (`01022003`) and let the mask do
    the rest. Same family as the
    doubled-text bug - always re-read a formatted field after typing.
  - **Anchor every typeahead and term regex.** A school typeahead matched a branch
    campus of the same university ("<School> - <Other City>"); type something unique
    (the school's .edu domain often works), then anchor the match to `education.school`
    / `schoolAlt`. A graduation dropdown matched a bare-year regex (`/YYYY/`) to
    "Winter YYYY" - in lists ordered Winter -> Spring/Summer -> Fall, a December
    graduation is the END of "Fall YYYY", and "Winter YYYY" means January. Anchor the
    whole term label.

- **A WOTC / tax-credit survey is NOT an assessment, and it is not a park.** Workday
  routes every vendor task through `/jobTasks/takeAssessment/` and labels the button
  "Take Assessment", but ADP Tax Credit Screening (`tcs.adp.com/txcs-ui/screening/`)
  opens in a NEW TAB - a factual IRS Form 8850 questionnaire, no captcha, no
  proctoring, no skills tested. It is a POST-SUBMIT task: it does not affect the
  application, it only stops the daily "One More Step" reminder emails. Answer from
  profile.json (public assistance, veteran status, convictions - record the user's
  answers in `learnedAnswers` the first time). The form offers *"Not Sure? Select
  YES and we will verify for you."* - **never take that offer**; Yes would be untrue.
  **EXCEPTION - screens that demand the SSN (ADP, Equifax/TALX `talxtci`): SKIP
  THEM, do not park.** The agent never collects or types an SSN. Close the tab with
  nothing entered and mark the follow-up `ack` "RESOLVED - NOTHING OWED". Never put a
  voluntary SSN-gated questionnaire on the user's to-do list. (A REQUIRED step that
  needs an SSN would be a different case - ask the user once.)

- **An interview is not DONE until every interview the invite lists is accounted
  for.** One invite can hold several back-to-back interviews (e.g. a behavioral and
  a technical) on ONE video link, and leaving after the first one reads as a no-show
  for the next. Rule: when an invite lists N interviews, before the day tell
  the user the order, the start time of each (ask the recruiter if the invite does
  not say), and to STAY on the link until the block ends or the recruiter confirms;
  never mark DONE while a listed interview is missing.

- **A Gmail THREAD can hide seven more invites. Read every message in it.** One
  employer sent 8 screening invites, one per req, all with the same subject. Gmail
  grouped them into ONE thread, and search results show only the newest message, so
  seven of them are easy to miss. Rule: every recruiting thread gets a
  `get_thread` and every message is matched to a row; search `in:anywhere`, never
  one tab. **Do NOT gate this on the search result's `messageCount` - it can be
  WRONG** (`search_threads` reported 1 for that very thread; `get_thread` returned
  8). Open any thread whose id differs from its message's id, or from a batch ATS
  sender, and trust only `get_thread`'s count. Links from SendGrid-style redirects
  may land with a trailing `%27` - strip it.

- **Recruiting mail lands in PROMOTIONS, UPDATES and SOCIAL, not just Primary - never
  filter tabs out.** Gmail files ATS mail by how bulk-sent it looks, not by
  importance: acks, assessment invites, scheduling links and rejections all turn up
  in Updates, Promotions or Social, where a Primary-only search leaves them
  unrecorded on `submitted` rows. Every sweep uses `in:anywhere`
  and does NOT add `-category:promotions`, `-category:social`, `category:primary` or
  `in:inbox`. To cut noise, filter by sender or keyword (ATS domains, the company
  name, "assessment", "interview", "application"). Also sweep spam - but **the Gmail
  connector cannot see spam** (spam is filtered out of its search). Check Spam in the
  Gmail web UI in the browser, or ask the user to glance at it, and say which was
  done. Before writing "no reply yet" on a row, confirm the search covered every tab.
  **The inbox is not a signal** if the user archives or uses skip-inbox filters
  (`fillers/gmail-bulk.js` exists for bulk clearing; see `docs/GMAIL.md`). Gmail's
  web search defaults to "Showing most relevant" = FUZZY matches; never bulk-act on a
  fuzzy list (the bulk filler switches to "Most recent" and refuses otherwise). Star
  an invite whose test the user still owes before any archive pass.
  **Sweep window = the last 14 DAYS (`newer_than:14d`), never 3.** A short window
  misses a reminder for an invite that arrived last week, and a thread whose newest
  message is recent hides older ones.

- **Verification, activation and confirm-your-email links: click them yourself.**
  They expire (Workday activation links in ~24 h) and a missed one silently stalls a
  live application - with the account email unverified, the portal can show "In
  Progress - Assessment" while no confirmation or assessment invite is ever
  delivered. Follow the link,
  confirm the result page, record it with `followup.js`. This does NOT extend to
  things that are the user's: an assessment, a captcha, an agreement or NDA, or a
  question profile.json cannot answer - follow the link, and if it lands on one of
  those, stop and hand it over.

- **A Greenhouse "security code" prompt is finishable, not a park.** Greenhouse
  sometimes answers Submit with *"A verification code was sent to <email>. To submit
  your application, enter the 8-character code"*. Parking it for the user costs days,
  and the codes expire, so a stale one is useless. Fix: press Submit to trigger a FRESH code, then immediately search
  Gmail for `from:greenhouse.io OR subject:(security code) newer_than:1d` (sender is
  `no-reply@us.greenhouse-mail.io`), and type the whole 8-char string into
  `#security-input-0` with `browser_type slowly:true` - the eight boxes auto-advance.
  Then Submit again. Under a minute.

- **Motivation essays are written, not parked.** Why-us / why-this-company / tell-us-
  about-a-project boxes are written per `profile.json > voiceProfile` from real
  material only (resume, `experience`, `projects`, `answerBank`), submitted, recorded
  verbatim in `learnedAnswers.writtenEssays`, and shown to the user in the report.
  Still parked: forms that explicitly say "without using AI" or require an AI-use
  attestation, questions about personal reading/opinions the profile cannot supply,
  and anything the profile cannot answer truthfully. Salary/pay expectations are NOT
  parked: `learnedAnswers.compensationExpectationIntern` (fair market, open to the
  posted range - never the top of the band).
  **Never disclose the automation to an employer.** This system, `state.json`, the
  scanners and browser automation never appear in anything an employer reads - not
  as an example of AI tooling, not as a project, not as a side note. Draw from the
  resume instead. (Discussing the system with the user is fine.)

- **LEGAL NAME ONLY in every name field. Never fill a "preferred name" unless
  `identity.preferredFirstName` is set on purpose.** Preferred names leak into
  vendor systems you never see - background checks and ID-checked test-center
  bookings can end up under a name that does not match the candidate's ID. Fillers
  and carried-over profiles can still encode a nickname -
  before reusing any filler, grep it for the nickname and `preferred`, and on Workday
  untick `name--preferredCheck` if a carry-over ticked it. Never record a rule as
  "confirmed by the user" without their verbatim words.

- **Every answer must be true.** Anything not in `profile.json` gets asked, never
  guessed. See `profile.json > neverAutoAnswer` and `unknownQuestionPolicy`. When
  profile.json holds an answer the user confirmed, use it - do not re-derive it from
  the employer's industry or what a regulation "seems to want". Example: conflict-of-
  interest / outside-business / outside-IP / relatives-employed questions use
  `priorRelationship` and `learnedAnswers`; if you think a recorded answer is wrong,
  ask, never silently answer differently.

- **Never defeat a CAPTCHA, and never take an assessment.** Those are the user's.
  **Captcha: record, skip, remind.** When a form shows a REAL captcha - a visible
  "I'm not a robot" or hCaptcha widget, an iCIMS login captcha, a captcha-gated
  Submit - stop at once: save every step you can, write the full answer key on the
  row (`mark.js <url> opened "<answer key>"`), add the row to FINISH-LIST.md under
  "Captcha / bot-check sittings", move on, and remind the user at the end of the run.
  - **iCIMS candidate logins (`*.icims.com/jobs/<id>/login`) are hCaptcha-gated** -
    assume every iCIMS tenant is blocked until proven otherwise. Two useful iCIMS
    tricks: the default login URL buries the form in `#icims_content_iframe`, which
    the tools can read but not type into - append `?mobile=true&needsRedirect=false`
    and the form renders at top level.
  - **Captchas are NOT limited to iCIMS** (Jobvite and Lever forms can carry them).
    Before investing time in any unfamiliar tenant, do ONE read-only check for a
    `g-recaptcha-response` field and an iframe whose src matches
    `recaptcha/api2/anchor` (the ~304x78 "I'm not a robot" widget).
  - **A 256x60 anchor iframe with `size=invisible` inside `.grecaptcha-badge` is the
    INVISIBLE reCAPTCHA badge, not a checkbox** - every Greenhouse form carries one and
    they submit normally. Only a non-invisible anchor is a park.
  - **Cloudflare Turnstile hides as a disabled button.** A registration page kept
    *Create account* `disabled` with every field filled and no visible error; the
    console showed `challenges.cloudflare.com/.../turnstile`. When a submit stays
    disabled with valid fields, read the console for `turnstile` / `hcaptcha` /
    `recaptcha` before retyping anything - if present it is a captcha park.

- **Some questions are the user's even with no captcha in sight.** Park, with the
  answer key and the verbatim quote, whenever a form demands something `profile.json`
  cannot truthfully answer for them:
  - a **statement of personal belief** (e.g. agreeing to a religious statement of
    faith, "describe your church involvement");
  - a **financial or lifestyle commitment** (e.g. agreeing to live somewhere all
    summer with no housing provided, own transport, at a stated low rate).
  Fill and save every step you CAN, so they only have to answer the human part.

- **Open every link before handing it over, and hand over the FINAL URL.** A
  screening link copied from an invite email can return "Link not valid" with nothing
  expired - the email's `href='...'` closing quote gets carried into the URL, a
  SendGrid redirect passes it on as `%27`, and the site rejects the token. A URL
  copied out of an email or a page is untrusted input (quotes, `&amp;`, tracking
  wrappers, line breaks). Navigate to it yourself, confirm the page loads, and give
  the user the resolved address-bar URL plus what the page showed (title, deadline
  line). If it does not load, say that instead of pasting it.

- **Always learn from a failure.** Every failure gets written into this file, the
  handoff, a doc in `docs/`, or memory in the same session it happens, unprompted.

- **When a blocker is cleared, sweep every row parked on it in the SAME session.** A
  row parked on "no login" stays parked after the login is fixed unless someone
  reopens it - other applications go out over the same login while the parked one
  closes unseen. So: whenever a credential, an answer or a rule change unblocks
  something, grep every `opened`/parked row's follow-up AND every `skipped` row whose
  note names that blocker, finish them, and never let a park outlive its reason.

- **"Not in profile.json" is a claim - SEARCH profile.json before writing it, and
  record the search.** A half-filled application was once parked with "DOB is
  nowhere in profile.json" while `identity.dateOfBirth` was right there; a later
  script re-filed it as skipped, and the posting closed without anyone looking.
  **Enforced:** `park-guard.js` makes mark.js and
  followup.js REFUSE any note claiming an answer is missing from profile.json unless
  it carries `profile-search: "<term>" -> none`; next.js/deadlines.js list action
  follow-ups on skipped and rejected rows; audit.js reports parked-but-hidden rows,
  parks whose question profile.json now answers, jobs with no live row, URL-identity
  collisions, and skips caused by zero-width characters or retired rules.

- **Closed or blocked? Prove it before marking a row dead.** Workday's job API answers
  `403 {"errorCode":"S22"}` for a req that no longer exists AND the page says "The
  page you are looking for doesn't exist" - but a bot block can look the same. The
  test that settles it: POST the tenant's own search (`/wday/cxs/<t>/<site>/jobs`,
  `searchText` = the req id or title); 200 OK without the req = closed. Note Workday
  CXS returns **429 to Node fetch** but works through Playwright's `page.request`.
  **Use the row's real URL path, never a guessed one** - a "404" once came from a
  mistyped path and proved nothing.
- **A job API that returns a JD is not proof the req is open.** Microsoft's
  `/api/apply/v2/jobs/<id>` serves closed reqs in full while the page says "No longer
  accepting applications". Use the board's search endpoint (closed reqs drop out) or
  the page's own status line.
- **Check a claim before acting on it**, including the user's. "Company X blocks
  reapplying" was once wrong - their FAQ said the opposite, and acting on it would
  have parked every live row at that company. Caps go in `application-limits.json` only with the
  company's verbatim words.
- **Eligibility traps that recur:**
  - a **graduation FLOOR** ("graduating December YYYY or later", "between Spring
    YYYY and Winter YYYY") excludes a candidate for being too EARLY - compare against
    `education.expectedGraduationDate` (or the co-op date) in both directions; a
    range that INCLUDES it is eligible at the inclusive bound;
  - **"ability to obtain a security clearance"** is usually a citizenship gate
    written without the word citizenship - blocking unless
    `workAuthorization.canObtainSecurityClearance`; say it is an inference;
  - "must be **authorized** to work in the US" is authorization, not citizenship -
    a permanent resident qualifies, and export-control clauses count a lawful
    permanent resident as a "U.S. person";
  - degree level in the title ("MS/PhD") or a "Master's only" line;
  - acronyms in the title (expand them).
- **When an open question gets ANSWERED, DELETE the question - do not just write the
  answer somewhere else.** A handoff once held the correct answer at one line and,
  sixty lines below, a stale "FIRST: ask the user" block still guessing the old
  wrong version. A compacted session read the stale copy and put the settled
  question back to the user. Two copies of a fact is how the stale one gets read.
  Same for row notes and `openQuestionsForUser`: remove the ask, leave only the
  resolved answer, marked resolved.

- **A date I set is not a deadline.** `followUp.dueType` is either `deadline`
  (imposed by the company) or `reminder` (a nudge this system invented). Only the
  first can be missed. Calling both "OVERDUE" is crying wolf - "missed" items turn
  out to be reminders on applications that are still open.
  **Record the HOUR.** `node followup.js set <url> assessment "<note>" due=YYYY-MM-DD
  dueType=deadline dueTime="20:59 PST"` (24-hour `HH:MM TZ`). No hour prints "START
  OF DAY (hour unknown)", which is a real answer. **Convert the zone** to
  `logistics.timezone` (a company's 11:59 PM EST is 20:59 for a user on Pacific
  time - three hours earlier than it reads). Distinguish the
  company's *recommendation* ("ideally within 3 days") from the *hard expiry* ("after
  7 days the link expires"). "Expires 7 days after it is sent" means 7x24 h from the
  SEND instant. For a TIMED test the deadline is when it must be *finished* -
  subtract the duration to get the latest start.
- **Calendar dates are LOCAL: use `autoapply/local-date.js`, never
  `toISOString().slice(0,10)`.** That is the UTC date, which in the evening is
  already tomorrow: it once stamped rows with tomorrow's date and listed a
  deadline due that night as MISSED. `localDate()`, `addDays()`, `daysUntil()` use
  `profile.logistics.timezone` and handle DST.
  **Clock TIMES too:** in Git Bash on Windows, `TZ=<zone> date` is silently ignored
  and prints UTC - notes stamped that way are hours off. Use plain `date +%H:%M`
  (the machine clock is local) or node's `toLocaleTimeString('en-US', {timeZone})`.
  **NEVER hand-type a clock time into a note** - estimated stamps drift. Every stamp: `$(date +%H:%M)`. **Never write a weekday from memory** -
  compute it first (`node -e "console.log(new Date('YYYY-MM-DDT12:00:00Z').toLocaleDateString('en-US',{weekday:'long',timeZone:'UTC'}))"`),
  especially in anything the user will send.
- **A pipeline script that "only reads" must be proven to only read.** An audit found
  `watch.js` (documented read-only) writing state through monitor.js, `screen.js` /
  `preflight-all.js` killing rows on a timeout, and `mark.js` demoting a SUBMITTED
  row while marking its copy duplicate. Test any change to a writing script on a
  COPY of state.json (`AUTOAPPLY_STATE=<copy> node <script>`), and after a portal
  sweep run `node portals.js --crosscheck`.
- **`followup.js set` keeps the row's previous note; `replace` drops it.** A `set`
  that overwrote once wiped an application's whole history. Use `set` for
  every new event; `replace` only for a deliberate cleanup such as deleting a
  resolved ask. A note-only `set` (no `due=`) carries the due date over when the kind
  is unchanged; a different kind is a new event and drops it. Read every `set` back
  for `due` / `dueType` / `dueTime`.
- **Read every scripted write back, and check the exit code.** Notes are positional;
  an unknown flag once wrote the literal string `"--note"` into many rows and a
  validator that only checked for EMPTY notes never noticed. An error printed on
  stdout is not a failure signal - check `echo $?`. Validate for WRONG values, not
  just missing ones.
- **Fix the class, not the instance.** Fix at the WRITE point where possible
  (`park-guard.js` refuses an unsearched claim whatever the question), make audit
  checks data-driven rather than keyword lists, test on synthetic cases the check was
  never tuned on plus a negative control, and report measured counts, never counts
  from memory.
- **Write files with the Write tool, never Bash heredocs.** A heredoc that writes a
  file can trip a security hook's permission prompt even in bypass mode and hang an
  unattended run. Bash only runs files; keep `node -e` for one-line reads.
- **Do not silence a failing check to make it green.** A real multi-day outage was once
  dismissed as a false alarm. If an alarm is noisy, fix the cause or acknowledge it
  explicitly in `known-outages.json` with the cause written down.
- **Never push to `upstream`, and never change a remote without telling the user.**
  `upstream` is the kit owner's repository (pull-only after
  `node autoapply/git-own.js --detach`); `origin` is the user's own PRIVATE repo
  (`--create`). Run `node autoapply/git-own.js` before any push if unsure. Kit
  updates: `git pull upstream main` (or `master`); resolve conflicts in the user's
  favour for their own files (their data files are gitignored anyway), keep the
  kit's version of kit scripts, and tell them in one line what changed. Commits use
  the repo-local identity set at onboarding (their GitHub noreply email), never a
  real email address.
- **Outreach is the user's call.** Never send email without the user's OK. Offer a
  recruiter or thank-you email at most once, then put it on the row as a reminder on
  their timing; no drafts or address lookups unasked. Anything sent in their name is
  modest: the favor framed small, an easy out, facts without self-praise.

## Working the queue

- **Order = FOCUS tiers** (`queue-rank.js`, on by default via
  `preferences.focusTiers`): tier 0 FOCUS = big tech and big non-tech companies
  (buckets 1 / 2.5) - apply after the usual live/term/location/eligibility check;
  tier 1 CANDIDATE = smaller companies first seen <= 14 days ago, applied ONLY after
  the posting shows a structured intern program at an established company (write
  `program-check: <evidence>` in the note); tier 2 OUT = never, unless the user names
  the row or company. Within a tier, fresh before stale (rows first seen 60+ days ago
  sink). Long-tail batches return far fewer next steps than big companies, so
  finishing assessments and next-step forms beats volume.
- **"Keep applying until I stop you" means exactly that.** Take the next row, then
  the next; short progress lines are fine, a summary is not a stopping point. Keep
  every per-application record (mark.js / followup.js / handoff) current as you go so
  a context reset loses nothing. Co-ops are in the queue when
  `targetRoles.includeCoops` is true (with the co-op graduation date and resume).
- **Per row:** vet it live (`vet-batch.js` for many at once, or the posting page:
  title, country, term, graduation window, degree level, citizenship/clearance,
  `logistics.relocationRule`, `preferences.excludeDefenseContractors`,
  `application-limits.json`, `applied-copy.js`) -> save the JD text to
  `autoapply/.jd/<ats>-<req>.txt` -> `node resume-for.js <url> --jd <file>` -> fill
  (procedure above) -> full audit -> submit -> confirm on the page or portal ->
  `node mark.js <url> submitted "SUBMITTED $(date +%Y-%m-%d) $(date +%H:%M) <tz> | resume=<variant> | audited: ..."`
  -> any post-submit task (verification link, Meta forms) -> next row.
- **An accepted offer changes the bar.** If `logistics.acceptedOffer` is set,
  `preferences.offerBar` decides which applications are still worth sending; say so
  when a row falls below it, and never let a co-op overlap the accepted dates.
- **After applying somewhere,** `node adjacent.js --submitted --merge` sweeps the rest
  of each company's board for sibling reqs the feeds never show.

## Routine commands

```
cd autoapply
node scan.js --no-push   # discover + repos + monitor + bigtech -> inbox/ -> ingest (git sync only if AUTOAPPLY_GIT_SYNC=1)
node watch.js            # whole discovery cycle, read-only where it can be; --write to persist
node triage.js --write && node cs-filter.js --write && node queue-rank.js --write
node screen.js --queue 40 --write   # render live postings: term + fit (human-review its PASS list)
node portals.js          # sign into every recorded Workday portal, diff statuses -> portal-status.json
node portals.js --crosscheck   # no browser: portal statuses vs state.json
node healthcheck.js --no-git   # scheduled tasks, scan freshness, portal/credential coverage
node next.js             # regenerate NEXT.md
node serve.js            # dashboard on localhost:7777
node funnel.js           # application-funnel Sankey (funnel.html)
```

Full catalogue: `docs/SCRIPTS.md`. Pipeline explained: `docs/HOW-IT-WORKS.md`.
Per-ATS depth: `docs/ATS-PLAYBOOK.md` (read the section for an ATS before its first
form of the session). Gmail: `docs/GMAIL.md`. Profile fields: `docs/PROFILE.md`.
Non-software fields: `docs/FIELD-CONFIG.md`. Lines never crossed: `docs/SAFETY.md`.
What the user can say: `docs/FIRST-SESSION.md`.

**Fillers.** `fillers/*.js` are templates; `node fillers/build.js` bakes
profile.json into runnable copies at `.playwright-mcp/<name>.js` (gitignored -
they contain the user's data). Run one with `browser_run_code_unsafe` and
`filename: ".playwright-mcp/<name>.js"`; the file must live under the repo root and
be a BARE `async (page) => {...}` expression. Most take a config object set first
by a small `browser_evaluate` (e.g. `window.__GH`, `window.__CRED`, `window.__VET`)
- each filler's header says which. Re-run `node fillers/build.js` after every
profile.json change. Before reusing any filler, read its header.

**Tailored resumes:** before attaching a resume to ANY application, run
`node resume-for.js <url> --jd <file>` (in `autoapply/`) - 2 seconds, no network. It
classifies the row's title, builds the verified variant, records `resumeVariant` on
the row, and prints the PDF path to attach (always named from the user's legal name,
`First_Last_Resume.pdf`). `audit.js` flags any submission missing `resumeVariant`.

- **`--jd` is REQUIRED, and `resume-for.js` refuses without it.** Applications once
  went out at tier 0 because nobody passed the JD: on a generic title that is the
  plain canonical resume.
- **The JD is free at apply time.** The browser is already on the posting: dump the
  visible text to a file with ONE read-only `browser_evaluate` and pass that file. Do
  this BEFORE navigating to the application form - Greenhouse/Ashby embeds do not
  carry the JD, so once you are on the form the text is gone.
- If the JD truly cannot be reached (dead link, login wall, image-only PDF), use
  `--no-jd "<reason>"`; the reason is recorded as `resumeTier0Reason`.
- Rules, tiers and the no-invented-claims verifier: `resume/tailor/README.md`. Never
  let tailoring delay a submission - on any failure, attach the canonical PDF and
  record `resume=default-fallback` in the notes. A new claim goes into the canonical
  resume HTML first (true and defensible), then variants are rebuilt; never edit a
  variant.

## Lanes (optional parallel sessions)

If the user runs more than one Claude Code session at a time, each takes one topic
("lane") so no session burns context on another's work:

| lane | lane file (its handoff) | owns exclusively |
|---|---|---|
| **autoapply** | `autoapply/NEXT.md` (generated) + `SESSION-HANDOFF.md` | `state.json`, `credentials.json`, portals, Gmail |
| **resume** | a hand-kept `resume/LANE.md` | resume HTML + PDF, LinkedIn profile |

- First move in any session: identify the lane from what the user asks, read that
  lane's file, and record other lanes' work in THEIR file instead of doing it.
- **One browser.** Only one session drives Playwright at a time. Do not close or
  navigate tabs another session opened (a parked sign-in tab may be mid-2FA).
- Shared truths (`profile.json`, this file, memory) may be read by any lane; edit
  them only from the lane the change belongs to.

## One writer, one machine

`state.json` has exactly ONE writer at a time. Scanners never write it directly:
each scanner run drops its findings into `autoapply/inbox/`, and `ingest.js` folds
them in (scan.js ingests immediately). A scheduled scan and an interactive session
therefore cannot collide on the same file.

- Keep the repo out of file-sync folders (Dropbox, iCloud Drive and the like) if you can: a
  sync client turns two writers into a silent "-conflict" copy nothing reads.
- `AUTOAPPLY_GIT_SYNC=1` makes scan.js / ingest.js / healthcheck.js commit and push
  (default OFF). Only ever in a PRIVATE repo - state.json holds the user's history.
- If the user works from a second machine: move credentials only with
  `node creds-transfer.js encrypt|decrypt` (passphrase typed by the user), never
  plaintext by git, email or chat; and list every login reset or created on the
  second machine (id + date, never the password) in a file so the first machine can
  import exactly those later.
- Scheduled scans (Windows Task Scheduler, cron, launchd) are set up per
  `docs/SETUP.md`. A scheduled task that pops a console window during a proctored
  assessment can trip its anti-cheat - pause scheduled tasks before the user starts
  a proctored test, and make sure they are re-enabled after.

## Context

Target: the term in `profile.logistics.targetTerm` (season + year in
`targetSeason` / `targetYear`), roles from `targetRoles` (preset in
`autoapply/role-presets.json`), graduation `education.expectedGraduationDate`
(co-op: `coopExpectedGraduationDate`), work authorization in `workAuthorization`
(drives citizenship/clearance/sponsorship screens), timezone
`logistics.timezone`. Location: `logistics.preferredLocations`, and the optional
`logistics.relocationRule` - e.g. a non-big-company role in an expensive metro needs
at least `minHourlyInExpensiveMetro` or housing/relocation help; check the posting
before applying. `preferences.deprioritizeCompanyKinds` (e.g. trading) sinks rows;
`preferences.excludeDefenseContractors` drops rows from companies in
`autoapply/defense.js` (mixed companies are kept - ask). New-grad/early-career reqs
are deferred (`deferUntil`) until the following cohort opens. Run
`node autoapply/candidate.js` to see exactly what the scripts read.
