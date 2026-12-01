# Tailored resume builder

Built after a Reddit thread on low application response rates, where two
commenters independently said per-posting tailoring is what clears the first
screen, and one added the warning this design is built around: *"make sure it
doesn't lie or hallucinate anything (triple check tools, stacks, dates,
everything)."* Hence tier 0, tier 1 and (in-session only) tier 2.

## The one rule

**Your canonical resume HTML is the only source of content.** It is the file
named in `profile.json > documents.resumeHtml` (the kit falls back to
`resume/example-resume.html`, a fictional example). Tiers 0 and 1 can only
REORDER it, and `verify()` proves each output is a word-for-word permutation of
the source before a PDF is written. Tier 2 may rephrase prose, but every number
and tech term must exist verbatim in the canonical resume or `profile.json`,
enforced by `--check-tier2`. A tailored resume can therefore never claim
anything the real resume does not.

Corollary: to get a new claim into a variant, add it to the canonical resume
first (only if you can defend it in an interview), then rebuild. Never edit a
variant directly.

## Your resume's structure

`tailor.js` parses the same markup `resume/example-resume.html` uses - start
from that file:

- every bullet list is a `<ul>` of `<li>&bull; ...</li>`; tailor reorders the
  bullets inside each list and never edits them;
- every skills line is `<p><span class="skill-category">Category:</span> a, b, c</p>`
  (colon inside the span; commas inside parentheses do not split a term);
- the graduation date reads `Expected Mon YYYY` (e.g. `Expected May 2028`), so
  `resume-for.js --coop` can swap it for the co-op graduation date.

## Tiers

| tier | input | what it does | model? | cost |
|---|---|---|---|---|
| 0 | job title | classify into a role family, reorder skills + bullets to its keywords | no | $0, ~2s |
| 1 | title + JD text | tier 0, plus floating the posting's own vocabulary forward | no | $0, ~2s |
| 2 | title + JD | rephrase bullets to mirror JD wording — see workflow below | in-session | ~$0 (session tokens) |

Tier 0 needs nothing fetched: it works from the title already in `state.json`.
Tier 1 wants the JD text, which is free at apply time because the browser is
already on the posting — never fetch JDs in bulk for this (hundreds of fetches
through the shared browser for rows that are mostly never submitted).
`autoapply/resume-for.js` REFUSES to build without `--jd <file>` (or an explicit
`--no-jd "<reason>"`), because tier 0 on a generic title is no tailoring at all.

## Role families (`profiles.json`)

Each family is a title regex plus keywords that already appear in your resume.
The shipped families are examples keyed to `example-resume.html` (every keyword
appears in it): software (`ml`, `backend`, `fullstack`), `data`, two non-CS
templates, `finance` and `mechanical`, and `security` as an EMPTY template (the
example resume has no security work - fill in your own keywords). Not a CS student? Delete the software families and
copy `finance` or `mechanical` for your field - e.g. a `civil` family matching
`civil|structural|geotech|transportation` with your AutoCAD / Civil 3D /
surveying terms. First match wins, so put specific families first and keep
`default` (`.*`) last. `--audit` lists keywords that match nothing in your resume.

## Commands

```
node resume/tailor/tailor.js --list                      # show role families
node resume/tailor/tailor.js --audit                     # dead keywords + how live rows classify
node resume/tailor/tailor.js --title "<job title>"       # tier 0 -> out/<family>/<First>_<Last>_Resume.pdf
node resume/tailor/tailor.js --title "<t>" --jd jd.txt   # tier 1 (save the visible JD text to a file)
node resume/tailor/tailor.js --title "<t>" --verify-only # permutation check only, no PDF (no puppeteer needed)
node resume/tailor/tailor.js --all                       # rebuild every family
node resume/tailor/tailor.js --check-tier2 <file>        # gate for rephrased variants
node autoapply/resume-for.js <url> --jd jd.txt           # the apply-time wrapper: build + record on the row
node autoapply/resume-for.js <url> --jd jd.txt --coop    # co-op build -> out-coop/<family>/
```

Every build asserts: permutation of the source, and exactly one page. A FAIL
prints why and exits non-zero — **never send a variant that failed.** The PDF
step needs `puppeteer` (`npm install puppeteer` in the repo root); without it
tailor.js still runs the permutation check and exits 3.

## Rules for whoever applies

- **Output filename is always `<First>_<Last>_Resume.pdf`** (from the legal name
  in `profile.json`). The recruiter must never see `_security_v3.pdf`. Which
  variant went out is recorded on the row (`resumeVariant`, set by
  `resume-for.js`) — if an interview comes, you must know what they are holding.
- **Co-op / off-cycle applications** use `--coop`: the build swaps the
  graduation date for `profile.json > education.coopExpectedGraduationDate`
  (a co-op semester pushes graduation one semester later) and writes to
  `out-coop/`, so it can never overwrite or be confused with the summer build.
  Every graduation FIELD on that application must say the same date.
- **`out/` and `out-coop/` are gitignored and treated as disposable.** Always
  rebuild before use; a stale variant silently missing today's resume edits is
  exactly how a second resume variant once went stale for a week. Rebuild is ~2s.
- **Tailoring must never delay a submission.** Postings can take 1,000
  applications in two days with only the first ~100 reviewed. If tier 1/2 would
  add friction, ship tier 0; if tier 0 would, ship the default. A generic resume
  submitted in hour one beats a tailored one submitted on day three.

## Tier 2 workflow (in-session, no API integration)

Generation runs through the Claude session that is already driving the
application — there is deliberately no API call in this repo. Reserve it for
high-priority targets; tiers 0/1 capture most of the ATS gain since ATS keyword
matching is literal.

1. Build the tier-1 variant first; start from `out/<family>/resume.html`.
2. Rephrase ONLY `<li>` prose to mirror the JD's terminology. Never touch
   numbers, dates, titles, company names, or the skills lines. Never add a
   technology. If the JD demands something the resume lacks, that is a fact
   about fit, not something to fix in the wording.
3. Save as `out/custom/<company>.html`, run
   `node resume/tailor/tailor.js --check-tier2 out/custom/<company>.html` —
   the gate is mechanical and non-negotiable. A flagged term is either invented
   (remove it) or truthful-but-missing from the canonical resume (add it THERE,
   with evidence, then rerun).
4. Render with puppeteer (same margins as `convert-to-pdf.js`), confirm one
   page, name it `<First>_<Last>_Resume.pdf`, record `resume=tier2:<company>` in
   the row's notes.

## Files

```
profiles.json   role families: title regex + keywords (edit here to tune)
tailor.js       builder + permutation verifier + tier-2 checker
out/            generated variants (gitignored, disposable)
out-coop/       co-op variants (gitignored, disposable)
```

`--audit` guards `profiles.json` drift: a keyword that stops matching the
resume (e.g. after a rewrite) shows up as dead instead of silently scoring
nothing.
