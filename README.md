# 🃏 Cards

An online trading card maker. Design your own sets, put a picture on each card, give each one a price. Every
card exists the moment you make it.

Sell at a fixed price, run a timed auction, or take offers. Four bots trade
alongside you. Fully simulated: real server, real database, no blockchain and no
real money.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
```

One process, one port. Pick an account from the dropdown top-right — there's no
login, you just choose who you are.

## What you can make

- **A collection** — several pieces, each with its own price
- **A single piece** — one artwork on its own, marked *1 of 1*
- **A timed drop** — either of the above, visible but locked until the clock
  runs out

Every card has one square slot. Click it, drag an image onto it, or take a
screenshot and press ⌘V anywhere on the create page. Any image up to 20 MB.

## The collection page

A gallery: every piece, who owns it, what it costs, what it last sold for.
Click a piece to open it full size with its story and buy / bid / offer.

If it's yours, **Edit collection** turns every card into an editable one —
picture, name, description and price. Price only changes while you still own the
piece and nothing is riding on it; the books rebalance automatically when it
does.

## Trading

| Action | What happens |
|---|---|
| **Sell** | Fixed price. Anyone can buy it instantly. |
| **Auction** | Timed. Highest bid wins if it clears your reserve. |
| **Offer** | A standing bid on anything, listed or not. |
| **Cash in** | Destroy a piece for its price in tokens. Its serial retires forever. |
| **Split / Merge** | Break a piece into smaller ones, or fuse them back. |

## Your cards are backed up automatically

Every time the app starts, it snapshots the database and all uploaded pictures
into iCloud Drive (`faces-backups/`), keeping the last 30. Nothing to remember.
Run one by hand any time with `npm run backup`.

To restore: copy `faces.db` and `uploads/` from a snapshot back into the
project, deleting any leftover `faces.db-wal` and `faces.db-shm` first.

## Test it

```bash
npm test           # 202 checks, including booting the real server over HTTP
npm run specimen   # renders specimen.html, a sheet of sample cards
```

The tests wipe their database, so they refuse to run unless pointed at a
throwaway file. `npm test` does that for you — they can never touch real cards.

## How it works

Two invariants govern everything, each asserted inside its own transaction
before it commits.

The ledger, in `server/ledger.js`:

```
unspent tokens + the price of every piece held == total supply
```

The market, in `server/market.js`:

```
everyone's cash + money held in open offers + money held in live bids == constant
```

Offers and auction bids move your money aside the moment you make them, so
every standing bid is guaranteed payable. If a piece is sold to someone else,
destroyed, split or merged, every losing bidder is refunded automatically.

### Rarity

Serials are assigned per piece and never reused, so cashing something in
quietly makes the surviving low serials rarer. `server/rarity.js` grades every
serial as it's created: First Ever, Solid, Ultra Low, Ladder, Star (1 in 500),
Radar, Repeater, Low, Binary.

### Bots

`flipper`, `hodler`, `sniper`, `whale` — each weighting rarity differently, so
they disagree on price. They bid on your pieces, buy listings they think are
cheap, bid in auctions, run their own, and accept offers that beat their
valuation. Toggle from the Market page.

They can only acquire a piece by buying one, so they stay quiet until somebody
sells them something.

### Layout

```
server/
  ledger.js         creating, editing, splitting, merging — pure, no HTTP
  market.js         listings, offers, auctions — cash conservation
  rarity.js         serial grading — pure
  bots.js           four autonomous traders
  db.js             SQLite schema
  routes.js         REST API
  dev.js            API + Vite on one port
  smoke.js e2e.js market-test.js auction-test.js upload-test.js serve-test.js
src/
  components/Banknote.tsx   the card
  components/FaceDrop.tsx   the slot: click, drag, or paste
  components/Countdown.tsx  live timers for auctions and drops
  pages/Explore.tsx         every collection
  pages/CoinPage.tsx        the gallery, with edit mode
  pages/Launch.tsx          create a collection, a single, or a drop
  pages/Market.tsx          buy now, auctions, recent sales
  pages/Billfold.tsx        what you own: sell, auction, offers
```

## Status

Minting is off the main path — pieces are created with their collection. Say
the word and it comes back.

**Next:** price history charts and per-collection floor tracking.
