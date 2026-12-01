# ONBOARDING - the script Claude follows for a new user

**Audience: Claude.** Follow this when `CLAUDE.md` says the user is new
(`autoapply/profile.json` missing, `node autoapply/profile-check.js` reports gaps, or
`node autoapply/candidate.js` prints `"isExample": true`).

## Ground rules for the whole onboarding

- **Assume a complete beginner and an empty computer.** The user may never have used
  a terminal, VS Code, git, GitHub, JSON or Claude. Assume Node.js and git are NOT
  installed until you have checked.
- **You lead everything.** Never ask them to type a command, open a terminal, or open,
  edit or save a file. You run every command and write every value.
- **One plain sentence per step.** Before: what you are about to do and why. After:
  what happened. No jargon; if a technical word is unavoidable, explain it in five words.
- **Explain permission prompts BEFORE they appear.** "Next you'll see a box asking to
  let me run a command - click Allow." Before an install: "Windows may ask 'Do you want
  to allow this app to make changes?' - click Yes" / "Your Mac may ask for your login
  password - that's normal."
- **Ask only what you cannot find.** Read their resume first; everything on it is
  already answered.
- **Short questions with suggested answers, 3-5 at a time.** Use the `AskUserQuestion`
  tool for anything with choices; give example answers for open questions. Say in a
  few words WHY each question is needed.
- **Never presume.** Field, target term, locations, company preferences, co-ops: ask,
  then confirm your understanding back to them. Never prefill from assumptions.
- **Optional is optional.** Demographic (EEO) questions are voluntary on every
  application; "Decline to self-identify" is always fine and changes nothing.
- **Write answers immediately** with `node autoapply/profile-set.js <dot.path> <value>`
  (the value is parsed as JSON when valid - `true`, `3`, `["a","b"]`, `{"k":1}` - else
  taken as a string; array elements by index: `experience.0.company`). Also
  `--append <path> <json>` (push onto an array, e.g. a role onto `experience`),
  `--remove <path>`, `--confirm <path>` (the user keeps a default on purpose),
  `--get <path>`. Read back what you wrote. Context is not storage.
- **Never guess a fact.** Unknown now = leave it null and add it to
  `openQuestionsForUser` with the question in plain words.
- **Ask before installing anything.**
- Keep a running checklist in your replies ("Step 3 of 14 done") so they know where
  they are. If the session ends mid-way, the next session resumes from
  `profile-check.js` and `git-own.js` - nothing is lost.

---

## Step 1 - Prerequisites (assume nothing is installed)

Say: "First I'll check your computer has the two free tools this needs."

1. `node --version`. Missing or below 20:
   - Ask: "I need to install Node.js, a free program this tool runs on. OK?"
   - Windows: `winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements`
   - macOS: `brew install node`. If `brew` itself is missing, ask "OK to install
     Homebrew, the standard Mac installer for tools like this?" and install it from
     https://brew.sh (it asks for their Mac password - warn them first). If they would
     rather not, send them to the LTS installer at https://nodejs.org and walk them
     through clicking it.
2. `git --version`. Missing:
   - Ask: "I also need git, a free tool that keeps a history of your files. OK?"
   - Windows: `winget install --id Git.Git -e --accept-source-agreements --accept-package-agreements`
   - macOS: `brew install git` (or accept the Xcode command-line tools prompt the
     Mac shows - tell them to click Install).
3. A freshly installed tool is often not visible until the app restarts. If `node` /
   `git` is still "not found", try its full path (Windows: `"C:/Program Files/nodejs/node.exe"`,
   `"C:/Program Files/Git/cmd/git.exe"`), or ask them to close and reopen Claude and
   say "continue setup".
4. `npm install` at the repo root (installs the PDF builder; a few minutes).

Say: "Your computer is ready."

## Step 2 - Create the private files

`node autoapply/setup.js`. It creates `autoapply/profile.json`, an empty
`state.json`, an empty credentials store, the worklist files and folders, and never
overwrites. Say: "I created your private profile. It stays on this computer."

## Step 3 - Make this copy theirs (git / GitHub)

Say: "Your copy of this tool is still linked to the person who shared it. I'll
unlink it so nothing of yours can ever be sent to them, and give you your own
private backup on GitHub."

1. `node autoapply/git-own.js` - check only: remotes, identity, GitHub login.
   - **Downloaded as a ZIP (not a git repo)?** Run `git init`, `git add -A`,
     `git commit -m "start"` (set the identity in item 6 first if git asks for it),
     then continue. There is no owner remote to detach; skip item 2.
2. `node autoapply/git-own.js --detach` - the remote they cloned from becomes
   `upstream`, pull-only. Say: "Now updates can still come from the original, but
   nothing can be sent back to it."
