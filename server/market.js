// The market.
//
// NFTs change hands two ways: a seller lists at a fixed price and someone
// buys, or a buyer offers and the owner accepts.
//
// Cash obeys its own invariant, alongside the ledger's:
//
//     everyone's cash + everything held aside in open offers == constant
//
// Making an offer moves money out of your wallet and holds it against the
// offer, so an open offer is always payable. Nothing is ever created; every
// operation checks the total is unchanged before it commits.

import { db, logEvent } from './db.js';

class MarketError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MarketError';
    this.userFacing = true;
  }
}

const EPSILON = 1e-6;

function totalCash() {
  const wallets = db.prepare('SELECT COALESCE(SUM(cash), 0) t FROM users').get().t;
  const offers = db.prepare("SELECT COALESCE(SUM(price), 0) t FROM offers WHERE status = 'open'").get().t;
  const bids = db.prepare("SELECT COALESCE(SUM(amount), 0) t FROM bids WHERE status = 'held'").get().t;
  return wallets + offers + bids;
}

/** Runs `fn` and refuses to commit if the amount of money in the world changed. */
function conserving(fn) {
  const before = totalCash();
  const result = fn();
  const after = totalCash();
  if (Math.abs(before - after) > EPSILON) {
    throw new MarketError(`Cash leak: ${before} became ${after}. Rolled back.`);
  }
  return result;
}

const moveCash = (userId, delta) =>
  db.prepare('UPDATE users SET cash = cash + ? WHERE id = ?').run(delta, userId);

function requireCash(userId, amount) {
  const { cash } = db.prepare('SELECT cash FROM users WHERE id = ?').get(userId);
  if (cash + EPSILON < amount) {
    throw new MarketError(`Not enough cash: you have ${cash.toFixed(2)}, need ${amount.toFixed(2)}.`);
  }
}

