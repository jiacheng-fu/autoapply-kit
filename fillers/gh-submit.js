async (page) => {
  const P = /*@PROFILE*/ null;
  // Greenhouse: click "Submit application" ONCE, after gh-generic.js's VERIFY dump was read in full.
  // If Greenhouse answers with "enter the 8-character code" (security code sent to your email): search Gmail for
  // `from:greenhouse-mail.io OR subject:(security code) newer_than:1d`, type the whole code into #security-input-0
  // with browser_type slowly:true (the boxes auto-advance), then Submit again. Codes expire - never park on one.
  const b = page.getByRole('button', { name: /^Submit application$/i });
  await b.scrollIntoViewIfNeeded(); await b.click(); await page.waitForTimeout(9000);
  const errs = await page.evaluate(() => [...document.querySelectorAll('[class*=error], [aria-invalid=true]')].map(e => (e.innerText || e.id || '').trim().slice(0, 80)).filter(Boolean).slice(0, 8).join(' | '));
  return page.url() + '\nERR ' + errs + '\n' + (await page.evaluate(() => document.body.innerText.slice(0, 300)));
}
