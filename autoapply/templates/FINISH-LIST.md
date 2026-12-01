# FINISH-LIST - what is still worth finishing

<!--
HOW THIS FILE WORKS (keep this comment)

The ranked queue of HALF-DONE applications that are still worth finishing: things
parked on a captcha, a question only the user can answer, a test, a by-hand form.
The user works down it one row per sitting; the agent keeps it current.

Rules:
- Rebuild it from state.json after every Gmail sweep or queue run, and say at the top
  when and from what it was rebuilt.
- Every row: what it is, the blocker, roughly how many minutes the USER needs, the
  deadline (with hour and timezone, or "hour unknown - finish the day before"), and
  the link (opened and verified by the agent first - give the final URL).
- Work top to bottom. Re-check a row is still live before starting it.
- When a row is done: delete it here (or strike it through for one rebuild) AND
  record it with mark.js / followup.js. A finished row left here is noise.
- Answer keys live on the state.json row; this list points to them.
-->

**Rebuilt <YYYY-MM-DD> <HH:MM> <TZ>** from state.json after: <scan / Gmail sweep (window, tabs, spam checked how) / queue run>.

Rules:
- Work top to bottom. "You" means only the user can do it.
- Re-check a row is live before starting it.
- When a row is done, delete it here and mark.js it.
- A date with no hour means finish the day before.

## 1. Fixed dates - these can be missed

| When (your timezone) | What | Minutes | Link |
|---|---|---|---|
| <Day MM-DD, start by HH:MM (expires HH:MM; N-min test)> | <Company - role - platform, rules> | <N> | <verified URL> |

## 2. You - worth doing, no printed deadline

| Row | What you do | Minutes |
|---|---|---|
| <Company - role> | <answer one question / fill by hand from the answer sheet> | <N> |

## 3. Captcha / bot-check sittings

<!-- One sitting can cover several forms at the same company. The agent fills everything,
you tick the captcha, the agent submits and records. -->
- <Company x N - platform (hCaptcha on iCIMS login, Lever hCaptcha on submit, ...)>

## 4. Questions only you can answer

- <Company - the verbatim question - why profile.json cannot answer it (profile-search: "<term>" -> none)>

## 5. Agent - can do now

- <row - what is left for the agent, e.g. "post-submit form", "verify email link">

## 6. Waiting on someone else - nothing to do

- <Company - what we are waiting for - since when>

## 7. Closed since the last rebuild (for the record)

- <Company - submitted / closed / rejected - date>
