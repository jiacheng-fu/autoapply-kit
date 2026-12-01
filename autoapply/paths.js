/* Where everything lives, resolved at runtime instead of hard-coded.
 *
 * Every path is RELATIVE to the repo root and resolved here, so the folder can
 * be cloned anywhere (any drive, any user name, any sync client) and still
 * work. profile.json stores document paths relative to the repo root too: an
 * absolute path (drive letter, home folder, sync-client root) breaks the moment the folder moves, and
 * every resume upload would then fail silently.
 */

const path = require('path');
const fs = require('fs');

// autoapply/ lives one level under the repo root.
const ROOT = path.resolve(__dirname, '..');

const STATE = path.join(__dirname, 'state.json');
const PROFILE = path.join(__dirname, 'profile.json');

// Per-scan record of what each scanner returned. See inbox.js.
const INBOX = path.join(__dirname, 'inbox');
const INBOX_DONE = path.join(INBOX, 'archive');

/** Resolve a stored document path, accepting relative OR legacy absolute. */
function resolveDoc(p) {
  if (!p) return null;
  // An absolute path still works if it exists on this machine, but a relative
  // path is preferred and is what gets written now.
  if (path.isAbsolute(p)) {
    if (fs.existsSync(p)) return p;
    // Absolute path from a different checkout: salvage it by taking everything
    // from the resume/ folder onward and re-rooting it here.
    const m = String(p).replace(/\\/g, '/').match(/\/(resume\/.*)$/i);
    if (m) return path.join(ROOT, m[1]);
    return p;
  }
  return path.join(ROOT, p);
}

/** Machine name, so state.json can record who last wrote it. */
function hostId() {
  return process.env.COMPUTERNAME || process.env.HOSTNAME || require('os').hostname() || 'unknown';
}

module.exports = { ROOT, STATE, PROFILE, INBOX, INBOX_DONE, resolveDoc, hostId };
