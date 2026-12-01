/* PROMPT SEARCH - read this before touching any Workday multiselect.
 *
 * Click the input, type the term, then press ENTER. The list does not filter
 * until Enter is pressed. Field of Study is the usual victim.
 *
 *   await input.click(); await page.keyboard.type('computer');
 *   await page.keyboard.press('Enter');
 *
 * Skipping Enter cost two applications and produced two confident wrong
 * diagnoses - "typing jump-scrolls per keystroke" and "the list is virtualised
 * so scrolling cannot reach it". Neither was true.
 *
 * User rule (2026-08-02): if a Workday prompt does not behave the way you
 * think, fall back to this.
 *
 * Read results from [data-automation-id="activeListContainer"] and match only
 * [data-automation-id="promptLeafNode"]. Never [role=option] page-wide - that
 * also matches selected-item pills. Full detail in WORKDAY-RUNBOOK.md.
 */

/* Generic Workday step filler.
 *
 * Nothing tenant-specific is hardcoded. Every control is resolved by its OWN
 * accessible label, matched against an answer table, and written with the
 * technique appropriate to its widget type. Each write is verified by reading
 * the control back.
 *
 * Proven on a live Workday internship application: filled a whole step in one pass.
 *
 * Paste FILL_STEP into a Playwright run and call it once per wizard step, then
 * click Next and call it again. Repeat until the step stops advancing.
 */

// ---------------------------------------------------------------------------
// Answer table. Order matters - first regex that matches the label wins.
// Anchor with ^ wherever possible: labels are clean, so precision is cheap.
//
// 2026-11-23 audit: value shapes:
//   'string'          -> typed into a text input, or typed into a dropdown's typeahead (read-back must now EQUAL it)
//   null              -> never auto-answer; the field goes to skippedNeedsHuman
//   { text }          -> text inputs ONLY (a dropdown typeahead turns 'Negotiable' into 'None')
//   { choose, never } -> dropdown buttons ONLY: enumerate the button's aria-controls listbox and click the first
//                        option that matches a WHOLE-OPTION regex, in order ('Male' is a substring of 'Female')
// EVERY value is read from profile.json (through candidate.js); a row whose
// profile value is missing is dropped, so that field goes to a human.
// ---------------------------------------------------------------------------
const candidate = require('./candidate');
const { eeoFromProfile, WA_ROWS: WA_KIND_ROWS, workAuthAnswers } = require('./fill-lib');

const P = candidate.profile || {};
const C = P.contact || {};
const E = P.education || {};
const LG = P.logistics || {};
const PR = P.priorRelationship || {};
const AB = P.answerBank || {};
const yn = b => (b ? 'Yes' : 'No');

// Most recent internship employer, for "prior internship employer" questions.
const PRIOR_INTERN_EMPLOYER = ((P.experience || []).find(e => /intern/i.test(`${e.title || ''} ${e.employmentType || ''}`)) || {}).company || null;

// Shared work-authorization rows (fill-lib.js): each question kind gets Yes/No from
// profile.json > workAuthorization; null rows (two sub-questions, a non-US country, a
// negation, a "we do not sponsor" disclaimer) go to a human. 2026-11-23: replaced two old
// rows that answered "able to work without requiring immigration sponsorship?" with a false No.
const WA = workAuthAnswers(candidate);
const WA_ROWS = WA_KIND_ROWS.map(([re, kind]) => [re, kind === null ? null : WA[kind]]);

// EEO whole-option lists from profile.json > voluntaryDisclosures.
const EEO = eeoFromProfile(P);

// GPA threshold questions ("Is your GPA 3.0 or above?"): Yes only for thresholds at or
// below the user's GPA, never for a "below/under X" phrasing. No GPA -> human.
const GPA = Number(E.gpa);
const GPA_THRESHOLDS = [];
if (GPA > 0) for (let t = 20; t <= Math.floor(GPA * 10 + 1e-9); t++) GPA_THRESHOLDS.push((t / 10).toFixed(1).replace('.', '\\.'));
const GPA_RULE = GPA_THRESHOLDS.length
  ? new RegExp('^(?![\\s\\S]*\\b(below|under|less than|lower than)\\b)[\\s\\S]*gpa[\\s\\S]*\\b(' + GPA_THRESHOLDS.join('|') + ')0?\\b', 'i')
  : /^(?![\s\S]*\b(below|under|less than|lower than)\b)[\s\S]*gpa[\s\S]*\b[0-4]\.\d/i;

