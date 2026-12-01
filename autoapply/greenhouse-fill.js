/* Greenhouse application filler.
 *
 * Greenhouse forms are React (react-select) and every hard-won lesson here is
 * about that: labels are not where you expect, and option menus are portals that
 * outlive the control that opened them.
 *
 * Proven one-pass on a live Greenhouse internship form (30/30 fields).
 *
 * Usage from a Playwright run:
 *   const { RESOLVE_LABELS, PICK, VERIFY, RULES, STD } = require('./greenhouse-fill');
 *   // paste each string into browser_run_code_unsafe, or copy the logic inline
 *
 * RULES / STD are built from profile.json (via candidate.js) at require time -
 * nothing about the applicant is hard-coded in this file. The browser-side
 * filler templates in fillers/ (built by `node fillers/build.js`) follow the
 * same rules.
 */

const path = require('path');   // for the repo-relative STD.resumePath / transcriptPath

// ---------------------------------------------------------------------------
// LESSON 1 - label resolution, in strict order.
// A combobox's own innerText is "Select...", so an ancestor walk returns the
// placeholder, not the question. Three strategies, first hit wins.
// ---------------------------------------------------------------------------
const RESOLVE_LABELS = `
async (page) => page.evaluate(() => {
  const clean = s => (s||'').replace(/\\s+/g,' ').trim();
  const out = [];
  document.querySelectorAll('[class*="select__control"]').forEach(c => {
    const inp = c.querySelector('input');
    const id  = inp ? (inp.id || '(noid)') : '(noinput)';
    let q = '';
    if (inp && inp.id) {                                   // 1. label[for=id]
      const l = document.querySelector('label[for="' + CSS.escape(inp.id) + '"]');
      if (l) q = clean(l.innerText);
    }
    if (!q) {                                              // 2. ancestor's label/legend
      let n = c;
      for (let k=0;k<5&&n&&!q;k++) {
        n = n.parentElement; if (!n) break;
        const l = n.querySelector('label, legend');
        if (l && !l.contains(c)) q = clean(l.innerText);
      }
    }
    if (!q) {                                              // 3. nearest previous sibling
      let p = c.parentElement && c.parentElement.previousElementSibling;
      while (p && !q) { q = clean(p.innerText); p = p.previousElementSibling; }
    }
    out.push({ id, q: q.slice(0,150), required: /\\*/.test(q) });
  });
  return out;
})`;

