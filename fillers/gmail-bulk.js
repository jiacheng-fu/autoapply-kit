async (page) => {
  const P = /*@PROFILE*/ null;
  // Gmail web-UI bulk action for clearing a flooded inbox (e.g. archive everything older than N days except starred,
  // trash only pure noise). Star any invite whose task is still owed BEFORE an archive pass so it stays in the inbox.
  // Archived mail is still searched by in:anywhere sweeps - the inbox is not a signal once you bulk-archive.
  // Config: page.context().__GM = { q: '<gmail search>', action: 'Archive' | 'Delete' | 'dry' }.
  // 'dry' selects all matches, reports what the banner says, then CLEARS the selection without acting.
  // Real clicks only. Gmail asks "Confirm bulk action" for >1 page; we click OK on that dialog.
  const cfg = page.context().__GM;
  if (!cfg || !cfg.q) return 'set page.context().__GM = {q, action} first';
  page.setDefaultTimeout(15000);
  await page.goto('https://mail.google.com/mail/u/0/#search/' + encodeURIComponent(cfg.q));
  await page.waitForTimeout(4000);
  // Gmail's new search defaults to "Showing most relevant" = "Top matches for you" (fuzzy), which also HIDES the
  // "Select all conversations that match this search" link. Switch to "Most recent" = "Exact matches" and refuse otherwise.
  const rel = page.getByText('Showing most relevant').filter({ visible: true }).first();
  if (await rel.count()) {
    await rel.click();
    await page.waitForTimeout(800);
    await page.locator('[role="menuitem"], [role="menuitemradio"], [role="option"]').filter({ hasText: /Most recent/ }).filter({ visible: true }).first().click();
    await page.waitForTimeout(3500);
  }
  if (await page.getByText('Showing most relevant').filter({ visible: true }).count()) return 'REFUSED: search is still in fuzzy "most relevant" mode';
  const main = page.locator('div[role="main"]');
  const rows = main.locator('tr.zA');
  const n = await rows.count();
  if (!n) {
    const t = (await main.innerText().catch(() => '')).slice(0, 200);
    return 'NO MATCHES for: ' + cfg.q + ' | ' + t.replace(/\s+/g, ' ');
  }
  // Toolbar select-all checkbox (the visible one).
  const sel = page.locator('div[gh="tm"] span[role="checkbox"], div[gh="tm"] div[role="checkbox"]').filter({ visible: true }).first();
  await sel.click();
  await page.waitForTimeout(1200);
  const banner = page.getByText(/Select all conversations that match this search/i).filter({ visible: true }).first();
  let bannerText = 'no select-all banner (fits on one page)';
  if (await banner.count()) {
    await banner.click();
    await page.waitForTimeout(1200);
    bannerText = (await page.getByText(/All conversations in this search are selected/i).filter({ visible: true }).first().innerText().catch(() => 'clicked select-all-matching'));
  }
  const firstRows = [];
  for (let i = 0; i < Math.min(n, 5); i++) firstRows.push((await rows.nth(i).innerText()).replace(/\s+/g, ' ').slice(0, 90));
  if (cfg.action === 'dry') {
    await sel.click(); // clear selection
    return 'DRY ' + cfg.q + '\nrows on page: ' + n + '\nbanner: ' + bannerText + '\nfirst rows:\n' + firstRows.join('\n');
  }
  const label = cfg.action === 'Delete' ? 'Delete' : 'Archive';
  const btn = page.locator('div[gh="tm"] [aria-label="' + label + '"], div[gh="tm"] [data-tooltip="' + label + '"]').filter({ visible: true }).first();
  await btn.click();
  await page.waitForTimeout(1500);
  // Bulk confirm dialog.
  const dlg = page.locator('div[role="alertdialog"], div[role="dialog"]').filter({ visible: true }).first();
  let dlgText = '';
  if (await dlg.count()) {
    dlgText = (await dlg.innerText()).replace(/\s+/g, ' ').slice(0, 200);
    const ok = dlg.locator('button[name="ok"], button:has-text("OK")').first();
    if (await ok.count()) await ok.click();
    await page.waitForTimeout(3000);
  }
  const toast = await page.locator('div[role="alert"], span.bAq, div.vh').filter({ visible: true }).allInnerTexts().catch(() => []);
  return label.toUpperCase() + ' ' + cfg.q + '\nrows on page: ' + n + '\nbanner: ' + bannerText + '\ndialog: ' + dlgText + '\ntoast: ' + toast.join(' | ').replace(/\s+/g, ' ').slice(0, 200) + '\nfirst rows:\n' + firstRows.join('\n');
}
