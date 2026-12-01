// funnel.js - the application funnel as a Sankey diagram (the "1,000 applied -> 600 rejected" kind).
//
//   node funnel.js            writes funnel.html (open it in a browser) + funnel-sankeymatic.txt
//
// READ-ONLY on state.json. Sources:
//   state.json          every row and its live status (submitted / rejected / dead)
//   funnel-stages.json  the hand-checked list of applications that got past "applied"
//                       (a test, a screening, a recruiter screen, an interview, an offer).
//                       Gitignored (it is your history). Shape: funnel-stages.example.json.
//                       Missing = nobody has got past "applied" yet; the chart still draws.
//
// Every run also prints the applied rows whose notes mention a test / screen / interview but
// that are in neither list of funnel-stages.json - check each one and add it to the right list.

const fs = require('fs');
const path = require('path');
const { localDate, addDays } = require('./local-date.js');
const candidate = require('./candidate');

const HERE = __dirname;
// AUTOAPPLY_STATE lets a test run read a COPY of state.json; the default is unchanged.
const state = JSON.parse(fs.readFileSync(process.env.AUTOAPPLY_STATE || path.join(HERE, 'state.json'), 'utf8'));
const STAGES_FILE = path.join(HERE, 'funnel-stages.json');
const registry = fs.existsSync(STAGES_FILE)
  ? JSON.parse(fs.readFileSync(STAGES_FILE, 'utf8'))
  : { applications: [], reviewedNoStage: [] };
registry.applications = registry.applications || [];
const FUNNEL_TITLE = candidate.target.label + ' internship funnel';

// ---------------------------------------------------------------------------------------------
// 1. Which rows are applications

// A dead row counts as applied only when its OWN history says it was submitted. Sibling rows
// often mention "X was SUBMITTED MM-DD" in their notes, so a bare "SUBMITTED" is not enough.
const DEAD_BUT_APPLIED = /^SUBMITTED|60-day rule|previous note: SUBMITTED|\| SUBMITTED 20/;

function isApplied(row) {
  if (row.status === 'submitted') {
    return true;
  }
  if (row.status === 'rejected') {
    return true;
  }
  if (row.status === 'dead' && DEAD_BUT_APPLIED.test(row.notes || '')) {
    return true;
  }
  return false;
}

// Several rows can be the same application (an aggregator copy and the company's own URL).
// They share the requisition number in the URL, so merge on that.
function companyWord(row) {
  let name = String(row.company || '').toLowerCase();
  name = name.replace(/^the\s+/, '');
  name = name.replace(/[^a-z0-9 ]/g, '');
  const first = name.split(' ')[0];
  return first;
}

function applicationKey(row) {
  const url = String(row.url || '');
  const tokens = url.match(/(?:JR|REF|REQ|R)?[-_]?\d{5,}[A-Z]?/gi) || [];
  let best = '';
  for (const token of tokens) {
    const digits = token.replace(/\D/g, '');
    if (digits.length > best.replace(/\D/g, '').length) {
      best = token.toUpperCase().replace(/[-_]/g, '');
    }
  }
  if (best === '') {
    const bare = url.split('?')[0].replace(/\/+$/, '').toLowerCase();
    return 'url:' + bare;
  }
  if (best.replace(/\D/g, '').length >= 8) {
    return 'id:' + best;
  }
  return 'id:' + companyWord(row) + ':' + best;
}

const STATUS_RANK = { rejected: 3, submitted: 2, dead: 1 };

const byUrl = {};
for (const entry of registry.applications) {
  byUrl[entry.url] = entry;
}
const reviewedNo = {};
for (const entry of registry.reviewedNoStage || []) {
  reviewedNo[entry.url] = entry;
}

const groups = {};
for (const row of Object.values(state.items)) {
  if (!isApplied(row)) {
    continue;
  }
  const key = applicationKey(row);
  if (!groups[key]) {
    groups[key] = [];
  }
  groups[key].push(row);
}

