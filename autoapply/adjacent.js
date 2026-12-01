/* Adjacent-role harvester: after applying somewhere, sweep the REST of that
 * company's board.
 *
 * Rationale (2026-08-01): a company that has one internship almost always has
 * siblings, and the community listing repos only ever surface one of them. One
 * board carried a second intern req for the same term that the feed never
 * showed. Applying is also the moment we know the company is actively hiring
 * interns, so it is the highest-yield moment to look.
 *
 *   node adjacent.js <ats> <slug> [--merge]      one company
 *   node adjacent.js --submitted [--merge]       every company already applied to
 *
 * ats: greenhouse | lever | ashby | smartrecruiters | workday
 * For workday, slug is "host|tenant|site", e.g.
 *   marmon.wd501.myworkdayjobs.com|marmon|Marmon_MSIP_Internships
 *
 * Nothing here submits. It only widens the queue.
 */

const https = require('https');
const fs = require('fs');
const path = require('path');
const { norm } = require('./dedupe.js');
const { FOREIGN, US_STATES, US_WORDS } = require('./preflight.js');
const { localDate } = require('./local-date.js');
const { jobIdOf } = require('./ingest.js');
const feeds = require('./feeds.js');
const { term } = feeds;

const STATE = path.join(__dirname, 'state.json');

// The Workday slug is "host|tenant|site", and until 2026-10-24 that raw string
// became the COMPANY of every row it found (10 rows read
// "acme.wd1.myworkdayjobs.com|acme|acme-careers"), so company-level checks
// and the dashboard never matched them. Known tenants get the name the other
// channels already use (the workday entries' names in companies.json);
// anything else gets its tenant in Title Case.
const WD_TENANT_NAMES = (() => {
  const out = {};
  try {
    for (const c of JSON.parse(fs.readFileSync(path.join(__dirname, 'companies.json'), 'utf8'))) {
      if (c && c.ats === 'workday' && c.slug && c.name) out[String(c.slug).toLowerCase()] = c.name;
    }
  } catch { /* no companies.json - Title Case fallback only */ }
  return out;
})();
const companyOf = (ats, slug) => {
  if (ats !== 'workday') return slug;
  const tenant = String(slug.split('|')[1] || slug).toLowerCase();
  return WD_TENANT_NAMES[tenant] || tenant.replace(/[-_]+/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
};
// Any explicit term that is not the target term (profile.json > logistics). The
// first version only listed fall/winter/spring and let a "New Product
// Development Intern - Summer 2026" straight through.
const WRONG_TERM = /\b(summer|fall|winter|spring|autumn)\s*20\d\d\b/i;
const TARGET_TERM = new RegExp(`${term.SEASON}\\s*${term.year}`, 'i');
// NOT "new grad": the target here is INTERNSHIPS. A first sweep of Palantir
// pulled 30+ New Grad reqs, which are both the wrong role type and the wrong
// timeline for a student.
const INTERNISH = /\b(intern|internship|co-?op)\b/i;

// Same scope rules as triage.js, kept deliberately short - triage.js runs after
// the merge and is the real gate. This only avoids obvious noise, and only for
// a software/data profile (feeds.softwareOnly); other fields skip it.
const OFF = /\b(tax|accounting|finance|marketing|sales|recruit|human resources|legal|paralegal|product manager|product design|graphic design|mechanical|electrical|manufactur|naval|quantitat|trader|FPGA|firmware|embedded|GIS|webmaster|nurse|clinical)\b/i;

function get(url, headers = {}) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json', ...headers } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location)
        return get(res.headers.location, headers).then(resolve, reject);
      let b = '';
      res.on('data', d => (b += d));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode));
        try { resolve(JSON.parse(b)); } catch (e) { reject(new Error('bad JSON')); }
      });
    }).on('error', reject);
  });
}

function post(urlStr, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const data = JSON.stringify(body);
    const req = https.request({
      hostname: u.hostname, path: u.pathname + u.search, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), 'User-Agent': 'Mozilla/5.0' },
    }, res => {
      let b = '';
      res.on('data', d => (b += d));
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(new Error('bad JSON')); } });
    });
    req.on('error', reject);
    req.write(data); req.end();
  });
}

