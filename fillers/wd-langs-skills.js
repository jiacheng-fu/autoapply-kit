async (page) => {
  const P = /*@PROFILE*/ null;
  if (!P) return 'template not built - run: node fillers/build.js';
  // Workday My Experience: fill the OPTIONAL sections "Use My Last Application" leaves empty. Optional fields are not
  // skippable - fill every one the profile answers truthfully. Idempotent: skips anything already present.
  //  - Languages: profile answerBank.languagesSpoken [{ language, proficiency, fluent?, aliases?, fallbacks? }].
  //    "fluent" box ticked when proficiency is native/fluent/bilingual (or fluent: true). Proficiency dropdowns get the
  //    option naming that proficiency; for native/bilingual, the native/bilingual option, else the top of the scale.
  //  - Skills: only profile answerBank.skillsForForms (things on the resume), and only an EXACT option name: the skill,
  //    'Skill (Programming Language)', 'Skill (Software)', the built-in aliases below, or answerBank.skillOptionAliases.
  //    Enter can auto-commit the single remaining match - any pill that is not an accepted name is deleted.
  //  - Websites: every non-empty links.github / links.personalWebsite / links.portfolio not already present.
  // Never clicks Next. Returns a read-back.
  const AB = P.answerBank || {}, LK = P.links || {};
  const BUILTIN = {
    'SQL': ['Structured Query Language (SQL)'],
    'CI/CD': ['Continuous Integration/Continuous Delivery (CI/CD)', 'Continuous Integration and Continuous Delivery (CI/CD)'],
    'Amazon Web Services': ['Amazon Web Services (AWS)', 'AWS'], 'AWS': ['Amazon Web Services', 'Amazon Web Services (AWS)'],
    'React': ['React.js', 'ReactJS'], 'Node.js': ['Node.js (Javascript Library)', 'NodeJS'],
    'Excel': ['Microsoft Excel'], 'PowerPoint': ['Microsoft PowerPoint'], 'Word': ['Microsoft Word'], 'Outlook': ['Microsoft Outlook'],
  };
  const SKILLS = (AB.skillsForForms || []).map(q => [q, [...new Set([q, q + ' (Programming Language)', q + ' (Software)', ...(BUILTIN[q] || []), ...((AB.skillOptionAliases || {})[q] || [])])]]);
  const out = [];
  const exists = sel => page.locator(sel).count();
  // ---------- Languages ----------
  const LANGS = AB.languagesSpoken || [];
  const LG = '[role=group][aria-labelledby="Languages-section"]';
  if (!LANGS.length) out.push('profile has no answerBank.languagesSpoken - Languages left alone');
  else if (await exists(LG)) {
    const rows = () => page.evaluate(G => [...new Set([...document.querySelectorAll(G + ' [id$="--language"]')].map(e => e.id.replace('--language', '')))], LG);
    // Tenants name the same language differently: Mandarin is listed as 'Mandarin', 'Chinese, Mandarin',
    // 'Chinese (Mandarin)' or only 'Chinese'. Add more per language with aliases / fallbacks in the profile.
    const ALIASES = { Mandarin: ['Mandarin', 'Mandarin Chinese', 'Chinese, Mandarin', 'Chinese (Mandarin)', 'Chinese - Mandarin'], Cantonese: ['Cantonese', 'Chinese, Cantonese', 'Chinese (Cantonese)', 'Chinese - Cantonese'] };
    const FALLBACKS = { Mandarin: ['Chinese'] };
    const pickIdx = async (btn, chooser) => {
      await btn.scrollIntoViewIfNeeded(); await btn.click(); await page.waitForTimeout(900);
      const ac = await btn.getAttribute('aria-controls'); const it = page.locator('#' + ac + ' [role=option]');
      const t = (await it.allInnerTexts()).map(s => s.trim()); const k = chooser(t);
      if (k < 0) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); return 'NO OPTION ' + JSON.stringify(t.slice(0, 12)); }
      await it.nth(k).click(); await page.waitForTimeout(700); return (await btn.innerText()).trim();
    };
    for (const L of LANGS) {
      const lang = L.language; if (!lang) continue;
      const names = [lang, ...(ALIASES[lang] || []), ...(L.aliases || [])];
      const fb = [...(FALLBACKS[lang] || []), ...(L.fallbacks || [])];
      const IS = x => names.includes(x), FB = x => fb.includes(x);
      const prof = String(L.proficiency || '');
      const native = /native|bilingual/i.test(prof);
      const fluent = native || /fluent/i.test(prof) || L.fluent === true;
      // Proficiency: an option naming the profile's proficiency; for native/bilingual, that option or else the top of the
      // scale (lists run low -> high). Anything else with no matching option is left blank and reported - never guessed.
      const CHOOSE_PROF = ts => {
        const real = ts.map((t, i) => [t, i]).filter(([t]) => t && !/^Select One$/.test(t));
        let hit = real.filter(([t]) => t.toLowerCase() === prof.toLowerCase());
        if (!hit.length && prof) hit = real.filter(([t]) => new RegExp('\\b' + prof.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(t));
        if (!hit.length && native) { hit = real.filter(([t]) => /native|bilingual/i.test(t)); if (!hit.length && real.length) hit = [real[real.length - 1]]; }
        return hit.length ? hit[0][1] : -1;
      };
      let r = await rows();
      const val = p => page.evaluate(p => ((document.getElementById(p + '--language') || {}).innerText || '').trim(), p);
      let p = null;
      for (const q of r) { const v = await val(q); if (IS(v) || FB(v)) { p = q; break; } }
      if (!p) for (const q of r) if (/^Select One$/.test(await val(q))) { p = q; break; }
      if (!p) { await page.locator(LG + ' button[data-automation-id="add-button"]').first().click(); await page.waitForTimeout(1800); r = await rows(); p = r[r.length - 1]; }
      if (/^Select One$/.test(await val(p))) {
        const res = await pickIdx(page.locator('[id="' + p + '--language"]'), t => { let k = t.findIndex(IS); if (k < 0) k = t.findIndex(FB); return k; });
        if (/^NO OPTION/.test(res)) { out.push('lang ' + lang + ' ' + res.slice(0, 60) + ' - left blank'); continue; }
      }
      const cb = page.locator('[id="' + p + '--native"]');
      if (fluent && await cb.count() && !(await cb.isChecked())) { await cb.click(); await page.waitForTimeout(400); }
      const profIds = await page.evaluate(p => [...document.querySelectorAll('[data-automation-id^="formField-"]')].filter(f => f.querySelector('[id^="' + p + '--"]') && !f.querySelector('[id="' + p + '--language"]')).map(f => f.querySelector('button[aria-haspopup]')).filter(Boolean).map(b => b.id), p);
      const profs = [];
      for (const bid of profIds) { const b = page.locator('[id="' + bid + '"]'); profs.push(/^Select One$/.test((await b.innerText()).trim()) ? await pickIdx(b, CHOOSE_PROF) : (await b.innerText()).trim()); }
      out.push('lang ' + (await val(p)) + ' fluent=' + (await cb.count() ? await cb.isChecked() : 'n/a') + ' ' + profs.join(' / '));
    }
  } else out.push('no Languages section');
  // ---------- Skills ----------
  const F = '[data-automation-id="formField-skills"]';
  if (!SKILLS.length) out.push('profile has no answerBank.skillsForForms - Skills left alone');
  else if (await exists(F)) {
    const pills = () => page.locator(F + ' [data-automation-id="selectedItem"]').allInnerTexts().then(a => a.map(s => s.trim()));
    const okNames = new Set(SKILLS.flatMap(([, names]) => names));
    for (const [q, names] of SKILLS) {
      const have = await pills(); if (have.some(h => names.includes(h))) continue;
      const inp = page.locator(F + ' input').first();
      // A results list left open by the previous term intercepts a pointer click on the input - close any open
      // list first, then FOCUS the input instead of clicking it.
      for (let e = 0; e < 3 && await page.locator('[data-automation-id="activeListContainer"]').count(); e++) { await page.keyboard.press('Escape'); await page.waitForTimeout(400); }
      await inp.focus(); await inp.fill(''); await inp.pressSequentially(q, { delay: 20 }); await page.keyboard.press('Enter'); await page.waitForTimeout(1800);
      for (const a of (await pills()).filter(p => !have.includes(p))) if (!names.includes(a)) { await page.locator(F + ' [data-automation-id="selectedItem"]').filter({ hasText: a }).locator('[data-automation-id="DELETE_charm"]').first().click(); await page.waitForTimeout(600); out.push('removed auto-pick ' + a); }
      if (!(await pills()).some(h => names.includes(h))) {
        const opts = page.locator('[data-automation-id="activeListContainer"] [data-automation-id="promptOption"]');
        const t = (await opts.allInnerTexts()).map(s => s.trim()); const k = t.findIndex(x => names.includes(x));
        if (k >= 0) { await opts.nth(k).click(); await page.waitForTimeout(900); } else out.push('no exact skill for ' + q + ' (add the tenant\'s name to answerBank.skillOptionAliases if one fits)');
      }
      await page.keyboard.press('Escape'); await page.waitForTimeout(400);
    }
    const final = await pills(); const bad = final.filter(p => !okNames.has(p));
    out.push('SKILLS ' + JSON.stringify(final) + (bad.length ? '  !! NOT IN PROFILE: ' + JSON.stringify(bad) : ''));
  } else out.push('no Skills section');
  // ---------- Websites ----------
  const SITES = [...new Set([LK.github, LK.personalWebsite, LK.portfolio].filter(Boolean))];
  const WG = '[role=group][aria-labelledby="Websites-section"]';
  if (!SITES.length) out.push('profile has no github / personalWebsite / portfolio link');
  else if (await exists(WG)) {
    // An empty row already on the page is reused before another is added, so no blank (required-once-added) row is left behind.
    for (const url of SITES) {
      const key = url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '').toLowerCase();
      const vals = await page.locator(WG + ' input').evaluateAll(is => is.map(i => i.value));
      if (vals.some(v => v.toLowerCase().includes(key))) continue;
      let idx = vals.findIndex(v => !v);
      if (idx < 0) { await page.locator(WG + ' button[data-automation-id="add-button"]').first().click(); await page.waitForTimeout(1500); idx = (await page.locator(WG + ' input').count()) - 1; }
      const u = page.locator(WG + ' input').nth(idx);
      await u.click(); await u.pressSequentially(url, { delay: 12 }); await page.keyboard.press('Tab'); await page.waitForTimeout(400);
    }
    out.push('WEBSITES ' + JSON.stringify(await page.locator(WG + ' input').evaluateAll(is => is.map(i => i.value))));
  } else out.push('no Websites section');
  return out.join('\n');
}
