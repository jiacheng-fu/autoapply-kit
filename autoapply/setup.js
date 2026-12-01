/* setup.js - first-run bootstrap. Safe to re-run: it never overwrites a file that exists.
 *
 *   node autoapply/setup.js
 *
 * Creates (only when missing):
 *   autoapply/profile.json          <- copy of profile.example.json, for YOU to fill in
 *   autoapply/state.json            <- empty application state
 *   autoapply/credentials.json      <- empty login store (gitignored; managed by creds.js)
 *   autoapply/known-outages.json    <- from known-outages.example.json
 *   autoapply/funnel-stages.json    <- from funnel-stages.example.json (if present)
 *   autoapply/SESSION-HANDOFF.md    <- from templates/
 *   autoapply/FINISH-LIST.md        <- from templates/
 *   autoapply/inbox/archive/, autoapply/.jd/, .playwright-mcp/
 *   pii-denylist.txt                <- starter list built from your profile (gitignored)
 * Then prints what is still left for you to do.
 */
const fs = require('fs');
const path = require('path');

const A = __dirname;
const ROOT = path.resolve(A, '..');
const made = [];
const kept = [];

function copyIfMissing(src, dst) {
  if (fs.existsSync(dst)) { kept.push(path.relative(ROOT, dst)); return; }
  if (!fs.existsSync(src)) return;
  fs.copyFileSync(src, dst);
  made.push(path.relative(ROOT, dst));
}

function writeIfMissing(dst, content) {
  if (fs.existsSync(dst)) { kept.push(path.relative(ROOT, dst)); return; }
  fs.writeFileSync(dst, content);
  made.push(path.relative(ROOT, dst));
}

function dir(p) {
  if (!fs.existsSync(p)) { fs.mkdirSync(p, { recursive: true }); made.push(path.relative(ROOT, p) + '/'); }
}

dir(path.join(A, 'inbox', 'archive'));
dir(path.join(A, '.jd'));
dir(path.join(ROOT, '.playwright-mcp'));

copyIfMissing(path.join(A, 'profile.example.json'), path.join(A, 'profile.json'));
writeIfMissing(path.join(A, 'state.json'), JSON.stringify({ lastRun: null, runs: 0, items: {}, actions: [], lastIngest: null }, null, 2) + '\n');
writeIfMissing(path.join(A, 'credentials.json'), JSON.stringify({ _note: 'Local only. Never commit. See creds.js.', accounts: [] }, null, 2) + '\n');
copyIfMissing(path.join(A, 'known-outages.example.json'), path.join(A, 'known-outages.json'));
copyIfMissing(path.join(A, 'funnel-stages.example.json'), path.join(A, 'funnel-stages.json'));
copyIfMissing(path.join(A, 'templates', 'SESSION-HANDOFF.md'), path.join(A, 'SESSION-HANDOFF.md'));
copyIfMissing(path.join(A, 'templates', 'FINISH-LIST.md'), path.join(A, 'FINISH-LIST.md'));

// Starter PII denylist from the profile, so `node autoapply/pii-scan.js` works before any commit.
const denyPath = path.join(ROOT, 'pii-denylist.txt');
if (!fs.existsSync(denyPath)) {
  let p = {};
  try { p = JSON.parse(fs.readFileSync(path.join(A, 'profile.json'), 'utf8')); } catch (e) { p = {}; }
  const id = p.identity || {};
  const c = p.contact || {};
  const ed = p.education || {};
  const links = p.links || {};
  const isExample = /example/i.test(c.email || '');
  const terms = [];
  if (!isExample) {
    if (id.legalFirstName) terms.push('re:\\b' + id.legalFirstName + '\\b');
    if (id.legalLastName) terms.push('re:\\b' + id.legalLastName + '\\b');
    if (id.preferredFirstName) terms.push('re:\\b' + id.preferredFirstName + '\\b');
    for (const v of [c.email, c.phoneDigitsOnly, c.addressLine1, c.postalCode, ed.school, links.linkedin, links.github, links.personalWebsite]) if (v) terms.push(String(v));
    for (const e of p.experience || []) if (e.company) terms.push(e.company);
  }
  fs.writeFileSync(denyPath, [
    '# pii-denylist.txt - YOUR personal terms. Gitignored. `node autoapply/pii-scan.js` fails if any appear in a file git would commit.',
    '# One term per line (case-insensitive substring), or `re:<regex>`. Add name variants, phone formats, nicknames, usernames.',
    ...(terms.length ? terms : ['# (profile.json still holds the example values - re-run setup after filling it in, or add terms by hand)']),
    '',
  ].join('\n'));
  made.push('pii-denylist.txt');
}

console.log('created: ' + (made.length ? made.join(', ') : '(nothing - everything already exists)'));
if (kept.length) console.log('kept existing: ' + kept.join(', '));

// What is left for the human.
let example = true;
try { example = /example\.com/i.test(JSON.parse(fs.readFileSync(path.join(A, 'profile.json'), 'utf8')).contact.email); } catch (e) { example = true; }
console.log('\nNext (Claude does these - the user only answers questions; see docs/ONBOARDING.md):');
if (example) console.log('  1. Interview the user and fill profile.json: `node autoapply/profile-check.js` lists what is missing, `node autoapply/profile-set.js <path> <value>` writes each answer. Read their resume file first - it answers most of it.');
console.log('  2. Build their resume page at profile.json documents.resumeHtml (structure: resume/example-resume.html), then `node resume/convert-to-pdf.js` and show them the PDF.');
console.log('  3. `node fillers/build.js` to build the browser fillers from the profile.');
console.log('  4. Set their field in targetRoles (docs/FIELD-CONFIG.md) and review autoapply/sources.json + companies.json with them.');
console.log('  5. Re-run this script once the profile is real, so pii-denylist.txt gets their personal terms.');
