import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useShell } from '../App';
import { Banknote } from '../components/Banknote';
import { previewBill } from '../preview';
import { Countdown } from '../components/Countdown';
import { money } from '../components/PriceInput';
import type { Coin } from '../types';

export function Explore() {
  const { revision } = useShell();
  const [coins, setCoins] = useState<Coin[] | null>(null);

  useEffect(() => { api.coins().then(setCoins).catch(() => setCoins([])); }, [revision]);

  if (!coins) return <p className="text-[#8fa89a]">Loading…</p>;

  if (!coins.length) {
    return (
      <div className="panel p-14 text-center max-w-2xl mx-auto">
        <div className="text-6xl mb-4">🃏</div>
        <h1 className="text-3xl font-bold mb-2">No sets yet</h1>
        <p className="text-[#9fb8a8] mb-7 leading-relaxed">
          Nobody has made a set yet. Make one, put whoever you like on the cards —
          every card gets its own serial number, and the low ones are the ones people want.
        </p>
        <Link to="/launch" className="btn btn-primary inline-block">Make the first set</Link>
      </div>
    );
  }

  return (
    <>
      <div className="mb-8">
        <h1 className="text-4xl font-bold mb-1 tracking-tight">Sets</h1>
        <p className="text-[#9fb8a8]">
          {coins.length} {coins.length === 1 ? 'set' : 'sets'}. Open one to see every card in it.
        </p>
      </div>

      <div className="grid gap-7 [grid-template-columns:repeat(auto-fill,minmax(290px,1fr))]">
        {coins.map((coin) => {
          const top = coin.denominations[0];
          return (
            <Link key={coin.id} to={`/coin/${coin.id}`} className="panel p-5 block hover:border-brass-400/45 transition group">
              <div className="flex justify-center group-hover:-translate-y-1 transition-transform">
                {top && <Banknote bill={previewBill(coin, top)} scale={0.66} />}
              </div>

              <div className="mt-4 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="text-xl font-bold truncate">{coin.name}</h2>
                  <p className="text-sm text-[#9fb8a8] truncate">
                    {coin.tagline || `by @${coin.creator_handle}`}
                  </p>
                </div>
                <span className={`text-xs font-bold tracking-widest px-2 py-1 rounded shrink-0 ${
                  coin.published ? 'bg-black/30 text-brass-300' : 'bg-white/12 text-[#cfe0d6]'
                }`}>
                  {!coin.published ? 'DRAFT' : coin.kind === 'single' ? '1 OF 1' : coin.ticker}
                </span>
              </div>

              <div className="mt-3 flex gap-5 text-xs text-[#8fa89a]">
                <span><strong className="text-[#d6e5da]">{coin.denom_count}</strong> NFTs</span>
                <span><strong className="text-[#d6e5da]">{coin.bills_out}</strong> minted</span>
                <span><strong className="text-[#d6e5da]">{coin.supply.toLocaleString()}</strong> supply</span>
              </div>
            </Link>
          );
        })}
      </div>
    </>
  );
}
