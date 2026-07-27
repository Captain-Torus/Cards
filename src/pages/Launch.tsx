import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useShell } from '../App';
import { Banknote } from '../components/Banknote';
import { FaceDrop, imageFromClipboard } from '../components/FaceDrop';
import { previewBill } from '../preview';

interface DraftDenom {
  key: number;
  value: string;
  faceName: string;
  faceBio: string;
  imageUrl: string | null;
  uploading?: boolean;
}

// `paper` is the card colour, `ink` the text that reads on it.
const SYMBOLS = ['$', '€', '£', '¥', '₿', '◈', '♦', '★'];

const COLORS = [
  { name: 'White', paper: '#ffffff', ink: '#16181d' },
  { name: 'Red', paper: '#e5484d', ink: '#ffffff' },
  { name: 'Pink', paper: '#ec4899', ink: '#ffffff' },
  { name: 'Orange', paper: '#f97316', ink: '#ffffff' },
  { name: 'Yellow', paper: '#fbbf24', ink: '#1c1608' },
  { name: 'Green', paper: '#16a34a', ink: '#ffffff' },
  { name: 'Blue', paper: '#3b82f6', ink: '#ffffff' },
  { name: 'Purple', paper: '#a855f7', ink: '#ffffff' },
  { name: 'Black', paper: '#17181c', ink: '#ffffff' },
];

/** Defaults the drop picker to an hour from now, in local time. */
function defaultDropTime() {
  const d = new Date(Date.now() + 60 * 60 * 1000 - new Date().getTimezoneOffset() * 60 * 1000);
  return d.toISOString().slice(0, 16);
}

let nextKey = 1;
const blank = (value = ''): DraftDenom =>
  ({ key: nextKey++, value, faceName: '', faceBio: '', imageUrl: null });

