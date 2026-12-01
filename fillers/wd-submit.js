async (page) => {
  const P = /*@PROFILE*/ null;
  if (!P) return 'template not built - run: node fillers/build.js';
  // Workday Review -> Submit, only if ON Review and the profile's core facts are present on the review page:
  // legal name, address line 1, every work-experience title (and 'Work Experience <N>' for N = number of roles),
  // and the resume file. Run wd-review-audit.js first and read its whole output - this is the last guard, not the audit.
  // On the Review step the footer button IS Submit, so this file is the ONLY one that clicks it.
  const id = P.identity || {}, ct = P.contact || {}, K = P._kit || {};
  const XP = P.experience || [];
  const cur = await page.evaluate(() => [...document.querySelectorAll('[data-automation-id="progressBar"] li')].map(l => l.innerText.replace(/\n/g, ' ')).filter(t => /current/.test(t)).join(''));
  if (!/Review/i.test(cur)) return 'NOT ON REVIEW: ' + cur;
  const t = await page.evaluate(() => document.body.innerText);
  const fullName = id.legalFullName || [id.legalFirstName, id.legalLastName].filter(Boolean).join(' ');
  const must = [fullName, ct.addressLine1, XP.length ? 'Work Experience ' + XP.length : null, ...XP.map(x => x.title)].filter(Boolean);
  const checks = must.map(s => s + ':' + t.includes(s));
  const resumeNames = [...new Set([K.resumeFile, K.coopResumeFile].filter(Boolean))];
  checks.push('resume file:' + resumeNames.some(n => t.includes(n)));
  if (checks.some(c => /:false$/.test(c))) return 'CHECK FAIL ' + checks.join(' | ');
  const b = page.locator('[data-automation-id="pageFooterNextButton"]').first();
  if (!/^Submit$/i.test((await b.innerText()).trim())) return 'button not Submit: ' + (await b.innerText());
  await b.click(); await page.waitForTimeout(9000);
  return checks.join(' | ') + '\n' + page.url() + '\n' + (await page.evaluate(() => { const s = document.body.innerText; const i = s.indexOf('My Applications'); return (i >= 0 ? s.slice(i, i + 280) : s.slice(0, 400)).replace(/\n+/g, ' | '); }));
}
