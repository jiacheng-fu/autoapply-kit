# ATS-PLAYBOOK - per-website procedures and gotchas

Deeper than `CLAUDE.md`. Where the two disagree, CLAUDE.md wins - and fix this file.
Every item here was learned from a form that failed silently at least once.

Fillers named below live in `fillers/` as templates and run from
`.playwright-mcp/<name>.js` after `node fillers/build.js`, via
`browser_run_code_unsafe` with `filename`. Each filler's header comment says what
config object it reads (`window.__GH`, `window.__CRED`, ...) - set that first with a
small `browser_evaluate`.

---

## 0. Every form, every site

1. **Vet first** (title, country in the header line, term, graduation window,
   degree level, citizenship/clearance, pay vs relocation rule). Save the JD text to
   `autoapply/.jd/` before leaving the posting page.
2. **Captcha check** (read-only): a `g-recaptcha-response` field plus a
   non-invisible `recaptcha/api2/anchor` iframe (~304x78), an hCaptcha widget, or
   `turnstile` in the console = park with the answer key (FINISH-LIST "Captcha /
   bot-check sittings"). The 256x60 `size=invisible` badge in `.grecaptcha-badge` is
   NOT a captcha.
3. **Honeypots**: fields labelled "for robots only", `beecatcher`, `#honey-pot-1` -
   never fill.
4. **Inventory everything**, decide every answer, fill with real input, verify
   rendered values, **full audit**, submit once.
5. **Resume parsers invent things.** Every parser seen (Workday, iCIMS, SuccessFactors,
   Avature, UKG, Meta, Eightfold) has, at least once: turned PROJECTS into employment
   rows, marked finished roles "current", invented date ranges, truncated titles at
   "&", rewritten names/preferred names, emptied address fields, or ticked skills from
   unrelated words. After every upload (and every RE-upload - it re-runs the parser),
   re-inventory the whole step.
   **Deleting phantom rows:** find each phantom's delete control by walking UP the DOM
   from that row's own title input to the container holding exactly one title input,
   then click the control inside it. Never `nth(index)` across a global button list -
   index math once deleted every real job plus the education entry and left the
   phantoms. Re-read the row list after every delete.
6. **When a button does nothing**: check the network log for the request it should
   fire. No request = the click missed (scroll into view, measure the bounding box
   AFTER scrolling, real `page.mouse` click at the centre). A request with an error
   status = the server refused; read the status and body before touching anything.
7. **Success** = a confirmation page, a portal status, or an acknowledgement email -
   never "the button was clicked".

---

## 1. Workday (`*.myworkdayjobs.com`, `*.myworkdaysite.com`)

About half of all postings. Every tenant runs the same engine, but labels, step
counts, option lists and account rules differ per tenant and even per req.

### Entry

```
posting URL
  -> accept the cookie banner   (#onetrust-accept-btn-handler, or
                                 [data-automation-id="legalNoticeAcceptButton"]);
                                 the page stalls without it
  -> Apply
  -> "Apply Manually"           (or "Use My Last Application" on a tenant where the
                                 user has applied before - same company only)
  -> NEVER "Autofill with Resume" (phantom jobs every time)
```

- **Accounts are per tenant.** Some allow guest apply; most require Create Account +
  email verification. Before Create Account, Gmail-search
  `from:<tenant>@myworkday.com OR from:<tenant>@otp.workday.com` for an earlier
  application; `node autoapply/creds.js find <company>`.
- **Create Account**: generate + record the password with creds.js FIRST, start
  `node autoapply/cred-relay.js` in the background, set `window.__CRED = {id, token}`,
  run `wd-create-relay.js`. A bounce to Sign In afterwards = "verify your email" (new
  account; click the link in Gmail) or "already exists" (old account; ask before
  resetting). Sign in later with `wd-signin-relay.js`.
- After a password is in a field, no `browser_snapshot` until the page has moved on
  (snapshots print password values).
- Signed-out "Use My Last Application" lands on CREATE ACCOUNT, which also has a
  password field.

### Steps

Typical: My Information -> My Experience -> Application Questions (sometimes split
"1 of 2" / "2 of 2") -> Voluntary Disclosures -> Self Identify -> Review. Never
hard-code the step count; read `progressBarActiveStep` / "current step N of M".

**Filler sequence:**

| Step | Filler | Notes |
|---|---|---|
| any | `wd-inventory.js` | READ-ONLY dump of every field, value, button text, pill, checkbox, error banner, files |
| My Information | `wd-step1.js` | contact, address, phone, How-Did-You-Hear (neutral leaf), prior-employment radios. Never clicks Next |
| My Experience | `wd-work-history.js` | click the Work Experience section's first Add, then run: adds EVERY role from profile.experience and reads them back |
| My Experience | `wd-step2-edu.js` | one Education entry, resume upload, LinkedIn. Per-req resume variant / co-op mode via the config in its header |
| My Experience | `wd-langs-skills.js` | the OPTIONAL sections carry-over leaves empty: languages + proficiency, skills, websites. Idempotent |
| between steps | `wd-next.js` / `wd-next-inv.js` | Save and Continue / Next, then inventory the new step with options. `wd-next-inv.js` REFUSES on Review |
| Application Questions | by hand (real clicks) | resolve each question by its TEXT immediately before each click; answering can insert new questions |
| Voluntary Disclosures | `wd-eeo.js` | from `voluntaryDisclosures`, whole-text option matching, terms checkbox |
| Self Identify | `wd-cc305.js` | CC-305 disability form: legal name, today's date via the calendar, the user's disability choice via its LABEL |
| Review | `wd-review-audit.js` | READ-ONLY audit of the whole Review against the answer key. Never clicks Submit |
| Review | `wd-submit.js` | submits only if ON Review and the expected facts are present |

### Stable step-1 ids

```
source--source                 How Did You Hear About Us (hierarchical)
country--country               Country
name--legalName--firstName     First Name
name--legalName--lastName      Last Name
name--preferredCheck           "I have a preferred name" - untick unless profile sets one
address--addressLine1 / --city / --countryRegion (State) / --postalCode
emailAddress--emailAddress
phoneNumber--phoneType         Phone Device Type (labels vary: "Mobile", "Personal Mobile"...)
phoneNumber--countryPhoneCode / --phoneNumber
```

Step 2 ids are indexed and the numbers vary per session (`workExperience-9--jobTitle`
on one tenant, `workExperience-440--...` on another) - match by prefix
(`[id^="workExperience-"]`), never a bounded index loop. Radio and checkbox ids are
random per session - use `getByRole('radio', { name: 'No', exact: true })`.
Voluntary Disclosures ids are semantic: `personalInfoUS--gender`,
`personalInfoUS--ethnicity`, `personalInfoUS--veteranStatus`,
`termsAndConditions--acceptTermsAndAgreement`; Self Identify:
`selfIdentifiedDisabilityData--name`, `--dateSignedOn-*`.

### Widgets - technique by type

| Widget | Technique |
|---|---|
| Simple Yes/No listbox | click, type the first letters, Enter - then read the button's innerText back |
| Single-select button (State, Degree, HDYH on some tenants) | read the button's `aria-controls`, click the item INSIDE that listbox (`#<ac> [role=option]`). A global `promptOption` query hits the phone-code list instead |
| Searchable prompt (Field of Study, Skills, School) | click, type, **press Enter** (it only filters after Enter), then click the `[data-automation-id="promptOption"]` leaf. Enter alone commits when exactly one match remains - read the pills after |
| Hierarchical prompt (HDYH) | click the CATEGORY (`hassidecharm="true"` = has children), then the LEAF (`hassidecharm="false"`, has a radioBtn). `backButton` backs out. Prefer no Enter |
| Date (month/year or MM/DD/YYYY) | click the VISIBLE `[id$="-dateSectionMonth"]` box (the real input is 0px), clear year then month with Backspace, type ALL digits from the month (`062026`, `08042026`) - the mask advances |
| Skills multiselect | Ctrl+A does not clear it; Backspace until empty and verify, or typed fragments accumulate into one garbage string. The catalog uses its own names ("Python (Programming Language)") - search a short stem, pick by preference list |
| Free text | type; re-read (some silently refuse) |

- **Read results** from `[data-automation-id="activeListContainer"]`, matching only
  `[data-automation-id="promptLeafNode"]`. Never `[role="option"]` page-wide -
  selected-item pills (`selectedItem`, `pill-*`) carry that role too.
- **Close any open listbox before every action** (click the step heading). An open
  listbox intercepts the next click, which then times out, and one failure cascades
  into five. Do NOT press Escape in a Workday picker - it can clear the selection.
- **`click_filter` overlays**: some buttons are covered by
  `<div data-automation-id="click_filter">`; click that. If a button still does
  nothing (no network request at all), a real mouse click at the button's measured
  centre after scrolling worked when every other method failed.
- **Verify by rendered text, never `.value`** - custom widgets leave the input empty
  when a selection IS committed ("1 item selected, Other"), and some inputs SHOW a
  value Workday's model never received (it arrives at Review as "No Response").
  Real keystrokes into a focused element fix the latter; the JS value-setter never does.
- Never compare option text by substring: "Male"/"Female", "Yes"/"Yes, I have...",
  veteran lists ("veteran, but not a protected veteran"). Anchored, whole-text matches.

### Step gotchas

- **Never reload mid-wizard** - it resets to step 1 and discards everything.
- A second resume upload in a broken session throws "Something went wrong"; restart
  from the posting URL.
- **Work Experience completeness**: count rows vs `profile.experience` before Save and
  Continue. Carry-over copies the old list, gaps included.
- **"Use My Last Application"** carries contact, work history, education, LinkedIn and
  the OLD resume (delete it, upload the tailored one); drops How-Did-You-Hear and
  sometimes Field of Study or Phone Device Type; ALL questionnaires and self-ID come
  back blank. Inventory every step.
- **Never press Back after "Use My Last Application"** - going Back from Review dropped
  most of the work rows. If you must fix an earlier step, rebuild and re-verify that whole
  step and re-dump the Review.
- **The Review footer button IS Submit.** An in-flow vendor task (tax credit) can jump
  straight to Review; a generic "next" click there submits.
- **Required questions can appear only on Review** - a field revealed by an answer
  given in the same action as Next never rendered on its step and showed up on Review
  as "No Response". Read the WHOLE Review as prose before submitting.
- **Application Questions cascade** - answering adds questions (offer deadlines, pay,
  locations, prior internship employer...). Loop: answer -> re-inventory -> answer.
- **Stale reqs** - a graduation dropdown topping out two terms ago, or a question about a school year
  that has already ended, signals an old req. Answer truthfully with the closest option.
- **Field of Study** often lacks the exact major - closest true umbrella entry from
  `education.fieldOfStudyFallbacks`.
- **"Some positions may require the ability to obtain a clearance"** on umbrella
  intern reqs is boilerplate about downstream placements, not a bar on the req; an
  export-control clause counts a lawful permanent resident as a "US Person". A req
  that itself requires a clearance is a citizenship gate.
- **WOTC / "Take Assessment" after submit** - ADP or Equifax tax-credit screening in a
  new tab. Answer from profile; never "Not sure? select YES"; skip SSN screens (close
  the follow-up as `ack` RESOLVED - NOTHING OWED).
- **Workday Candidate Profile** (cross-company prefill) was announced for early 2027.
  When a tenant shows it, record it in CLAUDE.md and still inventory everything.

### After submit

- Success: the page says so (and/or `?Job_Application_ID=...` in the URL); Candidate
  Home lists the application.
- `node autoapply/portals.js` reads every recorded tenant's applications and awaiting
  tasks from Candidate Home's API (`/wday/cxs/<tenant>/<site>/applications?type=active|inactive`,
  `tasks?type=awaiting`) into `portal-status.json`. A recorded login URL is stripped
  to the site root before `/login`. A tenant id cannot contain a hyphen though its
  hostname can - the driver retries with underscores on 422.