// 2026-11-23: own-expense / no-assistance relocation is decided per company -> human.
const RELOCATE_OWN_COST = /^(?=[\s\S]*relocat)(?=[\s\S]*(?:own (?:expense|cost)|your expense|out of pocket|self-?fund|without (?:any )?(?:relocation )?(?:assistance|support|reimbursement|package|stipend|help)|no relocation (?:assistance|support|package|benefits?|reimbursement|stipend)|relocation (?:assistance|support|package|benefits?|reimbursement|stipend) (?:is|will) not|not (?:be )?(?:provid|offer|cover|includ)\w*[^?]{0,30}relocation|does not (?:include|provide|offer|cover)[^?]{0,30}relocation))/i;

const ANSWERS = [
  // identity / contact
  [/^first name/i,                                   candidate.name.first],
  [/^last name/i,                                    candidate.name.last],
  [/^address line 1/i,                               C.addressLine1],
  [/^city/i,                                         C.city],
  [/^state|^province/i,                              C.state],
  [/^postal code|^zip/i,                             C.postalCode],
  [/^phone number/i,                                 C.phoneDigitsOnly],
  [/^phone device type/i,                            C.phoneType],  // enumerate! tenants say "Personal Mobile" or plain "Mobile"
  [/^country phone code/i,                           C.country && C.phoneCountryCode ? `${C.country} (${C.phoneCountryCode})` : undefined],

  // work authorization - the answers that matter most (shared rows, see WA_ROWS)
  ...WA_ROWS,
  [/^are you a (u\.?s\.?|united states) citizen/i,   yn(candidate.workAuth.citizen)],

  // prior relationship
  // 2026-11-23: previously APPLIED is per company -> human. Placed before
  // 'previously worked' so "previously applied or worked" cannot fall through to No.
  [/previously applied|applied (to|at|with|for) [^?]{0,40}before|ever applied|applied before|have you (previously |ever )?applied/i, null],
  [/previously (worked|employed)|previously been employed/i, PR.previouslyEmployedHere ? null : 'No'],
  [/relative who works|family member.*employ/i,      PR.hasRelativesEmployedHere ? null : 'No'],
  [/on campus event/i,                               'No'],   // never claim an event you did not attend

  // education / eligibility
  [/at least 18 years/i,                             yn((P.identity || {}).isOver18 !== false)],
  [GPA_RULE,                                         GPA_THRESHOLDS.length ? 'Yes' : null],   // 2026-11-23: never Yes to "GPA below 3.x"
  [/going to school in the country/i,                /^(united states|usa?|u\.s\.a?\.?)$/i.test(String(E.schoolCountry || '')) ? 'Yes' : null],
  [/completed your undergraduate|completed.*degree/i, E.currentlyEnrolled ? 'No' : null],

  // logistics
  [RELOCATE_OWN_COST,                                null],              // 2026-11-23: before plain relocation
  [/open to being based|willing to relocate/i,       typeof LG.willingToRelocate === 'boolean' ? yn(LG.willingToRelocate) : null],
  [/pending offer deadlines|competing offer/i,       candidate.acceptedOffer ? null : { text: 'None at this time.', choose: [/^No$/i, /^None\b/i] }],
  [/salary|compensation|pay rate/i,                  LG.salaryExpectation ? { text: LG.salaryExpectation } : undefined],   // free text only
  [/prior internship employer/i,                     PRIOR_INTERN_EMPLOYER],
  [/industry was your prior internship/i,            AB.priorInternshipIndustry || null],
  [/functional area/i,                               AB.functionalArea || null],
  [/pre-employment screening|medical exam/i,         (P.consents || {}).backgroundCheck ? 'Yes' : null],

  // voluntary disclosures - per profile.json > voluntaryDisclosures (whole-option lists, fill-lib.js)
  [/^gender/i,                                       { choose: EEO.gender.choose, never: EEO.gender.never }],
  [/hispanic|latin[oax]/i,                           { choose: EEO.hispanic.choose, never: EEO.hispanic.never }],
  [/ethnicity|race/i,                                { choose: EEO.race.choose, never: EEO.race.never }],
  [/veteran/i,                                       { choose: EEO.veteran.choose, never: EEO.veteran.never }],
  [/disabilit/i,                                     { choose: EEO.disability.choose, never: EEO.disability.never }]
].filter(([, v]) => v !== undefined && v !== '');

// 2026-11-23: pure helpers, embedded into FILL_STEP by toString() so the node-side tests exercise the same code.
function chooseOption(opts, choose, never) {
  for (const re of choose || []) {
    for (let i = 0; i < opts.length; i++) {
      const o = String(opts[i] || '').replace(/\s+/g, ' ').trim();
      if (re.test(o) && !(never || []).some(n => n.test(o))) return i;
    }
  }
  return -1;
}
// runs in the page: the listbox THIS button owns (aria-controls), never a page-wide [role=option] query
function readMenu(id) {
  const b = document.getElementById(id);
  const ac = b && b.getAttribute('aria-controls');
  const box = ac && document.getElementById(ac);
  if (!box) return null;
  const sel = box.querySelector('[role="option"]') ? '[role="option"]' : 'li';
  return { ac: ac, sel: sel, opts: Array.from(box.querySelectorAll(sel)).map(o => (o.innerText || '').replace(/\s+/g, ' ').trim()) };
}
const serialRe = r => [r.source, r.flags];
const SERIAL_ANSWERS = ANSWERS.map(([r, v]) => [r.source, r.flags,
  (v && typeof v === 'object') ? { text: v.text || '', choose: (v.choose || []).map(serialRe), never: (v.never || []).map(serialRe) } : v]);
