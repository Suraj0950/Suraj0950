// Draws every card in light and dark into profile/cards/ and writes README.md.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import * as icons from 'simple-icons';
import subsetFont from 'subset-font';

const here = (p) => new URL(p, import.meta.url);
const config = JSON.parse(await readFile(here('config.json'), 'utf8'));
const fonts = {
  400: await readFile(here('fonts/jetbrains-mono-latin-400-normal.woff2')),
  700: await readFile(here('fonts/jetbrains-mono-latin-700-normal.woff2')),
};

/* ---------- data ---------- */

function rng(seed) {
  let a = [...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// null until fetch.mjs has run: cards then say they are waiting, and show no numbers
let data = null;
try {
  data = JSON.parse(await readFile(here('data/github.json'), 'utf8'));
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

/* ---------- helpers ---------- */

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (v) => Math.round(v * 100) / 100;
const fmt = (v) => v.toLocaleString('en-US');
const cut = (s, max) => (s.length > max ? s.slice(0, Math.max(0, max - 3)).trimEnd() + '...' : s);
function wrap(text, max, lines) {
  const out = [''];
  for (const word of text.split(/\s+/)) {
    const next = out.at(-1) ? `${out.at(-1)} ${word}` : word;
    if (next.length <= max || !out.at(-1)) out[out.length - 1] = next;
    else out.push(word);
  }
  if (out.length > lines) out.splice(lines - 1, out.length, out.slice(lines - 1).join(' '));
  return out.map((l) => cut(l, max));
}
const day = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/*
 * One card = one SVG. Base styles are always the finished picture; animation only
 * ever hides things temporarily, so "no animation" shows the finished card.
 */
class Card {
  constructor(w, h, theme, seconds) {
    Object.assign(this, { w, h, t: theme, seconds });
    this.body = [];
    this.defs = [];
    this.chars = { 400: new Set(), 700: new Set() };
    this.css = new Map();
    // every effect shares one loop: build, hold, clear
    this.loop('pop', '0%{opacity:0;transform:scale(0)}3%{opacity:1;transform:scale(1.18)}5%,88%{opacity:1;transform:scale(1)}92%,100%{opacity:0;transform:scale(0)}');
    this.loop('fade', '0%{opacity:0}4%,88%{opacity:1}92%,100%{opacity:0}');
  }
  loop(name, frames, extra = '') {
    this.css.set(name, `@keyframes ${name}{${frames}}.${name}{animation:${name} ${this.seconds}s linear infinite backwards;${extra}}`);
  }
  // attributes for an animated element
  anim(name, delay = 0) {
    return `class="${name}" style="animation-delay:${n(delay)}s"`;
  }
  add(...parts) {
    this.body.push(...parts);
  }
  text(x, y, str, { size = 20, weight = 400, fill = this.t.text, anchor = 'start', extra = '' } = {}) {
    for (const c of String(str)) this.chars[weight].add(c);
    return `<text x="${n(x)}" y="${n(y)}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" ${extra}>${esc(str)}</text>`;
  }
  square(x, y, size, fill, attrs = '') {
    return `<rect x="${n(x)}" y="${n(y)}" width="${n(size)}" height="${n(size)}" rx="${n(size * 0.22)}" fill="${fill}" ${attrs}/>`;
  }
  // small pill in the top-right corner for data that is not real
  tag(label, right = this.w - 20, top = 16) {
    const w = label.length * 9 + 20;
    this.add(`<rect x="${right - w}" y="${top}" width="${w}" height="26" rx="6" fill="${this.t.card}" stroke="${this.t.levels[3]}" stroke-dasharray="4 3"/>`,
      this.text(right - w / 2, top + 18, label, { size: 15, anchor: 'middle', fill: this.t.muted }));
  }
  async svg(title) {
    let faces = '';
    for (const weight of [400, 700]) {
      if (!this.chars[weight].size) continue;
      const font = await subsetFont(fonts[weight], [...this.chars[weight]].join(''), { targetFormat: 'woff2' });
      faces += `@font-face{font-family:JBM;font-weight:${weight};src:url(data:font/woff2;base64,${font.toString('base64')}) format('woff2')}`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-label="${esc(title)}">
<title>${esc(title)}</title>
<style>${faces}text{font-family:JBM,ui-monospace,monospace;white-space:pre}
${[...this.css.values()].join('\n')}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>
<defs>${this.defs.join('')}</defs>
<rect x="1" y="1" width="${this.w - 2}" height="${this.h - 2}" rx="16" fill="${this.t.card}" stroke="${this.t.border}" stroke-width="2"/>
${this.body.join('\n')}
</svg>
`;
  }
}
const SCALE = 'transform-box:fill-box;transform-origin:center';
function newCard(w, h, theme, seconds) {
  const card = new Card(w, h, theme, seconds);
  card.css.set('scale', `.pop{${SCALE}}`);
  return card;
}

/* ---------- icons ---------- */

const SLUGS = { 'html': 'html5', 'html5': 'html5', 'css3': 'css', 'next.js': 'nextdotjs', 'node.js': 'nodedotjs', 'three.js': 'threedotjs', 'tailwind css': 'tailwindcss', 'vue.js': 'vuedotjs', 'c++': 'cplusplus', 'express.js': 'express' };
const LINE = {
  linkedin: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10.5V17M8 7.2v.1M12 17v-6.5M12 13.5c0-4 5-4 5 0V17"/>',
  email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
  generic: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>',
};
function icon(name, x, y, size, color) {
  const key = name.toLowerCase();
  const slug = SLUGS[key] ?? key.replace(/\+/g, 'plus').replace(/\./g, 'dot').replace(/[^a-z0-9]/g, '');
  const si = icons[`si${slug.charAt(0).toUpperCase()}${slug.slice(1)}`];
  const t = `translate(${n(x)} ${n(y)}) scale(${n(size / 24)})`;
  return si
    ? `<path transform="${t}" fill="${color}" d="${si.path}"/>`
    : `<g transform="${t}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${LINE[key] ?? LINE.generic}</g>`;
}

/* ---------- 1. header ---------- */

// photo.grid: squares per side. photo.background: keep the whole picture (drawn faintly).
// photo.colors: "original" for the photo's own colours, "accent" for 7 shades of the accent.
const GRID = config.photo.grid ?? 40;

// Returns GRID*GRID cells: { v: brightness 0..1, rgb }, or null where the background is left empty.
async function readPortrait() {
  const { file, crop, outline, background } = config.photo;
  const S = GRID * 10;
  const source = sharp(await sharp(here(file).pathname).rotate().toBuffer());
  const meta = await source.metadata();
  const box = crop
    ? { left: crop.x, top: crop.y, width: crop.size, height: crop.size }
    : (() => { const s = Math.min(meta.width, meta.height); return { left: (meta.width - s) >> 1, top: 0, width: s, height: s }; })();
  const rgb = await source.extract(box).resize(S, S).removeAlpha().toColourspace('srgb').raw().toBuffer();

  // Which pixels are the person?
  const person = new Uint8Array(S * S);
  if (outline?.length > 2) {
    const pts = outline.map(([x, y]) => `${((x - box.left) * S) / box.width},${((y - box.top) * S) / box.height}`).join(' ');
    const mask = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}"><rect width="${S}" height="${S}" fill="#000"/><polygon points="${pts}" fill="#fff"/></svg>`))
      .extractChannel(0).raw().toBuffer();
    mask.forEach((v, i) => { person[i] = v > 127 ? 1 : 0; });
  } else if (background) {
    person.fill(1);
  } else {
    // plain background: flood in from the top and side edges over similar colours
    person.fill(1);
    const bg = [0, 1, 2].map((c) => [0, S - 1, S * 10, S * 11 - 1].reduce((a, i) => a + rgb[i * 3 + c], 0) / 4);
    const stack = [];
    for (let i = 0; i < S; i++) stack.push(i, i * S, i * S + S - 1);
    while (stack.length) {
      const i = stack.pop();
      if (i < 0 || i >= S * S || !person[i] || Math.hypot(...bg.map((v, c) => rgb[i * 3 + c] - v)) > 42) continue;
      person[i] = 0;
      stack.push(i - S, i + S);
      if (i % S) stack.push(i - 1);
      if (i % S < S - 1) stack.push(i + 1);
    }
  }

  const cell = S / GRID;
  const values = [];
  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      let sum = 0, count = 0, all = 0;
      const total = [0, 0, 0];
      for (let y = gy * cell; y < (gy + 1) * cell; y++) {
        for (let x = gx * cell; x < (gx + 1) * cell; x++) {
          const i = y * S + x;
          const light = 0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2];
          all += light;
          if (!person[i] && !background) continue;
          if (person[i]) sum += light;
          for (let c = 0; c < 3; c++) total[c] += rgb[i * 3 + c];
          count++;
        }
      }
      const size = cell * cell;
      let inside = 0;
      for (let y = gy * cell; y < (gy + 1) * cell; y++) for (let x = gx * cell; x < (gx + 1) * cell; x++) inside += person[y * S + x];
      const front = inside >= size * 0.5;
      if (!front && !background) values.push(null);
      else values.push({ front, v: (front ? sum / inside : all / size) / 255, rgb: total.map((t) => t / count) });
    }
  }
  // stretch contrast using only the person
  const sorted = values.filter((c) => c?.front).map((c) => c.v).sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.02)], hi = sorted[Math.floor(sorted.length * 0.98)];
  const stretch = (v) => Math.min(1, Math.max(0, (v - lo) / (hi - lo || 1)));
  const all = values.filter(Boolean).map((c) => c.v).sort((a, b) => a - b);
  const min = all[Math.floor(all.length * 0.01)], max = all[Math.floor(all.length * 0.99)];
  const boost = (x) => Math.min(255, Math.max(0, Math.round((x - min * 255) / (max - min || 1))));
  return values.map((c) => c && {
    front: c.front,
    v: c.front ? stretch(c.v) ** 0.85 : c.v,
    rgb: `#${c.rgb.map((x) => boost(x).toString(16).padStart(2, '0')).join('')}`,
  });
}

