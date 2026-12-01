// Jotun, pixel edition.
// The hero sky is pixelfx's aurora, redrawn at a finer pixel by aurora-hd.js (the vendored original stays
// unmodified). Everything else (the range, the climbers, the maps, the route, the dawn) is drawn here into
// pixelfx frames with its painter and composite: opaque color, additive light, 4x4 ordered dither, hard steps.
// pixelfx: MIT, (c) 2026 Patch and Hugo Duprez. See vendor/pixelfx/LICENSE and NOTICE.md.

import { createFrame, clearFrame, composite, painterFor, hex, mix, rgb, rand, clamp, noise, fbm, RAMP } from './vendor/pixelfx/src/core/index.js';
import { field, sample } from './vendor/pixelfx/src/fx/weather/_lib.js';
import { drawAurora, LOOP } from './aurora-hd.js';

// ?t=4 freezes time at 4 s (for screenshots); reduced motion gets one still frame and no parallax
const Q = new URLSearchParams(location.search);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const FROZEN = Q.has('t') ? parseFloat(Q.get('t')) || 0 : null;
const STILL = FROZEN !== null || reduced;
let T = FROZEN ?? 4.5;

const BAY = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const bay = (x, y) => BAY[((y & 3) << 2) | (x & 3)];
const ramp = (a) => a.map(hex);
const pal = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, hex(v)]));
const rgba = (r, g, b, a) => ((a & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255);
const light = (c, k) => rgb((c & 255) * k, ((c >>> 8) & 255) * k, ((c >>> 16) & 255) * k);

// a translucent pixel over whatever is in the color buffer (the painter's blendPx, unclipped and unfaded)
function blendC(C, i, c, a) {
  const d = C[i], da = (d >>> 24) / 255, oa = a + da * (1 - a), k = a / oa, j = 1 - k;
  const r = ((c & 255) * k + (d & 255) * j) & 255, g = (((c >>> 8) & 255) * k + ((d >>> 8) & 255) * j) & 255;
  const b = (((c >>> 16) & 255) * k + ((d >>> 16) & 255) * j) & 255;
  C[i] = (((oa * 255) & 255) << 24) | (b << 16) | (g << 8) | r;
}

// a canvas w x h CSS px drawn at one art pixel = P CSS px, rounded up so it covers the box
function sizeCanvas(cv, w, h, P) {
  const W = Math.max(1, Math.ceil(w / P)), H = Math.max(1, Math.ceil(h / P));
  cv.width = W;
  cv.height = H;
  cv.style.width = W * P + 'px';
  cv.style.height = H * P + 'px';
  return [W, H];
}

// ─────────────────────────────────────────────────────────── mountains
// A layer is a silhouette (the lowest of its peaks' flanks, roughened), lit from the left of each peak's spine,
// snow above a jagged snowline, a 1 px rim on top, and a dithered step down into its base color with depth.
// K holds how much of the sky's light each pixel catches (rims and snow), so the ridges glow with the aurora.
// Sizes are in art pixels of the hero's range; s.u scales them for a layer drawn at a finer pixel.
function buildLayer(s, W, H) {
  const u = s.u ?? 1, C = new Uint32Array(W * H), K = new Float32Array(W * H), top = new Int16Array(W), own = new Uint8Array(W);
  const pk = s.peaks.map(([x, y, sl, sr]) => ({ x: x * W, y: y * H, sl, sr }));
  for (let x = 0; x < W; x++) {
    let best = Infinity, bi = 0;
    for (let i = 0; i < pk.length; i++) {
      const p = pk[i], d = x + 0.5 - p.x, ad = Math.abs(d);
      const y = p.y + (d < 0 ? p.sl : p.sr) * ad * (1.3 - 0.45 * Math.min(1, ad / (46 * u)));
      if (y < best) (best = y), (bi = i);
    }
    best += s.crag * u * (noise(x / (7 * u), s.seed) + 0.5 * noise(x / (2.6 * u), s.seed + 7));
    top[x] = Math.round(s.floor ? Math.min(best, s.floor * H) : best);
    own[x] = bi;
  }
  if (s.flat) {
    const p = pk[0], a = Math.max(0, Math.round(p.x - s.flat * u)), b = Math.min(W - 1, Math.round(p.x + s.flat * u));
    let m = Infinity;
    for (let x = a; x <= b; x++) m = Math.min(m, top[x]);
    for (let x = a; x <= b; x++) top[x] = m;
  }
  let minTop = H;
  for (let x = 0; x < W; x++) {
    const p = pk[own[x]], t0 = top[x];
    minTop = Math.min(minTop, Math.max(0, t0));
    const snowY = s.snow ? s.snow * H + 1.5 * u * noise(x / (6 * u), s.seed + 9) + s.jag * u * 1.7 * Math.max(0, noise(x / (3.2 * u), s.seed + 5)) ** 1.3 : -1;
    for (let y = Math.max(0, t0); y < H; y++) {
      const i = y * W + x, d = y - t0;
      const spine = p.x + s.drift * (y - p.y) + 1.6 * u * noise(y / (3.5 * u), s.seed + 3);
      const lit = s.litRight?.(p) ? x + 0.5 > spine : x + 0.5 < spine;
      let c, k = 0;
      if (y < snowY) {
        c = d === 0 ? s.pal.snowRim : lit ? s.pal.snowLit : s.pal.snowShade;
        k = d === 0 ? 1 : lit ? 0.5 : 0.28;
      } else {
        c = d === 0 ? (lit ? s.pal.rim : s.pal.rimS) : lit ? s.pal.lit : s.pal.shade;
        k = d === 0 ? (lit ? 0.32 : 0.12) : 0;
        if (d > (s.fade + (bay(x, y) - 0.5) * 7) * u) c = s.pal.deep;
      }
      C[i] = c;
      K[i] = k * (s.glow ?? 1);
    }
  }
  return { ...s, C, K, top, minTop, pk };
}

// stamp a layer into the frame dy pixels down: its pixels replace the sky, and its light is only what it catches
function stamp(frame, l, dy, A, glowColor) {
  const W = frame.w, H = frame.h, C = frame.color, L = frame.light, LC = l.C, K = l.K;
  for (let y = Math.max(0, l.minTop + dy); y < H; y++) {
    const ly = y - dy;
    if (ly < 0 || ly >= H) continue;
    const ro = ly * W, rw = y * W;
    for (let x = 0; x < W; x++) {
      const c = LC[ro + x];
      if (!c) continue;
      C[rw + x] = c;
      const k = K[ro + x] * A[x];
      L[rw + x] = k > 0.02 ? light(glowColor, k) : 0;
    }
  }
}

// ─────────────────────────────────────────────────────────── climbers
// People with lights, far off on the massif, each on their own time: they come up out of the valley on
// switchbacks, wait a while at their spot, climb on toward the snow and their light goes out; later they come
// up again. The spots are the dots of a loose JOTUN (a sparse 3 x 4 alphabet), so the name is always half
// there and never quite finished, as people arrive and leave one by one. A few others just pass through.
// Nobody leaves the rock: every step is kept below the ridge line.
const FIRE = RAMP.fire, GOLD = RAMP.gold;
const DOTS = {
  J: ['..#', '..#', '#.#', '.#.'],
  O: ['.#.', '#.#', '#.#', '.#.'],
  T: ['###', '.#.', '.#.', '.#.'],
  U: ['#.#', '#.#', '#.#', '.#.'],
  N: ['#..#', '##.#', '#.##', '#..#'],
};
// the lights people carry: lively torches, small low torches, steady lanterns, cold headlamps
const LIGHTS = [
  { core: [FIRE[6], FIRE[5]], tip: [FIRE[4], FIRE[3]], glow: hex('#ff8a2a'), r: 4.4, k: 0.34, fl: 0.45, sp: 5.3 },
  { core: [FIRE[5], FIRE[4]], tip: [FIRE[3], FIRE[2]], glow: hex('#e8561e'), r: 3.3, k: 0.26, fl: 0.5, sp: 7.5 },
  { core: [GOLD[6], GOLD[5]], tip: null, glow: hex('#ffc84a'), r: 5.4, k: 0.24, fl: 0.1, sp: 1.3 },
  { core: [hex('#ffffff'), hex('#d8f4ff')], tip: null, glow: hex('#a8dcff'), r: 3.2, k: 0.3, fl: 0.05, sp: 2 },
];
const ease = (u) => u * u * (3 - 2 * u);

function path(pts) {
  const seg = [];
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) || 0.001;
    seg.push({ a: pts[i - 1], b: pts[i], l, s: len });
    len += l;
  }
  return { seg, len };
}
function along(pa, u) {
  const s = clamp(u) * pa.len, g = pa.seg.find((q) => s <= q.s + q.l) ?? pa.seg[pa.seg.length - 1], v = clamp((s - g.s) / g.l);
  return [g.a[0] + (g.b[0] - g.a[0]) * v, g.a[1] + (g.b[1] - g.a[1]) * v];
}

