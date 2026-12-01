async (page) => {
  const P = /*@PROFILE*/ null;
  if (!P) return 'template not built - run: node fillers/build.js';
  // Oracle HCM Candidate Experience (*.oraclecloud.com/hcmUI/CandidateExperience) - add EVERY role in
  // profile.json > experience (completeness rule: the whole list, not just the current job).
  // Assumes step 2 (Education and Experience) is showing. Real keystrokes only; combobox options are
  // .cx-select__list-item--content, and ANY cx-select field clears itself unless its suggestion is CLICKED.
  // Handles the variants seen across tenants:
  //  - a countryCode combobox + employerCity text on the experience form (filled from the role's location);
  //  - no responsibilities textarea at all (skipped instead of timing out); a maxlength on it (cut at a bullet boundary);
  //  - no 'current job' checkbox (end date left empty for the current role - check the summary).
  // A tenant the user applied to BEFORE re-serves the OLD candidate profile (old resume, old roles, old skills/languages);
  // audit every section against profile.json on the first application to any Oracle tenant.
  const ROLES = (P.experience || []).map(e => ({
    title: e.title, company: e.company, location: e.location || '', current: !!e.currentlyWorking,
    from: [String(e.startMonth || '').padStart(2, '0'), String(e.startYear || '')],
    to: [String(e.endMonth || '').padStart(2, '0'), String(e.endYear || '')],
    desc: (e.bullets || []).map(b => '• ' + b).join('\n'),
  }));
  if (!ROLES.length) return 'profile.json has no experience[] entries - nothing to fill';
  const US_STATES = /^(A[LKZR]|C[AOT]|D[EC]|FL|GA|HI|I[DLNA]|K[SY]|LA|M[EDAINSOT]|N[EVHJMYCD]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[TA]|W[AVIY])$/;
  // "City, ST" -> United States; "City, Region, Country" or "City, Country" -> the last part.
  const place = loc => {
    const parts = String(loc || '').split(',').map(s => s.trim()).filter(Boolean);
    if (!parts.length) return { city: '', country: '' };
    const last = parts[parts.length - 1];
    const country = parts.length === 1 ? '' : (US_STATES.test(last) || /^(US|USA|United States( of America)?)$/i.test(last)) ? 'United States' : last;
    return { city: parts[0], country };
  };
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const items = page.locator('.cx-select__list-item--content');
  const pick = async (re) => { const t = (await items.allInnerTexts()).map(x => x.replace(/\s+/g, ' ').trim()); const i = t.findIndex(x => re.test(x)); if (i < 0) return 'NONE'; await items.nth(i).click(); await page.waitForTimeout(600); return t[i]; };
  const combo = async (loc, re) => { await loc.click(); await page.waitForTimeout(1000); return pick(re); };
  const log = [];
  for (let k = 0; k < ROLES.length; k++) {
    const r = ROLES[k];
    if (!(await page.locator('input[name="employerName"]').count())) { await page.getByRole('button', { name: /^Add Experience$/ }).first().click(); await page.waitForTimeout(2000); }
    const form = page.locator('input[name="employerName"]').last();
    await form.click(); await form.fill(''); await form.pressSequentially(r.company, { delay: 20 });
    const jt = page.locator('input[name="jobTitle"]').last(); await jt.click(); await jt.fill(''); await jt.pressSequentially(r.title, { delay: 15 });
    const sm = await combo(page.locator('input[id^="month-startDate"]').last(), new RegExp('^' + MONTHS[+r.from[0] - 1] + '$'));
    const sy = await combo(page.locator('input[id^="year-startDate"]').last(), new RegExp('^' + r.from[1] + '$'));
    if (sm === 'NONE' || sy === 'NONE') log.push('START DATE NOT PICKED for role ' + k + ' (' + sm + '/' + sy + ')');
    const cur = page.locator('input[id^="af-checkbox-currentJobFlag"]').last();
    if (r.current) {
      if (await cur.count()) { if (!(await cur.isChecked())) await page.locator('label[for="' + (await cur.getAttribute('id')) + '"]').click().catch(() => cur.check({ force: true })); }
      else log.push('no current-job checkbox on this tenant - end date left empty for role ' + k);
    } else {
      const em = await combo(page.locator('input[id^="month-endDate"]').last(), new RegExp('^' + MONTHS[+r.to[0] - 1] + '$'));
      const ey = await combo(page.locator('input[id^="year-endDate"]').last(), new RegExp('^' + r.to[1] + '$'));
      if (em === 'NONE' || ey === 'NONE') log.push('END DATE NOT PICKED for role ' + k + ' (' + em + '/' + ey + ')');
    }
    // Location (some tenants: countryCode combobox + employerCity text)
    if (await page.locator('input[name="countryCode"]').count()) {
      const { city, country } = place(r.location);
      if (!country) log.push('role ' + k + ': cannot tell the country from location "' + r.location + '" - fill it by hand');
      else {
        const cc = page.locator('input[name="countryCode"]').last(); await cc.click(); await cc.fill(''); await cc.pressSequentially(country, { delay: 40 }); await page.waitForTimeout(1800);
        const cid = await cc.getAttribute('id'); const cells = page.locator('#' + cid + '-listbox [role=gridcell]'); const tx = (await cells.allInnerTexts()).map(x => x.trim()); const ci = tx.findIndex(x => x === country);
        if (ci >= 0) { await cells.nth(ci).click(); await page.waitForTimeout(800); } else log.push('NO COUNTRY OPT ' + country + ' ' + JSON.stringify(tx.slice(0, 5)));
      }
      if (city && await page.locator('input[name="employerCity"]').count()) { const ec = page.locator('input[name="employerCity"]').last(); await ec.click(); await ec.fill(''); await ec.pressSequentially(city, { delay: 30 }); await page.keyboard.press('Tab'); await page.waitForTimeout(400); }
    }
    let max = 0;
    const ta = page.locator('textarea[name="responsibilities"]').last();
    if (r.desc && await page.locator('textarea[name="responsibilities"]').count()) {
      max = +(await ta.getAttribute('maxlength')) || 0;
      const desc = max && r.desc.length > max ? r.desc.slice(0, r.desc.lastIndexOf('\n', max) > 0 ? r.desc.lastIndexOf('\n', max) : max) : r.desc;
      await ta.click(); await ta.fill(desc);
      await page.keyboard.press('Tab'); await page.waitForTimeout(400);
    }
    const v = await page.evaluate(() => { const f = (s) => [...document.querySelectorAll(s)].pop(); return [f('input[name="employerName"]').value, f('input[name="jobTitle"]').value, f('input[id^="month-startDate"]').value + '/' + f('input[id^="year-startDate"]').value, f('input[id^="month-endDate"]')?.value + '/' + f('input[id^="year-endDate"]')?.value, 'cur=' + f('input[id^="af-checkbox-currentJobFlag"]')?.checked, 'loc=' + (f('input[name="countryCode"]') || {}).value + '/' + (f('input[name="employerCity"]') || {}).value, 'resp=' + (f('textarea[name="responsibilities"]')?.value || '').length].join(' | '); });
    log.push(k + ': ' + v + ' (maxlength ' + max + ')');
    await page.getByRole('button', { name: /^Add Experience$/ }).last().click();
    await page.waitForTimeout(2500);
    const still = await page.locator('input[name="employerName"]').count();
    if (still) { log.push('FORM DID NOT CLOSE after role ' + k + ': ' + (await page.evaluate(() => [...document.querySelectorAll('.input-row__error, [role=alert], [aria-invalid=true]')].map(e => (e.id || '') + ':' + (e.innerText || '').trim().slice(0, 80)).join(' | ')))); break; }
  }
  const summary = await page.evaluate(() => { const s = document.body.innerText; const i = s.indexOf('Please provide details about your work experience'); const j = s.indexOf('Skills', i); return i < 0 ? '(experience summary heading not found)' : s.slice(i, j > i ? j : undefined); });
  return log.join('\n') + '\n---\n' + summary + '\n--- profile has ' + ROLES.length + ' role(s)';
}