const FONT_5x7 = Object.fromEntries(Object.entries({
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '11111 00100 00100 00100 00100 00100 11111', J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 11001 10101 10011 10001 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 11011 10001', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
  0: '01110 10011 10101 10101 10101 11001 01110', 1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00110 01000 10000 11111', 3: '11110 00001 00001 01110 00001 00001 11110',
  4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110',
  6: '01110 10000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00001 01110',
  '-': '00000 00000 00000 11111 00000 00000 00000', '.': '00000 00000 00000 00000 00000 01100 01100',
  ' ': '00000 00000 00000 00000 00000 00000 00000',
}).map(([k, v]) => [k, v.split(' ')]));

function header(theme, portrait, mode) {
  const card = newCard(1280, 420, theme, 13);
  const [empty, l1, l2, l3, l4] = theme.levels;

  // portrait: squares appear in small batches, rippling from the top-left corner
  const box = 392, pitch = box / GRID, px = 16, py = 14, dot = pitch * 0.86, r = rng('portrait');
  card.defs.push(`<pattern id="cells" x="${px}" y="${py}" width="${n(pitch)}" height="${n(pitch)}" patternUnits="userSpaceOnUse">${card.square(0, 0, dot, empty)}</pattern>`);
  const [tl, tr, br, bl] = ['tl', 'tr', 'br', 'bl'].map((k) => (config.photo.rounded?.includes(k) ? config.photo.radius ?? 64 : 0));
  card.defs.push(`<clipPath id="corners"><path d="M${px + tl} ${py}H${px + box - tr}Q${px + box} ${py} ${px + box} ${py + tr}V${py + box - br}Q${px + box} ${py + box} ${px + box - br} ${py + box}H${px + bl}Q${px} ${py + box} ${px} ${py + box - bl}V${py + tl}Q${px} ${py} ${px + tl} ${py}Z"/></clipPath>`);
  card.add('<g clip-path="url(#corners)">', `<rect x="${px}" y="${py}" width="${box}" height="${box}" fill="url(#cells)"/>`);
  const groups = new Map();
  portrait.forEach((c, i) => {
    if (!c) return;
    const gx = i % GRID, gy = (i / GRID) | 0;
    // in accent mode the light theme draws with dark ink, the dark theme with light
    // the background stays faint: only its bright parts (such as lettering) pick up a tint
    const fill = config.photo.colors === 'original' ? c.rgb
      : c.front ? theme.portrait[Math.round((mode === 'light' ? 1 - c.v : c.v) * 6)]
      : theme.backdrop[Math.min(theme.backdrop.length - 1, Math.floor(c.v * 1.6 * theme.backdrop.length))];
    const bucket = Math.floor(((gx + gy) / (2 * GRID)) * 30 + r() * 6);
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket).push(card.square(px + gx * pitch, py + gy * pitch, dot, fill));
  });
  for (const [bucket, squares] of groups) card.add(`<g ${card.anim('fade', bucket * 0.08)}>${squares.join('')}</g>`);
  card.add('</g>');

  // name in squares, in its own colours if the theme has "name" (to match the photo)
  const inkColors = theme.name?.ink ?? [mode === 'light' ? l3 : l4];
  const grid = theme.name?.grid ?? theme.levels;
  const mix = (t) => {
    if (inkColors.length < 2) return inkColors[0];
    const [a, b] = inkColors.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
    return `#${a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
  };
  const letters = [...String(config.name).toUpperCase().slice(0, 8)].map((c) => FONT_5x7[c] ?? FONT_5x7[' ']);
  const nameCols = letters.length * 6 - 1, cols = nameCols + 4, rows = 9;
  const cell = Math.min(22, 808 / cols), size = cell - 3;
  const left = 428 + (824 - cols * cell) / 2, top = 46;
  const lit = new Set();
  letters.forEach((glyph, li) => glyph.forEach((row, y) => [...row].forEach((bit, x) => {
    if (bit === '1') lit.add(`${li * 6 + x + 2},${y + 1}`);
  })));

  // "graph": the random starting picture. "ink": the name. Both switch column by column.
  card.loop('graph', '0%,14%{opacity:1}20%,92%{opacity:0}97%,100%{opacity:1}', 'opacity:0');
  card.loop('ink', '0%,13%{opacity:0;transform:scale(.3)}18%{opacity:1;transform:scale(1.2)}21%,90%{opacity:1;transform:scale(1)}95%,100%{opacity:0;transform:scale(.3)}', SCALE);
  const noise = rng('graph');
  const inkRects = [];
  for (let x = 0; x < cols; x++) {
    const column = [], ink = [];
    for (let y = 0; y < rows; y++) {
      const sx = left + x * cell, sy = top + y * cell;
      card.add(card.square(sx, sy, size, grid[0]));
      const level = grid[[0, 0, 1, 1, 2, 3, 4][Math.floor(noise() * 7)]];
      column.push(card.square(sx, sy, size, level));
      if (lit.has(`${x},${y}`)) {
        ink.push(card.square(sx, sy, size, mix((x - 2) / Math.max(1, nameCols - 1)), card.anim('ink', x * 0.04 + y * 0.015)));
        inkRects.push(card.square(sx, sy, size, '#fff'));
      }
    }
    card.add(`<g ${card.anim('graph', x * 0.04)}>${column.join('')}</g>`, ...ink);
  }

  // soft light sweeping across the lit name
  card.defs.push(`<clipPath id="name">${inkRects.join('')}</clipPath>`,
    '<linearGradient id="shine"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>');
  const travel = cols * cell + 180;
  card.loop('sweep', `0%,36%{opacity:1;transform:translateX(0)}56%{opacity:1;transform:translateX(${n(travel)}px)}57%,100%{opacity:0;transform:translateX(${n(travel)}px)}`, 'opacity:0');
  card.add(`<g clip-path="url(#name)"><rect class="sweep" x="${n(left - 180)}" y="${top}" width="180" height="${n(rows * cell)}" fill="url(#shine)"/></g>`);

  const cx = left + (cols * cell) / 2;
  let y = top + rows * cell + 46;
  wrap(config.role, 58, 3).forEach((line, i) => {
    card.add(`<g ${card.anim('fade', 3 + i * 0.2)}>${card.text(cx, y, line, { size: 22, anchor: 'middle' })}</g>`);
    y += 32;
  });
  const locW = config.location.length * 11.4;
  card.add(`<g ${card.anim('fade', 3.6)}>${card.square(cx - locW / 2 - 24, y - 3, 13, inkColors[0])}${card.text(cx + 6, y + 9, config.location, { size: 19, anchor: 'middle', fill: theme.muted })}</g>`);
  return card;
}

/* ---------- 2. about ---------- */

function about(theme) {
  const commits = config.about.commits;
  const gap = 62, top = 108;
  const card = newCard(1280, top + commits.length * gap + 6, theme, 12);
  card.add(card.text(32, 50, '$ git log --graph', { size: 22, weight: 700 }));
  if (config.about.example) card.tag('Example: edit config.json');
  card.loop('draw', '0%{transform:scaleY(0)}5%,88%{transform:scaleY(1)}92%,100%{transform:scaleY(0)}', 'transform-box:fill-box;transform-origin:top');

  commits.forEach((c, i) => {
    const y = top + i * gap, delay = 0.3 + i * 0.5;
    const hash = createHash('sha1').update(c.message).digest('hex').slice(0, 7);
    if (i < commits.length - 1) card.add(`<rect x="45" y="${y}" width="4" height="${gap}" fill="${theme.levels[2]}" ${card.anim('draw', delay + 0.1)}/>`);
    card.add(card.square(37, y - 10, 20, theme.levels[i === 0 ? 4 : 3], card.anim('pop', delay)));

    let x = 84;
    let row = card.text(x, y + 7, hash, { size: 20, weight: 700, fill: theme.levels[3] });
    x += 7 * 12 + 18;
    if (i === 0) {
      const head = '(HEAD -> main)';
      row += card.text(x, y + 7, head, { size: 20, weight: 700, fill: theme.text });
      x += head.length * 12 + 14;
    }
    const dateW = c.date.length * 10.8;
    row += card.text(x, y + 7, cut(c.message, Math.floor((1240 - dateW - 30 - x) / 12)), { size: 20 });
    row += card.text(1244, y + 7, c.date, { size: 18, anchor: 'end', fill: theme.muted });
    card.add(`<g ${card.anim('fade', delay + 0.1)}>${row}</g>`);
  });
  return card;
}

/* ---------- 3. stack ---------- */

function stack(theme) {
  const tools = config.stack.tools.slice(0, 16);
  const w = 139, h = 122, gap = 14, top = 76;
  const card = newCard(1280, top + Math.ceil(tools.length / 8) * (h + gap) + 12, theme, 12);
  card.add(card.text(32, 48, '$ ls ~/stack', { size: 22, weight: 700 }));
  if (config.stack.example) card.tag('Example: edit config.json');
  card.loop('flip', '0%{opacity:0;transform:scaleX(0)}2%{opacity:1;transform:scaleX(.15)}6%,88%{opacity:1;transform:scaleX(1)}92%,100%{opacity:0;transform:scaleX(0)}', SCALE);
  tools.forEach((tool, i) => {
    const x = 35 + (i % 8) * (w + gap), y = top + ((i / 8) | 0) * (h + gap);
    const size = Math.min(17, Math.floor((w - 12) / (tool.length * 0.6)));
    card.add(`<g ${card.anim('flip', 0.2 + i * 0.13)}><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${theme.levels[0]}" stroke="${theme.border}"/>`
      + icon(tool, x + w / 2 - 24, y + 20, 48, theme.levels[3])
      + card.text(x + w / 2, y + 102, tool, { size, anchor: 'middle' }) + '</g>');
  });
  return card;
}