function party(main, W, cx, top, sx, sy) {
  const ground = (x) => main.top[clamp(Math.round(x), 0, W - 1)];
  const keep = ([x, y]) => [x, Math.max(y, ground(x) + 3)];   // a waypoint is always on the rock
  const look = (k) => {
    const r = rand(k, 60), L = LIGHTS[r < 0.48 ? 0 : r < 0.68 ? 1 : r < 0.86 ? 2 : 3];
    return { L, r: L.r * (0.8 + 0.45 * rand(k, 61)), kk: L.k * (0.75 + 0.5 * rand(k, 62)), tall: rand(k, 63) < 0.35 ? 3 : 2 };
  };
  const out = [];
  const word = [...'JOTUN'], widths = word.map((ch) => DOTS[ch][0].length);
  const cols = widths.reduce((a, b) => a + b, 0) + word.length - 1, x0 = Math.round(cx - ((cols - 1) * sx) / 2);
  let col = 0;
  word.forEach((ch, li) => {
    DOTS[ch].forEach((row, r) => [...row].forEach((v, c) => {
      if (v !== '#') return;
      const k = out.length, tx = x0 + (col + c) * sx, ty = top + r * sy;
      const ax = tx + Math.round((rand(k, 51) - 0.5) * 40), ay = ty + 28 + Math.round(rand(k, 52) * 8);
      const z = 3 + rand(k, 53) * 4, side = rand(k, 54) < 0.5 ? -1 : 1;
      const up = [[ax, ay]];
      for (let j = 1; j <= 3; j++) up.push(keep([ax + ((tx - ax) * j) / 4 + side * (j % 2 ? z : -z), ay + ((ty - ay) * j) / 4]));
      up.push([tx, ty]);
      const on = [[tx, ty], keep([tx + side * 4, ty - 6]), keep([tx - side * 3, ty - 12]), keep([tx + side * 5, ty - 19])];
      // their own rhythm: long waits, so the name is mostly there, with someone always coming or going
      const din = 7 + rand(k, 55) * 4, hold = 22 + rand(k, 56) * 18, dout = 6 + rand(k, 57) * 4, rest = rand(k, 58) * 3;
      const period = din + hold + dout + rest;
      out.push({ k, up: path(up), on: path(on), din, hold, dout, period, phase: rand(k, 59) * period, ...look(k) });
    }));
    col += widths[li] + 1;
  });
  // and a few who just pass through, from the valley to the snow without stopping
  for (let i = 0; i < 6; i++) {
    const k = out.length, bx = cx + (rand(k, 71) - 0.5) * sx * 26, by = top + 34 + rand(k, 72) * 6;
    const pts = [[bx, by]];
    let x = bx, y = by;
    for (let j = 0; j < 6; j++) {
      x += (j % 2 ? -1 : 1) * (5 + rand(k, 73 + j) * 6) + (cx - bx) * 0.06;
      y -= 7 + rand(k, 80 + j) * 3;
      pts.push(keep([x, y]));
    }
    const walk = 18 + rand(k, 74) * 10, rest = 4 + rand(k, 75) * 12;
    out.push({ k, up: path(pts), on: null, din: walk, hold: 0, dout: 0, period: walk + rest, phase: rand(k, 76) * (walk + rest), ...look(k) });
  }
  return { people: out, ground };
}