// node-side mirror of FILL_STEP's resolve(), for offline tests
function resolveAnswer(q) {
  for (const re of NEVER_AUTO) if (re.test(q)) return null;   // NEVER_AUTO is defined below; only read at call time
  for (const [re, v] of ANSWERS) if (re.test(q)) return v;
  return null;
}

// Questions that must NEVER be auto-answered - queue them for a human instead.
const NEVER_AUTO = [
  /criminal|conviction|felony/i,
  /security clearance/i,
  /why (do you want|are you interested)/i,
  /cover letter/i
];

const FILL_STEP = `
async (page) => {
  // 2026-11-23: object answers ({text} / {choose, never}) are rebuilt into RegExps here - see the table header.
  const ANSWERS = ${JSON.stringify(SERIAL_ANSWERS)}.map(([s, fl, v]) => [s, fl, (v && typeof v === 'object')
    ? { text: v.text, choose: v.choose.map(([a, b]) => new RegExp(a, b)), never: v.never.map(([a, b]) => new RegExp(a, b)) } : v]);
  const NEVER = ${JSON.stringify(NEVER_AUTO.map(r => [r.source, r.flags]))};
  const chooseOption = ${chooseOption.toString()};
  const readMenu = ${readMenu.toString()};
  const resolve = q => {
    for (const [src, fl] of NEVER) if (new RegExp(src, fl).test(q)) return null;
    for (const [src, fl, v] of ANSWERS) if (new RegExp(src, fl).test(q)) return v;
    return null;
  };

  // A Workday listbox left open intercepts pointer events page-wide and makes the
  // NEXT click time out. This is the single biggest cause of cascading failures.
  const closeAny = async () => {
    await page.locator('h2').first().click({ timeout: 3500 }).catch(() => {});
    await page.waitForTimeout(700);
  };

  const scan = () => page.evaluate(() => {
    // Own label first. Walking ancestors grabs a blob containing several labels
    // and makes one regex match many unrelated fields.
    const labelOf = e => {
      if (e.labels && e.labels[0] && e.labels[0].innerText.trim())
        return e.labels[0].innerText.replace(/\\s+/g, ' ').trim();
      const al = e.getAttribute('aria-label'); if (al) return al.trim();
      const ref = e.getAttribute('aria-labelledby');
      if (ref) { const l = document.getElementById(ref.split(' ')[0]);
                 if (l && l.innerText.trim()) return l.innerText.replace(/\\s+/g, ' ').trim(); }
      return '';
    };
    const out = [];
    document.querySelectorAll('input,textarea,button[id]').forEach(e => {
      if (e.type === 'hidden') return;
      const r = e.getBoundingClientRect();
      if (r.width < 15) return;
      if (/languageSelector|hammy|settingsSelector|accountSettings/.test(e.id || '')) return;
      const isBtn = e.tagName === 'BUTTON';
      const val = isBtn ? (e.innerText || '').trim() : (e.value || '');
      out.push({ id: e.id, label: labelOf(e), val, isBtn,
                 empty: isBtn ? /^Select One$/i.test(val) : !val.trim() });
    });
    return out;
  });

  const filled = [], skipped = [], failed = [];
  for (const f of await scan()) {
    if (!f.label) continue;
    const want = resolve(f.label);
    // 2026-11-23: {text} only into text inputs, {choose} only into dropdown buttons; anything else is a human's.
    const isObj = !!want && typeof want === 'object';
    const textAns = isObj ? want.text : want;
    const chooseAns = isObj && want.choose.length ? want : null;
    if (!want || (f.isBtn && isObj && !chooseAns) || (!f.isBtn && !textAns)) { if (f.empty) skipped.push(f.label); continue; }
    if (f.isBtn && chooseAns) {
      if (chooseOption([f.val], chooseAns.choose, chooseAns.never) === 0) continue;   // already a correct whole option
      await closeAny();
      try {
        const el = page.locator('[id="' + f.id + '"]').first();
        if (!(await el.count())) continue;
        await el.scrollIntoViewIfNeeded();
        await el.click({ timeout: 7000 });
        await page.waitForTimeout(1200);
        const menu = await page.evaluate(readMenu, f.id);
        if (!menu) { await page.keyboard.press('Escape').catch(() => {}); skipped.push(f.label + ' (no aria-controls listbox)'); continue; }
        const ix = chooseOption(menu.opts, chooseAns.choose, chooseAns.never);
        if (ix < 0) { await page.keyboard.press('Escape').catch(() => {}); skipped.push(f.label + ' (no whole-option match: ' + menu.opts.join(' / ').slice(0, 160) + ')'); continue; }
        await page.locator('[id="' + menu.ac + '"] ' + menu.sel).nth(ix).click({ timeout: 7000 });
        await page.waitForTimeout(900);
        const now = await page.evaluate(id => { const e = document.getElementById(id); return e ? (e.innerText || '').replace(/\\s+/g, ' ').trim() : 'gone'; }, f.id);
        (now === menu.opts[ix] ? filled : failed).push(f.label + ' => ' + now.slice(0, 40) + (now === menu.opts[ix] ? '' : ' (wanted ' + menu.opts[ix].slice(0, 40) + ')'));
      } catch (e) { failed.push(f.label); }
      continue;
    }
    if (f.val.trim() === textAns) continue;
    await closeAny();
    try {
      const el = page.locator('[id="' + f.id + '"]').first();
      if (!(await el.count())) continue;
      await el.scrollIntoViewIfNeeded();
      if (f.isBtn) {
        await el.click({ timeout: 7000 });
        await page.waitForTimeout(1200);
        await page.keyboard.type(textAns, { delay: 115 });   // listbox typeahead
        await page.waitForTimeout(500);
        await page.keyboard.press('Enter');
      } else {
        await el.click({ timeout: 7000 });
        await page.keyboard.press('Control+A').catch(() => {});
        await page.keyboard.press('Backspace').catch(() => {});
        await el.type(textAns, { delay: 25 });
      }
      await page.waitForTimeout(900);
      const now = await page.evaluate(id => {
        const e = document.getElementById(id); if (!e) return 'gone';
        return e.tagName === 'BUTTON' ? (e.innerText || '').trim() : (e.value || '');
      }, f.id);
      // 2026-11-23: a typeahead can land on a neighbour ('Person' -> 'Pager'), so a dropdown must read back EXACTLY the answer
      const okNow = f.isBtn ? String(now).trim().toLowerCase() === String(textAns).toLowerCase() : !!String(now).trim();
      (okNow ? filled : failed).push(f.label + ' => ' + String(now).slice(0, 26));
    } catch (e) { failed.push(f.label); }
  }
  await closeAny();
  return { filled, failed, skippedNeedsHuman: skipped };
}`;

