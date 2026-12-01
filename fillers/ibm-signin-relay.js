async (page) => {
  const P = /*@PROFILE*/ null;
  // IBMid (login.ibm.com) sign-in via the local-only cred relay - no password in this file, never returns it.
  // Set window.__CRED = { id: 'ibm', token } first. Start ON the IBMid username page.
  const cfg = await page.evaluate(() => window.__CRED || null);
  if (!cfg) return 'set window.__CRED = {id, token} first';
  const r = await page.request.get('http://127.0.0.1:' + (cfg.port || 47123) + '/c/' + cfg.id + '?t=' + cfg.token);
  if (!r.ok()) return 'relay refused: ' + r.status();
  const c = await r.json();
  page.setDefaultTimeout(20000);
  const user = page.locator('#username');
  if (await user.count()) {
    await user.fill(c.email || c.username);
    await page.locator('#continue-button').click();
    await page.waitForTimeout(3500);
  }
  const pw = page.locator('input[type=password]').first();
  if (!(await pw.count())) return 'no password field after Continue: ' + page.url().slice(0, 100);
  await pw.click(); await page.keyboard.type(c.password, { delay: 40 });
  const btn = page.locator('#signinbutton, button[type=submit]').first();
  await btn.click();
  await page.waitForTimeout(7000);
  const t = await page.evaluate(() => document.body.innerText.slice(0, 300));
  return 'after sign-in: ' + page.url().slice(0, 120) + '\n' + t.replace(/\n+/g, ' | ').slice(0, 300);
}