- **Closed or blocked?** CXS `403 {"errorCode":"S22"}` can mean either. POST the
  tenant's own search (`/wday/cxs/<t>/<site>/jobs`, `searchText` = req id); 200 without
  the req = closed. Workday CXS answers **429 to Node fetch** but works via Playwright
  `page.request`.

---

## 2. Greenhouse (`job-boards.greenhouse.io`, `boards.greenhouse.io`, embeds)

Filler: `gh-generic.js` (config `window.__GH = { pdf, known, steps }`; text steps,
react-select steps with exact option text or `re:` pattern, file step). It REFUSES if
a required label is not covered, refuses a `re:` pattern that matches more than one
option, and NEVER submits. Read its VERIFY dump, then `gh-submit.js`.

- **Embed-only companies**: if the company page shows the JD but no form, use
  `https://job-boards.greenhouse.io/embed/job_app?for=<board>&token=<gh_jid>`.
- **react-select**: options in `.select__menu .select__option`; the chosen value
  renders in `[class*="singleValue"]` (or multi-value chips) while `input.value` reads
  empty. Verify the rendered text. An option already chosen disappears from a
  multi-select menu. Menus from OTHER widgets (phone country) can stay open and
  intercept clicks - Escape and click a neutral spot first.
- **Option order is not Yes/No** (Coinbase's government-official question: option 0 =
  "No, I am not a current or former Government Official"). Read the list.