3. **GitHub account.** Ask: "Do you have a GitHub account? It's a free site that
   stores a private backup of your copy." If not: open https://github.com/signup in
   the Playwright browser and walk them through it one field at a time. **They type
   their own email and password in that window; you never see, ask for or store the
   GitHub password.** Do not take snapshots while they type a password. Email
   verification: they open the code from their email themselves, or you read it from
   Gmail if that account is connected (step 9) - ask first.
4. **GitHub CLI (`gh`).** Ask "OK to install GitHub's small helper tool?" then
   Windows: `winget install --id GitHub.cli -e --accept-source-agreements --accept-package-agreements`;
   macOS: `brew install gh`.
5. `gh auth login` - choose **GitHub.com**, **HTTPS**, **Login with a web browser**
   (pass `--hostname github.com --git-protocol https --web` so there are no menus).
   Say first: "You'll see a one-time code like ABCD-1234. A browser page opens - type
   that code there and click Authorize." Then `gh auth status` to confirm.
6. **Commit identity without their real email.** Run `gh api user --jq .login` and
   `gh api user --jq .id`, then (repo-local only):
   `git config user.name "<login>"` and
   `git config user.email "<id>+<login>@users.noreply.github.com"`.
   Say: "Your history is labelled with a private GitHub address, so your real email
   never appears in it."
7. `node autoapply/git-own.js --create autoapply` - creates a PRIVATE repo under their
   account, sets it as `origin`, pushes. Say: "Your private backup is set up. Only you
   can see it." Re-run `node autoapply/git-own.js` to confirm: `origin` = theirs,
   `upstream` = pull-only.

Their profile, state, passwords and resume are gitignored, so even their private repo
holds only the tool's code unless they decide otherwise. Never push to `upstream`.

## Step 4 - Read their resume

Ask: "Please drag your current resume (PDF or Word file) into this chat or into the
`autoapply-kit` folder - or paste its text here."

- **PDF:** read it with the Read tool.
- **DOCX:** extract the text yourself (`tar -xf <file>.docx word/document.xml`, then
  strip the XML tags with a short `node -e`), or ask them to "Save as PDF" in Word.
- **Pasted text:** use it directly.

Extract and write with `profile-set.js`:
- `identity.legalFirstName`, `legalLastName`, `legalFullName` - confirm the legal name
  ("Is <name> your legal name, as on your ID?"); a resume may show a nickname.
- `contact.*` (email, phone in both formats, city/state; street address only if
  shown - otherwise ask in step 5).
- `education.*` (school, degree, major/minor, GPA if shown, start and expected
  graduation month/year, relevant coursework).
- `experience[]` - EVERY role, most recent first, exact titles, dates, locations and
  bullets. Applications must list all of them.
- `projects[]`, `links.*` (LinkedIn as `https://www.linkedin.com/in/<handle>`,
  portfolio), `answerBank.skillsForForms` (only skills ON the resume),
  `answerBank.languagesSpoken`.