// where someone is at time t, and how bright their light is (null: not on the hill)
function climberAt(q, t) {
  const u = (((t + q.phase) % q.period) + q.period) % q.period;
  if (u < q.din) {
    const v = u / q.din, [x, y] = along(q.up, ease(v));
    // walkers fade out near the top of their way; everyone fades in as they come up out of the valley
    return { x, y, a: clamp(v / 0.12) * (q.on ? 1 : 1 - clamp((v - 0.7) / 0.3)), hold: false };
  }
  if (u < q.din + q.hold) {
    const [x, y] = q.up.seg[q.up.seg.length - 1].b;
    return { x, y, a: 1, hold: true };
  }
  if (q.on && u < q.din + q.hold + q.dout) {
    const v = (u - q.din - q.hold) / q.dout, [x, y] = along(q.on, ease(v));
    return { x, y, a: 1 - clamp((v - 0.55) / 0.45), hold: false };
  }
  return null;
}

function climbers(frame, dy, t) {
  const p = painterFor(frame), W = frame.w, H = frame.h, { people, ground } = HS.party;
  const tt = reduced ? 40 : t;
  for (const q of people) {
    const s = climberAt(q, tt);
    if (!s || s.a <= 0.02) continue;
    const X = Math.round(s.x), Y = Math.max(Math.round(s.y), ground(X) + 2) + dy;
    if (Y < 3 || Y >= H - 1 || X < 0 || X >= W) continue;
    const L = q.L, f = 1 - L.fl + L.fl * (noise(t * L.sp + q.k * 7.31, 3) * 0.5 + 0.5), lick = noise(t * L.sp * 1.6 + q.k * 3.17, 4);
    p.dot(X, Y, f > 0.85 ? L.core[0] : L.core[1], s.a);
    if (L.tip) {
      p.dot(X, Y - 1, lick > 0.1 ? L.tip[0] : L.tip[1], s.a);
      if (q.tall === 3 && lick > 0.35) p.dot(X, Y - 2, L.tip[1], s.a);
    }
    p.glow(X + 0.5, Y + 0.2, q.r, L.glow, q.kk * f * s.a);
    p.glow(X + 0.5, Y + 0.2, 1.8, L.core[0], 0.22 * f * s.a);
    // while a torch waits, a spark drifts up now and then
    if (s.hold && L.tip && !STILL) {
      const per = 2.6 + 3.4 * rand(q.k, 41), v = ((t + rand(q.k, 42) * per) % per) / 0.8;
      if (v < 1) p.dot(X + Math.round(Math.sin(v * 3 + q.k) * 0.8), Y - 2 - v * 5, v < 0.5 ? FIRE[5] : FIRE[3], 1 - v);
    }
  }
}

// ─────────────────────────────────────────────────────────── mist
const MIST = field(77, 256, 64, [8, 16, 32]);
function mist(frame, y0, y1, dy, t, seed, col, strength = 1) {
  const W = frame.w, H = frame.h, C = frame.color;
  for (let y = Math.max(0, Math.floor(y0 + dy)); y < Math.min(H, Math.ceil(y1 + dy)); y++) {
    const ly = y - dy;
    for (let x = 0; x < W; x++) {
      const v = (ly - y0 + 5 * noise(x / 11 + t * 0.05, seed + 40)) / (y1 - y0), env = Math.sin(Math.PI * clamp(v)) ** 1.2;
      // long, low banks: the noise is stretched sideways and drifts slowly
      const n = sample(MIST, x * 0.35 + t * 1.1 + seed * 37, ly * 1.6 + seed * 11) * 0.75 + sample(MIST, x * 0.9 - t * 1.8 + seed * 13, ly * 2.6) * 0.25;
      const a = clamp((n - 0.42) * 3) * env * strength;
      const q = a > 0.6 ? 0.3 : a > 0.32 ? 0.18 : a > 0.12 ? 0.08 : 0;   // posterized: three steps of mist
      if (q) blendC(C, y * W + x, col, q);
    }
  }
}

// ─────────────────────────────────────────────────────────── hero
// Two canvases: the sky (aurora, stars, meteors) at a finer pixel behind, the range and the climbers at the
// page's chunky pixel in front, transparent wherever the sky shows.
const hero = document.querySelector('.hero');
const heroCv = document.getElementById('heroCanvas'), skyCv = document.getElementById('skyCanvas');
const hctx = heroCv.getContext('2d'), sctx = skyCv.getContext('2d');
const HS = {};
let P = 4, PF = 2, ZF = 2, KS = 2;   // range pixel; the finer pixel (sky, sections); their ratio; sprite scale at PF

const SKY = ramp(['#04061a', '#070a21', '#0a0e29', '#0e1232', '#13173c', '#191c47', '#212253', '#2a295e']);
const NIGHT = {
  far: pal({ rim: '#4b5092', rimS: '#3b3e79', lit: '#3b3e79', shade: '#32346b', deep: '#2c2e61', snowRim: '#c2cdf0', snowLit: '#929dd2', snowShade: '#7079b4' }),
  main: pal({ rim: '#5359a2', rimS: '#33356e', lit: '#35376f', shade: '#27275b', deep: '#1e1d4a', snowRim: '#ffffff', snowLit: '#dbe7ff', snowShade: '#8f9bd4' }),
  mid: pal({ rim: '#363a76', rimS: '#262656', lit: '#242452', shade: '#1b1a42', deep: '#151436', snowRim: '#e4ecff', snowLit: '#aab7e6', snowShade: '#6f78b4' }),
  near: pal({ rim: '#262958', rimS: '#1a1a3c', lit: '#171736', shade: '#12112b', deep: '#0e0d24' }),
  front: pal({ rim: '#1b1e48', rimS: '#131532', lit: '#0f1129', shade: '#0d0f26', deep: '#0b0e24' }),
};
const AURORA_LIGHT = hex('#59e3a2'), LAMP = hex('#ffb066'), LAMP_HOT = hex('#fff2d6');
const MIST_NIGHT = hex('#8a90d4');