- **Checkbox groups** (`question_N[]_<opt>`): set box by box by whole label; read the
  list of ticked boxes before Submit (a group-id click once ticked a sanctions box).
- **Phone "Country" field** is separately required and not always prefilled; submit
  silently does nothing until it is set. Its label is "United States +1".
- **Location (City)** autocomplete clears itself unless a suggestion is clicked; clear
  before retyping (fill-then-type doubles the text).
- **School typeahead**: branch campuses with near-identical names exist - anchor the
  match; typing the school's email domain often narrows it to the main campus.
- **Graduation dropdown**: anchor the whole term label ("Fall YYYY", not a bare
  `/YYYY/`, which also matches "Winter YYYY" = January).
- **Read the question, not just the field**: "Other than the posted location, which
  other locations..." - do not tick the posted location.
- Required fields can hide inside education/employment blocks (e.g. Discipline).
- **Security code after Submit**: press Submit for a FRESH code, Gmail-search
  `from:greenhouse.io OR subject:(security code) newer_than:1d` (sender
  `no-reply@us.greenhouse-mail.io`), type all 8 characters into `#security-input-0`
  with `browser_type slowly:true`, Submit.
- Invisible reCAPTCHA Enterprise is on every form and passes silently - not a park.
- A closed Greenhouse job redirects to `<board>?error=true`, whose board page can list
  other jobs - a "page loads" check is not proof the job is open.

