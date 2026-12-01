# SCRIPTS - what is in this repo and what to reach for

**Before writing anything ad hoc - a filter, a research agent, a form filler -
look here first.** Sessions have re-built by hand tools this repo already had.
Keep this file current when a script is added, removed or retired.

Run `autoapply/` scripts from inside `autoapply/` (`cd autoapply && node next.js`)
unless shown with a path. Writers have a report-only default and a `--write`
(or `--merge`) flag. `AUTOAPPLY_STATE=<copy>` points most writers at a COPY of
state.json - test every change to a writer that way first.

## 1. Session startup

| command | gives you |
|---|---|
| `node next.js` | NEXT.md - missed company deadlines, slipped reminders, due within 7 days, only-the-user items, failing infrastructure, portals with no login |
| `node deadlines.js` (`--print`) | DEADLINES.md - only dates that can be MISSED, with the hour and how each was verified |
| `node audit.js` | rows that can be silently lost (16 checks: stalled opens, no ack, no login, assessments with no deadline, unverified term, missing reason, missing resumeVariant, hidden parks, parks profile.json now answers, jobs with no live row, poisoned skips, submitted-but-parked, fillers choosing a retired answer, ...). Read-only |
| `node candidate.js` | what every script reads from profile.json (term, grad dates, work auth, roles, timezone, prefs) |
| `node profile-check.js` | every profile field still missing or still an example value, grouped by section |
| `node profile-set.js <dot.path> <value>` | write one profile value (JSON for arrays/objects) |
| `node setup.js` | first-run bootstrap; safe to re-run; never overwrites |
| `node git-own.js` (`--detach`, `--create <name>`) | make a cloned copy the user's own: check remotes/identity/gh login; turn the cloned-from remote into pull-only `upstream`; create a PRIVATE repo under the user's GitHub account as `origin` and push. Never push to `upstream` |

## 2. Discovery

| command | does |
|---|---|
| `node scan.js` (`--no-push`, `--all-feeds`) | the scheduled entry point: every enabled feed in `sources.json` -> `inbox/` -> ingest; `scan-status.json` per run; exits 1 with `!! SCAN FAILED` on a crashed scanner; git sync only with `AUTOAPPLY_GIT_SYNC=1` |
| `node watch.js` (`--write`) | the whole cycle in order: monitor -> discover -> bigtech -> dedupe -> term-check -> triage -> `priority.json` + urgent banner |
| `node discover.js` (`--merge`, `--all-feeds`) | public ATS boards (Greenhouse, Lever, Ashby, SmartRecruiters, Workday CXS) for every company in `companies.json`; `FAILED BOARDS:` on stderr |
| `node repos.js` (`--merge`) | community GitHub README tables of internships (tech-focused) |
| `node monitor.js` (`--json`) | community repos that publish `listings.json`; closes rows only from feeds that fetched and dropped them, never revives a human-noted row |
| `node bigtech.js` (`--merge`, `--json`, `--all`) | big-company career APIs; prints check-by-hand links for sites with none; files already-applied copies as skipped with evidence |
| `node adjacent.js <ats> <slug>` / `--submitted` (`--merge`) | after applying, sweep the REST of each company's board for sibling reqs the feeds never show |
| `node bulk-probe.js` (`--interns`, `--new`, slugs...) | which candidate companies have a public board (with intern reqs) |
| `node probe-slug.js <name...>` | which ATS a company uses - turns a company name into a readable board for `companies.json` |
| `inbox.js` (module) | `require('./inbox.js').drop(source, rows, stamp)` - the ONLY way to add hand-found rows (then `node ingest.js --no-git`). Every row needs `key` (company + pipe + title slug) and `status:'new'` |
| `node ingest.js` (`--no-git`) | fold `inbox/*.json` into state.json (url first, then key), archive the files; prints `!! DROPPED` for malformed rows |

## 3. Queue hygiene - before applying

