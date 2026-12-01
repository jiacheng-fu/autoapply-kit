async (page) => {
  const P = /*@PROFILE*/ null;
  if (!P) return 'template not built - run: node fillers/build.js';
  // Generic Workday step 1 (My Information) filler for a NEW tenant. Real input only; never clicks Next.
  // Every value comes from profile.json (built in by fillers/build.js): legal name, address, phone, How Did You Hear.
  // HDYH: profile answerBank.howDidYouHearPrefer (regex sources tried in order against the WHOLE option text) or the
  // neutral built-in list below. Never an option that claims a relationship or status (referral, recruiter contact,
  // current employee/contractor, a career fair or campus event) - the filler refuses those even if a preference matches.
  // HDYH lists are configured PER REQ, not per tenant: two reqs on the same site can offer different leaves.
  const id = P.identity || {}, ct = P.contact || {}, pr = P.priorRelationship || {};
  const log = [];
  const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exact = s => new RegExp('^\\s*' + esc(s) + '\\s*$', 'i');
  const ff = (re) => page.locator('[data-automation-id^="formField-"]').filter({ has: page.locator('label, legend', { hasText: re }) }).first();
  const has = async (re) => (await ff(re).count()) > 0;
  const typeIn = async (re, v) => {
    if (v == null || v === '') return log.push('profile has no value for ' + re);
    if (!(await has(re))) return log.push('no field ' + re);
    const i = ff(re).locator('input:not([type=hidden]):not([type=radio]):not([type=checkbox])').first();
    await i.evaluate(e => e.scrollIntoView({ block: 'center' })); await i.click(); await i.fill(''); await i.pressSequentially(String(v), { delay: 20 });
    await page.keyboard.press('Tab'); await page.waitForTimeout(250);
  };
  // Plain single-select buttons (State, Phone Device Type...) open a listbox whose items carry NO data-automation-id:
  // follow the button's aria-controls to ITS listbox. A global promptOption query silently hits another widget.
  const pickBtn = async (re, wantRe) => {
    if (!(await has(re))) return log.push('no field ' + re);
    const b = ff(re).locator('button[aria-haspopup]').first();
    await b.evaluate(e => e.scrollIntoView({ block: 'center' })); await b.click(); await page.waitForTimeout(800);
    const ac = await b.getAttribute('aria-controls');
    const o = page.locator('#' + ac + ' [role=option]').filter({ hasText: wantRe }).first();
    if (!(await o.count())) {
      const opts = await page.evaluate(ac => [...(document.getElementById(ac)?.querySelectorAll('[role=option]') || [])].map(x => x.innerText.trim()), ac);
      await page.keyboard.press('Escape');
      return log.push('NO OPTION ' + wantRe + ' @ ' + re + ' :: ' + JSON.stringify(opts.slice(0, 25)));
    }
    await o.click(); await page.waitForTimeout(500);
  };
  // ---------- How Did You Hear (button list OR prompt multiselect) ----------
  const HDYH_DEFAULT = ['^Job Board\\s*[-:]\\s*Other$', '^Other Job Board$', '^Job Board$', '^(Internet|Online) Job (Board|Posting|Site|Search)s?$', '^Job Posting$', '^Other$', '^(Corporate|Company) (Website|Careers? Site)$'];
  const prefs = (((P.answerBank || {}).howDidYouHearPrefer) || HDYH_DEFAULT).map(s => new RegExp(s, 'i'));
  // Truthfulness guard: these claim a relationship or an event the user may not have had.
  const NEVER = /referr|recruiter|employee|current (worker|contractor)|career fair|job fair|campus|university event|hiring event/i;
  // Keep an existing answer (a selected pill or a chosen button value) instead of re-picking.
  const hdyhSet = (await has(/^How Did You Hear/i)) && ((await ff(/^How Did You Hear/i).locator('[data-automation-id="selectedItem"]').count()) > 0 || ((await ff(/^How Did You Hear/i).locator('button[aria-haspopup]').count()) > 0 && !/Select One/.test(await ff(/^How Did You Hear/i).locator('button[aria-haspopup]').first().innerText())));
  if (hdyhSet) log.push('HDYH kept');
  if (!hdyhSet && await has(/^How Did You Hear/i)) {
    const f = ff(/^How Did You Hear/i);
    const choose = opts => { const w = prefs.map(p => opts.find(o => p.test(o))).find(Boolean); return w && NEVER.test(w) ? null : w; };
    if (await f.locator('button[aria-haspopup]').count()) {
      const b = f.locator('button[aria-haspopup]').first(); await b.evaluate(e => e.scrollIntoView({ block: 'center' })); await b.click(); await page.waitForTimeout(800); const ac = await b.getAttribute('aria-controls');
      const opts = await page.evaluate(ac => [...(document.getElementById(ac)?.querySelectorAll('[role=option]') || [])].map(x => x.innerText.trim()), ac);
      const want = choose(opts);
      if (want) { await page.locator('#' + ac + ' [role=option]').filter({ hasText: exact(want) }).first().click(); log.push('HDYH ' + want); } else { await page.keyboard.press('Escape'); log.push('HDYH NO MATCH ' + JSON.stringify(opts)); }
    } else {
      // Prompt multiselect. No typing + Enter here: when a filter leaves exactly ONE match, Enter COMMITS it (that is how
      // a wrong leaf like 'Job Board: Facebook' gets selected). Click category -> leaf instead.
      const i = f.locator('input').first(); await i.evaluate(e => e.scrollIntoView({ block: 'center' })); await i.click(); await page.waitForTimeout(1200);
      let opts = (await page.locator('[data-automation-id="promptOption"]').allInnerTexts()).map(s => s.trim());
      // Hierarchical prompts: a job-board CATEGORY first, then its Other / Not-Listed leaf (e.g. 'Job Site or Social Media' > 'Other Site').
      // A category shows a submenu arrow (data-uxi-multiselectlistitem-hassidecharm="true") and selects NOTHING when clicked -
      // it swaps the list for its children. Only a leaf commits.
      const cat = opts.find(o => /^\s*(Job Boards?|Job Sites?( or Social Media)?|Internet( Job Boards?)?|Online( Job Boards?)?)\s*$/i.test(o));
      let want = cat || choose(opts);
      if (want && want === cat) {
        await page.locator('[data-automation-id="promptOption"]').filter({ hasText: exact(cat) }).first().click(); await page.waitForTimeout(1300);
        opts = (await page.locator('[data-automation-id="promptOption"]').allInnerTexts()).map(s => s.trim());
        want = opts.find(o => /Other/i.test(o) && /Job Board/i.test(o)) || opts.find(o => /^\s*Job Board Not Listed\s*$/i.test(o)) || opts.find(o => /^\s*Other( Site| Website| Job Site)?\s*$/i.test(o)) || choose(opts) || null;
      }
      if (want) { await page.locator('[data-automation-id="promptOption"]').filter({ hasText: exact(want) }).first().click(); log.push('HDYH ' + want); } else log.push('HDYH NO MATCH ' + JSON.stringify(opts.slice(0, 30)));
      await page.waitForTimeout(800); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.locator('h2').first().click({ force: true }).catch(() => {});
      // Read the pill back: a category and leaf with the SAME name ('Other' > 'Other') can log as chosen while nothing is committed.
      const pills = (await f.locator('[data-automation-id="selectedItem"]').allInnerTexts()).map(s => s.trim());
      log.push('HDYH pills ' + JSON.stringify(pills) + (pills.length ? '' : '  !! NOTHING COMMITTED'));
      const bad = pills.filter(p => NEVER.test(p)); if (bad.length) log.push('!! HDYH pill claims a relationship - delete it: ' + JSON.stringify(bad));
    }
  }
  // ---------- Previously employed / worked for -> No (only when the profile says so) ----------
  for (const f of await page.locator('[data-automation-id^="formField-"]').all()) {
    const lab = (await f.locator('label, legend').first().innerText().catch(() => '')).trim();
    if (/previously (been )?(employed|worked)|ever (been )?(worked|employed)|former employee|currently employed by/i.test(lab)) {
      if (pr.previouslyEmployedHere !== false) { log.push('ASK USER (profile priorRelationship.previouslyEmployedHere is not false): ' + lab.slice(0, 80)); continue; }
      const rs = f.locator('input[type=radio]');
      for (let k = 0; k < await rs.count(); k++) { const t = await rs.nth(k).evaluate(e => (e.labels?.[0]?.innerText || '').trim()); if (/^No$/i.test(t)) { const rid = await rs.nth(k).getAttribute('id'); await page.locator('label[for="' + rid + '"]').first().click().catch(() => rs.nth(k).check({ force: true })); } }
      if (await f.locator('button[aria-haspopup]').count()) await pickBtn(new RegExp('^' + esc(lab.slice(0, 30))), /^\s*No\s*$/);
    }
  }
  // ---------- Legal name only ----------
  await typeIn(/^First Name/, id.legalFirstName); await typeIn(/^Last Name/, id.legalLastName);
  if (id.middleName && await has(/^Middle Name/)) await typeIn(/^Middle Name/, id.middleName);
  // Preferred names leak into vendor systems (background checks, test centers that check ID). Untick unless the profile sets one.
  const pn = ff(/I have a preferred name/i).locator('input[type=checkbox]');
  if (await pn.count() && await pn.first().isChecked()) {
    if (!id.preferredFirstName) { await pn.first().click({ force: true }); log.push('unticked preferred name'); } else log.push('preferred name box left ticked (profile sets preferredFirstName) - check its value');
  }
  // ---------- Address + phone ----------
  await typeIn(/^Address Line 1/, ct.addressLine1);
  if (ct.addressLine2 && await has(/^Address Line 2/)) await typeIn(/^Address Line 2/, ct.addressLine2);
  await typeIn(/^City/, ct.city);
  if (await has(/^State/)) await pickBtn(/^State/, exact(ct.state || ''));
  await typeIn(/^Postal Code/, ct.postalCode);
  if (ct.county && await has(/^County/)) await typeIn(/^County/, ct.county);
  if (await has(/^Phone Device Type/)) {
    const cur = (await ff(/^Phone Device Type/).locator('button[aria-haspopup]').first().innerText()).trim();
    if (/Select One/.test(cur)) {
      const want = /mobile|cell/i.test(ct.phoneType || 'Mobile') ? /^\s*(Mobile|Cell|Cell Phone|Personal Mobile|Pers Mobile|Mobile Phone)\s*$/i : exact(ct.phoneType);
      await pickBtn(/^Phone Device Type/, want);
    }
  }
  await typeIn(/^Phone Number/, ct.phoneDigitsOnly || String(ct.phone || '').replace(/\D/g, ''));
  await page.keyboard.press('Escape'); await page.locator('h2').first().click({ force: true }).catch(() => {}); await page.waitForTimeout(600);
  // ---------- Read-back (verify before Next) ----------
  const v = await page.evaluate(() => [...document.querySelectorAll('[data-automation-id^="formField-"]')].map(f => { const lab = ((f.querySelector('label,legend') || {}).innerText || '').replace(/\s+/g, ' ').trim().slice(0, 45); const btn = f.querySelector('button[aria-haspopup]'); const inp = f.querySelector('input:not([type=hidden]):not([type=radio]):not([type=checkbox]),textarea'); const boxes = [...f.querySelectorAll('input[type=checkbox],input[type=radio]')].map(c => (c.checked ? '[x]' : '[ ]') + (c.labels?.[0]?.innerText || '').trim().slice(0, 14)).join(' '); const pills = [...f.querySelectorAll('[data-automation-id="selectedItem"]')].map(p => p.innerText).join(','); return lab + ' => ' + (btn ? btn.innerText.trim() : inp ? JSON.stringify(inp.value) : '') + ' ' + boxes + ' ' + pills; }).join('\n'));
  return log.join('\n') + '\n---\n' + v;
}
