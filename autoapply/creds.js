/* Credential store for application portals.
 *
 * User rule (2026-08-10): keep track of logins - never just reset a password
 * every time.
 *
 * The cost of not doing so: an account was created during an application, the
 * password was never written down, and recovering the portal four days later
 * meant a reset - which also silently invalidates whatever the old password was
 * on any other device. Do that across a dozen tenants and the account state
 * becomes unknowable.
 *
 * THE RULE: the moment an application creates an account, run
 *   node creds.js add <id> --company "X" --url "..." --password "..."
 * BEFORE moving on. Not at the end of the session, not "later" - the application
 * flow is the only moment the password is known for certain.
 *
 * ALWAYS `node creds.js get <id>` before attempting a portal login. A reset is a
 * last resort, and it must be followed immediately by `add` to record the new one.
 *
 *   node creds.js list                  every account, secrets masked
 *   node creds.js list --show           with passwords (careful)
 *   node creds.js get acme              one account, password in clear
 *   node creds.js find workday          search company/url/id
 *   node creds.js add <id> --company "Acme" --url "https://..." --password "..." [--email x] [--note "..."]
 *   node creds.js backup                timestamped copy outside the repo (your home folder,
 *                                       or AUTOAPPLY_CREDS_BACKUP_DIR)
 *
 * --email defaults to profile.json > contact.email.
 *
 * The store is credentials.json, gitignored, never committed. It holds live
 * passwords for real accounts, so it does not leave this machine.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { localDate } = require('./local-date.js');

const STORE = path.join(__dirname, 'credentials.json');
// The email every new account is created with: profile.json > contact.email.
const DEFAULT_EMAIL = require('./candidate').email || '';
// Backups go OUTSIDE the repo so a stray `git add -A` can never pick them up.
const BACKUP_DIR = process.env.AUTOAPPLY_CREDS_BACKUP_DIR || os.homedir();

// load() used to return an EMPTY store on ANY error, a JSON parse error
// included. One truncated write (or a half-synced cloud-drive copy) and the next
// `add` would save that empty store plus one account over every recorded login
// - and the file is gitignored, so there is no history to restore from. Found
// 2026-10-24. Only a file that does not exist yet is a fresh store; anything
// unreadable stops everything until a human looks at it.
const load = () => {
  let raw;
  try { raw = fs.readFileSync(STORE, 'utf8'); }
  catch (e) {
    if (e.code === 'ENOENT') return { _note: 'Local only. Never commit. See creds.js.', accounts: [] };
    throw e;
  }
  let d;
  try { d = JSON.parse(raw); }
  catch (e) { throw new Error(`${STORE} is not valid JSON (${e.message}). Nothing was written. Restore it from ${path.join(BACKUP_DIR, 'credentials-backup-*.json')} before running creds.js again.`); }
  if (!d || !Array.isArray(d.accounts)) throw new Error(`${STORE} has no accounts array. Nothing was written.`);
  return d;
};

// Temp file + rename, so a crash mid-write leaves the old file intact instead of
// a truncated one. A repo inside a cloud-sync folder can briefly
// hold the file open, so a locked rename is retried rather than failed. The temp name ends in
// .swp because .gitignore already ignores *.swp - a leftover holds live
// passwords and must never be committable.
const save = d => {
  const tmp = STORE + '.swp';
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2));
  for (let i = 0; ; i++) {
    try { return fs.renameSync(tmp, STORE); }
    catch (e) {
      if (i >= 9 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) {
        throw new Error(`could not replace ${STORE} (${e.code}); the old file is untouched and the new data is in ${tmp}`);
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
};

const mask = p => (!p ? '(none)' : p.length <= 4 ? '****' : p.slice(0, 2) + '*'.repeat(Math.max(4, p.length - 4)) + p.slice(-2));

const args = process.argv.slice(2);
const cmd = args[0];
const flag = name => {
  const i = args.indexOf('--' + name);
  return i > -1 ? args[i + 1] : undefined;
};

let d;
try { d = load(); } catch (e) { console.error('!! ' + e.message); process.exit(1); }

if (!cmd || cmd === 'list') {
  const show = args.includes('--show');
  if (!d.accounts.length) return console.log('no accounts recorded yet');
  console.log(`${d.accounts.length} account(s):\n`);
  for (const a of d.accounts) {
    console.log(`  ${a.id.padEnd(18)} ${(a.company || '').slice(0, 26).padEnd(27)} ${show ? a.password : mask(a.password)}`);
    console.log(`  ${''.padEnd(18)} ${a.url || ''}`);
    if (a.note) console.log(`  ${''.padEnd(18)} note: ${a.note.slice(0, 110)}`);
    console.log('');
  }
  console.log(show ? '' : '(pass --show to reveal passwords)');
}

else if (cmd === 'get') {
  const a = d.accounts.find(x => x.id === args[1]);
  if (!a) {
    const near = d.accounts.filter(x => (x.id + x.company).toLowerCase().includes(String(args[1] || '').toLowerCase()));
    console.log(`no account "${args[1]}"` + (near.length ? `\ndid you mean: ${near.map(x => x.id).join(', ')}` : ''));
    process.exit(1);
  }
  console.log(JSON.stringify(a, null, 2));
}

else if (cmd === 'find') {
  const q = String(args[1] || '').toLowerCase();
  const hits = d.accounts.filter(a => JSON.stringify(a).toLowerCase().includes(q));
  if (!hits.length) return console.log(`nothing matching "${q}"`);
  hits.forEach(a => console.log(`  ${a.id.padEnd(18)} ${(a.company || '').padEnd(26)} ${a.url || ''}`));
}

else if (cmd === 'add') {
  const id = args[1];
  if (!id) { console.error('usage: node creds.js add <id> --company "X" --url "..." --password "..."'); process.exit(1); }
  const existing = d.accounts.find(a => a.id === id);
  const rec = {
    id,
    company: flag('company') || (existing && existing.company) || id,
    url: flag('url') || (existing && existing.url) || '',
    email: flag('email') || (existing && existing.email) || DEFAULT_EMAIL,
    password: flag('password') || (existing && existing.password) || '',
    note: flag('note') || (existing && existing.note) || '',
    updated: localDate(),
  };
  if (existing) {
    // Keep the old password visible in history rather than overwriting silently -
    // if a reset happened, knowing what it WAS explains a stale saved login later.
    rec.previous = [...(existing.previous || []), { password: existing.password, until: rec.updated }].slice(-5);
    Object.assign(existing, rec);
    console.log(`updated ${id}`);
  } else {
    d.accounts.push(rec);
    console.log(`added ${id}`);
  }
  d.accounts.sort((a, b) => a.id.localeCompare(b.id));
  save(d);
}

else if (cmd === 'backup') {
  // Never back up nothing. With no credentials.json, load() hands back an empty
  // store and the old `save(d)` here wrote it, then copied it over today's
  // backup - replacing the one good copy with zero accounts. load() has already
  // refused an unparseable file by the time we get here.
  if (!fs.existsSync(STORE) || !d.accounts.length) {
    console.error(`!! refusing to back up: ${STORE} ${fs.existsSync(STORE) ? 'has 0 accounts' : 'does not exist'}. Existing backups were left alone.`);
    process.exit(1);
  }
  const stamp = localDate();
  const dest = path.join(BACKUP_DIR, `credentials-backup-${stamp}.json`);
  fs.copyFileSync(STORE, dest);
  console.log(`backed up ${d.accounts.length} account(s) -> ${dest}`);
}

else {
  console.error('unknown command. try: list | get <id> | find <q> | add <id> ... | backup');
  process.exit(1);
}