async function fetchBoard(ats, slug) {
  if (ats === 'greenhouse') {
    const d = await get(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`);
    return (d.jobs || []).map(j => ({ title: j.title, url: j.absolute_url, loc: (j.location || {}).name || '' }));
  }
  if (ats === 'lever') {
    const d = await get(`https://api.lever.co/v0/postings/${slug}?mode=json`);
    return (d || []).map(j => ({ title: j.text, url: j.hostedUrl, loc: (j.categories || {}).location || '' }));
  }
  if (ats === 'ashby') {
    const d = await get(`https://api.ashbyhq.com/posting-api/job-board/${slug}`);
    return (d.jobs || []).map(j => ({ title: j.title, url: j.jobUrl, loc: j.location || '' }));
  }
  if (ats === 'smartrecruiters') {
    const d = await get(`https://api.smartrecruiters.com/v1/companies/${slug}/postings?limit=100`);
    return (d.content || []).map(j => ({
      title: j.name,
      url: `https://jobs.smartrecruiters.com/${slug}/${j.id}`,
      loc: [j.location && j.location.city, j.location && j.location.region].filter(Boolean).join(', '),
    }));
  }
  if (ats === 'workday') {
    const [host, tenant, site] = slug.split('|');
    // Page the WHOLE board (2026-10-24). One request read only the first 20
    // postings - CXS caps `limit` at 20 - and still printed "N posting(s)" as
    // if the board had been swept. `total` is only reliable on the first page
    // (later pages can report 0), so keep the first one; stop on an empty page.
    const jobs = [];
    let total = Infinity;
    for (let offset = 0; offset < total && offset < 2000; offset += 20) {
      const d = await post(`https://${host}/wday/cxs/${tenant}/${site}/jobs`, { appliedFacets: {}, limit: 20, offset, searchText: '' });
      if (offset === 0) total = Number(d.total) || 0;
      if (!(d.jobPostings || []).length) break;
      jobs.push(...d.jobPostings);
    }
    return jobs.map(j => ({
      title: j.title,
      url: `https://${host}/en-US/${site}${j.externalPath}`,
      loc: j.locationsText || '',
    }));
  }
  throw new Error('unknown ats: ' + ats);
}

async function harvest(ats, slug, state, merge) {
  let rows;
  try { rows = await fetchBoard(ats, slug); }
  catch (e) { console.log(`  [${ats}] ${slug}  FAILED: ${e.message}`); return 0; }

  const seen = new Set(Object.values(state.items).map(i => norm(i.url)));
  const today = localDate();
  let added = 0;

  for (const r of rows) {
    if (!r.url || !r.title) continue;
    if (!INTERNISH.test(r.title)) continue;
    if (WRONG_TERM.test(r.title) && !TARGET_TERM.test(r.title)) continue;
    if (feeds.softwareOnly && OFF.test(r.title)) continue;
    // US roles only. A blacklist is not enough: one board offered "Bayan Lepas,
    // Penang" and "Petaling Jaya, Selangor", which name no country at all.
    // Require a POSITIVE US signal instead.
    if (r.loc) {
      const usa = US_STATES.test(r.loc) || US_WORDS.test(r.loc) || /\bremote\b/i.test(r.loc);
      if (!usa || FOREIGN.test(r.loc)) continue;
    }
    if (seen.has(norm(r.url))) continue;

    let key = `${slug}|${r.title}`.toLowerCase();
    // A second req with the same title on the same board used to OVERWRITE the
    // row already under this key - whatever its status. Give it its own key.
    if (state.items[key]) key += '|' + jobIdOf(r.url);
    if (state.items[key]) continue;
    state.items[key] = {
      key, company: companyOf(ats, slug), title: r.title, url: r.url, ats,
      locations: r.loc, terms: 'N/A', confidence: 'unconfirmed',
      source: 'adjacent.js', datePosted: '', firstSeen: today,
      status: 'new', statusChanged: today,
      notes: 'Found by sweeping the board after applying to this company.',
    };
    seen.add(norm(r.url));
    added++;
    console.log(`   + ${r.title.slice(0, 58)}  ${r.loc ? '(' + r.loc.slice(0, 28) + ')' : ''}`);
  }
  console.log(`  [${ats}] ${slug}  ${rows.length} posting(s), ${added} new`);
  return added;
}

(async () => {
  const args = process.argv.slice(2);
  const merge = args.includes('--merge');
  const state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  let total = 0;

  if (args[0] === '--submitted') {
    // Map each already-applied row back to its board.
    const boards = new Map();
    for (const i of Object.values(state.items)) {
      if (i.status !== 'submitted') continue;
      const u = i.url || '';
      let m;
      if ((m = u.match(/greenhouse\.io\/([^/]+)\//)))            boards.set('greenhouse|' + m[1], ['greenhouse', m[1]]);
      else if ((m = u.match(/lever\.co\/([^/]+)/)))              boards.set('lever|' + m[1], ['lever', m[1]]);
      else if ((m = u.match(/ashbyhq\.com\/([^/]+)/)))           boards.set('ashby|' + m[1], ['ashby', m[1]]);
      else if ((m = u.match(/smartrecruiters\.com\/([^/]+)\//))) boards.set('sr|' + m[1], ['smartrecruiters', m[1]]);
      else if ((m = u.match(/^https:\/\/([^/]*myworkdayjobs\.com)\/(?:en-US\/)?([^/]+)\//))) {
        const host = m[1], site = m[2], tenant = host.split('.')[0];
        boards.set('wd|' + host + site, ['workday', `${host}|${tenant}|${site}`]);
      }
    }
    console.log(`sweeping ${boards.size} board(s) from submitted applications\n`);
    for (const [, [ats, slug]] of boards) total += await harvest(ats, slug, state, merge);
  } else {
    if (args.length < 2) { console.error('usage: node adjacent.js <ats> <slug> [--merge]  |  node adjacent.js --submitted [--merge]'); process.exit(2); }
    total += await harvest(args[0], args[1], state, merge);
  }

  if (merge && total) { fs.writeFileSync(STATE, JSON.stringify(state, null, 2)); console.log(`\nmerged ${total} new row(s) into state.json`); }
  else console.log(`\n${total} new row(s)${merge ? '' : ' (report only - pass --merge to write)'}`);
})();
