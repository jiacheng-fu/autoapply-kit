/* pii-scan.js - refuse to publish personal information.
 *
 *   node autoapply/pii-scan.js            scan every file git would commit (tracked + untracked, not ignored)
 *   node autoapply/pii-scan.js --staged   scan only staged files (use as a pre-commit check)
 *   node autoapply/pii-scan.js <path...>  scan specific files or folders
 *
 * Terms come from pii-denylist.txt at the repo root (gitignored - it is itself
 * personal). One term per line, case-insensitive substring match; lines starting
 * with # are comments; a line starting with `re:` is a regular expression
 * (e.g. `re:\bSmith\b` to avoid matching inside other words).
 *
 * Put in it: your name variants, email, phone (several formats), street, ZIP,
 * school, employers, personal URLs/handles, and any account ids. Exit code 1 on
 * any hit, so it can gate a commit:  node autoapply/pii-scan.js --staged || exit 1
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const LIST = path.join(ROOT, 'pii-denylist.txt');

if (!fs.existsSync(LIST)) {
  console.error('No pii-denylist.txt at the repo root - create one (see the header of this file). Nothing scanned.');
  process.exit(2);
}

const terms = fs.readFileSync(LIST, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#')).map(s => {
  if (s.startsWith('re:')) return { label: s, re: new RegExp(s.slice(3), 'i') };
  const esc = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { label: s, re: new RegExp(esc, 'i') };
});

function gitFiles(staged) {
  const args = staged ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR'] : ['ls-files', '--cached', '--others', '--exclude-standard'];
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean).map(f => path.join(ROOT, f));
}

function walk(p, out) {
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    for (const e of fs.readdirSync(p)) {
      if (e === '.git' || e === 'node_modules') continue;
      walk(path.join(p, e), out);
    }
  } else out.push(p);
  return out;
}

const args = process.argv.slice(2);
let files;
if (args.includes('--staged')) files = gitFiles(true);
else if (args.filter(a => !a.startsWith('--')).length) files = args.filter(a => !a.startsWith('--')).flatMap(a => walk(path.resolve(a), []));
else files = gitFiles(false);

const SKIP = /\.(png|jpe?g|gif|pdf|ico|woff2?|ttf|zip|enc)$/i;
let hits = 0;
for (const f of files) {
  if (SKIP.test(f) || !fs.existsSync(f) || path.resolve(f) === LIST) continue;
  const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const t of terms) {
      if (t.re.test(line)) {
        hits++;
        console.log(`${path.relative(ROOT, f)}:${i + 1}  [${t.label}]  ${line.trim().slice(0, 140)}`);
      }
    }
  });
}
console.log(hits ? `\n!! ${hits} hit(s) in ${files.length} file(s) - fix before publishing.` : `clean: ${files.length} file(s), ${terms.length} term(s).`);
process.exit(hits ? 1 : 0);