// ---------------------------------------------------------------------------
// LESSON 2 - scope option enumeration to the menu THIS control owns.
//
// A document-wide '[role=option]' query returns whatever portal is still
// mounted. On one tenant that meant an unrelated Yes/No question enumerated the phone
// country list (Afghanistan+93, Aland Islands+358, ...) and would have been
// answered from it. react-select sets aria-controls on the input; read it after
// opening and query only inside that element.
//
// LESSON 3 - never click options with .filter({ hasText }). hasText is a
// case-insensitive SUBSTRING match, so "No" matches "Norway" and "None". Match
// exactly against the enumerated list, then click by INDEX.
// ---------------------------------------------------------------------------
const PICK = `
// pick(id, prefs, filter, blocklist) -> { id, got, status }
async (page, id, prefs, filter, blocklist) => {
  const clear = async () => {
    await page.keyboard.press('Escape').catch(()=>{});
    await page.mouse.click(5, 300).catch(()=>{});
    await page.waitForTimeout(400);
  };
  const readBack = () => page.evaluate(i => {
    const inp = document.getElementById(i); if (!inp) return 'NO EL';
    const c = inp.closest('[class*="select__control"]');
    return c ? (c.innerText||'').replace(/\\s+/g,' ').trim().replace(/^Select\\.\\.\\.$/,'') : 'NO CTRL';
  }, id);

  await clear();
  try {
    const inp = page.locator('[id="' + id + '"]').first();   // NOT CSS.escape: unavailable in node ctx
    await inp.scrollIntoViewIfNeeded();
    await inp.click({ timeout: 8000 });        // never force: forcing suppresses the listbox
    await page.waitForTimeout(900);
    if (filter) { await page.keyboard.type(filter, { delay: 55 }); await page.waitForTimeout(1500); }

    const menuId = await page.evaluate(i => {
      const e = document.getElementById(i);
      return e ? (e.getAttribute('aria-controls') || e.getAttribute('aria-owns') || '') : '';
    }, id);
    if (!menuId) { await clear(); return { id, status: 'NO MENU ID' }; }

    const opts = await page.evaluate(m => {
      const menu = document.getElementById(m); if (!menu) return null;
      return Array.from(menu.querySelectorAll('[role="option"], [class*="select__option"]'))
                  .map(o => (o.innerText||'').replace(/\\s+/g,' ').trim()).filter(Boolean);
    }, menuId);
    if (!opts) { await clear(); return { id, status: 'MENU NOT RENDERED' }; }

    const ok = o => !(blocklist||[]).some(b => new RegExp(b,'i').test(o));
    // 2026-11-23: WHOLE-OPTION matching only. A pref starting with '^' is an anchored regex (case-insensitive); a plain
    // pref matches exactly, then as a prefix. The old includes() fallback let the fragment 'not a protected veteran'
    // pick "I am a U.S. Military veteran, but not a protected veteran" - a false claim of service (11-12).
    // '#num:<n>' picks a numeric bucket containing n: "3.5 - 3.99", "3.0 to 3.49", "Above 3.0", "3.5+", "At least 3.0".
    const numFits = (o, v) => {
      const t = o.replace(/\\s+/g, ' ').trim();
      let m = t.match(/^(\\d+(?:\\.\\d+)?) ?(?:-|–|to) ?(\\d+(?:\\.\\d+)?)$/i); if (m) return v >= +m[1] && v <= +m[2];
      m = t.match(/^(?:above|over|greater than|more than|higher than) (\\d+(?:\\.\\d+)?)\\+?$/i); if (m) return v > +m[1];
      m = t.match(/^(?:at least|minimum(?: of)?) (\\d+(?:\\.\\d+)?)\\+?$|^(\\d+(?:\\.\\d+)?) ?(?:\\+|or (?:above|higher|more|greater))$/i); if (m) return v >= +(m[1] || m[2]);
      m = t.match(/^(?:below|under|less than|lower than) (\\d+(?:\\.\\d+)?)$/i); if (m) return v < +m[1];
      return false;
    };
    let chosen = null;
    for (const p of prefs) {
      if (p.startsWith('#num:')) { const v = parseFloat(p.slice(5)); chosen = opts.find(o => numFits(o, v) && ok(o)); if (chosen) break; continue; }
      if (p.startsWith('^')) { const rx = new RegExp(p, 'i'); chosen = opts.find(o => rx.test(o) && ok(o)); if (chosen) break; continue; }
      chosen = opts.find(o => o.toLowerCase() === p.toLowerCase() && ok(o)); if (chosen) break;
      chosen = opts.find(o => o.toLowerCase().startsWith(p.toLowerCase()) && ok(o)); if (chosen) break;
    }
    // Failing loudly matters: on one tenant "Are you able to work full-time on-site?"
    // was NOT Yes/No, it offered relocation choices. A blind Yes would have been
    // wrong; NO MATCH surfaced it for a real decision.
    if (!chosen) { await clear(); return { id, status: 'NO MATCH', opts: opts.slice(0,15) }; }

    await page.locator('#' + menuId + ' [role="option"], #' + menuId + ' [class*="select__option"]')
              .nth(opts.indexOf(chosen)).click({ timeout: 6000 });
    await page.waitForTimeout(650);
    const got = await readBack();
    return { id, chosen, got, status: got && got.length > 1 ? 'OK' : 'EMPTY' };
  } catch (e) { await clear(); return { id, status: 'ERR ' + String(e).slice(0,70) }; }
}`;

