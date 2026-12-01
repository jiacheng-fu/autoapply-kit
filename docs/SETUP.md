# SETUP

Step by step. If you just want it done, open the folder in Claude Code and say
"Read CLAUDE.md and set me up" - Claude follows `docs/ONBOARDING.md` and does all of
this for you. This page is the reference.

## 1. Install

| Need | How |
|---|---|
| Node.js 20+ | Windows: `winget install OpenJS.NodeJS.LTS` - macOS: `brew install node` - or the LTS installer from https://nodejs.org |
| Claude Code | https://claude.com/claude-code (or the Claude desktop app's Code tab). Sign in with your Claude account. |
| Git (optional) | Only to clone/pull updates. A ZIP download works too. |
| Google Chrome (recommended) | The Playwright MCP drives Chrome by default. |

Then, at the repo root:

```
npm install
node autoapply/setup.js
```

`setup.js` is safe to re-run and never overwrites. It creates:

| File | What |
|---|---|
| `autoapply/profile.json` | your answers (copied from `profile.example.json`) |
| `autoapply/state.json` | empty application state: `{"lastRun":null,"runs":0,"items":{},"actions":[],"lastIngest":null}` |
| `autoapply/credentials.json` | empty login store, managed only by `creds.js` |
| `autoapply/known-outages.json` | diagnosed alarms the healthcheck should ignore |
| `autoapply/SESSION-HANDOFF.md`, `FINISH-LIST.md` | from `autoapply/templates/` |
| `autoapply/inbox/archive/`, `autoapply/.jd/`, `.playwright-mcp/` | working folders |
| `pii-denylist.txt` | your identifying terms, for `pii-scan.js` |

All of them are gitignored.

## 2. Profile

Fill `autoapply/profile.json` (every field: [PROFILE.md](PROFILE.md)). The easy way
is to let Claude do it from your resume. By hand:

```
node autoapply/profile-check.js               # what is missing or still an example value
node autoapply/profile-set.js contact.phone "(555) 123-4567"
node autoapply/profile-set.js targetRoles.preset finance
node autoapply/candidate.js                   # what the scripts will read
```

Re-run `node autoapply/setup.js` once the profile is real: it then builds
`pii-denylist.txt` from your name, email, phone, address, school and employers.

## 3. Resume

1. Write your resume as HTML at the path in `profile.documents.resumeHtml`, starting
   from `resume/example-resume.html`. Keep every entry the same shape (heading line,
   role line, bullets) - resume parsers mis-pair entries when shapes differ.
2. `node resume/convert-to-pdf.js` -> the PDF at `profile.documents.resume`. One page.
3. `node resume/tailor/tailor.js --audit` checks the tailoring profiles still match
   your resume's words. Tailoring is explained in `resume/tailor/README.md`.

## 4. Fillers

```
node fillers/build.js
```

Reads profile.json and writes runnable fillers into `.playwright-mcp/<name>.js`
(gitignored - they contain your answers). Re-run after every profile change.

## 5. The browser (Playwright MCP)

