> **SUPERSEDED IN PART:** this runbook is the earliest Workday write-up and records what real
> Workday tenants did, in the order it was learned (tenants are anonymized). Where it
> disagrees with CLAUDE.md, CLAUDE.md wins - in particular NEVER use "Autofill with Resume" (it invents
> phantom jobs), How-Did-You-Hear is category -> leaf (fallback Company Career Site), and "Use My Last
> Application" DOES carry profile sections but drops questionnaires. Read CLAUDE.md's Workday bullets first.

# Workday runbook

Workday is ~51% of all postings, so it is worth handling precisely. Every tenant
uses the same engine, so the selectors and step order below hold across companies.
Written from a full run against one Workday tenant, then extended tenant by tenant.

## The two things that surprised us

1. **No account or login is required.** You can complete the whole wizard as a guest.
   The "Sign In" link in the header is optional. Earlier assumptions that Workday
   needed a per-tenant account before filling were wrong.
2. **No CAPTCHA anywhere** - not on the posting, the wizard, or account creation.

## Entry flow

```
job posting URL
  -> dismiss cookie banner            REQUIRED, page stalls at ~700 chars without it
  -> click "Apply"
  -> menu: "Autofill with Resume" | "Apply Manually" | "Use My Last Application"
  -> choose Autofill with Resume      fills ~8 fields for free
  -> 7-step wizard
```

Cookie selectors, in order of reliability:
`#onetrust-accept-btn-handler`, `button:has-text("Accept")`, `[data-automation-id="legalNoticeAcceptButton"]`

## The 7 steps

| # | Step | Notes |
|---|------|-------|
| 1 | Autofill with Resume | single file input, then Next |
| 2 | My Information | contact, source, prior-employment |
| 3 | My Experience | work history, education, skills, resume |
| 4 | Application Questions | tenant-specific |
| 5 | Voluntary Disclosures | EEO, per profile.json > voluntaryDisclosures |
| 6 | Self Identify | disability form |
| 7 | Review | final submit |

## What the resume parser fills by itself

First Name, Last Name, City, State, Country, Email, Phone, School, Degree,
education To-year, and ~15 Skills. Everything else is manual.

## Stable field IDs (step 2)

These are semantic and consistent across tenants:

```
source--source                      How Did You Hear About Us   (hierarchical)
country--country                    Country
name--legalName--firstName          First Name
name--legalName--lastName           Last Name
address--addressLine1               Address Line 1
address--city                       City
address--countryRegion              State
address--postalCode                 Postal Code
emailAddress--emailAddress          Email
phoneNumber--phoneType              Phone Device Type           (dropdown)
phoneNumber--countryPhoneCode       Country Phone Code
phoneNumber--phoneNumber            Phone Number
```

Step 3 uses indexed ids whose numbers vary per session - match with a prefix
selector, e.g. `[id^="workExperience-9--jobTitle"]`, `[id^="education-34--school"]`.

**Radio and checkbox ids are randomly generated per session** (`ki16n`, `z8czt`).
Never target those by id. Use `getByRole('radio', { name: 'No', exact: true })`.

## Gotchas, each of which cost a real failure

- **Never reload mid-wizard.** A refresh resets to step 1 and discards everything.
  Screenshot to inspect state instead. A reload once wiped ~15 filled fields.
- **A second resume upload in a broken session throws "Something went wrong."**
  Recovery is to navigate to the posting URL fresh and restart the flow.
- **Hierarchical pickers**: `source--source` and `education-*--fieldOfStudy` are
  drill-down lists. Clicking a row *expands* a category, it does not select. The
  field will read `Expanded` and `0 items selected`. You must click the leaf
  underneath, which carries `role="option"`.
- **Do not press Escape to close a picker** - it silently clears the selection.
  Click a heading (e.g. `getByText('My Information')`) instead.
- **Verify by rendered text, never `.value`.** Workday's custom widgets leave the
  visible input empty even when a selection is committed. Read the parent element's
  innerText, which shows `1 item selected, Other`.
