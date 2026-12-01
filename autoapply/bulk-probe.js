/* Which of these companies has a public job board, and does it have anything for us?
 *
 * Why (2026-08-08): job-alert emails kept showing live postings at companies no
 * scanner was watching. discover.js only knew 74 company slugs, which is the
 * whole problem - it can only find postings at companies someone already thought
 * to list. probe-slug.js answers "which ATS does THIS company use?" one name at a
 * time; this does the same sweep over hundreds of candidates at once so the list
 * can actually grow.
 *
 *   node bulk-probe.js                 probe the built-in candidate list
 *   node bulk-probe.js --new           only report slugs companies.json lacks
 *   node bulk-probe.js acme foo bar    probe specific slugs instead
 *   node bulk-probe.js --interns       only print boards with intern reqs
 *
 * The built-in list is tech-heavy. For another field, pass your own candidate
 * slugs (company names lower-cased, no spaces, are the usual guess). Output ends
 * with paste-ready companies.json entries - set each one's "name" and "fields".
 * Workday tenants cannot be guessed this way (they need host + site); find them
 * from the company's careers page URL.
 *
 * NOTE ON WHY THIS IS NOT SCRAPING. Every endpoint here is the ATS vendor's own
 * documented public JSON board API - the same data the company's careers page
 * renders. LinkedIn and Indeed stay excluded on purpose (see discover.js).
 */

const https = require('https');
const fs = require('fs');
const path = require('path');

const ENDPOINTS = [
  ['greenhouse', s => `https://boards-api.greenhouse.io/v1/boards/${s}/jobs`],
  ['lever',      s => `https://api.lever.co/v0/postings/${s}?mode=json`],
  ['ashby',      s => `https://api.ashbyhq.com/posting-api/job-board/${s}`],
];

// Candidates. Slugs are guesses derived from company names - most will 404, and
// that is fine and cheap. Grouped only to make them easy to edit.
const CANDIDATES = [
  // --- big tech / consumer ---
  'coinbase', 'dropbox', 'doordash', 'instacart', 'gitlab', 'samsara', 'affirm',
  'plaid', 'brex', 'sofi', 'chime', 'gusto', 'rippling', 'checkr', 'flexport',
  'faire', 'whatnot', 'retool', 'sourcegraph', 'temporal', 'cockroachlabs',
  'confluent', 'elastic', 'grafanalabs', 'sentry', 'launchdarkly', 'asana',
  'box', 'okta', 'zscaler', 'crowdstrike', 'snyk', 'agilebits', 'cribl', 'wiz',
  'twitch', 'roblox', 'unity', 'epicgames', 'riotgames', 'niantic', 'pinterest',
  'reddit', 'duolingo', 'patreon', 'coursera', 'lyft', 'opendoor', 'zillow',
  'redfin', 'carvana', 'turo', 'rover', 'wayfair', 'etsy', 'peloton', 'yelp',
  'squarespace', 'wix', 'shopify', 'cloudkitchens', 'nextdoor', 'strava',
  'life360', 'bumble', 'hinge', 'match', 'grubhub', 'toast', 'olo', 'sweetgreen',

  // --- AI labs / infra ---
  'openai', 'cohere', 'huggingface', 'runwayml', 'elevenlabs', 'character',
  'together', 'fireworksai', 'groq', 'cerebras', 'sambanova', 'lambdalabs',
  'sierra', 'harvey', 'abridge', 'glean', 'writer', 'adept', 'imbue', 'magic',
  'codeium', 'cursor', 'anysphere', 'langchain', 'llamaindex', 'weightsandbiases',
  'scale', 'surgehq', 'invisible', 'mercor', 'decagon', 'clay', 'sierraai',

  // --- data / dev infra ---
  'snowflake', 'mongodb', 'redislabs', 'neo4j', 'clickhouse', 'timescale',
  'planetscale', 'supabase', 'render', 'railway', 'fly', 'netlify', 'linear',
  'airbyte', 'dbtlabs', 'fivetran', 'census', 'hightouch', 'monteCarlo',
  'starburst', 'dremio', 'materialize', 'singlestore', 'yugabyte', 'chroma',
  'pinecone', 'weaviate', 'qdrant', 'deepgram', 'assemblyai', 'baseten',

  // --- fintech / trading ---
  'twosigma', 'drweng', 'drw', 'belvederetrading', 'wolverinetrading', 'peak6',
  'xtxmarkets', 'qube', 'marshallwace', 'squarepoint', 'headlandstech',
  'radixtrading', 'volanttrading', 'geneva', 'trexquant', 'schonfeld',
  'balyasny', 'verition', 'millenniummanagement', 'brevanhoward', 'citadelsecurities',
  'grouponetrading', 'transmarketgroup', 'eagleseven', 'nucleustrading',
  'quantlab', 'tradelink', 'vatic', 'sigmatrading', 'engineersgate',

  // --- aero / defense / robotics / hardware ---
  'lucidmotors', 'zoox', 'nuro', 'aurora', 'kodiakrobotics', 'appliedintuition',
  'shieldai', 'skydio', 'zipline', 'joby', 'archeraviation', 'relativityspace',
  'fireflyaerospace', 'rocketlabusa', 'varda', 'k2space', 'impulsespace',
  'stokespace', 'ablspacesystems', 'hadrian', 'divergent', 'machina',
  'figure', 'agilityrobotics', 'boston-dynamics', 'physicalintelligence',
  'waymo', 'motional', 'torc', 'plus', 'gatik', 'einride',

  // --- health / bio / other ---
  'benchling', 'tempus', 'flatiron', 'komodohealth', 'devoted', 'oscarhealth',
  'rocketmoney', 'ro', 'hims', 'zocdoc', 'included', 'headway', 'springhealth',
];