// ---------------------------------------------------------------------------
// LESSON 4 - verify from RENDERED control text, never .value. A react-select's
// hidden input reads empty even when a value is displayed, which produced false
// HOLDs. Plain inputs use .value; comboboxes use innerText.
// Gate on emptyRequired.length === 0 with NO field exclusions: one submit
// failed because "Country*" had been excluded from the gate on the assumption
// it was optional.
// ---------------------------------------------------------------------------
// The resume check looks for the attached file's name, <First>_<Last>_Resume, from profile.json.
const VERIFY = `
async (page) => {
  const RESUME_BASE = ${JSON.stringify(require('./candidate').resumeFileBase)};
  await page.keyboard.press('Escape').catch(()=>{});
  await page.mouse.click(5,300).catch(()=>{});
  await page.waitForTimeout(600);
  return page.evaluate((RESUME_BASE) => {
    const clean = s => (s||'').replace(/\\s+/g,' ').trim();
    const filled = [], empty = [];
    document.querySelectorAll('input[type=text],input[type=tel],input[type=number],textarea').forEach(e => {
      if (e.closest('[class*="select__control"]')) return;
      if (e.getBoundingClientRect().width < 8) return;
      let lab = '';
      if (e.id) { const l = document.querySelector('label[for="' + CSS.escape(e.id) + '"]'); if (l) lab = clean(l.innerText); }
      if (!lab && e.labels && e.labels[0]) lab = clean(e.labels[0].innerText);
      if (!lab) lab = clean(e.getAttribute('aria-label')||'') || '(unlabeled)';
      const v = clean(e.value);
      (v ? filled : empty).push({ q: lab.slice(0,80), a: v.slice(0,70), req: /\\*/.test(lab) });
    });
    document.querySelectorAll('[class*="select__control"]').forEach(c => {
      const inp = c.querySelector('input');
      let lab = '';
      if (inp && inp.id) { const l = document.querySelector('label[for="' + CSS.escape(inp.id) + '"]'); if (l) lab = clean(l.innerText); }
      if (!lab) { let n=c; for(let k=0;k<5&&n&&!lab;k++){ n=n.parentElement; if(!n)break;
                   const l=n.querySelector('label,legend'); if(l&&!l.contains(c)) lab=clean(l.innerText); } }
      const t = clean(c.innerText);
      const v = /^Select\\.\\.\\.$/.test(t) ? '' : t;
      (v ? filled : empty).push({ q: lab.slice(0,80), a: v.slice(0,70), req: /\\*/.test(lab) });
    });
    // LESSON 6 - CHECKBOX GROUPS ARE REQUIRED FIELDS TOO.
    // One submit was rejected with three "is required" errors while this
    // scan reported emptyRequired: 0, because it only looked at text inputs and
    // comboboxes. Greenhouse multi-selects are checkbox groups whose ids share a
    // "question_NNN[]_" prefix and whose question text lives on the fieldset.
    const cbGroups = {};
    document.querySelectorAll('input[type=checkbox]').forEach(cb => {
      const gk = (cb.id||'').split(']_')[0];
      if (!gk) return;
      if (!cbGroups[gk]) {
        let q = '', n = cb;
        for (let k=0;k<7&&n&&!q;k++) { n = n.parentElement; if (!n) break;
          const t = clean(n.innerText); if (t.length > 25) q = t.slice(0,150); }
        cbGroups[gk] = { q, checked: [], any: false };
      }
      if (cb.checked) {
        const l = cb.id ? document.querySelector('label[for="' + CSS.escape(cb.id) + '"]') : null;
        cbGroups[gk].checked.push(l ? clean(l.innerText) : cb.id);
        cbGroups[gk].any = true;
      }
    });
    Object.values(cbGroups).forEach(g => {
      const req = /\\*/.test(g.q);
      if (g.any) filled.push({ q: g.q.slice(0,80), a: g.checked.join(' + ').slice(0,70), req });
      else empty.push({ q: g.q.slice(0,80), a: '', req });
    });

    const body = document.body.innerText;
    return {
      resume: (() => { const i = body.indexOf(RESUME_BASE); return i < 0 ? 'MISSING' : body.slice(i, i + RESUME_BASE.length + 20).split('\\n')[0].trim(); })(),
      filled,
      emptyRequired: empty.filter(e => e.req),
      emptyOptional: empty.filter(e => !e.req).map(e => e.q),
      visibleErrors: (body.match(/is required[^\\n]{0,60}/gi)||[]).slice(0,5)
    };
  }, RESUME_BASE);
}`;

