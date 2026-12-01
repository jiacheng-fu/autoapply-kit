async (page) => {
  const P = /*@PROFILE*/ null;
  // Click Next (refuses on Review - there the footer button IS Submit), then inventory the new step: every field with
  // its options (buttons opened via aria-controls) or input kinds. Decide every answer from this list BEFORE filling.
  // Answers can REVEAL new required fields - re-run an inventory after any answer that could branch.
  const step = () => page.evaluate(() => [...document.querySelectorAll('[data-automation-id="progressBar"] li')].map(l => l.innerText.replace(/\n/g, ' ')).filter(t => /current/.test(t)).join(''));
  if (/Review/i.test(await step())) return 'ON REVIEW - not clicking';
  await page.keyboard.press('Escape'); await page.locator('h2').first().click({ force: true }).catch(() => {});
  await page.locator('[data-automation-id="pageFooterNextButton"]').first().click(); await page.waitForTimeout(8000);
  const err = await page.evaluate(() => [...document.querySelectorAll('[data-automation-id="errorHeading"], [data-automation-id="errorBanner"]')].map(e => e.innerText).join(' | '));
  const out = [];
  for (const f of await page.locator('[data-automation-id^="formField-"]').all()) {
    const lab = (await f.locator('label, legend').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    const btn = f.locator('button[aria-haspopup]');
    if (await btn.count()) { await btn.first().evaluate(e => e.scrollIntoView({ block: 'center' })); await btn.first().click(); await page.waitForTimeout(700); const ac = await btn.first().getAttribute('aria-controls'); out.push(lab.slice(0, 260) + '\n   [' + (await btn.first().innerText()).trim() + '] OPTS ' + JSON.stringify(await page.evaluate(ac => [...(document.getElementById(ac)?.querySelectorAll('[role=option]') || [])].map(o => o.innerText.trim()), ac))); await page.keyboard.press('Escape'); await page.waitForTimeout(250); }
    else { const kinds = await f.locator('input:not([type=hidden]), textarea').evaluateAll(es => es.map(e => (e.getAttribute('data-automation-id') || e.type) + (e.checked ? '[x]' : '') + ':' + ((e.labels?.[0]?.innerText || '').trim().slice(0, 45) || (e.value || '').slice(0, 30)))); out.push(lab.slice(0, 260) + '\n   ' + JSON.stringify(kinds)); }
  }
  return 'STEP ' + (await step()) + '\nERR ' + err + '\n' + out.join('\n');
}
