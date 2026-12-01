# HOW IT WORKS

The pipeline, end to end. Commands run from `autoapply/` unless shown otherwise.

```
 sources.json / companies.json
          |
   DISCOVER  scan.js  (discover.js, repos.js, monitor.js, bigtech.js)
          |                         one file per scanner run
          v
   inbox/*.json  ----------------->  INGEST  ingest.js  (url-first dedupe, archive)
                                          |
                                          v
                                    state.json  (one row per posting)
                                          |
   FILTER   triage.js  cs-filter.js  term-check.js  screen.js  dedupe.js
            resolve-aggregators.js  limits.js  defense.js  applied-copy.js
                                          |
   RANK     queue-rank.js  (FOCUS tiers)  ->  priority on each row
                                          |
   APPLY    Claude + Playwright MCP: vet -> save JD -> resume-for.js -> fillers
            -> full audit -> submit -> mark.js
                                          |
   TRACK    Gmail sweeps -> followup.js ; portals.js ; adjacent.js
                                          |
   REPORT   next.js -> NEXT.md   deadlines.js -> DEADLINES.md   audit.js
            SESSION-HANDOFF.md / FINISH-LIST.md (hand-kept)
```

## 1. Discovery

`scan.js` is the scheduled entry point. It runs every enabled source in
`sources.json` and writes each scanner's results to `inbox/<stamp>-<source>.json`,
then ingests them. It writes `scan-status.json` per run and exits 1 with
`!! SCAN FAILED` if any scanner crashed - an empty result is never silently "0 rows".

| Scanner | Reads | Notes |
|---|---|---|
| `discover.js` | Public JSON boards of the companies in `companies.json` (Greenhouse, Lever, Ashby, SmartRecruiters, Workday CXS) | Pages Workday boards fully; prints `FAILED BOARDS:` on stderr |
| `repos.js` | Community GitHub README tables of internship listings | Tech-focused (see FIELD-CONFIG.md). Handles the `↳` "same company as above" cells |
| `monitor.js` | Community repos that publish a `listings.json` | Closes rows only from feeds that fetched and no longer list them |
| `bigtech.js` | Big-company career APIs (Microsoft, Amazon, IBM, NVIDIA and others); prints hand-check URLs for sites with no API | `--json` for scan.js, `--merge` to add rows |
| `adjacent.js` | The REST of a company's board after you applied there | `--submitted --merge` sweeps every company already applied to |
| `bulk-probe.js`, `probe-slug.js` | Which ATS a company uses / which boards have intern reqs | To grow `companies.json` |

`watch.js` runs the whole cycle in order (monitor -> discover -> bigtech -> dedupe
-> term-check -> triage -> `priority.json` + urgent banner) read-only, or with
`--write` to persist.

Hand-found rows (a LinkedIn alert, a career-fair list): never write state.json by
hand. `require('./inbox.js').drop(source, rows, stamp)` then `node ingest.js --no-git`.
Every row needs a `key` (company, a pipe, a title slug) and `status:'new'`; a keyless
row is DROPPED and ingest prints `!! DROPPED`.

## 2. Ingest and state.json

`ingest.js` folds `inbox/*.json` into `state.json` and archives each file. It
checks the URL first, then the key; a same-host collision with a different job id
gets `key|<jobid>` so two reqs with the same title are both kept. Ingest is
idempotent. With `AUTOAPPLY_GIT_SYNC=1` it also pulls/commits/pushes.

`state.json` = `{ lastRun, runs, items: { <key>: row }, actions, lastIngest }`.
A row:

| Field | Meaning |
|---|---|
| `key`, `url`, `atsUrl` | identity; `atsUrl` is the employer's own ATS link when the row came via an aggregator |
| `company`, `title`, `location(s)`, `source`, `firstSeen`, `datePosted` | what was found |
| `status` | lifecycle, below |
| `statusChanged` | local date of the last status change |
| `notes` | the history: verbatim eligibility quotes, answer keys, `SUBMITTED <date> <time>`, `resume=<variant>`, audits. Newest first; never overwritten |
| `followUp` | `{ kind, on, note, due, dueType, dueTime }` - what came back from the company |
| `priority` | queue-rank bucket |
| `resumeVariant`, `resumeTier0Reason` | which resume went out |
| `deferUntil` | hidden from the queue until this date (application caps, new-grad reqs) |
| `termChecked`, `aggregatorGone`, `limitParked` | filter bookkeeping |