- **Option labels are tenant-customised.** Phone Device Type offers
  *Landline / Personal Mobile / Work Mobile* - there is no plain "Mobile".
  Always enumerate options and fuzzy match rather than assuming a literal.
- **`role="option"` is ambiguous on step 3.** The Skills box and Field of Study are
  both open-ish at once, and a global `role=option` query returns the Skills
  suggestions. Scope the query to the field's own container.
- "How Did You Hear About Us" -> expand **Other**, then click the **Other** leaf.
  Accurate and one drill-down, same cost as any other choice.

## Resume formatting for the Workday parser

The parser walks entries in document order and pairs a company with the title that
follows it. If entry shapes are inconsistent it drifts and mis-pairs everything.

A resume had EXPERIENCE as two lines (company, then role) but PROJECTS as a
single line. Result: one employer kept its company but lost its title, that title
was attached to a project's date, and two entries came through blank.

**The fix** - give every entry the identical shape:

```
Company or Project - Location or Type        Dates
Role Title
- bullets
```

Line-height had to drop slightly to keep it on one page after adding the role
lines. Do not reintroduce a one-line entry format anywhere in the resume
(resume/example-resume.html already uses the consistent shape).

## When a button does nothing at all

On one tenant, Sign In silently no-opped: no error, no
navigation, and **zero network requests** - the form was never submitted. All of
these failed, each looking identical to a wrong password:

- `page.keyboard.press('Enter')` in the password field
- clicking `[data-automation-id="signInSubmitButton"]` via Playwright
- clicking the `click_filter` overlay (the trick that IS required on other tenants)
- calling `.click()` on the button inside `page.evaluate`

What worked: **a real mouse click at the button's centre coordinates.**

```js
const box = await page.evaluate(() => {
  const b = document.querySelector('[data-automation-id="signInSubmitButton"]');
  b.scrollIntoView({ block: 'center' });
  const r = b.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
await page.mouse.click(box.x, box.y);
```

The button reported `disabled: false`, `visible: true`, and had no overlay - so
nothing in the DOM predicted the failure. Diagnose this by listening for
responses before submitting: if no `login`/`authenticate` request fires, the
click never landed and the credentials are not the problem.

## Values that display but never commit

Workday's React model does not always bind what the DOM shows. Three fields read
back correctly from `input.value` and still arrived at the Review step as
**"No Response"**:

- education **From year** (segmented year input)
- education **Field of Study** (plain text input)
- the CC-305 **Date** (segmented m/d/y)

The native-value-setter trick (`HTMLInputElement.prototype.value` setter plus
`input`+`change`) updates the DOM but NOT Workday's model for these. What works
is **real keystrokes into a focused element**: `el.focus()` via `page.evaluate`
(a Playwright click throws "Element is outside of the viewport" on the date
segments), then `page.keyboard.type('01152026')` (MMDDYYYY) and let the segments
auto-advance. That fixed the date and the From year. Field of Study refused
every method; it is optional, and the major is captured anyway by the
questionnaire's "Degree Major(s):" free-text field.

**Always re-read the Review step before submitting.** It is the only place these
silent drops are visible, and `Back` walks you to any earlier step to repair them.

## Expect to fix after autofill

The parser creates one work-experience block per date range it finds, including
projects. Typical repairs:

- missing Job Title on the second employer
- "I currently work here" checked on roles that ended - uncheck it
- descriptions landing under the wrong employer
- orphan blocks that should be relabelled as the project they came from

## Ampersands truncate job titles

Workday's parser cuts a title at `&`. "Research & Development Intern" arrived as
just "Research". Spell out "and" in every role line of your resume.

## Project entries still need a company

Projects parse their role title correctly but arrive with an empty Company field,
because "<Project> - Personal Project" is not recognised as an employer. Fill the
company manually as e.g. "<Project> (personal project)" - or, better, delete
project rows entirely (CLAUDE.md: parsers turn projects into phantom jobs).

---

# Solved patterns

These turned Workday from "fought every field" into a clean run. Use these first.

