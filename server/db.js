import Database from 'better-sqlite3';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// Tests set FACES_DB to a throwaway file so they can never touch real cards.
const DB_FILE = process.env.FACES_DB || 'faces.db';
export const dbPath = path.isAbsolute(DB_FILE) ? DB_FILE : path.join(root, DB_FILE);

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  handle    TEXT NOT NULL UNIQUE,
  color     TEXT NOT NULL,
  cash      REAL NOT NULL DEFAULT 10000,
  is_bot    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS coins (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  ticker      TEXT NOT NULL UNIQUE,
  symbol      TEXT NOT NULL DEFAULT '$',
  tagline     TEXT NOT NULL DEFAULT '',
  ink         TEXT NOT NULL DEFAULT '#16181d',
  paper       TEXT NOT NULL DEFAULT '#ffffff',
  supply      REAL NOT NULL,
  creator_id  INTEGER NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS denominations (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  coin_id      INTEGER NOT NULL REFERENCES coins(id) ON DELETE CASCADE,
  value        REAL NOT NULL,
  face_name    TEXT NOT NULL,
  face_bio     TEXT NOT NULL DEFAULT '',
  image_url    TEXT,
  next_serial  INTEGER NOT NULL DEFAULT 1,
  UNIQUE(coin_id, value)
);

CREATE TABLE IF NOT EXISTS balances (
  user_id  INTEGER NOT NULL REFERENCES users(id),
  coin_id  INTEGER NOT NULL REFERENCES coins(id) ON DELETE CASCADE,
  amount   REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, coin_id)
);

CREATE TABLE IF NOT EXISTS bills (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  coin_id        INTEGER NOT NULL REFERENCES coins(id) ON DELETE CASCADE,
  denom_id       INTEGER NOT NULL REFERENCES denominations(id) ON DELETE CASCADE,
  serial         INTEGER NOT NULL,
  is_star        INTEGER NOT NULL DEFAULT 0,
  rarity_tags    TEXT NOT NULL DEFAULT '[]',
  rarity_score   INTEGER NOT NULL DEFAULT 0,
  owner_id       INTEGER REFERENCES users(id),
  status         TEXT NOT NULL DEFAULT 'active',
  minted_at      TEXT NOT NULL DEFAULT (datetime('now')),
  retired_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_bills_owner ON bills(owner_id, status);
CREATE INDEX IF NOT EXISTS idx_bills_denom ON bills(denom_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bills_serial ON bills(denom_id, serial);

-- For sale at a fixed price. Only one open listing per NFT.
CREATE TABLE IF NOT EXISTS listings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  bill_id     INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  seller_id   INTEGER NOT NULL REFERENCES users(id),
  price       REAL NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open',
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_listings_open ON listings(status, bill_id);

-- A standing bid on someone else's NFT. The money is held aside the moment
-- the offer is made, so every open offer is guaranteed to be payable.
CREATE TABLE IF NOT EXISTS offers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  bill_id     INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  buyer_id    INTEGER NOT NULL REFERENCES users(id),
  price       REAL NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open',
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_offers_open ON offers(status, bill_id);

-- A timed sale. The highest bid is held aside; being outbid refunds you at once.
CREATE TABLE IF NOT EXISTS auctions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  bill_id        INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  seller_id      INTEGER NOT NULL REFERENCES users(id),
  start_price    REAL NOT NULL,
  reserve_price  REAL NOT NULL DEFAULT 0,
  ends_at        TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'open',
  winner_id      INTEGER REFERENCES users(id),
  final_price    REAL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  settled_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_auctions_open ON auctions(status, ends_at);

CREATE TABLE IF NOT EXISTS bids (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  auction_id  INTEGER NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
  bidder_id   INTEGER NOT NULL REFERENCES users(id),
  amount      REAL NOT NULL,
  status      TEXT NOT NULL DEFAULT 'held',
  at          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bids_auction ON bids(auction_id, id DESC);

CREATE TABLE IF NOT EXISTS trades (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  bill_id    INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  coin_id    INTEGER NOT NULL REFERENCES coins(id) ON DELETE CASCADE,
  seller_id  INTEGER NOT NULL REFERENCES users(id),
  buyer_id   INTEGER NOT NULL REFERENCES users(id),
  price      REAL NOT NULL,
  kind       TEXT NOT NULL,
  at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_trades_bill ON trades(bill_id, id DESC);

CREATE TABLE IF NOT EXISTS events (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  kind     TEXT NOT NULL,
  user_id  INTEGER REFERENCES users(id),
  coin_id  INTEGER REFERENCES coins(id) ON DELETE CASCADE,
  detail   TEXT NOT NULL DEFAULT '{}',
  at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_events_coin ON events(coin_id, id DESC);
`);

/** Adds a column to an existing database that predates it. */
function addColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
addColumn('coins', 'symbol', "TEXT NOT NULL DEFAULT '$'");
addColumn('users', 'is_bot', 'INTEGER NOT NULL DEFAULT 0');
// NULL means it is live now; a future timestamp means it is a scheduled drop.
addColumn('coins', 'drops_at', 'TEXT');
addColumn('coins', 'kind', "TEXT NOT NULL DEFAULT 'collection'");
// A set is private until its maker publishes it. Nobody -- and no collector
// bot -- can touch it before then.
addColumn('coins', 'published', 'INTEGER NOT NULL DEFAULT 0');

const SEED_USERS = [
  ['byron', '#2f6fed', 0],
  ['ada', '#c2410c', 0],
  ['satoshi', '#7c3aed', 0],
  ['nell', '#0f766e', 0],
  // Bots. They trade on their own -- see server/bots.js.
  ['flipper', '#0891b2', 1],
  ['hodler', '#65a30d', 1],
  ['sniper', '#be123c', 1],
  ['whale', '#7e22ce', 1],
];

const insertUser = db.prepare('INSERT OR IGNORE INTO users (handle, color, is_bot) VALUES (?, ?, ?)');
for (const [handle, color, isBot] of SEED_USERS) insertUser.run(handle, color, isBot);

export function logEvent(kind, userId, coinId, detail = {}) {
  db.prepare('INSERT INTO events (kind, user_id, coin_id, detail) VALUES (?, ?, ?, ?)')
    .run(kind, userId, coinId, JSON.stringify(detail));
}
