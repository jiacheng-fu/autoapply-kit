/* Local dashboard for the application queue.  node serve.js  ->  localhost:7777
 *
 * One tab, one posting at a time. "Open" launches the posting and marks it
 * in-progress; you fill (Simplify autofill), tick the CAPTCHA, submit, then come
 * back and press Done. Status persists to state.json so the queue survives
 * restarts. Localhost only - nothing is exposed off this machine.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { localDate } = require('./local-date.js');
const { classify } = require('./tiers.js');
const candidate = require('./candidate');

const DIR = __dirname;
// AUTOAPPLY_STATE lets a test run point the dashboard at a COPY of state.json.
const STATE = process.env.AUTOAPPLY_STATE || path.join(DIR, 'state.json');
const PORT = Number(process.env.PORT) || 7777;

const readState = () => JSON.parse(fs.readFileSync(STATE, 'utf8'));
const writeState = s => fs.writeFileSync(STATE, JSON.stringify(s, null, 1));

const STATUSES = ['new', 'opened', 'submitted', 'rejected', 'skipped', 'dead'];

// The copy-to-clipboard sidebar. Every value comes from profile.json (via
// candidate.js); nothing about the user is written into this file.
function quickAnswers() {
  try {
    const p = candidate.profile;
    const e = p.education || {};
    const c = p.contact || {};
    const w = candidate.workAuth;
    const auth = (p.workAuthorization || {}).authorizedToWorkInUS === false ? 'NOT authorized'
      : 'Authorized' + (w.citizen ? ' (U.S. citizen)' : w.permanentResident ? ' (permanent resident)' : '');
    const rows = [
      ['Legal name', candidate.name.full],
      ['Preferred', candidate.name.preferred || '(leave blank - legal name only)'],
      ['Email', c.email],
      ['Phone', c.phone],
      ['Address', [c.addressLine1, c.city, [c.stateAbbr, c.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ')],
      ['DOB', (p.identity || {}).dateOfBirth],
      ['School', e.school],
      ['Degree', `${e.degreeFull || e.degree || ''}, ${e.major || ''}${e.minor ? ` (minor ${e.minor})` : ''}`],
      ['Grad date', candidate.grad.label],
      ['GPA', e.gpa ? `${e.gpa}${e.gpaScale ? ' / ' + e.gpaScale : ''}` : ''],
      ['Class standing', candidate.classStanding],
      ['Work auth', `${auth} - ${w.needsSponsorship ? 'WILL need sponsorship' : 'no sponsorship needed, now or in future'}`],
      ['US citizen?', w.citizen ? 'Yes' : 'No'],
      ['LinkedIn', (p.links || {}).linkedin],
      ['GitHub', (p.links || {}).github],
      ['Website', (p.links || {}).portfolio || (p.links || {}).personalWebsite],
      ['Start / End', `${(p.logistics || {}).earliestStartDate} to ${(p.logistics || {}).latestEndDate}`],
      ['Salary', (p.logistics || {}).salaryExpectation],
      ['Heard about', ((p.learnedAnswers || {}).howDidYouHearFallback || {}).answer],
      ['Resume', (p.documents || {}).resume],
      ['Transcript', (p.documents || {}).transcript],
    ];
    if (candidate.coopGrad) rows.splice(9, 0, ['Grad date (co-op apps)', candidate.coopGrad.label]);
    if (candidate.isExample) rows.unshift(['profile.json', 'NOT CREATED YET - showing profile.example.json (run node setup.js)']);
    return rows.filter(([, v]) => v != null && v !== '');
  } catch (e) { return [['profile.json', 'could not be read: ' + e.message]]; }
}

// One badge per application, showing what came back from the Gmail scan.
// kind drives the colour; a due date turns red inside 4 days.
function fuCell(i) {
  const f = i.followUp;
  if (!f) return '';
  const today = localDate();
  let due = '';
  if (f.due) {
    const days = Math.ceil((new Date(f.due) - new Date(today)) / 86400000);
    due = `<span class="fudue${days <= 4 ? ' soon' : ''}">due ${esc(f.due)} &middot; ${days}d</span>`;
  }
  const label = { offer: 'OFFER', interview: 'INTERVIEW', assessment: 'ASSESSMENT',
                  action: 'ACTION NEEDED', ack: 'received', rejected: 'REJECTED' }[f.kind] || f.kind;
  return `<span class="fup ${esc(f.kind)}">${esc(label)}</span>${due}`
       + (f.note ? `<div class="funote" title="${esc(f.note)}">${esc(f.note.slice(0, 88))}${f.note.length > 88 ? '…' : ''}</div>` : '')
       + (f.detail ? `<details class="fudet"><summary>what to do</summary><div>${esc(f.detail)}</div></details>` : '');
}

const page = () => {
  const s = readState();
  const items = Object.values(s.items || {});
  const counts = {};
  for (const st of STATUSES) counts[st] = items.filter(i => i.status === st).length;
  // This lookup MUST be total. 'rejected' and 'duplicate' were both missing, so
  // order[status] came back undefined and the subtraction returned NaN, making
  // the comparator inconsistent - V8 is then free to produce arbitrary order,
  // and it did: the submitted block rendered as two interleaved runs. Any
  // status that reaches state.json but not this map reintroduces the bug, so
  // fall back to a number instead of enumerating statuses and hoping.
  const order = { new: 0, opened: 1, submitted: 2, rejected: 3, skipped: 4, duplicate: 5, dead: 6 };
  const rankOf = st => (st in order ? order[st] : 99);
  // Inside the submitted block, sort by company rank (tiers.js) so the pile
  // reads best-first. User rule (2026-08-02): never give up a big company because
  // a startup merely looked bigger. Everywhere else, newest-first still wins.
  // A row carrying a deadline floats to the top of its status group. This is
  // what replaces the deleted todo banner: the urgent rows are still the first
  // thing you see, but each one is attached to its own application.
  const dueRank = i => (i.followUp && i.followUp.due) ? 0 : 1;
  items.sort((a, b) => (rankOf(a.status) - rankOf(b.status))
    || (dueRank(a) - dueRank(b))
    || ((a.followUp?.due || 'zzzz').localeCompare(b.followUp?.due || 'zzzz'))
    || (a.status === 'submitted' ? classify(a.company).rank - classify(b.company).rank : 0)
    || (b.firstSeen || '').localeCompare(a.firstSeen || '')
    || a.company.localeCompare(b.company));

  // NO top-of-page todo list. User rule (2026-08-02, asked twice): no giant todo
  // on top - everything is tied to the actual application. The first pass only
  // shrank it into a chip bar, which was the same thing smaller, and it
  // duplicated every follow-up that sat on more than one row for the same
  // posting (one appeared three times).
  //
  // Deadlines now live ONLY on their own row, rendered by fuCell(), and the
  // sort below floats rows with a due date to the top of their status group so
  // nothing with a deadline can hide.
  const today = localDate();

  const rows = items.map(i => {
    const done = i.status === 'submitted';
    const t = classify(i.company);
    // Rank is only meaningful once applied - it answers "which offer do I take".
    const sc = t.s || {};
    const breakdown = `return offer ${sc.ret}/10 | career ${sc.car}/10 | brand ${sc.brand}/10`
      + `\ncomp ${sc.comp}/10 | fit to you ${sc.fit}/10 | stability ${sc.stab}/10`
      + `\nweighted score ${(t.score || 0).toFixed(2)} (confidence: ${t.conf})`;
    const rank = done && t.rank < 90
      ? `<span class="rk t${t.tier}" title="${esc(t.name)} &middot; ${esc(t.kind)}\n${esc(t.size)}\n\n${esc(breakdown)}\n\n${esc(t.note)}">#${t.rank}</span>` : '';
    return `
    <tr data-status="${i.status}" data-key="${encodeURIComponent(i.key)}"${i.notes ? ` title="${esc(i.notes)}"` : ''}>
      <td><span class="st ${i.status}">${i.status}</span></td>
      <td class="rkc">${rank}</td>
      <td class="co">${esc(i.company)}${i.confidence === 'unconfirmed' ? `<span class="warn" title="Term not tagged ${esc(candidate.target.label)} - verify before applying">?term</span>` : ''}</td>
      <td>${esc(i.title)}${i.notes ? `<div class="note">${esc(i.notes)}</div>` : ''}</td>
      <td><span class="ats">${i.ats}</span></td>
      <td class="dim">${esc((i.locations || '').slice(0, 42))}</td>
      <td class="dim">${i.firstSeen || ''}</td>
      <td class="dim${done ? ' applied' : ''}">${done || i.status === 'skipped' ? (i.statusChanged || '') : ''}</td>
      <td>${fuCell(i)}</td>
      <td class="act">
        <a class="btn open" href="${esc(i.url)}" target="_blank" rel="noopener">Open</a>
        ${done ? '' : `<button class="btn ok"   data-set="submitted">Done</button>`}
        ${done ? '' : `<button class="btn no"   data-set="skipped">Skip</button>`}
      </td>
    </tr>`;
  }).join('');

  const qa = quickAnswers().map(([k, v]) =>
    `<div class="qa" data-v="${esc(String(v))}"><b>${esc(k)}</b><span>${esc(String(v))}</span></div>`).join('');

  return `<!doctype html><meta charset="utf-8"><title>Application Queue</title>
<style>
:root{--bg:#0e1116;--fg:#e6edf3;--dim:#8b949e;--line:#232a34;--accent:#2f81f7}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 "Segoe UI",system-ui,sans-serif}
header{padding:14px 20px;border-bottom:1px solid var(--line);display:flex;gap:22px;align-items:center;flex-wrap:wrap;position:sticky;top:0;background:var(--bg);z-index:5}
h1{font-size:15px;margin:0;font-weight:650;letter-spacing:.2px}
.pill{padding:3px 10px;border:1px solid var(--line);border-radius:20px;cursor:pointer;font-size:12px;color:var(--dim);user-select:none}
.pill.on{background:var(--accent);border-color:var(--accent);color:#fff}
.meta{margin-left:auto;color:var(--dim);font-size:12px}
table{width:100%;border-collapse:collapse}
th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:var(--dim);padding:9px 10px;border-bottom:1px solid var(--line);font-weight:600}
td{padding:8px 10px;border-bottom:1px solid #171d25;vertical-align:middle}
tr:hover td{background:#131920}
.co{font-weight:600;white-space:nowrap}
.dim{color:var(--dim);font-size:12.5px}
.ats{font-size:11px;padding:2px 7px;border:1px solid var(--line);border-radius:4px;color:var(--dim)}
.st{font-size:11px;padding:2px 8px;border-radius:4px;text-transform:uppercase;letter-spacing:.4px}
.st.new{background:#1f6feb33;color:#79c0ff}.st.opened{background:#9e6a0333;color:#e3b341}
.st.submitted{background:#23863633;color:#3fb950}.st.skipped{background:#8b949e22;color:#8b949e}
.st.dead{background:#f8514922;color:#f85149}
.warn{margin-left:6px;font-size:10px;color:#e3b341;border:1px solid #e3b34155;padding:1px 5px;border-radius:3px}
/* Company rank. Tier drives the colour so the top of the list is visible at a
   glance; hover gives size + the one-line reason. */
