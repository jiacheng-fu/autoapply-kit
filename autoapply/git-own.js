/* git-own.js - make a freshly cloned copy of this kit YOURS, safely.
 *
 *   node autoapply/git-own.js            check only: report remotes, identity, gh login, what to do next
 *   node autoapply/git-own.js --detach   rename the cloned-from remote to `upstream` and make it pull-only
 *   node autoapply/git-own.js --create <repo-name>
 *                                        create a PRIVATE repo under the signed-in GitHub account (gh CLI),
 *                                        set it as `origin`, and push. Requires `gh auth login` first.
 *
 * Why: a clone's `origin` points at the repo you cloned FROM. Pushing there would publish your
 * commits into someone else's repository (or fail noisily). After --detach, `git pull upstream`
 * still brings in kit updates, while `git push` goes only to your own private repo.
 *
 * Your personal data files (profile.json, state.json, credentials.json, resume, NEXT.md...) are
 * gitignored either way, so even your private repo holds only code unless you change .gitignore.
 */
const { execFileSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const sh = (cmd, args, opts = {}) => {
  try {
    return execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
  } catch (e) {
    return null;
  }
};

const args = process.argv.slice(2);
const remotes = (sh('git', ['remote', '-v']) || '').split(/\r?\n/).filter(Boolean);
const has = name => remotes.some(r => r.startsWith(name + '\t'));
const urlOf = name => { const r = remotes.find(x => x.startsWith(name + '\t') && /\(fetch\)/.test(x)); return r ? r.split('\t')[1].replace(/\s*\(fetch\)$/, '') : null; };
const ghUser = sh('gh', ['api', 'user', '--jq', '.login']);
const ghInstalled = sh('gh', ['--version']) !== null;

if (sh('git', ['rev-parse', '--is-inside-work-tree']) !== 'true') {
  console.log('This folder is not a git repository. (Downloaded as a ZIP?) Run: git init && git add -A && git commit -m "start"');
  process.exit(1);
}

if (args[0] === '--detach') {
  if (has('upstream')) { console.log('upstream already exists: ' + urlOf('upstream') + ' - nothing to do.'); process.exit(0); }
  if (!has('origin')) { console.log('No origin remote - nothing to detach.'); process.exit(0); }
  const from = urlOf('origin');
  sh('git', ['remote', 'rename', 'origin', 'upstream']);
  sh('git', ['remote', 'set-url', '--push', 'upstream', 'DISABLED-pull-only']);
  console.log(`Renamed origin -> upstream (${from}). Pushing to it is disabled; "git pull upstream <branch>" still fetches kit updates.`);
  process.exit(0);
}

if (args[0] === '--create') {
  const name = args[1];
  if (!name) { console.error('usage: node autoapply/git-own.js --create <repo-name>'); process.exit(1); }
  if (!ghInstalled) { console.error('GitHub CLI (gh) is not installed. Windows: winget install --id GitHub.cli   Mac: brew install gh'); process.exit(1); }
  if (!ghUser) { console.error('Not signed in to GitHub. Run: gh auth login   (choose GitHub.com, HTTPS, login with a web browser)'); process.exit(1); }
  if (has('origin')) { console.error('An origin remote already exists (' + urlOf('origin') + '). Run --detach first if it is the repo you cloned from.'); process.exit(1); }
  const out = sh('gh', ['repo', 'create', name, '--private', '--source', ROOT, '--remote', 'origin', '--push']);
  if (out === null) { console.error('gh repo create failed - run it by hand to see why: gh repo create ' + name + ' --private --source . --remote origin --push'); process.exit(1); }
  console.log(out);
  console.log(`Created PRIVATE repo ${ghUser}/${name} and pushed. From now on "git push" goes there.`);
  process.exit(0);
}

// Check-only report.
const ident = { name: sh('git', ['config', 'user.name']), email: sh('git', ['config', 'user.email']) };
console.log('remotes:');
for (const r of remotes) console.log('  ' + r);
if (!remotes.length) console.log('  (none)');
console.log(`git identity: ${ident.name || '(unset)'} <${ident.email || 'unset'}>`);
console.log(`GitHub CLI: ${ghInstalled ? 'installed' : 'NOT installed'}${ghUser ? ', signed in as ' + ghUser : ghInstalled ? ', not signed in' : ''}`);
console.log('\nNext:');
if (has('origin') && !has('upstream')) console.log('  - origin is probably the repo this was cloned FROM. Run: node autoapply/git-own.js --detach');
if (!ghInstalled) console.log('  - Install the GitHub CLI (Windows: winget install --id GitHub.cli | Mac: brew install gh)');
if (ghInstalled && !ghUser) console.log('  - Sign in: gh auth login (GitHub.com > HTTPS > login with a web browser). No account? Create one at https://github.com/signup first.');
if (ghUser && !/@users.noreply.github.com$/i.test(ident.email || '')) console.log(`  - Commits would carry ${ident.email || 'no email'}. Set a private, repo-only identity: git config user.name "${ghUser}" && git config user.email "<id>+${ghUser}@users.noreply.github.com" (gh api user --jq .id gives <id>)`);
if (ghUser && !has('origin')) console.log('  - Create your private copy: node autoapply/git-own.js --create autoapply');
if (has('upstream') && has('origin')) console.log('  - All set: push to origin (yours, private), pull kit updates from upstream.');
