#!/usr/bin/env node
// cred-relay.js - local-only credential relay for Playwright sign-ins (added 2026-11-16).
//
// WHY: browser_run_code_unsafe ECHOES the code it runs (file contents included) into the
// session transcript, so a sign-in script with the password inside it shows the password on
// screen. That happened once (2026-11-16). With this relay the code only carries a cred id + a
// random token; the password travels localhost -> Playwright only.
//
// USE:  node cred-relay.js            (run in the background; prints a one-session token)
//       then in the page:  window.__CRED = { id: '<creds.js id>', token: '<token>' }
//       and run .playwright-mcp/wd-signin-relay.js  (Workday sign-in that never returns the secret;
//       built from fillers/ by `node fillers/build.js`)
// Binds 127.0.0.1 only, refuses requests without the token, exits by itself after 4 hours.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const TOKEN = crypto.randomBytes(12).toString('hex');
const PORT = Number(process.env.CRED_RELAY_PORT || 47123);
const STORE = path.join(__dirname, 'credentials.json');
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.searchParams.get('t') !== TOKEN) { res.writeHead(403); return res.end('no'); }
  const id = u.pathname.replace(/^\/c\//, '');
  // A missing or unreadable store must answer, not crash the relay mid-session.
  let raw;
  try { raw = JSON.parse(fs.readFileSync(STORE, 'utf8')); }
  catch (e) { res.writeHead(500); return res.end(JSON.stringify({ error: 'credentials.json unreadable - run creds.js add first' })); }
  const acc = raw.accounts;
  const list = Array.isArray(acc) ? acc : Object.entries(acc || {}).map(([k, v]) => Object.assign({ id: k }, v));
  const c = list.find(e => e && e.id === id);
  if (!c || !c.password) { res.writeHead(404); return res.end('{}'); }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ email: c.email, password: c.password }));
}).listen(PORT, '127.0.0.1', () => console.log('cred relay on 127.0.0.1:' + PORT + ' token=' + TOKEN));
setTimeout(() => process.exit(0), 4 * 3600 * 1000);
