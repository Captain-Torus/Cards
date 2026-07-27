// The Ledger.
//
// Every rule of the economy lives here. No Express, no React -- just the
// mint. If this project ever moves to a real blockchain, this file is
// exactly what becomes the smart contract.
//
// One invariant governs everything:
//
//     unwrapped tokens + face value of all active bills == total supply
//
// Value is never created or destroyed; it only moves between "loose in your
// balance" and "locked inside a bill". Every operation asserts this before
// it commits, so a bug can't silently print money.

import { db, logEvent } from './db.js';
import { gradeSerial, rollStar, rarityScore } from './rarity.js';
import { openListingFor, openAuctionFor, clearMarketFor, listBill } from './market.js';

class LedgerError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LedgerError';
    this.userFacing = true;
  }
}

const EPSILON = 1e-9;

// ---------------------------------------------------------------------------
// Invariant
// ---------------------------------------------------------------------------

export function auditCoin(coinId) {
  const coin = db.prepare('SELECT * FROM coins WHERE id = ?').get(coinId);
  if (!coin) throw new LedgerError('No such coin.');

  const loose = db.prepare('SELECT COALESCE(SUM(amount), 0) t FROM balances WHERE coin_id = ?')
    .get(coinId).t;
  const locked = db.prepare(`
    SELECT COALESCE(SUM(d.value), 0) t
    FROM bills b JOIN denominations d ON d.id = b.denom_id
    WHERE b.coin_id = ? AND b.status = 'active'
  `).get(coinId).t;

  return { supply: coin.supply, loose, locked, total: loose + locked, balanced: Math.abs(loose + locked - coin.supply) < EPSILON };
}

function assertBalanced(coinId) {
  const a = auditCoin(coinId);
  if (!a.balanced) {
    throw new LedgerError(
      `Ledger imbalance on coin ${coinId}: ${a.loose} loose + ${a.locked} locked = ${a.total}, expected ${a.supply}. Transaction rolled back.`
    );
  }
}

// ---------------------------------------------------------------------------
// Balances
// ---------------------------------------------------------------------------

export function getBalance(userId, coinId) {
  const row = db.prepare('SELECT amount FROM balances WHERE user_id = ? AND coin_id = ?')
    .get(userId, coinId);
  return row ? row.amount : 0;
}

function credit(userId, coinId, amount) {
  db.prepare(`
    INSERT INTO balances (user_id, coin_id, amount) VALUES (?, ?, ?)
    ON CONFLICT(user_id, coin_id) DO UPDATE SET amount = amount + excluded.amount
  `).run(userId, coinId, amount);
}

function debit(userId, coinId, amount) {
  const have = getBalance(userId, coinId);
  if (have + EPSILON < amount) {
    throw new LedgerError(`Not enough tokens: you have ${have}, need ${amount}.`);
  }
  db.prepare('UPDATE balances SET amount = amount - ? WHERE user_id = ? AND coin_id = ?')
    .run(amount, userId, coinId);
}

// ---------------------------------------------------------------------------
// Minting bills
// ---------------------------------------------------------------------------