**Statuses** (only `mark.js` changes them):

| status | meaning |
|---|---|
| `new` | in the queue, not touched |
| `opened` | work started or parked (captcha, a question for the user) - the note says why and holds the answer key |
| `submitted` | confirmed submitted on the page or portal |
| `skipped` | out of scope; the note says why (verbatim quote) |
| `dead` | posting closed - proven, not assumed |
| `duplicate` | another row is the same job (needs the exact url; never demotes a group's only live row) |
| `rejected` | the company said no |

**Follow-up kinds** (`followup.js`): `offer`, `interview`, `assessment`, `action`,
`ack`, `rejected`. `dueType` is `deadline` (company-imposed, can be missed) or
`reminder` (this system's nudge). `dueTime` is `HH:MM TZ`.

## 3. Filters and screens

All have a report-only default and `--write`. Writers prepend their reason to the
note and never auto-skip a row with a `manual` source or a follow-up.

| Script | Drops / flags |
|---|---|
| `dedupe.js` | Same job under several URLs (normalised URL + `atsUrl`; Workday collapses to tenant + req id; ATS id params such as `gh_jid`, `token`, `career_job_req_id`, `rid`, `opportunityId`) |
| `resolve-aggregators.js` | Follows aggregator links/shortlinks to the employer ATS URL, stores `atsUrl`, flags `aggregatorGone` |
| `triage.js` | Out-of-scope titles and companies (seniority, new-grad -> `deferUntil`, defense when excluded, location) |
| `cs-filter.js` | Titles outside your field: KEEP patterns from `targetRoles` + `role-presets.json` beat KILL patterns. `--restore-report` lists past skips today's rules would keep |
| `term-check.js` | Wrong term from the posting HTML (cheap; blind on JS-rendered boards) |
| `screen.js` | Renders the live posting headless: term + fit (degree level, citizenship, clearance, graduation window, dead). Human-review its PASS list |
| `preflight.js` / `preflight-all.js` | Live safety gate on one / all queued postings |
| `limits.js` | Companies that cap applications (`application-limits.json`, verbatim quotes): a FULL window cap sets `deferUntil`; only `action:'park'` parks |
| `defense.js` | Defense-contractor list, applied when `preferences.excludeDefenseContractors` |
| `applied-copy.js` | "Is this a job already applied to under a new id?" - JD sentence overlap vs `.jd/` and title matching. Used by bigtech.js and queue-rank.js |

Eligibility is read from `profile.json` through `candidate.js`: target term,
graduation date (and co-op date), work authorization (citizenship / clearance /
sponsorship), field presets, timezone.

## 4. Ranking - FOCUS tiers

`queue-rank.js` buckets every company: 1 big tech, 2 scale-up, 2.5 big non-tech,
3 everything else, 4 trading / deprioritised kinds. With `preferences.focusTiers`
on (default):

| tier | rows | rule |
|---|---|---|
| 0 FOCUS | buckets 1 and 2.5 | apply, after the usual live/term/eligibility check |
| 1 CANDIDATE | buckets 2/3 first seen <= 14 days ago | apply only after the posting shows a structured intern program at an established company - write `program-check: <evidence>` in the note |
| 2 OUT | the rest | never listed; only if the user names the row or company |

Within a tier: rows first seen 60+ days ago sink; copies of applied jobs, non-US
and off-term rows sink to the end of their bucket; then newest first and closest
role first. Why: long-tail batches return far fewer next steps than big companies.

## 5. The apply loop

What Claude does for each row (full rules in `CLAUDE.md`, per-site detail in
`ATS-PLAYBOOK.md`):

1. **Vet live**: title, country (header line), term, graduation window, degree
   level, citizenship/clearance, pay vs `relocationRule`, caps, defense, already
   applied. Many at once: `vet-batch.js`. Out -> `mark.js <url> skipped "<verbatim quote>"`.
2. **Save the JD** to `.jd/<ats>-<req>.txt` with one read-only evaluate, BEFORE
   opening the form.
3. **Tailor**: `node resume-for.js <url> --jd .jd/<file>` (add `--coop` for a co-op
   term). Attach the path it prints.
4. **Captcha check**: one read-only look for a real captcha. Found -> answer key on
   the row, FINISH-LIST "Captcha / bot-check sittings", next row.
5. **Inventory** every field and section; decide every answer from profile.json.
   Anything profile.json cannot answer truthfully: ask once (or park with the
   answer key and verbatim question).
6. **Fill** with real-input tools or a built filler (`.playwright-mcp/<name>.js`).
7. **Verify** once (rendered values), then **full audit** of the whole form/review.
8. **Submit** once; confirm on the page, portal or by the ack email.
9. **Record**: `mark.js <url> submitted "SUBMITTED <date> <time> <tz> | resume=<variant> | audited: ..."`.
   New account? `creds.js add` happened BEFORE the account was created.
10. **Post-submit**: verification links, required post-submit forms (Meta), WOTC
    screens answerable from profile (SSN ones skipped).
11. Next row. "Keep applying until I stop you" means no stopping to summarise.

## 6. Tracking

- **Gmail sweeps** (`docs/GMAIL.md`): last 14 days, every tab, every message in every
  thread, matched to rows. Assessment invite -> open the portal, read ITS expiry ->
  `followup.js set <url> assessment "<note>" due=... dueType=deadline dueTime=...`.
  Rejection -> `mark.js <url> rejected` + `followup.js set <url> rejected`.
  Interview -> `followup.js set <url> interview ...` with every part of the invite.
- **Portals**: `portals.js` signs into every Workday tenant with a recorded login and
  reads each application's status and awaiting tasks from Candidate Home's API into
  `portal-status.json`; `--crosscheck` compares that with state.json (no browser).
  Other portals (Oracle HCM, Eightfold, IBM, Meta, Google) are read in the browser.
- **Health**: `healthcheck.js` - scheduled tasks enabled and recently successful,
  scan gaps, portal/credential coverage, disk, git (when sync is on) -> `health.json`.
- **Funnel**: `funnel.js` draws applied -> no response / rejected / test / screen /
  interview / offer from `funnel-stages.json`.
- **Offers**: `tiers.js` scores companies on six axes when deciding between offers.

## 7. Reporting and handoff

| File | Made by | Holds |
|---|---|---|
| `NEXT.md` | `next.js` | missed company deadlines; slipped reminders (nothing lost); due within 7 days; only the user can do these; infrastructure failing; portals with an application but no login; later |
| `DEADLINES.md` | `deadlines.js` | only dates that can be MISSED, with the hour (or "START OF DAY (hour unknown)") and how each was verified |
| `audit.js` output | `audit.js` | started-never-finished, stale opens, submitted with no ack, account ATS without a login, assessments without a deadline, unverified terms, decisions without a reason, stale reminders, missing resumeVariant, parks hidden on skipped rows, parks profile.json now answers, jobs with no live row, poisoned skips, submitted rows still carrying a park, fillers still choosing a retired answer |
| `SESSION-HANDOFF.md` | the session, by hand | what this session learned: vetted next-queue, ruled-out traps, gotchas, withdrawn alarms |
| `FINISH-LIST.md` | the session, by hand | half-done applications worth finishing, ranked, with the user-minutes each needs |

The rule that makes this work: **context is not storage**. A session that ends
without updating these files has lost its work, however good the work was.

## 8. Dashboard

`node serve.js` -> http://localhost:7777: the queue and every row's follow-up badge.
Read-mostly; state changes still go through `mark.js` / `followup.js`.
