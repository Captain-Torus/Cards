import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useShell } from '../App';
import { Banknote } from '../components/Banknote';
import { PriceInput, money } from '../components/PriceInput';
import { Countdown } from '../components/Countdown';
import type { Auction, Listing, MarketData, Trade } from '../types';

type Sort = 'newest' | 'cheap' | 'dear' | 'rare' | 'premium';

/** How far above the NFT's own price it's being sold for. */
const premium = (l: Listing) => (l.value > 0 ? l.price / l.value : 0);

const SORTS: { key: Sort; label: string; cmp: (a: Listing, b: Listing) => number }[] = [
  { key: 'newest', label: 'Newest', cmp: (a, b) => b.listing_id - a.listing_id },
  { key: 'cheap', label: 'Cheapest', cmp: (a, b) => a.price - b.price },
  { key: 'dear', label: 'Priciest', cmp: (a, b) => b.price - a.price },
  { key: 'rare', label: 'Rarest', cmp: (a, b) => b.rarity_score - a.rarity_score || a.serial - b.serial },
  { key: 'premium', label: 'Best value', cmp: (a, b) => premium(a) - premium(b) },
];

export function Market() {
  const { revision, refresh, toast, user } = useShell();
  const [data, setData] = useState<MarketData | null>(null);
  const [sort, setSort] = useState<Sort>('newest');
  const [busy, setBusy] = useState<number | null>(null);
  const [offering, setOffering] = useState<Listing | null>(null);
  const [bidding, setBidding] = useState<Auction | null>(null);
  const [tab, setTab] = useState<'buy' | 'auctions'>('buy');

  const load = useCallback(() => { api.market().then(setData).catch(() => setData(null)); }, []);

  useEffect(load, [load, revision]);

  // The bots trade on their own, so the page keeps itself current.
  useEffect(() => {
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);

  const sorted = useMemo(
    () => (data ? [...data.listings].sort(SORTS.find((s) => s.key === sort)!.cmp) : []),
    [data, sort]
  );

  if (!data) return <p className="text-[#8fa89a]">Loading…</p>;

  async function buy(listing: Listing) {
    setBusy(listing.listing_id);
    try {
      await api.buy(listing.listing_id);
      toast(`Bought ${listing.face_name} #${String(listing.serial).padStart(4, '0')} for ${money(listing.price)}.`);
      refresh();
    } catch (err) {
      toast((err as Error).message, 'err');
    } finally {
      setBusy(null);
    }
  }

  async function toggleBots() {
    try {
      const { running } = await api.setBots(!data!.bots);
      toast(running ? 'Collectors are trading.' : 'Collectors stopped.');
      load();
    } catch (err) {
      toast((err as Error).message, 'err');
    }
  }

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4 mb-7">
        <div>
          <h1 className="text-4xl font-bold tracking-tight">Trading Post</h1>
          <p className="text-[#9fb8a8] mt-1">
            {data.listings.length} up for trade. Every card can be traded in for its book value,
            so that's the floor — everything above it is what the serial is worth.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="panel px-4 py-2.5">
            <div className="label mb-0.5">Your cash</div>
            <div className="text-xl font-bold text-brass-300">{money(data.cash)}</div>
          </div>
          <button
            className={`btn ${data.bots ? 'btn-primary' : 'btn-ghost'}`}
            onClick={toggleBots}
            title="Four collectors that bid, buy and resell on their own"
          >
            {data.bots ? '🤖 Collectors on' : '🤖 Collectors off'}
          </button>
        </div>
      </header>

      <div className="grid gap-7 lg:grid-cols-[minmax(0,1fr)_300px] items-start">
        <div>
          <div className="flex items-center gap-1 panel p-1 mb-5 w-fit">
            {(['buy', 'auctions'] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  tab === t ? 'bg-brass-400 text-[#23180a]' : 'text-[#9fb8a8] hover:text-[#e8efe9]'
                }`}>
                {t === 'buy' ? `Buy now (${data.listings.length})` : `Auctions (${data.auctions.length})`}
              </button>
            ))}
          </div>

          {tab === 'auctions' ? (
            !data.auctions.length ? (
              <div className="panel p-14 text-center">
                <div className="text-5xl mb-4">⏳</div>
                <h2 className="text-2xl font-bold mb-2">No auctions running</h2>
                <p className="text-[#9fb8a8]">Start one from My Binder, or wait for a collector to.</p>
              </div>
            ) : (
              <div className="billfold">
                {data.auctions.map((a) => {
                  const mine = a.seller_id === user?.id;
                  const leading = a.top_bidder_id === user?.id;
                  return (
                    <div key={a.auction_id} className="w-[300px]">
                      <Banknote bill={a} scale={1} />
                      <div className="mt-3">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-bold text-lg">
                            {a.top_bid != null ? money(a.top_bid) : money(a.start_price)}
                          </span>
                          <span className="text-xs text-brass-300 font-semibold">
                            <Countdown seconds={a.seconds_left} onDone={load} />
                          </span>
                        </div>
                        <div className="text-[11px] text-[#8fa89a] mt-0.5">
                          {a.bid_count} {a.bid_count === 1 ? 'bid' : 'bids'}
                          {a.top_bidder && <> · leading {a.top_bidder}</>}
                          {' · '}{a.seller_is_bot ? '🤖' : ''}@{a.seller_handle}
                        </div>
                        {mine ? (
                          <p className="text-xs text-[#7d968a] mt-2">Your auction.</p>
                        ) : (
                          <button className={`btn w-full mt-2 ${leading ? 'btn-ghost' : 'btn-primary'}`}
                            onClick={() => setBidding(a)}>
                            {leading ? "You're winning · raise" : 'Place bid'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (<>
          <div className="flex items-center gap-1 panel p-1 mb-5 w-fit">
            {SORTS.map((s) => (
              <button key={s.key} onClick={() => setSort(s.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  sort === s.key ? 'bg-brass-400 text-[#23180a]' : 'text-[#9fb8a8] hover:text-[#e8efe9]'
                }`}>
                {s.label}
              </button>
            ))}
          </div>

          {!sorted.length ? (
            <div className="panel p-14 text-center">
              <div className="text-5xl mb-4">🏷️</div>
              <h2 className="text-2xl font-bold mb-2">Nothing up for trade</h2>
              <p className="text-[#9fb8a8] mb-6">
                Put one of yours up, or switch the collectors on and wait — they trade on their own.
              </p>
              <Link to="/wallet" className="btn btn-primary inline-block">Open my binder</Link>
            </div>
          ) : (
            <div className="billfold">
              {sorted.map((l) => {
                const mine = l.owner_id === user?.id;
                const over = premium(l);
                return (
                  <div key={l.listing_id} className="w-[300px]">
                    <Banknote bill={l} scale={1} />
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-lg leading-tight">{money(l.price)}</div>
                        <div className="text-[11px] text-[#8fa89a] truncate">
                          {over >= 1
                            ? `${over.toFixed(1)}× book value`
                            : `under book value`}
                          {' · '}
                          {l.seller_is_bot ? '🤖' : ''}@{l.seller_handle}
                        </div>
                      </div>
                      {mine ? (
                        <span className="text-xs text-[#7d968a] shrink-0">yours</span>
                      ) : (
                        <div className="flex gap-1.5 shrink-0">
                          <button className="btn btn-ghost !px-2.5" onClick={() => setOffering(l)}>Offer</button>
                          <button className="btn btn-primary" disabled={busy === l.listing_id}
                            onClick={() => buy(l)}>
                            {busy === l.listing_id ? '…' : 'Buy'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          </>)}
        </div>

        <aside className="panel p-5 lg:sticky lg:top-24">
          <h2 className="font-bold mb-3">Recent trades</h2>
          {!data.trades.length ? (
            <p className="text-sm text-[#7d968a]">No trades yet.</p>
          ) : (
            <ul className="space-y-2.5 text-sm max-h-[560px] overflow-y-auto">
              {data.trades.map((t: Trade, i) => (
                <li key={i} className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-md overflow-hidden shrink-0 flex items-center justify-center text-[9px] font-bold"
                    style={{ background: t.paper, color: t.ink }}>
                    {t.image_url ? <img src={t.image_url} alt="" className="w-full h-full object-cover" />
                      : t.face_name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate">
                      <span className="font-semibold">{money(t.price)}</span>
                      <span className="text-[#8fa89a]"> · {t.face_name} #{String(t.serial).padStart(4, '0')}</span>
                    </div>
                    <div className="text-[11px] text-[#7d968a] truncate">
                      {t.seller_is_bot ? '🤖' : ''}@{t.seller_handle} → {t.buyer_is_bot ? '🤖' : ''}@{t.buyer_handle}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>

      {bidding && (
        <BidDialog
          auction={bidding}
          onClose={() => setBidding(null)}
          onDone={(msg) => { toast(msg); setBidding(null); load(); refresh(); }}
          onError={(msg) => toast(msg, 'err')}
        />
      )}

      {offering && (
        <OfferDialog
          listing={offering}
          onClose={() => setOffering(null)}
          onDone={(msg) => { toast(msg); setOffering(null); refresh(); }}
          onError={(msg) => toast(msg, 'err')}
        />
      )}
    </>
  );
}

function OfferDialog({ listing, onClose, onDone, onError }: {
  listing: Listing;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [price, setPrice] = useState(String(Math.max(1, Math.round(listing.price * 0.8))));
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await api.offer(listing.id, Number(price));
      onDone(`Offered ${money(Number(price))} for #${String(listing.serial).padStart(4, '0')}.`);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-6" onClick={onClose}>
      <div className="panel p-6 w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-xl font-bold mb-1">Make an offer</h2>
        <p className="text-sm text-[#9fb8a8] mb-4">
          {listing.face_name} #{String(listing.serial).padStart(4, '0')} · asking {money(listing.price)}
        </p>
        <label className="label">Your offer</label>
        <PriceInput value={price} onChange={setPrice} autoFocus onEnter={submit} />
        <p className="text-xs text-[#7d968a] mt-2">
          The money is set aside while the offer stands. Withdraw any time to get it back.
        </p>
        <div className="flex gap-2 mt-5">
          <button className="btn btn-primary flex-1" disabled={busy || !(Number(price) > 0)} onClick={submit}>
            {busy ? 'Offering…' : 'Make offer'}
          </button>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function BidDialog({ auction, onClose, onDone, onError }: {
  auction: Auction;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  // 5% over the standing bid is the smallest raise the server will take.
  const minimum = auction.top_bid != null
    ? Math.round(auction.top_bid * 1.05 * 100) / 100
    : auction.start_price;
  const [amount, setAmount] = useState(String(minimum));
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await api.bid(auction.auction_id, Number(amount));
      onDone(`Bid ${money(Number(amount))} on ${auction.face_name}.`);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-6" onClick={onClose}>
      <div className="panel p-6 w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-xl font-bold mb-1">Bid on {auction.face_name}</h2>
        <p className="text-sm text-[#9fb8a8] mb-4">
          {auction.top_bid != null
            ? `${money(auction.top_bid)} standing · ${auction.bid_count} bids`
            : 'No bids yet'}
          {' · ends in '}<Countdown seconds={auction.seconds_left} />
        </p>
        <label className="label">Your bid — at least {money(minimum)}</label>
        <PriceInput value={amount} onChange={setAmount} autoFocus onEnter={submit} />
        <p className="text-xs text-[#7d968a] mt-2">
          Held aside while you're winning. If someone outbids you it comes straight back.
        </p>
        <div className="flex gap-2 mt-5">
          <button className="btn btn-primary flex-1" disabled={busy || Number(amount) < minimum} onClick={submit}>
            {busy ? 'Bidding…' : 'Place bid'}
          </button>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