## 3. Ashby (`jobs.ashbyhq.com`)

Fillers: `ashby-inventory.js` (read-only: every field entry, required flag, control
kinds, option labels, captcha, deadline line), `ashby-submit.js`.

- `fill()` does not commit on some inputs: type Email / Phone / textareas with
  `browser_type slowly:true`. On "Missing entry for required field: X": click X,
  select-all, delete, retype slowly, Tab, submit again.
- **Radios: click the visible `label[for=<id>]`**, not the opacity-0 input. If a radio
  reads checked but bounces, click the OTHER option's label, then the right one.
- **Autocompletes** (school, location): the listbox's direct children are wrapper
  divs - enumerate `[role=option]`, never `listbox.children`. Prefer typing something
  unique and pressing Enter on the `_active_` option.
- **Coupled EEO fields**: choosing "Decline" on race flipped ethnicity and hid race
  again. Answer per `voluntaryDisclosures`, re-read both.
- Read the "Deadline" line the inventory prints - Ashby postings can carry one.

## 4. Lever (`jobs.lever.co`)

- Lever apply forms frequently carry **hCaptcha on submit** - check before filling;
  if present it is a captcha park with the answer key on the row.
- Uploading the resume prefills name/email/phone/company from the parser - verify
  each, legal name only.
- Custom questions render as cards below the standard block; inventory all of them.