// One representative row per application: the hand-checked one if any, else the most final status.
const applications = [];
const merged = [];
for (const key of Object.keys(groups)) {
  const rows = groups[key];
  let pick = null;
  for (const row of rows) {
    if (byUrl[row.url]) {
      pick = row;
    }
  }
  if (pick === null) {
    pick = rows[0];
    for (const row of rows) {
      if (STATUS_RANK[row.status] > STATUS_RANK[pick.status]) {
        pick = row;
      }
    }
  }
  applications.push(pick);
  if (rows.length > 1) {
    merged.push(rows);
  }
}

// ---------------------------------------------------------------------------------------------
// 2. The path each application took

const N = {
  applied: 'Applied',
  noResponse: 'No response yet',
  closed: 'Closed, no reply in 60 days',
  rejected: 'Rejected',
  next: 'Got a next step',
  waiting: 'Waiting on them',
};

function pathFor(row) {
  const entry = byUrl[row.url];
  if (!entry) {
    if (row.status === 'rejected') {
      return [N.applied, N.rejected];
    }
    if (row.status === 'dead') {
      return [N.applied, N.closed];
    }
    return [N.applied, N.noResponse];
  }
  const steps = [N.applied, N.next];
  for (const stage of entry.stages) {
    steps.push(stage);
  }
  if (row.status === 'rejected') {
    steps.push(N.rejected);
  } else if (row.status === 'dead') {
    steps.push(N.closed);
  } else if (entry.ifStillOpen === 'Waiting') {
    steps.push(N.waiting);
  } else {
    steps.push(entry.ifStillOpen);
  }
  return steps;
}

const paths = [];
for (const row of applications) {
  paths.push({ row: row, steps: pathFor(row) });
}

// Registry entries that no longer match any applied row (url changed, row merged away).
const seenUrls = {};
for (const row of applications) {
  seenUrls[row.url] = true;
}
const orphanEntries = [];
for (const entry of registry.applications) {
  if (!seenUrls[entry.url]) {
    orphanEntries.push(entry);
  }
}

// ---------------------------------------------------------------------------------------------
// 3. The guard: applied rows that mention a next step but were never reviewed

const SIGNAL = /HackerRank|CodeSignal|HireVue|Knockri|Codility|\bSHL\b|gate\.aon|Strengths?-?[Bb]ased Assessment|proctored (test|exam)|test cent(er|re)|online assessment|coding assessment|coding challenge|ASSESSMENT INVITE|Chakra|OA DONE|OA invite|screening (invite|DONE|process)|Screen Invitation|recruiter screen|phone screen|AI call|screen DONE|SCREEN FINISHED|interview (is )?confirmed|INTERVIEW (INVITE|DONE|SCHEDULED)|onsite interview|superday|Virtual Interview|passed the initial screening|Initial prescreen'|assessment expir|ASSESSMENT COMPLETED/i;
const OFFER_SIGNAL = /OFFER (ACCEPTED|RECEIVED|EXTENDED|LETTER)|WRITTEN OFFER|offer letter/;

const unreviewed = [];
for (const row of applications) {
  if (byUrl[row.url] || reviewedNo[row.url]) {
    continue;
  }
  const text = (row.notes || '') + ' ' + ((row.followUp && row.followUp.note) || '');
  let match = text.match(SIGNAL);
  if (!match) {
    match = text.match(OFFER_SIGNAL);
  }
  if (match) {
    unreviewed.push({ row: row, word: match[0] });
  }
}

// ---------------------------------------------------------------------------------------------
// 4. Nodes and links

function buildGraph(pathList, rootName) {
  const nodes = {};
  const links = {};
  for (const p of pathList) {
    let steps = p.steps;
    const at = steps.indexOf(rootName);
    if (at < 0) {
      continue;
    }
    steps = steps.slice(at);
    for (let i = 0; i < steps.length; i++) {
      const name = steps[i];
      if (!nodes[name]) {
        nodes[name] = { name: name, members: [], inSum: 0, outSum: 0 };
      }
      nodes[name].members.push(p.row);
      if (i + 1 < steps.length) {
        const key = steps[i] + '\u0000' + steps[i + 1];
        if (!links[key]) {
          links[key] = { source: steps[i], target: steps[i + 1], value: 0, members: [] };
        }
        links[key].value = links[key].value + 1;
        links[key].members.push(p.row);
      }
    }
  }
  const linkList = Object.values(links);
  for (const link of linkList) {
    nodes[link.source].outSum = nodes[link.source].outSum + link.value;
    nodes[link.target].inSum = nodes[link.target].inSum + link.value;
  }
  for (const node of Object.values(nodes)) {
    node.value = Math.max(node.inSum, node.outSum);
  }
  return { nodes: nodes, links: linkList };
}