const WAITING = 'Loads on the first GitHub Actions run';
function waiting(theme, w, h, title) {
  const card = newCard(w, h, theme, 11);
  card.add(card.text(28, 44, title, { size: 24, weight: 700 }),
    card.text(w / 2, h / 2 + 8, WAITING, { size: 18, anchor: 'middle', fill: theme.muted }));
  for (let i = 0; i < 12; i++) card.add(card.square(w / 2 - 130 + i * 22, h / 2 + 36, 16, theme.levels[1 + (i % 4)], card.anim('pop', 0.2 + i * 0.1)));
  return card;
}

/* ---------- 4. stats ---------- */

const statItems = () => [['Commits', data.commits], ['PRs', data.pullRequests], ['Issues', data.issues], ['Stars', data.stars], ['Repos', data.repos]];

function stats(theme) {
  if (!data) return waiting(theme, 630, 380, 'Stats');
  const card = newCard(630, 380, theme, 11);
  card.add(card.text(28, 44, 'Stats', { size: 24, weight: 700 }),
    card.text(28, 72, `${fmt(data.followers)} follower${data.followers === 1 ? '' : 's'}`, { size: 17, fill: theme.muted }));
  card.loop('drop', '0%{opacity:0;transform:translateY(-60px)}4%{opacity:1;transform:translateY(5px)}5%,88%{opacity:1;transform:translateY(0)}92%,100%{opacity:0;transform:translateY(12px)}');
  const max = Math.max(1, ...statItems().map(([, v]) => v));
  statItems().forEach(([label, value], i) => {
    // log scale: the biggest number gets 10 blocks, any non-zero number at least 1
    const blocks = value > 0 ? Math.max(1, Math.round((Math.log(value + 1) / Math.log(max + 1)) * 10)) : 0;
    const x = 44 + i * 115, base = 320, delay = 0.2 + i * 0.22;
    card.add(`<rect x="${x + 8}" y="${base + 2}" width="66" height="3" fill="${theme.border}"/>`);
    for (let b = 0; b < blocks; b++) {
      card.add(`<rect x="${x + 8}" y="${base - (b + 1) * 19}" width="66" height="16" rx="4" fill="${theme.levels[1 + Math.min(3, Math.floor((b / 10) * 4))]}" ${card.anim('drop', delay + b * 0.09)}/>`);
    }
    card.add(`<g ${card.anim('fade', delay + blocks * 0.09 + 0.2)}>${card.text(x + 41, base - blocks * 19 - 10, fmt(value), { size: 22, weight: 700, anchor: 'middle' })}</g>`,
      card.text(x + 41, 345, label, { size: 17, anchor: 'middle', fill: theme.muted }));
  });
  card.add(card.text(602, 368, 'commits, PRs, issues: last 12 months', { size: 12, anchor: 'end', fill: theme.muted }));
  return card;
}