// ---------------------------------------------------------------------------
// LESSON 9 - SCOPE ERROR DETECTION TO ERROR ELEMENTS.
//
// Counting /is required/ across document.body.innerText also matches the job
// DESCRIPTION. One posting contained "...is required..." as prose, so a
// fully valid form reported 1 error and the submit gate refused to fire. Read
// only from elements that actually carry errors:
//
//   document.querySelectorAll('[role=alert], [class*="error"], [aria-invalid=true]')
//
// LESSON 10 - THERE IS USUALLY MORE THAN ONE FILE INPUT.
//
// Uploading only '#resume' left a required unofficial-transcript field empty and
// the submit was rejected. Enumerate every input[type=file] and match it by
// walking ancestors for the question text - Greenhouse renders the immediate
// wrapper as just "Attach Attach", so a shallow lookup finds nothing. Files on
// hand: the tailored resume PDF and profile.json > documents.transcript (an
// unofficial transcript from your school's portal). A transcript upload is
// common for internships; check for it every time.
//
// ---------------------------------------------------------------------------
// LESSON 8 - NEVER BUILD A SELECTOR WITH '#' + id.
//
// Greenhouse multi-select questions have ids like "question_8831040005[]", so
// the menu id becomes "react-select-question_8831040005[]-listbox". '#' + that
// is invalid CSS and throws, which silently failed one form's GPA field while every
// other control on the same form succeeded. Always use [id="..."].
//
//   page.locator('[id="' + menuId + '"] [role="option"]')     // correct
//   page.locator('#' + menuId + ' [role="option"]')           // throws on []
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// LESSON 7 - CONFIRM BY URL, NOT BY BODY TEXT.
// Most tenants say "Thank you for applying", but one confirmation page
// reads "Please note that we are collecting resumes..." with no such phrase, so
// a text-matching check reported a successful submission as failed. The path
// suffix is what Greenhouse actually guarantees.
// ---------------------------------------------------------------------------
const isConfirmed = (url, title) =>
  /\/confirmation\/?$/.test(String(url||'')) || /thank you for applying/i.test(String(title||''));

// ---------------------------------------------------------------------------
// LESSON 5 - NORMALIZE THE LABEL BEFORE MATCHING.
//
// Greenhouse renders required labels as "Phone*", "School*", "Country*". Any
// $-anchored rule (/^phone$/, /^school$/, /^degree$/, /^discipline$/) therefore
// never fires, while unanchored ones (/^email/) do - so a rule table silently
// half-works. On one form that left 5 required fields unfilled.
//
//   const norm = l => String(l||'').replace(/\\s*\\*\\s*$/, '').replace(/\\s+/g,' ').trim();
//   const resolve = lab => { const n = norm(lab); for (const [re,v] of RULES) if (re.test(n)) return v; return null; };
// ---------------------------------------------------------------------------
const normLabel = l => String(l || '').replace(/\s*\*\s*$/, '').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------
// Standard answers. EVERY value comes from profile.json (through candidate.js);
// nothing about the user is written here. Anything not covered must be resolved
// against profile.json or queued for a human - never guessed. A rule whose
// profile value is missing is dropped (the field then stays for a human).
// ---------------------------------------------------------------------------
const candidate = require('./candidate');
const { eeoFromProfile, WA_ROWS, workAuthAnswers, escRe } = require('./fill-lib');

const P = candidate.profile || {};
const C = P.contact || {};
const E = P.education || {};
const L = P.links || {};
const PR = P.priorRelationship || {};
const AB = P.answerBank || {};
const ROOT = path.join(__dirname, '..');
const docPath = p => (!p ? null : path.isAbsolute(p) ? p : path.join(ROOT, p));

// PICK prefs: a plain string matches the whole option (then as a prefix); '^...' is an
// anchored case-insensitive regex; '#num:<n>' matches numeric range/threshold options.
const anchored = s => '^' + escRe(String(s).trim()) + '$';
const uniq = a => [...new Set(a.filter(x => x != null && String(x).trim() !== ''))];

// School: whole-option ONLY. Several campuses of one university system share a
// prefix, and a prefix match once picked a sibling campus - so exact names from
// school / schoolAlt / schoolOptionNames, nothing looser.
const SCHOOL_NAMES = uniq([E.school, E.schoolAlt, ...(E.schoolOptionNames || [])]);
const SCHOOL = SCHOOL_NAMES.length ? { prefs: SCHOOL_NAMES.map(anchored), filter: String(E.school || '').split(/\s+/).slice(0, 2).join(' ') } : null;

