async (page) => {
  const P = /*@PROFILE*/ null;
  if (!P) return 'template not built - run: node fillers/build.js';
  // Generic Workday Voluntary Disclosures (EEO) step. Every choice comes from profile.json > voluntaryDisclosures
  // (gender, hispanicOrLatino, raceEthnicity, veteranStatus, disabilityStatus, sexualOrientation, transgenderIdentity).
  // A value may be one option text or an array of acceptable texts. A key that is missing/null is NOT answered -
  // it is reported so the user decides. This filler never picks a default on the user's behalf.
  // Matching is on the WHOLE option text ("Male" is a substring of "Female"; "not a protected veteran" sits inside
  // "I am a U.S. Military veteran, but not a protected veteran listed above"). Recognised wordings:
  //  - decline: if the profile value is a decline ("Decline to self-identify", "I do not want to answer"...), any of the
  //    decline wordings tenants use, including '... (United States of America)' suffixed ones ('Not Declaring',
  //    'No Response', 'Declined to Answer', 'Decline to State', 'Prefer not to Answer', 'I do not wish to disclose').
  //  - gender Male/Man and Female/Woman are treated as the same answer; Hispanic No / 'Not Hispanic or Latino' too.
  //  - veteran never-served wordings ('I AM NOT A VETERAN', 'I have never served in the U.S. Military', 'No') are used
  //    ONLY when voluntaryDisclosures.everServedInMilitary === false.
  // Consent checkbox ticked only when profile consents.dataProcessingAcknowledgement is true. Never clicks Next.
  const VD = P.voluntaryDisclosures || {}, CS = P.consents || {};
  const log = [];
  const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const strip = s => String(s || '').replace(/\s+/g, ' ').trim().replace(/\s*\(United States of America\)\s*$/i, '').replace(/[.\s]+$/, '').trim();
  const norm = s => strip(s).replace(/[’‘]/g, "'").toLowerCase();
  const DECLINE_INTENT = /decline|not wish|prefer not|don.?t (want|wish)|do not (want|wish)|choose not|no response|not declaring|not to (answer|disclose|say|state)/i;
  const DECLINE_OPTS = [/^I do not wish to answer$/i, /^I don.t wish to answer$/i, /^I do not want to answer$/i, /^Decline to (answer|self[- ]identify|state)$/i, /^I decline to (answer|self[- ]identify)$/i,
    /^I choose not to (disclose|self[- ]identify)$/i, /not wish to (answer|self[- ]identify|disclose)/i, /^Not Declaring$/i, /^No Response$/i, /^Declined to Answer$/i, /^Prefer not to (answer|say|disclose)$/i];
  const INTENTS = {
    gender: [[/^(male|man)$/i, [/^Male$/i, /^Man$/i]], [/^(female|woman)$/i, [/^Female$/i, /^Woman$/i]]],
    hispanicOrLatino: [[/^(no|not hispanic( or latino)?)$/i, [/^No$/i, /^Not Hispanic or Latino$/i, /^No,? (I am )?not Hispanic or Latino$/i]], [/^(yes|hispanic( or latino)?)$/i, [/^Yes$/i, /^Hispanic or Latino$/i, /^Yes,? (I am )?Hispanic or Latino$/i]]],
    veteranStatus: VD.everServedInMilitary === false ? [[/./, [/^I AM NOT A VETERAN$/i, /^I am not a veteran$/i, /^I have never served in the U\.?S\.? Military$/i, /^Not a Veteran$/i, /^I am not a protected veteran$/i, /^No$/i]]] : [],
  };
  // Ordered predicates on an option's text, built from the profile value for `key`. Empty = the profile does not answer.
  const preds = key => {
    const vals = [].concat(VD[key] == null ? [] : VD[key]).map(String).filter(v => v.trim());
    const out = vals.map(v => o => norm(o) === norm(v));
    // A decline never falls through to a substantive wording, and vice versa.
    if (vals.some(v => DECLINE_INTENT.test(v))) out.push(...DECLINE_OPTS.map(re => o => re.test(strip(o))));
    else for (const [test, list] of INTENTS[key] || []) if (vals.some(v => test.test(strip(v)))) out.push(...list.map(re => o => re.test(strip(o))));
    return out;
  };
  const fields = await page.locator('[data-automation-id^="formField-"]').all();
  const pickIn = async (f, key) => {
    const ps = preds(key);
    if (!ps.length) return 'NOT ANSWERED - profile voluntaryDisclosures.' + key + ' is empty';
    const b = f.locator('button[aria-haspopup]').first();
    await b.evaluate(e => e.scrollIntoView({ block: 'center' })); await b.click(); await page.waitForTimeout(800);
    const ac = await b.getAttribute('aria-controls');
    const opts = await page.evaluate(ac => [...(document.getElementById(ac)?.querySelectorAll('[role=option]') || [])].map(o => o.innerText.trim()), ac);
    const want = ps.map(p => opts.find(o => p(o))).find(Boolean);
    if (!want) { await page.keyboard.press('Escape'); return 'NO MATCH for profile value ' + JSON.stringify(VD[key]) + ' :: ' + JSON.stringify(opts); }
    await page.locator('#' + ac + ' [role=option]').filter({ hasText: new RegExp('^\\s*' + esc(want) + '\\s*$') }).first().click(); await page.waitForTimeout(500);
    return (await b.innerText()).trim();
  };
  for (const f of fields) {
    const lab = (await f.locator('label, legend').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    const hasBtn = await f.locator('button[aria-haspopup]').count();
    const raceBoxes = !hasBtn && (await f.locator('input[type=checkbox]').evaluateAll(es => es.some(e => /Asian|White|Black or African/.test(e.labels?.[0]?.innerText || ''))));
    if ((/race|ethnic/i.test(lab) && !hasBtn) || raceBoxes) {
      // Checkbox list: tick exactly the profile's option(s) and untick everything else. For a decline, only ONE decline box.
      const vals = [].concat(VD.raceEthnicity == null ? [] : VD.raceEthnicity).map(String).filter(v => v.trim());
      if (!vals.length) { log.push('race checkboxes: NOT ANSWERED - profile voluntaryDisclosures.raceEthnicity is empty'); continue; }
      const decline = vals.some(v => DECLINE_INTENT.test(v));
      const cbs = f.locator('input[type=checkbox]');
      const texts = []; for (let k = 0; k < await cbs.count(); k++) texts.push(await cbs.nth(k).evaluate(e => (e.labels?.[0]?.innerText || '').trim()));
      let wantIdx = texts.map((t, k) => vals.some(v => norm(t) === norm(v)) ? k : -1).filter(k => k >= 0);
      if (!wantIdx.length && decline) { const k = DECLINE_OPTS.map(re => texts.findIndex(t => re.test(strip(t)))).find(k => k >= 0); if (k != null) wantIdx = [k]; }
      if (!wantIdx.length) { log.push('race checkboxes: NO MATCH for ' + JSON.stringify(vals) + ' :: ' + JSON.stringify(texts)); continue; }
      for (let k = 0; k < texts.length; k++) { const want = wantIdx.includes(k); if (want !== await cbs.nth(k).isChecked()) { await page.locator('label[for="' + (await cbs.nth(k).getAttribute('id')) + '"]').first().click(); await page.waitForTimeout(300); } }
      log.push('race checkboxes -> ' + JSON.stringify(wantIdx.map(k => texts[k])));
    } else if (/hispanic|latino/i.test(lab) && hasBtn) {
      log.push('ethnicity: ' + await pickIn(f, 'hispanicOrLatino'));
    } else if (/race|ethnic/i.test(lab) && hasBtn) {
      log.push('race: ' + await pickIn(f, 'raceEthnicity'));
    } else if (/transgender|gender identity/i.test(lab) && hasBtn) {
      log.push('gender identity: ' + await pickIn(f, 'transgenderIdentity'));
    } else if (/sexual orientation/i.test(lab) && hasBtn) {
      log.push('sexual orientation: ' + await pickIn(f, 'sexualOrientation'));
    } else if (/gender|sex\b/i.test(lab) && hasBtn) {
      log.push('gender: ' + await pickIn(f, 'gender'));
    } else if (/veteran/i.test(lab) && hasBtn) {
      log.push('veteran: ' + await pickIn(f, 'veteranStatus'));
    } else if (/disabilit/i.test(lab) && hasBtn) {
      log.push('disability: ' + await pickIn(f, 'disabilityStatus'));
    } else if (/agree|terms and conditions|acknowledge|consent to the collection/i.test(lab)) {
      // Consent wording varies, e.g. "I have read and consent to the collection and use of my personal information".
      const cb = f.locator('input[type=checkbox]').first();
      if (CS.dataProcessingAcknowledgement !== true) { log.push('terms: NOT ticked - profile consents.dataProcessingAcknowledgement is not true'); continue; }
      if (await cb.count() && !(await cb.isChecked())) { await page.locator('label[for="' + (await cb.getAttribute('id')) + '"]').first().click(); await page.waitForTimeout(300); }
      log.push('terms: ' + (await cb.count() ? await cb.isChecked() : 'no checkbox'));
    } else log.push('UNHANDLED: ' + lab.slice(0, 120));
  }
  await page.keyboard.press('Escape');
  const v = await page.evaluate(() => [...document.querySelectorAll('[data-automation-id^="formField-"]')].map(f => { const lab = ((f.querySelector('label,legend') || {}).innerText || '').replace(/\s+/g, ' ').trim().slice(0, 40); const btn = f.querySelector('button[aria-haspopup]'); const boxes = [...f.querySelectorAll('input[type=checkbox]')].filter(c => c.checked).map(c => (c.labels?.[0]?.innerText || '').trim().slice(0, 40)).join(' + '); return lab + ' => ' + (btn ? btn.innerText.trim() : '') + (boxes ? ' [x] ' + boxes : ''); }).join('\n'));
  return log.join('\n') + '\n--- VERIFY\n' + v;
}
