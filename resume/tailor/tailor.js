#!/usr/bin/env node
/* Tailored resume builder.
 *
 * Built 2026-08-19 as tier 0 / tier 1 / (maybe) tier 2. Two commenters on a
 * Reddit thread about low response rates said tailoring is what gets you past
 * the first screen, and one added the warning that matters most here: "make
 * sure it doesn't lie or hallucinate anything (triple check tools, stacks,
 * dates, everything)."
 *
 * THE SAFETY ARGUMENT, and the reason this file has no model in it:
 *   Your canonical resume HTML is the only source of content. A profile can
 *   REORDER skill terms and bullets; it cannot write any. So the output is a
 *   PERMUTATION of the canonical resume, and `verify()` asserts exactly that by
 *   comparing word multisets. A tailored resume therefore cannot claim anything
 *   the real resume does not - not by bug, not by prompt, not by accident.
 *   This is CLAUDE.md's "never invent an answer" rule expressed as an assertion
 *   instead of a hope.
 *
 * Tiers:
 *   0  title only        - classify from the job title, reorder to that family.
 *                          No fetch, no network, no JD needed. ~1s.
 *   1  title + JD text   - additionally float the exact terms the posting uses
 *                          to the front of each skills line. Still no model.
 *   2  NOT IMPLEMENTED   - rephrasing bullets to mirror JD wording is the only
 *                          job that needs a model, and it is the only one that
 *                          can invent a claim. See README.md before building it.
 *
 * Usage:
 *   node resume/tailor/tailor.js --list
 *   node resume/tailor/tailor.js --title "Software Engineer Intern, Backend"
 *   node resume/tailor/tailor.js --title "..." --jd path/to/jd.txt      # tier 1
 *   node resume/tailor/tailor.js --profile security
 *   node resume/tailor/tailor.js --all
 *   node resume/tailor/tailor.js --audit
 *   node resume/tailor/tailor.js --title "..." --verify-only    # permutation check, no PDF/puppeteer
 *
 * Source resume: TAILOR_SOURCE, else profile.json > documents.resumeHtml (relative
 * to the repo root), else resume/example-resume.html (the kit's fictional example).
 * Output PDF name: <First>_<Last>_Resume.pdf from profile.json's legal name.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const candidate = require(path.join(ROOT, 'autoapply', 'candidate.js'));

/* Which HTML is the canonical resume. Exported so resume-for.js resolves the same file. */
function canonicalSource() {
  const docs = (candidate.profile && candidate.profile.documents) || {};
  if (docs.resumeHtml) {
    const p = path.isAbsolute(docs.resumeHtml) ? docs.resumeHtml : path.join(ROOT, docs.resumeHtml);
    if (fs.existsSync(p)) return p;
    if (!candidate.isExample) console.error(`tailor: profile.json > documents.resumeHtml (${docs.resumeHtml}) does not exist - using resume/example-resume.html`);
  }
  return path.join(ROOT, 'resume', 'example-resume.html');
}

// 2026-11-28: CO-OP builds (user rule: a co-op semester moves graduation one semester later, on the
// resume too). resume-for.js --coop passes a generated co-op source (canonical with ONLY the graduation
// date changed) and a separate output dir, so a co-op build never overwrites the summer PDF of the same profile.
const SOURCE = process.env.TAILOR_SOURCE || canonicalSource();
const OUT = process.env.TAILOR_OUT || path.join(__dirname, 'out');
const PROFILES = JSON.parse(fs.readFileSync(path.join(__dirname, 'profiles.json'), 'utf8')).profiles;

/* The recruiter must always see the same filename. Which variant went out is
 * tracked in state.json, never leaked through "First_Last_Resume_stripe_v3.pdf". */
const PDF_NAME = candidate.resumeFileBase + '.pdf';

// ---------------------------------------------------------------- parsing

/* Commas inside parentheses are NOT separators: "Excel (pivot tables, VBA)" and
 * "Adobe Suite (Photoshop, Illustrator)" are each ONE term. Splitting naively
 * shreds them into fragments that then get reordered independently, which is how
 * a skills line turns into nonsense. */
function splitTerms(s) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

const SKILL_RE = /(<p><span class="skill-category">)(.*?)(:<\/span>\s*)([\s\S]*?)(<\/p>)/g;
const ENTRY_RE = /<ul>([\s\S]*?)<\/ul>/g;
const LI_RE = /<li>([\s\S]*?)<\/li>/g;

