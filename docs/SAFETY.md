# SAFETY - truthfulness, captchas, assessments, credentials, privacy

The kit applies in your name. These are the lines it does not cross, and why.

## 1. Every answer must be true

- Every value typed into a form comes from `autoapply/profile.json`, which you
  confirmed. Anything not in it is ASKED once and recorded - never guessed.
- A recorded answer is used as recorded. The agent does not re-derive it from an
  employer's industry or from what a regulation "seems to want"; if it thinks a
  recorded answer is wrong, it asks you.
- Before writing "not in profile.json" on a row, the agent must search the file and
  record the search (`profile-search: "<term>" -> none`). `park-guard.js` refuses the
  note otherwise.
- **Never claimed:** a referral, a relationship, a status, a certification, a skill
  or a work authorization you do not have. How-Did-You-Hear never says Referral,
  Recruiter or an event you did not attend.
- **Legal name only** in name fields; a preferred name only if you set one on purpose
  (preferred names leak into background-check and test-center systems that compare
  against your ID).
- **Resume tailoring cannot invent.** Tier 0/1 variants are proven to be a
  permutation of your own resume; tier 2 rephrasing is gated so every number and
  technical term already exists in your resume or profile.
- **Essays** are written in your voice from real material, recorded verbatim in
  `learnedAnswers.writtenEssays`, and shown to you. They never mention that
  applications are automated. Forms that say "complete without AI" are yours.
- **Parser picks are claims.** Skills, jobs and dates a resume parser fills in are
  removed or corrected, never accepted as-is.
- **Full audit before every submit.** The whole form or review page is dumped and
  checked against the answer key; anything unexpected stops the submit. You can ask
  to see any audit.

## 2. Captchas, bot checks and assessments are yours

- The agent never solves, bypasses or outsources a captcha (reCAPTCHA checkbox,
  hCaptcha, Cloudflare Turnstile, iCIMS login captchas). It fills and saves what it
  can, writes the answer key on the row, and lists it as a captcha sitting for you.
- Sites that block automated browsers (they return errors such as HTTP 412 even
  after a human solves the captcha) get an answer sheet; you apply in your own browser.
- The agent never starts, takes or assists with an assessment, coding test, video
  interview or questionnaire that measures you. It records the real deadline (with the
  hour, in your timezone) and the latest start time, and tells you.
- It never "checks" whether a test is open by starting it - many tests consume your
  only attempt on start.

## 3. Things that commit you to something

Parked for you, with the verbatim question, even when no captcha is involved:
statements of personal or religious belief; financial or lifestyle commitments
(unpaid relocation, housing at your own cost, unusual hours or pay you have not
approved); agreements, NDAs and offer acceptances; anything requiring an SSN (and
voluntary SSN-gated tax-credit screens are skipped entirely - they do not affect the
application); document uploads you have not provided (transcripts, licences,
immunization records).

Emails to recruiters are sent only with your OK.

## 4. Credentials

- Passwords live only in `autoapply/credentials.json` - gitignored, on your machine.
  They are recorded the moment an account is created (before, where possible), so a
  reset is rarely needed.
- **Passwords never appear on screen or in the transcript.** Sign-ins go through
  `cred-relay.js`: a localhost-only, token-gated relay that the browser fillers read
  from directly. Browser snapshots print password-field values, so the agent takes no
  snapshot while a password is in a field. If a password is ever shown, it is rotated.
- New passwords are generated and stored in one step without being printed.
- `node creds.js backup` copies the store outside the repo; `creds-transfer.js`
  moves it between your machines encrypted with a passphrase you type. Never send
  credentials by git, email or chat.
- Personal accounts (Apple ID, Amazon, Google) are never reset by the agent.

## 5. Privacy

- Everything about you is in gitignored files: `profile.json`, `state.json`,
  `credentials.json`, the worklists, scan results, saved job descriptions, your resume
  and tailored outputs, built fillers (`.playwright-mcp/`), and `pii-denylist.txt`.
- `node autoapply/pii-scan.js --staged` fails a commit that contains any term in your
  `pii-denylist.txt` (name variants, email, phone, address, school, employers,
  handles). Run it before every commit; add new terms as they come up.
- If you keep your own history in git, use a **private** repository, and only then
  set `AUTOAPPLY_GIT_SYNC=1`. Never push your data to a public fork.
- The Gmail connector gives the agent read access to your mail for this purpose; it
  reads job-related threads, records only what matters on each application, and does
  not paste codes or personal content into notes.
- Nothing about you is sent to any service other than the job sites you apply to,
  your Gmail, and Claude itself.

## 6. Respect the sites

- You are responsible for every submission and for following each site's terms.
  Some employers prohibit automated applications; when a site says so, apply by hand.
- Application caps that companies publish (`application-limits.json`) are honoured;
  withdrawals are used only where they provably free a slot, only with your OK, and
  never on an application with a test or interview in flight.
- Scans read public job-board APIs at a modest rate, twice a day by default.
- Pause scheduled scans before a proctored test - a window popping up mid-test can
  trip anti-cheat software.

## 7. When something goes wrong

Say so. The agent records the failure and the rule that prevents it in `CLAUDE.md`,
the handoff or memory in the same session, fixes the class of problem rather than the
single case, and tells you exactly what changed. A locked, already-submitted
application with a wrong answer is listed for you with what was wrong, so you can
decide whether to contact the company or withdraw.