/* ---------- 5. languages ---------- */

// top 4 plus "Other", as whole squares that always add up to 100
function languageShares() {
  const total = data.languages.reduce((a, l) => a + l.size, 0);
  if (!total) return [];
  const list = data.languages.slice(0, data.languages.length > 5 ? 4 : 5).map((l) => ({ ...l }));
  if (data.languages.length > list.length) list.push({ name: 'Other', size: total - list.reduce((a, l) => a + l.size, 0) });
  for (const l of list) { l.percent = (l.size / total) * 100; l.squares = Math.floor(l.percent); }
  const spare = 100 - list.reduce((a, l) => a + l.squares, 0);
  [...list].sort((a, b) => (b.percent % 1) - (a.percent % 1)).slice(0, spare).forEach((l) => l.squares++);
  return list;
}

function languages(theme) {
  if (!data) return waiting(theme, 630, 380, 'Languages');
  const card = newCard(630, 380, theme, 12);
  card.add(card.text(28, 44, 'Languages', { size: 24, weight: 700 }),
    card.text(28, 72, '1 square = 1%', { size: 17, fill: theme.muted }));
  const l = theme.levels;
  const colors = [l[4], l[3], l[2], l[1], theme.muted];
  const shares = languageShares();
  const fills = shares.flatMap((s, i) => Array(s.squares).fill(colors[i]));
  for (let i = 0; i < 100; i++) {
    const x = 28 + (i % 10) * 27, y = 90 + ((i / 10) | 0) * 27;
    card.add(card.square(x, y, 23, l[0]));
    if (fills[i]) card.add(card.square(x, y, 23, fills[i], card.anim('pop', 0.2 + i * 0.028)));
  }
  if (!shares.length) card.add(card.text(330, 200, 'No code yet', { size: 20, fill: theme.muted }));
  shares.forEach((s, i) => {
    const y = 120 + i * 48;
    const pct = s.percent < 1 ? '<1%' : `${Math.round(s.percent)}%`;
    card.add(`<g ${card.anim('fade', 0.3 + i * 0.3)}>${card.square(330, y - 14, 18, colors[i])}${card.text(360, y, cut(s.name, 16), { size: 19 })}${card.text(602, y, pct, { size: 19, weight: 700, anchor: 'end' })}</g>`);
  });
  return card;
}

