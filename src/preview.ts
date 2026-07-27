import type { Bill, Coin, Denomination, RarityTag } from './types';

/**
 * Builds a Bill-shaped object for a note that doesn't exist yet, so the
 * banknote renderer can draw specimens in the launch wizard and on coin
 * pages. `serial` defaults to the next one that would actually be issued.
 */
export function previewBill(
  coin: Pick<Coin, 'id' | 'name' | 'ticker' | 'ink' | 'paper'> & { symbol?: string },
  denom: Pick<Denomination, 'id' | 'value' | 'face_name' | 'face_bio' | 'image_url'> & { next_serial?: number },
  overrides: Partial<Bill> = {}
): Bill {
  const tags: RarityTag[] = [];
  return {
    id: -(denom.id || 1),
    coin_id: coin.id,
    denom_id: denom.id,
    serial: denom.next_serial ?? 1,
    is_star: false,
    rarity_tags: tags,
    rarity_score: 0,
    owner_id: null,
    status: 'preview',
    minted_at: '',
    value: denom.value,
    face_name: denom.face_name || 'Unnamed',
    face_bio: denom.face_bio || '',
    image_url: denom.image_url ?? null,
    coin_name: coin.name || 'Untitled',
    ticker: coin.ticker || '???',
    symbol: coin.symbol ?? '$',
    ink: coin.ink,
    paper: coin.paper,
    ...overrides,
  };
}
