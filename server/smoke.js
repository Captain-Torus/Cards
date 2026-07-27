// Ledger rules. Run: node server/smoke.js
// Refuses to run unless pointed at a throwaway database.
if (!process.env.FACES_DB) {
  console.error('\n  Refusing to run: FACES_DB is not set.\n' +
    '  These tests wipe their database. Run them with `npm test`, which\n' +
    '  points them at a throwaway file, never your real cards.\n');
  process.exit(1);
}

import { db } from './db.js';
import * as ledger from './ledger.js';
import { gradeSerial } from './rarity.js';

const wipe = () => db.exec(`
  DELETE FROM bids; DELETE FROM auctions; DELETE FROM trades; DELETE FROM offers;
  DELETE FROM listings; DELETE FROM events; DELETE FROM bills; DELETE FROM balances;
  DELETE FROM denominations; DELETE FROM coins;
`);
wipe();

let pass = 0, fail = 0;
const check = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${label}`); }
  else { fail++; console.log(`  FAIL ${label} ${extra}`); }
};
const throws = (label, fn) => {
  try { fn(); fail++; console.log(`  FAIL ${label} (expected an error)`); }
  catch { pass++; console.log(`  ok   ${label}`); }
};

console.log('\ncreating a collection');
const coinId = ledger.launchCoin(1, {
  name: 'Byron Bucks', ticker: 'BYRO', tagline: 'art', symbol: '$',
  ink: '#16181d', paper: '#ffffff',
  denominations: [
    { value: 1, faceName: 'Mo the Cat' },
    { value: 5, faceName: 'Grandma Ruth' },
    { value: 20, faceName: 'The Dog' },
  ],
});
const coin = db.prepare('SELECT * FROM coins WHERE id = ?').get(coinId);
check('supply is the sum of the piece prices', coin.supply === 26, String(coin.supply));
check('nothing is left unspent', ledger.getBalance(1, coinId) === 0);
check('a piece exists for every price',
  db.prepare("SELECT COUNT(*) c FROM bills WHERE coin_id = ? AND status='active'").get(coinId).c === 3);
check('books balance', ledger.auditCoin(coinId).balanced);
throws('duplicate ticker rejected', () =>
  ledger.launchCoin(1, { name: 'x', ticker: 'BYRO', ink: '#000', paper: '#fff', denominations: [{ value: 1, faceName: 'a' }] }));
throws('duplicate price rejected', () =>
  ledger.launchCoin(1, { name: 'x', ticker: 'DUPE', ink: '#000', paper: '#fff', denominations: [{ value: 1, faceName: 'a' }, { value: 1, faceName: 'b' }] }));
throws('a piece needs a name', () =>
  ledger.launchCoin(1, { name: 'x', ticker: 'NONAME', ink: '#000', paper: '#fff', denominations: [{ value: 1, faceName: '' }] }));

console.log('\ncashing in returns spendable tokens');
const twenty = db.prepare(`
  SELECT b.* FROM bills b JOIN denominations d ON d.id = b.denom_id
  WHERE b.coin_id = ? AND d.value = 20
`).get(coinId);
ledger.redeemBill(1, twenty.id);
check('face value came back', ledger.getBalance(1, coinId) === 20);
check('books balance after cashing in', ledger.auditCoin(coinId).balanced);
check('the piece is retired',
  db.prepare('SELECT status FROM bills WHERE id = ?').get(twenty.id).status === 'retired');
throws('cannot cash in twice', () => ledger.redeemBill(1, twenty.id));
throws("cannot cash in someone else's", () => ledger.redeemBill(2, twenty.id));

console.log('\nminting');
const minted = ledger.mintBills(1, coinId, 20, 1);
check('a new piece was minted', minted.length === 1);
check('the retired serial was NOT reissued', minted[0].serial === 2, String(minted[0].serial));
check('tokens were spent', ledger.getBalance(1, coinId) === 0);
throws('cannot mint without tokens', () => ledger.mintBills(1, coinId, 20, 1));
throws('cannot mint a price that does not exist', () => ledger.mintBills(1, coinId, 7, 1));

console.log('\nbatch minting gives distinct serials');
ledger.redeemBill(1, minted[0].id);
const batch = ledger.mintBills(1, coinId, 1, 5);
check('five pieces minted', batch.length === 5);
check('serials are all different', new Set(batch.map((b) => b.serial)).size === 5,
  JSON.stringify(batch.map((b) => b.serial)));
check('books balance after a batch', ledger.auditCoin(coinId).balanced);

console.log('\nsplitting and merging');
const five = db.prepare(`
  SELECT b.* FROM bills b JOIN denominations d ON d.id = b.denom_id
  WHERE b.coin_id = ? AND d.value = 5 AND b.status = 'active'
`).get(coinId);
const split = ledger.makeChange(1, five.id, 1);
check('a 5 splits into five 1s', split.length === 5);
check('books balance after a split', ledger.auditCoin(coinId).balanced);
throws('cannot split a retired piece', () => ledger.makeChange(1, five.id, 1));
throws('a 5 does not divide into 2s', () => {
  const f = db.prepare(`SELECT b.* FROM bills b JOIN denominations d ON d.id=b.denom_id
    WHERE b.coin_id=? AND d.value=5 AND b.status='active'`).get(coinId);
  ledger.makeChange(1, f.id, 2);
});

const merged = ledger.combineBills(1, split.map((s) => s.id), 5);
check('five 1s merge back into a 5', !!merged.id);
check('books balance after a merge', ledger.auditCoin(coinId).balanced);
throws('cannot merge things that do not add up', () => {
  const ones = db.prepare(`SELECT b.id FROM bills b JOIN denominations d ON d.id=b.denom_id
    WHERE b.coin_id=? AND d.value=1 AND b.status='active' LIMIT 2`).all(coinId).map((r) => r.id);
  ledger.combineBills(1, ones, 5);
});

console.log('\nediting');
const denom = db.prepare('SELECT * FROM denominations WHERE coin_id = ? AND value = 1').get(coinId);
ledger.editPiece(1, denom.id, { faceName: 'Mo, Renamed', faceBio: 'Still asleep.' });
check('the piece renamed',
  db.prepare('SELECT face_name FROM denominations WHERE id = ?').get(denom.id).face_name === 'Mo, Renamed');
check('books still balance after an edit', ledger.auditCoin(coinId).balanced);

console.log('\nrarity grading');
const codes = (n, star = false) => gradeSerial(n, star).map((t) => t.code);
check('1 -> FIRST', codes(1).includes('FIRST'));
check('7 -> ULTRA_LOW', codes(7).includes('ULTRA_LOW'));
check('88 -> LOW', codes(88).includes('LOW'));
check('55555555 -> SOLID', codes(55555555).includes('SOLID'));
check('12345678 -> LADDER', codes(12345678).includes('LADDER'));
check('12344321 -> RADAR', codes(12344321).includes('RADAR'));
check('19801980 -> REPEATER', codes(19801980).includes('REPEATER'));
check('star flag adds STAR', codes(4213712, true).includes('STAR'));
check('ordinary serial gets nothing', codes(46281937).length === 0);

console.log(`\n${pass} passed, ${fail} failed\n`);
wipe();
process.exit(fail ? 1 : 0);
