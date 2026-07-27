// Auctions, drops, editing, and auto-created pieces. node server/auction-test.js
// Refuses to run unless pointed at a throwaway database.
if (!process.env.FACES_DB) {
  console.error('\n  Refusing to run: FACES_DB is not set.\n' +
    '  These tests wipe their database. Run them with `npm test`, which\n' +
    '  points them at a throwaway file, never your real cards.\n');
  process.exit(1);
}

import { db } from './db.js';
import * as ledger from './ledger.js';
import * as market from './market.js';
import * as bots from './bots.js';

const wipe = () => db.exec(`
  DELETE FROM bids; DELETE FROM auctions; DELETE FROM trades; DELETE FROM offers;
  DELETE FROM listings; DELETE FROM events; DELETE FROM bills; DELETE FROM balances;
  DELETE FROM denominations; DELETE FROM coins; UPDATE users SET cash = 10000;
`);
wipe();

let pass = 0, fail = 0;
const check = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${label}`); }
  else { fail++; console.log(`  FAIL ${label} ${extra}`); }
};
const throws = (label, fn, match) => {
  try { fn(); fail++; console.log(`  FAIL ${label} (expected an error)`); }
  catch (e) {
    if (match && !match.test(e.message)) { fail++; console.log(`  FAIL ${label} — wrong error: ${e.message}`); }
    else { pass++; console.log(`  ok   ${label}`); }
  }
};
const cash = (id) => db.prepare('SELECT cash FROM users WHERE id = ?').get(id).cash;
const owner = (billId) => db.prepare('SELECT owner_id FROM bills WHERE id = ?').get(billId).owner_id;
const WORLD = market.totalCash();
const ALICE = 1, BOB = 2, CARL = 3;

console.log('\nno minting — pieces exist immediately');
const coinId = ledger.launchCoin(ALICE, {
  name: 'Gallery', ticker: 'GAL', symbol: '◈', ink: '#fff', paper: '#000',
  denominations: [
    { value: 10, faceName: 'Piece One' },
    { value: 25, faceName: 'Piece Two' },
    { value: 60, faceName: 'Piece Three' },
  ],
});
const pieces = db.prepare("SELECT * FROM bills WHERE coin_id = ? AND status = 'active'").all(coinId);

console.log('\ndrafts are private until published');
check('a new set starts as a draft',
  db.prepare('SELECT published FROM coins WHERE id = ?').get(coinId).published === 0);
throws('a draft cannot be listed', () => market.listBill(ALICE, pieces[0].id, 10), /published/);
throws('nobody can offer on a draft', () => market.makeOffer(BOB, pieces[0].id, 10), /published/);
throws('a draft cannot be auctioned', () => market.startAuction(ALICE, pieces[0].id, 10, 60), /published/);
throws('only the maker can publish', () => ledger.publishSet(BOB, coinId), /Only the maker/);

const published = ledger.publishSet(ALICE, coinId);
check('publishing puts every card up for trade', published.listed === 3, JSON.stringify(published));
check('they are listed at book value', db.prepare(`
  SELECT COUNT(*) c FROM listings l JOIN bills b ON b.id = l.bill_id
  JOIN denominations d ON d.id = b.denom_id
  WHERE b.coin_id = ? AND l.status = 'open' AND l.price = d.value`).get(coinId).c === 3);
throws('cannot publish twice', () => ledger.publishSet(ALICE, coinId), /already published/);

// Back to a draft for the rest of the tests, which manage their own listings.
ledger.unpublishSet(ALICE, coinId);
check('unpublishing clears the market',
  db.prepare("SELECT COUNT(*) c FROM listings WHERE status = 'open'").get().c === 0);
throws('an unpublished set is off limits again', () => market.makeOffer(BOB, pieces[0].id, 10), /published/);
ledger.publishSet(ALICE, coinId, { listAll: false });
check('one piece per price, created on the spot', pieces.length === 3, `got ${pieces.length}`);
check('the creator owns them all', pieces.every((p) => p.owner_id === ALICE));
check('supply is exactly what the pieces are worth',
  db.prepare('SELECT supply FROM coins WHERE id = ?').get(coinId).supply === 95);
check('nothing left unspent', ledger.getBalance(ALICE, coinId) === 0);
check('books balance', ledger.auditCoin(coinId).balanced, JSON.stringify(ledger.auditCoin(coinId)));
check('every piece got serial 1', pieces.every((p) => p.serial === 1));
throws('two pieces cannot share a price', () => ledger.launchCoin(ALICE, {
  name: 'Bad', ticker: 'BAD', ink: '#fff', paper: '#000',
  denominations: [{ value: 5, faceName: 'a' }, { value: 5, faceName: 'b' }],
}), /same price/);

console.log('\nsingle pieces');
const singleId = ledger.launchCoin(BOB, {
  name: 'One Artwork', ticker: 'ART', kind: 'single', ink: '#fff', paper: '#000',
  denominations: [{ value: 500, faceName: 'The Only One' }],
});
ledger.publishSet(BOB, singleId, { listAll: false });
check('a single piece is just a collection of one',
  db.prepare("SELECT COUNT(*) c FROM bills WHERE coin_id = ?").get(singleId).c === 1);
check('it is tagged as a single',
  db.prepare('SELECT kind FROM coins WHERE id = ?').get(singleId).kind === 'single');

console.log('\nediting');
const [p1] = db.prepare('SELECT * FROM denominations WHERE coin_id = ? ORDER BY value').all(coinId);
ledger.editPiece(ALICE, p1.id, { faceName: 'Renamed', faceBio: 'A new story.', imageUrl: '/uploads/x.png' });
const edited = db.prepare('SELECT * FROM denominations WHERE id = ?').get(p1.id);
check('name, description and picture all change', edited.face_name === 'Renamed'
  && edited.face_bio === 'A new story.' && edited.image_url === '/uploads/x.png');
throws('only the creator can edit', () => ledger.editPiece(BOB, p1.id, { faceName: 'Nope' }), /Only the creator/);
throws('a piece cannot be left nameless', () => ledger.editPiece(ALICE, p1.id, { faceName: '   ' }), /needs a name/);

ledger.editPiece(ALICE, p1.id, { value: 40 });
check('the price changed', db.prepare('SELECT value FROM denominations WHERE id = ?').get(p1.id).value === 40);
check('supply moved with it',
  db.prepare('SELECT supply FROM coins WHERE id = ?').get(coinId).supply === 125);
check('books still balance after a price edit', ledger.auditCoin(coinId).balanced);
throws('cannot collide with another price', () => ledger.editPiece(ALICE, p1.id, { value: 25 }), /already has that price/);

ledger.editCollection(ALICE, coinId, { name: 'Gallery Two', tagline: 'edited', symbol: '★' });
const coinNow = db.prepare('SELECT * FROM coins WHERE id = ?').get(coinId);
check('the collection itself edits', coinNow.name === 'Gallery Two' && coinNow.symbol === '★');

console.log('\nauctions');
const lot = pieces[1];
const auction = market.startAuction(ALICE, lot.id, 50, 60, 80);
check('auction opened', auction.start === 50);
throws('cannot list what is at auction', () => market.listBill(ALICE, lot.id, 10), /already at auction/);
throws('cannot cash in what is at auction', () => ledger.redeemBill(ALICE, lot.id), /at auction/);
throws('cannot bid on your own', () => market.placeBid(ALICE, auction.id, 60), /your own/);
throws('cannot bid under the start price', () => market.placeBid(BOB, auction.id, 10), /at least/);

const bobStart = cash(BOB);
market.placeBid(BOB, auction.id, 50);
check('the bid is held aside', cash(BOB) === bobStart - 50);
check('world balances with a live bid', Math.abs(market.totalCash() - WORLD) < 1e-6);
throws('the next bid must clear the increment', () => market.placeBid(CARL, auction.id, 51), /at least/);

const carlStart = cash(CARL);
market.placeBid(CARL, auction.id, 60);
check('being outbid refunds you immediately', cash(BOB) === bobStart);
check('the new leader is charged', cash(CARL) === carlStart - 60);
check('world balances after an outbid', Math.abs(market.totalCash() - WORLD) < 1e-6);

console.log('\nreserve not met');
db.prepare("UPDATE auctions SET ends_at = datetime('now', '-1 minute') WHERE id = ?").run(auction.id);
const unsold = market.settleDue();
check('it settled', unsold.length === 1);
check('it did not sell — the reserve was 80', unsold[0].sold === false, JSON.stringify(unsold[0]));
check('the piece stayed with the seller', owner(lot.id) === ALICE);
check('the top bidder got everything back', cash(CARL) === carlStart);
check('world balances after an unsold auction', Math.abs(market.totalCash() - WORLD) < 1e-6);

console.log('\nreserve met');
const a2 = market.startAuction(ALICE, lot.id, 20, 60, 0);
const aliceStart = cash(ALICE), bobStart2 = cash(BOB);
market.placeBid(BOB, a2.id, 30);
db.prepare("UPDATE auctions SET ends_at = datetime('now', '-1 minute') WHERE id = ?").run(a2.id);
const sold = market.settleDue();
check('it sold', sold[0]?.sold === true, JSON.stringify(sold[0]));
check('the winner owns it', owner(lot.id) === BOB);
check('the seller was paid', cash(ALICE) === aliceStart + 30);
check('the winner paid exactly their bid', cash(BOB) === bobStart2 - 30);
check('world balances after a sale', Math.abs(market.totalCash() - WORLD) < 1e-6);
check('the sale is in the trade history',
  db.prepare("SELECT COUNT(*) c FROM trades WHERE kind = 'auction'").get().c === 1);
check('settling twice does nothing', market.settleDue().length === 0);

console.log('\ntimed drops');
const soon = new Date(Date.now() + 60 * 60 * 1000).toISOString();
const dropId = ledger.launchCoin(ALICE, {
  name: 'Future Drop', ticker: 'DROP', ink: '#fff', paper: '#000', dropsAt: soon,
  denominations: [{ value: 15, faceName: 'Not Yet' }],
});
ledger.publishSet(ALICE, dropId, { listAll: false });
const dropPiece = db.prepare('SELECT * FROM bills WHERE coin_id = ?').get(dropId);
check('the pieces exist before the drop', !!dropPiece);
throws('cannot list before the drop', () => market.listBill(ALICE, dropPiece.id, 20), /hasn't dropped/);
throws('cannot offer before the drop', () => market.makeOffer(BOB, dropPiece.id, 20), /hasn't dropped/);
throws('cannot auction before the drop', () => market.startAuction(ALICE, dropPiece.id, 20, 60), /hasn't dropped/);

db.prepare("UPDATE coins SET drops_at = datetime('now', '-1 minute') WHERE id = ?").run(dropId);
const afterDrop = market.listBill(ALICE, dropPiece.id, 20);
check('once it drops, it trades', afterDrop.price === 20);

console.log('\nbots handle auctions too');
// Bots can only get a piece by buying one, so a human has to sell first --
// they cannot bootstrap ownership on their own.
let acted = 0;
for (let i = 0; i < 60; i++) bots.tick();
const botOffer = db.prepare(`
  SELECT o.* FROM offers o JOIN users u ON u.id = o.buyer_id
  WHERE o.status = 'open' AND u.is_bot = 1
  AND (SELECT owner_id FROM bills WHERE id = o.bill_id) = ? LIMIT 1
