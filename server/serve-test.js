// Boots the real dev server as a child process and hits it over real HTTP --
// the same path the browser takes. This is what catches "404" and
// "cannot reach the server". Run: node server/serve-test.js
// Refuses to run unless pointed at a throwaway database.
if (!process.env.FACES_DB) {
  console.error('\n  Refusing to run: FACES_DB is not set.\n' +
    '  These tests wipe their database. Run them with `npm test`, which\n' +
    '  points them at a throwaway file, never your real cards.\n');
  process.exit(1);
}

import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

const PORT = 5199;
const base = `http://localhost:${PORT}`;

const child = spawn('node', ['server/dev.js'], {
  env: { ...process.env, PORT: String(PORT), FACES_DB: process.env.FACES_DB },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', (d) => (log += d));
child.stderr.on('data', (d) => (log += d));

let up = false;
for (let i = 0; i < 100; i++) {
  try {
    const r = await fetch(`${base}/api/users`);
    if (r.ok) { up = true; break; }
  } catch { /* not listening yet */ }
  await wait(250);
}

let pass = 0, fail = 0;
const check = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${label}`); }
  else { fail++; console.log(`  FAIL ${label} ${extra}`); }
};

check('server comes up on one port', up, log);

if (up) {
  const users = await fetch(`${base}/api/users`);
  check('GET /api/users', users.status === 200);

  const home = await fetch(base);
  const html = await home.text();
  check('GET / serves the app', home.status === 200 && html.includes('<div id="root">'), String(home.status));

  for (const route of ['/launch', '/wallet', '/coin/1']) {
    const r = await fetch(`${base}${route}`);
    check(`GET ${route} serves the app`, r.status === 200, String(r.status));
  }

  // The exact call that was returning 404.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  const form = new FormData();
  form.append('image', new Blob([png], { type: 'image/png' }), 'shot.png');
  const up1 = await fetch(`${base}/api/upload`, { method: 'POST', body: form, headers: { 'x-user-id': '1' } });
  const body = await up1.json();
  check('POST /api/upload', up1.status === 200 && body.url?.startsWith('/uploads/'), JSON.stringify(body));

  if (body.url) {
    const img = await fetch(`${base}${body.url}`);
    check('the uploaded image is served back', img.status === 200 && img.headers.get('content-type') === 'image/png',
      `${img.status} ${img.headers.get('content-type')}`);
  }

  const market = await fetch(`${base}/api/market`, { headers: { 'x-user-id': '1' } });
  const m = await market.json();
  check('GET /api/market', market.status === 200 && Array.isArray(m.listings), JSON.stringify(m).slice(0, 120));
  check('bots are running by default', m.bots === true);

  const nope = await fetch(`${base}/api/nonsense`);
  check('unknown API path 404s (not swallowed by the SPA)', nope.status === 404, String(nope.status));

  // ---- a full trade, over HTTP, the way the browser does it ----
  const as = (id, path, body) => fetch(`${base}/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', 'x-user-id': String(id) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, body: await r.json() }));

  const made = await as(1, '/coins', {
    name: 'Live Test', ticker: 'LIVE', symbol: '\u25c8', ink: '#ffffff', paper: '#3b82f6',
    denominations: [{ value: 10, faceName: 'One' }, { value: 11, faceName: 'Two' }, { value: 12, faceName: 'Three' }],
  });
  check('created a collection over HTTP', made.status === 200, JSON.stringify(made.body));
  const coinId = made.body.id;

  const draft = await as(1, `/coins/${coinId}`);
  check('a new set is a draft', draft.body.published === 0, String(draft.body.published));
  const early = await as(2, '/offer', { billId: draft.body.pieces[0].id, price: 5 });
  check('a draft cannot be traded', early.status === 400, JSON.stringify(early.body));

  const pub = await as(1, `/collection/${coinId}/publish`, { listAll: false });
  check('publishing works over HTTP', pub.status === 200, JSON.stringify(pub.body));

  const gallery = await as(1, `/coins/${coinId}`);
  check('pieces exist with no minting step', gallery.body.pieces?.length === 3,
    JSON.stringify(gallery.body.pieces?.length));
  check('the set reports its stats', gallery.body.stats?.cards === 3);
  const [n1, n2] = gallery.body.pieces;

  const listed = await as(1, '/list', { billId: n1.id, price: 55 });
  check('listed for sale', listed.status === 200 && listed.body.price === 55, JSON.stringify(listed.body));

  const seen = await as(2, '/market');
  check('the listing shows up on the market', seen.body.listings.some((l) => l.listing_id === listed.body.id));
  check('the listing carries its price symbol',
    seen.body.listings.find((l) => l.listing_id === listed.body.id)?.symbol === '\u25c8');

  // Bots are trading the whole time, so measure the change, not the total.
  const buyerBefore = (await as(2, '/wallet')).body.user.cash;
  const bought = await as(2, '/buy', { listingId: listed.body.id });
  check('another account bought it', bought.status === 200, JSON.stringify(bought.body));

  const buyerWallet = await as(2, '/wallet');
  check('it landed in the buyer wallet', buyerWallet.body.bills.some((b) => b.id === n1.id));
  check('the buyer was charged 55', Math.abs((buyerBefore - buyerWallet.body.user.cash) - 55) < 1e-6,
    `${buyerBefore} -> ${buyerWallet.body.user.cash}`);

  const bidderBefore = (await as(3, '/wallet')).body.user.cash;
  const offered = await as(3, '/offer', { billId: n2.id, price: 33 });
  check('a third account made an offer', offered.status === 200, JSON.stringify(offered.body));

  const ownerWallet = await as(1, '/wallet');
  check('the owner sees the incoming offer',
    ownerWallet.body.incoming.some((o) => o.offer_id === offered.body.id));

  const accepted = await as(1, '/offer/accept', { offerId: offered.body.id });
  check('the owner accepted', accepted.status === 200, JSON.stringify(accepted.body));

  const bidderWallet = await as(3, '/wallet');
  check('the bidder now owns it', bidderWallet.body.bills.some((b) => b.id === n2.id));
  check('the bidder paid exactly their bid 33',
    Math.abs((bidderBefore - bidderWallet.body.user.cash) - 33) < 1e-6,
    `${bidderBefore} -> ${bidderWallet.body.user.cash}`);

  // ---- auctions over HTTP ----
  const n3 = gallery.body.pieces[2];
  const auc = await as(1, '/auction', { billId: n3.id, startPrice: 25, minutes: 60, reserve: 0 });
  check('started an auction', auc.status === 200, JSON.stringify(auc.body));

  const low = await as(2, '/bid', { auctionId: auc.body.id, amount: 5 });
  check('a bid under the start price is refused', low.status === 400, JSON.stringify(low.body));

  const bid1 = await as(2, '/bid', { auctionId: auc.body.id, amount: 25 });
  check('a valid bid lands', bid1.status === 200, JSON.stringify(bid1.body));

  const aucList = await as(1, '/auctions');
  const mine = aucList.body.auctions.find((a) => a.auction_id === auc.body.id);
  check('the auction is listed with its top bid', mine?.top_bid === 25, JSON.stringify(mine?.top_bid));
  check('it reports time remaining', mine?.seconds_left > 0, String(mine?.seconds_left));

  // ---- editing over HTTP ----
  const denomId = gallery.body.denominations[0].id;
  const ed = await as(1, `/piece/${denomId}`, { faceName: 'Edited Name' });
  check('a piece edits over HTTP', ed.status === 200 && ed.body.face_name === 'Edited Name',
    JSON.stringify(ed.body).slice(0, 100));
  const edNo = await as(2, `/piece/${denomId}`, { faceName: 'Hijack' });
  check('a stranger cannot edit it', edNo.status === 400);

  // ---- a timed drop ----
  const future = new Date(Date.now() + 3600e3).toISOString();
  const drop = await as(1, '/coins', {
    name: 'Drop Test', ticker: 'DROPT', ink: '#ffffff', paper: '#111111', dropsAt: future,
    denominations: [{ value: 9, faceName: 'Soon' }],
  });
  check('scheduled a drop', drop.status === 200, JSON.stringify(drop.body));
  await as(1, `/collection/${drop.body.id}/publish`, { listAll: false });
  const dropView = await as(2, `/coins/${drop.body.id}`);
  check('it reads as not yet dropped', dropView.body.dropped === false);
  check('it counts down', dropView.body.seconds_to_drop > 0, String(dropView.body.seconds_to_drop));
  const beforeDrop = await as(1, '/list', { billId: dropView.body.pieces[0].id, price: 20 });
  check('it cannot be sold before it drops', beforeDrop.status === 400, JSON.stringify(beforeDrop.body));

  // ---- the bots ----
  // Look across every human account: byron's own pieces are tied up in an
  // auction and an undropped collection, so bot bids land elsewhere.
  let botActivity = null;
  for (let i = 0; i < 40; i++) {
    const wallets = await Promise.all([as(1, '/wallet'), as(2, '/wallet'), as(3, '/wallet')]);
    const botOffers = wallets.reduce((n, w) => n + w.body.incoming.filter((o) => o.buyer_is_bot).length, 0);
    const m2 = await as(1, '/market');
    const botListings = m2.body.listings.filter((l) => l.seller_is_bot).length;
    const botBids = m2.body.auctions.reduce((n, a) => n + (a.top_bidder && a.top_bidder !== 'byron' ? 1 : 0), 0);
    if (botOffers || botListings || botBids) {
      botActivity = { botOffers, botListings, botBids };
      break;
    }
    await wait(500);
  }
  check('bots started trading on their own', botActivity !== null,
    'no bot activity in 20s | server log: ' + log.slice(-300));
}

console.log(`\n${pass} passed, ${fail} failed\n`);
child.kill('SIGTERM');
process.exit(fail ? 1 : 0);