/* ---------- 6. streak ---------- */

function streaks() {
  const days = data.weeks.flat();
  let longest = [], run = [];
  for (const d of days) {
    run = d.count ? [...run, d] : [];
    if (run.length > longest.length) longest = run;
  }
  // a quiet today does not end the streak until tomorrow
  let end = days.length - 1;
  if (end >= 0 && !days[end].count) end--;
  let start = end;
  while (start >= 0 && days[start].count) start--;
  return { days, longest, current: days.slice(start + 1, end + 1) };
}
const range = (s) => (s.length ? (s.length === 1 ? day(s[0].date) : `${day(s[0].date).replace(/ \d{4}$/, s[0].date.slice(0, 4) === s.at(-1).date.slice(0, 4) ? '' : '$&')} - ${day(s.at(-1).date)}`) : 'no active days');
const plural = (s) => `${s.length} day${s.length === 1 ? '' : 's'}`;

function streak(theme) {
  if (!data) return waiting(theme, 1280, 320, 'Contribution streak');
  const card = newCard(1280, 320, theme, 14);
  const { days, longest, current } = streaks();
  card.add(card.text(28, 44, 'Contribution streak', { size: 24, weight: 700 }));

  const pitch = Math.min(18, 954 / Math.max(1, data.weeks.length)), size = pitch - 3, left = 30, top = 108;
  const inStreak = new Set(longest.map((d) => d.date));
  const marks = [];
  const columns = data.weeks.map(() => []);
  let lastMonth = '', lastX = -100;
  data.weeks.forEach((week, w) => {
    const x = left + w * pitch;
    const month = new Date(`${week[0].date}T00:00:00Z`).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
    if (month !== lastMonth && x - lastX > 40 && w < data.weeks.length - 2) {
      card.add(card.text(x, 94, month, { size: 14, fill: theme.muted }));
      lastX = x;
    }
    lastMonth = month;
    for (const d of week) {
      const y = top + d.weekday * pitch;
      card.add(card.square(x, y, size, theme.levels[0]));
      if (d.level) columns[w].push(card.square(x, y, size, theme.levels[d.level]));
      if (inStreak.has(d.date)) marks.push({ x, y });
    }
  });
  columns.forEach((c, w) => c.length && card.add(`<g ${card.anim('fade', 0.1 + w * 0.035)}>${c.join('')}</g>`));

  // the longest streak lights up one day at a time, after the graph is built
  card.loop('light', '0%{opacity:0;transform:scale(2)}3%,70%{opacity:1;transform:scale(1)}74%,100%{opacity:0;transform:scale(1)}', SCALE);
  const step = Math.min(0.16, 3.2 / Math.max(1, marks.length));
  marks.forEach((m, i) => card.add(card.square(m.x, m.y, size, theme.levels[4], `stroke="${theme.text}" stroke-width="2" ${card.anim('light', 2.8 + i * step)}`)));

  // legend
  const ly = top + 7 * pitch + 24;
  card.add(card.text(left, ly, 'Less', { size: 14, fill: theme.muted }), ...theme.levels.map((c, i) => card.square(left + 46 + i * 20, ly - 12, 15, c)),
    card.text(left + 152, ly, 'More', { size: 14, fill: theme.muted }),
    card.square(left + 226, ly - 12, 15, theme.levels[4], `stroke="${theme.text}" stroke-width="2"`), card.text(left + 250, ly, 'longest streak', { size: 14, fill: theme.muted }));

  card.add(`<rect x="1002" y="24" width="2" height="272" fill="${theme.border}"/>`);
  [['Total contributions', fmt(data.total), 'in the last year'], ['Current streak', plural(current), range(current)], ['Longest streak', plural(longest), range(longest)]]
    .forEach(([label, value, sub], i) => {
      const y = 52 + i * 94;
      card.add(card.text(1028, y, label, { size: 16, fill: theme.muted }),
        `<g ${card.anim('fade', 0.6 + i * 0.5)}>${card.text(1028, y + 36, value, { size: 32, weight: 700, fill: theme.levels[3] })}</g>`,
        card.text(1028, y + 60, sub, { size: 14, fill: theme.muted }));
    });
  return card;
}