export function Launch() {
  const { toast, refresh, user } = useShell();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [ticker, setTicker] = useState('');
  const [tagline, setTagline] = useState('');
  const [symbol, setSymbol] = useState('$');
  const [kind, setKind] = useState<'collection' | 'single'>('collection');
  const [dropMode, setDropMode] = useState<'now' | 'later'>('now');
  const [dropsAt, setDropsAt] = useState(defaultDropTime());
  const [color, setColor] = useState(COLORS[0]);
  const [denoms, setDenoms] = useState<DraftDenom[]>([blank('1'), blank('5'), blank('20')]);
  const [focused, setFocused] = useState(0);
  const [busy, setBusy] = useState(false);

  const patch = (key: number, changes: Partial<DraftDenom>) =>
    setDenoms((ds) => ds.map((d) => (d.key === key ? { ...d, ...changes } : d)));

  const pickImage = useCallback(async (key: number, file: File) => {
    if (!file.type.startsWith('image/')) return toast('That has to be an image.', 'err');
    patch(key, { uploading: true });
    try {
      const { url } = await api.upload(file);
      patch(key, { imageUrl: url, uploading: false });
      toast('Picture added.');
    } catch (err) {
      patch(key, { uploading: false });
      toast((err as Error).message, 'err');
    }
  }, [toast]);

  // Screenshot, then ⌘V anywhere -- it lands on the selected NFT.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = imageFromClipboard(e);
      if (!file) return;
      e.preventDefault();
      const target = denoms[Math.min(focused, denoms.length - 1)];
      if (target) pickImage(target.key, file);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [denoms, focused, pickImage]);

  async function submit() {
    setBusy(true);
    try {
      const { id } = await api.launch({
        name,
        ticker: ticker.toUpperCase(),
        symbol: symbol.trim() || '$',
        tagline,
        kind,
        dropsAt: dropMode === 'later' ? new Date(dropsAt).toISOString() : null,
        ink: color.ink,
        paper: color.paper,
        denominations: pieces.map((d) => ({
          value: Number(d.value),
          faceName: d.faceName,
          faceBio: d.faceBio,
          imageUrl: d.imageUrl,
        })),
      });
      toast(`${name} is live.`);
      refresh();
      navigate(`/coin/${id}`);
    } catch (err) {
      toast((err as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  }

  // A single piece is just a collection with one thing in it.
  const pieces = kind === 'single' ? denoms.slice(0, 1) : denoms;
  const shown = pieces[Math.min(focused, pieces.length - 1)];
  const ready =
    name.trim() &&
    /^[A-Z0-9]{2,8}$/.test(ticker.toUpperCase()) &&
    pieces.length > 0 &&
    pieces.every((d) => Number(d.value) > 0 && d.faceName.trim()) &&
    (dropMode === 'now' || new Date(dropsAt).getTime() > Date.now());

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px] items-start">
      <div>
        <h1 className="text-4xl font-bold mb-1 tracking-tight">
          {kind === 'single' ? 'Create a piece' : 'Create a collection'}
        </h1>
        <p className="text-[#9fb8a8] mb-6">
          {kind === 'single'
            ? 'One artwork, one price. It exists the moment you create it.'
            : 'Several pieces, each with its own price. They exist the moment you create them.'}
        </p>

        <div className="flex gap-2 mb-6">
          {(['collection', 'single'] as const).map((k) => (
            <button key={k} type="button" onClick={() => { setKind(k); setFocused(0); }}
              className={`flex-1 rounded-xl border p-4 text-left transition ${
                kind === k ? 'border-brass-400 bg-brass-400/10' : 'border-white/12 hover:border-white/25'
              }`}>
              <div className="font-bold">{k === 'collection' ? 'Collection' : 'Single piece'}</div>
              <div className="text-xs text-[#8fa89a] mt-0.5">
                {k === 'collection' ? 'Several pieces together' : 'One artwork on its own'}
              </div>
            </button>
          ))}
        </div>

        <section className="panel p-6 mb-6">
          <h2 className="font-bold mb-4 text-lg">The collection</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">Name</label>
              <input className="field" value={name} placeholder="Byron's Faces"
                onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <label className="label">Ticker</label>
              <input className="field font-mono uppercase" value={ticker} placeholder="BYRO" maxLength={8}
                onChange={(e) => setTicker(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} />
            </div>
            <div className="sm:col-span-2">
              <label className="label">Price symbol — shown on every card</label>
              <div className="flex flex-wrap items-center gap-2">
                {SYMBOLS.map((sy) => (
                  <button key={sy} type="button" onClick={() => setSymbol(sy)}
                    className={`w-10 h-10 rounded-lg border-2 font-bold text-lg transition ${
                      symbol === sy ? 'border-brass-400 bg-brass-400/15 text-brass-300' : 'border-white/15 text-[#cfe0d6]'
                    }`}>
                    {sy}
                  </button>
                ))}
                <input
                  className="field w-20 text-center font-bold"
                  value={symbol}
                  maxLength={3}
                  placeholder="?"
                  onChange={(e) => setSymbol(e.target.value)}
                  title="Or type your own"
                />
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="label">Description</label>
              <input className="field" value={tagline} placeholder="Everyone I know, as NFTs"
                onChange={(e) => setTagline(e.target.value)} />
            </div>
            <div>
              <label className="label">Card colour</label>
              <div className="flex flex-wrap gap-2">
                {COLORS.map((c) => (
                  <button key={c.name} type="button" title={c.name}
                    onClick={() => setColor(c)}
                    className={`w-8 h-8 rounded-full border-2 transition ${
                      color.name === c.name ? 'border-brass-400 scale-115' : 'border-white/20'
                    }`}
                    style={{ background: c.paper }}
                  />
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="panel p-6 mb-6">
          <h2 className="font-bold text-lg mb-4">Release</h2>
          <div className="flex gap-2 mb-3">
            {(['now', 'later'] as const).map((m) => (
              <button key={m} type="button" onClick={() => setDropMode(m)}
                className={`flex-1 rounded-xl border p-3 text-left transition ${
                  dropMode === m ? 'border-brass-400 bg-brass-400/10' : 'border-white/12 hover:border-white/25'
                }`}>
                <div className="font-semibold text-sm">{m === 'now' ? 'Live now' : 'Timed drop'}</div>
                <div className="text-[11px] text-[#8fa89a] mt-0.5">
                  {m === 'now' ? 'Tradeable straight away' : 'Visible, but locked until the clock runs out'}
                </div>
              </button>
            ))}
          </div>
          {dropMode === 'later' && (
            <>
              <label className="label">Drops at</label>
              <input className="field" type="datetime-local" value={dropsAt}
                onChange={(e) => setDropsAt(e.target.value)} />
              {new Date(dropsAt).getTime() <= Date.now() && (
                <p className="text-xs text-red-400 mt-1.5">That time has already passed.</p>
              )}
            </>
          )}
        </section>

        <section className="panel p-6">
          <div className="flex items-center justify-between mb-1">
            <h2 className="font-bold text-lg">{kind === 'single' ? 'The piece' : 'The pieces'}</h2>
            {kind === 'collection' && (
              <button className="btn btn-ghost" onClick={() => setDenoms((d) => [...d, blank()])}>
                + Add piece
              </button>
            )}
          </div>
          <p className="text-xs text-[#7d968a] mb-4">
            Click a slot to browse, drag a picture onto it, or screenshot and press{' '}
            <kbd className="kbd">⌘V</kbd> anywhere.
          </p>

          <div className="space-y-3">
            {pieces.map((d, i) => (
              <DenomRow
                key={d.key}
                denom={d}
                active={i === focused}
                canRemove={kind === 'collection' && pieces.length > 1}
                onFocus={() => setFocused(i)}
                onChange={(c) => patch(d.key, c)}
                onFile={(f) => pickImage(d.key, f)}
                onRemove={() => {
                  setDenoms((ds) => ds.filter((x) => x.key !== d.key));
                  setFocused(0);
                }}
              />
            ))}
          </div>
        </section>
      </div>

      <aside className="lg:sticky lg:top-24">
        <div className="panel p-5">
          <div className="label mb-3">Preview</div>
          {shown && (
            <FaceDrop onFile={(f) => pickImage(shown.key, f)} title="Click, drop, or paste a picture">
              <Banknote
                bill={previewBill(
                  { id: 0, name: name || 'Untitled', ticker: ticker || '???', symbol: symbol || '$', ink: color.ink, paper: color.paper },
                  {
                    id: shown.key,
                    value: Number(shown.value) || 1,
                    face_name: shown.faceName || 'Untitled',
                    face_bio: shown.faceBio,
                    image_url: shown.imageUrl,
                  }
                )}
                scale={1}
                slot={
                  <span className="slot-hint">
                    {shown.uploading ? 'Uploading…' : (
                      <>
                        <strong>Drop a picture</strong>
                        <em>click · drag · ⌘V</em>
                      </>
                    )}
                  </span>
                }
              />
            </FaceDrop>
          )}
        </div>

        <button className="btn btn-primary w-full mt-4 py-3 text-base" disabled={!ready || busy} onClick={submit}>
          {busy ? 'Creating…' : `Create as @${user?.handle ?? '…'}`}
        </button>
        {!ready && (
          <p className="text-xs text-[#7d968a] mt-2 text-center">
            Needs a name, a 2–8 character ticker, and a name and price on every piece.
          </p>
        )}
      </aside>
    </div>
  );
}

function DenomRow({ denom, active, canRemove, onFocus, onChange, onFile, onRemove }: {
  denom: DraftDenom;
  active: boolean;
  canRemove: boolean;
  onFocus: () => void;
  onChange: (c: Partial<DraftDenom>) => void;
  onFile: (f: File) => void;
  onRemove: () => void;
}) {
  return (
    <div
      onFocusCapture={onFocus}
      onClick={onFocus}
      className={`rounded-xl border p-4 transition cursor-pointer ${
        active ? 'border-brass-400/60 bg-brass-400/[0.07]' : 'border-white/10 hover:border-white/20'
      }`}
    >
      <div className="flex gap-4">
        <FaceDrop onFile={onFile} className="facedrop--tile" title="Click, drop, or paste">
          {denom.uploading ? (
            <span className="text-[10px] text-[#9fb8a8]">Uploading…</span>
          ) : denom.imageUrl ? (
            <img src={denom.imageUrl} alt="" className="w-full h-full object-cover" draggable={false} />
          ) : (
            <span className="text-[10px] text-[#8fa89a] text-center leading-tight px-1">
              Drop<br />picture
            </span>
          )}
        </FaceDrop>

        <div className="flex-1 grid gap-3 sm:grid-cols-[110px_1fr]">
          <div>
            <label className="label">Price</label>
            <input className="field" type="number" min="0" step="any" value={denom.value} placeholder="5"
              onChange={(e) => onChange({ value: e.target.value })} />
          </div>
          <div>
            <label className="label">Name</label>
            <input className="field" value={denom.faceName} placeholder="Grandma Ruth"
              onChange={(e) => onChange({ faceName: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className="label">Description</label>
            <input className="field" value={denom.faceBio} placeholder="Best pie in three counties."
              onChange={(e) => onChange({ faceBio: e.target.value })} />
          </div>
        </div>

        {canRemove && (
          <button type="button" title="Remove"
            className="text-[#8fa89a] hover:text-red-400 transition shrink-0 self-start text-lg leading-none"
            onClick={(e) => { e.stopPropagation(); onRemove(); }}>
            ×
          </button>
        )}
      </div>
    </div>
  );
}