| command | does |
|---|---|
| `node resolve-aggregators.js` (`--write`) | trace aggregator links and shortlinks to the employer ATS URL (`atsUrl`), flag `aggregatorGone`, then dedupe |
| `node dedupe.js` (`--write`) | duplicate guard by normalised URL and `atsUrl` (Workday tenant + req id; ATS id params) |
| `applied-copy.js` (module) | "already applied to this job under a new id?" - JD sentence overlap vs `.jd/` (>= 80%) or normalised title |
| `node triage.js` (`--write`, `--restore-report`) | coarse out-of-scope filter (seniority, new-grad -> `deferUntil`, defense when excluded) |
| `node cs-filter.js` (`--write`, `--restore-report`, `--test "<title>"`) | field filter from `targetRoles` + `role-presets.json`; KEEP beats KILL |
| `node term-check.js <url>` / `--queue N` (`--write`) | wrong-term check from posting HTML (cheap; blind on JS-rendered boards) |
| `node screen.js <url>` / `--queue N` (`--write`) | renders live postings: term + fit (degree level, citizenship, clearance, graduation window, dead). Human-review its PASS list |
| `node preflight.js <url>` / `node preflight-all.js [status]` (`--json`) | live safety gate on one / all queued postings |
| `node queue-rank.js` (`--write`) | priority buckets (1 big tech, 2 scale-up, 2.5 big non-tech, 3 rest, 4 deprioritised kinds, 5 excluded) and FOCUS tiers |
| `node limits.js` (`--write`) | per-company application caps from `application-limits.json` (verbatim quotes): full window caps set `deferUntil` |
| `node defense.js` | report rows matching the defense-contractor list (used when `preferences.excludeDefenseContractors`) |
| `vetted.js` (module) | one definition of "a person already decided this row" - every automated writer skips vetted rows |
| `park-guard.js` (module) | mark.js / followup.js refuse a note claiming an answer is missing from profile.json without `profile-search: "<term>" -> none` |

## 4. Applying - one row at a time

| command / file | use |
|---|---|
| `autoapply/.jd/<ats>-<req>.txt` | save the JD here at apply time (one read-only evaluate); applied-copy.js reads them |
| `node resume-for.js <url> --jd <file>` (`--coop`, `--no-jd "<why>"`, `--title "..."`) | builds the tailored PDF, records `resumeVariant`, prints the path to attach. `--jd` is mandatory |
| `node mark.js <url> <status> ["notes"]` | the ONLY way to change a row's status (`new opened submitted skipped dead duplicate rejected`), by URL. Notes are prepended, never overwritten. A non-duplicate status moves every live row in the URL group - check the group |
| `node followup.js` / `set` / `replace` / `clear` | per-row follow-ups (`offer interview assessment action ack rejected`), `due=`, `dueType=deadline\|reminder`, `dueTime="HH:MM TZ"`. `set` keeps the previous note; `replace` drops it |
| `node creds.js find <q>` / `list` / `add` / `get` / `backup` | portal logins in gitignored `credentials.json`. `find`/`list` mask secrets; `get` prints one in clear - avoid in transcripts. Record BEFORE creating an account |
| `node cred-relay.js` | localhost-only, token-gated relay so fillers fetch a password without it ever appearing on screen; exits after 4 h |
| `node creds-transfer.js encrypt\|decrypt` | move credentials between your machines encrypted (passphrase typed by you) |
| `greenhouse-fill.js` | RESOLVE_LABELS / PICK / VERIFY snippets for Greenhouse react-select |
| `workday-fill.js` | generic Workday step helpers (prompt search: type, ENTER, pick `promptLeafNode`) |
| `fill-lib.js` | `typeInto`, `comboSelect` - real-keystroke helpers |
| `local-date.js` | `localDate()`, `addDays()`, `daysUntil()` in the user's timezone - never `toISOString().slice(0,10)` |
| `paths.js`, `candidate.js` | where files live; who the user is (from profile.json) |

### Fillers (`fillers/*.js` -> `.playwright-mcp/<name>.js` via `node fillers/build.js`)

Run with `browser_run_code_unsafe`, `filename: ".playwright-mcp/<name>.js"`. Read the
header of each for its config object.

