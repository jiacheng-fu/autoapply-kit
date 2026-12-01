/* candidate.js - the ONE place scripts learn who they are applying for.
 *
 * Every personal fact the pipeline used to hard-code (name, graduation date,
 * target term, work authorization, field of study, timezone, preferences) is
 * read from autoapply/profile.json here and exported as plain values. Scripts
 * must import from this module instead of writing literals like "2027" or a
 * name into code - that is what keeps the repo shareable.
 *
 * profile.json is gitignored. If it does not exist yet, profile.example.json is
 * loaded instead and `isExample` is true (scripts that write applications should
 * refuse to run in that state - see requireRealProfile()).
 */
const fs = require('fs');
const path = require('path');

const PROFILE = path.join(__dirname, 'profile.json');
const EXAMPLE = path.join(__dirname, 'profile.example.json');

function load() {
  const file = fs.existsSync(PROFILE) ? PROFILE : EXAMPLE;
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { raw, isExample: file === EXAMPLE };
}

const { raw: P, isExample } = load();

const get = (p, dflt) => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), P) ?? dflt;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function parseYm(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{1,2})/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  return { year, month, monthName: MONTHS[month - 1], label: MONTHS[month - 1] + ' ' + year, ym: m[1] + '-' + String(month).padStart(2, '0') };
}

const first = get('identity.legalFirstName', '');
const last = get('identity.legalLastName', '');

const candidate = {
  profile: P,
  isExample,
  name: {
    first,
    last,
    full: get('identity.legalFullName', (first + ' ' + last).trim()),
    preferred: get('identity.preferredFirstName', null),
  },
  email: get('contact.email', ''),
  phone: get('contact.phone', ''),
  // Graduation: drives "graduating between X and Y" eligibility checks.
  grad: parseYm(get('education.expectedGraduationDate')) || parseYm('2028-05'), // fallback only if the profile has no date (onboarding fills it)
  coopGrad: parseYm(get('education.coopExpectedGraduationDate')),
  classStanding: get('education.classStanding', null),
  // Target term: the season/year every term check looks for.
  target: (() => {
    const season = get('logistics.targetSeason', 'Summer');
    const year = Number(get('logistics.targetYear', 2027));
    return { season, year, label: season + ' ' + year, yy: String(year).slice(2) };
  })(),
  workAuth: {
    citizen: !!get('workAuthorization.isUSCitizen', false),
    permanentResident: !!get('workAuthorization.isUSPermanentResident', false),
    needsSponsorship: !!(get('workAuthorization.requiresSponsorshipNow', false) || get('workAuthorization.requiresSponsorshipFuture', false)),
    clearanceEligible: get('workAuthorization.canObtainSecurityClearance', !!get('workAuthorization.isUSCitizen', false)),
  },
  tz: get('logistics.timezone', 'America/New_York'),
  roles: {
    preset: get('targetRoles.preset', 'software'),
    alsoPresets: get('targetRoles.alsoPresets', []),
    keep: get('targetRoles.keep', []),
    kill: get('targetRoles.kill', []),
    includeCoops: get('targetRoles.includeCoops', true),
  },
  prefs: {
    excludeDefense: !!get('preferences.excludeDefenseContractors', false),
    deprioritize: get('preferences.deprioritizeCompanyKinds', []),
    focusTiers: get('preferences.focusTiers', true),
    offerBar: get('preferences.offerBar', null),
  },
  relocationRule: get('logistics.relocationRule', null),
  acceptedOffer: get('logistics.acceptedOffer', null),
  // File naming for the tailored resume: First_Last_Resume.pdf
  resumeFileBase: ((first || 'My') + '_' + (last || 'Resume')).replace(/[^A-Za-z0-9_-]+/g, '_') + '_Resume',
};

/** Call at the top of any script that types into a real application. */
candidate.requireRealProfile = function requireRealProfile(scriptName) {
  if (!isExample) return;
  console.error(`!! ${scriptName || 'this script'}: autoapply/profile.json does not exist - only the EXAMPLE profile is loaded.`);
  console.error('   Run `node autoapply/setup.js`, fill in profile.json with your real answers, then retry.');
  process.exit(2);
};

module.exports = candidate;

if (require.main === module) {
  const c = { ...candidate };
  delete c.profile;
  console.log(JSON.stringify(c, null, 2));
}
