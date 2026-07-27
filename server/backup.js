// Snapshots your cards. Runs automatically when the app starts, and can be
// run by hand with `npm run backup`.
//
// A backup you have to remember is not a backup, so this one asks nothing of
// you. It uses SQLite's online backup, which is safe while the app is running,
// and it copies the uploaded pictures too -- cards without their images are
// only half saved.

import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const KEEP = 30;

/** Prefers iCloud Drive, so backups leave this Mac on their own. */
export function backupRoot() {
  const iCloud = path.join(os.homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
  const base = fs.existsSync(iCloud) ? path.join(iCloud, 'faces-backups') : path.join(os.homedir(), 'faces-backups');
  return base;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function copyDir(from, to) {
  if (!fs.existsSync(from)) return 0;
  fs.mkdirSync(to, { recursive: true });
  let n = 0;
  for (const entry of fs.readdirSync(from)) {
    if (entry.startsWith('.')) continue;
    fs.copyFileSync(path.join(from, entry), path.join(to, entry));
    n++;
  }
  return n;
}

/** Deletes all but the newest `KEEP` snapshots. */
function prune(base) {
  if (!fs.existsSync(base)) return 0;
  const dirs = fs.readdirSync(base)
    .filter((d) => /^\d{4}-\d{2}-\d{2}-\d{4}$/.test(d))
    .sort();
  const stale = dirs.slice(0, Math.max(0, dirs.length - KEEP));
  for (const d of stale) fs.rmSync(path.join(base, d), { recursive: true, force: true });
  return stale.length;
}

export async function backup({ quiet = false } = {}) {
  const dbFile = path.join(root, process.env.FACES_DB || 'faces.db');
  if (!fs.existsSync(dbFile)) return null;

  const base = backupRoot();
  const dest = path.join(base, stamp());

  // Same minute as an existing snapshot -- nothing has meaningfully changed.
  if (fs.existsSync(dest)) return null;
  fs.mkdirSync(dest, { recursive: true });

  const db = new Database(dbFile, { readonly: true });
  try {
    await db.backup(path.join(dest, 'faces.db'));
  } finally {
    db.close();
  }

  const images = copyDir(path.join(root, 'uploads'), path.join(dest, 'uploads'));

  // Count what was saved, straight from the copy, so the number is real.
  const check = new Database(path.join(dest, 'faces.db'), { readonly: true });
  const cards = check.prepare("SELECT COUNT(*) c FROM bills WHERE status = 'active'").get().c;
  const sets = check.prepare('SELECT COUNT(*) c FROM coins').get().c;
  check.close();

  const pruned = prune(base);
  if (!quiet) {
    console.log(`  backed up ${cards} cards in ${sets} sets, ${images} images -> ${dest}` +
      (pruned ? ` (removed ${pruned} old)` : ''));
  }
  return { dest, cards, sets, images };
}

/** Backs up now, then once a day for as long as the app is running. */
export function startBackups() {
  backup({ quiet: true })
    .then((r) => r && console.log(`  💾 ${r.cards} cards backed up to ${r.dest}`))
    .catch((e) => console.error('  backup failed:', e.message));

  const daily = setInterval(() => backup({ quiet: true }).catch(() => {}), 24 * 60 * 60 * 1000);
  daily.unref?.();
}

// Run directly: node server/backup.js
if (process.argv[1] && process.argv[1].endsWith('backup.js')) {
  backup().catch((e) => { console.error(e.message); process.exit(1); });
}
