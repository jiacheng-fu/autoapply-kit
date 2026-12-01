/* profile-check.js - what is still missing from profile.json, as questions.
 *
 *   node autoapply/profile-check.js          human-readable checklist, grouped by section
 *   node autoapply/profile-check.js --json   machine-readable (Claude uses this during onboarding)
 *
 * Exit 0 = profile is complete. Exit 1 = gaps remain. Exit 2 = no profile.json yet (run setup.js).
 *
 * Three kinds of gap:
 *   MISSING  - still a placeholder from profile.example.json ("Alex", "YYYY-MM-DD", "Your Major"...)
 *              or empty where the pipeline needs a value. Must be asked.
 *   CONFIRM  - a real-looking DEFAULT that is personal (work authorization, graduation date, EEO
 *              choices, target term...). Ask once; keeping the default is fine, but it must be the
 *              user's choice. `node autoapply/profile-set.js --confirm <path>` records that.
 *   (ok)     - set by the user, or confirmed.
 *
 * Claude: never make the user edit JSON. Ask these in small batches (3-5), in plain language,
 * and write each answer with profile-set.js. Re-run until this exits 0.
 */
const fs = require('fs');
const path = require('path');

const PROFILE = process.env.AUTOAPPLY_PROFILE || path.join(__dirname, 'profile.json');
const EXAMPLE = path.join(__dirname, 'profile.example.json');

if (!fs.existsSync(PROFILE)) {
  console.log('No autoapply/profile.json yet. Run: node autoapply/setup.js');
  process.exit(2);
}
const P = JSON.parse(fs.readFileSync(PROFILE, 'utf8'));
const E = JSON.parse(fs.readFileSync(EXAMPLE, 'utf8'));
const confirmed = new Set(((P._meta || {}).confirmed) || []);

const PLACEHOLDER = /(\bexample\b|^Alex\b|YYYY|Your Major|Your Name|your-handle|Springfield|Sangamon|^State University|Closest taxonomy|Paste a short sample|Course \d|One or two sentences|Did a concrete thing|Did another concrete thing|What it does and one result|Tools or methods used|^Example |555\) 010|5550100000|123 Example|62701)/i;

// Personal fields whose example DEFAULT must still be confirmed by the user.
const CONFIRM_PATHS = [
  'identity.isOver18',
  'workAuthorization.citizenshipStatus', 'workAuthorization.isUSCitizen', 'workAuthorization.isUSPermanentResident',
  'workAuthorization.countryOfCitizenship', 'workAuthorization.authorizedToWorkInUS',
  'workAuthorization.requiresSponsorshipNow', 'workAuthorization.requiresSponsorshipFuture', 'workAuthorization.canObtainSecurityClearance',
  'education.degree', 'education.degreeFull', 'education.startDateMonth', 'education.startDateYear',
  'education.expectedGraduationDate', 'education.expectedGraduationLabel', 'education.gpa', 'education.gpaScale',
  'education.classStanding', 'education.highestLevelOfEducation', 'education.returningToSchoolAfterInternship',
  'targetRoles.preset', 'targetRoles.includeCoops',
  'logistics.targetSeason', 'logistics.targetYear', 'logistics.earliestStartDate', 'logistics.latestEndDate', 'logistics.timezone',
  'logistics.willingToRelocate', 'logistics.preferredLocations', 'logistics.requiresRelocationAssistance',
  'logistics.willingToTravel', 'logistics.travelPercentage', 'logistics.hasValidDriversLicense',
  'preferences.excludeDefenseContractors',
  'voluntaryDisclosures.gender', 'voluntaryDisclosures.hispanicOrLatino', 'voluntaryDisclosures.raceEthnicity',
  'voluntaryDisclosures.veteranStatus', 'voluntaryDisclosures.disabilityStatus',
  'consents.smsTextMessages', 'consents.backgroundCheck',
];

