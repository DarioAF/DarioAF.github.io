// An HD take on pixelfx's aurora (vendor/pixelfx/src/fx/weather/aurora.js): the same curtains, folds, rays,
// posterized steps, stars and bloom, worked out in the effect's own 320 x 180 units but rasterised Z times
// finer, so the sky can have smaller pixels than the mountains in front of it. Its rays aren't cut off at the
// top of a 180-row box either; they simply fade out.
// Adapted under the MIT License from pixelfx, (c) 2026 Patch, whose aurora adapts Sprite Fusion's holy light,
// (c) 2026 Hugo Duprez. See vendor/pixelfx/LICENSE and NOTICE.md.

import { fit, clamp, smooth, rand, mix, TAU, WHITE, sparkle, painterFor } from './vendor/pixelfx/src/core/index.js';
import { field, sample } from './vendor/pixelfx/src/fx/weather/_lib.js';
import { meta } from './vendor/pixelfx/src/fx/weather/aurora.js';

const D = meta.duration;
const BAY = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

// a curtain's light from its hem (v = 0) up its rays (v = 1), as in the original
const PROF = Float32Array.from({ length: 201 }, (_, i) => {
  const v = i / 200;
  return v < 0.035 ? 2.6 : v < 0.22 ? 1.15 - v : (1 - v) ** 1.5 * 0.9;
});
const cyc = (t, c, ph = 0) => (TAU * c * t) / D + ph;

// the original's curtains, back to front
const CURTAINS = [
  { y: -132, slope: -0.08, amp: 8, lam: 210, fold: 14, flam: 150, height: 40, k: 0.6, s0: -210, s1: 210, rip: 1.6, c: [1, 1, 2], hue: 0.35 },
  { y: -88, slope: 0.22, amp: 13, lam: 250, fold: 19, flam: 165, height: 82, k: 1.5, s0: -195, s1: 180, rip: 2.4, c: [1, 2, 3], hue: 0 },
  { y: -38, slope: -0.05, amp: 5, lam: 150, fold: 10, flam: 110, height: 20, k: 0.45, s0: -210, s1: 210, rip: 1.4, c: [2, 1, 3], hue: 0 },
];

let B = null;
function buffers(n) {
  if (!B || B.n < n) B = { n, I: new Float32Array(n), HV: new Float32Array(n), BL: new Float32Array(n), TMP: new Float32Array(n) };
  return B;
}

// box blur of radius r over the first H rows, across then down, by running sums
function blur(src, dst, tmp, W, H, r) {
  const n = 2 * r + 1;
  for (let y = 0; y < H; y++) {
    let acc = 0;
    const o = y * W;
    for (let x = -r; x < W + r; x++) {
      if (x + r < W) acc += src[o + Math.min(W - 1, x + r)];
      if (x - r - 1 >= 0) acc -= src[o + x - r - 1];
      if (x >= 0 && x < W) tmp[o + x] = acc / n;
    }
  }
  for (let x = 0; x < W; x++) {
    let acc = 0;
    for (let y = -r; y < H + r; y++) {
      if (y + r < H) acc += tmp[Math.min(H - 1, y + r) * W + x];
      if (y - r - 1 >= 0) acc -= tmp[(y - r - 1) * W + x];
      if (y >= 0 && y < H) dst[y * W + x] = acc / n;
    }
  }
}

const addL = (L, i, c, k) => {
  if (k <= 0.004) return;
  const d = L[i];
  const r = Math.min(255, (d & 255) + (c & 255) * k) | 0, g = Math.min(255, ((d >>> 8) & 255) + ((c >>> 8) & 255) * k) | 0;
  const b = Math.min(255, ((d >>> 16) & 255) + ((c >>> 16) & 255) * k) | 0;
  L[i] = (255 << 24) | (b << 16) | (g << 8) | r;
};
const blendC = (C, i, c, a) => {
  if (a <= 0.004) return;
  const d = C[i], da = (d >>> 24) / 255, oa = a + da * (1 - a), k = a / oa, j = 1 - k;
  const r = ((c & 255) * k + (d & 255) * j) & 255, g = (((c >>> 8) & 255) * k + ((d >>> 8) & 255) * j) & 255;
  const b = (((c >>> 16) & 255) * k + ((d >>> 16) & 255) * j) & 255;
  C[i] = (((oa * 255) & 255) << 24) | (b << 16) | (g << 8) | r;
};