## 1. Pickers with a Search box need ENTER

`Field of Study` and similar searchable prompts do **not** filter as you type.
Type the text, then **press Enter** to run the search. Without Enter the list stays
alphabetical and unfiltered, which is what made this field look impossible for ~25
attempts. The user spotted it, not the agent.

```js
await field.click();
await page.keyboard.type('Computer Science');
await page.keyboard.press('Enter');          // <-- runs the search
await page.waitForTimeout(3000);
await page.locator('[data-automation-id="promptOption"]')
          .filter({ hasText: 'Computer and Information Science' }).first().click();
```

Note: this tenant has **no plain "Computer Science"** - the taxonomy entry is
`Computer and Information Science` (the CIP 11.01 umbrella). Search, then take the
closest match rather than assuming an exact literal exists.

## 2. Yes/No dropdowns: use keyboard typeahead, never getByText

`page.getByText('Yes').first()` clicks the first "Yes" **anywhere on the page**,
not the one in the open list. That silently mis-answered several questions,
including setting a screening-consent acknowledgement to "No".

Reliable pattern:

```js
await button.click();
await page.keyboard.type('Yes'.slice(0,3), { delay: 120 });   // listbox typeahead
await page.keyboard.press('Enter');
const confirmed = await button.innerText();                   // always verify
```

## 3. The questionnaire is DYNAMIC - never target by index

Answering one question can insert new conditional questions, shifting every index.
Step 4 grew from 7 dropdowns to 9 mid-run. Always re-resolve the target by matching
the **question text** immediately before each click, and re-read after.

## 4. Date fields are hidden inputs behind a display div

The real `<input role="spinbutton">` has width/height 0. Click the sibling
`[id$="-display"]` element, then type.

```js
await page.locator('[id$="firstYearAttended-dateSectionYear-display"]').click();
await page.keyboard.type('2025');
```

## 5. Education "From" year is empty after autofill

The parser fills the To year but not From. It is required, and the error surfaces
as a bare `Error-From` on step 3 which reads like a work-experience problem.

## 6. Steps 5 and 6 have clean semantic ids

```
personalInfoUS--gender                 e.g. Choose not to declare      (per voluntaryDisclosures)
personalInfoUS--ethnicity              e.g. I do not wish to answer. (United States of America)
personalInfoUS--veteranStatus          e.g. I am not a veteran
termsAndConditions--acceptTermsAndAgreement
selfIdentifiedDisabilityData--name     <legal full name from profile.json>
selfIdentifiedDisabilityData--dateSignedOn-*   MMDDYYYY, click the -display first
disability checkbox                    per voluntaryDisclosures.disabilityStatus
```

Here `getByRole('option', { name, exact: true })` works fine - there is no competing
Skills list on these steps.

## 7. Watch for stale requisitions

One tenant's graduation dropdown topped out at "Spring 2026" and asked about the
"2024/2025 school year", despite being open in July 2026. Answer truthfully with the
closest option (e.g. "Beyond Spring 2026", and the class standing you held that
year) and treat a stale question set as a signal the req may be old.

## Step order that works in one pass

1. cookie accept -> Apply -> Autofill with Resume -> upload -> Next
2. address, postal code, prior-employer radio (by role+name), phone type (typeahead),
   source: expand Other -> click Other leaf -> close by clicking a heading
3. repair experience blocks, fill project company names, education From year,
   Field of Study via type+ENTER
4. questionnaire: resolve each by question text, keyboard typeahead, verify each
5. gender/ethnicity/veteran + accept terms
6. legal name, date, disability answer per profile.json
7. Review -> Submit

---

# "Use My Last Application" - NOT the shortcut it appears

Observed after a guest application on one tenant, by opening the option on a
different tenant.

**It requires an account.** Selecting it jumps to `step 1 of 8: Create Account/Sign In`
demanding email + password before anything else. Nothing prefills.

**It is per-tenant.** Each company runs its own isolated Workday instance, so
"last application" means *your last application at that company*. There is no
cross-company reuse, which is the case that would actually matter.

