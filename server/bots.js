// Autonomous traders.
//
// Without them the market is a room with one person in it. Each bot has an
// opinion about what an NFT is worth -- its price, plus a premium for a good
// serial number -- and acts on it: bidding on other people's NFTs, buying
// listings it thinks are cheap, and relisting what it owns at a markup.
//
// One token is treated as worth one unit of cash, so an NFT priced at 20 has
// a floor around 20 and everything above that is what the serial is worth.

import { db, logEvent } from './db.js';
import * as market from './market.js';

const pick = (rows) => (rows.length ? rows[Math.floor(Math.random() * rows.length)] : null);
const jitter = (lo, hi) => lo + Math.random() * (hi - lo);

/** Each bot weighs rarity differently, so they disagree on price. */
const PERSONALITY = {
  flipper: { rarity: 0.6, margin: [1.05, 1.25], boldness: 0.9 },
  hodler: { rarity: 1.6, margin: [1.4, 2.2], boldness: 0.35 },
  sniper: { rarity: 1.1, margin: [1.1, 1.4], boldness: 0.6 },
  whale: { rarity: 2.4, margin: [1.3, 1.9], boldness: 0.75 },
};

function valuation(bill, bot) {
  const p = PERSONALITY[bot.handle] ?? { rarity: 1, margin: [1.1, 1.4], boldness: 0.6 };
  const premium = 1 + (bill.rarity_score / 40) * p.rarity;
  return Math.round(bill.value * premium * jitter(0.9, 1.15) * 100) / 100;
}

function bots() {
  return db.prepare('SELECT * FROM users WHERE is_bot = 1').all();
}

/** Buy a listing priced below what this bot thinks it's worth. */
function tryBuy(bot) {
  const open = db.prepare(`
    SELECT l.id AS listing_id, l.price, b.rarity_score, d.value
    FROM listings l
    JOIN bills b ON b.id = l.bill_id
    JOIN denominations d ON d.id = b.denom_id
    WHERE l.status = 'open' AND b.status = 'active' AND l.seller_id != ? AND l.price <= ?
  `).all(bot.id, bot.cash);

  const bargain = open.find((l) => l.price <= valuation(l, bot));
  if (!bargain) return null;

  market.buyListing(bot.id, bargain.listing_id);
  return `bought a listing for ${bargain.price}`;
}

/** Bid on something it doesn't own. This is what makes offers show up for you. */
function tryOffer(bot) {
  const candidates = db.prepare(`
    SELECT b.id, b.rarity_score, d.value
    FROM bills b
    JOIN denominations d ON d.id = b.denom_id
    WHERE b.status = 'active' AND b.owner_id IS NOT NULL AND b.owner_id != ?
      AND NOT EXISTS (SELECT 1 FROM offers o WHERE o.bill_id = b.id AND o.buyer_id = ? AND o.status = 'open')
    ORDER BY b.rarity_score DESC, RANDOM() LIMIT 12
  `).all(bot.id, bot.id);

  const target = pick(candidates);
  if (!target) return null;

  const bid = Math.round(valuation(target, bot) * jitter(0.55, 0.95) * 100) / 100;
  if (bid <= 0 || bid > bot.cash) return null;

  market.makeOffer(bot.id, target.id, bid);
  return `bid ${bid} on #${target.id}`;
}

/** Put something it owns up for sale at a markup. */
function tryList(bot) {
  const owned = db.prepare(`
    SELECT b.id, b.rarity_score, d.value
    FROM bills b
    JOIN denominations d ON d.id = b.denom_id
    WHERE b.owner_id = ? AND b.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM listings l WHERE l.bill_id = b.id AND l.status = 'open')
    ORDER BY RANDOM() LIMIT 5
  `).all(bot.id);

  const target = pick(owned);
  if (!target) return null;

  const p = PERSONALITY[bot.handle] ?? { margin: [1.1, 1.4] };
  const price = Math.round(valuation(target, bot) * jitter(...p.margin) * 100) / 100;

  market.listBill(bot.id, target.id, price);
  return `listed #${target.id} at ${price}`;
}