/* ---------- 7. projects ---------- */

const LANG_COLORS = { JavaScript: '#f1e05a', TypeScript: '#3178c6', Python: '#3572A5', HTML: '#e34c26', CSS: '#663399', Java: '#b07219', 'C++': '#f34b7d', C: '#555555', Go: '#00ADD8', Rust: '#dea584', PHP: '#4F5D95', Ruby: '#701516', Shell: '#89e051', Dart: '#00B4AB', Kotlin: '#A97BFF', Swift: '#F05138', 'Jupyter Notebook': '#DA5B0B', Vue: '#41b883' };

function projectsHeading(theme) {
  const card = newCard(1280, 92, theme, 10);
  card.add(card.text(32, 55, '$ ls ~/projects', { size: 24, weight: 700 }));
  if (!projects.length) card.add(card.text(330, 55, WAITING, { size: 18, fill: theme.muted }));
  for (let i = 0; i < (projects.length ? 24 : 14); i++) card.add(card.square(1248 - ((projects.length ? 24 : 14) - i) * 22, 37, 18, theme.levels[1 + (i % 4)], card.anim('pop', 0.2 + i * 0.07)));
  return card;
}

function project(theme, p) {
  const card = newCard(630, 270, theme, 11);
  // a row of squares down the left edge
  for (let i = 0; i < 9; i++) card.add(card.square(22, 28 + i * 25, 14, theme.levels[1 + (i % 4)], card.anim('pop', 0.1 + i * 0.09)));
  const name = cut(p.name, p.example ? 22 : 37);
  card.add(`<g ${card.anim('fade', 0.3)}>${card.text(56, 55, name, { size: 25, weight: 700, fill: theme.levels[3] })}</g>`);
  if (p.example) card.tag('Example', 608, 32);
  wrap(p.description, 45, 3).forEach((line, i) => card.add(`<g ${card.anim('fade', 0.6 + i * 0.25)}>${card.text(56, 101 + i * 31, line, { size: 20 })}</g>`));
  if (p.language) card.add(`<g ${card.anim('fade', 1.4)}>${card.square(56, 195, 16, LANG_COLORS[p.language] ?? theme.muted)}${card.text(82, 209, p.language, { size: 18, fill: theme.muted })}</g>`);
  let x = 56;
  p.tags.slice(0, 3).forEach((tag, i) => {
    const label = cut(tag, 15), w = label.length * 9.6 + 24;
    card.add(`<g ${card.anim('pop', 1.6 + i * 0.2)}><rect x="${n(x)}" y="226" width="${n(w)}" height="28" rx="7" fill="${theme.levels[0]}"/>${card.text(x + w / 2, 245, label, { size: 16, anchor: 'middle' })}</g>`);
    x += w + 10;
  });
  return card;
}