Consequence: a guest application produces no reusable record anywhere - not even
at the same company.

**When it is worth using:** only when a single company has several postings you want
and you have created an account there. A company with a dozen open reqs pays off
an account from the second application onward. Most companies post one relevant
role, so it will not.

**(Superseded - see the banner: use "Apply Manually", never "Autofill with Resume".)**
The original default was "Autofill with Resume" - no account, works on every tenant,
and the parser fills ~8 fields for free - but it invents phantom jobs from projects.

## Correction to an earlier note in this runbook

"No account or login is required" is true only for the **Autofill with Resume** path.
Use My Last Application requires one.

## Step count varies by tenant

One tenant was 7 steps, another **8** - it splits Application Questions across two
pages ("Application Questions 1 of 2" and "2 of 2"). Never hard-code the step count;
drive off the "current step N of M" text.

## Stale-answer risk when reusing

If reuse is ever used, remember answers are copied verbatim. An application answered
"Beyond Spring 2026" for expected graduation and a past class standing for a stale
"2024/2025 school year" question - both truthful there, but wrong to carry into a
fresh posting that offers your real graduation term. Always re-check date and academic-year
questions rather than accepting copied values.

## REVERTED: education date range made things worse

Changing the resume's Education date from `Expected Dec YYYY` to
`Aug 20XX - Expected Dec YYYY`, in the hope that the parser would fill the From
year, backfires: the parser sets education **To = 20XX** (the START year - wrong)
and leaves From empty anyway. A wrong To year is worse than a missing From year,
so keep `Expected Dec YYYY`.

Likely mechanism: the word "Expected" sitting between the dash and the year breaks
the range, so the parser takes the first year it sees as the end date.

**Untested candidate** for a future run: a clean range with no interjected word,
`Aug 20XX - Dec YYYY`. Might yield From=20XX and To=YYYY. Do not adopt it without
verifying on a live form, and check the To year specifically.

## Tenant variance is larger than expected (two tenants, same week)

| | Tenant A | Tenant B |
|---|---|---|
| account required | no, guest allowed | **yes**, before anything |
| wizard steps | 7 | 8 (Application Questions split 1 of 2 / 2 of 2) |
| Phone Device Type options | Landline / Personal Mobile / Work Mobile | **Fax / Mobile / Pager / Telephone** |
| How Did You Hear categories | Career Websites, Job Boards, ... **Other** | Human Resources, **Job Postings**, Referral, Social Network - *no Other* |
| Field of Study | manual, only "Computer and Information Science" | **auto-filled** as "Computer Science" |
| workExperience indices | 9-13 | **440-444** |

Consequences for the runner:
- **Never assume option labels.** Typing "Person" for Personal Mobile matched **Pager**
  here. Always enumerate the open list, then click an exact match.
- **Never assume "Other" exists** in the source picker. Enumerate categories and pick
  the closest honest one ("Job Postings" -> "Other Website").
- **Never bound the workExperience index scan.** Indices reached 440+. Scan by
  querying `[id^="workExperience-"]` rather than looping a fixed range.

## Definitive selector for leaf options

`[data-automation-id="promptOption"]` with a `hasText` filter is the one that works.
On tenant B `getByRole('option')` and `getByText(..., {exact:true})` both timed out on
the same element that promptOption clicked successfully.

---

# Second-tenant run: the discipline that works, and the honest limit

## THE most important rule: close any open listbox before every action

Nearly every mystery failure traced to this. A Workday listbox left open intercepts
pointer events for the whole page, so the *next* click silently times out. One failure
then cascades into five.

```js
const closeAny = async () => {
  await page.getByText('<the step heading>', { exact: true }).first().click({timeout:4000}).catch(()=>{});
  await page.waitForTimeout(900);
};
// call closeAny() at the START of every field interaction, not just at the end
```

With this in place, six Yes/No questions that had all failed went 6/6 on the retry.

## Widget type determines the technique - there is no single approach