// ---------------------------------------------------------------------------------------------
// 5. Colors: forward stages share one blue ramp (darker = further), outcomes use fixed meanings.

const COLOR = {
  'Applied': '#52514e',
  'No response yet': '#9a9993',
  'Closed, no reply in 60 days': '#6b6a65',
  'Rejected': '#d03b3b',
  'Got a next step': '#6da7ec',
  'Screening questionnaire': '#5598e7',
  'Assessment': '#3987e5',
  'Recruiter screen': '#2a78d6',
  'Passed screening': '#256abf',
  'Interview': '#1c5cab',
  'Offer': '#184f95',
  'Accepted': '#0ca30c',
  'Waiting on them': '#86b6ef',
  'Test not taken yet': '#fab219',
  'Not completed': '#ec835a',
};

// Vertical order inside a column (top to bottom); keeps the bands from crossing.
const ORDER = [
  'Applied', 'Closed, no reply in 60 days', 'No response yet', 'Got a next step', 'Rejected',
  'Screening questionnaire', 'Assessment', 'Recruiter screen', 'Passed screening', 'Interview',
  'Offer', 'Accepted', 'Waiting on them', 'Test not taken yet', 'Not completed',
];

// ---------------------------------------------------------------------------------------------
// 6. Layout (columns by longest path, heights by count) and SVG

function layout(graph, rootName, width, height) {
  const nodes = graph.nodes;
  const links = graph.links;
  const NODE_W = 12;
  const GAP = 14;
  const LABEL_ROOM = 190;

  // Column = longest path from the root.
  for (const node of Object.values(nodes)) {
    node.col = 0;
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const link of links) {
      const wanted = nodes[link.source].col + 1;
      if (nodes[link.target].col < wanted) {
        nodes[link.target].col = wanted;
        changed = true;
      }
    }
  }
  let lastCol = 0;
  for (const node of Object.values(nodes)) {
    if (node.col > lastCol) {
      lastCol = node.col;
    }
  }
  const columns = [];
  for (let c = 0; c <= lastCol; c++) {
    columns.push([]);
  }
  for (const node of Object.values(nodes)) {
    columns[node.col].push(node);
  }
  for (const column of columns) {
    column.sort(function (a, b) {
      return ORDER.indexOf(a.name) - ORDER.indexOf(b.name);
    });
  }

  // One pixels-per-application scale for the whole chart, set by the fullest column.
  let scale = Infinity;
  for (const column of columns) {
    let total = 0;
    for (const node of column) {
      total = total + node.value;
    }
    let small = 0;
    for (const node of column) {
      if (node.value < 40) {
        small = small + 1;
      }
    }
    const room = height - GAP * (column.length - 1) - 30 * small;
    const s = room / total;
    if (s < scale) {
      scale = s;
    }
  }

  const step = (width - NODE_W - LABEL_ROOM) / Math.max(lastCol, 1);
  const LABEL_SLOT = 30;

  function slot(node) {
    return Math.max(node.h, LABEL_SLOT);
  }

  // Start: stack each column top-down in ORDER.
  for (const column of columns) {
    let y = 0;
    for (const node of column) {
      node.x = node.col * step;
      node.h = node.value * scale;
      node.y = y;
      y = y + slot(node) + GAP;
    }
  }

  // No two nodes in a column overlap; nothing leaves the drawing area.
  function resolveCollisions(column) {
    column.sort(function (a, b) { return a.y - b.y; });
    let y = 0;
    for (const node of column) {
      if (node.y < y) {
        node.y = y;
      }
      y = node.y + slot(node) + GAP;
    }
    let bottom = height;
    for (let i = column.length - 1; i >= 0; i--) {
      const node = column[i];
      if (node.y + slot(node) > bottom) {
        node.y = bottom - slot(node);
      }
      bottom = node.y - GAP;
    }
  }

  // Weighted centre of the nodes on the other end of a node's links.
  function pull(node, useSources) {
    let sum = 0;
    let weight = 0;
    for (const link of links) {
      let other = null;
      if (useSources && link.target === node.name) {
        other = nodes[link.source];
      }
      if (!useSources && link.source === node.name) {
        other = nodes[link.target];
      }
      if (other !== null) {
        sum = sum + (other.y + other.h / 2) * link.value;
        weight = weight + link.value;
      }
    }
    if (weight === 0) {
      return null;
    }
    return sum / weight;
  }

  // Relaxation (the d3-sankey method): nudge each node toward its neighbours, alternating
  // left-to-right and right-to-left passes with a shrinking step, resolving overlaps each time.
  for (let iter = 0; iter < 48; iter++) {
    const alpha = Math.pow(0.97, iter);
    for (let c = 1; c < columns.length; c++) {
      for (const node of columns[c]) {
        const centre = pull(node, true);
        if (centre !== null) {
          node.y = node.y + (centre - node.h / 2 - node.y) * alpha;
        }
      }
      resolveCollisions(columns[c]);
    }
    for (let c = columns.length - 2; c >= 0; c--) {
      for (const node of columns[c]) {
        const centre = pull(node, false);
        if (centre !== null && c > 0) {
          node.y = node.y + (centre - node.h / 2 - node.y) * alpha;
        }
      }
      resolveCollisions(columns[c]);
    }
  }

  // Stack links on each node: outgoing ordered by target position, incoming by source position.
  for (const node of Object.values(nodes)) {
    const outs = links.filter(function (l) { return l.source === node.name; });
    outs.sort(function (a, b) { return nodes[a.target].y - nodes[b.target].y; });
    let sy = node.y;
    for (const link of outs) {
      link.sy = sy;
      link.w = link.value * scale;
      sy = sy + link.w;
    }
    const ins = links.filter(function (l) { return l.target === node.name; });
    ins.sort(function (a, b) { return nodes[a.source].y - nodes[b.source].y; });
    let ty = node.y;
    for (const link of ins) {
      link.ty = ty;
      ty = ty + link.value * scale;
    }
  }
  return { nodes: nodes, links: links, NODE_W: NODE_W, width: width, height: height, lastCol: lastCol };
}

