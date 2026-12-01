# GMAIL - sweeps, codes, deadlines, rejections

Gmail is where every next step arrives: confirmation, verification code, assessment
invite, interview invite, rejection. The claude.ai Gmail connector
(`mcp__claude_ai_Gmail__*`) lets Claude read it. Set-up: [SETUP.md](SETUP.md) section 6.

## The four rules

1. **Every tab: `in:anywhere`.** ATS mail is sorted by how bulk-sent it looks, so
   acks, invites and rejections land in Promotions, Updates and Social. Never add
   `in:inbox`, `category:primary` or `-category:...`. Narrow by sender, company or
   keyword instead.
2. **The last 14 days: `newer_than:14d`.** Never 3 - a reminder for last week's
   invite, or an old message under a new reply, is missed by a short window.
3. **Every message of every thread.** Gmail groups same-subject mail into one thread
   and search shows the newest message only. One employer's 8 per-req screening
   invites sat in ONE thread. `get_thread` every recruiting thread and match every
   message to a row. The search result's `messageCount` can be wrong - trust only
   `get_thread`.
4. **Spam is invisible to the connector.** Check Spam in the Gmail web UI (in the
   Playwright browser, signed in) or ask the user to glance at it - and say which was done.

Before writing "no reply yet" on any row, the search must have covered every tab
for the whole window.

## A full sweep

Ask Claude: **"Sweep my Gmail for the last 14 days and update everything."** It runs
queries like these (all `in:anywhere newer_than:14d`):

```
subject:(application OR applying OR applied) -from:me
(assessment OR "coding challenge" OR hackerrank OR codesignal OR hirevue OR "online test")
(interview OR "schedule" OR "availability" OR "next steps" OR "phone screen")
("unfortunately" OR "not moving forward" OR "other candidates" OR "position has been filled")
(verify OR verification OR "confirm your email" OR "activate your account" OR "security code")
from:(myworkday.com OR greenhouse-mail.io OR ashbyhq.com OR lever.co OR icims.com OR smartrecruiters.com OR successfactors OR oraclecloud.com OR eightfold.ai OR avature.net)
"<Company>"   (one per company with a live application, when checking a specific row)
```

For each thread: `get_thread`, then for each message find the row (by company +
title/req id; `node autoapply/followup.js` lists rows with follow-ups) and record:

| Message | Record |
|---|---|
| Application received | `followup.js set <url> ack "<date> ack from <sender>"` (confirms submission) |
| Verification / activation link | click it yourself (open, confirm the result page), then `followup.js set <url> ack "verified <date>"` |
| Assessment invite | see below |
| Interview invite | `followup.js set <url> interview "<every part: order, length, link>" due=<date> dueType=deadline dueTime="HH:MM TZ"` |
| Rejection | `mark.js <url> rejected "<date>: <verbatim key sentence>"` and `followup.js set <url> rejected "<date>"` |
| Offer | `followup.js set <url> offer "<terms>"` and tell the user at once |
| Request for info / action | `followup.js set <url> action "<what, verbatim>" due=...` |

Then `node next.js && node deadlines.js`, and a one-paragraph summary for the user.
Every write is read back (`node autoapply/followup.js | grep <company>`).

## Verification codes

- **Greenhouse** "enter the 8-character code": press Submit to trigger a FRESH code,
  then search `from:greenhouse.io OR subject:(security code) newer_than:1d` (sender
  `no-reply@us.greenhouse-mail.io`), type the whole code into `#security-input-0` with
  `browser_type slowly:true`, Submit. Codes expire - never use one from an earlier attempt.
- **Oracle HCM** 6-digit code ("expires in 10 minutes"): search the company name +
  `newer_than:1h`, type into `#pin-code-1..6`.
- **Workday account verification**: `from:<tenant>@myworkday.com` or
  `from:<tenant>@otp.workday.com`. Activation links expire (~24 h) - click them in the
  same session the account is created.
- **Meta confirmation**: each new application invalidates the previous link; only the
  newest from `security@facebookmail.com` works.
- **Eightfold OTPs** (some tenants) can land in Spam - check the web UI.

Codes are read and typed by Claude; they are never pasted into notes.

## Assessment invites -> deadlines

1. Open the invite's link yourself (strip trailing `'`, `"`, `%27`, decode `&amp;`).
2. Read the expiry the PORTAL shows. The email's "you have two weeks" is not the
   deadline; a hub that says "Due On: <date>" with no hour expires at the START of
   that date.
3. Convert the hour to the user's `logistics.timezone`. Distinguish recommendation
   ("ideally within 3 days") from hard expiry ("the link expires after 7 days" = 7x24 h
   from the SEND instant). For a timed test, latest START = deadline minus duration.
4. `node autoapply/followup.js set <url> assessment "<platform>, <length>, <rules>, link in <date> email" due=YYYY-MM-DD dueType=deadline dueTime="HH:MM TZ"`
5. Never start the test, and never treat a loading pre-test page as proof the test is
   open. A re-sent invite with a new date is real evidence of an extension.
6. Star the invite email so an archive pass never hides it.

## Rejections

`mark.js <url> rejected` moves the row; clear or replace any open action follow-up on
it so NEXT.md stops listing work for a closed application. Read
the email for anything that matters later: "you may reapply after N months", a
waitlist, "we'd like to consider you for another role". Record that verbatim on the
row. A rejection for one req does not close the company's other rows.

## Bulk clean-up of a flooded inbox (optional)

If the user wants their inbox cleared, `fillers/gmail-bulk.js` acts in the Gmail web
UI (signed in in the Playwright browser). Agree the plan with the user first; a
sensible default is archive (never delete) job mail, archive everything older than a
few days except starred, and trash only pure noise.

1. Set the config: `browser_run_code_unsafe` with
   `async (page) => { page.context().__GM = { q: 'older_than:3d -is:starred in:inbox', action: 'dry' }; return 'ok'; }`
2. Run `.playwright-mcp/gmail-bulk.js`. `dry` selects every match, reports what
   Gmail's banner says, then clears the selection without acting.
3. Read the count back to the user, then repeat with `action: 'Archive'` (or
   `'Delete'` for noise only).

It switches Gmail's search from "Showing most relevant" (fuzzy matches, and hides
"select all conversations that match") to "Most recent" (exact matches) and REFUSES
to act otherwise. Never bulk-act on a fuzzy list.

Narrow skip-inbox filters (Gmail Settings -> Filters) for job-alert digests and
"thank you for applying" receipts keep the inbox usable. Once the inbox is archived
or filtered, **`in:inbox` is not a signal** - every sweep stays `in:anywhere`.

## Outreach

Claude never sends email without the user's OK. It may offer a thank-you or follow-up
once; after that it is a reminder on the row on the user's timing. Drafts in the
user's name are modest (favor framed small, an easy out, facts without self-praise),
compute every weekday from the date before writing it, and never mention that
applications are automated.