function issueBill(userId, denom) {
  // Read the counter fresh every time. Minting several bills in one call
  // reuses the same `denom` object, so trusting its next_serial would hand
  // every bill in the batch the same serial number.
  const serial = db.prepare('SELECT next_serial FROM denominations WHERE id = ?').get(denom.id).next_serial;
  db.prepare('UPDATE denominations SET next_serial = next_serial + 1 WHERE id = ?').run(denom.id);

  const isStar = rollStar();
  const tags = gradeSerial(serial, isStar);

  const id = db.prepare(`
    INSERT INTO bills (coin_id, denom_id, serial, is_star, rarity_tags, rarity_score, owner_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(denom.coin_id, denom.id, serial, isStar ? 1 : 0, JSON.stringify(tags), rarityScore(tags), userId)
    .lastInsertRowid;

  return { id, serial, isStar, tags };
}

function retireBill(bill) {
  // Offers can't outlive the thing they were for -- hand that money back.
  clearMarketFor(bill.id);
  db.prepare(`UPDATE bills SET status = 'retired', owner_id = NULL, retired_at = datetime('now') WHERE id = ?`)
    .run(bill.id);
}

function loadDenom(coinId, value) {
  const d = db.prepare('SELECT * FROM denominations WHERE coin_id = ? AND value = ?').get(coinId, value);
  if (!d) throw new LedgerError(`This set has no ${value} card.`);
  return d;
}

function loadOwnedBill(userId, billId) {
  const bill = db.prepare(`
    SELECT b.*, d.value, d.face_name FROM bills b
    JOIN denominations d ON d.id = b.denom_id
    WHERE b.id = ?
  `).get(billId);
  if (!bill) throw new LedgerError('No such card.');
  if (bill.status !== 'active') throw new LedgerError('That card has already been traded in.');
  if (bill.owner_id !== userId) throw new LedgerError("That card isn't yours.");
  if (openListingFor(billId)) {
    throw new LedgerError('That card is up for trade. Take it down first.');
  }
  if (openAuctionFor(billId)) {
    throw new LedgerError('That card is at auction. Wait for it to finish.');
  }
  return bill;
}

// ---------------------------------------------------------------------------
// Launching a coin
// ---------------------------------------------------------------------------

export const launchCoin = db.transaction((creatorId, spec) => {
  const { name, ticker, symbol = '$', tagline = '', ink, paper, denominations,
          dropsAt = null, kind = 'collection' } = spec;

  if (!name?.trim()) throw new LedgerError('Your set needs a name.');
  if (!/^[A-Z0-9]{2,8}$/.test(ticker || '')) {
    throw new LedgerError('Ticker must be 2-8 characters, A-Z and 0-9 only.');
  }
  if (!denominations?.length) throw new LedgerError('Add at least one card.');

  const values = denominations.map((d) => Number(d.value));
  if (values.some((v) => !(v > 0))) throw new LedgerError('Every card needs a price above zero.');
  if (new Set(values).size !== values.length) {
    throw new LedgerError('Two cards have the same price. Each one needs its own.');
  }
  for (const d of denominations) {
    if (!d.faceName?.trim()) throw new LedgerError(`The ${d.value} card needs a name.`);
  }

  // The supply is exactly what the pieces are worth, and all of it is turned
  // into pieces below -- so there is no minting step and nothing left over.
  const supply = values.reduce((t, v) => t + v, 0);

  const existing = db.prepare('SELECT 1 FROM coins WHERE ticker = ?').get(ticker);
  if (existing) throw new LedgerError(`Ticker ${ticker} is already taken.`);

  const cleanSymbol = String(symbol).trim().slice(0, 3) || '$';

  // A drop time in the future keeps the whole collection untradeable until then.
  let dropTime = null;
  if (dropsAt) {
    const parsed = new Date(dropsAt);
    if (Number.isNaN(parsed.getTime())) throw new LedgerError("That drop time doesn't make sense.");
    dropTime = parsed.toISOString().slice(0, 19).replace('T', ' ');
  }

  const coinId = db.prepare(`
    INSERT INTO coins (name, ticker, symbol, tagline, ink, paper, supply, creator_id, drops_at, kind)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(name.trim(), ticker, cleanSymbol, tagline.trim(), ink, paper, supply, creatorId, dropTime,
         kind === 'single' ? 'single' : 'collection').lastInsertRowid;

  const insertDenom = db.prepare(`
    INSERT INTO denominations (coin_id, value, face_name, face_bio, image_url)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const d of denominations) {
    insertDenom.run(coinId, Number(d.value), d.faceName.trim(), (d.faceBio || '').trim(), d.imageUrl || null);
  }

  credit(creatorId, coinId, supply);

  // Every piece exists the moment the collection does, owned by its creator.
  const pieces = [];
  for (const denom of db.prepare('SELECT * FROM denominations WHERE coin_id = ? ORDER BY value').all(coinId)) {
    debit(creatorId, coinId, denom.value);
    pieces.push(issueBill(creatorId, denom));
  }

  logEvent('launch', creatorId, coinId, { name, ticker, pieces: values.length, denominations: values });
  assertBalanced(coinId);
  return coinId;
});

/** Wrap loose tokens into bills: `count` notes of denomination `value`. */
export const mintBills = db.transaction((userId, coinId, value, count = 1) => {
  if (!Number.isInteger(count) || count < 1 || count > 50) {
    throw new LedgerError('You can mint between 1 and 50 at a time.');
  }
  const denom = loadDenom(coinId, value);
  debit(userId, coinId, value * count);

  const minted = [];
  for (let i = 0; i < count; i++) minted.push(issueBill(userId, denom));

  logEvent('mint', userId, coinId, { value, count, serials: minted.map((m) => m.serial) });
  assertBalanced(coinId);
  return minted;
});

/** Burn a bill and take back its face value as loose tokens. */
export const redeemBill = db.transaction((userId, billId) => {
  const bill = loadOwnedBill(userId, billId);
  retireBill(bill);
  credit(userId, bill.coin_id, bill.value);

  logEvent('redeem', userId, bill.coin_id, { value: bill.value, serial: bill.serial });
  assertBalanced(bill.coin_id);
  return { value: bill.value, serial: bill.serial };
});

/** Break one bill into several smaller ones. A $20 into four $5s. */
export const makeChange = db.transaction((userId, billId, targetValue) => {
  const bill = loadOwnedBill(userId, billId);
  const target = loadDenom(bill.coin_id, targetValue);

  if (target.value >= bill.value) {
    throw new LedgerError('The pieces have to be smaller than what you are splitting.');
  }
  const count = bill.value / target.value;
  if (!Number.isInteger(count)) {
    throw new LedgerError(`A ${bill.value} doesn't divide evenly into ${target.value}s.`);
  }
  if (count > 50) throw new LedgerError(`That would make ${count} bills -- 50 is the limit.`);

  retireBill(bill);
  const minted = [];
  for (let i = 0; i < count; i++) minted.push(issueBill(userId, target));

  logEvent('change', userId, bill.coin_id, {
    from: bill.value, fromSerial: bill.serial, to: target.value, count,
  });
  assertBalanced(bill.coin_id);
  return minted;
});

