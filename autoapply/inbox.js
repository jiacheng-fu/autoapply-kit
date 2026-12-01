/* Append-only record of what each scanner returned.
 *
 * WHY A SEPARATE FOLDER
 * Scanners never write state.json directly. Each scanner run drops its findings
 * here as its own file, and ingest.js folds them into state.json and archives
 * them. Two writers of the same JSON file (two machines through a sync client,
 * or a scheduled scan racing a manual mark.js) do not merge - one version wins
 * and the other is dropped into a "-conflict" copy that nothing reads. A day of
 * applications could vanish and the only symptom would be a queue that looks
 * slightly wrong.
 *
 * THE RULE
 *   state.json has exactly ONE writer at a time.
 *   Scanners drop findings here as separate files.
 *   ingest.js folds them in and archives them.
 *
 * Separate files per run means two writers can never collide on the same file.
 * Ingest is idempotent - re-running it cannot double-add, because the merge is
 * keyed the same way state.json is. scan.js ingests immediately, so the archive
 * mostly serves as a per-scan record of what each source actually returned.
 */

const fs = require('fs');
const path = require('path');
const { INBOX, INBOX_DONE, hostId } = require('./paths.js');

function ensureDirs() {
  for (const d of [INBOX, INBOX_DONE]) if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
}

/** Write one scanner's findings. `stamp` must be supplied by the caller. */
function drop(source, rows, stamp) {
  if (!rows || !rows.length) return null;
  ensureDirs();
  const safe = String(source).replace(/[^a-z0-9._-]/gi, '-');
  const file = path.join(INBOX, `${safe}__${stamp}__${hostId()}.json`);
  fs.writeFileSync(file, JSON.stringify({
    source, host: hostId(), stamp, count: rows.length, rows
  }, null, 2));
  return file;
}

/** Every un-ingested file, oldest first. */
function pending() {
  ensureDirs();
  return fs.readdirSync(INBOX)
    .filter(f => f.endsWith('.json'))
    .map(f => path.join(INBOX, f))
    .sort();
}

function archive(file) {
  ensureDirs();
  fs.renameSync(file, path.join(INBOX_DONE, path.basename(file)));
}

module.exports = { drop, pending, archive, ensureDirs };
