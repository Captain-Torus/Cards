import type { Auction, Coin, Denomination, MarketData, User, Wallet } from './types';

const CURRENT_USER_KEY = 'faces.userId';

export function getUserId(): number {
  return Number(localStorage.getItem(CURRENT_USER_KEY)) || 1;
}

export function setUserId(id: number) {
  localStorage.setItem(CURRENT_USER_KEY, String(id));
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      'x-user-id': String(getUserId()),
      ...init.headers,
    },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data as T;
}

const post = <T,>(path: string, body: unknown) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(body) });

export const api = {
  users: () => request<User[]>('/users'),
  coins: () => request<Coin[]>('/coins'),
  coin: (id: number | string) => request<Coin>(`/coins/${id}`),
  wallet: () => request<Wallet>('/wallet'),

  launch: (spec: unknown) => post<{ id: number }>('/coins', spec),
  mint: (coinId: number, value: number, count: number) => post('/mint', { coinId, value, count }),
  redeem: (billId: number) => post('/redeem', { billId }),
  change: (billId: number, targetValue: number) => post('/change', { billId, targetValue }),
  combine: (billIds: number[], targetValue: number) => post('/combine', { billIds, targetValue }),

  market: () => request<MarketData>('/market'),
  list: (billId: number, price: number) => post('/list', { billId, price }),
  unlist: (listingId: number) => post('/unlist', { listingId }),
  buy: (listingId: number) => post('/buy', { listingId }),
  offer: (billId: number, price: number) => post('/offer', { billId, price }),
  withdrawOffer: (offerId: number) => post('/offer/withdraw', { offerId }),
  acceptOffer: (offerId: number) => post('/offer/accept', { offerId }),
  setBots: (run: boolean) => post<{ running: boolean }>('/bots', { run }),

  auctions: () => request<{ auctions: Auction[] }>('/auctions'),
  startAuction: (billId: number, startPrice: number, minutes: number, reserve: number) =>
    post<{ id: number }>('/auction', { billId, startPrice, minutes, reserve }),
  bid: (auctionId: number, amount: number) => post('/bid', { auctionId, amount }),

  editPiece: (denomId: number, changes: Record<string, unknown>) =>
    post<Denomination>(`/piece/${denomId}`, changes),
  editCollection: (coinId: number, changes: Record<string, unknown>) =>
    post<Coin>(`/collection/${coinId}`, changes),
  publish: (coinId: number) => post(`/collection/${coinId}/publish`, {}),
  unpublish: (coinId: number) => post(`/collection/${coinId}/unpublish`, {}),

  async upload(file: File) {
    const form = new FormData();
    form.append('image', file);
    return request<{ url: string }>('/upload', { method: 'POST', body: form });
  },
};
