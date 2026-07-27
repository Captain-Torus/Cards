import type { Bill, RarityTag } from '../types';

// An NFT card. A rounded square, one colour, the picture, the name, the price.

const SIZE = 300;

const TIER_STYLE: Record<string, string> = {
  mythic: '#7c1d6f',
  legendary: '#a16207',
  epic: '#5b21b6',
  rare: '#1d4ed8',
  uncommon: '#3f6212',
};

const pad = (n: number) => String(n).padStart(4, '0');
const priceLabel = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2));

export interface BanknoteProps {
  bill: Bill;
  scale?: number;
  selected?: boolean;
  onClick?: () => void;
  /** Shown in the picture area when there's no image yet. */
  slot?: React.ReactNode;
}

export function Banknote({ bill, scale = 1, selected, onClick, slot }: BanknoteProps) {
  // `paper` is the card colour, `ink` the text colour that reads on it.
  const card = bill.paper;
  const text = bill.ink;
  const tags: RarityTag[] = bill.rarity_tags || [];
  const headline = tags[0];

  return (
    <div
      className={`nft ${onClick ? 'nft--clickable' : ''} ${selected ? 'nft--selected' : ''}`}
      style={{ width: SIZE * scale, height: SIZE * scale }}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onClick()) : undefined}
    >
      <div
        className="nft__inner"
        style={{ width: SIZE, height: SIZE, transform: `scale(${scale})`, background: card, color: text }}
      >
        <div className="nft__art">
          {bill.image_url ? (
            <img className="nft__img" src={bill.image_url} alt={bill.face_name} draggable={false} />
          ) : (
            slot ?? <span className="nft__empty">{bill.face_name.slice(0, 2).toUpperCase()}</span>
          )}
        </div>

        <div className="nft__foot">
          <div className="nft__id">
            <span className="nft__name">{bill.face_name}</span>
            <span className="nft__serial">#{pad(bill.serial)}{bill.is_star ? ' ★' : ''}</span>
          </div>
          <span className="nft__price">
            <span className="nft__symbol">{bill.symbol}</span>{priceLabel(bill.value)}
          </span>
        </div>
      </div>

      {headline && (
        <div
          className="nft__tag"
          style={{ background: TIER_STYLE[headline.tier], fontSize: 10 * Math.max(scale, 0.75) }}
        >
          {tags.map((t) => t.label).join(' · ')}
        </div>
      )}
    </div>
  );
}
