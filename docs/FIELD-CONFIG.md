# FIELD-CONFIG - using the kit outside software

The pipeline was built for software internships, but nothing in it is
software-specific any more: which titles count, which feeds run, which employers
are swept and how the resume is tailored are all configuration. This page is for a
student in finance, accounting, business, consulting, marketing, mechanical,
electrical, civil, chemical, biomedical, supply chain, design, healthcare, or a
mix.

Claude does all of this during onboarding (`docs/ONBOARDING.md` step 5). This page
is the reference.

## 1. Pick a role preset - `profile.json > targetRoles`

```json
"targetRoles": {
  "preset": "finance",
  "alsoPresets": ["accounting"],
  "keep": [],
  "kill": [],
  "seniority": "intern",
  "includeCoops": true
}
```

- **`preset`** - one key from `autoapply/role-presets.json`:

  | preset | covers |
  |---|---|
  | `software` | software engineering and SWE-adjacent: AI/ML engineering, data engineering, security, cloud/DevOps/SRE/platform, PM/TPM |
  | `data` | data science, analytics, BI, statistics, ML |
  | `product` | product / program / project management |
  | `finance` | investment banking, corporate finance, FP&A, treasury, markets, asset/wealth management, credit, insurance |
  | `accounting` | audit/assurance, tax, corporate accounting, internal audit, forensic, IT audit |
  | `business` | operations, strategy, business development, sales, HR/people, rotational and leadership programs |
  | `consulting` | management/strategy consulting, advisory, economic consulting |
  | `marketing` | marketing, brand, digital/social, communications, PR, advertising, market research, content |
  | `mechanical` | mechanical, aerospace, automotive, manufacturing/process/quality/test engineering, CAD |
  | `electrical` | circuits, PCB, RTL/FPGA/ASIC, verification, embedded/firmware, power, RF, controls |
  | `civil` | civil, structural, geotechnical, transportation, water/environmental, construction management |
  | `chemical` | chemical/process engineering, materials, energy, pharma/bioprocess, R&D labs |
  | `biomedical` | medical devices, bioengineering, regulatory/quality, clinical research, biotech labs, bioinformatics |
  | `supply-chain` | supply chain, logistics, procurement, planning, industrial/systems engineering, operations |
  | `design` | UX/UI/product design, user research, visual/graphic/brand/motion, industrial design |
  | `healthcare` | clinical, nursing, allied health, public health, health administration and policy |
  | `custom` | nothing by default - you supply `keep` / `kill` |

- **`alsoPresets`** - more presets; a title is kept if ANY selected preset keeps it.
- **`keep` / `kill`** - your own case-insensitive regex sources. `kill` wins over
  everything; `keep` rescues a title from every preset's kill rules (except the
  degree-level gate). Example for an actuarial student on `finance`:
  `"keep": ["\\bactuar"]`, `"kill": ["\\bsales associate\\b"]`.
- **`includeCoops`** - co-op / off-cycle terms in scope (they use
  `education.coopExpectedGraduationDate` and the co-op resume build).

How a preset works (`role-presets.json`): each has `keep` and `kill` lists, optional
`rescue` regexes, a degree-level `gate`, optional `core`/`adjacent` lists that order
the queue within a company, and an optional coarse `triage` pre-filter. Kill rules
run first; the first matching kill rule becomes the skip reason written on the row.

Test a title against your settings before trusting the filter:

```
node autoapply/cs-filter.js --test "Summer Analyst - Corporate Treasury"
```

Then `node cs-filter.js` (report) and, when it looks right, `--write`. After you
change presets, `node cs-filter.js --restore-report` lists rows skipped under the old
rules that the new rules would keep - restore them by re-checking each one live.

## 2. Choose discovery feeds - `autoapply/sources.json`

Every feed has `enabled` and a `fields` hint. With `"matchFieldsToProfile": true`
(default), a feed whose `fields` share nothing with your preset(s) is skipped
automatically; `custom` matches every feed; `--all-feeds` ignores the check once.