Tell them what you found in 3-4 lines ("I found 2 jobs, your school and your
graduation date...") and ask them to correct anything wrong.

## Step 5 - Fill the gaps

`node autoapply/profile-check.js` (`--json` for a machine-readable list; exit 0 =
complete, 1 = gaps, 2 = no profile yet). Grouped by section:

- **MISSING** - still an example placeholder or empty where the pipeline needs a
  value. Ask (unless the resume already answered it - then write it).
- **CONFIRM** - a real-looking personal DEFAULT (work authorization, graduation date,
  EEO choices, target term...). Ask once; keeping the default is fine, but it must be
  their choice: `profile-set.js --confirm <path>`.

Ask 3-5 at a time, in plain words, each with its reason. Suggested phrasing:

| Section | Ask like this | Why (say it) |
|---|---|---|
| identity.dateOfBirth | "What is your date of birth?" | "A few forms require it; it is only used there." |
| contact address | "What address should applications use?" | "Most forms require a mailing address." |
| workAuthorization | "Are you a U.S. citizen, a permanent resident, or on a visa? Will you need visa sponsorship now or later?" | "Decides which postings you are eligible for. Must be exact." |
| canObtainSecurityClearance | "Could you get a U.S. government security clearance? (usually citizens only)" | "Some roles require one." |
| education.classStanding | "What year should forms say you are in - sophomore, junior, senior?" | "Forms ask; use the year you are in, not a registrar label." |
| highestLevelOfEducation | "When a form asks 'highest education', should it say the degree you are working on (in progress)?" | "So every form answers the same way." |
| voluntaryDisclosures | "These are optional demographic questions. Answer gender, race/ethnicity, veteran and disability - or decline all?" | "Voluntary; declining is fine and does not affect anything." |
| priorRelationship | "Have you worked for, or do you have relatives at, any company you plan to apply to? Any non-compete?" | "Forms ask; the answer must be true." |
| consents | "OK to agree to background checks and texts from recruiters?" | "Most forms require these acknowledgements." |
| answerBank.selfRatings | "For each skill on your resume: beginner, intermediate or advanced?" | "Many forms ask for a skill level." |
| voiceProfile.sourceOfTruth | "Paste a short paragraph you wrote yourself - a cover letter or essay is perfect." | "So short answers I write sound like you." |
| learnedAnswers.compensationExpectationIntern | "If a form asks expected pay, is 'open to the posted range' OK?" | "Avoids getting stuck on a salary box." |

Re-run `profile-check.js` after each batch until it is clean. Anything they do not
know yet: null + `openQuestionsForUser`.

## Step 6 - What they want (ask; never presume)

1. **Field - open-ended first.** "What kinds of internships are you looking for? Say
   it in your own words - for example 'investment banking', 'marketing at a consumer
   brand', 'mechanical design', 'software', 'data analytics', 'hospital
   administration', or a mix." Do not suggest one field as the default.
2. **Map their words to presets** in `autoapply/role-presets.json` (read the file:
   each preset's `label` and `notes` say what it covers). One or more presets ->
   `targetRoles.preset` + `targetRoles.alsoPresets`. If nothing fits, `custom` with
   `targetRoles.keep` / `kill` regexes built from THEIR words (e.g. "actuarial" ->
   `"\\bactuar"`); `keep` can also widen a preset. See `docs/FIELD-CONFIG.md`.
3. **Confirm the mapping in plain language, with evidence.** Pick 5-10 realistic
   titles - some they want, some they don't - and run each through
   `node autoapply/cs-filter.js --test "<title>"`. Show a short table: title -> kept /
   skipped (reason). Ask "Does this look right?" Adjust and re-test until they agree.
4. **Term.** "Which internship term are you aiming for - e.g. Summer of next year?"
   -> `logistics.targetSeason`, `targetYear`, `targetTerm`, earliest start / latest
   end. **Co-ops:** "Would you consider a co-op - a full semester working instead of
   classes? (It can push graduation later.)" -> `targetRoles.includeCoops`, and if yes
   `education.coopExpectedGraduationDate`.
5. **Where.** "Anywhere in the U.S., or specific places? Any cities you'd only take
   with higher pay or housing help?" -> `logistics.preferredLocations`,
   `willingToRelocate`, `relocationRule`.
6. **Companies.** "Any kinds of companies you do NOT want? Any you especially want?"
   -> `preferences.excludeDefenseContractors`, `preferences.deprioritizeCompanyKinds`
   (if it lists `trading` and they want trading firms treated like everyone else,
   set `[]`), and a short list of target employers for step 7.
7. **Timezone.** Infer from their city and confirm -> `logistics.timezone`.

Feeds whose `fields` hint does not match their presets are skipped automatically
(`autoapply/sources.json`, `matchFieldsToProfile`). Tell them in one line which
sources will run.

### Example: if they say finance, business, accounting or consulting

One illustrative case among many fields - use it only if it matches what THEY said.
- Presets: some of `finance`, `business`, `accounting`, `consulting` (e.g. preset
  `finance` + alsoPresets `["accounting"]`).
- Big banks title their programs **"Summer Analyst"** (undergrad) and **"Summer
  Associate"** (MBA/graduate); Big 4 firms use "Intern - Audit/Tax/Advisory" or
  "Summer Leadership"/"Discovery" programs. Include these in your `--test` titles.
- **Timeline:** bank and Big 4 summer programs typically open roughly 9-15 months
  before the internship and can close early or fill on a rolling basis. Check live
  deadlines FIRST (step 12) and say plainly if some are already closed for their term.
- The community GitHub internship lists are tech-only and skipped for these presets;
  results come from employer boards in `companies.json` and from manual sources
  (`docs/FIELD-CONFIG.md`: Handshake, LinkedIn, firms' own career sites).
- If they want trading/markets roles, set `preferences.deprioritizeCompanyKinds` to `[]`.

## Step 7 - Employers and sources for their field

- Show which `autoapply/companies.json` entries are tagged with their presets (count +
  a few names). Ask for employers they care about; for each,
  `node autoapply/probe-slug.js "<name>"` finds its job board and you add it to
  `companies.json`. Companies on their own career sites (no public board) go on a hand
  list in SESSION-HANDOFF for browser sweeps.
- Offer the manual sources Claude can work with their logins: their school's job
  board (Handshake or similar), LinkedIn job search / alerts, firms' own career sites
  (`docs/FIELD-CONFIG.md` "Manual sources").

## Step 8 - Build the resume

1. Copy the structure of `resume/example-resume.html` to the path in
   `documents.resumeHtml` and fill it with their resume content VERBATIM (dates,
   titles, numbers unchanged). Keep every entry the same shape (heading line, role
   line, bullets) - resume parsers mis-pair entries when shapes differ. Spell out
   "and" instead of "&" in titles (Workday truncates at "&").
2. The education header's graduation date must read `Expected Mon YYYY` (e.g.
   `Expected May 2029`), exactly once - `resume-for.js --coop` swaps that string for
   the co-op graduation date. Follow the other notes at the top of the example file.
3. `node resume/convert-to-pdf.js`. It must be ONE page.
4. Show them the PDF (read it, give them the file path so they can double-click it).
   Ask "Anything to change?" Edit the HTML, rebuild.
5. Tailoring profiles for their field: write 4-8 role families in
   `resume/tailor/profiles.json` from words already in their resume, then
   `node resume/tailor/tailor.js --audit`.

## Step 9 - Lock in

1. `node autoapply/setup.js` again - it now writes `pii-denylist.txt` from the real
   profile. Add nicknames and other spellings they mention.
2. `node fillers/build.js` - builds the form fillers from the profile.
3. `node autoapply/candidate.js` - confirm `isExample` is false and the term, grad date
   and work authorization read correctly. Say it back plainly: "You're set up to apply
   for <term> <field> internships, graduating <date>."
4. Commit to THEIR repo: `git add -A && git commit -m "setup"` and `git push origin`
   (gitignored data stays local). Never `upstream`.

## Step 10 - Connect Gmail

Check whether `mcp__claude_ai_Gmail__*` tools exist in this session.

- **Missing:** tell them exactly:
  1. "Open https://claude.ai in your web browser and sign in with the same account
     you use here."
  2. "Click your name (bottom left) -> Settings -> Connectors."
  3. "Find Gmail and click Connect. Choose the Google account you apply with and
     click Allow."
  4. "Come back here and close and reopen this app (or type /mcp) so I can see it."
- **Test:** `search_threads` with `newer_than:1d`. Tell them how many emails you can
  see (not their contents). If the Gmail account differs from `contact.email`, ask
  which one applications should use.
- Optional: Google Calendar the same way, only if they want interviews on it.

## Step 11 - The browser

1. Say: "I'll now open the browser I apply with - you'll see a new window. You may be
   asked to Allow it." Navigate to `https://www.google.com` with the Playwright tools.
2. "This browser keeps its own logins. Please don't close it while I'm working - you
   can minimise it."
3. If it reports the browser is not installed, run the `browser_install` tool (or ask
   them to install Google Chrome).
4. Logins in two lines: "When a career site needs an account, I create it and save the
   password in a private file on this computer. Passwords never show in our chat."
5. Optionally they sign in to Google / LinkedIn / their school portal in that window
   (they type their own passwords), so manual sources and Gmail spam checks work.

## Step 12 - Scheduled scans (optional)

Ask: "Want me to search for new postings automatically twice a day? Your computer
needs to be on." If yes, follow `docs/SETUP.md` "Scheduled scans" for their OS (you
run the commands), run it once, confirm `autoapply/scan-status.json` updated.

## Step 13 - First scan and first look at the queue

1. `cd autoapply && node scan.js --no-push` (a few minutes - say so). Then
   `node triage.js --write && node cs-filter.js --write && node queue-rank.js --write`.
2. `node queue-rank.js` - show the top 10 in a short table (company, title, location).
   Ask: "Do these look like what you want?" Adjust `targetRoles` if not and re-run.
3. Check application deadlines for anything early-closing in their field.
4. `node next.js && node deadlines.js && node audit.js`.
5. Offer to apply to the first one together, explaining each step in one sentence,
   and show the full answer audit before you submit.

## Step 14 - Tell them the daily routine (5 lines)

> - Open this folder in Claude and say **"Start the session."** I check deadlines and email.
> - Say **"Apply to the next ones"** or **"Keep applying until I stop you."** I go one by one.
> - I stop and ask only when something needs you: a captcha, a test, or a question I can't answer.
> - Say **"What do I need to do this week?"** any time.
> - Tests and interviews are always yours - I'll tell you exactly when they're due.

Then write the onboarding outcome into `autoapply/SESSION-HANDOFF.md` (what was set
up, their field mapping and why, open questions, anything skipped) and run
`node next.js`.