/** Fuse several bills into one larger bill. Five $1s into a $5. */
export const combineBills = db.transaction((userId, billIds, targetValue) => {
  if (!billIds?.length || billIds.length < 2) {
    throw new LedgerError('Pick at least two cards to merge.');
  }
  if (new Set(billIds).size !== billIds.length) {
    throw new LedgerError('The same card is selected twice.');
  }

  const bills = billIds.map((id) => loadOwnedBill(userId, id));
  const coinId = bills[0].coin_id;
  if (bills.some((b) => b.coin_id !== coinId)) {
    throw new LedgerError("You can't merge cards from different sets.");
  }

  const sum = bills.reduce((t, b) => t + b.value, 0);
  const target = loadDenom(coinId, targetValue);
  if (Math.abs(sum - target.value) > EPSILON) {
    throw new LedgerError(`Those add up to ${sum}, not ${target.value}.`);
  }

  for (const b of bills) retireBill(b);
  const minted = issueBill(userId, target);

  logEvent('combine', userId, coinId, {
    from: bills.map((b) => ({ value: b.value, serial: b.serial })),
    to: target.value, toSerial: minted.serial,
  });
  assertBalanced(coinId);
  return minted;
});

export { LedgerError };


// ---------------------------------------------------------------------------
// Editing
// ---------------------------------------------------------------------------

/**
 * Edits a piece. Name, description and picture can change at any time. The
 * price can only change while the creator still holds it and nothing is
 * riding on it -- and when it does, the supply moves with it so the books
 * stay balanced.
 */