function layoutHero() {
  const vw = hero.clientWidth, vh = hero.clientHeight;
  P = Math.max(2, Math.ceil(Math.max(vw / 320, vh / 225)));
  document.documentElement.style.setProperty('--p', P + 'px');
  const [W, H] = sizeCanvas(heroCv, vw, vh, P), leftC = Math.floor((vw - W * P) / 2);
  heroCv.style.left = leftC + 'px';
  // the sky's pixel: half the range's (or as close as whole CSS pixels allow)
  const Ps = Math.max(1, Math.floor(P / 2)), Z = P / Ps;
  PF = Ps;
  ZF = Z;
  KS = Math.max(1, Math.round(Z * 0.8));
  const [SW, SH] = sizeCanvas(skyCv, vw, vh, Ps), leftS = Math.floor((vw - SW * Ps) / 2);
  skyCv.style.left = leftS + 'px';
  // the massif is the subject: one big snowy peak in the middle, its summit between the two columns of copy,
  // the aurora's bright hem sweeping behind it, and a party of torch-bearers climbing its dark flank
  const nar = W < 170;
  const base = nar ? 0.1 : 0;   // on phones the copy stacks, so the range sits lower
  const at = (y) => y + base;
  const specs = nar ? [
    { key: 'far', seed: 11, depth: 0.5, glow: 0.8, crag: 1.2, snow: 0.665, jag: 2, drift: 0.35, fade: 16, peaks: [[0.02, 0.62, 0.55, 0.5], [0.97, 0.625, 0.5, 0.5]] },
    { key: 'main', seed: 23, depth: 0.42, glow: 1, crag: 1.4, snow: 0.62, jag: 4, drift: 0.3, fade: 34, main: true, peaks: [[0.52, 0.475, 1.02, 0.95]] },
    { key: 'party', depth: 0.42 },
    { key: 'mist', depth: 0.32, y0: 0.84, y1: 0.96, seed: 1, k: 0.8 },
    { key: 'mid', seed: 37, depth: 0.29, glow: 0.45, crag: 1.2, drift: 0.3, fade: 10, peaks: [[0.0, 0.86, 0.55, 0.5], [0.42, 0.95, 0.45, 0.45], [1.0, 0.87, 0.55, 0.55]] },
    { key: 'front', seed: 53, depth: 0.15, glow: 0.25, crag: 1, drift: 0.3, fade: 5, peaks: [[0.2, 0.975, 0.4, 0.4], [0.85, 0.97, 0.4, 0.4]] },
  ] : [
    { key: 'far', seed: 11, depth: 0.5, glow: 0.8, crag: 1.4, snow: at(0.575), jag: 3, drift: 0.35, fade: 20, peaks: [[0.04, at(0.53), 0.55, 0.5], [0.24, at(0.555), 0.5, 0.6], [0.78, at(0.52), 0.6, 0.55], [0.97, at(0.545), 0.5, 0.5]] },
    { key: 'main', seed: 23, depth: 0.42, glow: 1, crag: 1.8, snow: at(0.55), jag: 6, drift: 0.3, fade: 44, main: true, peaks: [[0.5, at(0.365), 1.02, 0.95], [0.27, at(0.56), 0.8, 0.75], [0.71, at(0.535), 0.75, 0.8]] },
    { key: 'party', depth: 0.42 },
    { key: 'mist', depth: 0.32, y0: at(0.76), y1: at(0.89), seed: 1, k: 0.8 },
    { key: 'mid', seed: 37, depth: 0.29, glow: 0.45, crag: 1.6, drift: 0.3, fade: 14, peaks: [[0.06, at(0.74), 0.55, 0.5], [0.37, at(0.82), 0.45, 0.45], [0.66, at(0.8), 0.5, 0.5], [0.96, at(0.73), 0.55, 0.55]] },
    { key: 'front', seed: 53, depth: 0.15, glow: 0.25, crag: 1.1, drift: 0.3, fade: 6, peaks: [[0.1, at(0.9), 0.45, 0.4], [0.55, at(0.955), 0.3, 0.3], [0.93, at(0.885), 0.45, 0.45]] },
  ];
  const layers = specs.map((s) => {
    if (s.key === 'party' || s.key === 'mist') return { ...s, y0: s.y0 * H, y1: s.y1 * H };
    return buildLayer({ ...s, pal: NIGHT[s.key] }, W, H);
  });
  const main = layers.find((l) => l.main);
  // each range column's matching sky column, for the light the ridges catch
  const colMap = Int32Array.from({ length: W }, (_, x) => clamp(Math.floor((leftC + (x + 0.5) * P - leftS) / Ps), 0, SW - 1));
  Object.assign(HS, {
    W, H, frame: createFrame(W, H), img: new ImageData(W, H), layers, colMap,
    party: nar ? party(main, W, W / 2, Math.round(H * 0.7), 4, 4) : party(main, W, W / 2, Math.round(H * 0.645), 5, 4),
    A: new Float32Array(W), A0: new Float32Array(W),
    sky: { W: SW, H: SH, Ps, Z, frame: createFrame(SW, SH), img: new ImageData(SW, SH), bg: skyBackdrop(SW, SH, Z) },
    // the aurora's origin (its bottom center) in sky pixels: the brightest hem hangs in the open sky under
    // the headline, so it sits a little below the hero's 180th row
    auroraX: (leftC + (W / 2) * P - leftS) / Ps,
    auroraY: (Math.round(180 + (H - 180) * 0.5) + 20) * Z,
  });
}

// the night behind everything: hard bands with a dithered seam, and faint fixed stars at the sky's pixel
function skyBackdrop(W, H, Z) {
  const out = new Uint32Array(W * H), n = SKY.length - 1, thr = 1 - 0.008 / (Z * Z);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = clamp(y / (H * 0.72)) * n + (bay(x, y) - 0.5) * 0.6, r = rand(x, y, 91);
      let c = SKY[clamp(Math.round(v), 0, n)];
      if (r > thr) c = mix(c, hex('#d6d2ff'), 0.25 + ((r - thr) / (1 - thr)) * 0.56 * (1 - y / H));
      out[y * W + x] = c;
    }
  return out;
}