function esc(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function memberList(rows) {
  const lines = [];
  for (const row of rows) {
    lines.push(String(row.company || '').replace(/\s+/g, ' ') + ' - ' + String(row.title || '').replace(/\s+/g, ' ').slice(0, 70));
  }
  lines.sort();
  return lines;
}

const tips = [];
function tipId(title, rows, maxList) {
  const id = tips.length;
  let list = [];
  if (rows.length <= maxList) {
    list = memberList(rows);
  }
  tips.push({ title: title, list: list });
  return id;
}

function svgFor(lay, idPrefix) {
  const MIN = 2;
  const parts = [];
  const nodes = lay.nodes;
  parts.push('<svg viewBox="-4 -8 ' + (lay.width + 8) + ' ' + (lay.height + 24) + '" role="img" aria-labelledby="' + idPrefix + '-t" class="sankey">');
  for (const link of lay.links) {
    const src = nodes[link.source];
    const dst = nodes[link.target];
    const x0 = src.x + lay.NODE_W;
    const x1 = dst.x;
    const xm = (x0 + x1) / 2;
    const w = Math.max(link.w, 1.2);
    const p = 'M' + x0 + ',' + link.sy + ' C' + xm + ',' + link.sy + ' ' + xm + ',' + link.ty + ' ' + x1 + ',' + link.ty +
      ' L' + x1 + ',' + (link.ty + w) + ' C' + xm + ',' + (link.ty + w) + ' ' + xm + ',' + (link.sy + w) + ' ' + x0 + ',' + (link.sy + w) + ' Z';
    const tid = tipId(link.source + ' → ' + link.target + ': ' + link.value, link.members, 40);
    parts.push('<path class="lk" d="' + p + '" fill="' + COLOR[link.target] + '" data-tip="' + tid + '"/>');
  }
  for (const node of Object.values(nodes)) {
    const h = Math.max(node.h, MIN);
    const tid = tipId(node.name + ': ' + node.value, node.members, 40);
    parts.push('<rect class="nd" x="' + node.x + '" y="' + node.y + '" width="' + lay.NODE_W + '" height="' + h + '" rx="2" fill="' + COLOR[node.name] + '" data-tip="' + tid + '"/>');
    const lx = node.x + lay.NODE_W + 6;
    const cy = node.y + h / 2;
    parts.push('<g class="lb" data-tip="' + tid + '"><text x="' + lx + '" y="' + (cy - 2) + '" class="num">' + node.value + '</text>' +
      '<text x="' + lx + '" y="' + (cy + 11) + '" class="name">' + esc(node.name) + '</text></g>');
  }
  parts.push('</svg>');
  return parts.join('\n');
}

// ---------------------------------------------------------------------------------------------
// 7. Page

const today = localDate();
const full = buildGraph(paths, N.applied);
const zoom = buildGraph(paths, N.next);
const fullLay = layout(full, N.applied, 1100, 640);
const zoomLay = layout(zoom, N.next, 1100, 420);

function count(graph, name) {
  if (graph.nodes[name]) {
    return graph.nodes[name].value;
  }
  return 0;
}
const total = count(full, N.applied);
const nextCount = count(full, N.next);
const pct = (100 * nextCount / total).toFixed(1);

// How much of "No response yet" is simply too new to have heard back.
const twoWeeksAgo = addDays(today, -14);
let recentSilent = 0;
for (const p of paths) {
  const last = p.steps[p.steps.length - 1];
  if (last === N.noResponse && String(p.row.statusChanged || '') >= twoWeeksAgo) {
    recentSilent = recentSilent + 1;
  }
}

const fullSvg = svgFor(fullLay, 'full');
const zoomSvg = svgFor(zoomLay, 'zoom');

const STAGE_RANK = ['Offer', 'Interview', 'Recruiter screen', 'Passed screening', 'Assessment', 'Screening questionnaire'];
function furthest(steps) {
  for (let i = 0; i < STAGE_RANK.length; i++) {
    if (steps.indexOf(STAGE_RANK[i]) >= 0) {
      return i;
    }
  }
  return 99;
}
const nextRows = paths.filter(function (p) { return byUrl[p.row.url]; });
nextRows.sort(function (a, b) {
  const d = furthest(a.steps) - furthest(b.steps);
  if (d !== 0) {
    return d;
  }
  return String(a.row.company).localeCompare(String(b.row.company));
});
const tableRows = [];
for (const p of nextRows) {
  const entry = byUrl[p.row.url];
  const route = p.steps.slice(2).join(' → ');
  tableRows.push('<tr><td>' + esc(p.row.company) + '</td><td>' + esc(p.row.title) + '</td><td>' + esc(route) + '</td><td class="ev">' + esc(entry.evidence) + '</td></tr>');
}

const nodeRows = [];
for (const node of Object.values(full.nodes).sort(function (a, b) { return ORDER.indexOf(a.name) - ORDER.indexOf(b.name); })) {
  nodeRows.push('<tr><td><span class="sw" style="background:' + COLOR[node.name] + '"></span>' + esc(node.name) + '</td><td class="r">' + node.value + '</td></tr>');
}

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${FUNNEL_TITLE}</title>
<style>
.viz-root {
  color-scheme: light;
  --surface: #fcfcfb; --plane: #f9f9f7; --ink: #0b0b0b; --ink2: #52514e; --muted: #898781;
  --hair: #e1e0d9; --ring: rgba(11,11,11,0.10); --link-op: 0.38;
}
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .viz-root {
    color-scheme: dark;
    --surface: #1a1a19; --plane: #0d0d0d; --ink: #f0efec; --ink2: #c3c2b7; --muted: #898781;
    --hair: #2c2c2a; --ring: rgba(255,255,255,0.10); --link-op: 0.5;
  }
}
:root[data-theme="dark"] .viz-root {
  color-scheme: dark;
  --surface: #1a1a19; --plane: #0d0d0d; --ink: #f0efec; --ink2: #c3c2b7; --muted: #898781;
  --hair: #2c2c2a; --ring: rgba(255,255,255,0.10); --link-op: 0.5;
}
* { box-sizing: border-box; }
body { margin: 0; }
.viz-root { background: var(--plane); color: var(--ink); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; min-height: 100vh; padding: 28px 20px 48px; }
main { max-width: 1160px; margin: 0 auto; }
h1 { font-size: 22px; margin: 0 0 4px; font-weight: 650; }
h2 { font-size: 16px; margin: 0 0 2px; font-weight: 620; }
.sub { color: var(--ink2); margin: 0 0 18px; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin: 0 0 18px; }
.tile { background: var(--surface); border: 1px solid var(--ring); border-radius: 10px; padding: 12px 14px; }
.tile .v { font-size: 26px; font-weight: 650; font-variant-numeric: tabular-nums; }
.tile .k { color: var(--ink2); font-size: 13px; }
.card { background: var(--surface); border: 1px solid var(--ring); border-radius: 12px; padding: 16px 16px 8px; margin: 0 0 18px; }
.card p.note { color: var(--ink2); margin: 0 0 8px; font-size: 13px; }
svg.sankey { width: 100%; height: auto; display: block; overflow: visible; }
svg .lk { opacity: var(--link-op); transition: opacity .12s; cursor: default; }
svg .lk:hover, svg .lk.on { opacity: 0.85; }
svg .nd { stroke: var(--surface); stroke-width: 1; cursor: default; }
svg .lb { cursor: default; }
svg text { paint-order: stroke; stroke: var(--surface); stroke-width: 3px; stroke-linejoin: round; }
svg text.num { font-size: 14px; font-weight: 650; fill: var(--ink); font-variant-numeric: tabular-nums; }
svg text.name { font-size: 11.5px; fill: var(--ink2); }
#tip { position: fixed; pointer-events: none; background: var(--surface); color: var(--ink); border: 1px solid var(--ring);
  border-radius: 8px; padding: 8px 10px; font-size: 12.5px; max-width: 420px; box-shadow: 0 6px 24px rgba(0,0,0,.18); display: none; z-index: 5; }
