# PROFILE - every section of profile.json and how it is used

`autoapply/profile.json` is the single source of every answer typed into an
application. It is gitignored and never leaves your machine. `setup.js` creates it
from `autoapply/profile.example.json`; Claude fills it with you during onboarding
(you never need to edit it by hand).

Tools:

```
node autoapply/profile-check.js                    # every field still missing or still an example value
node autoapply/profile-set.js <dot.path> <value>   # write one value (JSON for arrays/objects)
node autoapply/candidate.js                        # what the scripts derive from it
node fillers/build.js                              # re-bake the browser fillers after ANY change
```

**The rule that governs the whole file: every answer must be true.** Anything not in
here is ASKED, never guessed - and once answered, recorded here so it is never asked
twice. Keys starting with `_` are notes, ignored by scripts.

## identity

| Key | Used for |
|---|---|
| `legalFirstName`, `legalLastName`, `legalFullName`, `middleName` | EVERY name field. Legal name only (`_nameUsageRule`). Also names the tailored resume file `First_Last_Resume.pdf` |
| `preferredFirstName` | Leave `null` unless you deliberately want a preferred name used. Preferred names leak into background-check and test-center vendors that compare against your ID |
| `pronouns` | Optional pronoun fields |
| `dateOfBirth`, `isOver18` | Forms that require them (rare; often background-check or ID-verification steps) |
| `legalNameNativeScript` | Forms with a native-script name field (optional) |

## contact

Email, phone (formatted and digits-only, type, country code), full address with
county, `currentLocationCity`. Oracle HCM and others pick City/County/ZIP from
suggestion lists - `county` must be the real county for your ZIP. The email here
should be the Gmail account the Gmail connector reads.

## workAuthorization

`citizenshipStatus`, `isUSCitizen`, `isUSPermanentResident`, `countryOfCitizenship`,
`authorizedToWorkInUS`, `requiresSponsorshipNow`, `requiresSponsorshipFuture`,
`canObtainSecurityClearance`.

Drives eligibility screening (`screen.js`, `preflight.js`, `triage.js` via
`candidate.workAuth`): a "U.S. citizens only" or clearance-required posting is
skipped unless you qualify; "no sponsorship" postings are skipped if you need it.
Also the source of every work-authorization question on forms. Be exact - a wrong
answer here is a false statement on every application.

## education

| Key | Used for |
|---|---|
| `school`, `schoolAlt`, `schoolCity/State/Country` | School typeaheads. Anchor to the exact name - many universities have branch campuses with near-identical names |
| `degree`, `degreeFull`, `major`, `minor`, `fieldOfStudy` | Degree and field-of-study fields |
| `fieldOfStudyFallbacks` | Closest TRUE taxonomy options when the form lacks your exact major |
| `startDate*`, `expectedGraduationDate` (`YYYY-MM`), `expectedGraduationLabel` | Education dates; graduation-window eligibility checks |
| `coopExpectedGraduationDate` | Graduation date used on CO-OP applications (a semester away usually pushes graduation later). Also triggers the co-op resume build. Delete if co-ops do not apply |
| `gpa`, `gpaScale` | GPA fields (optional fields are filled when true) |
| `classStanding` | EVERY class-standing / year-in-school field, whatever a registrar label says |
| `highestLevelOfEducation` | EVERY "highest level of education" field; pick an in-progress variant when offered |
| `relevantCoursework` | Coursework fields |
| `currentlyEnrolled`, `returningToSchoolAfterInternship` | Enrollment questions |

## experience (array) and projects (array)

Every role, most recent first: company, title, employment type, location, start/end
month+year, `currentlyWorking`, bullets. **Workday, SuccessFactors, Oracle HCM and
SmartRecruiters work-history fillers type ALL of them** - a form listing only the
current job is incomplete, and those sections lock after submit. Projects feed
"tell us about a project" answers and resume tailoring; never typed in as
employment. `currentEmployer` / `currentTitle` answer "current employer" boxes.

## links

`linkedin` (use the `https://www.linkedin.com/in/...` form - some fields reject the
bare form), `github`, `portfolio`, `personalWebsite`, `preferredWebsiteField` (which
one to use when a form has a single website box).

## targetRoles

`preset`, `alsoPresets`, `keep`, `kill`, `seniority`, `includeCoops`. What you are
applying FOR - see [FIELD-CONFIG.md](FIELD-CONFIG.md).

## logistics

