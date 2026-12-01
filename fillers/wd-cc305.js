async (page) => {
  const P = /*@PROFILE*/ null;
  if (!P) return 'template not built - run: node fillers/build.js';
  // Workday Self Identify (form CC-305) step: legal full name, date via the CALENDAR's 'today' button (typed digits
  // did not commit on some tenants), and the disability box = profile voluntaryDisclosures.disabilityStatus, ticked via
  // its LABEL. Then Next. If the profile has no disabilityStatus, or no box matches, it stops WITHOUT clicking Next.
  // The three CC-305 options start 'Yes, I have a disability...', 'No, I do not have a disability...' and
  // 'I do not want to answer'. A checkbox can read back false after a normal click - the read-back below is the check.
  const id = P.identity || {}, VD = P.voluntaryDisclosures || {};
  const want = VD.disabilityStatus == null ? '' : String(VD.disabilityStatus).trim();
  const step = () => page.evaluate(() => [...document.querySelectorAll('[data-automation-id="progressBar"] li')].map(l => l.innerText.replace(/\n/g, ' ')).filter(t => /current/.test(t)).join(''));
  if (!/Self Identify/i.test(await step())) return 'not on Self Identify: ' + (await step());
  if (!want) return 'profile voluntaryDisclosures.disabilityStatus is empty - answer this step by hand (nothing clicked)';
  const fullName = id.legalFullName || [id.legalFirstName, id.legalLastName].filter(Boolean).join(' ');
  const n = page.locator('[id$="--name"]').first(); if (await n.count() && !(await n.inputValue())) { await n.click(); await n.pressSequentially(fullName, { delay: 25 }); await page.keyboard.press('Tab'); }
  const df = page.locator('[data-automation-id="formField-dateSignedOn"]');
  if (await df.count()) { await df.locator('[data-automation-id="dateIcon"]').first().click(); await page.waitForTimeout(1200); await page.locator('[data-automation-id="datePickerSelectedToday"]').first().click(); await page.waitForTimeout(700); }
  const norm = s => String(s || '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').replace(/[.\s]+$/, '').trim().toLowerCase();
  const DECLINE = /decline|not wish|prefer not|don.?t (want|wish)|do not (want|wish)|choose not/i;
  const preds = [t => norm(t) === norm(want), t => norm(t).startsWith(norm(want))];
  if (DECLINE.test(want)) preds.push(t => /^I do(n.t| not) (want|wish) to answer/i.test(t));
  else if (/^yes\b/i.test(want)) preds.push(t => /^Yes, I have a disability/i.test(t));
  else if (/^no\b/i.test(want)) preds.push(t => /^No, I do(n.t| not) have a disability/i.test(t));
  const f = page.locator('[data-automation-id="formField-disabilityStatus"]');
  const cbs = f.locator('input[type=checkbox]');
  const texts = []; for (let k = 0; k < await cbs.count(); k++) texts.push(await cbs.nth(k).evaluate(e => (e.labels?.[0]?.innerText || '').trim()));
  const pick = preds.map(p => texts.findIndex(t => p(t))).find(k => k >= 0);
  if (pick == null) return 'NO OPTION matches profile disabilityStatus ' + JSON.stringify(want) + ' :: ' + JSON.stringify(texts) + ' (nothing clicked)';
  // The boxes behave like radios: tick the wanted one, untick any carried-over other.
  for (let k = 0; k < texts.length; k++) { const on = k === pick; if (on !== await cbs.nth(k).isChecked()) { await page.locator('label[for="' + (await cbs.nth(k).getAttribute('id')) + '"]').first().click(); await page.waitForTimeout(400); } }
  const v = await page.evaluate(() => 'name=' + (document.querySelector('[id$="--name"]')?.value || '') + ' date=' + ['Month', 'Day', 'Year'].map(k => document.querySelector('[id$="dateSignedOn-dateSection' + k + '-input"]')?.value).join('/') + ' ' + [...document.querySelectorAll('[data-automation-id="formField-disabilityStatus"] input[type=checkbox]')].map(c => (c.checked ? '[x]' : '[ ]') + (c.labels?.[0]?.innerText || '').slice(0, 25)).join(' | '));
  const checked = []; for (let k = 0; k < texts.length; k++) if (await cbs.nth(k).isChecked()) checked.push(k);
  if (checked.length !== 1 || checked[0] !== pick) return v + '\nREAD-BACK MISMATCH - not clicking Next (re-run, or click the label by hand)';
  await page.keyboard.press('Escape');
  await page.locator('[data-automation-id="pageFooterNextButton"]').first().click(); await page.waitForTimeout(8000);
  const err = await page.evaluate(() => [...document.querySelectorAll('[data-automation-id="errorHeading"], [data-automation-id="errorBanner"]')].map(e => e.innerText).join(' | '));
  return v + '\nSTEP ' + (await step()) + ' ERR ' + err;
}