/* ---------- 8. links ---------- */

function link(theme, l) {
  const card = newCard(300, 88, theme, 10);
  for (let i = 0; i < 12; i++) card.add(card.square(22 + i * 22, 70, 14, theme.levels[1 + (i % 4)], card.anim('pop', 0.3 + i * 0.07)));
  const w = 34 + 14 + l.label.length * 13.2, x = (300 - w) / 2;
  card.add(`<g ${card.anim('fade', 0.1)}>${icon(l.icon, x, 18, 34, theme.levels[3])}${card.text(x + 48, 43, l.label, { size: 22, weight: 700 })}</g>`);
  return card;
}

/* ---------- 9. footer ---------- */

function footer(theme) {
  const card = newCard(1280, 190, theme, 12);
  card.loop('type', '0%,2%{opacity:0}3%,90%{opacity:1}92%,100%{opacity:0}');
  const cmd = 'git push origin main';
  card.add(card.text(40, 55, '$', { size: 24, weight: 700, fill: theme.levels[3] }));
  [...cmd].forEach((c, i) => c !== ' ' && card.add(`<g ${card.anim('type', i * 0.08)}>${card.text(69 + i * 14.4, 55, c, { size: 24, weight: 700 })}</g>`));
  for (let i = 0; i < 48; i++) {
    const x = 40 + i * 25;
    card.add(card.square(x, 82, 21, theme.levels[0]), card.square(x, 82, 21, theme.levels[1 + Math.min(3, Math.floor(i / 12))], card.anim('pop', 1.7 + i * 0.05)));
  }
  card.add(`<g ${card.anim('fade', 4.3)}>${card.text(40, 148, 'Everything up-to-date', { size: 22, fill: theme.muted })}</g>`);
  return card;
}