| Key | Used for |
|---|---|
| `targetSeason`, `targetYear`, `targetTerm` | The term every filter looks for (e.g. Summer + YYYY) |
| `earliestStartDate`, `latestEndDate` | Availability questions; co-op overlap checks |
| `timezone` | IANA zone. `local-date.js` stamps every date in it; deadlines are converted to it |
| `willingToRelocate`, `preferredLocations`, `requiresRelocationAssistance` | Location questions and the vet step |
| `relocationRule` | Optional cost-of-living gate: in `expensiveMetros`, a role needs `minHourlyInExpensiveMetro` or housing/relocation help, unless `exemptBigCompanies` and the company is big |
| `willingToTravel`, `travelPercentage`, `willingToWorkOnsite`, `hasValidDriversLicense` | Same-named questions |
| `salaryExpectation`, `hourlyRateExpectation` | Pay questions (see also `learnedAnswers.compensationExpectationIntern`) |
| `acceptedOffer` | Once you accept an offer: `{company, role, payHourly, startDate, endDate}`. Then `preferences.offerBar` decides what is still worth applying to, and co-ops must not overlap these dates |

## preferences

`excludeDefenseContractors` (drops companies in `autoapply/defense.js`),
`deprioritizeCompanyKinds` (e.g. `trading` sinks to the bottom bucket), `focusTiers`
(big companies first, small ones only when fresh with a structured program),
`offerBar` (after an offer: what would make you switch).

## priorRelationship

Previously employed here, current contractor, relatives employed here, referred by
an employee, non-compete, confidentiality agreement. Answers every conflict /
relationship question. Never claim a referral that does not exist; if a referral is
real for one company, record it per company in `learnedAnswers`.

## voluntaryDisclosures

Your own choices for EEO / self-identification: gender, Hispanic/Latino,
race/ethnicity, veteran status, disability status, sexual orientation, transgender
identity. All voluntary - "Decline to self-identify" is always fine. Fillers match
options by their WHOLE text ("Male" is inside "Female"; "not a protected veteran"
is inside "veteran, but not a protected veteran"), so write the exact wording of the
option you want; Claude maps it to each form's equivalent.

## consents

`smsTextMessages`, `backgroundCheck`, `dataProcessingAcknowledgement`,
`marketingOptIn` (default false - marketing opt-ins are left unticked).

## documents

Paths RELATIVE to the repo root: `resumeHtml` (the source), `resume` (the PDF built
by `resume/convert-to-pdf.js`), `transcript` (for "upload a transcript"),
`coverLetter`. Tailored variants are built per job by `autoapply/resume-for.js`.

## answerBank

`skillsForForms` (only skills on your resume), `selfRatings` (skill -> beginner /
intermediate / advanced; for proficiency dropdowns), `languagesSpoken` (language +
proficiency; for Languages sections), `notableProject`, `greatestStrength`. Optional
sections are filled from here - blank optional sections are believed to hurt.

## questionPatterns

`{ match, answer, confidence }` - regex patterns for common yes/no questions
(authorized to work, sponsorship, 18+, previously employed, relatives, non-compete).
Fillers use them as defaults; the full audit still reads every answer.

## unknownQuestionPolicy

`WRITE_IF_FREETEXT_ELSE_ASK`: free-text and essay questions are written in your
voice from real material and recorded; a factual question whose answer is not here
is asked once and recorded in `learnedAnswers`.

## learnedAnswers

Answers you gave mid-session, so they are never asked twice. Shape
`{ question, answer, yourWords, date, firstUsed }`. Notable entries:

| Key | Holds |
|---|---|
| `highestLevelOfEducation` | your standing answer |
| `howDidYouHearFallback` | Company career site, else any neutral source - never Referral, Recruiter, or an event not attended |
| `compensationExpectationIntern` | fair market / open to the posted range |
| `writtenEssays` | every essay submitted, verbatim, keyed by company/req - reuse and stay consistent |
| anything else | per-company answers, WOTC answers, answer sheets for sites you fill by hand |

Record `yourWords` (your verbatim answer) whenever you can - "confirmed by the user"
without their words is not confirmation.

## neverAutoAnswer

Things Claude must not answer for you: questions whose truthful answer is not in the
file, statements of belief, financial or lifestyle commitments, SSN/tax screens
(skip voluntary ones), forms that must be completed without AI, anything that would
claim a referral, relationship or status you do not have.

## hardFilters

Skip-before-opening rules: `excludeIfRequiresUSCitizenship`,
`excludeIfRequiresSecurityClearance`, `excludeIfDegreeNotOffered` (e.g. Master's
only, PhD only, MBA), `excludeIfCountryNotUS`.

## voiceProfile

`_rule`, `carryOver` (style rules), `neverUse` (words and punctuation to avoid),
`sourceOfTruth` (2-3 paragraphs you actually wrote, so essays match your style),
`lengthGuide`. Essays never mention that applications are automated.

## openQuestionsForUser

Questions Claude could not answer and you have not answered yet:
`{ "<key>": { "question": "...", "askedOn": "YYYY-MM-DD", "blocks": ["<row url>", ...] } }`.
When you answer, the answer moves to the right section and the question is DELETED
(never left beside its answer), then every row it blocked is reopened the same
session.

## After any change

1. `node fillers/build.js` - fillers carry a baked copy of the profile.
2. If the change unblocks parked rows (a new answer, a login), sweep them now.
3. If it changes your identity terms, re-run `node autoapply/setup.js` or add the
   new terms to `pii-denylist.txt`.
