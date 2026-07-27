import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useShell } from '../App';
import { Banknote } from '../components/Banknote';
import { PriceInput, money } from '../components/PriceInput';
import { Countdown } from '../components/Countdown';
import type { Bill, Offer, Wallet } from '../types';

type Sort = 'rarity' | 'value' | 'serial' | 'newest';

const SORTS: { key: Sort; label: string; cmp: (a: Bill, b: Bill) => number }[] = [
  { key: 'rarity', label: 'Rarest', cmp: (a, b) => b.rarity_score - a.rarity_score || a.serial - b.serial },
  { key: 'value', label: 'Price', cmp: (a, b) => b.value - a.value || a.serial - b.serial },
  { key: 'serial', label: 'Lowest serial', cmp: (a, b) => a.serial - b.serial },
  { key: 'newest', label: 'Newest', cmp: (a, b) => b.id - a.id },
];

const serial = (n: number) => `#${String(n).padStart(4, '0')}`;

export function Billfold() {
  const { revision, refresh, toast } = useShell();
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [sort, setSort] = useState<Sort>('rarity');
  const [busy, setBusy] = useState(false);
  const [selling, setSelling] = useState<Bill | null>(null);
  const [auctioning, setAuctioning] = useState<Bill | null>(null);

  useEffect(() => {
    api.wallet().then((w) => {
      setWallet(w);
      const live = new Set(w.bills.map((b) => b.id));
      setSelected((s) => s.filter((id) => live.has(id)));
    }).catch(() => setWallet(null));
  }, [revision]);

  // Bots make offers while you're looking at the page.
  useEffect(() => {
    const t = setInterval(() => { api.wallet().then(setWallet).catch(() => {}); }, 5000);
    return () => clearInterval(t);
  }, []);

  const byCoin = useMemo(() => {
    if (!wallet) return [];
    const cmp = SORTS.find((s) => s.key === sort)!.cmp;
    const groups = new Map<number, Bill[]>();
    for (const bill of wallet.bills) {
      if (!groups.has(bill.coin_id)) groups.set(bill.coin_id, []);
      groups.get(bill.coin_id)!.push(bill);
    }
    return [...groups.entries()].map(([coinId, bills]) => ({ coinId, bills: [...bills].sort(cmp) }));
  }, [wallet, sort]);

  if (!wallet) return <p className="text-[#8fa89a]">Loading…</p>;

  const selectedBills = wallet.bills.filter((b) => selected.includes(b.id));

  const run = async (fn: () => Promise<unknown>, done: (r: any) => string) => {
    setBusy(true);
    try {
      toast(done(await fn()));
      setSelected([]);
      refresh();
    } catch (err) {
      toast((err as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: number) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4 mb-7">
        <div>
          <h1 className="text-4xl font-bold tracking-tight">@{wallet.user.handle}'s NFTs</h1>
          <p className="text-[#9fb8a8] mt-1">
            {wallet.bills.length} {wallet.bills.length === 1 ? 'NFT' : 'NFTs'} · {money(wallet.user.cash)} cash
          </p>
        </div>

        <div className="flex items-center gap-1 panel p-1">
          {SORTS.map((s) => (
            <button key={s.key} onClick={() => setSort(s.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                sort === s.key ? 'bg-brass-400 text-[#23180a]' : 'text-[#9fb8a8] hover:text-[#e8efe9]'
              }`}>
              {s.label}
            </button>
          ))}
        </div>
      </header>

      {wallet.incoming.length > 0 && (
        <section className="panel p-5 mb-6 border-brass-400/40">
          <h2 className="font-bold mb-1">
            {wallet.incoming.length} {wallet.incoming.length === 1 ? 'offer' : 'offers'} on your NFTs
          </h2>
          <p className="text-xs text-[#7d968a] mb-4">
            The money is already set aside — accepting pays you instantly.
          </p>
          <ul className="space-y-2">
            {wallet.incoming.map((o) => (
              <OfferRow key={o.offer_id} offer={o} kind="incoming" busy={busy}
                onAccept={() => run(() => api.acceptOffer(o.offer_id),
                  () => `Sold ${o.face_name} ${serial(o.serial)} for ${money(o.price)}.`)} />
            ))}
          </ul>
        </section>
      )}

      {wallet.outgoing.length > 0 && (
        <section className="panel p-5 mb-6">
          <h2 className="font-bold mb-1">Your offers</h2>
          <p className="text-xs text-[#7d968a] mb-4">
            {money(wallet.outgoing.reduce((t, o) => t + o.price, 0))} set aside. Withdraw to get it back.
          </p>
          <ul className="space-y-2">
            {wallet.outgoing.map((o) => (
              <OfferRow key={o.offer_id} offer={o} kind="outgoing" busy={busy}
                onWithdraw={() => run(() => api.withdrawOffer(o.offer_id),
                  (r: any) => `Withdrew — ${money(r.refunded)} back in your pocket.`)} />
            ))}
          </ul>
        </section>
      )}

      {wallet.balances.length > 0 && (
        <section className="panel p-5 mb-7">
          <h2 className="label mb-3">Tokens — spend these to mint</h2>
          <div className="flex flex-wrap gap-3">
            {wallet.balances.map((b) => (
              <Link key={b.coin_id} to={`/coin/${b.coin_id}`}
                className="rounded-xl px-4 py-3 border border-white/10 hover:border-brass-400/50 transition"
                style={{ background: `linear-gradient(135deg, ${b.paper}22, transparent)` }}>
                <div className="text-xl font-bold">
                  {b.amount.toLocaleString()} <span className="text-sm">{b.ticker}</span>
                </div>
                <div className="text-xs text-[#8fa89a]">{b.name} →</div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {!wallet.bills.length ? (
        <div className="panel p-14 text-center">
          <div className="text-5xl mb-4">💎</div>
          <h2 className="text-2xl font-bold mb-2">No NFTs yet</h2>
          <p className="text-[#9fb8a8] mb-6">Mint one from a collection, or buy one on the market.</p>
          <div className="flex gap-2 justify-center">
            <Link to="/" className="btn btn-primary">Browse collections</Link>
            <Link to="/market" className="btn btn-ghost">Go to market</Link>
          </div>
        </div>
      ) : (
        <div className="space-y-9 pb-40">
          {byCoin.map(({ coinId, bills }) => (
            <section key={coinId}>
              <h2 className="text-xl font-bold mb-4 flex items-center gap-3">
                {bills[0].coin_name}
                <span className="text-xs text-[#7d968a] font-normal">
                  {bills.length} {bills.length === 1 ? 'NFT' : 'NFTs'}
                </span>
              </h2>
              <div className="billfold">
                {bills.map((bill, i) => {
                  const listed = wallet.listingByBill[bill.id];
                  const auction = wallet.auctionByBill[bill.id];
                  return (
                    <div key={bill.id} className="deal-in relative"
                      style={{ animationDelay: `${Math.min(i, 12) * 28}ms` }}>
                      <Banknote
                        bill={bill}
                        scale={0.72}
                        selected={selected.includes(bill.id)}
                        onClick={() => toggle(bill.id)}
                      />
                      {listed && (
                        <div className="absolute -bottom-2 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-full
                                        bg-brass-400 text-[#23180a] text-[11px] font-bold whitespace-nowrap shadow-lg">
                          For sale · {money(listed.price)}
                        </div>
                      )}
                      {auction && (
                        <div className="absolute -bottom-2 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-full
                                        bg-[#5b21b6] text-white text-[11px] font-bold whitespace-nowrap shadow-lg">
                          Auction · {auction.top_bid != null ? money(auction.top_bid) : 'no bids'}
                          {' · '}<Countdown seconds={auction.seconds_left} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {selectedBills.length > 0 && (
        <ActionBar
          bills={selectedBills}
          wallet={wallet}
          busy={busy}
          onClear={() => setSelected([])}
          onSell={(b) => setSelling(b)}
          onAuction={(b) => setAuctioning(b)}
          onUnlist={(listingId) => run(() => api.unlist(listingId), () => 'Taken off the market.')}
          onRedeem={(b) => run(() => api.redeem(b.id), (r: any) =>
            `Cashed in ${serial(r.serial)} for ${r.value} ${b.ticker}. That serial is gone forever.`)}
          onChange={(b, target) => run(() => api.change(b.id, target), (r: any) =>
            `Split into ${r.minted.length}× ${target}.`)}
          onCombine={(ids, target) => run(() => api.combine(ids, target), (r: any) =>
            `Merged into a ${target} — serial ${serial(r.minted.serial)}.`)}
        />
      )}

      {auctioning && (
        <AuctionDialog
          bill={auctioning}
          onClose={() => setAuctioning(null)}
          onDone={(msg) => { toast(msg); setAuctioning(null); setSelected([]); refresh(); }}
          onError={(msg) => toast(msg, 'err')}
        />
      )}

      {selling && (
        <SellDialog
          bill={selling}
          onClose={() => setSelling(null)}
          onDone={(msg) => { toast(msg); setSelling(null); setSelected([]); refresh(); }}
          onError={(msg) => toast(msg, 'err')}
        />
      )}
    </>
  );
}

function OfferRow({ offer, kind, busy, onAccept, onWithdraw }: {
  offer: Offer;
  kind: 'incoming' | 'outgoing';
  busy: boolean;
  onAccept?: () => void;
  onWithdraw?: () => void;
}) {
  const who = kind === 'incoming' ? offer.buyer_handle : offer.owner_handle;
  const isBot = kind === 'incoming' && offer.buyer_is_bot;

  return (
    <li className="flex items-center gap-3 rounded-xl border border-white/10 p-2.5">
      <div className="w-11 h-11 rounded-lg overflow-hidden shrink-0 flex items-center justify-center text-[10px] font-bold"
        style={{ background: offer.paper, color: offer.ink }}>
        {offer.image_url
          ? <img src={offer.image_url} alt="" className="w-full h-full object-cover" />
          : offer.face_name.slice(0, 2).toUpperCase()}
      </div>
      <div className="min-w-0 flex-1">
        <div className="font-semibold truncate">
          {money(offer.price)}
          <span className="text-[#8fa89a] font-normal"> for {offer.face_name} {serial(offer.serial)}</span>
        </div>
        <div className="text-[11px] text-[#7d968a]">
          {kind === 'incoming' ? 'from ' : 'to '}{isBot ? '🤖' : ''}@{who}
          {' · '}its price is {offer.symbol}{offer.value}
        </div>
      </div>
      {kind === 'incoming'
        ? <button className="btn btn-primary shrink-0" disabled={busy} onClick={onAccept}>Accept</button>
        : <button className="btn btn-ghost shrink-0" disabled={busy} onClick={onWithdraw}>Withdraw</button>}
    </li>
  );
}

function SellDialog({ bill, onClose, onDone, onError }: {
  bill: Bill;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const suggested = Math.max(1, Math.round(bill.value * (1 + bill.rarity_score / 40)));
  const [price, setPrice] = useState(String(suggested));
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await api.list(bill.id, Number(price));
      onDone(`${bill.face_name} ${serial(bill.serial)} listed at ${money(Number(price))}.`);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-6" onClick={onClose}>
      <div className="panel p-6 w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-xl font-bold mb-1">Sell {bill.face_name} {serial(bill.serial)}</h2>
        <p className="text-sm text-[#9fb8a8] mb-4">
          Its own price is {bill.symbol}{bill.value}
          {bill.rarity_tags.length > 0 && <> · {bill.rarity_tags.map((t) => t.label).join(', ')}</>}
        </p>
        <label className="label">Asking price</label>
        <PriceInput value={price} onChange={setPrice} autoFocus onEnter={submit} />
        <p className="text-xs text-[#7d968a] mt-2">
          Suggested {money(suggested)} based on its serial. While it's listed you can't split,
          merge or cash it in.
        </p>
        <div className="flex gap-2 mt-5">
          <button className="btn btn-primary flex-1" disabled={busy || !(Number(price) > 0)} onClick={submit}>
            {busy ? 'Listing…' : 'List for sale'}
          </button>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function ActionBar({ bills, wallet, busy, onClear, onSell, onAuction, onUnlist, onRedeem, onChange, onCombine }: {
  bills: Bill[];
  wallet: Wallet;
  busy: boolean;
  onClear: () => void;
  onSell: (b: Bill) => void;
  onAuction: (b: Bill) => void;
  onUnlist: (listingId: number) => void;
  onRedeem: (b: Bill) => void;
  onChange: (b: Bill, target: number) => void;
  onCombine: (ids: number[], target: number) => void;
}) {
  const one = bills.length === 1 ? bills[0] : null;
  const coinId = bills[0].coin_id;
  const sameCoin = bills.every((b) => b.coin_id === coinId);
  const denoms = wallet.denomsByCoin[coinId] ?? [];
  const sum = bills.reduce((t, b) => t + b.value, 0);
  const listed = one ? wallet.listingByBill[one.id] : undefined;
  const auction = one ? wallet.auctionByBill[one.id] : undefined;

  // Splitting is only possible into prices that divide evenly.
  const changeInto = one && !listed && !auction
    ? denoms.filter((d) => d.value < one.value && Number.isInteger(one.value / d.value) && one.value / d.value <= 50)
    : [];
  const combineInto = !one && sameCoin ? denoms.find((d) => Math.abs(d.value - sum) < 1e-9) : undefined;

  return (
    <div className="fixed bottom-0 left-0 right-0 z-40 border-t border-brass-400/25 bg-felt-950/95 backdrop-blur">
      <div className="max-w-[1400px] mx-auto px-6 py-4 flex flex-wrap items-center gap-3">
        <div className="min-w-0">
          <div className="font-bold">
            {bills.length} selected · {bills[0].symbol}{sum.toLocaleString()}
          </div>
          <div className="text-xs text-[#8fa89a] font-mono truncate">
            {bills.slice(0, 6).map((b) => serial(b.serial)).join(' ')}
            {bills.length > 6 && ` +${bills.length - 6}`}
          </div>
        </div>

        <div className="flex-1" />

        {one && (auction ? (
          <span className="text-sm text-[#c4b5fd] font-semibold">
            At auction · {auction.top_bid != null ? money(auction.top_bid) : 'no bids yet'}
            {' · ends in '}<Countdown seconds={auction.seconds_left} />
          </span>
        ) : listed ? (
          <>
            <span className="text-sm text-brass-300 font-semibold">Listed at {money(listed.price)}</span>
            <button className="btn btn-ghost" disabled={busy} onClick={() => onUnlist(listed.listing_id)}>
              Take off market
            </button>
          </>
        ) : (
          <>
            <button className="btn btn-primary" disabled={busy} onClick={() => onSell(one)}>Sell</button>
            <button className="btn btn-ghost" disabled={busy} onClick={() => onAuction(one)}>Auction</button>
            <button className="btn btn-danger" disabled={busy} onClick={() => onRedeem(one)}>
              Cash in for {one.value} {one.ticker}
            </button>
            {changeInto.length > 0 && (
              <div className="flex items-center gap-1.5">
                <span className="label mb-0">Split into</span>
                {changeInto.map((d) => (
                  <button key={d.id} className="btn btn-ghost" disabled={busy}
                    onClick={() => onChange(one, d.value)}>
                    {one.value / d.value}× {d.value}
                  </button>
                ))}
              </div>
            )}
          </>
        ))}

        {!one && (
          combineInto ? (
            <button className="btn btn-primary" disabled={busy}
              onClick={() => onCombine(bills.map((b) => b.id), combineInto.value)}>
              Merge into one {combineInto.value}
            </button>
          ) : (
            <span className="text-sm text-[#8fa89a]">
              {!sameCoin
                ? 'Those are from different collections.'
                : `No ${sum.toLocaleString()} NFT exists to merge these into.`}
            </span>
          )
        )}

        <button className="btn btn-ghost" onClick={onClear}>Clear</button>
      </div>
    </div>
  );
}

function AuctionDialog({ bill, onClose, onDone, onError }: {
  bill: Bill;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [start, setStart] = useState(String(Math.max(1, Math.round(bill.value * 0.7))));
  const [reserve, setReserve] = useState('');
  const [minutes, setMinutes] = useState(60);
  const [busy, setBusy] = useState(false);

  const LENGTHS = [
    { m: 5, label: '5 min' },
    { m: 60, label: '1 hour' },
    { m: 60 * 24, label: '1 day' },
    { m: 60 * 24 * 7, label: '1 week' },
  ];

  async function submit() {
    setBusy(true);
    try {
      await api.startAuction(bill.id, Number(start), minutes, Number(reserve) || 0);
      onDone(`${bill.face_name} is up for auction.`);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-6" onClick={onClose}>
      <div className="panel p-6 w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-xl font-bold mb-1">Auction {bill.face_name}</h2>
        <p className="text-sm text-[#9fb8a8] mb-4">{serial(bill.serial)} · its price is {bill.symbol}{bill.value}</p>

        <label className="label">Starting bid</label>
        <PriceInput value={start} onChange={setStart} autoFocus />

        <label className="label mt-3">Reserve — optional</label>
        <PriceInput value={reserve} onChange={setReserve} />
        <p className="text-xs text-[#7d968a] mt-1.5">
          If the top bid doesn't reach this, nothing sells and every bidder is refunded.
        </p>

        <label className="label mt-3">Runs for</label>
        <div className="flex gap-1.5">
          {LENGTHS.map((l) => (
            <button key={l.m} type="button" onClick={() => setMinutes(l.m)}
              className={`btn flex-1 !px-2 ${minutes === l.m ? 'btn-primary' : 'btn-ghost'}`}>
              {l.label}
            </button>
          ))}
        </div>

        <div className="flex gap-2 mt-5">
          <button className="btn btn-primary flex-1" disabled={busy || !(Number(start) > 0)} onClick={submit}>
            {busy ? 'Starting…' : 'Start auction'}
          </button>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
