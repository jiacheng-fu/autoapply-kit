async (page) => {
  const P = /*@PROFILE*/ null;
  if (!P) return 'template not built - run: node fillers/build.js';
  // Generic Greenhouse (job-boards.greenhouse.io) filler. Config-driven, label-resolved, NEVER submits
  // (submit with gh-submit.js after reading the VERIFY dump). Real input only: fill() for text (Greenhouse accepts it),
  // click-the-option for react-select, setInputFiles for the resume.
  // window.__GH = {
  //   pdf: '<abs path>'  OR  variant: '<resume-for.js variant id>' (+ coop: true for the co-op build),
  //   profileSteps: true,      // prepend First/Last Name (LEGAL name), Email, Phone, LinkedIn from profile.json
  //   known: ['<label regex src>', ...],   // required labels you handle by hand / that need no answer
  //   steps: [
  //     ['t', '<label regex>', 'value'],                                                    // text / textarea
  //     ['s', '<label regex>', 'Exact option' | 're:<regex>', 'typed filter (optional)'],   // react-select
  //     ['c', '<whole label text of ONE checkbox>'],                                       // one box of a checkbox group
  //     ['f'] ] }                                                                           // resume upload (first file input)
  // Lessons built in:
  //  - Never assume option ORDER: one tenant's government-official question lists "No, I am not..." as option 0.
  //    Read the option list; match by whole text.
  //  - A react-select reads back EMPTY in input.value even when set - the verify reads the rendered singleValue /
  //    multi-value chips (camelCase AND kebab-case class names). An option already chosen DISAPPEARS from a multi-select menu.
  //  - A 're:' regex that matches MORE THAN ONE option is ambiguous and is refused ('re:^Bachelor' once silently took
  //    'Bachelor of Arts', the first of 15 'Bachelor...' options, for a B.S.). Anchor the regex fully.
  //  - "Select all that apply" groups (ids question_N[]_<opt>) must be ticked box by box, matched by WHOLE label: clicking
  //    the group id lands on whichever box sits under its center (once a sanctions-country box). Verify lists every ticked box.
  //  - Location (City) autocompletes silently clear unless a suggestion is CLICKED - use an 's' step with a typed filter.
  //  - Required fields can hide inside education/employment blocks (e.g. Discipline) - the UNKNOWN REQUIRED check catches them.
  //  - An invisible reCAPTCHA badge (size=invisible) is normal; only a visible anchor / hCaptcha is a captcha for the user.
  // Refuses if a REQUIRED label (with *) is not matched by any step or by `known`. Legal name only.
  const id = P.identity || {}, ct = P.contact || {}, L = P.links || {}, K = P._kit || {};
  const cfg = await page.evaluate(() => window.__GH || null);
  if (!cfg || !cfg.steps) return 'set window.__GH = { pdf | variant, steps } first';
  const pdf = cfg.pdf || (cfg.variant ? (cfg.coop ? K.resumeOutCoop + K.sep + cfg.variant + K.sep + K.coopResumeFile : K.resumeOut + K.sep + cfg.variant + K.sep + K.resumeFile) : null);
  if (cfg.steps.some(s => s[0] === 'f') && !pdf) return 'an [\'f\'] step needs __GH.pdf or __GH.variant';
  const PROFILE_STEPS = [['t', '^First Name\\s*\\*?$', id.legalFirstName], ['t', '^Last Name\\s*\\*?$', id.legalLastName], ['t', '^Email\\s*\\*?$', ct.email],
    ['t', '^Phone\\s*\\*?$', ct.phone], ['t', '^LinkedIn( Profile| URL)?\\s*\\*?$', L.linkedin]].filter(s => s[2] && !cfg.steps.some(c => c[1] === s[1]));
  const steps = (cfg.profileSteps ? PROFILE_STEPS : []).concat(cfg.steps);
  const log = [];
  const norm = s => s.replace(/\s+/g, ' ').trim();
  const labels = await page.evaluate(() => [...document.querySelectorAll('label')].map(l => l.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean));
  const covered = [...steps.filter(s => s[0] !== 'f').map(s => s[0] === 'c' ? '^' + s[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$' : s[1]), ...(cfg.known || []), '^Attach$', '^Enter manually$', '^Dropbox', '^Google Drive'];
  const unknownReq = labels.filter(l => /\*/.test(l) && !covered.some(src => new RegExp(src, 'i').test(l)));
  if (unknownReq.length) return 'UNKNOWN REQUIRED LABELS - stop: ' + JSON.stringify(unknownReq);
  const forLabel = async src => page.evaluate(s => { const r = new RegExp(s, 'i'); const l = [...document.querySelectorAll('label')].find(x => r.test(x.innerText.replace(/\s+/g, ' ').trim())); return l ? l.getAttribute('for') : null; }, src);
  for (const st of steps) {
    if (st[0] === 'f') { await page.locator('input[type=file]').first().setInputFiles(pdf); await page.waitForTimeout(3500); log.push('resume set'); continue; }
    if (st[0] === 'c') {
      const cid = await page.evaluate(want => { const l = [...document.querySelectorAll('label')].find(x => x.innerText.replace(/\s+/g, ' ').trim() === want); const f = l && l.getAttribute('for'); const i = f && document.getElementById(f); return i && i.type === 'checkbox' ? f : null; }, norm(st[1]));
      if (!cid) { log.push('NO CHECKBOX with whole label "' + st[1] + '"'); continue; }
      const cb = page.locator('[id="' + cid + '"]'); if (!(await cb.isChecked())) { await page.locator('label[for="' + cid + '"]').first().click(); await page.waitForTimeout(300); }
      continue;
    }
    const fid = await forLabel(st[1]); if (!fid) { log.push('MISSING ' + st[1]); continue; }
    if (st[0] === 't') { const el = page.locator('[id="' + fid + '"]'); await el.scrollIntoViewIfNeeded(); await el.fill(''); await el.fill(st[2]); continue; }
    const inp = page.locator('input[id="' + fid + '"]'); await inp.scrollIntoViewIfNeeded(); await inp.click(); await page.waitForTimeout(500);
    if (st[3]) { await page.keyboard.type(st[3], { delay: 50 }); await page.waitForTimeout(1500); }
    const o = page.locator('[class*="select__option"]'); const t = (await o.allInnerTexts()).map(norm);
    const want = st[2]; const i = want.startsWith('re:') ? t.findIndex(x => new RegExp(want.slice(3)).test(x)) : t.findIndex(x => x === want);
    if (want.startsWith('re:')) { const hits = t.filter(x => new RegExp(want.slice(3)).test(x)); if (hits.length > 1) { await page.keyboard.press('Escape'); log.push('AMBIGUOUS "' + want + '" for ' + st[1] + ' matches ' + hits.length + ': ' + JSON.stringify(hits.slice(0, 8))); continue; } }
    if (i < 0) { await page.keyboard.press('Escape'); log.push('NO OPTION "' + want + '" for ' + st[1] + ' :: ' + JSON.stringify(t.slice(0, 14))); continue; }
    await o.nth(i).click(); await page.waitForTimeout(400);
  }
  await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(500);
  const v = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll('[class*="select__control"]').forEach(c => { const inp = c.querySelector('input'); const l = inp && document.querySelector('label[for="' + CSS.escape(inp.id) + '"]'); const sv = [...c.querySelectorAll('[class*="singleValue"], [class*="single-value"], [class*="multiValue__label"], [class*="multi-value__label"]')].map(x => x.innerText).join(' + '); out.push('SEL ' + (l ? l.innerText.replace(/\s+/g, ' ').trim().slice(0, 60) : inp && inp.id) + ' => ' + (sv || '(EMPTY)')); });
    document.querySelectorAll('input[type=text], input[type=tel], input[type=email], textarea').forEach(i => { const l = i.id && document.querySelector('label[for="' + CSS.escape(i.id) + '"]'); if (l && !i.closest('[class*="select__control"]')) out.push('TXT ' + l.innerText.replace(/\s+/g, ' ').trim().slice(0, 40) + ' = ' + (i.value || '(EMPTY)').slice(0, 60) + (i.value.length > 60 ? '...(' + i.value.length + ')' : '')); });
    document.querySelectorAll('input[type=checkbox]:checked').forEach(c => { const l = c.id && document.querySelector('label[for="' + CSS.escape(c.id) + '"]'); out.push('[x] ' + (l ? l.innerText.replace(/\s+/g, ' ').trim().slice(0, 90) : c.id)); });
    const m = document.body.innerText.match(/[^\n]*\.pdf[^\n]*/i); out.push('FILE ' + (m ? m[0].slice(0, 60) : '(none)'));
    out.push('visible captcha? ' + !!document.querySelector('iframe[src*="recaptcha/api2/anchor"]:not([src*="size=invisible"]), iframe[src*="hcaptcha"]') + ' | recaptcha sizes: ' + [...document.querySelectorAll('iframe[src*="recaptcha"]')].map(f => (f.src.match(/size=([a-z]+)/) || [])[1]).join(','));
    return out.join('\n');
  });
  return log.join('\n') + '\n---VERIFY---\n' + v;
}