function stripTags(s) {
  return s.replace(/<[^>]*>/g, '')
    .replace(/&bull;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------- scoring

/* A term's score is how strongly the target cares about it. Ties keep the
 * resume's existing order (the `- i * 1e-3` decay), so an unmatched section is
 * left exactly as written rather than shuffled for no reason. */
function scoreText(text, keywords, jd) {
  const hay = text.toLowerCase();
  let s = 0;
  for (const k of keywords) if (hay.includes(k.toLowerCase())) s += 10;
  if (jd) {
    // Tier 1: the posting's own vocabulary. Worth less per hit than a curated
    // keyword, but there are far more of them, and an ATS matches literally.
    for (const w of new Set(hay.split(/[^a-z0-9+#./-]+/).filter(w => w.length > 2))) {
      if (jd.includes(w)) s += 3;
    }
  }
  return s;
}

function reorder(items, keywords, jd) {
  return items
    .map((t, i) => ({ t, i, s: scoreText(typeof t === 'string' ? t : t.text, keywords, jd) - i * 1e-3 }))
    .sort((a, b) => b.s - a.s)
    .map(x => x.t);
}

// ---------------------------------------------------------------- transform

function applyProfile(html, profile, jd) {
  const kw = profile.keywords || [];
  let moved = { terms: 0, bullets: 0 };

  let out = html.replace(SKILL_RE, (m, open, cat, mid, body, close) => {
    const terms = splitTerms(body);
    if (terms.length < 2) return m;
    const sorted = reorder(terms, kw, jd);
    if (sorted.join('|') !== terms.join('|')) moved.terms++;
    return open + cat + mid + sorted.join(', ') + close;
  });

  out = out.replace(ENTRY_RE, (m, inner) => {
    const lis = [...inner.matchAll(LI_RE)].map(x => x[0]);
    if (lis.length < 2) return m;
    const objs = lis.map(raw => ({ raw, text: stripTags(raw) }));
    const sorted = reorder(objs, kw, jd);
    if (sorted.map(o => o.raw).join('|') !== objs.map(o => o.raw).join('|')) moved.bullets++;
    // Preserve the original indentation of the first <li> for a clean diff.
    const indent = (inner.match(/^\s*/) || [''])[0];
    return '<ul>' + sorted.map(o => indent + o.raw).join('') + '\n        </ul>';
  });

  return { html: out, moved };
}

// ---------------------------------------------------------------- verify

/* The guardrail. Reordering must not change WHICH words are on the page, only
 * their order - so the word multisets must be identical. Any drop, duplication
 * or invented word fails here, loudly, before a PDF is written. */
function wordCounts(html) {
  const body = html.split('<body>')[1] || html;
  const m = new Map();
  for (let w of stripTags(body).toLowerCase().split(/\s+/)) {
    // Reordering legitimately moves list commas ("Vercel," -> "Vercel"), so
    // compare words with edge punctuation stripped. The claim content is the
    // letters; a real loss or invention still differs after normalization.
    w = w.replace(/^[.,;:()]+|[.,;:()]+$/g, '');
    if (w) m.set(w, (m.get(w) || 0) + 1);
  }
  return m;
}

function verify(srcHtml, outHtml) {
  const a = wordCounts(srcHtml), b = wordCounts(outHtml);
  const problems = [];
  for (const [w, n] of a) if ((b.get(w) || 0) !== n) problems.push(`lost/changed "${w}" (${n} -> ${b.get(w) || 0})`);
  for (const [w, n] of b) if (!a.has(w)) problems.push(`INVENTED "${w}" (x${n})`);
  return problems;
}

/* Tier 2 gate. Rephrasing intentionally changes words, so the permutation check
 * cannot apply. What must still hold: every NUMBER and every TECH TERM in the
 * candidate exists verbatim in the canonical resume (or profile.json). Numbers
 * are where resumes lie by accident ("40+" drifting to "40", "15-20%" to "20%"),
 * and tech terms are where a model pads ("Kubernetes" appearing from nowhere).
 * Prose connectives are free to change; claims are not. */
function checkTier2(candidateFile) {
  const src = fs.readFileSync(SOURCE, 'utf8');
  let allowed = stripTags(src.split('<body>')[1]);
  // profile.json (or the example before setup) also counts as a source of truth.
  if (candidate.profile) allowed += ' ' + JSON.stringify(candidate.profile);
  const allowedLower = allowed.toLowerCase();

  const raw = fs.readFileSync(candidateFile, 'utf8');
  const cand = /<body>/.test(raw) ? stripTags(raw.split('<body>')[1]) : stripTags(raw);

  const problems = [];

  // Every number-bearing token must exist verbatim in the source.
  const numTok = s => (s.match(/[^\s,;]*\d[^\s,;]*/g) || []).map(t => t.replace(/[.,;:)]+$/, ''));
  const srcNums = new Set(numTok(allowed));
  for (const t of new Set(numTok(cand))) {
    if (!srcNums.has(t)) problems.push(`number not in source: "${t}"`);
  }

  // Every capitalized / tech-shaped term must appear somewhere in the source.
  // (Sentence-initial words get a pass if their lowercase form is common prose.)
  const PROSE = new Set(('built designed developed delivered implemented led owned created engineered ' +
    'reduced improved increased eliminated converted translated packaged shipped extended enabled ' +
    'proved closed moved held the a an and or of to in on for with from as at by').split(' '));
  for (const t of new Set(cand.split(/\s+/))) {
    const clean = t.replace(/^[.,;:("']+|[.,;:)"']+$/g, '');
    if (!clean || /\d/.test(clean)) continue;
    const techShaped = /^[A-Z]/.test(clean) || /[./+#]/.test(clean);
    if (!techShaped || PROSE.has(clean.toLowerCase())) continue;
    if (!allowedLower.includes(clean.toLowerCase())) problems.push(`term not in source or profile.json: "${clean}"`);
  }

  if (problems.length) {
    console.error(`FAIL  tier-2 check on ${path.basename(candidateFile)}:`);
    [...new Set(problems)].forEach(p => console.error('        ' + p));
    console.error('        A flagged term is either an invented claim (remove it) or a truthful');
    console.error('        one missing from the canonical resume (add it THERE first, then rerun).');
    process.exit(1);
  }
  console.log(`ok    tier-2 check: every number and tech term in ${path.basename(candidateFile)} is backed by the canonical resume.`);
}

function pdfPages(file) {
  const buf = fs.readFileSync(file);
  const m = buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g);
  return m ? m.length : 1;
}

// ---------------------------------------------------------------- build

/* Step 1, no browser: reorder + prove the permutation, write resume.html. */
function prepare(profile, jd) {
  const src = fs.readFileSync(SOURCE, 'utf8');
  const { html, moved } = applyProfile(src, profile, jd);

  const problems = verify(src, html);
  if (problems.length) {
    console.error(`FAIL  ${profile.id}: output is not a permutation of the source`);
    problems.slice(0, 10).forEach(p => console.error('        ' + p));
    return { ok: false };
  }

  const dir = path.join(OUT, profile.id);
  fs.mkdirSync(dir, { recursive: true });
  const htmlPath = path.join(dir, 'resume.html');
  fs.writeFileSync(htmlPath, html);
  return { ok: true, html, moved, dir, htmlPath };
}

/* Step 2: render the verified HTML to PDF and enforce the one-page rule. */
async function build(profile, prep, browser) {
  const { moved, dir, htmlPath } = prep;
  const pdfPath = path.join(dir, PDF_NAME);

  const page = await browser.newPage();
  await page.goto('file://' + htmlPath.replace(/\\/g, '/'), { waitUntil: 'networkidle0' });
  await page.pdf({
    path: pdfPath, format: 'Letter', printBackground: true,
    margin: { top: '0.4in', right: '0.55in', bottom: '0.35in', left: '0.55in' },
  });
  await page.close();

  const pages = pdfPages(pdfPath);
  const ok = pages === 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${profile.id.padEnd(10)} ${pages}pg  ` +
    `${moved.terms} skill line(s) + ${moved.bullets} bullet group(s) reordered  -> ${path.relative(ROOT, pdfPath)}`);
  if (!ok) console.error(`        ${pages} pages - the one-page rule is broken, do not send this.`);
  return { ok, pdfPath };
}

function classify(title) {
  for (const p of PROFILES) if (new RegExp(p.match, 'i').test(title)) return p;
  return PROFILES[PROFILES.length - 1];
}

// ---------------------------------------------------------------- audit

function audit() {
  const src = fs.readFileSync(SOURCE, 'utf8');
  const hay = stripTags(src.split('<body>')[1]).toLowerCase();
  console.log('--- dead keywords (in a profile, absent from the resume) ---');
  let dead = 0;
  for (const p of PROFILES) {
    const miss = (p.keywords || []).filter(k => !hay.includes(k.toLowerCase()));
    if (miss.length) { dead += miss.length; console.log(`  ${p.id}: ${miss.join(', ')}`); }
  }
  if (!dead) console.log('  none - every keyword matches real resume content.');

  const statePath = process.env.AUTOAPPLY_STATE || path.join(ROOT, 'autoapply', 'state.json');
  if (fs.existsSync(statePath)) {
    const items = Object.values(JSON.parse(fs.readFileSync(statePath, 'utf8')).items || {});
    const live = items.filter(i => ['new', 'opened'].includes(i.status));
    const counts = {};
    for (const i of live) { const p = classify(i.title || ''); counts[p.id] = (counts[p.id] || 0) + 1; }
    console.log(`\n--- how the ${live.length} live rows classify (tier 0, title only) ---`);
    for (const [k, v] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
      console.log(`  ${String(v).padStart(4)}  ${k}`);
    }
  }
}

// ---------------------------------------------------------------- cli

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i === -1 ? null : (process.argv[i + 1] || '').startsWith('--') ? true : process.argv[i + 1];
}

(async () => {
  if (process.argv.includes('--list')) {
    console.log('Profiles (first title match wins, in this order):\n');
    for (const p of PROFILES) console.log(`  ${p.id.padEnd(10)} ${p.label}`);
    return;
  }
  if (process.argv.includes('--audit')) return audit();

  const t2 = arg('check-tier2');
  if (t2 && t2 !== true) return checkTier2(t2);

  const jdFile = arg('jd');
  let jd = null;
  if (jdFile && jdFile !== true) {
    jd = fs.readFileSync(jdFile, 'utf8').toLowerCase();
    console.log(`tier 1: scoring against ${path.basename(jdFile)} (${jd.length} chars)`);
  }

  let targets;
  const title = arg('title'), only = arg('profile');
  if (process.argv.includes('--all')) targets = PROFILES;
  else if (only && only !== true) {
    targets = PROFILES.filter(p => p.id === only);
    if (!targets.length) return console.error(`no such profile "${only}" - try --list`);
  } else if (title && title !== true) {
    const p = classify(title);
    console.log(`tier ${jd ? 1 : 0}: "${title}"\n         -> ${p.id} (${p.label})`);
    targets = [p];
  } else {
    console.error('need --title "<job title>", --profile <id>, --all, --list or --audit');
    process.exit(1);
  }

  console.log(`source: ${path.relative(ROOT, SOURCE)}`);
  // Verify every target BEFORE any browser starts: a permutation failure never needs puppeteer to show.
  const preps = targets.map(p => [p, prepare(p, jd)]);
  let bad = preps.filter(([, r]) => !r.ok).length;
  if (process.argv.includes('--verify-only')) {
    for (const [p, r] of preps) if (r.ok) console.log(`ok    ${p.id.padEnd(10)} permutation verified (${r.moved.terms} skill line(s) + ${r.moved.bullets} bullet group(s) reordered) -> ${path.relative(ROOT, r.htmlPath)}  [--verify-only: no PDF]`);
    console.log(`\n${targets.length} verified, ${bad} broken.`);
    process.exit(bad ? 1 : 0);
  }
  let puppeteer;
  try { puppeteer = require('puppeteer'); }
  catch {
    console.error(`PDF step needs puppeteer: run "npm install puppeteer" in the repo root. (${preps.length - bad} variant(s) passed the permutation check; HTML is in ${path.relative(ROOT, OUT)}/.)`);
    process.exit(3);
  }
  const browser = await puppeteer.launch();
  for (const [p, r] of preps) if (r.ok && !(await build(p, r, browser)).ok) bad++;
  await browser.close();
  console.log(`\n${targets.length} built, ${bad} broken.`);
  process.exit(bad ? 1 : 0);
})();
