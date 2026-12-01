async (page) => {
  const P = /*@PROFILE*/ null;
  // Workday CREATE ACCOUNT via the local cred relay (window.__CRED = { id, token }). Never returns the secret.
  // BEFORE running: record the credential with `node autoapply/creds.js add ...`, and Gmail-search
  // `from:<tenant>@myworkday.com OR from:<tenant>@otp.workday.com` for an earlier application on this tenant - an old
  // account whose password was never recorded makes Create Account silently bounce to Sign In.
  // After submit: a bounce to Sign In means either "verify your email" (new account) or "already exists" (old) - check Gmail.
  const cfg = await page.evaluate(() => window.__CRED || null);
  if (!cfg) return 'set window.__CRED first';
  if (!(await page.locator('[data-automation-id="createAccountSubmitButton"]').count())) return 'not on Create Account';
  const r = await page.request.get('http://127.0.0.1:' + (cfg.port || 47123) + '/c/' + cfg.id + '?t=' + cfg.token);
  if (!r.ok()) return 'relay refused ' + r.status();
  const c = await r.json();
  const typeIn = async (aid, v) => { const l = page.locator(`[data-automation-id="${aid}"]`).first(); await l.click(); await l.fill(''); await l.pressSequentially(v, { delay: 12 }); };
  await typeIn('email', c.email); await typeIn('password', c.password); await typeIn('verifyPassword', c.password);
  const cb = page.locator('[data-automation-id="createAccountCheckbox"]');
  if (await cb.count() && !(await cb.isChecked())) { await cb.click(); await page.waitForTimeout(300); }
  const chk = await page.evaluate(() => ({ email: document.querySelector('[data-automation-id="email"]').value, pwLen: document.querySelector('[data-automation-id="password"]').value.length, match: document.querySelector('[data-automation-id="password"]').value === document.querySelector('[data-automation-id="verifyPassword"]').value, box: (document.querySelector('[data-automation-id="createAccountCheckbox"]') || {}).checked }));
  if (!chk.match || chk.pwLen < 8) return 'NOT READY ' + JSON.stringify(chk);
  const box = await page.evaluate(() => { const b = document.querySelector('[data-automation-id="createAccountSubmitButton"]'); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.click(box.x, box.y); await page.waitForTimeout(8000);
  const err = await page.evaluate(() => [...document.querySelectorAll('[data-automation-id="errorMessage"], [role=alert]')].map(e => e.innerText.trim()).filter(Boolean).join(' | '));
  const where = await page.evaluate(() => ({ create: !!document.querySelector('[data-automation-id="createAccountSubmitButton"]'), signIn: !!document.querySelector('[data-automation-id="signInSubmitButton"]'), step: [...document.querySelectorAll('[data-automation-id="progressBar"] li')].map(l => l.innerText.replace(/\n/g, ' ')).filter(t => /current/.test(t)).join('') }));
  return 'pre=' + JSON.stringify(chk) + ' | after=' + JSON.stringify(where) + (err ? ' | err=' + err : '');
}