// Plain-language question for each path (prefix match: the longest matching key wins).
const ASK = {
  'identity.legalFirstName': 'Your legal first name, exactly as on your ID?',
  'identity.legalLastName': 'Your legal last name?',
  'identity.legalFullName': 'Your full legal name as it should appear on applications?',
  'identity.dateOfBirth': 'Date of birth (some forms require it; it stays on your computer)?',
  'identity.isOver18': 'Are you 18 or older?',
  'contact': 'Your email, phone number and mailing address (these go on every application)?',
  'workAuthorization': 'Work authorization: are you a U.S. citizen, a permanent resident (green card), or on a visa? Will you ever need visa sponsorship? (This decides which postings you are eligible for.)',
  'education.school': 'Which school do you attend (official name)?',
  'education.major': 'Your major (and minor, if any)?',
  'education.fieldOfStudy': 'Your field of study as forms should show it (usually your major)?',
  'education.fieldOfStudyFallbacks': 'If a form has no exact match for your major, which close options are acceptable?',
  'education.expectedGraduationDate': 'When do you expect to graduate (month and year)?',
  'education.gpa': 'Your GPA and its scale (e.g. 3.6 / 4.0)? Many forms ask; you can choose to leave it off.',
  'education.classStanding': 'What year are you (Freshman/Sophomore/Junior/Senior) - the one you want forms to show?',
  'education.relevantCoursework': 'A few relevant courses you have taken (optional)?',
  'education': 'Confirm your degree type, start date and whether you return to school after the internship.',
  'experience': 'Your jobs/internships/roles (I can read these from your resume).',
  'projects': 'Projects you want on applications (I can read these from your resume).',
  'links.linkedin': 'Your LinkedIn URL (or say you do not have one)?',
  'links': 'Any other links to show employers (portfolio, GitHub, personal site)?',
  'targetRoles': 'What kind of internships do you want (field, e.g. finance, mechanical engineering, marketing)? Also open to co-ops (a semester off school working)?',
  'logistics.targetSeason': 'Which internship term are you applying for (e.g. Summer 2027)?',
  'logistics': 'Where are you willing to work (anywhere in the US? specific cities?), earliest start / latest end dates, and your time zone?',
  'preferences': 'Any companies or industries you never want to apply to (e.g. defense contractors)?',
  'voluntaryDisclosures': 'Optional demographic questions (gender, race/ethnicity, veteran, disability). "Decline to answer" is always fine - what do you want forms to say?',
  'consents': 'OK to agree to text-message updates and background checks when an application asks?',
  'documents': 'Do you have a resume file (PDF/Word) I can read? A transcript (some applications require one)?',
  'answerBank.skillsForForms': 'Skills employers should see (software, tools, certifications) - only things on your resume?',
  'answerBank.languagesSpoken': 'Languages you speak and how well?',
  'answerBank': 'A one-line summary of your strongest project or accomplishment?',
  'voiceProfile.sourceOfTruth': 'Paste something you wrote yourself (an essay paragraph, a cover letter) so written answers sound like you.',
};

function askFor(p) {
  let best = '';
  for (const k of Object.keys(ASK)) if ((p === k || p.startsWith(k + '.')) && k.length > best.length) best = k;
  return best ? ASK[best] : null;
}

const SKIP_TOP = new Set(['_meta', 'learnedAnswers', 'questionPatterns', 'neverAutoAnswer', 'retiredAnswers', 'openQuestionsForUser', 'unknownQuestionPolicy', 'hardFilters']);
const SKIP_PATH = /^(voiceProfile\.(carryOver|neverUse|lengthGuide|_rule)|logistics\.relocationRule|targetRoles\.(keep|kill|alsoPresets|seniority)|answerBank\.selfRatings)/;

const gaps = [];
function walk(obj, ex, pre) {
  if (obj === null || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith('_')) continue;
    const p = pre ? pre + '.' + k : k;
    if (!pre && SKIP_TOP.has(k)) continue;
    if (SKIP_PATH.test(p)) continue;
    const exv = ex && typeof ex === 'object' ? ex[k] : undefined;
    if (Array.isArray(v)) {
      const flat = JSON.stringify(v);
      if (PLACEHOLDER.test(flat)) gaps.push({ path: p, kind: 'MISSING', value: flat.slice(0, 80) });
      continue;
    }
    if (v && typeof v === 'object') { walk(v, exv, p); continue; }
    if (typeof v === 'string' && PLACEHOLDER.test(v)) { gaps.push({ path: p, kind: 'MISSING', value: v }); continue; }
    if (CONFIRM_PATHS.includes(p) && !confirmed.has(p) && JSON.stringify(v) === JSON.stringify(exv)) gaps.push({ path: p, kind: 'CONFIRM', value: v });
  }
}
walk(P, E, '');

// Files the pipeline needs.
const ROOT = path.resolve(__dirname, '..');
const docs = P.documents || {};
if (!docs.resumeHtml || !fs.existsSync(path.join(ROOT, docs.resumeHtml))) gaps.push({ path: 'documents.resumeHtml', kind: 'MISSING', value: 'resume HTML not found: ' + (docs.resumeHtml || '(unset)') });
if (!docs.resume || !fs.existsSync(path.join(ROOT, docs.resume))) gaps.push({ path: 'documents.resume', kind: 'MISSING', value: 'resume PDF not built yet: ' + (docs.resume || '(unset)') + ' (node resume/convert-to-pdf.js)' });

for (const g of gaps) g.ask = askFor(g.path);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ complete: gaps.length === 0, missing: gaps.filter(g => g.kind === 'MISSING').length, confirm: gaps.filter(g => g.kind === 'CONFIRM').length, gaps }, null, 2));
  process.exit(gaps.length ? 1 : 0);
}

if (!gaps.length) {
  console.log('profile.json is complete. (Re-check after big life changes: new job, new grad date, accepted offer.)');
  process.exit(0);
}
const bySection = {};
for (const g of gaps) (bySection[g.path.split('.')[0]] = bySection[g.path.split('.')[0]] || []).push(g);
console.log(`profile.json: ${gaps.filter(g => g.kind === 'MISSING').length} missing, ${gaps.filter(g => g.kind === 'CONFIRM').length} to confirm\n`);
for (const [sec, list] of Object.entries(bySection)) {
  console.log('## ' + sec);
  const asked = new Set();
  for (const g of list) {
    console.log(`  ${g.kind.padEnd(7)} ${g.path} = ${JSON.stringify(g.value)}`);
    if (g.ask && !asked.has(g.ask)) { console.log('          ask: ' + g.ask); asked.add(g.ask); }
  }
  console.log('');
}
console.log('Write answers with: node autoapply/profile-set.js <path> <value>   (keep a default: --confirm <path>)');
process.exit(1);