// how much aurora light hangs over each range column (from the sky's light buffer), smoothed sideways
function columnLight(rows) {
  const { W, A, A0, colMap, sky } = HS, L = sky.frame.light, SW = sky.W;
  rows = Math.max(4, Math.min(sky.H, rows));
  for (let x = 0; x < W; x++) {
    let s = 0;
    const fx = colMap[x];
    for (let y = 0; y < rows; y += 2) s += (L[y * SW + fx] >>> 8) & 255;
    A0[x] = s / (rows / 2) / 255;
  }
  const r = 10;
  for (let x = 0; x < W; x++) {
    let s = 0, n = 0;
    for (let j = -r; j <= r; j++) {
      const xx = x + j;
      if (xx >= 0 && xx < W) (s += A0[xx]), n++;
    }
    A[x] = clamp((s / n) * 3.2);
  }
}

// now and then a meteor: a white head and a tail that thins out, in the sky's finer pixels
function meteor(frame, t, dy, Z) {
  const period = 7.5, n = Math.floor(t / period), u = (t - n * period) / 0.7;
  if (u < 0 || u > 1) return;
  const p = painterFor(frame), W = frame.w, H = frame.h;
  const x0 = (0.25 + 0.6 * rand(n, 31)) * W, y0 = (0.04 + 0.16 * rand(n, 32)) * H + dy, L = (30 + 16 * rand(n, 33)) * Z;
  const ang = Math.PI * (0.8 + 0.08 * rand(n, 34)), ca = Math.cos(ang), sa = Math.sin(ang);
  const hx = x0 + ca * L * u, hy = y0 + sa * L * u, tail = (3 + 10 * Math.sin(Math.PI * u)) * Z, fade = Math.sin(Math.PI * u);
  for (let j = 1; j <= tail; j++) p.dot(hx - ca * j, hy - sa * j, j < 3 * Z ? hex('#d8fff0') : hex('#7fd8c0'), fade * (1 - j / (tail + 1)));
  p.px(hx, hy, hex('#ffffff'));
  p.glow(hx, hy, 5 * Z, hex('#9af7d0'), 0.35 * fade);
}

function renderSky(dy, floorRow) {
  const S = HS.sky, f = S.frame, maxRow = Math.min(S.H, Math.ceil((floorRow + 3) * S.Z));
  clearFrame(f);
  drawAurora(f, ((T % LOOP) + LOOP) % LOOP, S.Z, HS.auroraX, HS.auroraY + dy, maxRow);
  meteor(f, T, dy, S.Z);
  columnLight(maxRow);
  composite(f, S.img.data, S.bg);
  sctx.putImageData(S.img, 0, 0);
}

function renderHero(withSky = true) {
  const { W, H, frame, img, layers } = HS;
  const sy = reduced ? 0 : Math.max(0, Math.min(scrollY, H * P * 1.2));
  const off = (d) => Math.round((sy * d) / P);
  // how far down the sky can show this frame: the highest ground in each column, the lowest of those
  let floorRow = 0;
  for (let x = 0; x < W; x++) {
    let m = H;
    for (const l of layers) if (l.top) m = Math.min(m, l.top[x] + off(l.depth));
    if (m > floorRow) floorRow = m;
  }
  if (withSky) renderSky(Math.round((sy * 0.62) / HS.sky.Ps), floorRow);
  clearFrame(frame);
  for (const l of layers) {
    const dy = off(l.depth);
    if (l.key === 'party') climbers(frame, dy, T);
    else if (l.key === 'mist') mist(frame, l.y0, l.y1, dy, T, l.seed, MIST_NIGHT, l.k);
    else stamp(frame, l, dy, HS.A, AURORA_LIGHT);
  }
  composite(frame, img.data, null);
  hctx.putImageData(img, 0, 0);
}

// ─────────────────────────────────────────────────────────── contour background
function topoTile() {
  const N = 512, F = field(1234, N, N, [4, 8, 16]);
  let lo = 1, hi = 0;
  for (const v of F.d) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
  const lv = (x, y) => Math.floor(((F.d[(y & (N - 1)) * N + (x & (N - 1))] - lo) / (hi - lo)) * 26);
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const ctx = cv.getContext('2d'), im = ctx.createImageData(N, N), d = new Uint32Array(im.data.buffer);
  const strong = rgba(110, 120, 220, 46), faint = rgba(110, 120, 220, 22);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const a = lv(x, y), b = Math.max(lv(x + 1, y), lv(x, y + 1));
      if (b > a) d[y * N + x] = b % 5 === 0 ? strong : faint;
    }
  ctx.putImageData(im, 0, 0);
  const el = document.getElementById('topo');
  el.style.backgroundImage = `url(${cv.toDataURL()})`;
  el.style.backgroundSize = `${N * PF}px ${N * PF}px`;
}

// ─────────────────────────────────────────────────────────── card maps
const MAP = ramp(['#121842', '#151c4c', '#192156', '#1e2761', '#242e6e', '#2b367c', '#333f8a', '#3c4999', '#4754a8', '#5562b7', '#6874c6', '#8390d6', '#a7b3e6', '#d3dbf5']);
const SUN = hex('#ee8a55'), SUN_HI = hex('#ffc46a'), INK = hex('#0b0e24'), WHITE = hex('#ffffff');
function cardMap(card) {
  const box = card.querySelector('.map'), cv = box.querySelector('canvas');
  const w = box.clientWidth, h = box.clientHeight;
  if (!w) return;
  const [W, H] = sizeCanvas(cv, w, h, PF), seed = +card.dataset.seed;
  const px = 0.36 + rand(seed, 1) * 0.28, py = 0.34 + rand(seed, 2) * 0.32, asp = H / W;
  const B = new Int8Array(W * H);
  let top = -1, tx = 0, ty = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const u = x / W, v = y / H, dx = u - px, dy = (v - py) * asp;
      const f = 0.42 * (fbm(u * 3.4, v * 3.4 * asp, seed, 4) * 0.5 + 0.5) + 0.62 * Math.exp(-(dx * dx + dy * dy) / 0.04);
      const b = clamp(Math.floor(f * 13), 0, MAP.length - 1);
      B[y * W + x] = b;
      if (f > top) (top = f), (tx = x), (ty = y);
    }
  const frame = createFrame(W, H), C = frame.color, hiBand = B[ty * W + tx] - 3;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x, b = B[i];
      const up = y > 0 ? B[i - W] : b, lf = x > 0 ? B[i - 1] : b;
      const edge = b > up || b > lf;
      C[i] = edge ? (b === hiBand ? SUN : b % 4 === 0 ? MAP[Math.min(MAP.length - 1, b + 2)] : MAP[Math.max(0, b - 2)]) : MAP[b];
    }
  // the summit: a little white peak sign with an outline
  const p = painterFor(frame);
  p.sprite(['...o...', '..o#o..', '.o###o.', 'o#####o', 'ooooooo'], { o: INK, '#': WHITE }, tx - 3 * KS, ty - 4 * KS, { scale: KS });
  p.glow(tx + 0.5, ty - KS, 6 * ZF, SUN_HI, 0.25);
  const img = new ImageData(W, H);
  composite(frame, img.data, null);
  cv.getContext('2d').putImageData(img, 0, 0);
}