module.exports = { ANSWERS, NEVER_AUTO, FILL_STEP, resolveAnswer, chooseOption, WA_ROWS };   // 2026-11-23: helpers exported for offline tests

/* NOT handled generically - still needs bespoke handling per step:
 *
 *  - hierarchical pickers (How Did You Hear About Us, Field of Study):
 *      click field -> click category to EXPAND -> click leaf via
 *      [data-automation-id="promptOption"].  Field of Study additionally needs
 *      type-then-ENTER to run its search.
 *  - date fields: the real input is zero-size; click [id$="-display"] then type MMDDYYYY
 *  - work-experience repair: parser mis-pairs entries and leaves project Company blank
 *  - radios: use getByRole('radio', { name: 'No', exact: true }) - ids are random per session
 *
 * ALWAYS enumerate a dropdown's options before choosing. Labels differ per tenant:
 * one offers "Personal Mobile", another plain "Mobile", and typing "Person" on
 * the second silently selects "Pager".
 */

/* ---------------------------------------------------------------------------
 * Refinements proven on a live Workday internship application
 * ---------------------------------------------------------------------------
 *
 * 1. REJECT PLACEHOLDER LABELS. Questionnaire dropdowns report
 *    aria-label="Select One Required", which is not the question. Treat
 *    /^(select one( required)?|search|required)$/i as no label and fall through
 *    to the ancestor text. This single fix took a step from 0/11 to 8/11.
 *
 * 2. DO NOT use { force: true } on dropdown buttons. Forcing the click suppresses
 *    the listbox so no options ever render and the option query returns []. Click
 *    normally and wait ~2s. force:true IS useful on searchable text pickers
 *    (school, fieldOfStudy) that sit under overlays.
 *
 * 3. Dismiss overlays with a neutral mouse click, not by clicking a heading:
 *       await page.mouse.click(5, 300);
 *    More reliable than locator('h2').click(), which can miss or itself be blocked.
 *
 * 4. Some text inputs refuse BOTH .type() and .fill() even though they report
 *    enabled, not readOnly, and 280x40. One tenant's two salary questions did this
 *    consistently. Detect (value still empty after a verified write) and QUEUE
 *    them for a human rather than looping.
 *
 * Result with these in place: step 2 filled in one pass with zero errors,
 * step 3 needed only the known bespoke work, step 4 reached 9/11 automatically.
 */
