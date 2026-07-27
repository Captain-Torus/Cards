// The Rarity Engine.
//
// Every bill gets a sequential serial number, zero-padded to 8 digits.
// Collectors of real currency pay huge premiums for certain patterns, so
// we detect the same ones here. This file is pure: serial in, tags out.

export const SERIAL_LENGTH = 8;

export function formatSerial(n) {
  return String(n).padStart(SERIAL_LENGTH, '0');
}

// 1-in-500 bills are "star notes" -- in real currency these are replacements
// printed when a sheet is misprinted, and they're scarce enough that collectors
// hunt them specifically.
export const STAR_ODDS = 500;

export function rollStar() {
  return Math.floor(Math.random() * STAR_ODDS) === 0;
}

const isSolid = (s) => new Set(s).size === 1;

const isLadder = (s) => {
  const up = s.split('').every((c, i) => i === 0 || +c === +s[i - 1] + 1);
  const down = s.split('').every((c, i) => i === 0 || +c === +s[i - 1] - 1);
  return up || down;
};

const isRadar = (s) => s === s.split('').reverse().join('');

// 19801980 -- the first half repeats
const isRepeater = (s) => {
  const half = s.length / 2;
  return s.slice(0, half) === s.slice(half);
};

// 12341234... any repeating block that isn't the whole string
const isBinary = (s) => new Set(s).size === 2;

const isTrailingZeros = (s) => /^[1-9]0{4,}$/.test(s.replace(/^0+/, '')) === false && /0{5,}$/.test(s);

/**
 * Grade a serial number. Returns an array of tag objects, rarest first.
 * A bill with no tags is an ordinary note -- worth exactly face value.
 */
export function gradeSerial(serialNumber, isStar) {
  const s = formatSerial(serialNumber);
  const n = serialNumber;
  const tags = [];

  if (n === 1) tags.push({ code: 'FIRST', label: 'First Ever', tier: 'mythic' });
  else if (n <= 10) tags.push({ code: 'ULTRA_LOW', label: 'Ultra Low', tier: 'legendary' });
  else if (n <= 100) tags.push({ code: 'LOW', label: 'Low Serial', tier: 'rare' });

  if (isSolid(s)) tags.push({ code: 'SOLID', label: 'Solid', tier: 'mythic' });
  else if (isLadder(s)) tags.push({ code: 'LADDER', label: 'Ladder', tier: 'legendary' });
  else if (isRadar(s)) tags.push({ code: 'RADAR', label: 'Radar', tier: 'epic' });
  else if (isRepeater(s)) tags.push({ code: 'REPEATER', label: 'Repeater', tier: 'epic' });
  else if (isBinary(s)) tags.push({ code: 'BINARY', label: 'Binary', tier: 'rare' });
  else if (isTrailingZeros(s)) tags.push({ code: 'ROUND', label: 'Round Number', tier: 'uncommon' });

  if (isStar) tags.push({ code: 'STAR', label: 'Star Note', tier: 'legendary' });

  const order = { mythic: 0, legendary: 1, epic: 2, rare: 3, uncommon: 4 };
  tags.sort((a, b) => order[a.tier] - order[b.tier]);
  return tags;
}

const TIER_SCORE = { mythic: 1000, legendary: 250, epic: 60, rare: 15, uncommon: 4 };

/**
 * A single number summarising how collectible a bill is. Used for sorting
 * the wallet and, later, for the market's rarity filters.
 */
export function rarityScore(tags) {
  return tags.reduce((sum, t) => sum + (TIER_SCORE[t.tier] || 0), 0);
}

export function topTier(tags) {
  return tags.length ? tags[0].tier : 'common';
}