`.mcp.json` at the repo root defines one MCP server named **`playwright`**
(`npx -y @playwright/mcp@latest`). Its browser profile is persistent by default
(kept in Playwright's own cache folder), so career-site logins and cookies survive
between sessions. To keep it somewhere specific, add `"--user-data-dir", "<folder>"`
to its `args` - a folder OUTSIDE the repo. Never add `--isolated` (every session
would start logged out).

First run:
1. Open Claude Code at the repo root. If it asks to approve the project's MCP
   servers, approve `playwright`. (`.claude/settings.json` sets
   `enableAllProjectMcpServers` and pre-allows the `mcp__playwright__*` tools.)
2. Type `/mcp` - `playwright` should show as connected.
3. Ask Claude to open any page. A Chrome window appears. If it reports the browser
   is missing, run the `browser_install` tool or install Google Chrome.
4. Leave that window open while Claude works. Only one Claude session should drive it
   at a time.

## 6. Gmail (claude.ai connector)

Needed for: Greenhouse security codes, Oracle HCM email codes, account verification
links, assessment invites (and their real deadlines), interview invites, rejections.

1. Go to https://claude.ai, signed in with the SAME account Claude Code uses.
2. Settings -> **Connectors** -> **Gmail** -> **Connect**. Choose the Google account
   you apply with (the one in `profile.contact.email`) and allow access.
3. Back in Claude Code: `/mcp` (restart Claude Code if Gmail is not listed). The
   tools are named `mcp__claude_ai_Gmail__*`.
4. Test: ask Claude "search my Gmail for anything from the last day". It should
   report a count.

The connector cannot see the Spam folder; Claude checks spam in the browser (Gmail
web) or asks you. Optional: connect **Google Calendar** the same way if you want
interviews added to your calendar. No other connectors are needed.

## 7. Permissions

`.claude/settings.json` (committed) allows Bash, Read, Edit, Write, Glob, Grep,
WebFetch, WebSearch, `mcp__playwright__*` and `mcp__claude_ai_Gmail__*` without a
prompt, and denies a few destructive commands (force-push, hard reset to a remote,
deleting Gmail labels). Your own overrides go in `.claude/settings.local.json`
(gitignored).

For long unattended "keep applying" runs, avoid anything that triggers a permission
prompt mid-run - an unanswered prompt stalls the whole session.

## 8. Scheduled scans

Optional. Scans twice a day keep the queue fresh; the computer must be on and
logged in. A scan only writes `autoapply/inbox/` and then ingests into state.json -
it never applies to anything.

**Pause scheduled tasks before a proctored online test** - a console window popping
up mid-test can trip the test's anti-cheat check. Re-enable them afterwards.

### Windows (Task Scheduler)

From a normal PowerShell **in the `autoapply` folder** (the task names are the ones
`healthcheck.js` expects; if you use others, set `AUTOAPPLY_TASKS="Name1,Name2"`):

```
$vbs = Join-Path $PWD 'run-hidden.vbs'
$s   = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun

$a = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "//B //Nologo `"$vbs`" `"$(Join-Path $PWD 'run-monitor.ps1')`""
$t = @((New-ScheduledTaskTrigger -Daily -At 7am), (New-ScheduledTaskTrigger -Daily -At 7pm))
Register-ScheduledTask -TaskName 'InternshipMonitor' -Action $a -Trigger $t -Settings $s

$a = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "//B //Nologo `"$vbs`" `"$(Join-Path $PWD 'run-healthcheck.ps1')`""
$t = New-ScheduledTaskTrigger -Once -At 12am -RepetitionInterval (New-TimeSpan -Hours 6)
Register-ScheduledTask -TaskName 'AutoapplyHealthCheck' -Action $a -Trigger $t -Settings $s

Start-ScheduledTask -TaskName 'InternshipMonitor'
```

- `run-hidden.vbs` launches the PowerShell wrapper with no visible window (a plain
  `powershell -WindowStyle Hidden` still flashes a console).
- `run-monitor.ps1` runs `node scan.js`, logs to `autoapply/monitor.log`, and shows a
  balloon warning if a scanner ever modified state.json directly.
- **Catch-up after sleep/hibernate:** hibernate powers the machine off, so missed
  slots are simply skipped. In Task Scheduler, open each task -> Triggers -> New ->
  "On an event": Log `System`, Source `Power-Troubleshooter`, Event ID `1`, delay 2
  minutes. `healthcheck.js` checks this trigger exists (`task:resume-catchup`).
- **Pause before a proctored test, with automatic re-enable:** the header of
  `autoapply/reenable-tasks.ps1` has the three commands (disable both tasks, then
  register a one-time 'ReenablePipelineTasks' task that turns them back on after 4
  hours), so a pause can never become permanent.
- Tasks that run only when the user is logged on do not run after an unattended
  reboot until someone logs in (`task:survives-reboot`). `autoapply/enable-autologon.ps1`
  (elevated) turns on Windows auto-logon via Sysinternals Autologon, with the password
  stored as an LSA secret. Only on a machine you physically control; otherwise set
  `AUTOAPPLY_SKIP_AUTOLOGON_CHECK=1`.

### macOS / Linux (cron)

`crontab -e`, then (use the output of `which node` for the node path):

```
0 8,20 * * * cd /path/to/autoapply-kit/autoapply && /usr/local/bin/node scan.js >> monitor.log 2>&1
30 9 * * *   cd /path/to/autoapply-kit/autoapply && /usr/local/bin/node healthcheck.js --no-git >> health.log 2>&1
```

On macOS, cron may need Full Disk Access (System Settings -> Privacy & Security), or
use launchd: a `~/Library/LaunchAgents/com.autoapply.scan.plist` with
`ProgramArguments` = `[node, scan.js]`, `WorkingDirectory` = the autoapply folder,
and two `StartCalendarInterval` entries (Hour 8 and 20); load it with
`launchctl load ~/Library/LaunchAgents/com.autoapply.scan.plist`.

On macOS/Linux `healthcheck.js` skips its Windows task checks ("not Windows - check
your cron/launchd job yourself"); its scan-freshness checks still apply.

### Verify a scheduled scan ran

`autoapply/scan-status.json` holds the last run's per-scanner result (a failed
scanner exits 1 and prints `!! SCAN FAILED`). `node healthcheck.js --no-git` reports
scan freshness.

## 9. Make your copy yours (git / GitHub)

A clone's `origin` points at the repository you cloned FROM - the kit owner's. Never
push there. Right after setup:

```
node autoapply/git-own.js                    # check only: remotes, identity, gh login, next step
node autoapply/git-own.js --detach           # origin -> upstream, made pull-only
gh auth login --hostname github.com --git-protocol https --web   # one-time code in the browser
git config user.name  "<your GitHub login>"
git config user.email "<id>+<login>@users.noreply.github.com"    # id: gh api user --jq .id
node autoapply/git-own.js --create autoapply # PRIVATE repo under your account, set as origin, pushed
```

- Install the GitHub CLI first if needed: Windows `winget install --id GitHub.cli`,
  macOS `brew install gh`. No GitHub account yet: sign up at https://github.com/signup
  (you type your own password; Claude never sees it).
- The noreply address keeps your real email out of commit history.
- Downloaded as a ZIP instead of cloned? `git init && git add -A && git commit -m start`
  first; there is no upstream to detach.
- Kit updates later: `git pull upstream main` (or `master`). Your data files are
  gitignored, so updates do not touch them; Claude resolves any conflict in your
  favour for your own files.

## 10. Git sync (optional, private repos only)

```
AUTOAPPLY_GIT_SYNC=1      # scan.js / ingest.js / healthcheck.js commit and push
```

Default OFF - `state.json` is gitignored in this kit. Only turn it on in a
**private** repository you created for your own data, after removing the lines you
want tracked from `.gitignore` deliberately. Before every commit:

```
node autoapply/pii-scan.js --staged || exit 1
```

Windows (persistent): `setx AUTOAPPLY_GIT_SYNC 1`. macOS/Linux: put
`export AUTOAPPLY_GIT_SYNC=1` in the cron line or your shell profile.

## 11. Other environment variables

| Variable | Effect |
|---|---|
| `AUTOAPPLY_STATE` | Path to an alternate state.json. Use a COPY to test any change to a writing script. |
| `CRED_RELAY_PORT` | Port for `cred-relay.js` (default 47123). |
| `CREDS_PASSPHRASE` | For `creds-transfer.js` encrypt/decrypt (otherwise it asks). |

## 12. Updating the kit

`git pull upstream main` (or `master`; after `git-own.js --detach` the kit is `upstream`, never push there). Your data files are gitignored, so they are untouched. Then
`node autoapply/setup.js` (adds any new files), `node fillers/build.js`, and read
`CLAUDE.md` for new rules. If you downloaded a ZIP, copy your `autoapply/profile.json`,
`state.json`, `credentials.json`, `SESSION-HANDOFF.md`, `FINISH-LIST.md`,
`pii-denylist.txt` and your resume files into the new folder.
