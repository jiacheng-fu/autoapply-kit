/* Check every application portal and diff the statuses against last time.
 *
 * User rule (2026-08-10): logins are saved, and checking portals from time to
 * time is the standard flow.
 *
 * Why this has to exist: email is a lossy channel. One portal showed two
 * applications sitting at "Not Submitted" for weeks - started, never finished,
 * and never mentioned in a single email. Another portal confirmed a reactivation
 * that the inbox only hinted at. Neither was visible from Gmail.
 *
 * Credentials come from creds.js, never from here. A tenant whose password is
 * missing or wrong is REPORTED, not reset - an automatic reset would invalidate
 * the password wherever else it is saved and is exactly the churn this replaces.
 *
 *   node portals.js              check every portal with a recorded credential
 *   node portals.js --only <id>,<id>      (ids as recorded with creds.js)
 *   node portals.js --headful    watch it happen
 *   node portals.js --crosscheck no browser: compare portal-status.json with state.json
 *
 * Results land in portal-status.json, and healthcheck.js fails when that file
 * goes stale, which is what makes this "standard flow" rather than a thing we
 * remember to do.
 */

const fs = require('fs');
const path = require('path');
// puppeteer is loaded only when a browser is needed, so --crosscheck works without it.
const loadPuppeteer = () => { try { return require('puppeteer'); } catch { console.error('portals.js needs puppeteer: run "npm install puppeteer" in the repo root.'); process.exit(2); } };

const CREDS = path.join(__dirname, 'credentials.json');
const OUT = path.join(__dirname, 'portal-status.json');
const HEADFUL = process.argv.includes('--headful');
const only = (() => {
  const i = process.argv.indexOf('--only');
  return i > -1 ? process.argv[i + 1].split(',').map(s => s.trim()) : null;
})();

// Workday is the same app on every tenant, so one driver covers all of them.
// Anything else needs its own entry. myworkdaysite.com is Workday too
// (wd1.myworkdaysite.com/recruiting/<tenant>/...) - until 2026-10-24 it fell
// through to 'unknown' and two submitted applications were never read.
const KIND = url =>
  /myworkdayjobs\.com|myworkdaysite\.com/i.test(url) ? 'workday'
    : /applicantpro/i.test(url) ? 'applicantpro'
      : /optiver/i.test(url) ? 'passwordless'
        : 'unknown';

const loadCreds = () => {
  try { return JSON.parse(fs.readFileSync(CREDS, 'utf8')).accounts || []; }
  catch { return []; }
};
const loadPrev = () => {
  try { return JSON.parse(fs.readFileSync(OUT, 'utf8')); }
  catch { return { checkedAt: null, portals: {} }; }
};

