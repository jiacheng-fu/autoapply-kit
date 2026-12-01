/* Shared form-filling helpers.
 *
 * Everything types with real keyboard events rather than setting .value.
 * The reason is correctness, not camouflage: React-based forms (Greenhouse
 * comboboxes, Workday's whole UI) track state from key/input events, and a
 * direct .value assignment leaves their internal state empty. That is exactly
 * why the first Greenhouse verification read blank while the screenshot showed
 * the fields populated.
 *
 * The second half of this file turns profile.json (via candidate.js) into the
 * answer lists greenhouse-fill.js and workday-fill.js use for EEO and work-
 * authorization questions, so no personal answer is written into a filler.
 */

const TYPE_DELAY = 45; // ms between keystrokes; slow enough that React keeps up

async function typeInto(page, selector, text, opts = {}) {
  const el = page.locator(selector).first();
  await el.scrollIntoViewIfNeeded().catch(() => {});
  await el.click({ timeout: opts.timeout || 8000 });
  // clear any existing content the way a person would
  await page.keyboard.press('Control+A').catch(() => {});
  await page.keyboard.press('Backspace').catch(() => {});
  await el.type(String(text), { delay: opts.delay || TYPE_DELAY });
  await page.waitForTimeout(180);
  return true;
}

const escRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* Type into a combobox, then pick the matching option from the listbox.
 * WHOLE-OPTION match only: Playwright's hasText with a STRING is a case-
 * insensitive SUBSTRING match, so 'Male' picked 'Female' and 'No' can pick
 * 'Norway'. A string `match` is anchored (^\s*text\s*$); pass a RegExp to match
 * otherwise. Falls back to Enter when no option element matches - and Enter can
 * itself commit the single remaining filter result, so the caller MUST read the
 * field back (readRendered) after an 'enter-fallback'. */
async function comboSelect(page, selector, text, match, opts = {}) {
  await typeInto(page, selector, text, opts);
  await page.waitForTimeout(opts.settle || 1300);
  const wanted = match || text;
  const re = wanted instanceof RegExp ? wanted : new RegExp('^\\s*' + escRe(wanted) + '\\s*$', 'i');
  const opt = page.locator('[role="option"], li[id*="option"], .select__option, [data-automation-id="promptOption"]')
    .filter({ hasText: re }).first();
  if (await opt.count()) {
    await opt.click({ timeout: 5000 });
    await page.waitForTimeout(400);
    return 'selected';
  }
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  return 'enter-fallback';
}

/* Verify by what is RENDERED, never by reading .value off a custom widget. */
async function readRendered(page, selector, hops = 4) {
  return page.evaluate(({ sel, hops }) => {
    const e = document.querySelector(sel);
    if (!e) return null;
    if (e.value) return e.value;
    let n = e;
    for (let i = 0; i < hops && n; i++) {
      n = n.parentElement;
      const t = n && n.innerText ? n.innerText.replace(/\s+/g, ' ').trim() : '';
      if (t) return t.slice(0, 80);
    }
    return '';
  }, { sel: selector, hops });
}

async function attachFile(page, selector, filePath) {
  await page.locator(selector).first().setInputFiles(filePath);
  await page.waitForTimeout(2500);
  return true;
}

// ---------------------------------------------------------------------------
// Profile-driven answers (EEO + work authorization)
// ---------------------------------------------------------------------------

