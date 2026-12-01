/* role-scope.js - which job titles are in scope for the user.
 *
 * One loader for autoapply/role-presets.json, shared by cs-filter.js, triage.js,
 * queue-rank.js and screen.js, so the field configuration is read and compiled in
 * exactly one place.
 *
 * What it reads from profile.json (through candidate.js):
 *   targetRoles.preset        the main field, a key of role-presets.json
 *   targetRoles.alsoPresets   more fields; a title is in scope if ANY preset keeps it
 *   targetRoles.keep / .kill  the user's own regex sources (case-insensitive).
 *                             kill wins over everything; keep rescues a title from
 *                             every preset's kill rules (not from the degree gate)
 *   hardFilters.excludeIfDegreeNotOffered   which graduate-only titles are skipped
 *   hardFilters.ineligibleProgramPatterns   programs restricted to a group the user
 *                             is not part of (skipped by triage.js, before any keep)
 *
 * An unknown preset name is a hard error: silently falling back to some default
 * would quietly skip every row in the user's real field.
 *
 *   node role-scope.js        print the resolved scope
 */
const fs = require('fs');
const path = require('path');
const candidate = require('./candidate.js');

const FILE = path.join(__dirname, 'role-presets.json');
const ALL = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const NAMES = Object.keys(ALL).filter(n => !n.startsWith('_'));

function rx(e, where) {
  const srcText = typeof e === 'string' ? e : e && e.re;
  if (typeof srcText !== 'string' || !srcText.trim()) {
    // An empty pattern is /(?:)/, which matches EVERY title - refuse it rather than
    // keep or kill the whole queue (same lesson as application-limits.json, 2026-09-14).
    throw new Error(`role-scope: empty or missing regex in ${where}: ${JSON.stringify(e)}`);
  }
  const flags = typeof e === 'string' ? 'i' : (e.flags ?? 'i');
  try { return new RegExp(srcText, flags); } catch (err) { throw new Error(`role-scope: bad regex in ${where}: /${srcText}/ - ${err.message}`); }
}
const list = (arr, where) => (arr || []).map((e, i) => rx(e, `${where}[${i}]`));

/* ---------- degree-level gate ------------------------------------------------ */
// Which graduate-only titles are out of reach. Taken from
// hardFilters.excludeIfDegreeNotOffered when present; otherwise inferred from the
// degree the user is pursuing (a bachelor's student excludes all three).
function degreeExclusions() {
  const P = candidate.profile || {};
  const hf = (P.hardFilters || {}).excludeIfDegreeNotOffered;
  let items = Array.isArray(hf) ? hf : null;
  if (!items) {
    const d = String((P.education || {}).degree || (P.education || {}).highestLevelOfEducation || "Bachelor's");
    if (/ph\.?\s*d|doctor/i.test(d)) items = [];
    else if (/master|\bmba\b|\bm\.?s\.?\b|m\.?eng/i.test(d)) items = ['PhD only'];
    else items = ["Master's only", 'PhD only', 'MBA'];
  }
  const s = items.join(' | ');
  return { masters: /master/i.test(s), phd: /ph\.?\s*d|doctor/i.test(s), mba: /\bmba\b/i.test(s) };
}
const DEGREE = degreeExclusions();
const GRAD_WORDS = [DEGREE.masters && "master'?s", DEGREE.mba && 'mba', DEGREE.masters && 'graduate', DEGREE.phd && 'phd'].filter(Boolean);
// Same shape as the original /\b(master'?s|mba|graduate|phd)\b/i for a bachelor's student.
const GRAD_GATE_RE = GRAD_WORDS.length ? new RegExp('\\b(' + GRAD_WORDS.join('|') + ')\\b', 'i') : null;
const GRAD_GATE_WHY = 'requires a graduate student';