## 5. SmartRecruiters (`jobs.smartrecruiters.com`, Easy Apply)

Fillers: `sr-page1-city.js` (page 1 for tenants that ask CITY as a combobox instead of
postal code; never clicks Next), `sr-experience.js` (adds EVERY role; Title / Company /
Office are typeahead comboboxes that offer the typed text as an option - click it).
Then the screening page by hand.

## 6. Eightfold (Microsoft, Qualcomm, Netflix)

Filler: `ms-eightfold.js` (Microsoft): run AFTER uploading the resume with real tools;
it waits out the asynchronous parser wipe, refills the contact block, answers work
authorization (addressed by `aria-labelledby` suffix, since `input-NN` ids shift per
req) and the job-specific questions.

- **Upload FIRST, then contact block, then verify again** - the upload re-parses the
  PDF and seconds later empties Address/Postal Code and rewrites Preferred First Name.
- Re-selecting Country/region rebuilds State under a new id - re-inventory.
- Work-authorization answers do not persist between applications; contact and self-ID do.
- **Microsoft: 10 active applications max.** Submit silently no-ops; the network log
  shows `POST /api/application/v2/submit` -> 400 with the limit message. Count Action
  Center > Applications first. Withdrawals free a slot (prove it via
  `GET /api/pcsx/dashboard/applications`: `applications` vs `inactiveApplications`,
  `isWithdrawn=true`) but are permanent for that req (`allowReApply=false`) - only
  closed, long-silent reqs, and only with the user's OK.
- Dropdowns (Netflix): type a filter until ONE option remains, click it, blur, re-read.
  Upload opens a "Candidate Privacy - I ACKNOWLEDGE" dialog to accept first.
- Sign-in: Microsoft via the user's Google/Microsoft login; Qualcomm via an emailed
  OTP (has landed in spam - check in the Gmail web UI); Netflix has no dashboard.
- Microsoft's `/api/apply/v2/jobs/<id>` serves CLOSED reqs in full - the page's own
  "No longer accepting applications" line is the truth.
- Some reqs list a same-origin `pcsx` search that only works via a fetch from the
  careers page itself (page session), not from Node.

## 7. Oracle HCM Candidate Experience (`*.fa.*.oraclecloud.com/hcmUI/CandidateExperience`)

Texas Instruments, Dell, Emerson, Honeywell, American Express, Citizens and many
others. Filler: `ohcm-experience.js` (adds every role, including each role's
location when the Add Experience form asks for it; check the form's fields first -
some have no responsibilities textarea).

- **Emailed 6-digit code** gates submission ("expires in 10 minutes"), typed into
  `#pin-code-1..6`. Some tenants ask at the start, some at the end (draft kept under
  your email). Confirm Gmail tools exist before starting one.
- **Address comboboxes**: CITY first, pick the row with the right county
  (`<City>, <County>, <ST>`), which fills State and County and CLEARS the ZIP; then ZIP,
  picking its suggestion. Typed-but-unpicked values submit as empty.