| Feed group | Fields | Use it if |
|---|---|---|
| `monitor:*`, `repos:*` - community GitHub internship lists (SimplifyJobs, vanshb03, speedyapply, and others) | **tech only**: software, data, product, some hardware | you are in software/data/product/electrical. For anyone else they are noise - leave them off |
| `discover:greenhouse` / `lever` / `ashby` / `smartrecruiters` / `workday` - public job boards of every company in `companies.json` | any | always - this is THE source for non-tech fields; it is only as good as your company list |
| `bigtech:microsoft`, `amazon`, `ibm` | broad (business, finance, marketing, supply chain, design...) | the default search is "intern" outside software; set `query` to narrow it |
| `bigtech:nvidia`, `blueorigin` | software / electrical / mechanical | engineering students |
| `bigtech:google`, `meta`, `apple`, `tesla` | no public API | printed as a check-by-hand link; set `url` to your field's search |

Community repos are renamed every recruiting cycle; URLs may use `{YEAR}`,
`{PREV_YEAR}` and `{YY}` (from `logistics.targetYear`). A feed that 404s is reported,
never silently counted as zero.

### Manual sources Claude can work for you

Many employers - especially outside tech - post only on their own career site, on
your school's job board, or on LinkedIn. None of those have a public feed, but Claude
can browse them in the Playwright browser while you are signed in (you type your own
passwords there once; the browser remembers):

| Source | How Claude uses it |
|---|---|
| **Your school's job board** (Handshake or similar) | searches it with your filters, reads each posting, queues the ones that fit; applies there when the posting says "apply on Handshake" |
| **LinkedIn** job search and job-alert emails | runs your saved searches in the browser, or reads alert emails in Gmail; follows each job to the employer's own application page (`probe-slug.js` finds its board) |
| **Firms' own career sites** (e.g. Goldman Sachs, Morgan Stanley, Deloitte, EY run their own) | searches each firm's student/intern section on a schedule you agree; hand list kept in SESSION-HANDOFF |
| **Professional-society and industry boards** in your field | same as firm sites; employers with a public ATS board go into `companies.json` instead, so they are swept automatically |

Rows found this way enter the queue the same way as scanned ones - never by editing
state.json by hand:

```
node -e "require('./autoapply/inbox.js').drop('manual:handshake', [
  { key: 'Example Bank|summer-analyst-markets', company: 'Example Bank',
    title: 'Summer Analyst - Global Markets', url: 'https://...', status: 'new',
    source: 'manual:handshake' }
], new Date().toISOString().replace(/[:.]/g, '-'))"
node autoapply/ingest.js --no-git
```

Every row needs `key` (company, a pipe, a title slug), `company`, `title`, `url`,
`status: 'new'` and `source`; a row missing its key is DROPPED (ingest prints
`!! DROPPED`). Manual-source rows are treated as vetted, so the automatic filters do
not skip them - Claude still checks term, location and eligibility live before
applying.

## 3. Add employers - `autoapply/companies.json`

```json
{ "name": "Example Health", "ats": "greenhouse", "slug": "examplehealth", "fields": ["healthcare", "data"] },
{ "name": "Example Utility Co", "ats": "workday", "host": "exampleutility.wd5.myworkdayjobs.com",
  "slug": "exampleutility", "site": "External", "fields": ["electrical", "civil"] }
```

- `ats`: `greenhouse` | `lever` | `ashby` | `smartrecruiters` | `workday`.
- `slug`: the board's id - `boards.greenhouse.io/<slug>`, `jobs.lever.co/<slug>`,
  `jobs.ashbyhq.com/<slug>`, `careers.smartrecruiters.com/<slug>`. For Workday:
  `host` is the careers host exactly as in the posting URL (the `wdN` number varies
  by company), `slug` the tenant (the first label of the host), `site` the path
  segment after the locale (`.../en-US/<site>/job/...`).
- `fields`: which presets this employer is useful for (feeds and companies are
  filtered the same way). Optional `notes` for anything odd about the board.

Finding the slug:

```
node autoapply/probe-slug.js "Acme Engineering" "Northwind Health"   # which ATS answers for each name
node autoapply/bulk-probe.js --interns acme northwind contoso       # which boards have intern reqs right now
node autoapply/adjacent.js workday "host|tenant|site"               # one company's whole board, read-only
```

