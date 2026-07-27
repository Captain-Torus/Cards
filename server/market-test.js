// Market rules and cash conservation. node server/market-test.js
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
  DELETE FROM trades; DELETE FROM offers; DELETE FROM listings;
  DELETE FROM events; DELETE FROM bills; DELETE FROM balances;
  DELETE FROM denominations; DELETE FROM coins;
  UPDATE users SET cash = 10000;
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

const coinId = ledger.launchCoin(ALICE, {
  name: 'Test', ticker: 'TEST', symbol: '◈', ink: '#fff', paper: '#000',
  denominations: [{ value: 20, faceName: 'A' }, { value: 21, faceName: 'B' }, { value: 22, faceName: 'C' }],
});
ledger.publishSet(ALICE, coinId, { listAll: false });
const [nftA, nftB, nftC] = db.prepare(`
  SELECT b.*, d.value FROM bills b JOIN denominations d ON d.id = b.denom_id
  WHERE b.coin_id = ? AND b.status = 'active' ORDER BY d.value
`).all(coinId);

console.log('\nsymbol');
check('symbol is stored', db.prepare('SELECT symbol FROM coins WHERE id = ?').get(coinId).symbol === '◈');
const dollar = ledger.launchCoin(BOB, {
  name: 'Def', ticker: 'DEF', ink: '#fff', paper: '#000',
  denominations: [{ value: 1, faceName: 'One' }],
});
check('symbol defaults to $', db.prepare('SELECT symbol FROM coins WHERE id = ?').get(dollar).symbol === '$');
ledger.publishSet(BOB, dollar, { listAll: false });