const get = url => new Promise(resolve => {
  const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 15000 }, res => {
    let body = '';
    res.on('data', d => body += d);
    res.on('end', () => resolve({ status: res.statusCode, body }));
  });
  req.on('error', () => resolve({ status: 0, body: '' }));
  req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: '' }); });
});

// A board that exists but lists nothing is not evidence of anything, so titles
// are extracted per-vendor and counted rather than just checking the status.
function titlesOf(vendor, body) {
  try {
    const j = JSON.parse(body);
    if (vendor === 'greenhouse') return (j.jobs || []).map(x => x.title || '');
    if (vendor === 'lever') return (Array.isArray(j) ? j : []).map(x => x.text || '');
    if (vendor === 'ashby') return (j.jobs || []).map(x => x.title || '');
  } catch { /* not JSON - treat as no board */ }
  return null;
}

const INTERN = /\b(intern|internship|co-?op|university|new ?grad|campus|early career|student)\b/i;
// The target term (profile.json > logistics), matched loosely: the season with
// the year, or the bare year. Big tech does not put the term in the title - the
// same mistake that made bigtech.js report zero on a day Microsoft had six live
// reqs.
const { term } = require('./feeds.js');
const S27 = new RegExp(`(${term.SEASON}\\s*'?\\s*(${term.century})?${term.yy}|\\b${term.year}\\s+${term.SEASON}|\\b${term.year}\\b)`, 'i');

async function probe(slug) {
  const hits = [];
  for (const [vendor, mk] of ENDPOINTS) {
    const r = await get(mk(slug));
    if (r.status !== 200) continue;
    const titles = titlesOf(vendor, r.body);
    if (titles === null) continue;
    const interns = titles.filter(t => INTERN.test(t));
    hits.push({ vendor, total: titles.length, interns, s27: interns.filter(t => S27.test(t)) });
  }
  return { slug, hits };
}

(async () => {
  const args = process.argv.slice(2);
  const flags = args.filter(a => a.startsWith('--'));
  const explicit = args.filter(a => !a.startsWith('--'));
  const onlyNew = flags.includes('--new');
  const onlyInterns = flags.includes('--interns');

  let known = new Set();
  if (onlyNew) {
    const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'companies.json'), 'utf8'));
    for (const c of list) if (c && c.slug) known.add(String(c.slug).toLowerCase());
  }

  let list = explicit.length ? explicit : CANDIDATES;
  if (onlyNew) list = list.filter(s => !known.has(s.toLowerCase()));

  console.error(`probing ${list.length} slug(s) across ${ENDPOINTS.length} ATS endpoints...\n`);

  // Bounded concurrency: these are other people's APIs and a 200-wide burst is
  // rude and gets rate-limited, which reads as "no board" and loses companies.
  const found = [];
  const QUEUE = list.slice();
  const WORKERS = 8;
  let done = 0;
  await Promise.all(Array.from({ length: WORKERS }, async () => {
    while (QUEUE.length) {
      const slug = QUEUE.shift();
      const r = await probe(slug);
      done++;
      if (r.hits.length) found.push(r);
      if (done % 25 === 0) console.error(`  ...${done}/${list.length}`);
    }
  }));

  found.sort((a, b) => a.slug.localeCompare(b.slug));
  const withInterns = found.filter(f => f.hits.some(h => h.interns.length));

  console.log(`\n=== ${found.length} live board(s) of ${list.length} probed; ${withInterns.length} have intern reqs ===\n`);
  for (const f of (onlyInterns ? withInterns : found)) {
    for (const h of f.hits) {
      const tag = h.s27.length ? `${h.s27.length} ${term.label.toUpperCase().replace(/\s+/g, '-')}` : h.interns.length ? `${h.interns.length} intern` : 'no interns';
      console.log(`${f.slug.padEnd(24)} ${h.vendor.padEnd(11)} ${String(h.total).padStart(4)} jobs   ${tag}`);
      for (const t of h.s27.slice(0, 8)) console.log(`      * ${t}`);
    }
  }

  // Paste-ready companies.json entries for every board with intern reqs. The
  // name is only the slug - fix it, and set fields to the presets it hires for.
  console.log('\n=== paste into companies.json (then fix "name" and "fields") ===');
  for (const [vendor] of ENDPOINTS) {
    const rows = found.filter(f => f.hits.some(h => h.vendor === vendor && h.interns.length))
      .map(f => `  ${JSON.stringify({ name: f.slug, ats: vendor, slug: f.slug, fields: ['software'] })},`);
    if (rows.length) console.log(`\n// ${vendor} (${rows.length})\n${rows.join('\n')}`);
  }
})();
