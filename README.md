# autoapply-kit

An internship application assistant that runs inside **Claude Code**. It finds
postings, keeps a queue of what is worth applying to, fills application forms in a
real browser using answers you gave it once, tailors your resume to each posting,
reads your Gmail for verification codes, assessment invites and rejections, and
keeps a worklist of every deadline you could miss.

It is built for students applying to internships in **any field** - software,
data, finance, accounting, business, consulting, marketing, mechanical, electrical,
civil, chemical, biomedical, supply chain, design, healthcare, or your own custom
list.

You stay in charge: it never solves captchas, never takes assessments, never sends
email without your OK, and never invents an answer you did not give it.

---

## Never used any of this? Start here

You do not need to know anything about coding, terminals, VS Code or git. You will
**never need to type a command yourself** - you talk to Claude in plain English and
it does every technical step for you. (Button and menu names can shift slightly
between app versions; if something looks different, look for the closest match.)

### Step 1 - Get a Claude account
1. Go to https://claude.ai and sign up (or sign in).
2. A paid plan (Pro or Max) is recommended - applying to jobs uses a lot of browsing.

### Step 2 - Install the Claude desktop app
**Windows**
1. Go to https://claude.ai/download and click the Windows download.
2. Open the downloaded file (usually in your Downloads folder) and follow the installer.
3. Open **Claude** from the Start menu and sign in with your Claude account.

**Mac**
1. Go to https://claude.ai/download and click the Mac download.
2. Open the downloaded `.dmg` file and drag **Claude** into **Applications**.
3. Open Claude from Applications (or Launchpad) and sign in.

*Alternative:* if you already use VS Code, install the **Claude Code** extension from
its Extensions panel (the four-squares icon on the left), sign in when it asks, and
use that instead of the desktop app. Either works.

### Step 3 - Get this folder onto your computer
If someone sent you a link to this project on GitHub:
1. Open the link in your web browser.
2. Click the green **Code** button, then **Download ZIP**.
3. Find the ZIP in your Downloads folder.
   - **Windows:** right-click it -> **Extract All...** -> choose **Documents** -> **Extract**.
   - **Mac:** double-click it; it unzips next to the ZIP. Drag the folder into **Documents**.
4. You now have a folder named something like `autoapply-kit`. Leave it there.

Or, if you prefer, skip the ZIP: open Claude (step 4) in any folder and say "clone
<the GitHub link> into my Documents folder and open it".

You do not need git, Node.js or a GitHub account yet - Claude checks what is missing
and installs it for you (it asks first). During setup it also **unlinks your copy
from the person who shared it** (so nothing of yours can ever be sent to their
repository) and, if you like, creates a free **private** GitHub backup that only you
can see. You type your own GitHub password in the browser; Claude never sees it.

### Step 4 - Open the folder in Claude
- **Desktop app:** open the **Code** section (tab or sidebar), choose **open a
  folder / select folder**, and pick the `autoapply-kit` folder.
- **VS Code:** **File -> Open Folder...**, pick the `autoapply-kit` folder, then click
  the Claude icon to open the Claude panel.

### Step 5 - Say one sentence
Type this into the Claude chat box and press Enter:

> **Read CLAUDE.md and set me up.**

That is all. Claude takes the lead from here: it checks your computer, installs what
is missing, reads your current resume, asks you short questions (with suggested
answers) only for things it cannot find, builds your profile and a clean one-page
resume, connects your Gmail, opens the browser it will apply with, and runs the
first search. Have your resume ready (PDF or Word, or paste the text) and allow
about 45 minutes the first time.

### What the "Allow" buttons mean
Before Claude runs something on your computer - a command, installing a program,
opening the browser - the app may show a permission box describing exactly what it
wants to do, with choices like **Allow** / **Allow always** / **Deny**:
- **Allow** = "yes, do this one step".
- **Allow always** (or "don't ask again") = "yes, and you don't need to ask again for
  this kind of step in this folder". Fine for routine steps in this project.
- **Deny** = "no" - Claude stops and asks you what to do instead. Nothing breaks.

Claude tells you in one plain sentence what is coming before it asks. This project
pre-approves its routine steps, so you will mostly see these during setup. Installing
a program may also bring up a normal Windows "Do you want to allow this app to make
changes?" box or a Mac password prompt - that is your computer's own safety check;
say yes if Claude just told you it was installing something.

### After setup
A normal day is one sentence, like "find me internships" or "apply to the next
ones" - see [docs/FIRST-SESSION.md](docs/FIRST-SESSION.md).

---

## Quick start (if you already use Claude Code)

1. Clone or download this folder, open it in Claude Code (desktop app, VS Code
   extension, or `claude` in a terminal at the folder).
2. Say: `Read CLAUDE.md and set me up.` Claude follows
   [docs/ONBOARDING.md](docs/ONBOARDING.md).
3. Make the clone yours: `node autoapply/git-own.js` (check), `--detach` (the
   cloned-from remote becomes pull-only `upstream`), `--create <name>` (a PRIVATE repo
   under your GitHub account via `gh`). Kit updates later: `git pull upstream main`.
   Never push to `upstream`.

---

## What it does