/** Sign into a Workday tenant and read the My Applications table. */
async function checkWorkday(page, acct) {
  // A recorded URL that already ends in /login (fis) would become /login/login.
  // ...and one that ends in a Candidate Home page ('/userHome', 2026-11-23) became '/userHome/login',
  // which renders no form - four tenants failed 'no login form found' on every attempt. Strip any trailing page so '/login' is appended to the SITE root.
  const base = acct.url.replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\/(login|userHome|jobTasks(\/.*)?|job\/.*|apply(\/.*)?)$/i, '');
  await page.goto(base + '/login', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await new Promise(r => setTimeout(r, 2500));

  // REAL keystrokes. Until 2026-10-24 this set .value via a JS setter, which React
  // ignores (CLAUDE.md, "Never fill a form with JavaScript"), so the sign-in never
  // happened - and the URL check below accepted the login page itself as success.
  const emailSel = 'input[data-automation-id="email"], input[type=email], input[type=text]';
  const passSel = 'input[data-automation-id="password"], input[type=password]';
  // Tenants with social sign-in (many large companies) show
  // "Sign in with Google / LinkedIn / email" buttons first; the email form only
  // renders after "Sign in with email" is clicked.
  // 30 s, not 15: in a full ~50-tenant sweep the login form on three tenants
  // took longer than 15 s to render and each was reported as "no login
  // form found" (2026-11-10), while the same tenant passed alone seconds later.
  try { await page.waitForSelector(passSel + ', [data-automation-id="SignInWithEmailButton"]', { timeout: 30000 }); } catch { return { ok: false, reason: 'no login form found' }; }
  if (!(await page.$(passSel))) {
    await page.click('[data-automation-id="SignInWithEmailButton"]').catch(() => {});
    try { await page.waitForSelector(passSel, { timeout: 10000 }); } catch { return { ok: false, reason: 'no email login form after Sign in with email' }; }
  }
  await page.click(emailSel, { clickCount: 3 }); await page.type(emailSel, acct.email, { delay: 15 });
  await page.click(passSel, { clickCount: 3 }); await page.type(passSel, acct.password, { delay: 15 });

  // Workday overlays a transparent div on top of its buttons; clicking the
  // <button> underneath silently does nothing. Learned the hard way.
  // The overlay is labelled "Sign In" on the classic form but "Submit" on the
  // social-sign-in layout's email form (2026-10-24).
  await page.evaluate(() => {
    const d = document.querySelector('div[data-automation-id="click_filter"][aria-label="Sign In"], div[data-automation-id="click_filter"][aria-label="Submit"]');
    if (d) d.click();
    else { const b = document.querySelector('button[data-automation-id="signInSubmitButton"], button[type=submit]'); if (b) b.click(); }
  });
  // Wait for Candidate Home, then EXPAND the applications section.
  //
  // Two separate traps here, both of which reported a confident "0 applications"
  // while every login was in fact succeeding:
  //   1. Workday renders the page, THEN fetches applications - so a fixed sleep
  //      races the data.
  //   2. The My Applications section is COLLAPSED by default and renders no
  //      <table> at all until expanded. An earlier manual check saw rows only
  //      because that browser had been clicked around in first.
  for (let i = 0; i < 20; i++) {
    await new Promise(r => setTimeout(r, 1000));
    // 2026-11-10: this read raced the post-sign-in redirect on EIGHT tenants
    // and threw "Execution context was destroyed, most likely because of a
    // navigation" - reported as a failed LOGIN on tenants whose password was
    // fine. A read torn down by navigation just means "still navigating".
    const state = await page.evaluate(() => {
      if (document.querySelector('[role=alert]')) return 'alert';
      if (!/userHome/i.test(location.href)) return 'waiting';
      return document.querySelector('[data-automation-id=applicationsSectionHeading]') ? 'home' : 'waiting';
    }).catch(() => 'waiting');
    if (state === 'alert') break;
    if (state === 'home') {
      // On some tenants the heading is an accordion toggle; on others it is a
      // LINK to a separate applications page. Clicking blind tore down the
      // execution context on three tenants ("Execution context was destroyed"),
      // so tolerate a navigation instead of assuming there is not one.
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => {}),
        page.evaluate(() => {
          const chev = document.querySelector('[data-automation-id=applicationsSectionHeading-CHEVRON]');
          const h = document.querySelector('[data-automation-id=applicationsSectionHeading]');
          const t = chev || h;
          if (t && typeof t.click === 'function') t.click();
        }).catch(() => {}),
      ]);
      for (let j = 0; j < 15; j++) {
        await new Promise(r => setTimeout(r, 1000));
        const got = await page.evaluate(() =>
          document.querySelectorAll('table tr').length > 1 ||
          /you have no |no applications/i.test(document.body.innerText)).catch(() => false);
        if (got) break;
      }
      break;
    }
  }

  // Read whatever is on screen. Wrapped because expanding the section can tear
  // down the execution context mid-navigation on some tenants; a failed READ must
  // not be reported as a failed LOGIN, which is the thing that actually matters.
  let res;
  try {
    res = await page.evaluate(() => {
      const alert = document.querySelector('[role=alert]');
      const rows = [...document.querySelectorAll('table tr')]
        .map(r => [...r.querySelectorAll('td,th')].map(c => c.innerText.trim()))
        .filter(c => c.length >= 3);
      return { url: location.href, alert: alert ? alert.innerText.trim() : null, rows };
    });
  } catch {
    await new Promise(r => setTimeout(r, 2500));
    try {
      res = await page.evaluate(() => ({ url: location.href, alert: null, rows: [] }));
    } catch {
      res = { url: page.url(), alert: null, rows: [] };
    }
  }

  if (/wrong email|password|locked/i.test(res.alert || '')) {
    return { ok: false, reason: 'credential rejected', detail: res.alert.slice(0, 120) };
  }
  // Only Candidate Home counts. The old test also matched plain 'myworkdayjobs',
  // i.e. the login page, so a login that never happened was reported VALID.
  if (!/userHome/i.test(res.url)) {
    return { ok: false, reason: 'did not reach candidate home', detail: res.url.slice(0, 90) };
  }

  // Ask Candidate Home's own JSON API (found 2026-10-24). The table
  // scrape above returned 0 rows on EVERY tenant, so this script reported "login
  // VALID, status not read" for ~40 portals and "no status changes" meant nothing.
  // Same-origin GETs with the session cookie. Two URL shapes (2026-10-24):
  //   <tenant>.wdN.myworkdayjobs.com/[<locale>/]<site>/...
  //   wdN.myworkdaysite.com/[<locale>/]recruiting/<tenant>/<site>/...
  // The locale match is case-insensitive: some recorded URLs use /en-us/.
  const readApi = () => page.evaluate(async () => {
    let tenant, site;
    if (/myworkdaysite\.com$/i.test(location.hostname)) {
      const m = location.pathname.match(/^\/(?:[a-z]{2}-[a-z]{2}\/)?recruiting\/([^/]+)\/([^/]+)\//i);
      if (!m) return null;
      [, tenant, site] = m;
    } else {
      const m = location.pathname.match(/^\/(?:[a-z]{2}-[a-z]{2}\/)?([^/]+)\//i);
      if (!m) return null;
      tenant = location.hostname.split('.')[0]; site = m[1];
    }
    // limit > 5 returns HTTP 400 (measured 2026-10-24), so page 5 at a time.
    // Paging stops on a SHORT page, and `total` is read from page 1 only and used
    // to detect a short read. 2026-10-24, suspected that `total = j.total || 0`
    // cut long lists at 5 (two tenants both showed exactly 5); measured
    // instead: both send total=5 on page 1 AND page 2, so their 5 is real. The
    // short-page stop just stops depending on later pages repeating total. A
    // page that fails after page 1 returns what was read, marked partial,
    // instead of passing as complete.
    // A Workday tenant id cannot contain a hyphen, but a HOSTNAME can: a host like
    // acme-co.wd1.myworkdayjobs.com has the cxs tenant `acme_co`. The
    // hyphenated form returns HTTP 422 on every call, which until 2026-11-10
    // made such a tenant read "login VALID, STATUS NOT READ" forever - while its
    // application had quietly gone inactive. Probe once with the
    // hostname form, fall back to underscores on 422.
    if (tenant.includes('-')) {
      const probe = await fetch(`/wday/cxs/${tenant}/${site}/applications?type=active&offset=0&limit=5`, { credentials: 'include', headers: { Accept: 'application/json' } });
      if (probe.status === 422) tenant = tenant.replace(/-/g, '_');
    }
    const all = async q => {
      const data = []; let total = null;
      for (let offset = 0; offset < 200; offset += 5) {
        const r = await fetch(`/wday/cxs/${tenant}/${site}/${q}&offset=${offset}&limit=5`, { credentials: 'include', headers: { Accept: 'application/json' } });
        if (!r.ok) return offset ? { data, partial: `HTTP ${r.status} at offset ${offset}` } : null;
        const j = await r.json();
        if (offset === 0 && typeof j.total === 'number') total = j.total;
        const rows = j.data || [];
        data.push(...rows);
        if (rows.length < 5) break;
      }
      if (data.length >= 200) return { data, partial: 'stopped at 200 rows' };
      if (total !== null && data.length < total) return { data, partial: `read ${data.length} of total ${total}` };
      return { data };
    };
    const active = await all('applications?type=active');
    const inactive = await all('applications?type=inactive');
    const tasks = await all('tasks?type=awaiting');
    return { active, inactive, tasks };
  }).catch(() => null);
  // One retry after a pause: on tenants where expanding the applications
  // section navigates, the first read can die with the old execution context
  // and the fallback then stored "login VALID, STATUS NOT READ".
  let api = await readApi();
  if (!api || !(api.active || api.inactive)) { await new Promise(r => setTimeout(r, 4000)); api = await readApi(); }
  if (api && (api.active || api.inactive)) {
    const map = (rows, active) => ((rows && rows.data) || []).map(a => ({
      title: a.postingTitle || '', req: a.jobRequisitionId || '', status: a.status || '',
      submitted: a.dateApplied || '', active, awaitingTasks: !!a.hasAwaitingTasks,
    }));
    // Task objects carry ids first; pull every short string field so the name is visible.
    const tasks = ((api.tasks && api.tasks.data) || []).map(t => Object.entries(t)
      .filter(([k, v]) => typeof v === 'string' && !/id$/i.test(k) && v.length < 160).map(([k, v]) => k + '=' + v).join('; '));
    // One list missing outright is as partial as one cut short.
    const why = [['active', api.active], ['inactive', api.inactive], ['tasks', api.tasks]]
      .map(([n, x]) => !x ? `${n} not read` : x.partial ? `${n}: ${x.partial}` : null).filter(Boolean);
    return { ok: true, apps: [...map(api.active, true), ...map(api.inactive, false)], tasks, source: 'api', partial: why.join('; ') || null };
  }

  // Fallback: header row first, then applications. Column order is stable across
  // tenants: Job Title | Job Req | Status | Date Submitted | Action
  // Its completeness is unknown (it has read 0 rows on every tenant so far), so
  // it is never trusted as a full list - see the caller.
  const apps = res.rows
    .filter(c => !/^job title$/i.test(c[0]))
    .map(c => ({ title: c[0], req: c[1] || '', status: c[2] || '', submitted: c[3] || '' }))
    .filter(a => a.title && a.status);
  return { ok: true, apps, tasks: [], source: 'table', partial: apps.length ? 'table scrape - completeness unknown' : null };
}

(async () => {
  // No browser: just compare the recorded portal reads with state.json.
  if (process.argv.includes('--crosscheck')) { printCrossCheck(loadPrev().portals || {}); return; }
  // Password sentinels (set with creds.js add --password "..."):
  //   (passwordless)  the portal signs in by emailed code - no driver, listed below
  //   (no-account)    NO candidate account exists: the application went in as a
  //                   GUEST and Workday never attached it to any login (several
  //                   tenants - diagnosed 2026-09-07/10-24). Status for these
  //                   is email-only. Until 2026-11-10 they sat in credentials.json
  //                   with placeholder passwords, so every run reported
  //                   "credential rejected" and healthcheck failed on a login that
  //                   cannot exist. They are skipped here and removed from
  //                   portal-status.json so the alarm means something again.
  //   (google-oauth)  the account signs in ONLY with "Sign in with Google"
  //                   (2026-11-12) - there is no password to type, so this driver
  //                   cannot sign in; it is listed as not checked, not as a failure.
  const SENTINEL = /^\((passwordless|no-account|google-oauth)\)$/;
  const accounts = loadCreds().filter(a => {
    if (only && !only.includes(a.id)) return false;
    return a.url && a.password && !SENTINEL.test(a.password);
  });

  const skipped = loadCreds().filter(a => a.url && (!a.password || a.password === '(passwordless)' || a.password === '(google-oauth)'));
  const noAccount = loadCreds().filter(a => a.password === '(no-account)');
  const prev = loadPrev();
  const now = new Date().toISOString();
  const out = { checkedAt: now, portals: { ...prev.portals } };
  for (const a of noAccount) delete out.portals[a.id];
  // A Google-only account has no password for this driver, so a stored
  // "credential rejected" from before the sentinel existed is a false alarm.
  for (const a of loadCreds().filter(x => x.password === '(google-oauth)')) {
    if (out.portals[a.id] && out.portals[a.id].ok === false) delete out.portals[a.id];
  }
  const changes = [];

  const browser = await loadPuppeteer().launch({ headless: !HEADFUL, args: ['--no-sandbox'] });
  try {
    for (const acct of accounts) {
      const kind = KIND(acct.url);
      if (kind !== 'workday') { console.log(`skip  ${acct.id.padEnd(16)} (${kind} - no driver yet)`); continue; }
      // One retry for TRANSIENT failures only. 2026-11-12: a 35-tenant sweep
      // reported "no login form found" on 7 tenants (five of them consecutive);
      // re-running just those 7 a minute later signed into every one. Same shape
      // as the slow-render tenants on 11-10. A "credential rejected" is NEVER retried - repeat bad passwords can
      // lock the account.
      let r;
      for (let attempt = 1; attempt <= 2; attempt++) {
        const page = await browser.newPage();
        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36');
        try { r = await checkWorkday(page, acct); }
        catch (e) { r = { ok: false, reason: 'error', detail: String(e.message).split('\n')[0].slice(0, 90) }; }
        await page.close();
        if (r.ok || !/no login form found|no email login form|^error$/.test(r.reason) || attempt === 2) break;
        console.log(`retry ${acct.id.padEnd(16)} ${r.reason} - one more attempt`);
        await new Promise(res => setTimeout(res, 5000));
      }

      if (!r.ok) {
        console.log(`FAIL  ${acct.id.padEnd(16)} ${r.reason}${r.detail ? ' - ' + r.detail : ''}`);
        out.portals[acct.id] = { checkedAt: now, ok: false, reason: r.reason, apps: (prev.portals[acct.id] || {}).apps || [] };
        continue;
      }

      const prevP = prev.portals[acct.id] || {};
      const before = prevP.apps || [];
      // 2026-10-24: when the API gave nothing, the table fallback (which reads 0
      // rows on every tenant) was stored as ok:true, apps:[] - wiping the
      // previous applications and reading as "0 applications". A login that
      // worked is still recorded, but the old list is KEPT and flagged unread.
      if (r.source !== 'api' && !r.apps.length) {
        console.log(`ok    ${acct.id.padEnd(16)} login VALID, STATUS NOT READ (api gave nothing, table read 0 rows) - kept ${before.length} previous application(s)`);
        out.portals[acct.id] = { checkedAt: now, ok: true, company: acct.company, source: r.source, statusRead: false,
          appsReadAt: prevP.appsReadAt || (prevP.statusRead === false ? null : prevP.checkedAt || null), apps: before };
        continue;
      }
      // A partial read is not the full list: keep previous rows it did not
      // re-read (marked notReread) so a failed page never shrinks the record.
      const carried = r.partial ? before.filter(b => !r.apps.some(a => a.req === b.req && a.title === b.title)).map(b => ({ ...b, notReread: true })) : [];
      console.log(`ok    ${acct.id.padEnd(16)} login VALID, ${r.apps.length} application(s) via ${r.source}` +
        (r.partial ? ` - PARTIAL (${r.partial}); kept ${carried.length} previous row(s) not re-read` : ''));
      for (const t of r.tasks || []) { console.log(`        TASK AWAITING: ${t}`); changes.push(`${acct.company}: AWAITING TASK "${t}"`); }
      for (const a of r.apps) {
        const was = before.find(b => b.req === a.req && b.title === a.title);
        console.log(`        ${(a.active === false ? '[inactive] ' : '') + a.status.padEnd(28)} ${a.title.slice(0, 58)}${a.awaitingTasks ? '  <-- HAS AWAITING TASK' : ''}`);
        if (was && was.status !== a.status) changes.push(`${acct.company}: "${a.title.slice(0, 50)}" ${was.status} -> ${a.status}`);
        if (!was && before.length) changes.push(`${acct.company}: NEW row "${a.title.slice(0, 50)}" (${a.status})`);
      }
      out.portals[acct.id] = { checkedAt: now, ok: true, company: acct.company, source: r.source, statusRead: true,
        partial: r.partial || undefined, appsReadAt: now, apps: [...r.apps, ...carried] };
    }
  } finally {
    await browser.close();
  }

  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));

  if (skipped.length) {
    console.log('\nnot checked (no usable password recorded - run creds.js add after recovering):');
    skipped.forEach(a => console.log(`  ${a.id.padEnd(16)} ${a.company}`));
  }
  if (noAccount.length) {
    console.log('\nno candidate account (guest applications - status is email-only, nothing to sign into):');
    noAccount.forEach(a => console.log(`  ${a.id.padEnd(16)} ${a.company}`));
  }
  console.log(changes.length ? `\n*** ${changes.length} STATUS CHANGE(S) ***\n  ${changes.join('\n  ')}` : '\nno status changes since last check');
  printCrossCheck(out.portals);
  console.log(`\nwritten to ${path.basename(OUT)}`);
})();

