async (page) => {
  const P = /*@PROFILE*/ null;
  // SAP SuccessFactors SIGN-IN (career*.sapsf.com "Career Opportunities: Sign In") via the local cred relay.
  // Set window.__CRED = { id, token } first. Never returns the secret. Remember: ONE SF session per host -
  // load the target company's careers?company=<x> page first if another company was used on the same host.
  const cfg = await page.evaluate(() => window.__CRED || null);
  if (!cfg) return 'set window.__CRED first';
  if (!(await page.locator('#username').count()) || !(await page.locator('#password').count())) return 'not on the SF sign-in form';
  const r = await page.request.get('http://127.0.0.1:' + (cfg.port || 47123) + '/c/' + cfg.id + '?t=' + cfg.token);
  if (!r.ok()) return 'relay refused ' + r.status();
  const c = await r.json();
  const u = page.locator('#username'); await u.click(); await u.fill(''); await u.pressSequentially(c.email, { delay: 12 });
  const p = page.locator('#password'); await p.click(); await p.fill(''); await p.pressSequentially(c.password, { delay: 12 });
  // the Sign In <button> has NO type attribute (implicit submit), so [type=submit] misses it - use the role
  await page.getByRole('button', { name: /^\s*Sign In\s*$/ }).first().click();
  await page.waitForTimeout(8000);
  const still = await page.locator('#password').count();
  const err = await page.evaluate(() => [...document.querySelectorAll('.errorMessage, [role=alert], .rcmValidationMsgArea')].filter(e => e.offsetParent && e.innerText.trim()).map(e => e.innerText.trim()).join(' | '));
  return (still ? 'STILL ON SIGN-IN' : 'signed in') + ' | ' + page.url().slice(0, 90) + (err ? ' | err=' + err : '') + ' | title=' + (await page.title());
}
