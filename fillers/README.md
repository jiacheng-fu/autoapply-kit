# fillers/ - browser form fillers

Small Playwright scripts that fill (or inspect) one part of an application form on a specific
applicant-tracking system (ATS). Claude Code runs them through the Playwright MCP tool
`browser_run_code_unsafe` with `filename: ".playwright-mcp/<name>.js"`.

The files in this folder are **templates**. They cannot read `profile.json` themselves (that runtime
has no `require` and no file access), so you build them first:

```
node fillers/build.js            # reads autoapply/profile.json -> writes .playwright-mcp/<name>.js
node fillers/build.js --example  # same, from profile.example.json (fake data, for testing only)
node fillers/build.js --clean    # removes the built copies of these templates
```

**Rebuild after every `profile.json` change.** The built files are snapshots of your profile; a stale
build types stale answers. `.playwright-mcp/` is gitignored because the built files contain your data.

## Rules every filler follows (and you should too)

- **Runtime shape.** Each file is a bare expression `async (page) => { ... }` - no `module.exports`, no
  `require`. The first statement is `const P = /*@PROFILE*/ null;`; `build.js` replaces it with only the
  profile sections that file uses (notes, free-text essays, date of birth and anything credential-like are
  stripped). `build.js` checks every output still parses as a single expression.
- **No secrets in a filler, ever.** `browser_run_code_unsafe` echoes the whole file into the transcript.
  Sign-in helpers (`*-relay.js`) fetch the password at run time from `autoapply/cred-relay.js`, a
  localhost-only, token-gated relay, and never return it. `browser_snapshot` also prints filled password
  values - after a relay filler runs, use only read-only evaluates that skip `input[type=password]` until
  the page navigates away.
- **Real input only.** Typing, clicking options, `setInputFiles`. Never set `.value`/`.checked` with
  JavaScript: React-based forms (Workday, Greenhouse, Ashby) ignore it, and the write poisons the field.
- **One pass, one verify, one submit.** Inventory the step, decide every answer from `profile.json`
  before typing, fill, read everything back, then submit once. Every filler returns a read-back - read it.
- **Whole-text option matching.** "Male" is a substring of "Female"; "not a protected veteran" sits inside
  "I am a U.S. Military veteran, but not a protected veteran". Options are matched by their entire text,
  and a loose rule is only used when it leaves exactly one candidate.
- **Nothing is answered for you.** EEO, disability and veteran choices come only from
  `profile.json > voluntaryDisclosures`; a missing value is reported and left blank, never defaulted.
- **Fillers never solve captchas or take assessments.** Those are yours.

## The fillers

| file | ATS | what it does | config it expects |
|---|---|---|---|
| `wd-inventory.js` | Workday | READ-ONLY dump of the current step: every field, value, button text, checkbox, pill, files | - |
| `wd-next.js` | Workday | Save and Continue, then the inventory of the new step. Refuses on Review | - |
| `wd-next-inv.js` | Workday | Next, then an inventory that also opens every dropdown and lists its options. Refuses on Review | - |
| `wd-create-relay.js` | Workday | Create Account (email + password + verify) via the relay | `window.__CRED` |
| `wd-signin-relay.js` | Workday | Sign in via the relay; switches away from Create Account first | `window.__CRED` |
| `wd-step1.js` | Workday | My Information: How Did You Hear, previously-employed, legal name, address, phone. Never clicks Next | - |
| `wd-work-history.js` | Workday | Work Experience: EVERY role in `experience[]`, with dates, location and bullets; read-back + count check | - |
| `wd-step2-edu.js` | Workday | Education (school, degree, field of study, GPA, years), resume upload, LinkedIn | `__WD_RESUME`, `__WD_COOP`, `__WD_PDF` |
| `wd-langs-skills.js` | Workday | Optional sections: Languages (+ proficiency), Skills (exact names only), Websites | - |
| `wd-eeo.js` | Workday | Voluntary Disclosures (gender, ethnicity, race, veteran, ...) + consent box, from `voluntaryDisclosures` | - |
| `wd-cc305.js` | Workday | Self Identify (CC-305): name, today's date, disability choice; clicks Next only if the read-back matches | - |
| `wd-review-audit.js` | Workday | READ-ONLY audit of Review against the profile: role count/titles, name, address, school, GPA, resume, gender, sponsorship, class standing, graduation year | `__WD_COOP` |
| `wd-submit.js` | Workday | Submit, only on Review and only if the core facts are on the page | - |
| `gh-generic.js` | Greenhouse | Config-driven fill of text, react-selects, single checkboxes and the resume; refuses on unknown required labels and on ambiguous regexes. Never submits | `window.__GH` |
| `gh-submit.js` | Greenhouse | Clicks "Submit application" once (see the security-code note inside) | - |
| `ashby-inventory.js` | Ashby | READ-ONLY inventory: fields, required flags, control kinds, options, captcha, deadline line | - |
| `ashby-submit.js` | Ashby | Clicks "Submit Application" once; reports success or the missing fields | - |
| `ohcm-experience.js` | Oracle HCM (`*.oraclecloud.com/hcmUI/CandidateExperience`) | Adds EVERY role; handles country/city fields, maxlength, and tenants without a responsibilities box | - |
| `sr-page1-city.js` | SmartRecruiters | Easy Apply page 1 (tenants that ask City): legal name, email, city, phone, links, resume, education | `window.__SR` |
| `sr-experience.js` | SmartRecruiters | Adds EVERY role (typeahead title/company/office, month-grid dates); skips roles already listed | - |
| `sf-create-relay.js` | SAP SuccessFactors | Create Account via the relay (legal name, phone, country from the profile) | `window.__CRED` |
| `sf-signin-relay.js` | SAP SuccessFactors | Sign in via the relay. One SF session per host | `window.__CRED` |
| `ukg-signup-relay.js` | UKG / UltiPro | Auth0 sign-up or log-in via the relay | `window.__CRED` |
| `avature-signin-relay.js` | Avature | Sign in via the relay on any page showing the Login group | `window.__CRED` |
| `ibm-signin-relay.js` | IBM careers (IBMid) | IBMid sign-in via the relay, starting on the username page | `window.__CRED` |
| `ms-eightfold.js` | Microsoft careers (Eightfold) | After the resume upload: waits for the async parser wipe, repairs contact fields, work authorization, recognised job questions, acknowledgments. Never submits | - |
| `vet-batch.js` | any (Workday read via its CXS JSON) | READ-ONLY bulk check of postings: follows aggregator redirects, prints title, location, posted date, canApply and the JD lines about term, graduation, degree, citizenship | `window.__VET` |
| `gmail-bulk.js` | Gmail web UI | Bulk Archive/Delete/dry-run of one exact-match search; refuses Gmail's fuzzy "most relevant" mode | `page.context().__GM` |