// ─────────────────────────────────────────────────────────── route profile
const RS = {};
const EDGE = hex('#363f86'), RIDGE = hex('#b3bae6'), AREA2 = hex('#262f6e'), AREA = hex('#1b2256'), AREA0 = hex('#131942'), TEXT3 = hex('#7d84bd'), TEXT = hex('#eef1ff');
function layoutRoute() {
  const box = document.getElementById('profile'), cv = box.querySelector('canvas');
  const w = box.clientWidth, h = Math.round((w * 400) / 1200);
  const [W, H] = sizeCanvas(cv, w, h, PF), sc = W / 1200, Z = ZF;
  const base = H - 8 * Z, span = base - 20 * Z, Y = (alt) => base - ((alt - 800) / 1800) * span;
  const camps = [{ x: 120, alt: 1100, n: 'I' }, { x: 360, alt: 1520, n: 'II' }, { x: 600, alt: 1880, n: 'III' }, { x: 840, alt: 2210, n: 'IV' }, { x: 1080, alt: 2469, n: 'S' }];
  const ctrl = [{ x: 0, alt: 960 }, ...camps, { x: 1200, alt: 2250 }];
  // the same midpoint-displaced ridge as the Fjell page, sampled once per art pixel
  let r = 8;
  const rnd = () => ((r = (r * 16807) % 2147483647) - 1) / 2147483646;
  const pts = [];
  for (let s = 0; s < ctrl.length - 1; s++) {
    const p = ctrl[s], q = ctrl[s + 1], n = 32, seg = new Float32Array(n + 1);
    let step = n, amp = 46;
    while (step > 1) {
      const hh = step >> 1;
      for (let i = hh; i < n; i += step) seg[i] = (seg[i - hh] + seg[i + hh]) / 2 + (rnd() * 2 - 1) * amp;
      step = hh;
      amp *= 0.55;
    }
    for (let i = s ? 1 : 0; i <= n; i++) {
      const t = i / n;
      pts.push([(p.x + (q.x - p.x) * t) * sc, Y(p.alt + (q.alt - p.alt) * t) + seg[i] * sc * 0.8 * Math.sin(Math.PI * t)]);
    }
  }
  const ry = new Int16Array(W);
  for (let x = 0, j = 0; x < W; x++) {
    while (j < pts.length - 2 && pts[j + 1][0] < x + 0.5) j++;
    const [x0, y0] = pts[j], [x1, y1] = pts[j + 1], u = clamp((x + 0.5 - x0) / (x1 - x0 || 1));
    ry[x] = Math.round(y0 + (y1 - y0) * u);
  }
  for (const c of camps) ry[Math.round(c.x * sc)] = Math.round(Y(c.alt));
  Object.assign(RS, { cv, W, H, ry, camps: camps.map((c) => ({ ...c, X: Math.round(c.x * sc) })), Y, frame: createFrame(W, H), img: new ImageData(W, H), t0: RS.t0 ?? null });
  renderRoute();
}

const TENT = ['...a...', '..aab..', '.aa.bb.', 'aa...bb'];
const FLAG = ['#oooo', '#ooooo', '#ooo', '#', '#', '#', '#'];
function renderRoute() {
  const { W, H, ry, camps, Y, frame, img, cv } = RS, Z = ZF, k = KS;
  if (!W) return;
  const prog = FROZEN !== null || reduced ? 1 : RS.t0 === null ? 0 : clamp((T - RS.t0) / 3.2);
  clearFrame(frame);
  const p = painterFor(frame);
  const grid = [1000, 1500, 2000, 2500];
  for (const a of grid) {
    const y = Math.round(Y(a));
    for (let x = 0; x < W; x += 3) p.px(x, y, EDGE);
  }
  // the ground under the ridge in three hard steps, a dithered row where they meet
  for (let x = 0; x < W; x++) {
    for (let y = ry[x] + 1; y < H; y++) {
      const d = y - ry[x] + (bay(x, y) - 0.5) * 2.2 * Z;
      if (y < H - 8 * Z) p.px(x, y, d < 7 * Z ? AREA2 : d < 18 * Z ? AREA : AREA0);
      else p.dot(x, y, AREA0, (H - y) / (9 * Z));
    }
    const a = ry[x], b = x + 1 < W ? ry[x + 1] : a;
    for (let y = Math.min(a, b); y <= Math.max(a, b) + 1; y++) p.px(x, y, RIDGE);
  }
  for (const a of grid) {
    const y = Math.round(Y(a)), label = `${String(a).replace(/\B(?=(\d{3})+$)/, ' ')} M`;
    if (a === 2500) p.text(label, 0, y - 7 * k, TEXT3, { scale: k });
    else p.text(label, W - 2 * k, y + 3 * k, TEXT3, { align: 'right', scale: k });
  }
  for (const c of camps) for (let y = ry[c.X] + 3 * Z; y < H; y += 3) p.px(c.X, y, EDGE);
  // the trail, just above the ridge, dashed and drawn on as it comes into view
  const end = prog * W, lift = Math.round(2.5 * Z);
  for (let x = 0; x < end; x++) if (x % (4 * k) < 2 * k) for (let j = 0; j < k; j++) p.px(x, ry[x] - lift - j, SUN);
  for (const c of camps) {
    const y = ry[c.X];
    if (c.n === 'S') {
      p.sprite(FLAG, { '#': TEXT, o: SUN }, c.X, y - 9 * k, { scale: k });
      p.rect(c.X, y - k, k, k, SUN_HI);
      p.glow(c.X + 0.5, y - k, 7 * Z, SUN_HI, 0.35 + 0.15 * Math.sin(T * 3));
    } else {
      p.sprite(TENT, { a: SUN, b: hex('#a8513a') }, c.X - 3 * k, y - 5 * k, { scale: k });
      p.text(c.n, c.X + k, y - 14 * k, TEXT, { font: 'big', align: 'center', scale: k });
    }
  }
  // a headlamp walks the route once it's drawn
  if (prog >= 1 && !reduced) {
    const x = ((T - (RS.t0 ?? 0) - 3.2) * 9 * Z) % (camps[4].X + 40 * Z);
    if (x < camps[4].X) {
      const X = Math.floor(x), yy = ry[X] - Math.round(4 * Z);
      p.rect(X, yy, k, k, LAMP_HOT);
      p.glow(X + 1, yy + 1, 5 * Z, LAMP, 0.45);
    }
  }
  composite(frame, img.data, null);
  cv.getContext('2d').putImageData(img, 0, 0);
}

