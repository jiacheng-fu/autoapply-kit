async (page) => {
  const P = /*@PROFILE*/ null;
  // READ-ONLY Workday step inventory: every formField with its label, current
  // value / button text / checkbox state / pills, plus the error banner and files.
  await page.waitForTimeout(1500);
  return await page.evaluate(() => {
    const out = [];
    out.push('URL ' + location.href);
    out.push('STEP: ' + [...document.querySelectorAll('[data-automation-id="progressBar"] li')]
      .map(l => l.innerText.replace(/\n/g, ' ')).filter(t => /current/.test(t)).join(''));
    const err = document.querySelector('[data-automation-id="errorBanner"]');
    if (err) out.push('ERR: ' + err.innerText);
    document.querySelectorAll('[data-automation-id^="formField-"]').forEach(f => {
      const lab = ((f.querySelector('label,legend') || {}).innerText || '').trim();
      const inp = f.querySelector('input:not([type=hidden]):not([type=radio]):not([type=checkbox]),textarea');
      const btn = f.querySelector('button[aria-haspopup]');
      const boxes = [...f.querySelectorAll('input[type=checkbox],input[type=radio]')]
        .map(c => `${c.checked ? '[x]' : '[ ]'}${(c.labels?.[0]?.innerText || c.value || '').trim().slice(0, 40)}`).join(' ');
      const pills = [...f.querySelectorAll('[data-automation-id="selectedItem"]')].map(p => p.innerText).join(',');
      out.push(`- ${lab.slice(0, 110)} :: ${inp && !btn ? 'val=' + JSON.stringify(inp.value.slice(0, 60)) : ''} ${btn ? 'btn=' + JSON.stringify(btn.innerText.trim()) + ' #' + btn.id : ''} ${boxes} ${pills ? 'pills=' + pills : ''}`);
    });
    const files = [...document.querySelectorAll('[data-automation-id="file-upload-item"]')].map(f => f.innerText.replace(/\n/g, ' ').trim());
    if (files.length) out.push('FILES: ' + files.join(' ; '));
    return out.join('\n');
  });
}