| widget | technique |
|---|---|
| simple Yes/No listbox | click, `keyboard.type('Yes')`, `Enter` |
| hierarchical picker (source) | click category to expand, then click `[data-automation-id="promptOption"]` leaf |
| searchable picker (Field of Study) | type, **press Enter**, then click promptOption |
| date | click `[id$="-display"]`, type MMDDYYYY |
| free text | click, type - but verify, several silently refuse |

Always verify by reading the control back. Never trust that a click landed.

## Application Questions cascade

Answering questions **adds more required questions**. One step 4 grew three
times: first 9 dropdowns, then +3 (offer deadlines, base salary, total comp,
locations), then +1 ("Who was your prior internship employer?"). Expect to loop:
answer -> Next -> read new errors -> answer -> repeat.

## Honest limit: Workday is not reliably one-pass across tenants

Tenant A took ~25 interactions after the runbook existed. Tenant B took far more
despite the same runbook, because almost nothing carried over:

- account required (tenant A: no)
- 8 steps vs 7
- completely different dropdown option labels
- different source taxonomy with no "Other"
- workExperience indices at 440+ instead of 9
- three text fields that silently refuse programmatic typing

**Recommended posture:** treat Workday as **assisted, not automated**. Fill everything
that works, then hand the stragglers to a human. Ashby and Greenhouse remain fully
automatable end to end. Do not promise one-pass Workday.


## Multiselect prompts (Field of Study, Skills) - SOLVED

**Click the input, type the search term, then press ENTER to run the search.**
The list only filters after Enter. Then pick from the results.

```js
await page.locator('[id="' + fosId + '"]').click();
await page.waitForTimeout(800);
await page.keyboard.type('computer');
await page.keyboard.press('Enter');        // <-- the step that makes it work
await page.waitForTimeout(1500);
// now read the open prompt and click the match
```

User rule, after this cost two failed applications: it is the same
problem on Field of Study every time - if a prompt does not work the way you
think, fall back to this.

**Generalise it.** When a Workday prompt does not behave the way you expect,
try click -> type -> **Enter** before theorising about anything else. Two wrong
diagnoses were built on skipping it:

- *"Typing jump-scrolls per keystroke."* Wrong. Without Enter the widget simply
  never searched, so the list sat where it was and the movement looked like
  per-letter jumping.
- *"The list is virtualised so scrolling cannot reach the C's."* Also wrong, and
  irrelevant. Scrolling a 400-entry alphabetical list was never the intended
  interaction. Searching is.

### Reading the results (this part was right, keep it)

Workday inputs have an **empty `aria-controls`**, so the Greenhouse technique of
resolving the input's own listbox does not work here. Read the open prompt
instead, and match on real option nodes only:

```js
const box = document.querySelector('[data-automation-id="activeListContainer"]');
const seen = new Set();
const opts = Array.from(box.querySelectorAll('[data-automation-id="promptLeafNode"]'))
  .map(o => o.innerText.replace(/\s+/g,' ').trim())
  .filter(t => t && !seen.has(t) && seen.add(t));   // entries duplicate without this
```

Never select with `[role="option"]` page-wide: Workday's **selected-item pills**
(`data-automation-id="selectedItem"`, ids like `pill-REMOTE_SKILL-*`) also carry
`role="option"`, so a page-wide read returns already-chosen skill chips and looks
like the wrong menu opened.

### Other Workday gotchas confirmed across tenants

- Buttons are overlaid by `<div data-automation-id="click_filter" role="button"
  aria-label="...">` which intercepts pointer events. **Click the click_filter,
  not the button.**
- Account requirement is per tenant: some allow guest apply, others force
  Create Account + email verification before step 1. Signing in means progress
  **saves**, which is worth doing deliberately on long forms.
- The resume parser reliably mis-reads the applicant's history: it marks finished roles as
  "I currently work here" and invents date ranges for one-off hackathons. Always
  correct step 3 by hand.

---

## Where state lives

**The dashboard is the single source of truth.** `node serve.js` -> localhost:7777.

