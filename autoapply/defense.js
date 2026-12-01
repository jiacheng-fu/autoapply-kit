/* Defense contractors - an OPT-IN exclusion.
 *
 * Some people do not want to work for weapons / military-systems companies (moral
 * reasons, or because most of those roles need US citizenship and a clearance).
 * When profile.json > preferences.excludeDefenseContractors is true:
 *   - triage.js marks matching 'new' / 'opened' rows skipped on every run, so future
 *     scans cannot re-queue them;
 *   - queue-rank.js puts them in bucket 5, never surfaced.
 * When it is false (the default), this list changes nothing.
 *
 * Matched against the COMPANY name only, never the title.
 *
 * Scope: companies whose core business is weapons, military systems, or defense /
 * national-security services, plus the government weapons labs. Deliberately NOT here
 * (mixed commercial companies with a defense arm): Boeing, Honeywell, GE Aerospace,
 * Rocket Lab, Astranis, Skydio, SpaceX, Microsoft/Amazon/Google. To drop any of those
 * too, add them here - one edit, every script follows.
 *
 *   node defense.js     report which rows in state.json match (no writes)
 */
const DEFENSE = new RegExp('^(' + [
  'anduril', 'andurilindustries', 'shield\\s*ai', 'shield$', 'saronic', 'epirus', 'castelion', 'hadrian',
  'palantir', 'lockheed', 'northrop', 'raytheon', 'rtx', 'collins aerospace', 'pratt\\s*&?\\s*whitney',
  'general dynamics', 'gdit', 'gdms', 'electric boat', 'bae systems', 'l3\\s*harris', 'l3harris', 'harris corp',
  'leidos', 'kudu dynamics', 'saic', 'science applications international', 'booz\\s*allen', 'caci',
  'mantech', 'peraton', 'parsons', 'kbr', 'huntington ingalls', 'textron', 'kratos', 'aerovironment',
  'mercury systems', 'curtiss[- ]wright', 'elbit', 'sierra nevada', 'johns hopkins applied physics',
  'jhu\\s*apl', 'mitre', 'the aerospace corporation', 'aerospace corporation', 'lincoln laborator',
  'sandia national', 'los alamos', 'lawrence livermore', 'draper', 'vectrus', 'v2x', 'amentum', 'bwx',
  'oshkosh defense', 'am general', 'rheinmetall', 'thales', 'leonardo drs', 'drs technologies',
  'fortem', 'red 6', 'rebellion defense', 'second front', 'istari', 'scale ai federal', 'govini',
  'two six technologies', 'two six labs', 'blue halo', 'bluehalo', 'arcfield', 'sierra space defense',
  'aechelon',
  // Workday tenant slugs and small defense primes the company-name list missed
  // (found by a Workday liveness sweep, 2026-11-12). avav = AeroVironment's ticker/tenant;
  // globalhr = RTX's Workday tenant (Collins/Raytheon reqs, e.g. 'Helmet Displays');
  // 'aerospace$' = The Aerospace Corp tenant; leonardo is anchored so Leonardo.Ai (the
  // image startup) is NOT caught.
  'avav$', 'globalhr$', 'radiance\\s*tech', 'leonardo$', 'leonardo (us|uk|s\\.?p\\.?a)', 'aerospace$',
  'raft$', 'raft company', 'covar$', 'allen control systems', 'chaos industries', 'voyager technologies',
  'amca$', 'integrate space',
  // Forterra (formerly Robotic Research) - its own posting says "unleashing autonomy at
  // scale to transform the battlefield" and "Forterra delivers weapons, sensors, and battlefield effects".
  'forterra\\b',
  // Saab (Saab AB / Saab Inc, East Syracuse NY) - Gripen fighters, Carl-Gustaf weapons, military radar.
  'saab\\b',
  // Austal USA (Mobile AL) - builds Littoral Combat Ships, Expeditionary Fast Transports and submarine
  // modules for the US Navy.
  'austal\\b',
].join('|') + ')', 'i');

const isDefense = company => DEFENSE.test(String(company || '').trim());

// The question every script actually asks: should this company's rows be dropped?
// Only when the user opted in.
const enabled = () => !!require('./candidate.js').prefs.excludeDefense;
const excluded = company => enabled() && isDefense(company);

module.exports = { DEFENSE, isDefense, excluded, enabled };

if (require.main === module) {
  // Report: what would be dropped (no writes).
  const path = require('path');
  const s = JSON.parse(require('fs').readFileSync(process.env.AUTOAPPLY_STATE || path.join(__dirname, 'state.json'), 'utf8'));
  console.log(`preferences.excludeDefenseContractors = ${enabled()}${enabled() ? '' : ' - nothing below is dropped'}`);
  const by = {};
  for (const r of Object.values(s.items)) if (isDefense(r.company)) (by[r.status] = by[r.status] || []).push(r);
  for (const [st, rows] of Object.entries(by)) {
    const cos = {}; rows.forEach(r => { cos[r.company] = (cos[r.company] || 0) + 1; });
    console.log(st.padEnd(10), rows.length, JSON.stringify(cos));
  }
}