| Stage | What happens | Where |
|---|---|---|
| Discover | Scans community internship lists, company job boards (Greenhouse, Lever, Ashby, SmartRecruiters, Workday) and big-company career APIs | `autoapply/scan.js`, `sources.json`, `companies.json` |
| Queue | Removes duplicates, wrong terms, wrong fields, non-US, citizenship/clearance gates you do not meet; ranks big companies and fresh postings first | `triage.js`, `cs-filter.js`, `screen.js`, `queue-rank.js` |
| Apply | Claude opens each posting in a real browser, saves the description, builds a tailored resume, fills every field from your profile, audits the whole form, submits, and records it | `resume-for.js`, `fillers/`, `mark.js` |
| Track | Every reply in Gmail is matched to its application: confirmations, assessment invites (with the real deadline hour), interview invites, rejections | `followup.js`, `docs/GMAIL.md` |
| Remind | A short worklist of what is due, what only you can do, and what can actually be missed | `NEXT.md`, `DEADLINES.md`, `FINISH-LIST.md` |
| Remember | Lessons, passwords (local, never shown on screen) and your answers persist between sessions in files, not in chat | `profile.json`, `credentials.json`, `SESSION-HANDOFF.md` |

## Requirements

- **Node.js 20 or newer** (Claude installs it for you with your OK).
- **Claude Code**, signed in with your Claude account.
- **Playwright MCP** - the browser Claude drives. Already configured in `.mcp.json`
  as the server named `playwright`; it downloads itself on first use.
- **The claude.ai Gmail connector**, enabled for the same Claude account
  (claude.ai -> Settings -> Connectors -> Gmail -> Connect). Needed for verification
  codes and tracking replies. Use the Gmail address you apply with.
- Optional: the claude.ai **Google Calendar** connector, only for interview scheduling.
- Optional: **Windows Task Scheduler** or **cron/launchd** (macOS/Linux) for
  automatic twice-daily scans. Claude can set these up for you.

No other connectors or services are needed. `.claude/settings.json` pre-approves the
tools this project uses so Claude is not stopped by permission prompts for routine work.

## Manual setup (if you prefer to do it yourself)

```
git clone <this repo> autoapply-kit
cd autoapply-kit
npm install
node autoapply/setup.js          # creates your private profile, state, credentials store
node autoapply/profile-check.js  # lists what is still missing in your profile
#   fill autoapply/profile.json  (docs/PROFILE.md explains every field)
#   write your resume HTML from resume/example-resume.html, then:
node resume/convert-to-pdf.js
node autoapply/setup.js          # again: builds your pii-denylist.txt from the real profile
node fillers/build.js            # builds the browser fillers from your profile
claude                           # then: "Read CLAUDE.md and run the session startup."
```

Full detail: [docs/SETUP.md](docs/SETUP.md).

## Documentation

| Doc | For |
|---|---|
| [CLAUDE.md](CLAUDE.md) | The operating manual Claude loads every session - every hard-won rule |
| [docs/ONBOARDING.md](docs/ONBOARDING.md) | The script Claude follows to set up a new user |
| [docs/FIRST-SESSION.md](docs/FIRST-SESSION.md) | Exact things to say to Claude, day to day |
| [docs/SETUP.md](docs/SETUP.md) | Installation, Gmail connector, browser, scheduled scans |
| [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md) | The pipeline end to end |
| [docs/PROFILE.md](docs/PROFILE.md) | Every profile.json section and how it is used |
| [docs/FIELD-CONFIG.md](docs/FIELD-CONFIG.md) | Non-software fields: role presets, feeds, adding employers |
| [docs/ATS-PLAYBOOK.md](docs/ATS-PLAYBOOK.md) | Per-website procedures (Workday, Greenhouse, Ashby, Oracle, ...) |
| [docs/GMAIL.md](docs/GMAIL.md) | Gmail sweeps, codes, deadlines, rejections, inbox clean-up |
| [docs/SCRIPTS.md](docs/SCRIPTS.md) | Every script and filler, what it does |
| [docs/SAFETY.md](docs/SAFETY.md) | Truthfulness, captchas, assessments, credentials, privacy |

## Privacy

Your data never needs to leave your computer.

- **Gitignored (never committed):** `autoapply/profile.json`, `state.json`,
  `credentials.json`, every generated worklist (`NEXT.md`, `DEADLINES.md`,
  `SESSION-HANDOFF.md`, `FINISH-LIST.md`), scan results (`inbox/`), saved job
  descriptions (`.jd/`), your resume HTML/PDF and tailored outputs, the built
  fillers in `.playwright-mcp/` (they contain your answers), and `pii-denylist.txt`.
- **`pii-denylist.txt`** lists your own identifying terms (name variants, email,
  phone, address, school, employers, handles). `setup.js` starts it from your
  profile; add nicknames and other formats yourself or ask Claude to.
- **Before any commit:** `node autoapply/pii-scan.js --staged` fails if any denylisted
  term is in a staged file. Use it as a pre-commit check.
- **If you want version history of your own data**, keep your copy of the repo
  **private**, and only then set `AUTOAPPLY_GIT_SYNC=1` (scans commit and push).
  Never push your profile, state or credentials to a public fork.
- Passwords live only in `credentials.json` on your machine. Claude signs in through
  a local relay so passwords never appear on screen or in the chat transcript.

## Disclaimer

You are responsible for every application submitted in your name. Review what Claude
records, keep `profile.json` truthful, and read the answer audits it prints before it
submits. Respect each website's terms of use; some employers prohibit automated
applications, and some career sites block automated browsers - in those cases Claude
prepares an answer sheet and you apply in your own browser. This kit never solves
captchas, never takes assessments or interviews on your behalf, and never claims a
referral, status or skill you do not have. It is provided as is, without warranty.