- Pipeline state is `status` on each row in `state.json`.
- What came back from a company is `followUp` on that same row: `{kind, on, note, due, detail}`.
  Rendered as a per-application badge in the Follow-up column.
- `TODO.md` and `todo.js` were DELETED - they duplicated this and drifted.
  Set follow-ups with `node followup.js set <url> <kind> "<note>" [due=...]`.

`followup.js` cannot read Gmail itself; the Gmail MCP is only available inside a
session. The loop is: scan Gmail -> write followUp onto the rows -> dashboard
renders. It does not self-update between sessions.

# Four techniques that each cost a failure first

Everything below was learned by watching something silently not work.

## 1. A button below the fold silently does nothing, and reports no error

On one tenant the "Create Account" submit sits at y~898. Clicking a boundingBox
captured BEFORE scrolling lands on empty space. There is no error, no toast, no
console message, and the form keeps its values, so it looks exactly like a
rejected submission. Three attempts were burned reading it as the "silent no-op"
case above before anyone checked the network tab.

Always, for every submit-ish button:

    const b = page.locator('[data-automation-id="createAccountSubmitButton"]');
    await b.scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    const box = await b.boundingBox();       // measure AFTER scrolling
    await page.mouse.move(box.x + box.width/2, box.y + box.height/2);
    await page.mouse.down(); await page.waitForTimeout(110); await page.mouse.up();

To tell "click missed" from "click worked but server refused", attach a request
listener and look for the POST. A real account creation fires
`POST /<locale>/<tenant>/register` followed by GETs for userprofile,
jobapplication, applications and termsdata. No POST at all means the click
missed the element.

## 2. Date spinbuttons: clear BOTH sections, then type all digits from the month

Workday month/year fields are `role="spinbutton"` inputs that auto-advance. They
fight per-field editing: typing "06" into month then "2026" into year yields
month="2", year="26". Ctrl+A does not clear them either.

What works, every time:

    // clear year first, then month (reverse order matters, focus jumps forward)
    for (const l of [yearLoc, monthLoc]) {
      await l.focus();
      for (let i = 0; i < 6; i++) { await page.keyboard.press('Backspace'); await page.waitForTimeout(50); }
    }
    await monthLoc.focus();
    for (const d of '062026') { await page.keyboard.press(d); await page.waitForTimeout(150); }
    // -> month "6", year "2026"

Same shape for MM/DD/YYYY, just type all 8 digits from the month section.

## 3. The skills widget accumulates garbage because Ctrl+A does not clear it

`skills--skills` is a multiselect search box. Ctrl+A / Delete does NOT empty it.
Ten failed skill attempts concatenated into a single string in the input:

    "ExcelSQLTabExcelQLableauSQLExcelPivoTableauSQL"

and every subsequent search returned the stale first-term results, so nothing
got added and the field held nonsense. Exactly the class of embarrassing
artifact that must never reach a review page.

Clear it by hammering Backspace until `.value` is empty, and verify:

    await l.click(); await page.keyboard.press('End');
    for (let i = 0; i < 80; i++) {
      const v = await page.evaluate(() => document.getElementById('skills--skills')?.value || '');
      if (!v) break;
      await page.keyboard.press('Backspace'); await page.waitForTimeout(15);
    }

Also: the skill catalog uses its own names, so exact-matching your own label
fails. Catalog entries look like "Microsoft Excel", "SQL (Programming Language)",
"Tableau (Software)" and "Data Analysis" rather than your plain "Excel" / "SQL" /
"Tableau". Search a SHORTER stem ("Excel", "Tableau") and match a preference
list of regexes (profile.json > answerBank.skillOptionAliases), then report what
got chosen.

## 4. Some required questions only appear on the Review page

One tenant's "What is your anticipated graduation date?" is rendered only after
"Are you currently enrolled?" is answered Yes. Answering enrolled=Yes and
clicking Next in the same action meant the field never rendered while the form
was on that step. It first appeared on the Review page as "No Response".