If a company's careers page is Oracle HCM, iCIMS, SuccessFactors, Taleo, UKG or
Avature, there is no public board API in `discover.js`: keep it on a hand list in
SESSION-HANDOFF and ask Claude to check it in the browser during sweeps, or find
the company's postings through LinkedIn alerts.

Big-company priority (queue-rank buckets) knows tech companies best. For other
fields, tell Claude which employers count as "big" in your field; it records them
in SESSION-HANDOFF and in the notes it writes when ranking.

## 4. Tailor the resume for your field - `resume/tailor/profiles.json`

Tailoring REORDERS your resume (tier 0/1) - it never adds content. A tailoring
profile is a role family:

```json
{ "id": "fpa", "label": "FP&A / Corporate Finance",
  "match": "fp&a|financial planning|corporate finance|treasury",
  "keywords": ["Excel", "forecast", "variance", "budget", "model"] }
```

- `match` is tested against the job TITLE; first hit wins, so specific families go
  before broad ones.
- `keywords` must ALREADY appear in your resume. `node resume/tailor/tailor.js --audit`
  lists dead keywords and how live rows classify.
- Ask Claude: "Build tailoring profiles for my field from my resume" - it writes 4-8
  families from your resume's own words and runs `--audit`.

## 5. Field-specific form answers

Non-software applications ask different questions. Put the answers in
`profile.json` once so they are never asked twice:

| Field | Common questions | Where |
|---|---|---|
| Accounting | CPA track / 150-hour plan, preferred service line (audit/tax/advisory), office preference | `learnedAnswers` |
| Finance | Series licenses, preferred group, superday availability | `learnedAnswers` |
| Engineering | EIT/FE exam status, CAD tools, security-clearance eligibility | `answerBank.skillsForForms`, `workAuthorization` |
| Healthcare | Certifications (BLS/CPR, CNA), immunizations, HIPAA training | `learnedAnswers` (documents you upload yourself) |
| Design | Portfolio URL and password | `links.portfolio`, `learnedAnswers` |

Licence numbers, immunization records and similar documents are the user's to
upload; Claude parks the row with an answer key if a form requires one.

## 6. Worked example: finance, business, accounting, consulting

One illustrative field among many - the same steps apply to any field. Use it only
if it matches what the user asked for.

**Presets.** Some combination of `finance`, `business`, `accounting`, `consulting`,
e.g. `"preset": "finance", "alsoPresets": ["accounting", "consulting"]`. Confirm with
titles such as "Summer Analyst - Investment Banking", "Audit Intern", "Corporate
Finance Intern", "Business Analyst Intern", "Retail Sales Associate" (should be
skipped) via `node autoapply/cs-filter.js --test "<title>"`.

**Naming.** Big banks call undergraduate internships **"Summer Analyst"** and
graduate/MBA ones **"Summer Associate"**; an `/intern/` search misses them, which is
why the finance preset keeps those titles. Big 4 and consulting firms use "Intern -
Audit / Tax / Advisory", "Summer Scholar", or early "Leadership / Discovery"
programs for younger students.

**Timeline.** Bank and Big 4 summer programs typically open roughly **9-15 months**
before the internship, review on a rolling basis, and can close early or fill
before their posted date. Check live deadlines first and apply to those soonest;
say plainly when a program is already closed for the user's term.

**Feeds.**
- The community GitHub internship lists (`monitor:*`, `repos:*`) are tech-only; with
  these presets they are skipped automatically.
- The `discover:*` feeds sweep every `companies.json` employer tagged `finance`,
  `business`, `accounting` or `consulting` (banks, Big 4, asset managers, insurers,
  corporate finance programs). Add more with `probe-slug.js`.
- `bigtech:*` feeds with broad fields (e.g. Microsoft, Amazon, IBM) run a plain
  "intern" search outside software - useful for finance/business roles at those
  companies.
- Many banks and Big 4 firms run their own career sites (no public board): Claude
  searches them in the browser, plus your school's job board and LinkedIn - see
  "Manual sources" above.

**Preferences.** If the user wants trading / markets firms treated like everyone
else, set `preferences.deprioritizeCompanyKinds` to `[]` (the `trading` kind
otherwise sinks to the bottom of the queue).

**Form answers.** Licences (SIE / Series 7), preferred group or office, superday
availability, CPA 150-hour plan - recorded once in `learnedAnswers` (section 5).
