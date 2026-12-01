async (page) => {
  const P = /*@PROFILE*/ null;
  if (!P) return 'template not built - run: node fillers/build.js';
  // SmartRecruiters Experience filler - adds EVERY role in profile.json > experience.
  // Title/Company/Office are typeahead comboboxes that offer the typed text as an option:
  // type, then click the option whose name matches EXACTLY (Escape discards the text).
  // From/To open a month grid: step the Year spinbutton, click gridcell '<Month> 1, <yyyy>'.
  // Skips a role whose title AND company are already listed. Real input only. Never clicks Next.
  const ROLES = (P.experience || []).map(e => ({
    title: e.title, company: e.company, location: e.location || '', current: !!e.currentlyWorking,
    from: [String(e.startMonth || '').padStart(2, '0'), String(e.startYear || '')],
    to: [String(e.endMonth || '').padStart(2, '0'), String(e.endYear || '')],
    desc: (e.bullets || []).map(b => '• ' + b).join('\n'),
  }));
  if (!ROLES.length) return 'profile.json has no experience[] entries - nothing to fill';
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const out = [];
  // Scope the "already listed" check to the Experience section only: a page heading such as
  // "Software Engineering Internships" once made a role look listed and it was skipped.
  const listed = async () => { const s = (await page.locator('body').ariaSnapshot()).split('text: Title')[0]; const a = s.indexOf('heading "Experience'); const b = s.indexOf('heading "Education"'); return a >= 0 ? s.slice(a, b > a ? b : undefined) : s; };
  const combo = async (name, v) => {
    const c = page.getByRole('combobox', { name, exact: true }).last();
    await c.click(); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete');
    await c.pressSequentially(v, { delay: 15 }); await page.waitForTimeout(1800);
    await page.getByRole('option', { name: v, exact: true }).first().click(); await page.waitForTimeout(500);
  };
  const pickMonth = async (which, mm, yyyy) => {
    await page.getByRole('textbox', { name: which, exact: true }).last().click(); await page.waitForTimeout(900);
    const dlg = page.getByRole('dialog', { name: which });
    for (let i = 0; i < 12; i++) {
      const sp = dlg.getByRole('spinbutton', { name: 'Year' });
      const y = Number(await sp.inputValue().catch(() => '')) || Number(await sp.getAttribute('aria-valuenow')) || Number((await sp.textContent() || '').trim());
      if (!y) throw new Error('could not read the Year spinbutton');
      if (y === Number(yyyy)) break;
      await dlg.getByRole('button', { name: y > Number(yyyy) ? 'Previous year' : 'Next year' }).click(); await page.waitForTimeout(300);
    }
    await dlg.getByRole('gridcell', { name: MONTHS[Number(mm) - 1] + ' 1, ' + yyyy, exact: true }).click(); await page.waitForTimeout(500);
  };
  for (const r of ROLES) {
    if ((await listed()).includes(r.title) && (await listed()).includes(r.company)) { out.push('SKIP listed: ' + r.title); continue; }
    if (!(await page.getByRole('combobox', { name: 'Title', exact: true }).count())) {
      await page.getByRole('button', { name: 'Add' }).first().click(); await page.waitForTimeout(1500);
    }
    await combo('Title', r.title);
    await combo('Company', r.company);
    // Office location options read 'City, ST, US' for US places.
    if (r.location) { try { await combo('Office location', /,\s*[A-Z]{2}$/.test(r.location) ? r.location + ', US' : r.location); } catch (e) { out.push('office location not picked: ' + e.message.slice(0, 60)); } }
    const d = page.getByRole('textbox', { name: 'Description', exact: true }).last();
    await d.click(); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete');
    if (await d.inputValue()) throw new Error('Description did not clear - would append');
    // SmartRecruiters rejects ';' ("This field cannot contain following characters: ;") and the editor then stays
    // open, so the NEXT role's text overwrote the previous one. Replace ';' before typing.
    await d.pressSequentially(r.desc.replace(/;/g, ','), { delay: 2 });
    await pickMonth('From', r.from[0], r.from[1]);
    if (r.current) { const cb = page.getByRole('checkbox', { name: 'I currently work here' }).last(); if (!(await cb.isChecked())) await cb.click(); }
    else await pickMonth('To', r.to[0], r.to[1]);
    await page.getByRole('button', { name: 'Save', exact: true }).last().click(); await page.waitForTimeout(1500);
    // ANY alert left in the experience block, or an editor still open, means the save failed
    const exp = (await page.locator('body').ariaSnapshot()).split('heading "Education"')[0];
    const err = exp.match(/alert: [^\n]*\S[^\n]*/gi) || (/combobox "Title"/.test(exp) ? ['editor still open after Save'] : null);
    out.push((err ? 'ERR ' + err.join(';') + ' ' : 'saved ') + r.company + ' / ' + r.title);
    if (err) break;
  }
  const snap = await page.locator('body').ariaSnapshot();
  const i = snap.indexOf('Experience *'), j = snap.indexOf('heading "Education"');
  return out.join('\n') + '\n--- LIST (profile has ' + ROLES.length + ' role(s))\n' + snap.slice(i, j).slice(0, 2500);
}