/* ---------- presets ---------------------------------------------------------- */
function compile(name) {
  const p = ALL[name];
  if (!p || name.startsWith('_')) {
    throw new Error(`role-scope: unknown preset "${name}" in profile.json > targetRoles. Valid presets: ${NAMES.join(', ')}`);
  }
  const where = `role-presets.json > ${name}`;
  const kill = (p.kill || []).map((e, i) => {
    if (e && e.gate === 'graduate') return { gate: 'graduate', why: e.why || GRAD_GATE_WHY };
    return { re: rx(e, `${where}.kill[${i}]`), why: (typeof e === 'object' && e.why) || null, rescue: (typeof e === 'object' && e.rescue) || null };
  });
  if (!kill.some(k => k.gate)) kill.push({ gate: 'graduate', why: GRAD_GATE_WHY });
  const r = p.rescue || {};
  const opt = (v, w) => (v ? rx(v, w) : null);
  const t = p.triage;
  return {
    name,
    label: p.label || name,
    skipPrefix: p.skipPrefix || null,
    noSignal: p.noSignal || `no ${p.label || name} signal in the title`,
    keep: list(p.keep, `${where}.keep`),
    kill,
    rescue: {
      strong: opt(r.strong, `${where}.rescue.strong`),
      clear: opt(r.clear, `${where}.rescue.clear`),
      clearExcept: opt(r.clearExcept, `${where}.rescue.clearExcept`),
      toolingRole: opt(r.toolingRole, `${where}.rescue.toolingRole`),
      toolingContext: opt(r.toolingContext, `${where}.rescue.toolingContext`),
    },
    core: p.core ? list(p.core, `${where}.core`) : null,
    adjacent: p.adjacent ? list(p.adjacent, `${where}.adjacent`) : null,
    triage: t ? {
      off: (t.off || []).map((e, i) => ({ re: rx(e, `${where}.triage.off[${i}]`), why: e.why || 'out of scope' })),
      keep: list(t.keep, `${where}.triage.keep`),
      keepUnless: opt(t.keepUnless, `${where}.triage.keepUnless`),
      companyOff: (t.companyOff || []).map((e, i) => ({ re: rx(e, `${where}.triage.companyOff[${i}]`), why: e.why || 'out of scope' })),
      companyOffUnlessTitle: opt(t.companyOffUnlessTitle, `${where}.triage.companyOffUnlessTitle`),
    } : null,
  };
}

const roles = candidate.roles || {};
const names = [...new Set([roles.preset || 'software', ...(Array.isArray(roles.alsoPresets) ? roles.alsoPresets : [])].map(s => String(s).trim()).filter(Boolean))];
const presets = names.map(compile);
const label = presets.map(p => p.label).join(' + ');
// "Not a CS role" stays the note prefix only when software is the ONLY preset, so a
// finance or mechanical user never sees a CS-specific skip reason.
const skipPrefix = presets.length === 1 && presets[0].skipPrefix ? presets[0].skipPrefix : `Out of scope for ${label}`;

const userKeep = list(roles.keep, 'profile.json > targetRoles.keep');
const userKill = list(roles.kill, 'profile.json > targetRoles.kill');

// Programs restricted to a group the user does not belong to (e.g. a women-only or
// HBCU program for someone outside it). Applying would be an untrue application.
// Empty by default: the kit never guesses who is eligible for what.
const ineligiblePrograms = list(((candidate.profile || {}).hardFilters || {}).ineligibleProgramPatterns, 'profile.json > hardFilters.ineligibleProgramPatterns')
  .map(re => ({ re, why: 'affinity program - not eligible' }));

// Skip-note prefixes this filter has ever written, for --restore-report.
const SKIP_NOTE = /^(Not a CS role|Out of scope for [^:]*):/;

module.exports = {
  ALL, NAMES, names, presets, label, skipPrefix, userKeep, userKill, ineligiblePrograms,
  DEGREE, GRAD_GATE_RE, GRAD_GATE_WHY, SKIP_NOTE, compile,
};

if (require.main === module) {
  console.log(`presets:   ${names.join(', ')}  (${label})`);
  console.log(`skip note: "${skipPrefix}: <reason>."`);
  console.log(`degree gate: ${GRAD_GATE_RE ? GRAD_GATE_RE.source : '(off)'}`);
  console.log(`user keep: ${userKeep.length}, user kill: ${userKill.length}, ineligible-program patterns: ${ineligiblePrograms.length}`);
  for (const p of presets) console.log(`  ${p.name.padEnd(13)} keep ${p.keep.length}, kill ${p.kill.length}${p.triage ? ', triage ' + p.triage.off.length + ' off-rules' : ''}`);
}