/* "Decline to answer" options are worded per tenant. */
const DECLINE = [/^I do not wish to (answer|self[- ]identify|disclose)\.?$/i, /^I don['’]?t wish to (answer|self[- ]identify)\.?$/i,
  /^I do not want to answer\.?$/i,
  /^(I )?(choose|prefer) not to (answer|disclose|declare|say|self[- ]identify)\.?$/i, /^Decline( to (self[- ]identify|answer|state))?\.?$/i];
const IS_DECLINE = /decline|prefer not|choose not|do not wish|don['’]?t wish|do not want|not to (answer|disclose|say)/i;
const NOT_HISPANIC = [/^Not Hispanic or Latin[oax]\.?$/i, /^No$/i, /^No,? (I am )?not Hispanic( or Latin[oax])?\.?$/i];
const IS_HISPANIC = [/^Hispanic or Latin[oax]\.?$/i, /^Yes$/i, /^Yes,? (I am )?Hispanic( or Latin[oax])?\.?$/i];
// Never-served wording first. A fragment like 'not a protected veteran' also matches "I am a U.S. Military
// veteran, but not a protected veteran" - a false claim of service (2026-11-12) - so every entry is anchored
// to the WHOLE option, and the 'veteran, but' family is blocked outright for someone who never served.
const NEVER_SERVED = [/^I am not a veteran\.?$/i, /^I have never served in the U\.S\. Military\.?$/i,
  /^No,? I am not a veteran( or active (member|military|duty))?\.?$/i, /^I am not a veteran or active (member|military|duty)\.?$/i,
  /^I am not a protected veteran\.?$/i];
const NEVER_SERVED_BLOCK = [/veteran,? but/i, /but not a protected veteran/i, /^I am a (U\.S\. )?(military )?veteran/i, /^Yes\b/i];

const exactRe = v => new RegExp('^' + escRe(String(v).trim()).replace(/\\\.$/, '') + '\\.?$', 'i');
const asList = v => (Array.isArray(v) ? v : [v]).filter(x => x != null && String(x).trim() !== '').map(String);

/* EEO answer lists from profile.json > voluntaryDisclosures. Each entry is
 * { choose: [RegExp...], never: [RegExp...] }: try `choose` in order against
 * the WHOLE option text, never pick anything matching `never`. The user's exact
 * option text(s) always come first (a value may be one text or an array of
 * acceptable texts); the rest are only wording variants of the SAME answer
 * (decline / Male-Man / not Hispanic), never a different answer. */
function eeoFromProfile(profile) {
  const vd = (profile && profile.voluntaryDisclosures) || {};
  const out = {};
  const pick = (key, dflt) => { const l = asList(vd[key]); return l.length ? l : [dflt]; };
  const anyDecline = l => l.some(x => IS_DECLINE.test(x));

  // gender
  const g = pick('gender', 'Decline to self-identify');
  const gChoose = g.map(exactRe);
  const gNever = [];
  if (anyDecline(g)) { gChoose.push(...DECLINE); gNever.push(/^(Male|Man|Female|Woman)$/i); }
  if (g.some(x => /^(male|man)$/i.test(x))) { gChoose.push(/^Male$/i, /^Man$/i); gNever.push(/female|woman/i); }   // 'Male' is a substring of 'Female'
  if (g.some(x => /^(female|woman)$/i.test(x))) gChoose.push(/^Female$/i, /^Woman$/i);
  out.gender = { choose: gChoose, never: gNever };

  // Hispanic / Latino
  const h = pick('hispanicOrLatino', 'Decline to self-identify');
  const hNo = h.some(x => /^no\b|not hispanic/i.test(x));
  if (anyDecline(h)) out.hispanic = { choose: [...h.map(exactRe), ...DECLINE], never: [/^Yes\b/i, /^No\b/i, /^Hispanic/i, /^Not Hispanic/i] };
  else if (hNo) out.hispanic = { choose: [...h.map(exactRe), ...NOT_HISPANIC], never: [/^Yes\b/i, /^Hispanic/i] };
  else out.hispanic = { choose: [...h.map(exactRe), ...IS_HISPANIC], never: [/^No\b/i, /^Not Hispanic/i] };

  // race: the user's option(s), else decline. On tenants with ONE combined "Ethnicity" dropdown the
  // Hispanic answer is the honest pick when it is a No (it says nothing about race).
  const r = pick('raceEthnicity', 'Decline to self-identify');
  out.race = {
    choose: [...r.map(exactRe), ...(hNo ? NOT_HISPANIC.slice(0, 1) : []), ...(anyDecline(r) ? DECLINE : [])],
    never: [/^Non-Hispanic\b/i],   // 'Non-Hispanic White' etc. disclose race
  };

  // veteran. everServedInMilitary === false (never served) also allows the never-served WORDINGS;
  // true or null = only the exact veteranStatus text(s). 'I am not a protected veteran' alone is
  // ambiguous - an unprotected veteran says it too - so it never implies "never served".
  const v = pick('veteranStatus', 'I am not a protected veteran');
  if (anyDecline(v)) out.veteran = { choose: [...v.map(exactRe), ...DECLINE], never: [/veteran/i] };
  else if (vd.everServedInMilitary === false) out.veteran = { choose: [...v.map(exactRe), ...NEVER_SERVED], never: NEVER_SERVED_BLOCK };
  else out.veteran = { choose: v.map(exactRe), never: vd.everServedInMilitary === true ? [/never served/i, /^I am not a veteran/i, /^No,? I am not a veteran/i] : [] };

  // disability (CC-305 options start with Yes / No / I do not want to answer)
  const d = pick('disabilityStatus', 'I do not want to answer');
  if (anyDecline(d)) out.disability = { choose: [...d.map(exactRe), ...DECLINE], never: [/^Yes\b/i, /^No\b/i] };
  else if (d.some(x => /^no\b/i.test(x))) out.disability = { choose: [...d.map(exactRe), /^No\b/i], never: [/^Yes\b/i] };
  else if (d.some(x => /^yes\b/i.test(x))) out.disability = { choose: [...d.map(exactRe), /^Yes\b/i], never: [/^No\b/i] };
  else out.disability = { choose: d.map(exactRe), never: [] };

  return out;
}

/* Work-authorization question classifier, shared by greenhouse-fill.js and
 * workday-fill.js. Each row: [question regex, kind]. kind null = leave for a
 * human (two sub-questions, a non-US country, a negation, a "we do not
 * sponsor" disclaimer). First match wins. 2026-11-23: replaced rows that
 * answered "able to work WITHOUT requiring immigration sponsorship?" with a
 * false No. */
const WA_ROWS = [
  [/^(?=[\s\S]*(?:sponsor|authori[sz]|eligib|right to work|permitted to work|legally))(?=[\s\S]*\b(?:canada|canadian|united kingdom|uk|britain|british|england|ireland|europe|european union|eu|eea|germany|france|netherlands|switzerland|spain|poland|india|mexico|australia|singapore|japan|china|hong kong|taiwan|korea|israel|brazil|philippines)\b)/i, null],
  [/(?:authori[sz]|eligib|legally|right to work)[^?]*\b(?:and|or|but)\b,?\s+(?:will|would|do|does|did|are|is|can|could)\s+you\b|sponsor[^?]*\b(?:and|or|but)\b,?\s+(?:are|is|can|could)\s+you\b|(?:sponsor|authori[sz]|eligib)[^?]*\?[\s\S]*(?:sponsor|authori[sz]|eligib)/i, null],
  [/\b(?:not|n['’]t)\s+(?:currently\s+|legally\s+|yet\s+)?(?:authori[sz]ed|eligible|permitted)\b/i, null],
  [/\b(?:unable|not able|cannot|can['’]t|can not|do not|does not|don['’]t|doesn['’]t|will not|won['’]t|not)\s+(?:to\s+)?(?:offer\s+|provide\s+|currently\s+)?sponsor/i, null],
  [/\bwithout\s+(?:the\s+)?(?:need\s+(?:for|of|to)\s+|needing\s+|requiring\s+|requirement\s+(?:for|of)\s+|any\s+)?(?:an?\s+)?(?:[\w.'’-]+\s+){0,3}?sponsor|(?:\bnot|\bnever|n['’]t)\s+(?:be\s+)?(?:now\s+or\s+in\s+the\s+future\s+|currently\s+|ever\s+)?(?:requir|need|seek)\w*\b[^?;]{0,40}?\bsponsor/i, 'authorizedWithoutSponsorship'],
  [/\b(?:requir|need|seek|request)\w*\b[^?;]{0,80}?\bsponsor|\bsponsor\w*\b[^?;]{0,40}?\b(?:requir\w*|needed)\b/i, 'requiresSponsorship'],
  [/authori[sz]ed\s+to\s+(?:lawfully\s+)?work|authori[sz]ation\s+to\s+work|work\s+authori[sz]ation|eligible\s+to\s+(?:lawfully\s+)?work|legally\s+(?:authori[sz]ed|eligible|permitted|able|entitled|allowed)|lawfully\s+(?:authori[sz]ed|permitted|able)|(?:permitted|entitled|allowed)\s+to\s+work|right\s+to\s+work/i, 'authorized'],
  [/sponsor/i, null]
];

/* Yes/No for each WA_ROWS kind, from profile.json > workAuthorization. */
function workAuthAnswers(candidate) {
  const wa = (candidate.profile && candidate.profile.workAuthorization) || {};
  const authorized = wa.authorizedToWorkInUS !== false;
  const needs = !!candidate.workAuth.needsSponsorship;
  return {
    authorizedWithoutSponsorship: authorized && !needs ? 'Yes' : 'No',
    requiresSponsorship: needs ? 'Yes' : 'No',
    authorized: authorized ? 'Yes' : 'No',
    // "for any employer" is only true with no sponsorship need (citizen / permanent resident)
    unrestricted: authorized && !needs,
  };
}

module.exports = {
  typeInto, comboSelect, readRendered, attachFile, TYPE_DELAY,
  escRe, exactRe, DECLINE, NOT_HISPANIC, NEVER_SERVED, NEVER_SERVED_BLOCK,
  eeoFromProfile, WA_ROWS, workAuthAnswers,
};
