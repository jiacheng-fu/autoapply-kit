/* The resume to attach to ONE application - BY URL, like mark.js.
 *
 * User rule (2026-08-19): the apply flow must actually USE the tailoring system,
 * not just have it. This file is the "actually uses" half: one command returns
 * the right PDF for a row AND records which variant was built on the row itself,
 * so audit.js can catch a submission that skipped it. The tailoring engine and
 * its no-invented-claims verifier live in resume/tailor/; this wrapper is the
 * autoapply-side contract.
 *
 *   node resume-for.js <url> --jd jd.txt      # tier 1: score the JD text you saved
 *   node resume-for.js <url> --no-jd "why"   # tier 0, deliberately, with a reason
 *   node resume-for.js --title "..."          # row not in state.json yet (records nothing)
 *   node resume-for.js <url> --jd jd.txt --coop   # co-op / off-cycle term: graduation date moves
 *                                                 # to profile.json > education.coopExpectedGraduationDate
 *
 * Prints the absolute PDF path to attach (always named <First>_<Last>_Resume.pdf,
 * from profile.json's legal name). Never let this step delay a submission: if it
 * fails, attach your canonical PDF (profile.json > documents.resume) and move on -
 * the default IS a valid variant.
 *
 * --jd IS NOT OPTIONAL ANY MORE. Added after the user caught the whole point of
 * the system being quietly skipped: applications went out at tier 0 because whoever was applying just never passed --jd, and tier 0 on a
 * generically-titled posting ("Software Engineer, Intern") classifies to
 * `default` - which is the CANONICAL resume, i.e. no tailoring at all. The
 * builder was working perfectly; it was being fed nothing. User rule: this must
 * never happen again.
 *
 * The JD is FREE at apply time - the browser is already sitting on the posting,
 * so it costs one read-only dump of the visible text to a temp file. There is
 * therefore no honest reason to skip it, and this tool now REFUSES rather than
 * silently degrading. If a row genuinely has no reachable JD (dead link,
 * login-walled, PDF-only), say so explicitly with --no-jd "<reason>"; that
 * reason is recorded on the row so audit.js can show it was a decision and not
 * an omission.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { norm } = require('./dedupe.js');
const { localDate } = require('./local-date.js');
const candidate = require('./candidate');

// AUTOAPPLY_STATE lets a test run point at a COPY of state.json; the default is unchanged.
const STATE = process.env.AUTOAPPLY_STATE || path.join(__dirname, 'state.json');
const ROOT = path.resolve(__dirname, '..');
const PDF_NAME = candidate.resumeFileBase + '.pdf';
const TAILOR = path.join(__dirname, '..', 'resume', 'tailor', 'tailor.js');
const PROFILES = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'resume', 'tailor', 'profiles.json'), 'utf8')).profiles;

// Same first-match-wins rule as tailor.js, duplicated here only because
// requiring tailor.js would run its CLI. Keep in sync with profiles.json order.
function classify(title) {
  title = String(title || '').replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, ''); // 2026-11-23: zero-width chars hid 'infrastructure' (a title fell to default)
  for (const p of PROFILES) if (new RegExp(p.match, 'i').test(title)) return p;
  return PROFILES[PROFILES.length - 1];
}

// Same source-resolution rule as tailor.js canonicalSource() (duplicated for the same reason):
// profile.json > documents.resumeHtml, else the kit's resume/example-resume.html.
function canonicalSource() {
  const docs = (candidate.profile && candidate.profile.documents) || {};
  if (docs.resumeHtml) {
    const p = path.isAbsolute(docs.resumeHtml) ? docs.resumeHtml : path.join(ROOT, docs.resumeHtml);
    if (fs.existsSync(p)) return p;
  }
  return path.join(ROOT, 'resume', 'example-resume.html');
}

function main() {
  const argv = process.argv.slice(2);
  const jdIdx = argv.indexOf('--jd');
  const jd = jdIdx !== -1 ? argv.splice(jdIdx, 2)[1] : null;
  const nIdx = argv.indexOf('--no-jd');
  const noJdReason = nIdx !== -1 ? argv.splice(nIdx, 2)[1] : null;
  const tIdx = argv.indexOf('--title');
  const titleArg = tIdx !== -1 ? argv.splice(tIdx, 2)[1] : null;
  // 2026-11-28 --coop. User rule: a co-op / off-cycle semester pushes graduation one semester later, so on
  // a co-op application every graduation field AND the attached resume use the co-op date.
  // Builds from a co-op copy of the canonical resume whose ONLY change is the graduation date
  // (e.g. Expected May 2028 -> Expected Dec 2028, both from profile.json), into resume/tailor/out-coop/<profile>/.
  const cIdx = argv.indexOf('--coop');
  const coop = cIdx !== -1;
  if (coop) argv.splice(cIdx, 1);
  const url = argv[0];

  // THE GUARDRAIL. Tier 0 is not a default any more - it is a decision that has
  // to be argued for. See the header: skipping --jd is what made eleven
  // applications go out with the untailored canonical resume.
  if (!jd && !noJdReason) {
    console.error('');
    console.error('  REFUSING: no --jd given, so this would build TIER 0 (title only).');
    console.error('');
    console.error('  The browser is already on the posting. Dump the visible JD text to a');
    console.error('  temp file and pass it - that is the whole cost, and it is what makes');
    console.error('  the variant actually match the role:');
    console.error('');
    console.error('      node resume-for.js <url> --jd <file>');
    console.error('');
    console.error('  If the JD genuinely cannot be reached (dead link, login wall, image-only');
    console.error('  PDF), say why and it will be recorded on the row:');
    console.error('');
    console.error('      node resume-for.js <url> --no-jd "JD is behind the portal login"');
    console.error('');
    process.exit(2);
  }
  if (jd && !fs.existsSync(jd)) {
    console.error(`--jd file not found: ${jd}`);
    process.exit(2);
  }
  // An empty or near-empty JD file is the same failure wearing a disguise:
  // it satisfies the flag while giving tier 1 nothing to score.
  if (jd && fs.readFileSync(jd, 'utf8').trim().length < 400) {
    console.error(`--jd file ${jd} has under 400 characters of text.`);
    console.error('That is not a job description - it is a page that had not finished loading,');
    console.error('or a dump that caught the nav bar. Re-read the posting and save it again.');
    process.exit(2);
  }

  let title = titleArg, hits = [], state = null;
  if (!title) {
    if (!url) { console.error('usage: node resume-for.js <url> [--jd file]  |  --title "..."'); process.exit(1); }
    state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
    const target = norm(url);
    hits = Object.values(state.items).filter(i => norm(i.url) === target);
    if (!hits.length) {
      console.error('no row with that URL in state.json - pass --title "..." to build anyway (nothing will be recorded)');
      process.exit(1);
    }
    title = hits[0].title || '';
  }

  const profile = classify(title);
  const args = [TAILOR, '--profile', profile.id];
  if (jd) args.push('--jd', jd);

  const env = Object.assign({}, process.env);
  let outDir = path.resolve(__dirname, '..', 'resume', 'tailor', 'out');
  if (coop) {
    if (!candidate.coopGrad) {
      console.error('--coop: profile.json > education.coopExpectedGraduationDate is not set (YYYY-MM). Not building.');
      process.exit(2);
    }
    const canon = canonicalSource();
    const html = fs.readFileSync(canon, 'utf8');
    // The graduation string, in the first form the resume actually uses: "Expected Mon YYYY",
    // "Expected Month YYYY", then the bare month + year. It must occur EXACTLY once - a bare
    // "May 2028" can also be a job end date, and swapping that would put a false date on the page.
    const g = candidate.grad;
    const c = candidate.coopGrad;
    const forms = [
      [`Expected ${g.monthName.slice(0, 3)} ${g.year}`, `Expected ${c.monthName.slice(0, 3)} ${c.year}`],
      [`Expected ${g.monthName} ${g.year}`, `Expected ${c.monthName} ${c.year}`],
      [`${g.monthName.slice(0, 3)} ${g.year}`, `${c.monthName.slice(0, 3)} ${c.year}`],
      [`${g.monthName} ${g.year}`, `${c.monthName} ${c.year}`],
    ];
    const hit = forms.find(([from]) => html.includes(from));
    const n = hit ? html.split(hit[0]).length - 1 : 0;
    if (n !== 1) {
      console.error(`--coop: expected exactly one graduation date like "${forms[0][0]}" in ${path.relative(ROOT, canon)}, found ${hit ? `${n} x "${hit[0]}"` : 'none'}. Not building.`);
      process.exit(2);
    }
    const [FROM, TO] = hit;
    const coopSrc = path.resolve(__dirname, '..', 'resume', 'tailor', candidate.resumeFileBase + '_Coop.generated.html');
    fs.writeFileSync(coopSrc, html.replace(FROM, TO));
    outDir = path.resolve(__dirname, '..', 'resume', 'tailor', 'out-coop');
    env.TAILOR_SOURCE = coopSrc;
    env.TAILOR_OUT = outDir;
  }

  // tailor.js verifies the output is a permutation of the canonical resume and
  // exactly one page, and exits non-zero otherwise - so a bad build stops HERE,
  // before anything is recorded or attached.
  try {
    execFileSync(process.execPath, args, { stdio: ['ignore', 'ignore', 'inherit'], env });
  } catch (e) {
    // tailor.js exits 3 when only the PDF step is missing (puppeteer not installed):
    // the permutation check passed, but there is no PDF to attach yet.
    if (e.status === 3) console.error('(the variant passed the no-invented-claims check; only the PDF render is missing - npm install puppeteer)');
    console.error(`tailor build FAILED for profile "${profile.id}".`);
    console.error(`Do not block the application: attach the canonical ${((candidate.profile.documents || {}).resume) || 'resume PDF'},`);
    console.error('note resume=default-fallback on the row, and report the failure.');
    process.exit(1);
  }

  // Co-op builds keep the same file NAME (the recruiter sees <First>_<Last>_Resume.pdf either way)
  // but live in a separate folder, out-coop/, so a co-op resume (co-op graduation date) can never be
  // mistaken for - or overwrite - the summer one. Check the folder in the printed path before attaching.
  const pdf = path.join(outDir, profile.id, PDF_NAME);

  if (hits.length) {
    const today = localDate();
    for (const h of hits) {
      h.resumeVariant = profile.id + (jd ? '+jd' : '') + (coop ? '+coop' : '');
      h.resumeBuilt = today;
      h.resumeTier = jd ? 1 : 0;
      // Recorded so a tier-0 row reads as a judgement call with a name on it,
      // never as a step someone forgot.
      if (noJdReason) h.resumeTier0Reason = noJdReason;
    }
    fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
  }

  console.log(JSON.stringify({
    ok: true,
    title,
    profile: profile.id,
    tier: jd ? 1 : 0,
    attach: pdf,
    recorded: hits.length ? `resumeVariant=${profile.id}${jd ? '+jd' : ''}${coop ? '+coop' : ''} on ${hits.length} row(s)` : 'nothing (no row matched)',
  }, null, 2));
}

main();
