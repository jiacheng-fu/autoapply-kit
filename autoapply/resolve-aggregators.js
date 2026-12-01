/* Resolve aggregator links to the real ATS posting behind them.
 *
 * User rule (2026-10-19): audit the queue before applying - some rows are no
 * longer available, some are duplicates.
 *
 * 1,002 of the queued rows were dreamworkhq.com links. dedupe.js compares URLs,
 * so a dreamworkhq copy of a job the user had ALREADY applied to never matched
 * the Greenhouse/Workday row it points at. That is exactly how one submitted req
 * came back weeks later as "one question from done", one click from a second
 * application. screen.js had the same blind spot: it read the aggregator page,
 * not the employer's.
 *
 * Every dreamworkhq job page carries the employer's own link in
 *   <a class="job-cta-secondary" href="...">View or apply on original site
 * This reads it and stores it as `atsUrl` on the row (the row's own url is left
 * alone - it is the row's identity everywhere else). dedupe.js then indexes
 * atsUrl too, and screen.js prefers it.
 *
 *   node resolve-aggregators.js           resolve, report only
 *   node resolve-aggregators.js --write   store atsUrl / aggregatorGone, then
 *                                         run dedupe.js --write
 */

const fs = require('fs');
const path = require('path');
const { localDate } = require('./local-date.js');
// AUTOAPPLY_STATE (2026-11-23): test runs point at a COPY of state.json, as dedupe.js does.
const STATE = process.env.AUTOAPPLY_STATE || path.join(__dirname, 'state.json');
const CONCURRENCY = 8;
const AGGREGATOR = /(^|\.)dreamworkhq\.com$/i;
// Link SHORTENERS (2026-11-23): the vanshb03 repo lists jobs as go.vansh.nyc/<code>, a bare
// 302 to the employer's posting. 542 queued rows carried one with no atsUrl, so dedupe could
// never match them - a req submitted the day before was back in the queue as 'new' under its
// go.vansh.nyc link. For a shortener the Location header IS the ATS URL; read it with
// redirect:'manual' so the employer's site is never fetched.
const SHORTENER = /(^|\.)go\.vansh\.nyc$/i;
const CTA = /class="job-cta-secondary"[^>]*href="(https?:\/\/[^"]+)"/i;
const ATS_HOST = /(myworkdayjobs\.com|greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|icims\.com|eightfold\.ai|oraclecloud\.com|taleo\.net|successfactors|jobvite\.com|workable\.com|rippling\.com|bamboohr\.com|careers\.|jobs\.)/i;

async function resolveShort(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const res = await fetch(url, { redirect: 'manual', signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126 Safari/537.36' } });
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc && /^https?:\/\//i.test(loc) && !SHORTENER.test(new URL(loc).host)) return { atsUrl: loc };
    if (res.status === 404 || res.status === 410) return { gone: `HTTP ${res.status}` };
    return { error: `HTTP ${res.status}${loc ? ' -> ' + loc.slice(0, 60) : ' with no Location'}` };
  } catch (e) {
    return { error: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally { clearTimeout(t); }
}

async function resolveOne(url) {
  try { if (SHORTENER.test(new URL(url).host)) return resolveShort(url); } catch (e) { /* fall through */ }
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const res = await fetch(url, { redirect: 'follow', signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126 Safari/537.36' } });
    if (res.status === 404 || res.status === 410) return { gone: `HTTP ${res.status}` };
    if (!res.ok) return { error: `HTTP ${res.status}` };
    const html = await res.text();
    const m = html.match(CTA);
    if (m) return { atsUrl: m[1].replace(/&amp;/g, '&') };
    // 2026-11-17: dreamworkhq dropped the job-cta-secondary class - the "original
    // posting" link is now a plain href, so CTA matched nothing and every row came
    // back "no original-site link". Fall back to the first href on a known ATS host.
    const ats = [...html.matchAll(/href="(https?:\/\/[^"]+)"/g)].map(x => x[1])
      .find(u => ATS_HOST.test(u));
    if (ats) return { atsUrl: ats.replace(/&amp;/g, '&') };
    return { error: 'no original-site link on the page' };
  } catch (e) {
    return { error: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally { clearTimeout(t); }
}

(async () => {
  const write = process.argv.includes('--write');
  const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const host = u => { try { return new URL(u).host; } catch (e) { return ''; } };
  // new AND opened (2026-11-23): an opened row can be a copy of a submitted one just as easily.
  const rows = Object.values(s.items).filter(r => /^(new|opened)$/.test(r.status) && (AGGREGATOR.test(host(r.url)) || SHORTENER.test(host(r.url))) && !r.atsUrl);
  console.log(`resolving ${rows.length} aggregator row(s), ${CONCURRENCY} at a time\n`);

  const tally = { resolved: 0, gone: 0, error: 0 };
  const results = new Map(); // row url -> fields to set; applied to a FRESH read of state at write time
  let idx = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (idx < rows.length) {
      const r = rows[idx++];
      const out = await resolveOne(r.url);
      if (out.atsUrl) {
        tally.resolved++;
        results.set(r.url, { atsUrl: out.atsUrl });
      } else if (out.gone) {
        // The aggregator dropping a listing is a HINT the req closed, not proof -
        // so flag it for screen.js/preflight rather than marking the row dead.
        tally.gone++;
        results.set(r.url, { aggregatorGone: localDate() + ' ' + out.gone });
        console.log(`  gone   ${r.company} :: ${String(r.title).slice(0, 60)} (${out.gone})`);
      } else {
        tally.error++;
        console.log(`  error  ${r.company} :: ${String(r.title).slice(0, 60)} (${out.error})`);
      }
    }
  }));

  console.log(`\nresolved ${tally.resolved}, aggregator-gone ${tally.gone}, unresolved ${tally.error}`);
  if (write) {
    // Re-read just before writing (2026-11-23): resolving takes a minute or more and another
    // session may write state.json meanwhile - apply only our fields to the fresh copy.
    const fresh = JSON.parse(fs.readFileSync(STATE, 'utf8'));
    let applied = 0;
    for (const r of Object.values(fresh.items)) {
      const set = results.get(r.url);
      if (!set || r.atsUrl) continue;
      Object.assign(r, set);
      applied++;
    }
    fs.writeFileSync(STATE, JSON.stringify(fresh, null, 2));
    console.log(`applied to ${applied} row(s) of a fresh read`);
    console.log('state.json written; running dedupe.js --write\n');
    require('./dedupe.js').run(true);
  } else {
    console.log('(report only - pass --write to store atsUrl and dedupe)');
  }
})();