// ─────────────────────────────────────────────────────────── dawn (summit)
const DS = {};
const DAWN = ramp(['#0b0e24', '#0f1236', '#171846', '#241e57', '#3a2766', '#583172', '#7c3d78', '#a24c78', '#c66172', '#e27c6b', '#f39d6d', '#ffc07f', '#ffdc9e', '#fff0c8']);
const DAWN_PAL = {
  far: pal({ rim: '#ffc79a', rimS: '#e59a86', lit: '#c47f8c', shade: '#a96c86', deep: '#965f80', snowRim: '#fff1dc', snowLit: '#ffd9c4', snowShade: '#d8a2a6' }),
  mid: pal({ rim: '#ffb27c', rimS: '#b0607a', lit: '#7a4580', shade: '#5f3774', deep: '#4b2e68', snowRim: '#fff4e2', snowLit: '#ffd0bc', snowShade: '#b6809e' }),
  near: pal({ rim: '#8c4d79', rimS: '#4a2f62', lit: '#2c2152', shade: '#221a46', deep: '#0b0e24' }),
};
const SUN_LIGHT = hex('#ff9d5c'), CLOUD = hex('#ffd6c0'), CLOUD_LIT = hex('#fff0e0'), FIGURE = hex('#ffd2ae'), FIGURE_S = hex('#b0607a');

function layoutDawn() {
  const el = document.querySelector('.dawn'), cv = document.getElementById('dawnCanvas');
  const w = el.clientWidth, h = el.clientHeight;
  const [W, H] = sizeCanvas(cv, w, h, PF), u = ZF;
  cv.style.left = Math.floor((w - W * PF) / 2) + 'px';
  const nar = W < 170 * u, sunX = (nar ? 0.42 : 0.5) * W, px = nar ? 0.7 : 0.7;
  const litRight = (p) => p.x < sunX;   // faces toward the sun catch it
  const specs = [
    { key: 'far', seed: 61, u, crag: 1.4, snow: 0.6, jag: 3, drift: 0.3, fade: 20, peaks: [[0.06, 0.56, 0.55, 0.5], [0.3, 0.6, 0.5, 0.6], [0.6, 0.57, 0.55, 0.55], [0.92, 0.55, 0.5, 0.5]] },
    { key: 'mid', seed: 71, u, crag: 1.8, snow: 0.44, jag: 5, drift: 0.3, fade: 30, flat: 3, peaks: [[px, 0.27, 1.1, 1.0], [0.15, 0.6, 0.7, 0.7], [0.4, 0.66, 0.6, 0.6]] },
    { key: 'near', seed: 83, u, crag: 1.4, drift: 0.3, fade: 8, floor: 0.95, peaks: [[0.06, 0.8, 0.5, 0.45], [0.29, 0.87, 0.45, 0.4], [0.5, 0.84, 0.4, 0.45], [0.74, 0.88, 0.45, 0.4], [0.95, 0.81, 0.5, 0.55]] },
  ];
  const layers = specs.map((s) => buildLayer({ ...s, pal: DAWN_PAL[s.key], litRight }, W, H));
  const sky = new Uint32Array(W * H), hy = 0.62 * H, n = DAWN.length - 1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const d = Math.hypot((x - sunX) / W, ((y - hy) / H) * 0.9), halo = Math.max(0, 1 - d / 0.5) ** 1.6;
      const v = Math.pow(clamp(y / hy), 1.25) * n * 0.74 + halo * 4.2 + (bay(x, y) - 0.5) * 0.7;
      sky[y * W + x] = DAWN[clamp(Math.round(v), 0, n)];
    }
  const sum = layers[1], sp = sum.pk[0], top = sum.top, sx = Math.round(sp.x);
  const peakX = clamp(sx + Math.round(2 * u), 0, W - 1);   // the flag stands toward the right of the flat top
  Object.assign(DS, { W, H, cv, layers, sky, sunX, hy, peakX, frame: createFrame(W, H), img: new ImageData(W, H), A: new Float32Array(W).fill(1) });
  renderDawn();
}

const CLIMBER = ['.#.', '##s', '.#s', '#.s'], CHEER = ['#.s', '.#.', '##s', '.#s', '#.s'];
function renderDawn() {
  const { W, H, frame, img, cv, layers, sky, sunX, hy, peakX } = DS;
  if (!W) return;
  const r = document.querySelector('.summit').getBoundingClientRect();
  const rise = reduced ? 1 : clamp(1 - (r.top - innerHeight * 0.1) / (innerHeight * 0.9));
  clearFrame(frame);
  const p = painterFor(frame);
  // the last stars, high up, fading into the day
  for (let i = 0; i < 90; i++) {
    const x = Math.floor(rand(i, 5) * W), y = Math.floor(rand(i, 6) ** 1.5 * H * 0.3), tw = 0.5 + 0.5 * Math.sin(T * (1 + rand(i, 7) * 2) + i);
    p.dot(x, y, hex('#e8e6ff'), (1 - y / (H * 0.3)) * (0.35 + 0.5 * tw));
  }
  // the sun comes up as the page reaches the summit
  const R = Math.max(5 * ZF, Math.round(W * 0.042)), sy = hy + R * 0.7 - rise * R * 1.6;
  p.glow(sunX, sy, R * 7, SUN_LIGHT, 0.2 + 0.1 * rise);
  p.glow(sunX, sy, R * 2.4, hex('#ffd27a'), 0.32);
  p.circle(sunX, sy, R, (d) => (d < 0.72 ? hex('#fff8e2') : hex('#ffe0a0')));
  // far range, then a sea of cloud, then the summit ridge and the near hills
  stamp(frame, layers[0], 0, DS.A, SUN_LIGHT);
  clouds(frame, T, 0.6 * H, 0.74 * H);
  stamp(frame, layers[1], 0, DS.A, SUN_LIGHT);
  summitParty(p, T);
  stamp(frame, layers[2], 0, DS.A, SUN_LIGHT);
  composite(frame, img.data, sky);
  cv.getContext('2d').putImageData(img, 0, 0);
}