| filler | does |
|---|---|
| `wd-signin-relay.js`, `wd-create-relay.js` | Workday sign-in / create account via the cred relay (`window.__CRED`) |
| `wd-step1.js` | Workday My Information (contact, address, phone, neutral How-Did-You-Hear); never clicks Next |
| `wd-work-history.js` | every role from `profile.experience` into Work Experience, read back |
| `wd-step2-edu.js` | one Education entry, resume upload (per-req variant; co-op mode), LinkedIn |
| `wd-langs-skills.js` | optional sections: languages + proficiency, skills, websites. Idempotent |
| `wd-inventory.js` | READ-ONLY dump of the current Workday step |
| `wd-next.js` | Save and Continue, then inventory the new step |
| `wd-next-inv.js` | Next (refuses on Review), then inventory with every option list |
| `wd-eeo.js` | Voluntary Disclosures from `voluntaryDisclosures` (whole-text matching) + terms |
| `wd-cc305.js` | Self Identify (CC-305 disability form) |
| `wd-review-audit.js` | READ-ONLY audit of the Review step against the answer key |
| `wd-submit.js` | Review -> Submit, only on Review with the expected facts present |
| `gh-generic.js`, `gh-submit.js` | Greenhouse: config-driven, label-resolved fill (`window.__GH`), never submits; then submit |
| `ashby-inventory.js`, `ashby-submit.js` | Ashby: read-only inventory (fields, required, options, captcha, deadline); submit + confirm |
| `ms-eightfold.js` | Microsoft Eightfold apply form after the resume upload (wipe, work auth, questions) |
| `ohcm-experience.js` | Oracle HCM: add every role from `profile.experience` (fills each role's location when the form asks) |
| `sf-create-relay.js`, `sf-signin-relay.js` | SuccessFactors create account / sign in via the relay |
| `sr-page1-city.js`, `sr-experience.js` | SmartRecruiters page 1 (city combobox variant), every role |
| `ukg-signup-relay.js` | UKG/UltiPro Auth0 sign-up / log-in via the relay |
| `avature-signin-relay.js` | Avature sign-in via the relay |
| `ibm-signin-relay.js` | IBMid sign-in via the relay |
| `vet-batch.js` | bulk live-vet (`window.__VET = [urls]`): follows aggregators, reads Workday CXS, returns title, location, posted, canApply and the eligibility lines of each JD |
| `gmail-bulk.js` | Gmail web-UI bulk archive/delete (`page.context().__GM = {q, action}`), exact-match mode only, `dry` first |

## 5. After applying

| command | use |
|---|---|
| `node portals.js` (`--only a,b`, `--headful`) | sign into every recorded Workday portal, read statuses + awaiting tasks from Candidate Home's API -> `portal-status.json` (~10 min for 40). Other portals are read in the browser |
| `node portals.js --crosscheck` | no browser: every portal application vs its state.json row |
| `node healthcheck.js` (`--no-git`) | scheduled tasks, scan gaps, resume-from-hibernate trigger, portal/credential coverage, disk, git -> `health.json` |
| `node tiers.js` (`--actions`, `--table`) | which offer to take: six weighted sub-scores (return offer, career, brand, comp, fit, stability) from `company-scores.json` + the follow-up action list |
| `node funnel.js` | application-funnel Sankey (`funnel.html`) from state.json + `funnel-stages.json`; lists rows whose notes mention a later stage but are not recorded there |
| `node serve.js` | dashboard on http://localhost:7777 |
| `node clean.js` (`--write`, `--archive-days N`) | prune regenerable debris (snapshots, logs, old inbox archives). Dry run by default; never touches credentials, secrets or `.playwright-mcp/*.js` |
| `node pii-scan.js` (`--staged`, paths) | refuse to commit anything matching `pii-denylist.txt` |

## 6. Resume

| command | use |
|---|---|
| `node resume/convert-to-pdf.js` | your resume HTML -> PDF (Letter, one page) |
| `node resume/tailor/tailor.js --list` / `--audit` / `--title "..." [--jd f]` / `--all` / `--check-tier2 <file>` | role families, dead-keyword audit, build one variant, rebuild all, gate a rephrased tier-2 variant. Every build proves the output is a permutation of your resume and exactly one page |
| `resume/tailor/profiles.json` | role families: title regex + keywords that already appear in your resume |

## 7. Data and config files

| file | holds |
|---|---|
| `state.json` | every row. Change only via mark.js / followup.js / ingest |
| `profile.json` | every answer; `learnedAnswers`, `voiceProfile`, `neverAutoAnswer`, `openQuestionsForUser` |
| `credentials.json` | logins (gitignored) |
| `role-presets.json`, `sources.json`, `companies.json` | field scope, feeds, boards |
| `application-limits.json` | verbatim per-company caps |
| `known-outages.json`, `health.json` | acknowledged alarms (with causes); last health verdict |
| `portal-status.json`, `scan-status.json`, `priority.json`, `listings.json` | generated |
| `funnel-stages.json`, `company-scores.json` | hand-kept inputs to funnel.js / tiers.js (from the `.example.json` files) |

## 8. Scheduled tasks

| file | use |
|---|---|
| `run-monitor.ps1` | Windows wrapper: `node scan.js`, logs `monitor.log`, warns if a scanner wrote state.json |
| `run-healthcheck.ps1` | Windows wrapper for healthcheck.js (every 6 h) |
| `run-hidden.vbs` | launches a .ps1 with no visible window |
| `reenable-tasks.ps1` | one-shot re-enable after a pause (pause before proctored tests) |
| `enable-autologon.ps1` | Windows auto-logon so tasks survive an unattended reboot (elevated; optional) |

Setup for Windows, macOS and Linux: [SETUP.md](SETUP.md) section 8.