## Workday: run order

```
wd-signin-relay (or wd-create-relay)       sign in; "Apply Manually" - never "Autofill with Resume"
wd-step1                                    My Information        -> read the read-back
wd-next                                     Save and Continue     -> inventory of My Experience
  click the Work Experience "Add" button
wd-work-history                             every role            -> ENTRIES must equal your experience[] count
wd-step2-edu                                education + resume + LinkedIn
wd-langs-skills                             languages, skills, websites
wd-next-inv                                 Next + inventory of the questions step (answer from profile.json)
wd-next-inv / wd-eeo / wd-cc305             Voluntary Disclosures, then Self Identify (wd-cc305 clicks Next itself)
wd-review-audit                             READ the whole output; any FLAG = fix before submitting
wd-submit                                   the only filler that clicks Submit
```

Never click "Autofill with Resume" (parsers turn projects into fake jobs). "Use My Last Application"
carries the profile but not the questions, drops How-Did-You-Hear, and re-attaches the previous resume -
re-inventory every step anyway. Never press Back after it: going Back has silently dropped work rows.

## Config objects

Set these with one small `browser_evaluate` (e.g. `() => { window.__WD_RESUME = 'backend'; }`) before running
the filler. They hold per-application choices, never personal data.

| object | used by | shape |
|---|---|---|
| `window.__CRED` | every `*-relay.js` | `{ id: '<creds.js id>', token: '<token cred-relay.js printed>', port?: 47123 }`. Start the relay first: `node autoapply/cred-relay.js` (background) |
| `window.__WD_RESUME` | `wd-step2-edu.js` | resume variant id from `node autoapply/resume-for.js` (default `'default'`) -> `resume/tailor/out/<variant>/<First_Last_Resume>.pdf` |
| `window.__WD_COOP` | `wd-step2-edu.js`, `wd-review-audit.js` | `true` for a co-op / off-cycle application: uses `resume/tailor/out-coop/...` and `education.coopExpectedGraduationDate` in every graduation field |
| `window.__WD_PDF` | `wd-step2-edu.js` | absolute PDF path; wins over the two above. Use it whenever resume-for.js printed a path |
| `window.__GH` | `gh-generic.js` | `{ pdf \| variant (+coop), profileSteps?: true, known?: [label regex...], steps: [['t', label, value], ['s', label, 'Exact option' \| 're:<regex>', filter?], ['c', 'whole checkbox label'], ['f']] }` |
| `window.__SR` | `sr-page1-city.js` | `{ pdf? , variant?, coop? }` (all optional; default variant `'default'`) |
| `window.__VET` | `vet-batch.js` | `[url, ...]` |
| `page.context().__GM` | `gmail-bulk.js` | `{ q: '<gmail search>', action: 'Archive' \| 'Delete' \| 'dry' }` - set it from a `browser_run_code_unsafe` snippet; always `dry` first |

## Profile keys the fillers read

`identity` (legal names; preferred name only if you set one), `contact`, `education` (school, schoolAlt,
`schoolOptionNames`, degree, degreeFull, major, fieldOfStudy, `fieldOfStudyFallbacks`, start date, graduation
and co-op graduation dates, GPA, classStanding, `enrolledFullTime`), `experience[]`, `links`, `answerBank`
(`skillsForForms`, `skillOptionAliases`, `languagesSpoken`, `howDidYouHearPrefer`), `voluntaryDisclosures`
(incl. `everServedInMilitary`), `consents`, `priorRelationship`, `workAuthorization`. See the `_note`s in
`autoapply/profile.example.json`.

When a filler reports `NO MATCH`, `AMBIGUOUS` or `UNKNOWN`, it printed the options it saw: add the exact
option text to the matching profile key (or answer that field by hand) and rebuild - do not loosen a regex.

## Adding a filler

Copy an existing template, keep `const P = /*@PROFILE*/ null;` as the first statement, read every personal
value from `P`, return a read-back, and run `node fillers/build.js --example`. If it needs a profile section
that is not yet allowed, add it to `ALLOWED` in `build.js` deliberately.