function clouds(frame, t, y0, y1) {
  const W = frame.w, C = frame.color, L = frame.light, z = 1 / ZF;
  for (let y = Math.floor(y0); y < Math.min(frame.h, y1); y++) {
    const v = (y - y0) / (y1 - y0);
    for (let x = 0; x < W; x++) {
      const n = sample(MIST, x * 0.7 * z + t * 0.9, y * 0.8 * z + 40) * 0.75 + sample(MIST, x * 1.9 * z - t * 1.4, y * 1.7 * z) * 0.25;
      const top = 0.42 + 0.5 * (1 - v);    // the sea gets denser further down
      const a = clamp((n - top + 0.12) * 4);
      if (a <= 0.12) continue;
      const i = y * W + x, crest = a < 0.45;
      blendC(C, i, crest ? CLOUD_LIT : CLOUD, a > 0.8 ? 0.85 : a > 0.45 ? 0.6 : 0.35);
      if (crest) L[i] = light(SUN_LIGHT, 0.18);
    }
  }
}

function summitParty(p, t) {
  const { peakX, layers } = DS, top = layers[1].top[peakX];
  // a flag on the top, flapping a (sprite) pixel at a time; sprite pixels are k fine pixels square
  const k = KS, b = (x, y, c) => p.rect(peakX + x * k, top + y * k, k, k, c);
  for (let y = 1; y <= 9; y++) b(0, -y, hex('#f4eefc'));
  const ph = Math.floor(t * 6) % 3;
  for (let y = 0; y < 4; y++) {
    const len = 6 - (y === 3 ? 2 : 0) + (ph === y % 3 ? 1 : 0);
    for (let x = 1; x <= len; x++) b(x, -9 + y + (x > 3 && ph === 1 ? 1 : 0), x % 3 === 0 && y === 0 ? SUN_HI : SUN);
  }
  // whoever made it: arms up every other beat
  const up = Math.floor(t * 1.5) % 2;
  p.sprite(up ? CHEER : CLIMBER, { '#': FIGURE, s: FIGURE_S }, peakX - 4 * k, top - (up ? 5 : 4) * k, { scale: k });
}

// ─────────────────────────────────────────────────────────── page: scroll, altimeter, reveal, loop
const NNBSP = ' ';
const fmt = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NNBSP);
const alt = document.getElementById('alt'), altVal = document.getElementById('altVal'), mark = document.getElementById('mark');
function onScroll() {
  const y = scrollY, H = hero.clientHeight, max = document.documentElement.scrollHeight - innerHeight;
  const altitude = 1100 * Math.min(1, y / (H * 0.9)) + (2469 - 1100) * Math.max(0, (y - H * 0.9) / (max - H * 0.9));
  altVal.textContent = fmt(Math.min(2469, altitude)) + NNBSP + 'm';
  mark.style.bottom = (Math.min(2469, altitude) / 2469) * 100 + '%';
  alt.classList.toggle('on', y > H * 0.55 && y < max - 140);
  if (STILL) {
    if (vis.hero) renderHero();
    if (vis.dawn) renderDawn();
  }
}
let ticking = false;
addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; onScroll(); }); } }, { passive: true });

const vis = { hero: true, dawn: false, route: false };
const seen = new IntersectionObserver((es) => es.forEach((e) => {
  const k = e.target.dataset.vis;
  vis[k] = e.isIntersecting;
  if (k === 'route' && e.isIntersecting && RS.t0 === null) RS.t0 = T + 0.3;
  if (STILL && e.isIntersecting) (k === 'dawn' ? renderDawn : k === 'route' ? renderRoute : renderHero)();
}), { rootMargin: '80px 0px' });
hero.dataset.vis = 'hero';
document.querySelector('.dawn').dataset.vis = 'dawn';
document.getElementById('profile').dataset.vis = 'route';
[hero, document.querySelector('.dawn'), document.getElementById('profile')].forEach((el) => seen.observe(el));

const io = new IntersectionObserver((es) => es.forEach((e) => {
  if (!e.isIntersecting) return;
  e.target.classList.add('in');
  io.unobserve(e.target);
}), { threshold: 0.18, rootMargin: '0px 0px -6% 0px' });
document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

function build() {
  layoutHero();
  topoTile();
  document.querySelectorAll('.card').forEach(cardMap);
  layoutRoute();
  layoutDawn();
  renderHero();
  onScroll();
}
build();
let rt, lastSize = '';
const sizeKey = () => `${innerWidth}x${hero.clientHeight}`;
lastSize = sizeKey();
addEventListener('resize', () => {
  clearTimeout(rt);
  rt = setTimeout(() => { if (sizeKey() !== lastSize) { lastSize = sizeKey(); build(); } }, 150);
});
document.fonts?.ready.then(build);

// one clock for every canvas, about 30 frames a second, and only for what's on screen
if (!STILL) {
  let last = performance.now(), n = 0;
  const loop = (now) => {
    requestAnimationFrame(loop);
    const dt = (now - last) / 1000;
    if (dt < 1 / 31) return;
    last = now;
    const step = Math.min(dt, 0.1);
    T += step;
    n++;
    if (vis.hero) renderHero(n % 2 === 0);   // the range at ~30 fps, the finer sky at ~15
    if (vis.dawn && n % 2 === 0) renderDawn();
    if (vis.route && n % 2 === 0) renderRoute();
  };
  requestAnimationFrame(loop);
}