/* ---------- write ---------- */

const portrait = await readPortrait();
// "auto" takes your pinned and latest repos; a list in config.json overrides it
const projects = (Array.isArray(config.projects) ? config.projects : data?.projects ?? []).slice(0, 4);
const links = config.links.slice(0, 4);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const { longest, current } = data ? streaks() : {};

const cards = [
  { id: 'header', draw: (t, mode) => header(t, portrait, mode), alt: `${config.name}: ${config.role}. ${config.location}.` },
  { id: 'about', draw: about, alt: `About me${config.about.example ? ' (example)' : ''}: ${config.about.commits.map((c) => `${c.message} (${c.date})`).join('; ')}` },
  { id: 'stack', draw: stack, alt: `My stack${config.stack.example ? ' (example)' : ''}: ${config.stack.tools.slice(0, 16).join(', ')}` },
  { id: 'stats', draw: stats, alt: data ? `GitHub stats: ${statItems().map(([k, v]) => `${fmt(v)} ${k.toLowerCase()}`).join(', ')}` : `GitHub stats. ${WAITING}.` },
  { id: 'languages', draw: languages, alt: data ? `Languages: ${languageShares().map((l) => `${l.name} ${Math.round(l.percent)}%`).join(', ')}` : `Languages. ${WAITING}.` },
  { id: 'streak', draw: streak, alt: data ? `${fmt(data.total)} contributions in the last year. Current streak ${plural(current)}, longest ${plural(longest)}.` : `Contribution streak. ${WAITING}.` },
  { id: 'projects', draw: projectsHeading, alt: 'Projects' },
  ...projects.map((p, i) => ({ id: `project-${i + 1}`, draw: (t) => project(t, p), alt: `${p.name}${p.example ? ' (example)' : ''}: ${p.description} ${p.language}. Tags: ${p.tags.join(', ')}` })),
  ...links.map((l) => ({ id: `link-${slug(l.label)}`, draw: (t) => link(t, l), alt: l.label })),
  { id: 'footer', draw: footer, alt: 'git push origin main: Everything up-to-date' },
];

// start clean so renamed cards do not leave old files behind
await rm(here('cards/'), { recursive: true, force: true });
await mkdir(here('cards/'), { recursive: true });
for (const c of cards) {
  for (const mode of ['light', 'dark']) {
    await writeFile(here(`cards/${c.id}-${mode}.svg`), await c.draw(config.colors[mode], mode).svg(c.alt));
  }
}

const pic = (id, width, url) => {
  const c = cards.find((k) => k.id === id);
  const img = `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${id}-dark.svg"><img src="profile/cards/${id}-light.svg" width="${width}" alt="${esc(c.alt)}"></picture>`;
  return url ? `<a href="${esc(url)}">${img}</a>` : img;
};
const row = (items) => `<p align="center">\n${items.join('\n')}\n</p>`;
const pairs = (items) => items.flatMap((_, i) => (i % 2 ? [] : [row(items.slice(i, i + 2))]));
const linkUrl = (l) => (l.icon === 'email' && l.url && !l.url.startsWith('mailto:') ? `mailto:${l.url}` : l.url);

await writeFile(here('../README.md'), [
  '<!-- Written by profile/render.mjs. Edit profile/config.json instead. -->',
  ...['header', 'about', 'stack'].map((id) => row([pic(id, '100%')])),
  row([pic('stats', '49%'), pic('languages', '49%')]),
  row([pic('streak', '100%')]),
  row([pic('projects', '100%')]),
  ...pairs(projects.map((p, i) => pic(`project-${i + 1}`, '49%', p.url))),
  row(links.map((l) => pic(`link-${slug(l.label)}`, '23%', linkUrl(l)))),
  row([pic('footer', '100%')]),
].join('\n\n') + '\n');

console.log(`Wrote ${cards.length * 2} cards and README.md${data ? '' : ' (no GitHub data yet)'}.`);
