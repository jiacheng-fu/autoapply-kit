/* Which ATS does a company use?
 *
 * LinkedIn job-alert EMAILS tell us a company is hiring interns, but the link
 * goes to linkedin.com/jobs/view/... which returns HTTP 999 to anything
 * automated. So the alert is used only as a SIGNAL: take the company name, find
 * its own public job board, and read the posting from the source.
 *
 * This probes a candidate slug against every ATS JSON endpoint we already
 * support and reports which one answers. Add a hit to companies.json as
 * { "name", "ats", "slug", "fields" } and discover.js sweeps it from then on.
 * (Workday and SmartRecruiters boards are not probed here: read the host/site
 * or company id from the careers page URL instead.)
 *
 *   node probe-slug.js neuralink saronic keysight
 */

const https = require('https');

const ENDPOINTS = [
  ['greenhouse', s => `https://boards-api.greenhouse.io/v1/boards/${s}/jobs`],
  ['lever',      s => `https://api.lever.co/v0/postings/${s}?mode=json`],
  ['ashby',      s => `https://api.ashbyhq.com/posting-api/job-board/${s}`],
];

const get = url => new Promise(resolve => {
  const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 12000 }, res => {
    let body = '';
    res.on('data', d => body += d);
    res.on('end', () => resolve({ status: res.statusCode, body }));
  });
  req.on('error', () => resolve({ status: 0, body: '' }));
  req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: '' }); });
});

const INTERNISH = /\b(intern|internship|co-?op)\b/i;

(async () => {
  const slugs = process.argv.slice(2);
  if (!slugs.length) { console.error('usage: node probe-slug.js <slug> [slug...]'); process.exit(2); }

  for (const slug of slugs) {
    const hits = [];
    for (const [name, url] of ENDPOINTS) {
      const r = await get(url(slug));
      if (r.status !== 200) continue;
      let jobs = [];
      try {
        const j = JSON.parse(r.body);
        jobs = j.jobs || j.data || (Array.isArray(j) ? j : []);
      } catch { continue; }
      if (!jobs.length) continue;
      const interns = jobs.filter(x => INTERNISH.test(x.title || x.text || ''));
      hits.push({ name, total: jobs.length, interns: interns.length, sample: interns.slice(0, 6).map(x => x.title || x.text) });
    }
    if (!hits.length) { console.log(`${slug.padEnd(24)} -- no public board found`); continue; }
    for (const h of hits) {
      console.log(`${slug.padEnd(24)} [${h.name}] ${h.total} jobs, ${h.interns} intern-ish`);
      h.sample.forEach(t => console.log(`${' '.repeat(26)}- ${String(t).slice(0, 70)}`));
    }
  }
})();