.rkc{width:44px;text-align:center}
.rk{font-size:11px;font-weight:700;padding:2px 7px;border-radius:4px;cursor:help}
.rk.t1{background:#8957e533;color:#d2a8ff;border:1px solid #8957e577}
.rk.t2{background:#1f6feb33;color:#79c0ff;border:1px solid #1f6feb77}
.rk.t3{background:#23863633;color:#3fb950;border:1px solid #23863677}
.rk.t4{background:#9e6a0333;color:#e3b341;border:1px solid #9e6a0377}
.rk.t5{background:#8b949e22;color:#8b949e;border:1px solid #8b949e55}
.act{white-space:nowrap;text-align:right}
.btn{display:inline-block;font:inherit;font-size:12px;padding:4px 11px;margin-left:5px;border-radius:5px;border:1px solid var(--line);background:#161b22;color:var(--fg);cursor:pointer;text-decoration:none}
.btn.open{border-color:var(--accent);color:#79c0ff}
.btn.ok:hover{background:#238636;border-color:#238636;color:#fff}
.btn.no:hover{background:#30363d}
aside{position:fixed;right:0;top:0;width:310px;height:100vh;border-left:1px solid var(--line);padding:14px;overflow:auto;background:#0b0f14}
aside h2{font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:var(--dim);margin:0 0 10px}
.qa{padding:6px 8px;border:1px solid var(--line);border-radius:6px;margin-bottom:5px;cursor:pointer}
.qa:hover{border-color:var(--accent)}
.qa b{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.5px;color:var(--dim)}
.qa span{font-size:12px;word-break:break-word}
main{margin-right:322px}
.empty{padding:40px;text-align:center;color:var(--dim)}
.note{font-size:11px;color:var(--dim);margin-top:2px;max-width:520px}
.applied{color:#3fb950;font-weight:600}
.fup{font-size:10px;padding:2px 7px;border-radius:4px;text-transform:uppercase;letter-spacing:.5px;font-weight:600;white-space:nowrap}
.fup.offer{background:#2386363a;color:#3fb950;border:1px solid #3fb95066}
.fup.interview{background:#1f6feb3a;color:#79c0ff;border:1px solid #79c0ff66}
.fup.assessment{background:#9e6a033a;color:#e3b341;border:1px solid #e3b34166}
.fup.action{background:#9e6a033a;color:#e3b341;border:1px solid #e3b34166}
.fup.rejected{background:#f851493a;color:#f85149;border:1px solid #f8514966}
.fup.ack{background:#8b949e1f;color:#8b949e;border:1px solid #8b949e44;text-transform:none;font-weight:500}
.fudue{margin-left:6px;font-size:10px;padding:1px 6px;border-radius:10px;background:#d2992233;color:#e3b341;white-space:nowrap}
.fudue.soon{background:#f8514933;color:#f85149}
.fudet{margin-top:4px}
.fudet summary{font-size:11px;color:#58a6ff;cursor:pointer;user-select:none}
.fudet div{font-size:11.5px;color:var(--fg);white-space:pre-wrap;margin-top:5px;padding:8px 10px;background:#0b0f14;border:1px solid var(--line);border-radius:6px;max-width:430px}
.funote{font-size:11px;color:var(--dim);margin-top:3px;max-width:330px}
.st.rejected{background:#f851493a;color:#f85149}
#toast{position:fixed;bottom:18px;left:18px;background:#238636;color:#fff;padding:8px 14px;border-radius:6px;opacity:0;transition:.2s;font-size:13px}
/* Follow-ups that need the user: assessments, interview scheduling, anything with a deadline. */
.todo{border:1px solid #d29922;border-radius:8px;padding:12px 14px;margin:0 0 16px;background:#d2992212}
.todo h2{margin:0 0 8px;font-size:12px;text-transform:uppercase;letter-spacing:.6px;color:#d29922}
.todo .item{padding:8px 0;border-top:1px solid #d2992233}
.todo .item:first-of-type{border-top:0}
.todo .co{font-weight:600}
.todo .due{font-size:11px;padding:1px 7px;border-radius:10px;background:#d2992233;color:#e3b341;margin-left:8px}
.todo .due.soon{background:#f8514933;color:#f85149}
.todo .what{font-size:13px;margin-top:2px}
.todo a{color:#58a6ff;font-size:12px;word-break:break-all}
.todo .src{font-size:11px;color:var(--dim);margin-top:2px}
</style>
<header>
  <h1>Application Queue</h1>
  ${STATUSES.map(st => `<span class="pill${st === 'new' ? ' on' : ''}" data-f="${st}">${st} <b>${counts[st]}</b></span>`).join('')}
  <span class="pill" data-f="all">all <b>${items.length}</b></span>
  <a class="pill" href="/export.csv" download style="text-decoration:none">export csv</a>
  <span class="meta">last scan ${s.lastRun ? new Date(s.lastRun).toLocaleString() : 'never'} &middot; run #${s.runs || 0}</span>
</header>
<main>
<table>
<thead><tr><th>Status</th><th title="Company rank for career optionality - see tiers.js. Lower is better.">Rank</th><th>Company</th><th>Role</th><th>ATS</th><th>Location</th><th>Seen</th><th>Applied</th><th>Follow-up</th><th></th></tr></thead>
<tbody>${rows || '<tr><td colspan=9 class=empty>Nothing yet - run <code>node scan.js</code></td></tr>'}</tbody>
</table>
</main>
<aside><h2>Click to copy</h2>${qa}</aside>
<div id="toast"></div>
<script>
const toast = m => { const t=document.getElementById('toast'); t.textContent=m; t.style.opacity=1; setTimeout(()=>t.style.opacity=0,1100); };
let filter='new';
const apply=()=>document.querySelectorAll('tbody tr[data-status]').forEach(r=>{
  r.style.display = (filter==='all'||r.dataset.status===filter)?'':'none';
});
document.querySelectorAll('.pill').forEach(p=>p.onclick=()=>{
  document.querySelectorAll('.pill').forEach(x=>x.classList.remove('on'));
  p.classList.add('on'); filter=p.dataset.f; apply();
});
apply();
async function setStatus(key,status){
  await fetch('/status',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key,status})});
  location.reload();
}
document.querySelectorAll('tbody tr').forEach(tr=>{
  const key = tr.dataset.key; if(!key) return;
  tr.querySelector('.open')?.addEventListener('click',()=>{ if(tr.dataset.status==='new') setStatus(key,'opened'); });
  tr.querySelectorAll('button[data-set]').forEach(b=>b.onclick=()=>setStatus(key,b.dataset.set));
});
document.querySelectorAll('.qa').forEach(q=>q.onclick=()=>{
  navigator.clipboard.writeText(q.dataset.v); toast('copied');
});
</script>`;
};

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/status') {
    let b = '';
    req.on('data', c => b += c);
    req.on('end', () => {
      try {
        const { key, status } = JSON.parse(b);
        const s = readState();
        const k = decodeURIComponent(key);
        // A submitted application is a fact about the world - it cannot be undone
        // from the UI. Without this, one stray click on a stale page silently
        // rewrites "submitted" to "skipped" and the record of having applied is
        // gone. Unsetting one is a deliberate edit to state.json.
        if (s.items[k] && s.items[k].status === 'submitted' && status !== 'submitted') {
          res.writeHead(409).end('refused: already submitted');
          return;
        }
        if (s.items[k] && STATUSES.includes(status)) {
          s.items[k].status = status;
          s.items[k].statusChanged = localDate();
          writeState(s);
        }
        res.writeHead(200).end('ok');
      } catch (e) { res.writeHead(400).end(String(e.message)); }
    });
    return;
  }
  if (req.url === '/export.csv') {
    try {
      const items = Object.values(readState().items || {});
      const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const head = ['status', 'appliedOn', 'company', 'title', 'ats', 'locations', 'firstSeen', 'url', 'notes'];
      const body = items
        .sort((a, b) => (b.statusChanged || '').localeCompare(a.statusChanged || ''))
        .map(i => [i.status, ['submitted', 'skipped'].includes(i.status) ? i.statusChanged : '',
                   i.company, i.title, i.ats, i.locations, i.firstSeen, i.url, i.notes].map(q).join(','));
      res.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="applications.csv"'
      }).end([head.join(','), ...body].join('\r\n'));
    } catch (e) { res.writeHead(500).end(String(e.message)); }
    return;
  }
  try {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page());
  } catch (e) {
    res.writeHead(500).end('state.json missing? run: node setup.js, then node scan.js\n\n' + e.message);
  }
}).listen(PORT, '127.0.0.1', () => console.log(`dashboard -> http://localhost:${PORT}`));
