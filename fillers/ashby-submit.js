async (page) => {
  const P = /*@PROFILE*/ null;
  // Ashby: click "Submit Application" ONCE and report success / the error lines.
  // If it bounces with "Missing entry for required field: X" while X visibly holds a value: Ashby's React form only
  // commits real keystrokes. Click X, select-all, delete, retype it with browser_type slowly:true, Tab out, submit again.
  // For radio questions click the visible LABEL (label[for=<id>]) of the OTHER option, then the right one - the hidden
  // opacity-0 input can read checked=true without registering.
  const b = page.getByRole('button', { name: /^Submit Application$/i });
  await b.scrollIntoViewIfNeeded(); await b.click(); await page.waitForTimeout(9000);
  const t = await page.evaluate(() => document.body.innerText);
  const ok = /successfully submitted|Thank you for applying|application has been received|received your application/i.test(t);
  const errs = (t.match(/Missing entry[^\n]*|is required[^\n]*|error[^\n]*/gi) || []).slice(0, 6).join(' | ');
  return (ok ? 'SUCCESS ' : 'NOT CONFIRMED ') + page.url() + '\nERR ' + errs + '\n' + (t.match(/[^\n]*(successfully submitted|Thank you)[^\n]*/i) || [''])[0];
}