#tip b { display: block; margin-bottom: 4px; }
#tip ul { margin: 0; padding-left: 16px; color: var(--ink2); }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--hair); vertical-align: top; }
th { color: var(--ink2); font-weight: 600; }
td.r { text-align: right; font-variant-numeric: tabular-nums; }
td.ev { color: var(--ink2); }
.sw { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 8px; vertical-align: -1px; }
details { margin: 0 0 14px; }
summary { cursor: pointer; font-weight: 600; margin: 0 0 8px; }
.foot { color: var(--muted); font-size: 12px; }
</style>
</head>
<body>
<div class="viz-root">
<main>
<h1>${FUNNEL_TITLE}</h1>
<p class="sub">Every application in the tracker, as of ${today}. Hover any band or bar for the companies in it.</p>

<div class="tiles">
  <div class="tile"><div class="v">${total}</div><div class="k">applications</div></div>
  <div class="tile"><div class="v">${nextCount}</div><div class="k">got a next step (${pct}%)</div></div>
  <div class="tile"><div class="v">${count(full, N.rejected)}</div><div class="k">rejected</div></div>
  <div class="tile"><div class="v">${count(full, N.noResponse)}</div><div class="k">no response yet (${recentSilent} sent in the last 14 days)</div></div>
  <div class="tile"><div class="v">${count(full, 'Accepted')}</div><div class="k">offer accepted</div></div>
