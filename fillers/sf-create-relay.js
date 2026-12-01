async (page) => {
  const P = /*@PROFILE*/ null;
  if (!P) return 'template not built - run: node fillers/build.js';
  // SAP SuccessFactors (career*.sapsf.com) CREATE ACCOUNT via the local cred relay - the password is never returned.
  // Set window.__CRED = { id, token } first. Record the cred with autoapply/creds.js BEFORE running this.
  // Name = legal name from profile.json; phone + country from profile contact. Never presses Enter (Enter SUBMITS on SF).
  // Do not take a browser_snapshot after this runs - snapshots print password values. Use read-only evaluates that
  // skip input[type=password] until the page has navigated away.
  const id = P.identity || {}, ct = P.contact || {};
  const cfg = await page.evaluate(() => window.__CRED || null);
  if (!cfg) return 'set window.__CRED first';
  const r = await page.request.get('http://127.0.0.1:' + (cfg.port || 47123) + '/c/' + cfg.id + '?t=' + cfg.token);
  if (!r.ok()) return 'relay refused: ' + r.status();
  const c = await r.json();
  if (!(await page.locator('#fbclc_pwdConf').count())) return 'not on the create-account form';
  const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const isUS = /^(US|USA)$/i.test(ct.countryAbbr || '') || /^United States/i.test(ct.country || '');
  const countryRe = isUS ? '^United States( of America)?$' : '^' + esc(ct.country || '') + '$';
  const ituRe = isUS ? '^United States( of America)? \\(\\+1\\)$' : '^' + esc(ct.country || '') + ' \\(' + esc(ct.phoneCountryCode || '') + '\\)$';
  const typeIn = async (sel, v) => { const l = page.locator(sel); await l.click(); await l.fill(''); await l.pressSequentially(v, { delay: 12 }); };
  await typeIn('#fbclc_userName', c.email); await typeIn('#fbclc_emailConf', c.email);
  await typeIn('#fbclc_pwd', c.password); await typeIn('#fbclc_pwdConf', c.password);
  await typeIn('#fbclc_fName', id.legalFirstName || ''); await typeIn('#fbclc_lName', id.legalLastName || '');
  const pick = async (sel, re) => { const v = await page.evaluate(([s, src]) => { const o = [...document.querySelector(s).options].find(o => new RegExp(src).test(o.text.trim())); return o ? o.value : null; }, [sel, re]); if (!v) throw new Error('no option ' + re + ' in ' + sel); await page.selectOption(sel, v); };
  // Some tenants' create form has NO phone fields - only fill them when present.
  if (await page.locator('#fbclc_ituCode').count()) await pick('#fbclc_ituCode', ituRe);
  if (await page.locator('#fbclc_phoneNumber').count()) await typeIn('#fbclc_phoneNumber', ct.phoneDigitsOnly || String(ct.phone || '').replace(/\D/g, ''));
  await pick('#fbclc_country', countryRe);
  const v = await page.evaluate(() => ({
    email: document.querySelector('#fbclc_userName').value, emailConf: document.querySelector('#fbclc_emailConf').value,
    pwdLen: document.querySelector('#fbclc_pwd').value.length, pwdMatch: document.querySelector('#fbclc_pwd').value === document.querySelector('#fbclc_pwdConf').value,
    first: document.querySelector('#fbclc_fName').value, last: document.querySelector('#fbclc_lName').value,
    itu: (document.querySelector('#fbclc_ituCode') || { selectedOptions: [{ text: '(none)' }] }).selectedOptions[0].text, phone: (document.querySelector('#fbclc_phoneNumber') || {}).value || '(none)',
    country: document.querySelector('#fbclc_country').selectedOptions[0].text,
    other: [...document.querySelectorAll('input:not([type=hidden]), select')].filter(e => !/^fbclc_(userName|emailConf|pwd|pwdConf|fName|lName|ituCode|phoneNumber|country|emailEnabled|campaignEmailEnabled)$/.test(e.id) && !/show_/.test(e.id) && e.offsetParent).map(e => e.id || e.name),
  }));
  return JSON.stringify(v);
}