/**
 * Draw the aurora and its stars into a frame. (ox, oy) is where the effect's origin (its bottom center) lands,
 * in frame pixels; Z is frame pixels per effect pixel. Rows from maxRow down are left alone (they're behind
 * the mountains), which keeps the finer sky affordable.
 */
export function drawAurora(frame, t, Z, ox, oy, maxRow = frame.h) {
  const o = meta.options, S = o.seed, G = fit(o.palette, 7), U = fit(o.upper, 7);
  const W = frame.w, H = Math.max(1, Math.min(frame.h, Math.ceil(maxRow))), C = frame.color, L = frame.light;
  const { I, HV, BL, TMP } = buffers(W * H);
  I.fill(0, 0, W * H);
  HV.fill(0, 0, W * H);
  stars(frame, t, S, U, Z, ox, oy, H);
  const F = field(S * 5 + 1, 256, 128, [8, 16, 32]), breath = 0.75 + 0.25 * Math.sin(cyc(t, 1, -1.2));
  const rays = [];
  CURTAINS.forEach((c, n) => curtain(c, n, t, F, breath, rays, I, HV, W, H, Z, ox, oy));
  blur(I, BL, TMP, W, H, Math.round(5 * Z));
  const GM = G.map((g, i) => mix(g, U[i], 0.5));
  // shade: hue by height, brightness by intensity in posterized steps; faint light is only light
  for (let y = 0; y < H; y++) {
    const by = (y & 3) << 2;
    for (let x = 0; x < W; x++) {
      const i = y * W + x, raw = I[i], bl = BL[i];
      let k = bl > 0.015 ? Math.min(0.4, bl * 0.6) : 0, lc = G[4];
      if (raw >= 0.03) {
        const e = (raw * 1.5) / (1 + raw * 1.5), v = HV[i] / raw, th = e > 0.45 ? BAY[by | (x & 3)] * 0.06 : 0;
        let lv = e > 0.86 + th ? 6 : e > 0.72 + th ? 5 : e > 0.56 + th ? 4 : e > 0.4 + th ? 3 : e > 0.24 ? 2 : 1;
        if (v > 0.35) lv = Math.min(lv, 5);
        const c = v < 0.3 ? G[lv] : v < 0.5 ? GM[lv] : U[lv];
        if (lv >= 3) {
          const a = clamp((e - 0.3) * 2.2);
          if (lv < 5) blendC(C, i, c, a);
          else if (a >= 1 || a > BAY[by | (x & 3)]) C[i] = c;
        }
        lc = lv >= 3 ? (v < 0.4 ? G[4] : U[4]) : c === G[lv] ? G[4] : c === U[lv] ? U[4] : GM[4];
        k += e * (lv >= 3 ? 0.28 : 0.72);
      }
      addL(L, i, lc, k);
    }
  }
  // the brightest rays as fine strands of light, fading up into violet
  for (const r of rays) {
    const n = Math.round(r.h * Z), X = Math.floor(r.x), Y = Math.floor(r.hem);
    if (X < 0 || X >= W) continue;
    for (let j = 1; j < n; j++) {
      const yy = Y - j;
      if (yy < 0) break;
      if (yy >= H) continue;
      const u = j / n;
      blendC(C, yy * W + X, u < 0.35 ? G[5] : u < 0.6 ? mix(G[5], U[5], 0.5) : U[5], r.k * (1 - u) ** 1.3);
    }
    if (Y >= 0 && Y < H) C[Y * W + X] = G[6];
  }
}

