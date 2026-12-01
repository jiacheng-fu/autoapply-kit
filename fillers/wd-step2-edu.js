async (page) => {
  const P = /*@PROFILE*/ null;
  if (!P) return 'template not built - run: node fillers/build.js';
  // Generic Workday step 2 helper (run AFTER wd-work-history.js): adds/fills ONE Education entry from profile.json,
  // uploads the resume, fills LinkedIn. Real input only; never clicks Next.
  // Resume: window.__WD_PDF = '<absolute path resume-for.js printed>' wins; otherwise window.__WD_RESUME = '<variant id>'
  // (default 'default') picks resume/tailor/out/<variant>/<First_Last_Resume>.pdf.
  // CO-OP mode: window.__WD_COOP = true -> the co-op build (resume/tailor/out-coop/<variant>/...) AND the profile's
  // education.coopExpectedGraduationDate in every graduation field. A co-op / off-cycle term pushes graduation back,
  // so the form and the attached resume must both say the later date. Summer applications keep the normal date.
  const E = P.education || {}, L = P.links || {}, K = P._kit || {};
  const cfg = await page.evaluate(() => ({ variant: window.__WD_RESUME || null, coop: !!window.__WD_COOP, pdf: window.__WD_PDF || null }));
  const VARIANT = cfg.variant || 'default';
  const COOP = cfg.coop;
  const PDF = cfg.pdf || (COOP ? K.resumeOutCoop + K.sep + VARIANT + K.sep + K.coopResumeFile : K.resumeOut + K.sep + VARIANT + K.sep + K.resumeFile);
  const gradYm = COOP ? E.coopExpectedGraduationDate : E.expectedGraduationDate;
  if (!gradYm) return COOP ? 'CO-OP mode but profile.json has no education.coopExpectedGraduationDate - stop' : 'profile.json has no education.expectedGraduationDate';
  const [gradY, gradM] = String(gradYm).split('-');
  const startY = String(E.startDateYear || ''), startM = String(E.startDateMonthNum || '').padStart(2, '0');
  const log = ['resume ' + PDF + (COOP ? '  (CO-OP, graduation ' + gradYm + ')' : '')];
  const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lc = s => String(s || '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
  // Whole-text match first; a looser rule is accepted only when it leaves exactly ONE candidate (ambiguity = report, never guess).
  const choose = (opts, exactNames, loose) => {
    for (const n of exactNames.filter(Boolean)) { const o = opts.find(x => lc(x) === lc(n)); if (o) return { want: o }; }
    if (!loose) return { none: true };
    const hits = opts.filter(loose);
    if (hits.length === 1) return { want: hits[0] };
    return hits.length ? { ambiguous: hits } : { none: true };
  };
  if (!(await page.locator('[id^="education-"][id$="--schoolName"], [id^="education-"][id$="--school"]').count())) {
    const h = page.locator('h3, h4').filter({ hasText: /^Education$/ }).first();
    const b = h.locator('xpath=ancestor::*[.//button[@data-automation-id="add-button"]][1]').locator('button[data-automation-id="add-button"]').first();
    await b.evaluate(e => e.scrollIntoView({ block: 'center' })); await b.click(); await page.waitForTimeout(1500);
  }
  const px = await page.evaluate(() => { const e = document.querySelector('[id^="education-"][id*="--"]'); return e ? e.id.split('--')[0] : null; });
  if (!px) return 'no education prefix';
  const el = (suffix) => page.locator('[id="' + px + '--' + suffix + '"]');
  // ---------- School: text input or prompt ----------
  // Prompt lists often hold several campuses of one system ('X University - Other Campus'). Exact names come from
  // education.school / schoolAlt / schoolOptionNames; a prefix match is used only when it is unique.
  const school = page.locator('[id="' + px + '--schoolName"], [id="' + px + '--school"]').first();
  if (await school.count() && E.school) {
    const wt = await school.getAttribute('data-uxi-widget-type');
    await school.evaluate(e => e.scrollIntoView({ block: 'center' })); await school.click();
    if (wt === 'selectinput') {
      await page.keyboard.type(E.school, { delay: 30 }); await page.keyboard.press('Enter'); await page.waitForTimeout(2000);
      const opts = (await page.locator('[data-automation-id="promptOption"]').allInnerTexts()).map(s => s.trim());
      const r = choose(opts, [E.school, E.schoolAlt, ...(E.schoolOptionNames || []), 'The ' + E.school], o => lc(o).startsWith(lc(E.school)));
      if (r.want) { await page.locator('[data-automation-id="promptOption"]').filter({ hasText: new RegExp('^\\s*' + esc(r.want) + '\\s*$') }).first().click(); log.push('school ' + r.want); }
      else log.push((r.ambiguous ? 'SCHOOL AMBIGUOUS - add the exact one to education.schoolOptionNames: ' + JSON.stringify(r.ambiguous.slice(0, 12)) : 'SCHOOL NO MATCH ' + JSON.stringify(opts.slice(0, 12))));
      await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.locator('h2').first().click({ force: true }).catch(() => {});
    } else { await school.fill(''); await school.pressSequentially(E.school, { delay: 20 }); await page.keyboard.press('Tab'); log.push('school typed'); }
  }
  // ---------- Degree button (aria-controls listbox) ----------
  const deg = el('degree');
  if (await deg.count() && (E.degree || E.degreeFull)) {
    await deg.evaluate(e => e.scrollIntoView({ block: 'center' })); await deg.click(); await page.waitForTimeout(800);
    const ac = await deg.getAttribute('aria-controls');
    const opts = await page.evaluate(ac => [...(document.getElementById(ac)?.querySelectorAll('[role=option]') || [])].map(o => o.innerText.trim()), ac);
    const lvl = lc(E.degree || E.degreeFull).split(/[ '’]/)[0];   // e.g. "bachelor", "associate", "master"
    const base = String(E.degree || '').replace(/\s*\(.*\)\s*$/, '');
    const r = choose(opts, [E.degree, base, base + ' Degree', base.replace(/'s$/, 's'), E.degreeFull, E.degreeAbbr], lvl ? (o => lc(o).startsWith(lvl)) : null);
    if (r.want) { await page.locator('#' + ac + ' [role=option]').filter({ hasText: new RegExp('^\\s*' + esc(r.want) + '\\s*$') }).first().click(); log.push('degree ' + r.want); }
    else { await page.keyboard.press('Escape'); log.push(r.ambiguous ? 'DEGREE AMBIGUOUS ' + JSON.stringify(r.ambiguous) : 'DEGREE NO MATCH ' + JSON.stringify(opts)); }
    await page.waitForTimeout(500);
  }
  // ---------- Field of study prompt (filters only after ENTER) ----------
  // Taxonomies often lack the plain major name (e.g. only 'Computer and Information Science'): list the closest
  // options in education.fieldOfStudyFallbacks, in order.
  const fos = el('fieldOfStudy');
  const fosNames = [E.fieldOfStudy, E.major, ...(E.fieldOfStudyFallbacks || [])].filter(Boolean);
  if (await fos.count() && fosNames.length) {
    let done = false;
    for (const q of [...new Set(fosNames.map(n => n.split(/\s+/)[0]))]) {
      await fos.evaluate(e => e.scrollIntoView({ block: 'center' })); await fos.click(); await page.waitForTimeout(400); await fos.fill('');
      await fos.pressSequentially(q, { delay: 40 }); await page.keyboard.press('Enter'); await page.waitForTimeout(2500);
      const opts = (await page.locator('[data-automation-id="promptOption"]').allInnerTexts()).map(s => s.trim());
      const r = choose(opts, fosNames, null);
      if (r.want) { await page.locator('[data-automation-id="promptOption"]').filter({ hasText: new RegExp('^\\s*' + esc(r.want) + '\\s*$') }).first().click(); log.push('fos ' + r.want); done = true; }
      await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.locator('h2').first().click({ force: true }).catch(() => {}); await page.waitForTimeout(400);
      if (done) break;
      log.push('FOS no exact option for "' + q + '": ' + JSON.stringify(opts.slice(0, 12)));
    }
    // Enter can COMMIT a single remaining match on its own - read the pills and report anything unexpected.
    const pills = (await page.locator('[data-automation-id^="formField-"]').filter({ has: fos }).locator('[data-automation-id="selectedItem"]').allInnerTexts().catch(() => [])).map(s => s.trim());
    const odd = pills.filter(p => !fosNames.some(n => lc(n) === lc(p)));
    if (odd.length) log.push('!! FOS pill(s) not in profile - delete with DELETE_charm: ' + JSON.stringify(odd));
  }
  if (E.gpa) { const gpa = el('gradeAverage'); if (await gpa.count()) { await gpa.evaluate(e => e.scrollIntoView({ block: 'center' })); await gpa.focus(); await page.keyboard.press('Control+A'); await page.keyboard.type(String(E.gpa), { delay: 30 }); await page.keyboard.press('Tab'); } }
  // ---------- Dates (year-only or month/year). Type digits only; the mask inserts separators. ----------
  for (const [k, year, mmyyyy] of [['firstYearAttended', startY, startM + startY], ['lastYearAttended', gradY, gradM + gradY]]) {
    if (!year) { log.push('profile has no year for ' + k); continue; }
    const box = page.locator('[id="' + px + '--' + k + '-dateSectionYear"]');
    if (await box.count()) { await box.evaluate(e => e.scrollIntoView({ block: 'center' })); await box.click(); for (let q = 0; q < 4; q++) await page.keyboard.press('Backspace'); await page.keyboard.type(year, { delay: 120 }); await page.keyboard.press('Tab'); await page.waitForTimeout(400); }
    else { const m = page.locator('[id="' + px + '--' + k + '-dateSectionMonth"]'); if (await m.count()) { await m.evaluate(e => e.scrollIntoView({ block: 'center' })); await m.click(); await page.keyboard.type(mmyyyy, { delay: 60 }); } }
  }
  // ---------- Resume: delete any carried-over file (Use My Last Application re-attaches the PREVIOUS resume) ----------
  const del = page.locator('[data-automation-id="delete-file"]'); const n = await del.count();
  for (let k = 0; k < n; k++) { await page.locator('[data-automation-id="delete-file"]').first().click(); await page.waitForTimeout(1000); }
  await page.locator('input[type=file]').first().setInputFiles(PDF); await page.waitForTimeout(6000);
  // ---------- LinkedIn (www form - some fields reject https://linkedin.com/...) ----------
  const li = page.locator('[data-automation-id^="formField-"]').filter({ has: page.locator('label', { hasText: /linkedin/i }) }).locator('input').first();
  if (L.linkedin && await li.count()) { await li.evaluate(e => e.scrollIntoView({ block: 'center' })); await li.click(); await li.fill(''); await li.pressSequentially(L.linkedin, { delay: 10 }); await page.keyboard.press('Tab'); }
  await page.keyboard.press('Escape'); await page.locator('h2').first().click({ force: true }).catch(() => {}); await page.waitForTimeout(800);
  // ---------- Read-back ----------
  const v = await page.evaluate((px) => { const out = []; document.querySelectorAll('[data-automation-id^="formField-"]').forEach(f => { const id = f.querySelector('input,button,textarea')?.id || ''; if (!/education|linkedin|social|website/i.test(id + (f.innerText || '').slice(0, 30))) return; const lab = ((f.querySelector('label,legend') || {}).innerText || '').replace(/\s+/g, ' ').trim().slice(0, 35); const btn = f.querySelector('button[aria-haspopup]'); const ds = [...f.querySelectorAll('[data-automation-id^="dateSection"][data-automation-id$="-input"]')].map(i => i.value).join('/'); const inp = f.querySelector('input:not([type=hidden]):not([type=radio]):not([type=checkbox]),textarea'); const pills = [...f.querySelectorAll('[data-automation-id="selectedItem"]')].map(p => p.innerText).join(','); out.push(lab + ' => ' + (btn ? btn.innerText.trim() : ds || (inp ? JSON.stringify(inp.value) : '')) + ' ' + pills); }); out.push('WORK ROWS ' + document.querySelectorAll('[id^="workExperience-"][id$="--jobTitle"]').length); out.push('FILES ' + [...document.querySelectorAll('[data-automation-id="file-upload-item"]')].map(f => f.innerText.replace(/\n/g, ' ')).join(';')); out.push('REQUIRED EMPTY: ' + [...document.querySelectorAll('[data-automation-id^="formField-"]')].filter(f => /\*/.test((f.querySelector('label,legend') || {}).innerText || '') && !(f.querySelector('button[aria-haspopup]') && !/Select One/.test(f.querySelector('button[aria-haspopup]').innerText)) && ![...f.querySelectorAll('input:not([type=hidden]),textarea')].some(i => i.value && i.type !== 'checkbox' && i.type !== 'radio') && !f.querySelector('[data-automation-id="selectedItem"]') && !f.querySelector('input:checked')).map(f => ((f.querySelector('label,legend') || {}).innerText || '').trim().slice(0, 40)).join(' | ')); return out.join('\n'); }, px);
  const want = 'WORK ROWS expected ' + (P.experience || []).length + ' | graduation expected ' + gradM + '/' + gradY;
  return log.join('\n') + '\n---\n' + v + '\n' + want;
}