function validPrice(price) {
  const p = Number(price);
  if (!Number.isFinite(p) || p <= 0) throw new MarketError('Price has to be more than zero.');
  if (p > 1e12) throw new MarketError('That price is absurd.');
  return Math.round(p * 100) / 100;
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

/** A set that hasn't been published, or hasn't dropped yet, is off limits. */
export function assertDropped(coinId) {
  const coin = db.prepare("SELECT name, drops_at, published FROM coins WHERE id = ?").get(coinId);
  if (!coin?.published) throw new MarketError(`${coin?.name ?? 'That set'} hasn't been published yet.`);
  if (!coin?.drops_at) return;
  const live = db.prepare("SELECT datetime('now') >= ? AS ok").get(coin.drops_at).ok;
  if (!live) throw new MarketError(`${coin.name} hasn't dropped yet.`);
}

export function openAuctionFor(billId) {
  return db.prepare("SELECT * FROM auctions WHERE bill_id = ? AND status = 'open'").get(billId);
}

export function openListingFor(billId) {
  return db.prepare("SELECT * FROM listings WHERE bill_id = ? AND status = 'open'").get(billId);
}

function loadBill(billId) {
  const bill = db.prepare(`
    SELECT b.*, d.value, c.symbol FROM bills b
    JOIN denominations d ON d.id = b.denom_id
    JOIN coins c ON c.id = b.coin_id
    WHERE b.id = ?
  `).get(billId);
  if (!bill) throw new MarketError('No such card.');
  if (bill.status !== 'active') throw new MarketError('That card no longer exists.');
  return bill;
}

/**
 * Refunds every open offer on an NFT. Called when it's sold to someone else,
 * or destroyed by cashing in, splitting or merging -- the offers can't
 * outlive the thing they were for.
 */
export function releaseOffers(billId, { except = null } = {}) {
  const open = db.prepare("SELECT * FROM offers WHERE bill_id = ? AND status = 'open'").all(billId);
  for (const offer of open) {
    if (offer.id === except) continue;
    moveCash(offer.buyer_id, offer.price);
    db.prepare("UPDATE offers SET status = 'void', closed_at = datetime('now') WHERE id = ?").run(offer.id);
  }
}

function closeListings(billId) {
  db.prepare("UPDATE listings SET status = 'cancelled', closed_at = datetime('now') WHERE bill_id = ? AND status = 'open'")
    .run(billId);
}

/** Refunds every held bid on an auction. */
function releaseBids(auctionId, { except = null } = {}) {
  const held = db.prepare("SELECT * FROM bids WHERE auction_id = ? AND status = 'held'").all(auctionId);
  for (const bid of held) {
    if (bid.id === except) continue;
    moveCash(bid.bidder_id, bid.amount);
    db.prepare("UPDATE bids SET status = 'refunded' WHERE id = ?").run(bid.id);
  }
}

function cancelAuctions(billId) {
  for (const a of db.prepare("SELECT * FROM auctions WHERE bill_id = ? AND status = 'open'").all(billId)) {
    releaseBids(a.id);
    db.prepare("UPDATE auctions SET status = 'cancelled', settled_at = datetime('now') WHERE id = ?").run(a.id);
  }
}

/** Called by the ledger before it destroys an NFT. */
export const clearMarketFor = db.transaction((billId) => {
  closeListings(billId);
  cancelAuctions(billId);
  releaseOffers(billId);
});

// ---------------------------------------------------------------------------
// Selling
// ---------------------------------------------------------------------------

export const listBill = db.transaction((userId, billId, price) => conserving(() => {
  const p = validPrice(price);
  const bill = loadBill(billId);
  if (bill.owner_id !== userId) throw new MarketError("That isn't yours to sell.");
  assertDropped(bill.coin_id);
  if (openListingFor(billId)) throw new MarketError("That's already listed.");
  if (openAuctionFor(billId)) throw new MarketError("That's already at auction.");

  const id = db.prepare('INSERT INTO listings (bill_id, seller_id, price) VALUES (?, ?, ?)')
    .run(billId, userId, p).lastInsertRowid;

  logEvent('list', userId, bill.coin_id, { serial: bill.serial, value: bill.value, price: p });
  return { id, price: p };
}));

export const cancelListing = db.transaction((userId, listingId) => conserving(() => {
  const listing = db.prepare('SELECT * FROM listings WHERE id = ?').get(listingId);
  if (!listing) throw new MarketError('No such listing.');
  if (listing.status !== 'open') throw new MarketError('That listing is already closed.');
  if (listing.seller_id !== userId) throw new MarketError("That isn't your listing.");

  db.prepare("UPDATE listings SET status = 'cancelled', closed_at = datetime('now') WHERE id = ?").run(listingId);
  return { ok: true };
}));

export const buyListing = db.transaction((userId, listingId) => conserving(() => {
  const listing = db.prepare('SELECT * FROM listings WHERE id = ?').get(listingId);
  if (!listing) throw new MarketError('No such listing.');
  if (listing.status !== 'open') throw new MarketError('Someone else got there first.');
  if (listing.seller_id === userId) throw new MarketError("You can't buy your own card.");

  const bill = loadBill(listing.bill_id);
  if (bill.owner_id !== listing.seller_id) throw new MarketError('That listing is stale.');
  assertDropped(bill.coin_id);
  requireCash(userId, listing.price);

  moveCash(userId, -listing.price);
  moveCash(listing.seller_id, listing.price);
  db.prepare('UPDATE bills SET owner_id = ? WHERE id = ?').run(userId, bill.id);
  db.prepare("UPDATE listings SET status = 'sold', closed_at = datetime('now') WHERE id = ?").run(listingId);

  // The new owner's own bids on it are meaningless now; hand that money back.
  releaseOffers(bill.id);
  cancelAuctions(bill.id);

  db.prepare('INSERT INTO trades (bill_id, coin_id, seller_id, buyer_id, price, kind) VALUES (?,?,?,?,?,?)')
    .run(bill.id, bill.coin_id, listing.seller_id, userId, listing.price, 'listing');
  logEvent('sale', userId, bill.coin_id, {
    serial: bill.serial, value: bill.value, price: listing.price, from: listing.seller_id,
  });

  return { billId: bill.id, price: listing.price, serial: bill.serial };
}));

// ---------------------------------------------------------------------------
// Offers
// ---------------------------------------------------------------------------

export const makeOffer = db.transaction((userId, billId, price) => conserving(() => {
  const p = validPrice(price);
  const bill = loadBill(billId);
  if (bill.owner_id === userId) throw new MarketError("You already own that one.");
  assertDropped(bill.coin_id);

  const existing = db.prepare("SELECT * FROM offers WHERE bill_id = ? AND buyer_id = ? AND status = 'open'")
    .get(billId, userId);
  if (existing) throw new MarketError('You already have an offer on that one. Withdraw it first.');

  requireCash(userId, p);
  moveCash(userId, -p); // held against the offer

  const id = db.prepare('INSERT INTO offers (bill_id, buyer_id, price) VALUES (?, ?, ?)')
    .run(billId, userId, p).lastInsertRowid;

  logEvent('offer', userId, bill.coin_id, { serial: bill.serial, value: bill.value, price: p });
  return { id, price: p };
}));

export const withdrawOffer = db.transaction((userId, offerId) => conserving(() => {
  const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(offerId);
  if (!offer) throw new MarketError('No such offer.');
  if (offer.status !== 'open') throw new MarketError('That offer is already closed.');
  if (offer.buyer_id !== userId) throw new MarketError("That isn't your offer.");

  moveCash(userId, offer.price);
  db.prepare("UPDATE offers SET status = 'withdrawn', closed_at = datetime('now') WHERE id = ?").run(offerId);
  return { refunded: offer.price };
}));

export const acceptOffer = db.transaction((userId, offerId) => conserving(() => {
  const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(offerId);
  if (!offer) throw new MarketError('No such offer.');
  if (offer.status !== 'open') throw new MarketError('That offer is no longer open.');

  const bill = loadBill(offer.bill_id);
  if (bill.owner_id !== userId) throw new MarketError("That isn't yours to sell.");
  if (offer.buyer_id === userId) throw new MarketError("That's your own offer.");
  assertDropped(bill.coin_id);
  if (openAuctionFor(bill.id)) throw new MarketError("That's at auction -- it has to finish first.");

  // The money is already held aside, so the seller just collects it.
  moveCash(userId, offer.price);
  db.prepare('UPDATE bills SET owner_id = ? WHERE id = ?').run(offer.buyer_id, bill.id);
  db.prepare("UPDATE offers SET status = 'accepted', closed_at = datetime('now') WHERE id = ?").run(offerId);

  closeListings(bill.id);
  cancelAuctions(bill.id);
  releaseOffers(bill.id, { except: offerId });

  db.prepare('INSERT INTO trades (bill_id, coin_id, seller_id, buyer_id, price, kind) VALUES (?,?,?,?,?,?)')
    .run(bill.id, bill.coin_id, userId, offer.buyer_id, offer.price, 'offer');
  logEvent('sale', offer.buyer_id, bill.coin_id, {
    serial: bill.serial, value: bill.value, price: offer.price, from: userId,
  });

  return { billId: bill.id, price: offer.price, serial: bill.serial };
}));

const BILL_COLUMNS = `
  b.id, b.coin_id, b.denom_id, b.serial, b.is_star, b.rarity_tags, b.rarity_score,
  b.owner_id, b.status, b.minted_at,
  d.value, d.face_name, d.face_bio, d.image_url,
  c.name AS coin_name, c.ticker, c.symbol, c.ink, c.paper
`;

// ---------------------------------------------------------------------------
// Auctions
// ---------------------------------------------------------------------------

export const startAuction = db.transaction((userId, billId, startPrice, minutes, reserve = 0) => conserving(() => {
  const start = validPrice(startPrice);
  const mins = Number(minutes);
  if (!Number.isFinite(mins) || mins < 1 || mins > 60 * 24 * 14) {
    throw new MarketError('An auction can run from 1 minute to 14 days.');
  }
  const res = Number(reserve) > 0 ? validPrice(reserve) : 0;
  if (res && res < start) throw new MarketError('The reserve cannot be below the starting price.');

  const bill = loadBill(billId);
  if (bill.owner_id !== userId) throw new MarketError("That isn't yours to auction.");
  assertDropped(bill.coin_id);
  if (openAuctionFor(billId)) throw new MarketError("That's already at auction.");
  if (openListingFor(billId)) throw new MarketError("That's listed for sale. Take it off the market first.");

  const id = db.prepare(`
    INSERT INTO auctions (bill_id, seller_id, start_price, reserve_price, ends_at)
    VALUES (?, ?, ?, ?, datetime('now', '+' || ? || ' minutes'))
  `).run(billId, userId, start, res, mins).lastInsertRowid;

  logEvent('auction', userId, bill.coin_id, { serial: bill.serial, start, minutes: mins });
  return { id, start, minutes: mins };
}));

/** The smallest bid that would currently be accepted. */
export function nextBid(auction) {
  const high = db.prepare("SELECT MAX(amount) m FROM bids WHERE auction_id = ? AND status = 'held'")
    .get(auction.id).m;
  return high == null ? auction.start_price : Math.round((high * 1.05 + Number.EPSILON) * 100) / 100;
}

export const placeBid = db.transaction((userId, auctionId, amount) => conserving(() => {
  const bid = validPrice(amount);
  const auction = db.prepare('SELECT * FROM auctions WHERE id = ?').get(auctionId);
  if (!auction) throw new MarketError('No such auction.');
  if (auction.status !== 'open') throw new MarketError('That auction is over.');
  if (auction.seller_id === userId) throw new MarketError("You can't bid on your own auction.");

  const live = db.prepare("SELECT datetime('now') < ? AS ok").get(auction.ends_at).ok;
  if (!live) throw new MarketError('That auction has ended.');

  const minimum = nextBid(auction);
  if (bid + EPSILON < minimum) {
    throw new MarketError(`The next bid has to be at least ${minimum.toFixed(2)}.`);
  }
  requireCash(userId, bid);

  // Whoever was winning gets their money straight back.
  releaseBids(auction.id);

  moveCash(userId, -bid);
  const id = db.prepare('INSERT INTO bids (auction_id, bidder_id, amount) VALUES (?, ?, ?)')
    .run(auction.id, userId, bid).lastInsertRowid;

  const bill = loadBill(auction.bill_id);
  logEvent('bid', userId, bill.coin_id, { serial: bill.serial, amount: bid });
  return { id, amount: bid, next: Math.round(bid * 1.05 * 100) / 100 };
}));

/** Hands the NFT to the top bidder, or gives everything back if the reserve wasn't met. */
export const settleAuction = db.transaction((auctionId) => conserving(() => {
  const auction = db.prepare('SELECT * FROM auctions WHERE id = ?').get(auctionId);
  if (!auction || auction.status !== 'open') return null;

  const top = db.prepare("SELECT * FROM bids WHERE auction_id = ? AND status = 'held' ORDER BY amount DESC LIMIT 1")
    .get(auction.id);

  const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(auction.bill_id);
  const met = top && top.amount + EPSILON >= auction.reserve_price;

  if (!met || !bill || bill.status !== 'active' || bill.owner_id !== auction.seller_id) {
    releaseBids(auction.id);
    db.prepare("UPDATE auctions SET status = 'unsold', settled_at = datetime('now') WHERE id = ?").run(auction.id);
    return { sold: false, auctionId: auction.id };
  }

  moveCash(auction.seller_id, top.amount);
  db.prepare("UPDATE bids SET status = 'won' WHERE id = ?").run(top.id);
  releaseBids(auction.id, { except: top.id });

  db.prepare('UPDATE bills SET owner_id = ? WHERE id = ?').run(top.bidder_id, bill.id);
  db.prepare(`UPDATE auctions SET status = 'sold', winner_id = ?, final_price = ?, settled_at = datetime('now')
              WHERE id = ?`).run(top.bidder_id, top.amount, auction.id);

  closeListings(bill.id);
  releaseOffers(bill.id);

  db.prepare('INSERT INTO trades (bill_id, coin_id, seller_id, buyer_id, price, kind) VALUES (?,?,?,?,?,?)')
    .run(bill.id, bill.coin_id, auction.seller_id, top.bidder_id, top.amount, 'auction');
  logEvent('sale', top.bidder_id, bill.coin_id, {
    serial: bill.serial, price: top.amount, from: auction.seller_id, auction: true,
  });

  return { sold: true, auctionId: auction.id, price: top.amount, winner: top.bidder_id };
}));

/** Settles everything whose clock has run out. Called on a timer. */
export function settleDue() {
  const due = db.prepare("SELECT id FROM auctions WHERE status = 'open' AND datetime('now') >= ends_at").all();
  return due.map((a) => settleAuction(a.id)).filter(Boolean);
}

export function auctions({ includeClosed = false } = {}) {
  return db.prepare(`
    SELECT a.id AS auction_id, a.start_price, a.reserve_price, a.ends_at, a.status AS auction_status,
           a.final_price, a.seller_id,
           u.handle AS seller_handle, u.is_bot AS seller_is_bot,
           w.handle AS winner_handle,
           (SELECT MAX(amount) FROM bids WHERE auction_id = a.id AND status IN ('held','won')) AS top_bid,
           (SELECT COUNT(*) FROM bids WHERE auction_id = a.id) AS bid_count,
           (SELECT bidder_id FROM bids WHERE auction_id = a.id AND status = 'held' ORDER BY amount DESC LIMIT 1) AS top_bidder_id,
           (SELECT bu.handle FROM bids bd JOIN users bu ON bu.id = bd.bidder_id
             WHERE bd.auction_id = a.id AND bd.status = 'held' ORDER BY bd.amount DESC LIMIT 1) AS top_bidder,
           CAST((julianday(a.ends_at) - julianday('now')) * 86400 AS INTEGER) AS seconds_left,
           ${BILL_COLUMNS}
    FROM auctions a
    JOIN bills b ON b.id = a.bill_id
    JOIN denominations d ON d.id = b.denom_id
    JOIN coins c ON c.id = b.coin_id
    JOIN users u ON u.id = a.seller_id
    LEFT JOIN users w ON w.id = a.winner_id
    WHERE ${includeClosed ? '1=1' : "a.status = 'open'"}
    ORDER BY a.ends_at ASC
  `).all().map(hydrate);
}

// ---------------------------------------------------------------------------
// Reading the market
// ---------------------------------------------------------------------------


export function listings() {
  return db.prepare(`
    SELECT l.id AS listing_id, l.price, l.created_at AS listed_at,
           u.handle AS seller_handle, u.color AS seller_color, u.is_bot AS seller_is_bot,
           ${BILL_COLUMNS}
    FROM listings l
    JOIN bills b ON b.id = l.bill_id
    JOIN denominations d ON d.id = b.denom_id
    JOIN coins c ON c.id = b.coin_id
    JOIN users u ON u.id = l.seller_id
    WHERE l.status = 'open' AND b.status = 'active'
    ORDER BY l.id DESC
  `).all().map(hydrate);
}

export function offersFor(userId) {
  const incoming = db.prepare(`
    SELECT o.id AS offer_id, o.price, o.created_at AS offered_at,
           u.handle AS buyer_handle, u.color AS buyer_color, u.is_bot AS buyer_is_bot,
           ${BILL_COLUMNS}
    FROM offers o
    JOIN bills b ON b.id = o.bill_id
    JOIN denominations d ON d.id = b.denom_id
    JOIN coins c ON c.id = b.coin_id
    JOIN users u ON u.id = o.buyer_id
    WHERE o.status = 'open' AND b.status = 'active' AND b.owner_id = ?
    ORDER BY o.price DESC
  `).all(userId).map(hydrate);

  const outgoing = db.prepare(`
    SELECT o.id AS offer_id, o.price, o.created_at AS offered_at,
           u.handle AS owner_handle, u.color AS owner_color,
           ${BILL_COLUMNS}
    FROM offers o
    JOIN bills b ON b.id = o.bill_id
    JOIN denominations d ON d.id = b.denom_id
    JOIN coins c ON c.id = b.coin_id
    JOIN users u ON u.id = b.owner_id
    WHERE o.status = 'open' AND b.status = 'active' AND o.buyer_id = ?
    ORDER BY o.id DESC
  `).all(userId).map(hydrate);

  return { incoming, outgoing };
}

export function recentTrades(limit = 40) {
  return db.prepare(`
    SELECT t.id, t.price, t.kind, t.at,
           s.handle AS seller_handle, bu.handle AS buyer_handle,
           bu.is_bot AS buyer_is_bot, s.is_bot AS seller_is_bot,
           ${BILL_COLUMNS}
    FROM trades t
    JOIN bills b ON b.id = t.bill_id
    JOIN denominations d ON d.id = b.denom_id
    JOIN coins c ON c.id = b.coin_id
    JOIN users s ON s.id = t.seller_id
    JOIN users bu ON bu.id = t.buyer_id
    ORDER BY t.id DESC LIMIT ?
  `).all(limit).map(hydrate);
}

function hydrate(row) {
  return { ...row, is_star: !!row.is_star, rarity_tags: JSON.parse(row.rarity_tags) };
}

export { MarketError, totalCash };