- Any `cx-select` (graduation year too) clears unless its suggestion is clicked.
- **Tealium cookie modal** (`#__tealiumGDPRecModal`) blocks clicks until "AGREE AND
  PROCEED"; test its `getComputedStyle().display`, not `offsetParent`.
- **Terms checkbox** is hidden; its label opens a dialog whose AGREE button ticks it.
- **Honeypot** `#honey-pot-1` - never fill.
- **Education "Degree" pills** per record, separate from Highest Education Level; unset
  shows only as "Fields to fix: 1" on the collapsed card (reopen with `aria-label="Edit"`).
- "NEXT" is CSS-uppercased "Next": click `button[aria-label="Next"]`.
- **Yes/No pills can flip** after reading correct - read every
  `button.cx-select-pill-section` `aria-checked` immediately before Submit.
- **A tenant applied to before re-serves the OLD profile** (old resume, LinkedIn,
  partial work rows, old graduation date, stale skills and languages, a phone
  verification). Audit every section on the first application per tenant; the profile
  is shared across that tenant's reqs.
- Sign-in to check status: `<site>/my-profile/sign-in` -> email -> emailed code, no
  password. Some sites hide that route when logged out - use a job's Apply Now ->
  email -> code, then navigate to my-profile without submitting.

## 8. SAP SuccessFactors (`career*.sapsf.com`, `career*.successfactors.eu`)

Fillers: `sf-create-relay.js` (create account via the relay; record the cred FIRST;
fills phone fields only when present), `sf-signin-relay.js`.

- **Enter submits the form**; the site logo sits at (5,5) where "click blank space"
  lands. Tab out of fields, Escape to close lists, answer `beforeunload` with stay
  (`handle_dialog accept:false`).
- **One SF session per host** - companies share hosts; load the target company's
  `careers?company=<x>` page (signed out of the previous one) before applying.
- The resume parser adds employment + education rows ~10 s after upload; wait,
  re-inventory, verify against profile.
- Filtered combobox results load asynchronously (poll ~6 s); signed-in pages render
  options as `#sfOverlayMgr [role=menuitem]`, create-account pages as
  `li[role=option]` inside `aria-controls`.
- Radios may be `span[role=radio][aria-checked]`; date pickers are
  `ui5-date-picker-xweb-calendar-widget` (read its `value` attribute).
- Dedupe identity uses `career_job_req_id` + `company`.

## 9. Avature (e.g. MetLife, EA, Siemens)

Filler: `avature-signin-relay.js` (any Avature page showing the Email + Password +
"Log in" group).

- The parser pre-selects ~100 skills, many false. Remove every parsed skill; add back
  only `answerBank.skillsForForms` by exact option name.
- It can push part of a resume header showing a nickname into the wrong name field -
  set legal first/last name explicitly.
- It lowercases or truncates work-history text - rewrite from profile.experience.

## 10. UKG / UltiPro (`recruiting2.ultipro.com`)

Filler: `ukg-signup-relay.js` (Auth0 sign-up `/u/signup` or log-in `/u/login` via the relay).

- The FIRST `input[type=file]` is a hidden resume PARSER that rewrites the whole page
  (address, ZIP, end dates, locations, bullets, 50 skills). Attach via the Documents
  "Upload a file" input (the second one). If the parser ran: rebuild from profile.
- Duplicate ids from a hidden "My Presence" copy - use `:visible`.
- Start date: shadow-DOM `ukg-date-input-text`, segments prefilled with today.
- Submit: `ukg-button[data-automation="btn-submit"]`, then "save these changes to your
  presence?" -> Yes.
- Registration "Create account" disabled with all fields valid = Cloudflare Turnstile
  (console shows `challenges.cloudflare.com`) = captcha park.
- Dedupe identity uses `?opportunityId=`.

## 11. iCIMS (`*.icims.com`)

- **Candidate logins are hCaptcha-gated** - assume blocked; park with the answer key.
  One captcha sitting can cover several reqs at the same company.
