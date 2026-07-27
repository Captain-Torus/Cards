import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { useShell } from '../App';
import { Banknote } from '../components/Banknote';
import { FaceDrop, imageFromClipboard } from '../components/FaceDrop';
import { PriceInput, money } from '../components/PriceInput';
import { Countdown } from '../components/Countdown';
import type { Coin, Denomination, Piece } from '../types';

const serial = (n: number) => `#${String(n).padStart(4, '0')}`;

export function CoinPage() {
  const { id } = useParams();
  const { revision, refresh, toast, user } = useShell();
  const [coin, setCoin] = useState<Coin | null>(null);
  const [editing, setEditing] = useState(false);
  const [focus, setFocus] = useState<Piece | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.coin(id!).then(setCoin).catch(() => setCoin(null));
  }, [id]);

  useEffect(load, [load, revision]);

  // Other people and the bots are moving while you look.
  useEffect(() => {
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  async function publish() {
    setBusy(true);
    try {
      const r = await api.publish(coin!.id) as { listed: number };
      toast(r.listed
        ? `${coin!.name} is live — ${r.listed} ${r.listed === 1 ? 'card' : 'cards'} up for trade at book value.`
        : `${coin!.name} is live.`);
      load();
      refresh();
    } catch (err) {
      toast((err as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  }

  async function unpublish() {
    setBusy(true);
    try {
      await api.unpublish(coin!.id);
      toast(`${coin!.name} is back to a draft. Everything came off the market.`);
      load();
      refresh();
    } catch (err) {
      toast((err as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  }

  if (!coin) return <p className="text-[#8fa89a]">Loading…</p>;

  const mine = coin.creator_id === user?.id;
  const stats = coin.stats!;
  const pieces = coin.pieces ?? [];

  return (
    <>
      <header className="mb-8">
        <Link to="/" className="text-sm text-[#8fa89a] hover:text-brass-300">← All sets</Link>

        <div className="flex flex-wrap items-start justify-between gap-6 mt-3">
          <div className="min-w-0">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-4xl font-bold tracking-tight">{coin.name}</h1>
              {!coin.published && (
                <span className="text-[11px] font-bold tracking-widest uppercase px-2 py-1 rounded
                                 bg-white/12 text-[#cfe0d6]">Draft — only you can see this</span>
              )}
              {coin.kind === 'single' && (
                <span className="text-[11px] font-bold tracking-widest uppercase px-2 py-1 rounded
                                 bg-white/10 text-[#cfe0d6]">One of one</span>
              )}
              {!coin.dropped && (
                <span className="text-[11px] font-bold tracking-widest uppercase px-2 py-1 rounded
                                 bg-brass-400 text-[#23180a]">
                  Drops in <Countdown seconds={coin.seconds_to_drop ?? 0} onDone={load} />
                </span>
              )}
            </div>
            {coin.tagline && <p className="text-[#9fb8a8] mt-2 max-w-xl">{coin.tagline}</p>}
            <p className="text-xs text-[#7d968a] mt-2">
              by <span style={{ color: coin.creator_color }}>@{coin.creator_handle}</span>
              {' · '}{coin.ticker}
            </p>
          </div>

          {mine && (
            <div className="flex items-center gap-2">
              <button className={`btn ${editing ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setEditing((e) => !e)}>
                {editing ? 'Done editing' : 'Edit set'}
              </button>
              {coin.published ? (
                <button className="btn btn-ghost" disabled={busy} onClick={unpublish}>
                  Take off the market
                </button>
              ) : (
                <button className="btn btn-primary" disabled={busy} onClick={publish}>
                  Publish set
                </button>
              )}
            </div>
          )}
        </div>

        <dl className="flex flex-wrap gap-8 mt-6 pt-5 border-t border-white/10">
          <Stat label="Cards" value={stats.cards} />
          <Stat label="Owners" value={stats.owners} />
          <Stat label="For sale" value={stats.forSale} />
          <Stat label="Floor" value={stats.floor != null ? money(stats.floor) : '—'} />
          <Stat label="Sales" value={stats.sales} />
          <Stat label="Volume" value={money(stats.volume)} />
        </dl>
      </header>

      {editing && (
        <CollectionEditor coin={coin} onSaved={() => { load(); refresh(); toast('Set updated.'); }}
          onError={(m) => toast(m, 'err')} />
      )}

      <div className="grid gap-6 [grid-template-columns:repeat(auto-fill,minmax(272px,1fr))]">
        {pieces.map((piece) => (
          <PieceCard
            key={piece.id}
            piece={piece}
            coin={coin}
            editing={editing}
            isMine={piece.owner_id === user?.id}
            onOpen={() => setFocus(piece)}
            onEdited={() => { load(); toast('Card updated.'); }}
            onError={(m) => toast(m, 'err')}
          />
        ))}
      </div>

      {focus && (
        <PieceDialog
          piece={focus}
          coin={coin}
          isMine={focus.owner_id === user?.id}
          onClose={() => setFocus(null)}
          onDone={(msg) => { toast(msg); setFocus(null); load(); refresh(); }}
          onError={(m) => toast(m, 'err')}
        />
      )}
    </>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <dd className="text-2xl font-bold tracking-tight">{value}</dd>
      <dt className="text-[11px] uppercase tracking-widest text-[#7d968a] mt-0.5">{label}</dt>
    </div>
  );
}

function PieceCard({ piece, coin, editing, isMine, onOpen, onEdited, onError }: {
  piece: Piece;
  coin: Coin;
  editing: boolean;
  isMine: boolean;
  onOpen: () => void;
  onEdited: () => void;
  onError: (m: string) => void;
}) {
  const forSale = piece.listing_price != null;
  const atAuction = piece.auction_id != null;

  return (
    <article className="group">
      <div className="relative">
        <Banknote bill={piece} scale={0.9} onClick={editing ? undefined : onOpen} />
        {editing && (
          <PieceEditor
            piece={piece}
            denomId={piece.denom_id}
            onSaved={onEdited}
            onError={onError}
          />
        )}
      </div>

      <div className="mt-3">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="font-semibold truncate">{piece.face_name}</h3>
          <span className="text-xs text-[#7d968a] font-mono shrink-0">{serial(piece.serial)}</span>
        </div>

        {piece.face_bio && (
          <p className="text-xs text-[#8fa89a] mt-1 line-clamp-2 leading-relaxed">{piece.face_bio}</p>
        )}

        <div className="mt-2 flex items-center justify-between gap-2 text-sm">
          {atAuction ? (
            <span className="text-brass-300 font-semibold">
              {piece.auction_top_bid != null ? money(piece.auction_top_bid) : money(piece.auction_start ?? 0)}
              <span className="text-[#7d968a] font-normal text-xs">
                {' · '}<Countdown seconds={piece.auction_seconds_left ?? 0} />
              </span>
            </span>
          ) : forSale ? (
            <span className="font-semibold">{money(piece.listing_price!)}</span>
          ) : (
            <span className="text-[#7d968a]">
              {piece.last_sale != null ? `last ${money(piece.last_sale)}` : 'not for trade'}
            </span>
          )}

          <span className="text-xs text-[#7d968a] truncate">
            {isMine ? 'yours' : <>{piece.owner_is_bot ? '🤖' : ''}@{piece.owner_handle}</>}
          </span>
        </div>

        {piece.offer_count > 0 && (
          <p className="text-[11px] text-[#7d968a] mt-1">
            {piece.offer_count} {piece.offer_count === 1 ? 'offer' : 'offers'}
            {piece.best_offer != null && <> · best {money(piece.best_offer)}</>}
          </p>
        )}
      </div>
    </article>
  );
}

/** The overlay that turns a card into an editable one. */
function PieceEditor({ piece, denomId, onSaved, onError }: {
  piece: Piece;
  denomId: number;
  onSaved: () => void;
  onError: (m: string) => void;
}) {
  const [name, setName] = useState(piece.face_name);
  const [bio, setBio] = useState(piece.face_bio);
  const [price, setPrice] = useState(String(piece.value));
  const [busy, setBusy] = useState(false);

  async function save(changes: Record<string, unknown>) {
    setBusy(true);
    try {
      await api.editPiece(denomId, changes);
      onSaved();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File) {
    setBusy(true);
    try {
      const { url } = await api.upload(file);
      await api.editPiece(denomId, { imageUrl: url });
      onSaved();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="absolute inset-0 rounded-[26px] bg-black/80 backdrop-blur-sm p-4 flex flex-col gap-2">
      <FaceDrop onFile={upload} className="flex-1 rounded-xl border border-dashed border-brass-400/50
                                           flex items-center justify-center text-xs text-[#9fb8a8]">
        {busy ? 'Working…' : 'Replace picture'}
      </FaceDrop>
      <input className="field !py-1.5 text-sm" value={name} onChange={(e) => setName(e.target.value)}
        onBlur={() => name.trim() && name !== piece.face_name && save({ faceName: name })}
        placeholder="Name" />
      <input className="field !py-1.5 text-sm" value={bio} onChange={(e) => setBio(e.target.value)}
        onBlur={() => bio !== piece.face_bio && save({ faceBio: bio })}
        placeholder="Description" />
      <div className="flex gap-2 items-center">
        <input className="field !py-1.5 text-sm" type="number" min="0" step="any" value={price}
          onChange={(e) => setPrice(e.target.value)}
          onBlur={() => Number(price) !== piece.value && Number(price) > 0 && save({ value: Number(price) })}
          placeholder="Price" />
        <span className="text-xs text-[#7d968a] shrink-0">price</span>
      </div>
    </div>
  );
}

function CollectionEditor({ coin, onSaved, onError }: {
  coin: Coin;
  onSaved: () => void;
  onError: (m: string) => void;
}) {
  const [name, setName] = useState(coin.name);
  const [tagline, setTagline] = useState(coin.tagline);
  const [symbol, setSymbol] = useState(coin.symbol);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await api.editCollection(coin.id, { name, tagline, symbol });
      onSaved();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel p-5 mb-7 border-brass-400/40">
      <h2 className="font-bold mb-1">Editing</h2>
      <p className="text-xs text-[#7d968a] mb-4">
        Every card below is editable — change the picture, name, description or price.
        Price can only change while you still own the card and nothing is riding on it.
      </p>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_90px_auto] items-end">
        <div>
          <label className="label">Name</label>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label">Description</label>
          <input className="field" value={tagline} onChange={(e) => setTagline(e.target.value)} />
        </div>
        <div>
          <label className="label">Symbol</label>
          <input className="field text-center font-bold" value={symbol} maxLength={3}
            onChange={(e) => setSymbol(e.target.value)} />
        </div>
        <button className="btn btn-primary" disabled={busy} onClick={save}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </section>
  );
}

/** Clicking a piece opens it: full size, its story, and how to get it. */
function PieceDialog({ piece, coin, isMine, onClose, onDone, onError }: {
  piece: Piece;
  coin: Coin;
  isMine: boolean;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (m: string) => void;
}) {
  const [amount, setAmount] = useState(
    String(piece.auction_id
      ? Math.round(((piece.auction_top_bid ?? piece.auction_start ?? 1) * (piece.auction_top_bid ? 1.05 : 1)) * 100) / 100
      : Math.max(1, Math.round(piece.value)))
  );
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    try { await fn(); onDone(msg); }
    catch (err) { onError((err as Error).message); }
    finally { setBusy(false); }
  };

  const locked = !coin.dropped;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6 overflow-y-auto"
      onClick={onClose}>
      <div className="panel p-6 w-full max-w-3xl flex flex-wrap gap-7" onClick={(e) => e.stopPropagation()}>
        <Banknote bill={piece} scale={1} />

        <div className="flex-1 min-w-[280px]">
          <h2 className="text-2xl font-bold tracking-tight">{piece.face_name}</h2>
          <p className="text-sm text-[#7d968a] font-mono mt-1">
            {serial(piece.serial)} · {coin.name}
          </p>
          {piece.face_bio && <p className="text-[#9fb8a8] mt-3 leading-relaxed">{piece.face_bio}</p>}

          {piece.rarity_tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-3">
              {piece.rarity_tags.map((t) => (
                <span key={t.code} className="text-[10px] font-bold uppercase tracking-wider
                                              px-2 py-1 rounded-full bg-white/10">{t.label}</span>
              ))}
            </div>
          )}

          <dl className="grid grid-cols-2 gap-3 mt-5 text-sm">
            <Row label="Book value" value={`${piece.symbol}${piece.value}`} />
            <Row label="Owner" value={isMine ? 'you' : `@${piece.owner_handle}`} />
            {piece.last_sale != null && <Row label="Last sale" value={money(piece.last_sale)} />}
            {piece.offer_count > 0 && <Row label="Offers" value={String(piece.offer_count)} />}
          </dl>

          <div className="mt-6 pt-5 border-t border-white/10">
            {locked ? (
              <p className="text-sm text-brass-300">
                Not tradeable until this set drops
                {coin.seconds_to_drop != null && <> — <Countdown seconds={coin.seconds_to_drop} /></>}.
              </p>
            ) : isMine ? (
              <p className="text-sm text-[#8fa89a]">
                This one's yours. Sell or auction it from <Link to="/wallet" className="text-brass-300">My Binder</Link>.
              </p>
            ) : piece.auction_id ? (
              <>
                <p className="text-sm text-[#9fb8a8] mb-3">
                  At auction ·{' '}
                  <span className="text-brass-300 font-semibold">
                    {piece.auction_top_bid != null
                      ? `${money(piece.auction_top_bid)} top bid`
                      : `${money(piece.auction_start ?? 0)} starting`}
                  </span>
                  {' · ends in '}<Countdown seconds={piece.auction_seconds_left ?? 0} />
                </p>
                <label className="label">Your bid</label>
                <div className="flex gap-2">
                  <PriceInput value={amount} onChange={setAmount} />
                  <button className="btn btn-primary shrink-0" disabled={busy}
                    onClick={() => run(() => api.bid(piece.auction_id!, Number(amount)),
                      `Bid ${money(Number(amount))}.`)}>
                    Place bid
                  </button>
                </div>
              </>
            ) : (
              <>
                {piece.listing_price != null && (
                  <button className="btn btn-primary w-full mb-3 py-2.5" disabled={busy}
                    onClick={() => run(() => api.buy(piece.listing_id!),
                      `Bought ${piece.face_name} for ${money(piece.listing_price!)}.`)}>
                    Buy now · {money(piece.listing_price)}
                  </button>
                )}
                <label className="label">Make an offer</label>
                <div className="flex gap-2">
                  <PriceInput value={amount} onChange={setAmount} />
                  <button className="btn btn-ghost shrink-0" disabled={busy}
                    onClick={() => run(() => api.offer(piece.id, Number(amount)),
                      `Offered ${money(Number(amount))}.`)}>
                    Offer
                  </button>
                </div>
                <p className="text-xs text-[#7d968a] mt-2">
                  Your money is set aside while the offer stands.
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-widest text-[#7d968a]">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  );
}