// Degree: the exact degree first, then its common spellings.
const DEGREE_PREFS = (() => {
  const d = String(E.degree || '');
  const base = d.replace(/['’]s?$/, '').trim();            // "Bachelor's" -> "Bachelor"
  return uniq([`${base}'s Degree`, `${base}s Degree`, E.degreeFull, d, base].filter(() => base));
})();
const DISCIPLINE = uniq([E.fieldOfStudy, E.major, ...(E.fieldOfStudyFallbacks || [])]).length
  ? { prefs: uniq([E.fieldOfStudy, E.major, ...(E.fieldOfStudyFallbacks || [])]).map(anchored), filter: String(E.fieldOfStudy || E.major || '').split(/\s+/)[0] }
  : null;

// Location autocomplete: "City, ST" / "City, State" (whole or as the start of "City, State, Country").
// Never the bare city: 'Springfield' is a prefix of a dozen other states' Springfields.
const LOCATION = C.city ? {
  prefs: uniq([C.currentLocationCity, `${C.city}, ${C.stateAbbr}`, `${C.city}, ${C.state}`].filter(Boolean).map(anchored)
    .concat([`^${escRe(C.city)}, (${escRe(C.stateAbbr || '')}|${escRe(C.state || '')})\\b`])),
  filter: C.city,
} : null;

// GPA: exact text, the one-decimal form, then any range/threshold option that contains it.
const GPA_PREFS = E.gpa ? uniq([String(E.gpa), (Math.floor(Number(E.gpa) * 10) / 10).toFixed(1), '#num:' + Number(E.gpa)]) : null;

// Graduation: full-time availability years (graduating in December -> from the next January).
const G = candidate.grad;
const FT_YEAR = G.month >= 8 ? G.year + 1 : G.year;

// Work authorization (shared rows, fill-lib.js): Yes/No per kind from profile.json.
const WA = workAuthAnswers(candidate);
const WA_YES = { prefs: ['Yes'].concat(WA.unrestricted ? ['I am authorized to work in the United States for any employer', 'I am authorized to work in the U.S. for any employer'] : []),
                 block: ['with sponsorship', '\\b(will|would) (require|need)', '\\bi (require|need)\\b', '\\bbut\\b', 'not sure', 'unsure'] };
const WA_NO  = { prefs: ['No'], block: ['\\bbut\\b', 'not sure', 'unsure'] };
const waPick = kind => (kind === null ? null : WA[kind] === 'Yes' ? WA_YES : WA_NO);

// EEO: whole-option lists from profile.json > voluntaryDisclosures ('^' = anchored regex in PICK).
const EEO = eeoFromProfile(P);
const src = list => list.map(r => (r.source.startsWith('^') ? r.source : '^' + r.source));   // PICK prefs must be anchored
const blk = list => list.map(r => r.source);

const yn = b => ({ prefs: [b ? 'Yes' : 'No'] });

// First regex to match the NORMALIZED label wins.
// A plain string   -> type it into a text input.
// An object {prefs} -> combobox; PICK tries each pref (see above).
//   filter: text to type to narrow a long searchable list
//   block:  regex sources that must never be selected
// null              -> leave for a human.
const RULES = [
  [/^first name/i,                        candidate.name.first],
  [/^last name/i,                         candidate.name.last],
  // LEGAL NAME ONLY (profile identity._nameUsageRule): a preferred-name box gets the preferred name only if the
  // user set one on purpose; if it is required and none is set, the legal first name.
  [/preferred first name/i,               candidate.name.preferred || candidate.name.first],
  [/^email/i,                             C.email],
  [/^phone$/i,                            C.phoneDigitsOnly],
  [/^country$/i,                          C.country ? { prefs: uniq([C.country, C.country.replace(/\s+of America$/i, '')]).map(anchored), block: ['minor outlying', 'virgin islands'] } : undefined],
  [/^location \(city\)$/i,                LOCATION || undefined],
  [/^school$/i,                           SCHOOL || undefined],
  [/^degree$/i,                           DEGREE_PREFS.length ? { prefs: DEGREE_PREFS } : undefined],
  [/^discipline$/i,                       DISCIPLINE || undefined],
  // Curated school lists often omit smaller schools and offer "Other".
  [/which university are you currently attending/i,
                                          SCHOOL ? { prefs: SCHOOL.prefs.concat(['Other']) } : undefined],
  [/overall gpa|cumulative gpa/i,         GPA_PREFS ? { prefs: GPA_PREFS } : undefined],
  [/expected graduation year|what year do you graduate/i, { prefs: [String(G.year)] }],
  [new RegExp('ready for full-time employment in (' + FT_YEAR + '|' + (FT_YEAR + 1) + ')', 'i'), { prefs: ['Yes'] }],
  [/outstanding offers or deadlines/i,    candidate.acceptedOffer ? null : { prefs: ['No'] }],
  [/office location preference/i,         C.city ? { prefs: [anchored(C.city)] } : undefined],
  [/how did you hear/i,                   { prefs: (AB.howDidYouHearPrefer && AB.howDidYouHearPrefer.length) ? AB.howDidYouHearPrefer : ['Job Board', 'Other', 'Online'] }],
  // A women-only program question is eligibility, not EEO: answered only when profile gender says male.
  [/women'?s winternship|women in (tech|engineering) program/i, EEO.gender.choose.some(r => r.test('Male')) ? { prefs: ['No'] } : null],
  // 2026-11-23: shared work-auth rows (fill-lib.js WA_ROWS) - the old /immigration sponsor/ -> No answered "able to
  // work without needing immigration sponsorship?" with a false No, and 'legally authorized' missed "authorized to work".
  ...WA_ROWS.map(([re, kind]) => [re, waPick(kind)]),
  [/^are you a (u\.?s\.?|united states) citizen/i, yn(candidate.workAuth.citizen)],
  [/at least 18 years/i,                  yn((P.identity || {}).isOver18 !== false)],
  [/previously (been )?employed by|ever been employed by/i, PR.previouslyEmployedHere ? null : { prefs: ['No'] }],
  // 2026-11-23: agreements. Would one RESTRICT/prevent the role -> No unless the user has a non-compete;
  // a confidentiality/NDA/IP AGREEMENT -> per boundByConfidentialityAgreement; non-solicit or a bare
  // 'contractual obligations' is not in profile -> human; pure non-compete -> per subjectToNonCompete.
  [/^(?=[\s\S]*(?:non-?compete|restrictive covenant|contractual obligation|non-?solicit|agreement|\bnda\b))(?=[\s\S]*(?:\b(?:restrict|prevent|prohibit|limit|interfere|conflict|preclude|impair|hinder)\w*|affect your ability))/i, PR.subjectToNonCompete ? null : { prefs: ['No'] }],
  [/^(?=[\s\S]*(?:confidential|non-?disclosure|\bnda\b|intellectual property|invention assignment|proprietary (?:information|rights)))(?=[\s\S]*(?:agreement|contract|\bnda\b|bound|signed|party to|subject to|obligation|covenant))/i, yn(!!PR.boundByConfidentialityAgreement)],
  [/non-?solicit|contractual obligation/i, null],
  [/non-?compete|restrictive covenant/i,  yn(!!PR.subjectToNonCompete)],
  [/verification of both your identity/i, { prefs: ['Yes'] }],
  [/^start date year$/i,                  E.startDateYear ? String(E.startDateYear) : undefined],
  [/^end date year$/i,                    String(G.year)],
  [/^start date month$/i,                 E.startDateMonth ? { prefs: [anchored(E.startDateMonth)] } : undefined],
  [/^end date month$/i,                   { prefs: [anchored(G.monthName)] }],
  // EEO per profile.json > voluntaryDisclosures (whole-option lists, fill-lib.js eeoFromProfile).
  [/^gender$/i,                           { prefs: src(EEO.gender.choose), block: blk(EEO.gender.never) }],
  [/hispanic/i,                           { prefs: src(EEO.hispanic.choose), block: blk(EEO.hispanic.never) }],
  [/veteran/i,                            { prefs: src(EEO.veteran.choose), block: blk(EEO.veteran.never) }],
  [/disabilit/i,                          { prefs: src(EEO.disability.choose), block: blk(EEO.disability.never) }],
  [/^race$|race\/ethnicity|^ethnicity$/i, { prefs: src(EEO.race.choose), block: blk(EEO.race.never) }],
  [/linkedin/i,                           L.linkedin || undefined],   // use the www form - one tenant rejected the bare one
  [/github/i,                             L.github || undefined],
  [/^website$|personal site|portfolio|personal url/i, L.preferredWebsiteField || L.portfolio || L.personalWebsite || undefined],
  [/what city do you currently reside/i,  C.currentLocationCity || undefined]
].filter(([, v]) => v !== undefined && v !== '');

const STD = {
  first: candidate.name.first, last: candidate.name.last,
  email: C.email, phone: C.phoneDigitsOnly,
  linkedin: L.linkedin || null,
  github: L.github || null,
  portfolio: L.preferredWebsiteField || L.portfolio || L.personalWebsite || null,
  city: C.currentLocationCity || null,
  // Only the CANONICAL fallback - attach the tailored PDF that
  // `node resume-for.js <url> --jd <file>` prints ("attach") instead, per CLAUDE.md.
  resumePath: docPath((P.documents || {}).resume),
  transcriptPath: docPath((P.documents || {}).transcript),
  school: SCHOOL,
  degree: DEGREE_PREFS.length ? { prefs: DEGREE_PREFS } : null,
  discipline: DISCIPLINE,
  startMonth: E.startDateMonth || null, startYear: E.startDateYear ? String(E.startDateYear) : null,
  endMonth: G.monthName, endYear: String(G.year),
  location: LOCATION,
  // '#country' on Greenhouse is the PHONE country code, not an address country.
  // It renders back as "+1", which looks empty-ish but is correct.
  phoneCountry: C.country ? { prefs: uniq([C.country, C.country.replace(/\s+of America$/i, '')]).map(anchored), block: ['minor outlying', 'virgin islands'] } : null,
  // whole-option prefs, same as RULES; pass the *Block lists as PICK's blocklist
  eeo: {
    gender:     src(EEO.gender.choose),     genderBlock: blk(EEO.gender.never),
    hispanic:   src(EEO.hispanic.choose),   hispanicBlock: blk(EEO.hispanic.never),
    race:       src(EEO.race.choose),       raceBlock: blk(EEO.race.never),
    veteran:    src(EEO.veteran.choose),    veteranBlock: blk(EEO.veteran.never),
    disability: src(EEO.disability.choose), disabilityBlock: blk(EEO.disability.never)
  }
};

// Checkbox-group answers, keyed by question regex. Multi-select, so each entry
// is a list of EXACT option labels. Never tick anything not verifiably true:
// a competition/award question gets the explicit "have not participated" option
// ONLY when profile.json > answerBank.competitionsParticipated is an empty list.
const CHECKBOX_RULES = [
  [/fields of study that closely align/i, uniq([E.fieldOfStudy || E.major, E.minor])],
  [/mathematics competitions/i,           Array.isArray(AB.competitionsParticipated) && !AB.competitionsParticipated.length ? ['I have not participated in any of these competitions'] : null],
  [/how did you hear about this job/i,    ['Other']]
].filter(([, v]) => v && v.length);

module.exports = { RESOLVE_LABELS, PICK, VERIFY, STD, RULES, CHECKBOX_RULES, normLabel, isConfirmed, WA_ROWS };

/* Answer rules that are NOT mechanical:
 *
 *  - Export control / "Non-U.S. Person" questions: U.S. citizens AND lawful
 *    permanent residents are "U.S. Persons" under the EAR; visa holders are not.
 *    Answer from candidate.workAuth (citizen / permanentResident). Where a
 *    permanent-resident option is offered and applies, pick it.
 *  - US CITIZENSHIP requirements are a hard fail for anyone who is not a citizen
 *    - permanent residence is not citizenship. preflight.js / screen.js block these.
 *  - "Are you Hispanic/Latino?" - answer exactly profile.json >
 *    voluntaryDisclosures.hispanicOrLatino. NEVER let a substring match tick a
 *    Hispanic/Latino box, and never a race bucket like 'Non-Hispanic White'
 *    unless that is the user's own race answer.
 *  - On-site questions when the user lives far from the office: the honest answer
 *    is the relocation option (profile.json > logistics.willingToRelocate), not "Yes".
 */