// one curtain: walk along it and drop each ray's light into the columns it covers; folds pile the light up
function curtain(c, n, t, F, breath, rays, I, HV, W, H, Z, ox, oy) {
  const fast = (256 * 2 * t) / D, slow = (256 * t) / D, ds = 0.5 / Z;
  let p1 = 0, p2 = 0, lastX = -999;
  for (let s = c.s0; s < c.s1; s += ds) {
    const x = s + c.fold * Math.sin((TAU * s) / c.flam + cyc(t, c.c[0], n * 2)) + 5 * Math.sin((TAU * s) / 64 + cyc(t, c.c[2], n));
    const fx = ox + x * Z;
    if (fx < -2 * Z || fx >= W + Z) continue;
    const hem = c.y + c.slope * s + c.amp * Math.sin((TAU * s) / c.lam + cyc(t, c.c[1], n * 1.7)) + c.rip * Math.sin((TAU * s) / 23 - cyc(t, 7, n));
    const env = smooth(c.s0, c.s0 + 60, s) * (1 - smooth(c.s1 - 70, c.s1, s));
    const r1 = clamp((sample(F, s * 5 - fast + n * 40, 10 + n * 30) - 0.38) * 3.2), r2 = clamp((sample(F, s * 4.3 + fast * 0.7 + n * 90, 50 + n * 13) - 0.35) * 3);
    const patch = sample(F, s * 0.7 + slow + n * 17, 80 + n * 9);
    const k = c.k * env * breath * (0.2 + 0.8 * r1) * (0.3 + 1.4 * Math.max(0, patch - 0.3));
    if (k < 0.01) continue;
    const h = c.height * (0.45 + 0.75 * r2) * (0.75 + 0.5 * patch), xi = Math.floor(fx), fr = fx - xi, hemF = oy + hem * Z;
    if (p1 > 0.75 && p1 >= p2 && p1 >= r1 && Math.abs(x - lastX) > 2 && k > 0.25) (rays.push({ x: fx, hem: hemF - Z, h: h * 0.9, k: Math.min(0.85, k * 0.9) }), (lastX = x));
    p2 = p1;
    p1 = r1;
    if (xi < -1 || xi >= W) continue;
    const top = Math.max(0, Math.floor(hemF - h * Z)), bot = Math.min(H - 1, Math.floor(hemF + 3 * Z)), inv = 1 / (h * Z);
    const k0 = k * 0.5 * (1 - fr), k1 = k * 0.5 * fr;
    let v = (hemF - 0.5 - top) * inv;
    for (let yi = top; yi <= bot; yi++, v -= inv) {
      // above the hem: the ray; below it: a skirt of glow gone within three effect pixels
      const pr = v >= 0 ? PROF[Math.min(200, (v * 200) | 0)] : Math.max(0, 0.45 + v * h * 0.16);
      if (pr <= 0) continue;
      const i = yi * W + xi, hv = v + c.hue < 0 ? 0 : v + c.hue > 1 ? 1 : v + c.hue;
      if (xi >= 0) (I[i] += k0 * pr), (HV[i] += k0 * pr * hv);
      if (xi + 1 < W) (I[i + 1] += k1 * pr), (HV[i + 1] += k1 * pr * hv);
    }
  }
}

// the original's starfield, placed in the same effect units, drawn at the finer pixel
function stars(frame, t, S, U, Z, ox, oy, H) {
  const p = painterFor(frame);
  for (let i = 0; i < 150; i++) {
    const x = ox + (-160 + rand(S, i, 1) * 320) * Z, y = oy + (-180 + rand(S, i, 2) * 175) * Z;
    if (y >= H) continue;
    const r = rand(S, i, 3), c = 1 + Math.floor(rand(S, i, 4) * 4), tw = 0.5 + 0.5 * Math.sin(cyc(t, c, rand(S, i, 5) * TAU));
    const col = r < 0.6 ? mix(U[3], WHITE, 0.2) : r < 0.9 ? mix(U[5], WHITE, 0.5) : WHITE;
    if (r < 0.6) p.dot(x, y, col, 0.35 + 0.5 * tw);
    else if (r < 0.95) {
      p.px(x, y, col);
      p.glow(x + 0.5, y + 0.5, 3 * Z, U[5], 0.25 * tw);
    } else sparkle(p, x, y, Math.round((1 + tw * 2) * Z * 0.6), mix(U[5], WHITE, 0.6), U[4], 0.35 * tw);
  }
}

/** The loop length in seconds: time can be taken modulo this. */
export const LOOP = D;