- The login form sits in `#icims_content_iframe` (readable, not typeable) - append
  `?mobile=true&needsRedirect=false` to render it at top level.
- The resume parser creates phantom jobs from projects (see section 0).

## 12. Other ATSs

- **Jobvite**: some tenants carry a reCAPTCHA v2 checkbox - check first.
- **Taleo Business Edition** (`*.tbe.taleo.net/.../viewRequisition?org=X&cws=N&rid=N`):
  a req is identified by `org` + `rid` (dedupe knows this).
- **Apple** (jobs.apple.com): signs in with the user's own Apple ID (never reset it).
  Its saved profile carries old data (graduation status, languages, preferred name) -
  audit it. Hydration data can have `locations: null` for non-US roles; read the
  header. A withdrawn Apple application cannot be re-applied.
- **Google**: caps applications per rolling window (`application-limits.json`); choose
  the best reqs.
- **Amazon**: the user's own Amazon account (never reset); 10 roles at a time; a
  referral must be filed before the user applies, or it can be void.

## 13. IBM (careers.ibm.com)

Filler: `ibm-signin-relay.js` (IBMid at login.ibm.com; start on the username page).

- **Branches after every Continue** - re-inventory each time (Talent Network extras,
  residency question, sponsorship / university / degree, "I certify", specialization).
- Skills list is scoped to the chosen Area of interest.
- Re-lists one posting per location under new ids - `applied-copy.js` catches it.
- Status page `careers.ibm.com/en_US/careers/YourApplications` is paged 9 per page
  (`?personRecordsPerPage=9&personOffset=9`).
- Assessments arrive by email (HackerRank) - record the portal expiry.

## 14. Meta (metacareers.com)

No ids, names or aria-labels - map fields by surrounding text. Wait ~25 s for "Reviewing
your resume with AI..." to finish before typing; it autofills wrong values. Ctrl+A does
not select in its inputs - End + Backspace per character, assert empty, type.
Submitting creates an account - record the password FIRST and click the NEWEST
confirmation link (`security@facebookmail.com`). **After every submission, open
`/profile/applications/` and complete the required post-submit forms** (government
employment disclosure). Self-ID never carries over. Log in by clicking "Log in" (Enter
does not submit there).

## 15. Bot-walled sites (Tesla and similar)

Akamai-style bot management scores the whole browser session: an automated browser
gets `412 Precondition Failed` on submit even after a solved captcha and even when a
human clicks inside it, and the app then crashes to an error page losing all state; a
filled form also decays to that error page within hours. Procedure: the agent vets
the req, builds the resume, and writes a complete answer sheet (in form order) into
`profile.json > learnedAnswers` and FINISH-LIST; the user fills it in their own
browser. Tesla specifics (if ever needed): `[name=...]` selectors (ids are random
UUIDs), a disclaimer that must be wheel-scrolled to enable the EEO checkbox, a
readonly start-date box (use the calendar), hCaptcha on Submit.

## 16. Assessments, screenings and vendor tasks

Never taken by the agent. On every invite: open the portal, read ITS expiry (with
hour and zone), record `dueType=deadline` + `dueTime`, subtract the test length for
the latest start, and tell the user. Platforms seen: HackerRank (pre-test pages never
show expiry; "Agree & Start" consumes the attempt; intern tests often combine one
algorithm problem, a database/SQL problem and a code-repository task with a framework
chooser), CodeSignal (proctored, one sitting), HireVue (portal deadline beats the
email's), AI voice interviews, strengths-based questionnaires. Some vendors let the
candidate extend a deadline themselves (Optiver's assessment portal does) - read the
portal's own text before declaring anything lost. A re-sent invite with a new date is
real evidence of an extension; a loading link is not.

Screening questionnaires that are purely factual (work authorization, graduation
year, location preference) are answered from profile.json like any form. Links in
those emails may carry a trailing `%27` from the email's HTML - strip it, open the
link yourself, hand over the final URL.
