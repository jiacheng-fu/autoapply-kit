async (page) => {
  const P = /*@PROFILE*/ null;
  // UKG/UltiPro Auth0 SIGN-UP or LOG-IN via the local cred relay (window.__CRED = { id, token }).
  // Works on signin-us.ultipro.com /u/signup (email + password -> Continue) and /u/login (username + password -> Sign in).
  // Record the cred with autoapply/creds.js FIRST. Never returns the secret.
  // After sign-up, a disabled "Create account" with every field filled is usually Cloudflare Turnstile (read the console
  // for 'turnstile') - that is a captcha for the user, not a fill bug.
  const cfg = await page.evaluate(() => window.__CRED || null);
  if (!cfg) return 'set window.__CRED first';
  const r = await page.request.get('http://127.0.0.1:' + (cfg.port || 47123) + '/c/' + cfg.id + '?t=' + cfg.token);
  if (!r.ok()) return 'relay refused ' + r.status();
  const c = await r.json();
  const signup = /\/u\/signup/.test(page.url());
  const em = page.locator(signup ? 'input#email' : 'input#username').first();
  if (!(await em.count())) return 'no email field on ' + page.url().slice(0, 60);
  await em.click(); await em.fill(''); await em.pressSequentially(c.email, { delay: 15 });
  const pw = page.locator('input#password').first();
  await pw.click(); await pw.fill(''); await pw.pressSequentially(c.password, { delay: 15 });
  const ok = await page.evaluate(() => ({ email: (document.querySelector('#email') || document.querySelector('#username')).value, pwLen: document.querySelector('#password').value.length }));
  if (ok.pwLen < 8) return 'NOT READY ' + JSON.stringify(ok);
  await page.locator('button[type=submit][name=action][value=default]').first().click();
  await page.waitForTimeout(7000);
  const err = await page.evaluate(() => [...document.querySelectorAll('[id*=error], .ulp-input-error-message, [role=alert]')].map(e => e.innerText.trim()).filter(Boolean).join(' | '));
  return 'pre=' + JSON.stringify(ok) + ' | now=' + page.url().slice(0, 90) + ' | title=' + (await page.title()) + (err ? ' | err=' + err : '');
}
