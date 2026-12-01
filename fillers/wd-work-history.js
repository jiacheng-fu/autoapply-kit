async (page) => {
  const P = /*@PROFILE*/ null;
  if (!P) return 'template not built - run: node fillers/build.js';
  // Fill Workday "Work Experience" with EVERY role in profile.json > experience, in profile order.
  // Rule: work history must list every role, not just the current one - check COMPLETENESS, not only accuracy.
  // "Use My Last Application" copies the old list, gaps included, and Workday locks it after submit.
  // Assumes the Work Experience section is open with ONE empty entry already added (click the section's
  // add-button first). Real keystrokes only. Never clicks Next.
  // Never press Back to fix an earlier step after "Use My Last Application": going Back has silently DROPPED
  // work rows. Fix the step, re-run this filler, and re-dump the whole Review before Submit.
  // Every role carries its own location - a blank location used to be SKIPPED, which left the previous row's
  // location in place when rows shifted.
  const ROLES = (P.experience || []).map(e => ({
    title: e.title, company: e.company, location: e.location || '', current: !!e.currentlyWorking,
    from: [String(e.startMonth || '').padStart(2, '0'), String(e.startYear || '')],
    to: [String(e.endMonth || '').padStart(2, '0'), String(e.endYear || '')],
    desc: (e.bullets || []).map(b => '• ' + b).join('\n'),
  }));
  if (!ROLES.length) return 'profile.json has no experience[] entries - nothing to fill';
  const bad = ROLES.filter(r => !r.title || !r.company || !r.from[1] || (!r.current && !r.to[1]));
  if (bad.length) return 'INCOMPLETE experience entries in profile.json (need title, company, startYear, and endYear unless currentlyWorking): ' + JSON.stringify(bad.map(r => r.title || r.company));
  const prefixes = async () => page.evaluate(() => [...new Set([...document.querySelectorAll('[id^="workExperience-"][id$="--jobTitle"]')].map(e => e.id.replace('--jobTitle', '')))]);
  const typeIn = async (sel, v) => {
    const f = page.locator(sel).first();
    await f.evaluate(e => e.scrollIntoView({ block: 'center' }));
    await f.click();
    // Clear robustly. 'End' only reaches the end of the CURRENT LINE in a textarea, so a multi-line old
    // description once survived the backspaces (new text typed on top, old text left below it).
    if (await f.inputValue()) {
      await page.keyboard.press('Control+End');
      await page.keyboard.press('Control+Shift+Home');
      await page.keyboard.press('Delete');
      await page.waitForTimeout(150);
      const left = await f.inputValue();
      if (left) { await page.keyboard.press('Control+End'); for (let i = 0; i < left.length + 5; i++) await page.keyboard.press('Backspace'); }
      if (await f.inputValue()) throw new Error('could not clear ' + sel);
    }
    await f.pressSequentially(v, { delay: 4 });
    await page.waitForTimeout(150);
  };
  const out = [];
  for (let i = 0; i < ROLES.length; i++) {
    let px = await prefixes();
    if (px.length < i + 1) {
      // "Add Another" inside the Work Experience section
      const btn = page.locator('button[data-automation-id="add-button"]').first();
      await btn.evaluate(e => e.scrollIntoView({ block: 'center' }));
      await btn.click();
      await page.waitForTimeout(1500);
      px = await prefixes();
    }
    const p = px[i];
    const r = ROLES[i];
    await typeIn(`[id="${p}--jobTitle"]`, r.title);
    await typeIn(`[id="${p}--companyName"]`, r.company);
    // Some tenants have NO Location field on work rows - skip it instead of timing out.
    if (r.location && await page.locator(`[id="${p}--location"]`).count()) await typeIn(`[id="${p}--location"]`, r.location);
    const cw = page.locator(`[id="${p}--currentlyWorkHere"]`);
    if (r.current && !(await cw.isChecked())) { await cw.click(); await page.waitForTimeout(500); }
    // Workday date sections: the real <input> is ~0px wide and "outside of the viewport". Click the VISIBLE
    // month box, then type digits only - the mask advances month -> year.
    const dateIn = async (which, mm, yyyy) => {
      const box = page.locator(`[id="${p}--${which}-dateSectionMonth"]`);
      await box.evaluate(e => e.scrollIntoView({ block: 'center' }));
      await box.click();
      await page.keyboard.type(mm + yyyy, { delay: 60 });
      await page.waitForTimeout(250);
    };
    await dateIn('startDate', r.from[0], r.from[1]);
    if (!r.current) await dateIn('endDate', r.to[0], r.to[1]);
    // Some tenants have NO Role Description field - skip it instead of timing out.
    if (r.desc && await page.locator(`[id="${p}--roleDescription"]`).count()) await typeIn(`[id="${p}--roleDescription"]`, r.desc);
    await page.keyboard.press('Tab');
    await page.waitForTimeout(400);
  }
  // Read-back of every entry + completeness check against the profile
  const px = await prefixes();
  for (const p of px) {
    const v = await page.evaluate(pp => {
      const g = s => document.getElementById(pp + s);
      return { title: g('--jobTitle')?.value, company: g('--companyName')?.value, location: g('--location')?.value, current: g('--currentlyWorkHere')?.checked,
        from: (g('--startDate-dateSectionMonth-input')?.value || '') + '/' + (g('--startDate-dateSectionYear-input')?.value || ''),
        to: g('--endDate-dateSectionMonth-input') ? (g('--endDate-dateSectionMonth-input').value + '/' + g('--endDate-dateSectionYear-input').value) : '(hidden)',
        descLen: (g('--roleDescription')?.value || '').length };
    }, p);
    out.push(JSON.stringify(v));
  }
  const flag = px.length !== ROLES.length ? '  !! ' + px.length + ' rows on the page, profile has ' + ROLES.length : '';
  return 'ENTRIES: ' + px.length + flag + '\n' + out.join('\n');
}
