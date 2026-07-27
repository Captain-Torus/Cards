export interface User {
  id: number;
  handle: string;
  color: string;
  cash: number;
  is_bot: boolean;
}

export type Tier = 'mythic' | 'legendary' | 'epic' | 'rare' | 'uncommon';

export interface RarityTag {
  code: string;
  label: string;
  tier: Tier;
}

export interface Denomination {
  id: number;
  coin_id: number;
  value: number;
  face_name: string;
  face_bio: string;
  image_url: string | null;
  next_serial: number;
  in_circulation?: number;
  retired?: number;
}

export interface Coin {
  id: number;
  name: string;
  ticker: string;
  symbol: string;
  tagline: string;
  ink: string;
  paper: string;
  supply: number;
  creator_id: number;
  creator_handle: string;
  creator_color: string;
  created_at: string;
  denominations: Denomination[];
  kind: 'collection' | 'single';
  drops_at: string | null;
  dropped: boolean;
  published: number;
  seconds_to_drop: number | null;
  floor?: number | null;
  pieces?: Piece[];
  stats?: CollectionStats;
  denom_count?: number;
  bills_out?: number;
  audit?: { supply: number; loose: number; locked: number; total: number; balanced: boolean };
  events?: CoinEvent[];
}

export interface CoinEvent {
  id: number;
  kind: string;
  handle: string | null;
  detail: Record<string, unknown>;
  at: string;
}

/** A bill joined with everything needed to draw it. */
export interface Bill {
  id: number;
  coin_id: number;
  denom_id: number;
  serial: number;
  is_star: boolean;
  rarity_tags: RarityTag[];
  rarity_score: number;
  owner_id: number | null;
  status: string;
  minted_at: string;
  value: number;
  face_name: string;
  face_bio: string;
  image_url: string | null;
  coin_name: string;
  ticker: string;
  symbol: string;
  ink: string;
  paper: string;
}

export interface Balance {
  coin_id: number;
  amount: number;
  name: string;
  ticker: string;
  symbol: string;
  ink: string;
  paper: string;
}

export interface CollectionStats {
  cards: number;
  owners: number;
  forSale: number;
  floor: number | null;
  sales: number;
  volume: number;
}

/** A piece as it appears in a collection gallery. */
export interface Piece extends Bill {
  owner_handle: string | null;
  owner_color: string | null;
  owner_is_bot: boolean;
  listing_id: number | null;
  listing_price: number | null;
  auction_id: number | null;
  auction_ends_at: string | null;
  auction_seconds_left: number | null;
  auction_top_bid: number | null;
  auction_start: number | null;
  last_sale: number | null;
  offer_count: number;
  best_offer: number | null;
}

export interface Auction extends Bill {
  auction_id: number;
  start_price: number;
  reserve_price: number;
  ends_at: string;
  auction_status: string;
  final_price: number | null;
  seller_id: number;
  seller_handle: string;
  seller_is_bot: number;
  winner_handle: string | null;
  top_bid: number | null;
  bid_count: number;
  top_bidder: string | null;
  top_bidder_id: number | null;
  seconds_left: number;
}

export interface Listing extends Bill {
  listing_id: number;
  price: number;
  listed_at: string;
  seller_handle: string;
  seller_color: string;
  seller_is_bot: number;
}

export interface Offer extends Bill {
  offer_id: number;
  price: number;
  offered_at: string;
  buyer_handle?: string;
  buyer_color?: string;
  buyer_is_bot?: number;
  owner_handle?: string;
}

export interface Trade extends Bill {
  price: number;
  kind: string;
  at: string;
  seller_handle: string;
  buyer_handle: string;
  buyer_is_bot: number;
  seller_is_bot: number;
}

export interface MarketData {
  listings: Listing[];
  auctions: Auction[];
  trades: Trade[];
  bots: boolean;
  cash: number;
}

export interface Wallet {
  user: User;
  balances: Balance[];
  bills: Bill[];
  denomsByCoin: Record<number, Denomination[]>;
  listingByBill: Record<number, { listing_id: number; bill_id: number; price: number }>;
  auctionByBill: Record<number, {
    auction_id: number; bill_id: number; ends_at: string;
    start_price: number; seconds_left: number; top_bid: number | null;
  }>;
  incoming: Offer[];
  outgoing: Offer[];
}
