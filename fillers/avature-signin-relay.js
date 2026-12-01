async (page) => {
  const P = /*@PROFILE*/ null;
  // Avature (e.g. jobs.siemens.com) sign-in via the local cred relay: window.__CRED = { id, token }. Never returns the secret.
  // Works on any Avature page showing the Login group (Email + Password + 'Log in').
  const cfg = await page.evaluate(() => window.__CRED || null);
  if (!cfg) return 'set window.__CRED first';
  const user = page.locator('input[name="username"]').first(); const pw = page.locator('input[type=password]').first();
  if (!(await user.count()) || !(await pw.count())) return 'no login form on ' + page.url();
  const r = await page.request.get('http://127.0.0.1:' + (cfg.port || 47123) + '/c/' + cfg.id + '?t=' + cfg.token);
  if (!r.ok()) return 'relay refused ' + r.status();
  const c = await r.json();
  await user.fill(c.email); await pw.fill(c.password);
  await page.getByRole('button', { name: /^Log in$/ }).first().click(); await page.waitForTimeout(7000);
  const still = await page.locator('input[type=password]').first().isVisible().catch(() => false);
  return page.url() + ' | ' + (await page.title()) + ' | loginFormStill=' + still + ' | ' + (await page.evaluate(() => (document.querySelector('main') || document.body).innerText.replace(/\n+/g, ' | ').slice(0, 400)));
}
