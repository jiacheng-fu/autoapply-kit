async (page) => {
  const P = /*@PROFILE*/ null;
  if (!P) return 'template not built - run: node fillers/build.js';
  // SmartRecruiters Easy Apply page 1 for tenants that ask CITY (combobox) instead of postal code. Legal name only.
  // Every value from profile.json. Never clicks Next. Run sr-experience.js after this (every role), then the screening page.
  // Resume: window.__SR = { pdf: '<abs path resume-for.js printed>' } wins; else { variant: '<id>', coop: true|false }
  // picks resume/tailor/out[-coop]/<variant>/<First_Last_Resume>.pdf (default variant 'default'). coop also switches
  // the education description to education.coopExpectedGraduationDate.
  const id = P.identity || {}, ct = P.contact || {}, E = P.education || {}, L = P.links || {}, K = P._kit || {};
  const cfg = (await page.evaluate(() => window.__SR || null)) || {};
  const VARIANT = cfg.variant || 'default';
  const PDF = cfg.pdf || (cfg.coop ? K.resumeOutCoop + K.sep + VARIANT + K.sep + K.coopResumeFile : K.resumeOut + K.sep + VARIANT + K.sep + K.resumeFile);
  const FILE = PDF.split(/[\\/]/).pop();
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const gradYm = String((cfg.coop ? E.coopExpectedGraduationDate : E.expectedGraduationDate) || '');
  if (cfg.coop && !gradYm) return 'CO-OP mode but profile.json has no education.coopExpectedGraduationDate - stop';
  const gradLabel = /^\d{4}-\d{1,2}/.test(gradYm) ? MONTHS[+gradYm.split('-')[1] - 1] + ' ' + gradYm.split('-')[0] : (E.expectedGraduationLabel || '');
  const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const out = ['resume ' + PDF];
  const ck = page.locator('#onetrust-accept-btn-handler'); if (await ck.count()) { try { await ck.click({ timeout: 1500 }); } catch (e) {} }
  const tb = name => page.getByRole('textbox', { name, exact: true }).first();
  const set = async (name, v) => { if (v == null || v === '') return out.push('profile has no value for ' + name); const t = tb(name); if (!(await t.count())) return out.push('NO ' + name); await t.click(); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); await t.pressSequentially(String(v), { delay: 12 }); await page.keyboard.press('Tab'); out.push(name + ' = ' + (await t.inputValue())); };
  await set('First name', id.legalFirstName); await set('Last name', id.legalLastName);
  await set('Email', ct.email); await set('Confirm your email', ct.email);
  const city = page.getByRole('combobox', { name: 'City', exact: true }).first();
  if (await city.count() && ct.city) {
    await city.click(); await city.fill(''); await city.pressSequentially(ct.city, { delay: 80 }); await page.waitForTimeout(2500);
    // Option innerText is EMPTY (shadow DOM) - read the accessible names from the a11y snapshot.
    const opts = [...(await page.locator('body').ariaSnapshot()).matchAll(/- option "([^"]+)"/g)].map(m => m[1]);
    const st = '(' + [ct.stateAbbr, ct.state].filter(Boolean).map(esc).join('|') + ')';
    const want = opts.find(o => new RegExp('^\\s*' + esc(ct.city) + ', ' + st + ', (USA|US|United States)\\s*$', 'i').test(o)) || opts.find(o => new RegExp('^\\s*' + esc(ct.city) + ',\\s*' + st + '\\b', 'i').test(o));
    if (want) { await page.getByRole('option', { name: want.trim(), exact: true }).first().click(); await page.waitForTimeout(800); } else out.push('CITY OPTIONS ' + JSON.stringify(opts.slice(0, 8)));
    out.push('city = ' + (await city.inputValue()));
  }
  await set('Phone number', ct.phoneDigitsOnly || String(ct.phone || '').replace(/\D/g, ''));
  await set('LinkedIn', L.linkedin);
  const site = L.preferredWebsiteField || L.github || L.personalWebsite || L.portfolio;
  if (site) await set('Website', site);
  // Resume section file input (index 1; index 0 is the top autofill dropzone - never use it, the parser turns projects
  // into invented employment rows).
  await page.locator('input[type=file]').nth(1).setInputFiles(PDF);
  out.push('resume variant ' + (cfg.pdf ? '(explicit path)' : VARIANT));
  await page.waitForTimeout(5000);
  let snap = await page.locator('body').ariaSnapshot();
  if (!/Edit education/.test(snap) && E.school) {
    await page.getByRole('button', { name: 'Add' }).nth(1).click(); await page.waitForTimeout(1500);
    const inst = page.getByRole('combobox', { name: 'Institution', exact: true }).last();
    await inst.click(); await inst.pressSequentially(E.school, { delay: 30 }); await page.waitForTimeout(2000);
    const instOpts = [...(await page.locator('body').ariaSnapshot()).matchAll(/- option "([^"]+)"/g)].map(m => m[1].trim());
    const instWant = [E.school, E.schoolAlt, ...(E.schoolOptionNames || [])].filter(Boolean).find(n => instOpts.includes(n));
    if (instWant) { await page.getByRole('option', { name: instWant, exact: true }).first().click(); await page.waitForTimeout(500); } else out.push('INSTITUTION: no exact option ' + JSON.stringify(instOpts.slice(0, 8)));
    const ty = async (name, v) => { if (!v) return; const t = page.getByRole('textbox', { name, exact: true }).last(); await t.click(); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); await t.pressSequentially(String(v), { delay: 12 }); await page.keyboard.press('Tab'); };
    await ty('Major', E.major || E.fieldOfStudy); await ty('Degree', E.degreeFull || E.degree);
    if (E.schoolCity) {
      const loc = page.getByRole('combobox', { name: 'School location', exact: true }).last();
      await loc.click(); await loc.pressSequentially(E.schoolCity, { delay: 30 }); await page.waitForTimeout(2000);
      const locName = E.schoolCity + (E.schoolState ? ', ' + E.schoolState : '') + ', US';
      try { await page.getByRole('option', { name: locName, exact: true }).first().click({ timeout: 4000 }); await page.waitForTimeout(500); } catch (e) { out.push('school location not picked: ' + locName); }
    }
    const descr = [((E.degreeFull || E.degree || '') + ' ' + (E.major || '')).trim() + (E.minor ? ', minor in ' + E.minor : '') + '.', gradLabel ? 'Expected graduation ' + gradLabel + '.' : '', E.gpa ? 'GPA ' + E.gpa + (E.gpaScale ? '/' + E.gpaScale : '') + '.' : ''].filter(Boolean).join(' ');
    await ty('Description', descr);
    await page.getByRole('button', { name: 'Save', exact: true }).last().click(); await page.waitForTimeout(1500);
  }
  snap = await page.locator('body').ariaSnapshot();
  out.push('resume attached: ' + snap.includes('Delete file ' + FILE));
  out.push('education: ' + ((snap.match(/Edit education [^"]+/) || ['none'])[0]));
  const i = snap.indexOf('Country code'); out.push('country code area: ' + snap.slice(i, i + 150).replace(/\n/g, ' '));
  return out.join('\n');
}
