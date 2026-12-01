async (page) => {
  const P = /*@PROFILE*/ null;
  // Workday sign-in WITHOUT a password in the code: reads it from the local-only cred relay (autoapply/cred-relay.js,
  // http://127.0.0.1:47123). browser_run_code_unsafe ECHOES this file into the transcript, so a secret must never
  // live here. Set window.__CRED = { id, token } first via a tiny evaluate. Never returns the secret.
  // Do not take a browser_snapshot while the password field is filled - snapshots print password values too.
  const cfg = await page.evaluate(() => window.__CRED || null);
  if (!cfg) return 'set window.__CRED = {id, token} first';
  const r = await page.request.get('http://127.0.0.1:' + (cfg.port || 47123) + '/c/' + cfg.id + '?t=' + cfg.token);
  if (!r.ok()) return 'relay refused: ' + r.status();
  const c = await r.json();
  // 'Use My Last Application' while signed out can land on CREATE ACCOUNT, which also has a password field -
  // a naive check would type the secret into the create-account form. Switch to the Sign In form first.
  if (await page.locator('[data-automation-id="createAccountSubmitButton"]').count()) {
    const sl = page.locator('[data-automation-id="signInLink"]').first();
    if (await sl.count()) { await sl.click(); await page.waitForTimeout(2000); }
    if (await page.locator('[data-automation-id="createAccountSubmitButton"]').count()) return 'STILL ON CREATE ACCOUNT - not typing';
  }
  // Some apply pages already show an in-page 'Sign in with email' button; clicking the header Sign In as well opens a
  // modal dialog that then intercepts the in-page click. Only open the header dialog when the page has no sign-in
  // button of its own, and prefer the dialog's button when a dialog is open.
  if (!(await page.locator('[data-automation-id="password"]').count()) && !(await page.locator('[data-automation-id="SignInWithEmailButton"]').count())) {
    const si = page.locator('[data-automation-id="utilityButtonSignIn"]').first();
    if (await si.count()) { await si.click(); await page.waitForTimeout(2000); }
  }
  const dsw = page.locator('[role=dialog] [data-automation-id="SignInWithEmailButton"]');
  const sw = (await dsw.count()) ? dsw : page.locator('[data-automation-id="SignInWithEmailButton"]');
  if (await sw.count()) { await sw.first().click(); await page.waitForTimeout(1500); }
  if (!(await page.locator('[data-automation-id="password"]').count())) return 'NO PASSWORD FIELD: ' + (await page.evaluate(() => document.body.innerText.slice(0, 300)));
  const em = page.locator('[data-automation-id="email"]').first(); await em.click(); await em.fill(''); await em.pressSequentially(c.email, { delay: 15 });
  const pw = page.locator('[data-automation-id="password"]').first(); await pw.click(); await pw.fill(''); await pw.pressSequentially(c.password, { delay: 15 });
  const box = await page.evaluate(() => { const b = document.querySelector('[data-automation-id="signInSubmitButton"]'); if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  if (!box) return 'NO SUBMIT BUTTON';
  await page.mouse.click(box.x, box.y); await page.waitForTimeout(7000);
  const err = await page.evaluate(() => [...document.querySelectorAll('[data-automation-id="errorMessage"]')].map(e => e.innerText).join(' | '));
  const still = await page.locator('[data-automation-id="password"]').count();
  const who = await page.evaluate(e => document.body.innerText.toLowerCase().includes(String(e || '').toLowerCase()), c.email);
  return (still ? 'STILL ON SIGN-IN FORM' : 'form gone') + ' | signed-in-email-visible=' + who + (err ? ' | err=' + err : '');
}