This is the strongest argument for reading the whole Review page as prose before
submitting rather than trusting per-step verification. Fix by navigating Back to
the step, filling it, then walking forward again and re-verifying that the
earlier answers survived (they did).

## Dropdown commit, restated because it bit again

Clicking a `[role="option"]` often does NOT commit; the control still reads
"Select One". Two tenants did this on race/ethnicity, a third on
State and Degree. Verify after every single pick, and fall back to:

    click the control -> page.keyboard.type(exactLabel) -> Enter

Do not accept a dropdown you have not read back.

## Honest per-tenant notes

- One tenant: 8 steps, honeypot input `data-automation-id="beecatcher"` on the
  create-account form ("for robots only") - never fill it. Umbrella intern reqs
  say "SOME of these positions may require the ability to obtain a U.S. Security
  Clearance" - that is boilerplate about downstream placements, not a bar on the
  req, and the export-control clause expressly counts a lawful permanent
  resident (and a citizen) as a "US Person" - check profile.json > workAuthorization.
- Another: 7 steps. "Use My Last Application" carried experience,
  education and the resume across correctly with NO doubling; only "How Did You
  Hear About Us" came through blank. Verify field-by-field anyway.
- A third: 7 steps, NO account required at all - anonymous apply, and success
  is a page titled "Congratulations" with `?Job_Application_ID=...` in the URL.
  Its field-of-study catalog has no "Computer Science" entry at all.

## Answering "How Did You Hear About Us" honestly

These listings come from a public GitHub aggregator, so the truthful answer is
the generic web-listing option, never a referral or a campus event. Observed
leaf values on three tenants: "Job Board > Other", "Website > Other Career Site",
"Other Website". (CLAUDE.md now allows any neutral source when no generic option
exists - never one that claims a relationship.) Preferences live in
profile.json > answerBank.howDidYouHearPrefer.

# Greenhouse embed forms

Not Workday, but the same discipline applies and these cost real attempts.

## The company site may have no form at all

A company page like <company>.com/hr/job?gh_jid=NNN can render the description
with NO application form and no Apply button. Both /jobs/NNN and /jobs/NNN/application on
job-boards.greenhouse.io 404 or redirect back. The ONLY thing that works:

    https://job-boards.greenhouse.io/embed/job_app?for=<board>&token=<gh_jid>

## react-select, not native selects

Fields are react-select. Reading `input.value` gives '' even when a choice is
committed. Read the rendered value instead:

    inp.closest('.select__container').querySelector('.select__single-value').innerText

Options live in `.select__menu .select__option`. Menus from OTHER widgets (the
phone country picker) stay open and intercept clicks, so press Escape and click
a neutral spot before opening the next one.

## Two near-misses that verification caught

- School typeahead: an unanchored /State University/ selected "State University -
  Other City", a sibling branch campus. Always anchor to the exact option, e.g.
  /^\s*State University - Main Campus\s*$/ (profile.json > education.school /
  schoolAlt / schoolOptionNames).
- Graduation dropdown: matching the bare year /YYYY/ selected "Winter YYYY". The
  list orders Winter -> Spring/Summer -> Fall within each year, so a December YYYY
  graduation is the end of "Fall YYYY", not "Winter YYYY" (that is January).

Both would have been false statements on the application. Anchor every regex.

## The phone "Country*" field is separately required and NOT always prefilled

On one req of a tenant it came prefilled to +1. On a sibling req it was EMPTY, and
submitting silently did nothing while showing helper-text "Select a country"
only after the failed attempt. Check it per form. Its option label is
"United States +1", so an anchored /^United States$/ finds nothing - select the
sole filtered option or press Enter.

## Read the question, not just the field

"Other than the location posted for this role, please indicate which other
locations you are interested in relocating to" - checking Chicago on a Chicago
req is wrong. Uncheck the posted location.

## Invisible reCAPTCHA is fine

Greenhouse uses reCAPTCHA Enterprise with the response textarea display:none.
It scored and passed silently on every form seen. No interactive challenge, so
the captcha rule (CLAUDE.md: never defeat a CAPTCHA) was never triggered.