/* Cross-check every recorded portal application against state.json. READ-ONLY:
 * it prints, it never writes state. Added 2026-10-24: a Workday req sat as
 * 'duplicate' in state while its portal said 'Under Review' - a live application
 * nothing was tracking. A submitted portal application needs a state row (same
 * tenant, req id in its url/atsUrl) that says submitted or rejected; a draft
 * (no date applied) must not have one that claims submitted. */
function crossCheck(portals) {
  let st;
  try { st = JSON.parse(fs.readFileSync(process.env.AUTOAPPLY_STATE || path.join(__dirname, 'state.json'), 'utf8')); } catch { return null; }
  const rows = Object.values(st.items || {});
  const creds = loadCreds();
  // Workday tenant from either URL shape: <tenant>.wdN.myworkdayjobs.com, or
  // wdN.myworkdaysite.com/[locale/]recruiting/<tenant>/...
  const tenantOf = u => {
    try {
      const x = new URL(u);
      if (/myworkdaysite\.com$/i.test(x.hostname)) { const m = x.pathname.match(/\/recruiting\/([^/]+)\//i); return m ? m[1].toLowerCase() : null; }
      if (/myworkdayjobs\.com$/i.test(x.hostname)) return x.hostname.split('.')[0].toLowerCase();
    } catch { /* not a URL */ }
    return null;
  };
  const lines = [], info = [];
  for (const [id, v] of Object.entries(portals)) {
    const acct = creds.find(a => a.id === id);
    const t = acct && tenantOf(acct.url);
    if (!t) continue;
    const mine = rows.filter(i => tenantOf(i.url) === t || tenantOf(i.atsUrl) === t);
    for (const a of v.apps || []) {
      if (!a.req) continue;
      const re = new RegExp('(^|[^A-Za-z0-9])' + a.req.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![0-9])', 'i');
      const sts = mine.filter(i => re.test(i.url || '') || re.test(i.atsUrl || '')).map(i => i.status);
      const draft = !a.submitted || /not submitted|draft/i.test(a.status || '');
      const what = `${id} ${a.req} "${(a.title || '').slice(0, 48)}" portal=` +
        (draft ? 'DRAFT (never submitted)' : (a.active === false ? '[inactive] ' : '') + String(a.status || '?').slice(0, 40));
      const hit = mine.filter(i => re.test(i.url || '') || re.test(i.atsUrl || ''));
      // Not mismatches (2026-10-24, first run): an INACTIVE portal app whose row is
      // dead is closed on both sides, and an inactive app with no row is a past
      // cycle (an earlier year's application). A row closed for SILENCE (user rule:
      // mark long-silent applications dead; if they respond, update the status)
      // stays dead while the portal shows its default 'Under Review' - that label is
      // not a response. Such rows carry a note starting "CLOSED AS DEAD" that says
      // "for silence" or "at the user's instruction".
      const silenced = hit.some(i => i.status === 'dead' && /CLOSED AS DEAD\b.*(for silence|at the user's instruction)/i.test(i.notes || ''));
      if (!draft && a.active === false && !sts.some(s => s === 'submitted' || s === 'rejected')) { info.push(`closed     ${what} - state says: ${sts.join(', ') || 'no row'}`); continue; }
      if (!draft && silenced && !sts.some(s => s === 'submitted' || s === 'rejected')) { info.push(`silent     ${what} - closed for silence at the user's instruction; portal label is not a response`); continue; }
      if (!sts.length) lines.push(`MISMATCH  ${what} - NO state row has ${a.req} in its url`);
      else if (draft ? sts.includes('submitted') : !sts.some(s => s === 'submitted' || s === 'rejected'))
        lines.push(`MISMATCH  ${what} - state says: ${sts.join(', ')}`);
    }
  }
  lines.info = info;
  return lines;
}

function printCrossCheck(portals) {
  const lines = crossCheck(portals);
  if (lines === null) { console.log('\ncross-check vs state.json skipped: state.json unreadable'); return; }
  console.log(lines.length ? `\ncross-check vs state.json - ${lines.length} MISMATCH(ES):\n  ${lines.join('\n  ')}` : '\ncross-check vs state.json: every portal application matches its state row');
  if (lines.info.length) console.log(`  (${lines.info.length} expected, not mismatches:)\n    ${lines.info.join('\n    ')}`);
}