console.log('\nlisting');
const listing = market.listBill(ALICE, nftA.id, 60);
check('listed at the asking price', listing.price === 60);
throws('cannot list the same card twice', () => market.listBill(ALICE, nftA.id, 70), /already listed/);
throws("cannot list what isn't yours", () => market.listBill(BOB, nftB.id, 10), /isn't yours/);
throws('price must be positive', () => market.listBill(ALICE, nftB.id, 0), /more than zero/);
throws('a card up for trade cannot be traded in', () => ledger.redeemBill(ALICE, nftA.id), /up for trade/);
throws('a card up for trade cannot be split', () => ledger.makeChange(ALICE, nftA.id, 4), /up for trade/);

console.log('\nbuying');
throws('cannot buy your own', () => market.buyListing(ALICE, listing.id), /your own/);
const aliceBefore = cash(ALICE), bobBefore = cash(BOB);
market.buyListing(BOB, listing.id);
check('the card changed hands', owner(nftA.id) === BOB);
check('buyer paid', cash(BOB) === bobBefore - 60);
check('seller was paid', cash(ALICE) === aliceBefore + 60);
check('no money created', Math.abs(market.totalCash() - WORLD) < 1e-6, String(market.totalCash()));
throws('cannot buy a sold listing', () => market.buyListing(CARL, listing.id), /got there first/);
check('the trade was recorded', db.prepare('SELECT COUNT(*) c FROM trades').get().c === 1);

console.log('\noffers hold the money aside');
const carlBefore = cash(CARL);
const offer = market.makeOffer(CARL, nftB.id, 40);
check('cash left the buyer immediately', cash(CARL) === carlBefore - 40);
check('world total still balances', Math.abs(market.totalCash() - WORLD) < 1e-6);
throws('cannot offer twice on one card', () => market.makeOffer(CARL, nftB.id, 50), /already have an offer/);
throws('cannot offer on your own', () => market.makeOffer(ALICE, nftB.id, 50), /already own/);
throws('cannot offer more cash than you have',
  () => market.makeOffer(CARL, nftC.id, 1e9), /Not enough cash/);

market.withdrawOffer(CARL, offer.id);
check('withdrawing refunds in full', cash(CARL) === carlBefore);
check('world total still balances after refund', Math.abs(market.totalCash() - WORLD) < 1e-6);

console.log('\naccepting');
const offer2 = market.makeOffer(CARL, nftB.id, 45);
const aliceBefore2 = cash(ALICE);
throws('only the owner can accept', () => market.acceptOffer(BOB, offer2.id), /isn't yours/);
market.acceptOffer(ALICE, offer2.id);
check('the card went to the bidder', owner(nftB.id) === CARL);
check('seller collected the held money', cash(ALICE) === aliceBefore2 + 45);
check('buyer paid nothing extra at accept time', cash(CARL) === carlBefore - 45);
check('world total balances', Math.abs(market.totalCash() - WORLD) < 1e-6);
throws('cannot accept twice', () => market.acceptOffer(ALICE, offer2.id), /no longer open/);

console.log('\ncompeting offers are refunded');
const bobBefore3 = cash(BOB), carlBefore3 = cash(CARL);
const loser = market.makeOffer(BOB, nftC.id, 30);
const winner = market.makeOffer(CARL, nftC.id, 50);
market.acceptOffer(ALICE, winner.id);
check('the losing bidder got their money back', cash(BOB) === bobBefore3);
check('the winner paid exactly their bid', cash(CARL) === carlBefore3 - 50);
check('the losing offer is closed',
  db.prepare('SELECT status FROM offers WHERE id = ?').get(loser.id).status === 'void');
check('world total balances', Math.abs(market.totalCash() - WORLD) < 1e-6);

console.log('\ndestroying a card refunds its bidders');
// Everything above changed hands, so this needs pieces Alice still owns.
const spareId = ledger.launchCoin(ALICE, {
  name: 'Spares', ticker: 'SPARE', ink: '#fff', paper: '#000',
  denominations: [{ value: 20, faceName: 'Half' }, { value: 30, faceName: 'D' }, { value: 40, faceName: 'E' }],
});
ledger.publishSet(ALICE, spareId, { listAll: false });
const spares = db.prepare(`
  SELECT b.*, d.value FROM bills b JOIN denominations d ON d.id = b.denom_id
  WHERE b.coin_id = ? AND b.status = 'active' ORDER BY d.value
`).all(spareId);
const nftD = spares.find((s) => s.value === 30);
const nftE = spares.find((s) => s.value === 40);

const bobBefore4 = cash(BOB);
market.makeOffer(BOB, nftD.id, 25);
check('money is held', cash(BOB) === bobBefore4 - 25);
ledger.redeemBill(ALICE, nftD.id);
check('cashing in refunds the bidder', cash(BOB) === bobBefore4);
check('world total balances', Math.abs(market.totalCash() - WORLD) < 1e-6);

const carlBefore5 = cash(CARL);
market.makeOffer(CARL, nftE.id, 15);
ledger.makeChange(ALICE, nftE.id, 20);
check('splitting refunds bidders too', cash(CARL) === carlBefore5);
check('world total balances', Math.abs(market.totalCash() - WORLD) < 1e-6);

console.log('\nledger is untouched by trading');
check('token supply still balances', ledger.auditCoin(coinId).balanced,
  JSON.stringify(ledger.auditCoin(coinId)));

console.log('\ncollectors');
const botIds = db.prepare('SELECT id FROM users WHERE is_bot = 1').all();
check('collectors exist', botIds.length === 4);

// They never make unsolicited offers now, so they need something put up
// deliberately before they can do anything at all.
let acted = 0;
for (let i = 0; i < 50; i++) if (bots.tick()) acted++;
check('collectors stay quiet when nothing is for trade', acted === 0, `${acted} actions`);
check('and they made no offers',
  db.prepare("SELECT COUNT(*) c FROM offers o JOIN users u ON u.id = o.buyer_id WHERE u.is_bot = 1").get().c === 0);

const spare = db.prepare(`
  SELECT b.id, d.value FROM bills b JOIN denominations d ON d.id = b.denom_id
  WHERE b.owner_id = ? AND b.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM listings l WHERE l.bill_id = b.id AND l.status='open') LIMIT 1
`).get(ALICE);
if (spare) market.listBill(ALICE, spare.id, Math.max(1, spare.value * 0.4));

for (let i = 0; i < 200; i++) if (bots.tick()) acted++;
check('once something is listed they act', acted > 0, `${acted} actions`);
check('collectors never broke cash conservation',
  Math.abs(market.totalCash() - WORLD) < 1e-6, String(market.totalCash()));
check('collectors never broke the token ledger', ledger.auditCoin(coinId).balanced);
const botOwned = db.prepare("SELECT COUNT(*) c FROM bills b JOIN users u ON u.id = b.owner_id WHERE u.is_bot = 1 AND b.status='active'").get().c;
check('a collector bought the listing', botOwned > 0, `owned ${botOwned}`);
check('no collector went into negative cash',
  db.prepare('SELECT COUNT(*) c FROM users WHERE cash < 0').get().c === 0);

console.log(`\n${pass} passed, ${fail} failed\n`);
wipe();
process.exit(fail ? 1 : 0);