</div>

<section class="card">
  <h2 id="full-t">Everything</h2>
  <p class="note">Band width = number of applications.</p>
  ${fullSvg}
</section>

<section class="card">
  <h2 id="zoom-t">Zoomed in: the ${nextCount} that got a next step</h2>
  <p class="note">The same data starting at "Got a next step", drawn bigger so the small stages are readable.</p>
  ${zoomSvg}
</section>

<details open>
<summary>Counts</summary>
<table><thead><tr><th>Stage</th><th class="r">Applications</th></tr></thead><tbody>
${nodeRows.join('\n')}
</tbody></table>
</details>

<details>
<summary>The ${nextCount} applications that got a next step</summary>
<table><thead><tr><th>Company</th><th>Role</th><th>Path</th><th>Evidence</th></tr></thead><tbody>
${tableRows.join('\n')}
</tbody></table>
</details>

<p class="foot">Applications = rows with status submitted or rejected, plus ones closed after 60 days of silence; copies of the same requisition are merged.
"Got a next step" = a company-sent test, screening questionnaire, recruiter screen, interview or offer, each checked by hand against the row's notes.
Generated by autoapply/funnel.js.</p>
</main>
<div id="tip"></div>
</div>
<script>
const TIPS = ${JSON.stringify(tips)};
const tip = document.getElementById('tip');
function show(e) {
  const el = e.target.closest('[data-tip]');
  if (!el) { tip.style.display = 'none'; return; }
  const t = TIPS[Number(el.getAttribute('data-tip'))];
  let html = '<b></b>';
  tip.innerHTML = html;
  tip.querySelector('b').textContent = t.title;
  if (t.list.length) {
    const ul = document.createElement('ul');
    for (const line of t.list) { const li = document.createElement('li'); li.textContent = line; ul.appendChild(li); }
    tip.appendChild(ul);
  }
  tip.style.display = 'block';
  const pad = 14;
  let x = e.clientX + pad;
  let y = e.clientY + pad;
  const r = tip.getBoundingClientRect();
  if (x + r.width > window.innerWidth - 8) { x = e.clientX - r.width - pad; }
  if (y + r.height > window.innerHeight - 8) { y = Math.max(8, window.innerHeight - r.height - 8); }
  tip.style.left = x + 'px';
  tip.style.top = y + 'px';
}
document.addEventListener('mousemove', show);
document.addEventListener('mouseleave', function () { tip.style.display = 'none'; });
</script>
</body>
</html>
`;

fs.writeFileSync(path.join(HERE, 'funnel.html'), html);

// SankeyMATIC input (paste into sankeymatic.com/build for the look in the screenshots people post).
const smLines = ['// ' + FUNNEL_TITLE + ', ' + today + ' - generated by autoapply/funnel.js'];
for (const link of full.links) {
  smLines.push(link.source + ' [' + link.value + '] ' + link.target);
}
smLines.push('');
for (const name of Object.keys(full.nodes)) {
  smLines.push(':' + name + ' ' + COLOR[name]);
}
fs.writeFileSync(path.join(HERE, 'funnel-sankeymatic.txt'), smLines.join('\n') + '\n');

// ---------------------------------------------------------------------------------------------
// 8. Report

console.log('Applications: ' + total + ' (' + merged.length + ' requisitions had more than one row, merged)');
for (const node of Object.values(full.nodes).sort(function (a, b) { return ORDER.indexOf(a.name) - ORDER.indexOf(b.name); })) {
  console.log('  ' + String(node.value).padStart(4) + '  ' + node.name);
}
console.log('Wrote funnel.html and funnel-sankeymatic.txt');
if (orphanEntries.length > 0) {
  console.log('\nfunnel-stages.json entries with NO applied row (url changed?) - fix them:');
  for (const entry of orphanEntries) {
    console.log('  ' + entry.company + ' | ' + entry.title + ' | ' + entry.url);
  }
}
if (unreviewed.length > 0) {
  console.log('\nCHECK THESE ' + unreviewed.length + ' rows: notes mention a next step, but they are not in funnel-stages.json.');
  console.log('Add each to "applications" (it advanced) or "reviewedNoStage" (it did not, with a reason):');
  for (const u of unreviewed) {
    console.log('  [' + u.row.status + '] ' + u.row.company + ' | ' + String(u.row.title).slice(0, 60) + '  (matched "' + u.word + '")  ' + u.row.url);
  }
}
if (process.argv.includes('--merged')) {
  console.log('\nMerged requisitions:');
  for (const rows of merged) {
    const names = [];
    for (const row of rows) {
      names.push('[' + row.status + '] ' + row.company + ' | ' + String(row.title).slice(0, 50));
    }
    console.log('  ' + names.join('  ||  '));
  }
}
