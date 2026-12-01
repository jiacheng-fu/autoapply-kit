async (page) => {
  const P = /*@PROFILE*/ null;
  if (!P) return 'template not built - run: node fillers/build.js';
  // Microsoft Careers (Eightfold) apply-form filler. Run AFTER the resume was uploaded with
  // browser_click("Upload new") + browser_file_upload - the upload re-parses the PDF and wipes
  // Address/Postal Code and resets the name fields, ASYNCHRONOUSLY (a check right after the upload looks intact;
  // the wipe lands seconds later). This waits 20 s, repairs the contact block from profile.json, answers work
  // authorization (it does NOT persist between reqs), the job-specific questions it recognises, and ticks the
  // acknowledgments. Never submits. Unknown job-specific questions are RETURNED for the user to decide.
  // Microsoft caps ACTIVE applications at 10; at the cap, Submit silently does nothing and only the network log shows
  // POST /api/application/v2/submit -> 400 "You've reached the 10-application limit".
  // Re-selecting Country/region REBUILDS the State control under a NEW id - re-inventory ids after any country fix.
  const id = P.identity || {}, ct = P.contact || {}, E = P.education || {}, WA = P.workAuthorization || {}, K = P._kit || {};
  const yn = b => (b === true ? 'Yes' : b === false ? 'No' : null);
  // Job-specific questions, answered ONLY from profile.json facts (null = not answered, returned as UNKNOWN):
  const isBachelor = /bachelor/i.test(String(E.degree || E.degreeFull || ''));
  const JOBQ = [
    [/currently pursuing a Bachelor.s Degree/i, yn(E.currentlyEnrolled == null ? null : !!E.currentlyEnrolled && isBachelor)],
    [/one (additional )?(quarter|semester)/i, yn(E.returningToSchoolAfterInternship)],
    [/enrolled in a full-time bachelor.s/i, yn(E.enrolledFullTime == null ? null : !!E.enrolledFullTime && isBachelor)],
  ];
  await page.waitForTimeout(20000);
  const out = [];
  const retype = async (sel, v) => {
    if (v == null || v === '') { out.push('profile has no value for ' + sel); return; }
    const f = page.locator(sel).first();
    if ((await f.inputValue()) === v) return;
    await f.scrollIntoViewIfNeeded(); await f.click();
    await page.keyboard.press('Control+a'); await page.keyboard.press('Delete');
    if (await f.inputValue()) { await page.keyboard.press('End'); for (let i = 0; i < 60; i++) await page.keyboard.press('Backspace'); }
    await f.pressSequentially(v, { delay: 25 }); await page.keyboard.press('Tab'); await page.waitForTimeout(300);
    out.push('repaired ' + sel);
  };
  // The firstname/lastname pair here is the PREFERRED name; it gets the legal name unless the profile sets a preferred one.
  await retype('#Contact_Information_firstname', id.preferredFirstName || id.legalFirstName);
  await retype('#Contact_Information_lastname', id.legalLastName);
  await retype('#Contact_Information_q_address', ct.addressLine1);
  await retype('#Contact_Information_q_city', ct.city);
  await retype('#Contact_Information_q_zip', ct.postalCode);
  // Work authorization: the input ids (input-43 etc.) shift between reqs; aria-labelledby does not.
  const waIds = await page.evaluate(() => ['_q_cust_workLegalAuth_label', '_q_cust_empEligibility_label']
    .map(s => document.querySelector('input[role=combobox][aria-labelledby$="' + s + '"]')?.id).filter(Boolean));
  if (waIds.length !== 2) return out.concat('WORK AUTH COMBOS NOT FOUND: ' + JSON.stringify(waIds)).join('\n');
  const combo = async (cid, val) => {
    const c = page.locator('[id="' + cid + '"]');
    if ((await c.inputValue()) === val) return;
    await c.scrollIntoViewIfNeeded(); await c.click(); await page.waitForTimeout(500);
    await c.pressSequentially(val, { delay: 60 }); await page.waitForTimeout(900);
    await page.locator('[role=option]:visible').filter({ hasText: new RegExp('^\\s*' + val + '\\s*$') }).first().click(); await page.waitForTimeout(600);
    await page.locator('h1, h2').first().click({ force: true }).catch(() => {}); await page.waitForTimeout(400);
  };
  const authorized = yn(WA.authorizedToWorkInUS);
  const sponsor = (WA.requiresSponsorshipNow == null && WA.requiresSponsorshipFuture == null) ? null : yn(!!(WA.requiresSponsorshipNow || WA.requiresSponsorshipFuture));
  if (authorized) await combo(waIds[0], authorized); else out.push('UNKNOWN: profile workAuthorization.authorizedToWorkInUS');   // legally authorized to work
  if (sponsor) await combo(waIds[1], sponsor); else out.push('UNKNOWN: profile workAuthorization.requiresSponsorship*');       // sponsorship now or in future
  // Two more combos can arrive carried-over or empty:
  // (a) 'Is your legal name the same as your preferred name?' -> Yes unless the profile sets a different preferred name.
  // (b) 'Where would you like to apply for <job>' (location multiselect) arrives EMPTY -> the first option in the
  //     profile's country. Check it by hand if the req lists several locations.
  const idByLabel = src => page.evaluate(s => { const r = new RegExp(s); const e = [...document.querySelectorAll('input[role=combobox]')].filter(e => e.offsetParent).find(e => r.test((e.getAttribute('aria-labelledby') || '').split(' ').map(i => document.getElementById(i)?.innerText || '').join(' '))); return e ? e.id : null; }, src);
  const nameId = await idByLabel('legal name the same as your preferred name');
  if (nameId) await combo(nameId, (!id.preferredFirstName || id.preferredFirstName === id.legalFirstName) ? 'Yes' : 'No');
  const country = /^(US|USA)$/i.test(ct.countryAbbr || '') || /^United States/i.test(ct.country || '') ? 'United States' : (ct.country || 'United States');
  const locId = await idByLabel('Where would you like to apply');
  if (locId && !(await page.evaluate(cn => [...document.querySelectorAll('[class*="chip"],[class*="Chip"]')].some(e => e.offsetParent && e.innerText.includes(cn)), country))) {
    const c = page.locator('[id="' + locId + '"]'); await c.scrollIntoViewIfNeeded(); await c.click(); await page.waitForTimeout(800);
    const opt = page.locator('[role=option]:visible').filter({ hasText: new RegExp('^\\s*' + country.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ',') }).first();
    if (await opt.count()) { await opt.click(); await page.waitForTimeout(600); out.push('location picked'); } else out.push('LOCATION: no ' + country + ' option - check by hand');
    await page.locator('h1, h2').first().click({ force: true }).catch(() => {});
  }
  // Job-specific radio groups
  const groups = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('input[type=radio][id^="Job_specific_questions_"]')].map(r => r.id);
    const base = [...new Set(ids.map(i => i.replace(/-\d+\.\d+$/, '')))];
    return base.map(b => {
      const first = document.getElementById(ids.find(i => i.startsWith(b)));
      let q = first; for (let i = 0; i < 6 && q; i++) q = q.parentElement;
      const opts = ids.filter(i => i.startsWith(b)).map(i => ({ id: i, label: (document.querySelector('label[for="' + i + '"]')?.innerText || '').trim() }));
      return { base: b, text: (q?.innerText || '').split('\n')[0], opts };
    });
  });
  for (const g of groups) {
    const k = JOBQ.find(([re]) => re.test(g.text));
    if (!k || !k[1]) { out.push('UNKNOWN JOB QUESTION: ' + g.text + ' ' + JSON.stringify(g.opts.map(o => o.label))); continue; }
    const o = g.opts.find(o => o.label === k[1]);
    if (!o) { out.push('NO OPTION "' + k[1] + '" for: ' + g.text); continue; }
    if (!(await page.locator('[id="' + o.id + '"]').isChecked())) await page.locator('label[for="' + o.id + '"]').click();
  }
  for (const aid of await page.evaluate(() => [...document.querySelectorAll('input[type=checkbox][id^="Acknowledgment_"]')].map(c => c.id))) {
    if (!(await page.locator('[id="' + aid + '"]').isChecked())) { await page.locator('label[for="' + aid + '"]').click().catch(() => {}); await page.waitForTimeout(300); }
  }
  await page.waitForTimeout(8000);   // the wipe can land late - read back only after a pause
  const resumeNames = [...new Set([K.resumeFile, K.coopResumeFile].filter(Boolean))];
  const rb = await page.evaluate(([ids, names]) => {
    const v = i => document.getElementById(i)?.value;
    const combos = [...document.querySelectorAll('input[role=combobox]')].filter(e => e.offsetParent).map(e => e.value);
    return {
      resume: [...document.querySelectorAll('input')].map(i => i.value).find(x => names.some(n => x.includes(n)) || /\.pdf$/i.test(x)),
      pref: v('Contact_Information_firstname') + ' ' + v('Contact_Information_lastname'),
      legal: v('Contact_Information_q_cust_firstName') + ' ' + v('Contact_Information_q_cust_lastName'),
      email: v('Contact_Information_email'), phone: v('Contact_Information_q_phone'),
      addr: v('Contact_Information_q_address') + ', ' + v('Contact_Information_q_city') + ' ' + v('Contact_Information_q_zip'),
      workAuth: ids.map(v), combos,
      jobQ: [...document.querySelectorAll('input[type=radio][id^="Job_specific_questions_"]:checked')].map(r => document.querySelector('label[for="' + r.id + '"]')?.innerText.trim()),
      acks: [...document.querySelectorAll('input[type=checkbox][id^="Acknowledgment_"]')].map(c => c.checked),
    };
  }, [waIds, resumeNames]);
  return out.concat(JSON.stringify(rb, null, 1)).join('\n');
}
