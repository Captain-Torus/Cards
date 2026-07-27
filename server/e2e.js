// Exercises the real HTTP layer end to end, in-process on an ephemeral port.
// Run: node server/e2e.js
// Refuses to run unless pointed at a throwaway database.
if (!process.env.FACES_DB) {
  console.error('\n  Refusing to run: FACES_DB is not set.\n' +
    '  These tests wipe their database. Run them with `npm test`, which\n' +
    '  points them at a throwaway file, never your real cards.\n');
  process.exit(1);
}

import http from 'node:http';
import { createApp, errorHandler } from './app.js';
import { db } from './db.js';

db.exec('DELETE FROM events; DELETE FROM bills; DELETE FROM balances; DELETE FROM denominations; DELETE FROM coins;');

const app = createApp();
app.use(errorHandler);
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const port = server.address().port;

function call(method, path, body, userId = 1) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      { host: '127.0.0.1', port, path, method, headers: {
        'content-type': 'application/json',
        'x-user-id': String(userId),
        ...(payload ? { 'content-length': Buffer.byteLength(payload) } : {}),
      } },
      (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => resolve({ status: res.statusCode, body: d ? JSON.parse(d) : null }));
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

let pass = 0, fail = 0;
const check = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${label}`); }
  else { fail++; console.log(`  FAIL ${label} ${extra}`); }
};

console.log('\naccounts');
const users = await call('GET', '/api/users');
const humans = users.body.filter((u) => !u.is_bot);
const robots = users.body.filter((u) => u.is_bot);
check('four human accounts', humans.length === 4, JSON.stringify(humans.map((u) => u.handle)));
check('four bot accounts', robots.length === 4, JSON.stringify(robots.map((u) => u.handle)));
check('everyone starts with cash', users.body.every((u) => u.cash > 0));

console.log('\nlaunch');
const launched = await call('POST', '/api/coins', {
  name: 'Byron Bucks', ticker: 'BYRO', tagline: 'Legal tender for all debts',
  ink: '#16181d', paper: '#ffffff',
  denominations: [
    { value: 1, faceName: 'Mo the Cat', faceBio: 'Slept through the founding.' },
    { value: 5, faceName: 'Grandma Ruth', faceBio: 'Best pie in three counties.' },
    { value: 20, faceName: 'Old Blue', faceBio: 'A very good dog.' },
  ],
});
check('coin created', launched.status === 200 && launched.body.id > 0, JSON.stringify(launched.body));
const coinId = launched.body.id;

const dupe = await call('POST', '/api/coins', {
  name: 'Copycat', ticker: 'BYRO', supply: 5, denominations: [{ value: 1, faceName: 'x' }],
});
check('duplicate ticker rejected with 400', dupe.status === 400, JSON.stringify(dupe.body));
check('rejection explains itself', /already taken/i.test(dupe.body.error || ''), dupe.body.error);

const pub = await call('POST', `/api/collection/${coinId}/publish`, { listAll: false });
check('published over HTTP', pub.status === 200 && pub.body.published === true, JSON.stringify(pub.body));

console.log('\npieces exist without minting');
const coinAfter = await call('GET', `/api/coins/${coinId}`);
check('a piece per price', coinAfter.body.pieces.length === 3, `got ${coinAfter.body.pieces?.length}`);
check('the creator owns them', coinAfter.body.pieces.every((p) => p.owner_handle === 'byron'));
check('gallery stats come through', coinAfter.body.stats?.cards === 3, JSON.stringify(coinAfter.body.stats));
check('the collection is live', coinAfter.body.dropped === true);
check('books balance', coinAfter.body.audit.balanced, JSON.stringify(coinAfter.body.audit));

const twentyId = coinAfter.body.pieces.find((p) => p.value === 20).id;

console.log('\ncashing in and splitting');
const cashed = await call('POST', '/api/redeem', { billId: twentyId });
check('cash in returns the price', cashed.body.value === 20, JSON.stringify(cashed.body));
const again = await call('POST', '/api/redeem', { billId: twentyId });
check('cannot cash in twice', again.status === 400);

const reminted = await call('POST', '/api/mint', { coinId, value: 20, count: 1 });
check('tokens can be spent on a new piece', reminted.body.minted?.length === 1, JSON.stringify(reminted.body));
check('the retired serial was not reissued', reminted.body.minted[0].serial === 2);

const fiveId = coinAfter.body.pieces.find((p) => p.value === 5).id;
const split = await call('POST', '/api/change', { billId: fiveId, targetValue: 1 });
check('a 5 splits into five 1s', split.body.minted?.length === 5, JSON.stringify(split.body).slice(0, 100));
const mergeIds = split.body.minted.map((m) => m.id);
const merged = await call('POST', '/api/combine', { billIds: mergeIds, targetValue: 5 });
check('they merge back', merged.status === 200, JSON.stringify(merged.body));

console.log('\nediting');
const denomId = coinAfter.body.denominations.find((d) => d.value === 1).id;
const edit = await call('POST', `/api/piece/${denomId}`, { faceName: 'Renamed', faceBio: 'New story.' });
check('a piece edits', edit.status === 200 && edit.body.face_name === 'Renamed', JSON.stringify(edit.body));
const notMineEdit = await call('POST', `/api/piece/${denomId}`, { faceName: 'Nope' }, 2);
check('only the creator can edit', notMineEdit.status === 400);
const editColl = await call('POST', `/api/collection/${coinId}`, { tagline: 'edited' });
check('the collection edits', editColl.status === 200 && editColl.body.tagline === 'edited');

console.log('\nwallet');
const wallet = await call('GET', '/api/wallet');
check('wallet lists what you own', wallet.body.bills.length >= 2, `got ${wallet.body.bills.length}`);
check('bills arrive fully drawable', wallet.body.bills.every((b) =>
  b.coin_name && b.ticker && b.ink && b.paper && b.face_name && typeof b.value === 'number'));
check('rarity tags are parsed, not raw JSON', Array.isArray(wallet.body.bills[0].rarity_tags));
check('denominations are bundled for the change UI', wallet.body.denomsByCoin[coinId]?.length === 3);
const otherWallet = await call('GET', '/api/wallet', undefined, 2);
check('a different account sees an empty billfold', otherWallet.body.bills.length === 0);

console.log('\ncoin page');
const coin = await call('GET', `/api/coins/${coinId}`);
check('ledger is balanced', coin.body.audit.balanced, JSON.stringify(coin.body.audit));
check('loose + locked equals supply',
  Math.abs(coin.body.audit.loose + coin.body.audit.locked - coin.body.audit.supply) < 1e-9,
  JSON.stringify(coin.body.audit));
check('activity feed populated', coin.body.events.length >= 5, `got ${coin.body.events.length}`);
check('activity is newest first', coin.body.events[0].id > coin.body.events[1].id);

const missing = await call('GET', '/api/coins/9999');
check('unknown coin returns 404', missing.status === 404);

const noAuth = await call('GET', '/api/wallet', undefined, 999);
check('unknown account is rejected', noAuth.status === 400);

console.log(`\n${pass} passed, ${fail} failed\n`);
db.exec('DELETE FROM events; DELETE FROM bills; DELETE FROM balances; DELETE FROM denominations; DELETE FROM coins;');
server.close();
process.exit(fail ? 1 : 0);