`).get(ALICE);
check('collectors never make unsolicited offers', !botOffer,
  'a bot made an offer, which it should not do any more');

// Collectors only act on things people deliberately put up, so sell one.
const sellable = db.prepare(`
  SELECT b.id, d.value, b.owner_id FROM bills b
  JOIN denominations d ON d.id = b.denom_id
  JOIN coins c ON c.id = b.coin_id
  WHERE c.published = 1 AND b.status = 'active' AND b.owner_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM listings l WHERE l.bill_id = b.id AND l.status='open')
    AND NOT EXISTS (SELECT 1 FROM auctions a WHERE a.bill_id = b.id AND a.status='open') LIMIT 1
`).get();
check('there is something a collector could buy', !!sellable, 'nothing listable');
if (sellable) market.listBill(sellable.owner_id, sellable.id, Math.max(1, sellable.value * 0.4));
for (let i = 0; i < 200; i++) if (bots.tick()) acted++;
check('a collector bought the listing',
  db.prepare("SELECT COUNT(*) c FROM bills b JOIN users u ON u.id = b.owner_id WHERE u.is_bot = 1 AND b.status='active'").get().c > 0);

for (let i = 0; i < 400; i++) if (bots.tick()) acted++;
check('bots kept acting', acted > 0, `${acted} actions`);
check('bots never leaked cash', Math.abs(market.totalCash() - WORLD) < 1e-6, String(market.totalCash()));
check('bots never broke the books', [coinId, singleId, dropId].every((c) => ledger.auditCoin(c).balanced));
check('nobody went negative', db.prepare('SELECT COUNT(*) c FROM users WHERE cash < 0').get().c === 0);
const botAuctions = db.prepare("SELECT COUNT(*) c FROM auctions a JOIN users u ON u.id = a.seller_id WHERE u.is_bot = 1").get().c;
const botBids = db.prepare("SELECT COUNT(*) c FROM bids b JOIN users u ON u.id = b.bidder_id WHERE u.is_bot = 1").get().c;
const botListings = db.prepare("SELECT COUNT(*) c FROM listings l JOIN users u ON u.id = l.seller_id WHERE u.is_bot = 1").get().c;
check('once they own something, bots resell it',
  botAuctions + botListings > 0, `auctions ${botAuctions}, listings ${botListings}`);

console.log(`\n${pass} passed, ${fail} failed\n`);
wipe();
process.exit(fail ? 1 : 0);
