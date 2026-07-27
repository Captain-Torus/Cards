// Renders sample cards to a self-contained HTML file, so the design can be
// checked without running the app.  npm run specimen
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { Banknote } from './components/Banknote';
import { gradeSerial } from '../server/rarity.js';
import type { Bill } from './types';

const make = (
  over: Partial<Bill> & Pick<Bill, 'serial' | 'value' | 'face_name' | 'coin_name' | 'ticker' | 'ink' | 'paper'>
): Bill => ({
  id: over.serial,
  coin_id: 1,
  denom_id: 1,
  is_star: false,
  rarity_tags: gradeSerial(over.serial, over.is_star ?? false),
  rarity_score: 0,
  owner_id: 1,
  status: 'active',
  minted_at: '',
  face_bio: '',
  image_url: null,
  ...over,
} as Bill);

/** A stand-in picture as a data URI, so the sheet proves real images render. */
const pic = (a: string, b: string, glyph: string) =>
  'data:image/svg+xml;base64,' + Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400">
       <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
         <stop offset="0%" stop-color="${a}"/><stop offset="100%" stop-color="${b}"/>
       </linearGradient></defs>
       <rect width="400" height="400" fill="url(#g)"/>
       <text x="200" y="255" font-size="190" text-anchor="middle">${glyph}</text>
     </svg>`
  ).toString('base64');

const WHITE = { coin_name: 'Byron', ticker: 'BYRO', symbol: '$', paper: '#ffffff', ink: '#16181d' };
const RED = { coin_name: 'Ruth', ticker: 'RUTH', symbol: '\u20ac', paper: '#e5484d', ink: '#ffffff' };
const PINK = { coin_name: 'Cats', ticker: 'MEOW', symbol: '\u2665', paper: '#ec4899', ink: '#ffffff' };
const BLUE = { coin_name: 'Pete', ticker: 'PETE', symbol: '\u00a3', paper: '#3b82f6', ink: '#ffffff' };
const GREEN = { coin_name: 'Trees', ticker: 'TREE', symbol: '\u25c8', paper: '#16a34a', ink: '#ffffff' };
const YELLOW = { coin_name: 'Mo', ticker: 'MO', symbol: '\u00a5', paper: '#fbbf24', ink: '#1c1608' };
const PURPLE = { coin_name: 'Nobody', ticker: 'NONE', symbol: '\u20bf', paper: '#a855f7', ink: '#ffffff' };
const BLACK = { coin_name: 'Grace', ticker: 'GRCE', symbol: '\u2605', paper: '#17181c', ink: '#ffffff' };

const specimens: [string, Bill][] = [
  ['White — an ordinary one', make({ ...WHITE, serial: 4628, value: 20, face_name: 'Old Blue', image_url: pic('#dbeafe', '#93c5fd', '🐶') })],
  ['Red', make({ ...RED, serial: 312, value: 5, face_name: 'Grandma Ruth', image_url: pic('#fecaca', '#fca5a5', '👵') })],
  ['Pink', make({ ...PINK, serial: 88, value: 10, face_name: 'Mittens', image_url: pic('#fbcfe8', '#f9a8d4', '😺') })],
  ['Blue', make({ ...BLUE, serial: 2091, value: 50, face_name: 'Uncle Pete', image_url: pic('#bfdbfe', '#60a5fa', '🧔') })],
  ['Green', make({ ...GREEN, serial: 777, value: 1, face_name: 'The Landlord', image_url: pic('#bbf7d0', '#4ade80', '🌳') })],
  ['Yellow', make({ ...YELLOW, serial: 1, value: 100, face_name: 'Mo the Cat', image_url: pic('#fef08a', '#fcd34d', '🐱') })],
  ['Purple — no picture yet, this is the empty slot', make({ ...PURPLE, serial: 1234, value: 5, face_name: 'Nobody' })],
  ['Black — a star, 1 in 500', make({ ...BLACK, serial: 42, value: 20, face_name: 'Grace', is_star: true, image_url: pic('#ddd6fe', '#a78bfa', '⭐') })],
];

const css = readFileSync(`${process.cwd()}/src/styles.css`, 'utf8')
  .replace("@import 'tailwindcss';", '');

const body = specimens.map(([caption, bill]) => `
  <figure>
    ${renderToStaticMarkup(<Banknote bill={bill} scale={1} />)}
    <figcaption>${caption}</figcaption>
  </figure>`).join('');

process.stdout.write(`<!doctype html>
<meta charset="utf-8"><title>Faces — cards</title>
<style>
  ${css}
  body { padding: 44px 32px; }
  h1 { font-size: 28px; margin: 0 0 6px; color: #e8cf98; letter-spacing: -0.02em; }
  .sub { color: #9fb8a8; margin: 0 0 34px; font-size: 14px; }
  .sheet { display: flex; flex-wrap: wrap; gap: 30px; }
  figure { margin: 0; }
  figcaption { color: #9fb8a8; font-size: 12.5px; margin-top: 12px; max-width: 300px; }
</style>
<h1>💎 Faces — cards</h1>
<p class="sub">A rounded square, one colour, the picture, the name, and the price with whatever symbol you pick. The serial number is the only thing that makes one worth more than another.</p>
<div class="sheet">${body}</div>
`);