export const editPiece = db.transaction((userId, denomId, changes) => {
  const denom = db.prepare('SELECT * FROM denominations WHERE id = ?').get(denomId);
  if (!denom) throw new LedgerError('No such card.');

  const coin = db.prepare('SELECT * FROM coins WHERE id = ?').get(denom.coin_id);
  if (coin.creator_id !== userId) throw new LedgerError('Only the creator can edit this.');

  const faceName = changes.faceName?.trim();
  if (faceName !== undefined && !faceName) throw new LedgerError('A card needs a name.');

  db.prepare(`
    UPDATE denominations
       SET face_name = COALESCE(?, face_name),
           face_bio  = COALESCE(?, face_bio),
           image_url = COALESCE(?, image_url)
     WHERE id = ?
  `).run(faceName ?? null, changes.faceBio ?? null, changes.imageUrl ?? null, denomId);

  if (changes.value !== undefined && Number(changes.value) !== denom.value) {
    const next = Number(changes.value);
    if (!(next > 0)) throw new LedgerError('A price has to be above zero.');

    const clash = db.prepare('SELECT 1 FROM denominations WHERE coin_id = ? AND value = ? AND id != ?')
      .get(denom.coin_id, next, denomId);
    if (clash) throw new LedgerError('Another card already has that price.');

    const pieces = db.prepare("SELECT * FROM bills WHERE denom_id = ? AND status = 'active'").all(denomId);
    for (const piece of pieces) {
      if (piece.owner_id !== userId) {
        throw new LedgerError("You can't change the price of a card someone else owns.");
      }
      if (openListingFor(piece.id)) throw new LedgerError('Take it off the market before changing its price.');
      if (openAuctionFor(piece.id)) throw new LedgerError('It is at auction -- the price is locked until that ends.');
    }

    // Each piece locks away its own price, so the supply follows it exactly.
    const delta = (next - denom.value) * pieces.length;
    db.prepare('UPDATE denominations SET value = ? WHERE id = ?').run(next, denomId);
    db.prepare('UPDATE coins SET supply = supply + ? WHERE id = ?').run(delta, denom.coin_id);
  }

  logEvent('edit', userId, denom.coin_id, { piece: faceName ?? denom.face_name });
  assertBalanced(denom.coin_id);
  return db.prepare('SELECT * FROM denominations WHERE id = ?').get(denomId);
});

/** Edits the collection itself. */
export const editCollection = db.transaction((userId, coinId, changes) => {
  const coin = db.prepare('SELECT * FROM coins WHERE id = ?').get(coinId);
  if (!coin) throw new LedgerError('No such set.');
  if (coin.creator_id !== userId) throw new LedgerError('Only the creator can edit this.');

  const name = changes.name?.trim();
  if (name !== undefined && !name) throw new LedgerError('A set needs a name.');

  db.prepare(`
    UPDATE coins SET name = COALESCE(?, name), tagline = COALESCE(?, tagline),
                     symbol = COALESCE(?, symbol), ink = COALESCE(?, ink), paper = COALESCE(?, paper)
     WHERE id = ?
  `).run(name ?? null, changes.tagline ?? null,
         changes.symbol ? String(changes.symbol).slice(0, 3) : null,
         changes.ink ?? null, changes.paper ?? null, coinId);

  logEvent('edit', userId, coinId, { collection: true });
  return db.prepare('SELECT * FROM coins WHERE id = ?').get(coinId);
});


/**
 * Publishes a set: it becomes visible to everyone, and every card in it that
 * you still own goes up for trade at its book value. Take individual ones
 * down afterwards if you'd rather hold them.
 */
export const publishSet = db.transaction((userId, coinId, { listAll = true } = {}) => {
  const coin = db.prepare('SELECT * FROM coins WHERE id = ?').get(coinId);
  if (!coin) throw new LedgerError('No such set.');
  if (coin.creator_id !== userId) throw new LedgerError('Only the maker can publish this.');
  if (coin.published) throw new LedgerError('That set is already published.');

  db.prepare('UPDATE coins SET published = 1 WHERE id = ?').run(coinId);

  let listed = 0;
  if (listAll) {
    const mine = db.prepare(`
      SELECT b.id, d.value FROM bills b
      JOIN denominations d ON d.id = b.denom_id
      WHERE b.coin_id = ? AND b.status = 'active' AND b.owner_id = ?
    `).all(coinId, userId);
    for (const card of mine) {
      if (openListingFor(card.id) || openAuctionFor(card.id)) continue;
      listBill(userId, card.id, card.value);
      listed++;
    }
  }

  logEvent('publish', userId, coinId, { listed });
  return { published: true, listed };
});

/** Takes a set back off the market. Anything still listed comes down with it. */
export const unpublishSet = db.transaction((userId, coinId) => {
  const coin = db.prepare('SELECT * FROM coins WHERE id = ?').get(coinId);
  if (!coin) throw new LedgerError('No such set.');
  if (coin.creator_id !== userId) throw new LedgerError('Only the maker can do that.');

  const cards = db.prepare("SELECT id FROM bills WHERE coin_id = ? AND status = 'active'").all(coinId);
  for (const card of cards) clearMarketFor(card.id);

  db.prepare('UPDATE coins SET published = 0 WHERE id = ?').run(coinId);
  logEvent('unpublish', userId, coinId, {});
  return { published: false };
});
