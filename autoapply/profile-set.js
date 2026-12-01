/* profile-set.js - change profile.json safely (no hand-edited JSON, no broken commas).
 *
 *   node autoapply/profile-set.js <dot.path> <value>        set one field
 *   node autoapply/profile-set.js --append <dot.path> <value>  push onto an array (e.g. experience)
 *   node autoapply/profile-set.js --remove <dot.path>        delete a field / array element
 *   node autoapply/profile-set.js --confirm <dot.path> [...] keep the current value, mark it as the user's choice
 *   node autoapply/profile-set.js --get <dot.path>           print a value
 *
 * <value> is parsed as JSON when it is valid JSON (true, 3, null, ["a","b"], {"k":1}, "quoted"),
 * otherwise taken as a plain string. Array elements use numbers in the path: experience.0.company
 *
 * Every set/append/confirm records the path in _meta.confirmed, which is how profile-check.js
 * knows a default was chosen by the user rather than left over from the example.
 */
const fs = require('fs');
const path = require('path');

const FILE = process.env.AUTOAPPLY_PROFILE || path.join(__dirname, 'profile.json');
if (!fs.existsSync(FILE)) { console.error('No profile.json yet - run: node autoapply/setup.js'); process.exit(2); }
const P = JSON.parse(fs.readFileSync(FILE, 'utf8'));

const args = process.argv.slice(2);
const flag = args[0] && args[0].startsWith('--') ? args.shift() : '--set';
const parse = v => { try { return JSON.parse(v); } catch (e) { return v; } };
const keys = p => String(p || '').split('.').filter(Boolean).map(k => (/^\d+$/.test(k) ? Number(k) : k));

function parentOf(p, create) {
  const ks = keys(p);
  if (!ks.length) throw new Error('empty path');
  let o = P;
  for (let i = 0; i < ks.length - 1; i++) {
    const k = ks[i];
    if (o[k] === undefined || o[k] === null) {
      if (!create) return [null, ks[ks.length - 1]];
      o[k] = typeof ks[i + 1] === 'number' ? [] : {};
    }
    o = o[k];
  }
  return [o, ks[ks.length - 1]];
}

function markConfirmed(p) {
  P._meta = P._meta || {};
  const set = new Set(P._meta.confirmed || []);
  set.add(p);
  P._meta.confirmed = [...set].sort();
}

function save() {
  const tmp = FILE + '.swp';
  fs.writeFileSync(tmp, JSON.stringify(P, null, 2) + '\n');
  JSON.parse(fs.readFileSync(tmp, 'utf8')); // refuse to replace the profile with something unparseable
  fs.renameSync(tmp, FILE);
}

if (flag === '--get') {
  const [o, k] = parentOf(args[0], false);
  console.log(JSON.stringify(o ? o[k] : undefined, null, 2));
  process.exit(0);
}
if (flag === '--confirm') {
  if (!args.length) { console.error('usage: --confirm <path> [...]'); process.exit(1); }
  for (const p of args) { markConfirmed(p); console.log('confirmed ' + p); }
  save();
  process.exit(0);
}
if (flag === '--remove') {
  const [o, k] = parentOf(args[0], false);
  if (!o || !(k in o)) { console.error('not found: ' + args[0]); process.exit(1); }
  if (Array.isArray(o)) o.splice(k, 1); else delete o[k];
  save();
  console.log('removed ' + args[0]);
  process.exit(0);
}
if (flag === '--append') {
  const [o, k] = parentOf(args[0], true);
  if (!Array.isArray(o[k])) o[k] = o[k] === undefined || o[k] === null ? [] : [o[k]];
  o[k].push(parse(args.slice(1).join(' ')));
  markConfirmed(args[0]);
  save();
  console.log(`appended to ${args[0]} (now ${o[k].length} item(s))`);
  process.exit(0);
}
if (flag === '--set') {
  if (args.length < 2) { console.error('usage: node autoapply/profile-set.js <dot.path> <value>'); process.exit(1); }
  const p = args[0];
  const v = parse(args.slice(1).join(' '));
  const [o, k] = parentOf(p, true);
  const before = o[k];
  o[k] = v;
  markConfirmed(p);
  save();
  console.log(`${p}: ${JSON.stringify(before)} -> ${JSON.stringify(v)}`);
  process.exit(0);
}
console.error('unknown flag ' + flag);
process.exit(1);
