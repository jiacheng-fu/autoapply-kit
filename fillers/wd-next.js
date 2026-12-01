async (page) => {
  const P = /*@PROFILE*/ null;
  // Click Save and Continue, then return the READ-ONLY inventory of the new step (same output as wd-inventory.js).
  // Refuses on the Review step: there the footer button IS Submit, and a generic "next" click submits the application
  // before the Review read-back. Completing an in-flow task (e.g. a tax-credit survey) can jump straight to Review.
  const cur = await page.evaluate(() => [...document.querySelectorAll('[data-automation-id="progressBar"] li')].map(l => l.innerText.replace(/\n/g, ' ')).filter(t => /current/.test(t)).join(''));
  if (/Review/i.test(cur)) return 'ON REVIEW - not clicking (run wd-review-audit.js, then wd-submit.js)';
  const b = page.locator('[data-automation-id="pageFooterNextButton"], [data-automation-id="bottom-navigation-next-button"]').first();
  if (/^Submit$/i.test((await b.innerText().catch(() => '')).trim())) return 'footer button reads Submit - not clicking';
  await b.scrollIntoViewIfNeeded(); await b.click(); await page.waitForTimeout(4500);
  return await page.evaluate(() => {
    const out = ['STEP: ' + [...document.querySelectorAll('[data-automation-id="progressBar"] li')].map(l => l.innerText.replace(/\n/g, ' ')).filter(t => /current/.test(t)).join('')];
    const err = document.querySelector('[data-automation-id="errorBanner"]'); if (err) out.push('ERR: ' + err.innerText);
    document.querySelectorAll('[data-automation-id^="formField-"]').forEach(f => {
      const lab = ((f.querySelector('label,legend') || {}).innerText || '').trim();
      const inp = f.querySelector('input:not([type=hidden]):not([type=radio]):not([type=checkbox]),textarea');
      const btn = f.querySelector('button[aria-haspopup]');
      const boxes = [...f.querySelectorAll('input[type=checkbox],input[type=radio]')].map(c => `${c.checked ? '[x]' : '[ ]'}${(c.labels?.[0]?.innerText || c.value || '').trim().slice(0, 40)}`).join(' ');
      const pills = [...f.querySelectorAll('[data-automation-id="selectedItem"]')].map(p => p.innerText).join(',');
      out.push(`- ${lab.slice(0, 150)} :: ${inp && !btn ? 'val=' + JSON.stringify(inp.value.slice(0, 60)) : ''} ${btn ? 'btn=' + JSON.stringify(btn.innerText.trim()) : ''} ${boxes} ${pills ? 'pills=' + pills : ''}`);
    });
    const adds = [...document.querySelectorAll('button')].filter(x => /^Add/.test(x.innerText.trim()) && x.offsetParent).map(x => x.innerText.trim() + '@' + (x.getAttribute('data-automation-id') || '') + '@' + ((x.closest('[role=group],section,div[data-automation-id]') || {}).getAttribute?.('aria-labelledby') || ''));
    if (adds.length) out.push('ADD BUTTONS: ' + adds.join(' | '));
    const files = [...document.querySelectorAll('[data-automation-id="file-upload-item"]')].map(f => f.innerText.replace(/\n/g, ' ').trim()); if (files.length) out.push('FILES: ' + files.join(' ; '));
    return out.join('\n');
  });
}
