#!/usr/bin/env node
/* fillers/build.js - turn the filler TEMPLATES in fillers/*.js into runnable files in .playwright-mcp/.
 *
 *   node fillers/build.js            build from autoapply/profile.json (refuses if it does not exist)
 *   node fillers/build.js --example  build from autoapply/profile.example.json (testing only - fake data)
 *   node fillers/build.js --clean    delete the built copies of these templates from .playwright-mcp/
 *
 * Why: the fillers run through the Playwright MCP tool `browser_run_code_unsafe` with
 * `filename: ".playwright-mcp/<name>.js"`. That runtime has no `require` and no file access, so a filler
 * cannot read profile.json itself. Each template starts with
 *
 *     async (page) => {
 *       const P = /*@PROFILE*\/ null;
 *
 * and this script replaces the placeholder with the JSON of a TRIMMED profile: only the top-level sections
 * the template actually references (P.identity, P.experience, ...), minus notes, free-text essays and
 * anything credential-like. The tool ECHOES the file into the transcript, so passwords never go in here -
 * sign-in fillers (*-relay.js) fetch secrets from autoapply/cred-relay.js at run time instead.
 *
 * Rebuild after EVERY profile.json change: the built files are snapshots.
 * .playwright-mcp/ is gitignored - the built files contain your profile values.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = __dirname;
const OUT = path.join(ROOT, '.playwright-mcp');
const PROFILE = path.join(ROOT, 'autoapply', 'profile.json');
const EXAMPLE = path.join(ROOT, 'autoapply', 'profile.example.json');
const PLACEHOLDER = '/*@PROFILE*/ null';

const args = process.argv.slice(2);
const useExample = args.includes('--example');
const clean = args.includes('--clean');

const templates = fs.readdirSync(SRC).filter(f => f.endsWith('.js') && f !== 'build.js').sort();

if (clean) {
  let n = 0;
  for (const f of templates) {
    const p = path.join(OUT, f);
    if (fs.existsSync(p)) { fs.unlinkSync(p); n++; console.log('removed .playwright-mcp/' + f); }
  }
  console.log(n + ' built filler(s) removed.');
  process.exit(0);
}

let file;
if (useExample) file = EXAMPLE;
else if (fs.existsSync(PROFILE)) file = PROFILE;
else {
  console.error('!! autoapply/profile.json does not exist - the fillers would type nothing real.');
  console.error('   Run `node autoapply/setup.js`, fill in autoapply/profile.json, then `node fillers/build.js`.');
  console.error('   (`node fillers/build.js --example` builds from the example profile, for testing only.)');
  process.exit(2);
}

let profile;
try { profile = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
  console.error('!! cannot parse ' + path.relative(ROOT, file) + ': ' + e.message);
  process.exit(2);
}
const id = profile.identity || {};
if (!useExample && id.legalFirstName === 'Alex' && id.legalLastName === 'Example') {
  console.warn('!! profile.json still holds the EXAMPLE identity (Alex Example) - fill it in before applying anywhere.');
}

// ---------- trimming ----------
// Only these top-level sections may reach a filler. A template that references anything else fails the build,
// so a new dependency is a deliberate decision here, not an accident.
const ALLOWED = new Set(['identity', 'contact', 'workAuthorization', 'education', 'experience', 'links', 'answerBank',
  'voluntaryDisclosures', 'consents', 'priorRelationship', '_kit']);
// Dropped wherever they appear: credential-like keys, notes, and free text no filler types.
const SECRET_KEY = /pass(word|wd|phrase)?$|^pass|secret|token|api[-_]?key|ssn|social.?security|credential|^otp$|^pin$|cookie|private.?key/i;
const DROP = { identity: ['dateOfBirth', 'legalNameNativeScript'], answerBank: ['notableProject', 'greatestStrength'] };

function scrub(v) {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (k.startsWith('_') || SECRET_KEY.test(k)) continue;
      o[k] = scrub(x);
    }
    return o;
  }
  return v;
}

// Same rule as autoapply/candidate.js resumeFileBase (First_Last_Resume) - resume-for.js names its PDFs this way.
const resumeFileBase = ((id.legalFirstName || 'My') + '_' + (id.legalLastName || 'Resume')).replace(/[^A-Za-z0-9_-]+/g, '_') + '_Resume';
const kit = {
  sep: path.sep,
  resumeOut: path.join(ROOT, 'resume', 'tailor', 'out'),
  resumeOutCoop: path.join(ROOT, 'resume', 'tailor', 'out-coop'),
  resumeFile: resumeFileBase + '.pdf',
  coopResumeFile: resumeFileBase + '.pdf',
};

function trimmedFor(code) {
  const keys = [...new Set([...code.matchAll(/\bP\.([A-Za-z_$][\w$]*)/g)].map(m => m[1]))];
  const bad = keys.filter(k => !ALLOWED.has(k));
  if (bad.length) throw new Error('references profile section(s) not allowed in fillers: ' + bad.join(', ') + ' (see ALLOWED in build.js)');
  const out = {};
  for (const k of keys) {
    if (k === '_kit') { out._kit = kit; continue; }
    if (profile[k] === undefined) continue;
    let sec = scrub(profile[k]);
    if (DROP[k] && sec && typeof sec === 'object') { sec = { ...sec }; for (const d of DROP[k]) delete sec[d]; }
    out[k] = sec;
  }
  return out;
}

// ---------- build ----------
fs.mkdirSync(OUT, { recursive: true });
let failed = 0;
const rows = [];
for (const f of templates) {
  const code = fs.readFileSync(path.join(SRC, f), 'utf8');
  try {
    if (!/^async \(page\) => \{\r?\n/.test(code)) throw new Error('must start with "async (page) => {" (a bare expression, no module.exports)');
    const n = code.split(PLACEHOLDER).length - 1;
    if (n !== 1) throw new Error('expected exactly one `const P = ' + PLACEHOLDER + ';`, found ' + n);
    if (!/^async \(page\) => \{\r?\n\s*const P = \/\*@PROFILE\*\/ null;/.test(code)) throw new Error('`const P = ' + PLACEHOLDER + ';` must be the first statement');
    const data = trimmedFor(code);
    const json = JSON.stringify(data).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    const built = code.replace(PLACEHOLDER, '/* built from ' + path.basename(file) + ' by fillers/build.js - do not edit, rebuild */ ' + json);
    // Must still PARSE as one expression. Constructing the Function only compiles it - it is never called, so no
    // template code runs here. `return (a; b)` is a SyntaxError, so a second statement after the arrow fails too.
    new Function('return (' + built + ')');
    fs.writeFileSync(path.join(OUT, f), built);
    rows.push('  .playwright-mcp/' + f.padEnd(26) + (Object.keys(data).join(', ') || '(no profile data)'));
  } catch (e) {
    failed++;
    rows.push('  !! ' + f + ': ' + e.message);
  }
}
console.log('Built ' + (templates.length - failed) + '/' + templates.length + ' filler(s) from ' + path.relative(ROOT, file) + ' into ' + path.relative(ROOT, OUT) + path.sep + ':');
console.log(rows.join('\n'));
if (useExample) console.log('\nNOTE: built from the EXAMPLE profile - fake data. Rebuild from profile.json before any real application.');
console.log('Rebuild after every profile.json change: node fillers/build.js');
process.exit(failed ? 1 : 0);
