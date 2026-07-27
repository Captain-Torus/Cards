import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { db } from './db.js';
import * as ledger from './ledger.js';
import * as market from './market.js';
import * as bots from './bots.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const uploadDir = path.join(root, 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9.]/g, '_').slice(-40);
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safe}`);
    },
  }),
  // Retina screenshots are routinely 5-10MB, and pasting one is the main way
  // faces get added, so the cap has to clear that comfortably.
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    cb(file.mimetype.startsWith('image/') ? null : new Error('Faces have to be images.'), true);
  },
});

export const router = Router();

const wrap = (fn) => (req, res) => {
  try {
    fn(req, res);
  } catch (err) {
    const status = err.userFacing ? 400 : 500;
    if (!err.userFacing) console.error(err);
    res.status(status).json({ error: err.userFacing ? err.message : 'Something went wrong.' });
  }
};

const actor = (req) => {
  const id = Number(req.header('x-user-id'));
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) {
    const e = new Error('Pick an account first.');
    e.userFacing = true;
    throw e;
  }
  return user;
};

const hydrateBill = (b) => ({
  ...b,
  is_star: !!b.is_star,
  rarity_tags: JSON.parse(b.rarity_tags),
});

// --- accounts ---------------------------------------------------------------

router.get('/users', wrap((_req, res) => {
  res.json(db.prepare('SELECT id, handle, color, cash, is_bot FROM users ORDER BY is_bot, id').all()
    .map((u) => ({ ...u, is_bot: !!u.is_bot })));
}));

// --- uploads ----------------------------------------------------------------

router.post('/upload', upload.single('image'), wrap((req, res) => {
  if (!req.file) throw Object.assign(new Error('No image received.'), { userFacing: true });
  res.json({ url: `/uploads/${req.file.filename}` });
}));

// --- coins ------------------------------------------------------------------

router.get('/coins', wrap((_req, res) => {
  const coins = db.prepare(`
    SELECT c.*, u.handle AS creator_handle, u.color AS creator_color,
           (SELECT COUNT(*) FROM denominations d WHERE d.coin_id = c.id) AS denom_count,
           (SELECT COUNT(*) FROM bills b WHERE b.coin_id = c.id AND b.status = 'active') AS bills_out
    FROM coins c JOIN users u ON u.id = c.creator_id
    WHERE c.published = 1 OR c.creator_id = ?
    ORDER BY c.id DESC
  `).all(Number(_req.header('x-user-id')) || 0);
  for (const c of coins) {
    c.denominations = db.prepare('SELECT * FROM denominations WHERE coin_id = ? ORDER BY value DESC').all(c.id);
    const forSale = db.prepare(`
      SELECT MIN(l.price) p FROM listings l JOIN bills b ON b.id = l.bill_id
      WHERE b.coin_id = ? AND l.status = 'open' AND b.status = 'active'
    `).get(c.id).p;
    c.floor = forSale ?? null;
    c.dropped = !c.drops_at || !!db.prepare("SELECT datetime('now') >= ? AS ok").get(c.drops_at).ok;
    c.seconds_to_drop = c.drops_at
      ? db.prepare("SELECT CAST((julianday(?) - julianday('now')) * 86400 AS INTEGER) s").get(c.drops_at).s
      : null;
  }
  res.json(coins);
}));

router.get('/coins/:id', wrap((req, res) => {
  market.settleDue();
  const coin = db.prepare(`
    SELECT c.*, u.handle AS creator_handle, u.color AS creator_color
    FROM coins c JOIN users u ON u.id = c.creator_id WHERE c.id = ?
  `).get(req.params.id);
  if (!coin) return res.status(404).json({ error: 'No such set.' });

  coin.denominations = db.prepare(`
    SELECT d.*,
      (SELECT COUNT(*) FROM bills b WHERE b.denom_id = d.id AND b.status = 'active')  AS in_circulation,
      (SELECT COUNT(*) FROM bills b WHERE b.denom_id = d.id AND b.status = 'retired') AS retired
    FROM denominations d WHERE d.coin_id = ? ORDER BY d.value
  `).all(coin.id);

  // The gallery: every piece in the collection, with who owns it and what it
  // would cost to buy right now.
  coin.pieces = db.prepare(`
    SELECT b.id, b.coin_id, b.denom_id, b.serial, b.is_star, b.rarity_tags, b.rarity_score,
           b.owner_id, b.status, b.minted_at,
           d.value, d.face_name, d.face_bio, d.image_url,
           c.name AS coin_name, c.ticker, c.symbol, c.ink, c.paper,
           u.handle AS owner_handle, u.color AS owner_color, u.is_bot AS owner_is_bot,
           l.id AS listing_id, l.price AS listing_price,
           a.id AS auction_id, a.ends_at AS auction_ends_at, a.start_price AS auction_start,
           CAST((julianday(a.ends_at) - julianday('now')) * 86400 AS INTEGER) AS auction_seconds_left,
           (SELECT MAX(amount) FROM bids WHERE auction_id = a.id AND status = 'held') AS auction_top_bid,
           (SELECT t.price FROM trades t WHERE t.bill_id = b.id ORDER BY t.id DESC LIMIT 1) AS last_sale,
           (SELECT COUNT(*) FROM offers o WHERE o.bill_id = b.id AND o.status = 'open') AS offer_count,
           (SELECT MAX(o.price) FROM offers o WHERE o.bill_id = b.id AND o.status = 'open') AS best_offer
    FROM bills b
    JOIN denominations d ON d.id = b.denom_id
    JOIN coins c ON c.id = b.coin_id
    LEFT JOIN users u ON u.id = b.owner_id
    LEFT JOIN listings l ON l.bill_id = b.id AND l.status = 'open'
    LEFT JOIN auctions a ON a.bill_id = b.id AND a.status = 'open'
    WHERE b.coin_id = ? AND b.status = 'active'
    ORDER BY d.value DESC, b.serial ASC
  `).all(coin.id).map((p) => ({
    ...p,
    is_star: !!p.is_star,
    owner_is_bot: !!p.owner_is_bot,
    rarity_tags: JSON.parse(p.rarity_tags),
  }));

  const sales = db.prepare('SELECT price FROM trades WHERE coin_id = ?').all(coin.id).map((t) => t.price);
  const forSale = coin.pieces.filter((p) => p.listing_price != null).map((p) => p.listing_price);
  coin.stats = {
    cards: coin.pieces.length,
    owners: new Set(coin.pieces.map((p) => p.owner_id)).size,
    forSale: forSale.length,
    floor: forSale.length ? Math.min(...forSale) : null,
    sales: sales.length,
    volume: sales.reduce((t, v) => t + v, 0),
  };

  coin.dropped = !coin.drops_at
    || !!db.prepare("SELECT datetime('now') >= ? AS ok").get(coin.drops_at).ok;
  coin.seconds_to_drop = coin.drops_at
    ? db.prepare("SELECT CAST((julianday(?) - julianday('now')) * 86400 AS INTEGER) s").get(coin.drops_at).s
    : null;

  coin.audit = ledger.auditCoin(coin.id);
  coin.events = db.prepare(`
    SELECT e.*, u.handle FROM events e LEFT JOIN users u ON u.id = e.user_id
    WHERE e.coin_id = ? ORDER BY e.id DESC LIMIT 30
  `).all(coin.id).map((e) => ({ ...e, detail: JSON.parse(e.detail) }));

  res.json(coin);
}));

router.post('/coins', wrap((req, res) => {
  const user = actor(req);
  const coinId = ledger.launchCoin(user.id, req.body);
  res.json({ id: coinId });
}));

// --- wallet -----------------------------------------------------------------

router.get('/wallet', wrap((req, res) => {
  const user = actor(req);
  market.settleDue();

  const balances = db.prepare(`
    SELECT b.coin_id, b.amount, c.name, c.ticker, c.symbol, c.ink, c.paper
    FROM balances b JOIN coins c ON c.id = b.coin_id
    WHERE b.user_id = ? AND b.amount > 0 ORDER BY c.id DESC
  `).all(user.id);

  const bills = db.prepare(`
    SELECT b.*, d.value, d.face_name, d.face_bio, d.image_url,
           c.name AS coin_name, c.ticker, c.symbol, c.ink, c.paper
    FROM bills b
    JOIN denominations d ON d.id = b.denom_id
    JOIN coins c ON c.id = b.coin_id
    WHERE b.owner_id = ? AND b.status = 'active'
    ORDER BY c.id DESC, d.value DESC, b.serial ASC
  `).all(user.id).map(hydrateBill);

  const coinIds = new Set([...balances.map((b) => b.coin_id), ...bills.map((b) => b.coin_id)]);
  const denomsByCoin = {};
  for (const id of coinIds) {
    denomsByCoin[id] = db.prepare('SELECT * FROM denominations WHERE coin_id = ? ORDER BY value').all(id);
  }

  const myListings = db.prepare(`
    SELECT l.id AS listing_id, l.bill_id, l.price FROM listings l
    WHERE l.seller_id = ? AND l.status = 'open'
  `).all(user.id);
  const listingByBill = Object.fromEntries(myListings.map((l) => [l.bill_id, l]));

  const myAuctions = db.prepare(`
    SELECT a.id AS auction_id, a.bill_id, a.ends_at, a.start_price,
           CAST((julianday(a.ends_at) - julianday('now')) * 86400 AS INTEGER) AS seconds_left,
           (SELECT MAX(amount) FROM bids WHERE auction_id = a.id AND status = 'held') AS top_bid
    FROM auctions a WHERE a.seller_id = ? AND a.status = 'open'
  `).all(user.id);
  const auctionByBill = Object.fromEntries(myAuctions.map((a) => [a.bill_id, a]));

  res.json({ user, balances, bills, denomsByCoin, listingByBill, auctionByBill, ...market.offersFor(user.id) });
}));

// --- mint operations --------------------------------------------------------

router.post('/mint', wrap((req, res) => {
  const user = actor(req);
  const { coinId, value, count } = req.body;
  res.json({ minted: ledger.mintBills(user.id, Number(coinId), Number(value), Number(count) || 1) });
}));

router.post('/redeem', wrap((req, res) => {
  const user = actor(req);
  res.json(ledger.redeemBill(user.id, Number(req.body.billId)));
}));

router.post('/change', wrap((req, res) => {
  const user = actor(req);
  res.json({ minted: ledger.makeChange(user.id, Number(req.body.billId), Number(req.body.targetValue)) });
}));

router.post('/combine', wrap((req, res) => {
  const user = actor(req);
  const ids = (req.body.billIds || []).map(Number);
  res.json({ minted: ledger.combineBills(user.id, ids, Number(req.body.targetValue)) });
}));

// --- market -----------------------------------------------------------------

router.get('/market', wrap((req, res) => {
  const me = Number(req.header('x-user-id')) || 0;
  market.settleDue();
  res.json({
    listings: market.listings(),
    auctions: market.auctions(),
    trades: market.recentTrades(),
    bots: bots.botsRunning(),
    cash: db.prepare('SELECT cash FROM users WHERE id = ?').get(me)?.cash ?? 0,
  });
}));

router.post('/list', wrap((req, res) => {
  const user = actor(req);
  res.json(market.listBill(user.id, Number(req.body.billId), req.body.price));
}));

router.post('/unlist', wrap((req, res) => {
  const user = actor(req);
  res.json(market.cancelListing(user.id, Number(req.body.listingId)));
}));

router.post('/buy', wrap((req, res) => {
  const user = actor(req);
  res.json(market.buyListing(user.id, Number(req.body.listingId)));
}));

router.post('/offer', wrap((req, res) => {
  const user = actor(req);
  res.json(market.makeOffer(user.id, Number(req.body.billId), req.body.price));
}));

router.post('/offer/withdraw', wrap((req, res) => {
  const user = actor(req);
  res.json(market.withdrawOffer(user.id, Number(req.body.offerId)));
}));

router.post('/offer/accept', wrap((req, res) => {
  const user = actor(req);
  res.json(market.acceptOffer(user.id, Number(req.body.offerId)));
}));

// --- auctions ---------------------------------------------------------------

router.get('/auctions', wrap((_req, res) => {
  market.settleDue();
  res.json({ auctions: market.auctions() });
}));

router.post('/auction', wrap((req, res) => {
  const user = actor(req);
  const { billId, startPrice, minutes, reserve } = req.body;
  res.json(market.startAuction(user.id, Number(billId), startPrice, minutes, reserve));
}));

router.post('/bid', wrap((req, res) => {
  const user = actor(req);
  res.json(market.placeBid(user.id, Number(req.body.auctionId), req.body.amount));
}));

// --- editing ----------------------------------------------------------------

router.post('/piece/:id', wrap((req, res) => {
  const user = actor(req);
  res.json(ledger.editPiece(user.id, Number(req.params.id), req.body));
}));

router.post('/collection/:id', wrap((req, res) => {
  const user = actor(req);
  res.json(ledger.editCollection(user.id, Number(req.params.id), req.body));
}));

router.post('/collection/:id/publish', wrap((req, res) => {
  const user = actor(req);
  res.json(ledger.publishSet(user.id, Number(req.params.id), { listAll: req.body?.listAll !== false }));
}));

router.post('/collection/:id/unpublish', wrap((req, res) => {
  const user = actor(req);
  res.json(ledger.unpublishSet(user.id, Number(req.params.id)));
}));

router.post('/bots', wrap((req, res) => {
  if (req.body.run) bots.startBots();
  else bots.stopBots();
  res.json({ running: bots.botsRunning() });
}));