/** Take a standing offer that beats its own valuation. */
function tryAccept(bot) {
  const best = db.prepare(`
    SELECT o.id AS offer_id, o.price, b.rarity_score, d.value
    FROM offers o
    JOIN bills b ON b.id = o.bill_id
    JOIN denominations d ON d.id = b.denom_id
    WHERE o.status = 'open' AND b.status = 'active' AND b.owner_id = ?
    ORDER BY o.price DESC LIMIT 5
  `).all(bot.id);

  const worthIt = best.find((o) => o.price >= valuation(o, bot));
  if (!worthIt) return null;

  market.acceptOffer(bot.id, worthIt.offer_id);
  return `accepted ${worthIt.price}`;
}

/** Bid in a live auction if the next bid is still below what it's worth. */
function tryBid(bot) {
  const live = db.prepare(`
    SELECT a.id AS auction_id, a.start_price, b.rarity_score, d.value,
           (SELECT MAX(amount) FROM bids WHERE auction_id = a.id AND status = 'held') AS top,
           (SELECT bidder_id FROM bids WHERE auction_id = a.id AND status = 'held'
             ORDER BY amount DESC LIMIT 1) AS leader
    FROM auctions a
    JOIN bills b ON b.id = a.bill_id
    JOIN denominations d ON d.id = b.denom_id
    WHERE a.status = 'open' AND a.seller_id != ? AND datetime('now') < a.ends_at
  `).all(bot.id);

  for (const a of live) {
    if (a.leader === bot.id) continue; // already winning
    const next = a.top == null ? a.start_price : Math.round(a.top * 1.05 * 100) / 100;
    if (next > bot.cash || next > valuation(a, bot)) continue;
    market.placeBid(bot.id, a.auction_id, next);
    return `bid ${next} in auction ${a.auction_id}`;
  }
  return null;
}

/** Occasionally put something up for timed sale instead of a fixed price. */
function tryAuction(bot) {
  if (Math.random() > 0.45) return null; // most stock goes to fixed-price listings
  const owned = db.prepare(`
    SELECT b.id, b.rarity_score, d.value
    FROM bills b
    JOIN denominations d ON d.id = b.denom_id
    WHERE b.owner_id = ? AND b.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM listings l WHERE l.bill_id = b.id AND l.status = 'open')
      AND NOT EXISTS (SELECT 1 FROM auctions a WHERE a.bill_id = b.id AND a.status = 'open')
    ORDER BY b.rarity_score DESC LIMIT 4
  `).all(bot.id);

  const target = pick(owned);
  if (!target) return null;

  const start = Math.max(1, Math.round(valuation(target, bot) * 0.6 * 100) / 100);
  const minutes = pick([2, 5, 10, 30]);
  market.startAuction(bot.id, target.id, start, minutes);
  return `auctioned #${target.id} from ${start} for ${minutes}m`;
}

const ACTIONS = [tryOffer, tryBuy, tryBid, tryAccept, tryList, tryAuction];

/** One bot takes one action, if it can find one worth taking. */
export function tick() {
  const roster = bots();
  if (!roster.length) return null;

  // Nothing to trade until somebody has minted something.
  const anyBills = db.prepare("SELECT 1 FROM bills WHERE status = 'active' LIMIT 1").get();
  if (!anyBills) return null;

  // Close out anything whose clock ran down before anyone acts.
  market.settleDue();

  const bot = pick(roster);
  const order = [...ACTIONS].sort(() => Math.random() - 0.5);

  for (const action of order) {
    try {
      const did = action(bot);
      if (did) return { bot: bot.handle, did };
    } catch (err) {
      // A bot losing a race to another buyer is normal; just try the next move.
      if (!err.userFacing) console.error(`[bot ${bot.handle}]`, err.message);
    }
  }
  return null;
}

let timer = null;

export function startBots(intervalMs = 4000) {
  if (timer) return;
  timer = setInterval(() => {
    try {
      tick();
    } catch (err) {
      console.error('[bots]', err.message);
    }
  }, intervalMs);
  timer.unref?.();
  logEvent('bots', null, null, { started: true });
}

export function stopBots() {
  if (timer) clearInterval(timer);
  timer = null;
}

export const botsRunning = () => timer !== null;
