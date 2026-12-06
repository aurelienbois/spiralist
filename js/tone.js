// Tone pipeline: photo -> a physical sheet-space darkness field (square or portrait).
//
// Layers are cached separately so each control only redoes the work it affects:
//   rasterize(source, crop)            -> Raster   (DOM: canvas resample of the crop)
//   processTone(raster, tone)          -> Float32 lightness after levels/detail/curves
//   buildField(raster, toneL, opts)    -> Field    (darkness, pre-blurred to the ring spacing)
//
// Field coordinates use equal physical units on both axes: X is [-1,1], Y is [-aspect,aspect].
// The square path retains its circular mask; portrait fields use the full rectangular art frame.

import { getRasterDimensions, cropFrameWidth } from './sheet-geometry.js';

export const FIELD_SIZE = 1024;

export const TONE_DEFAULTS = Object.freeze({
  auto: true,        // levels + solve midtones for a target ink coverage
  darkness: 0,       // -1..1  shifts the ink-coverage target (auto) or the midtones (manual)
  contrast: 0,       // -1..1
  detail: 0.35,      // 0..1   local contrast
  brightness: 0,     // -1..1  manual mode only
  invert: false,     // flips tones on top of the automatic light-ink polarity
});

/** Mean ink coverage the auto tone aims for, from the Darkness slider. */
export function coverageTarget(darkness) {
  return 0.42 + 0.2 * Math.max(-1, Math.min(1, darkness));
}

export const CROP_DEFAULTS = Object.freeze({
  x: 0.5,        // circle centre in normalised image coords
  y: 0.5,
  zoom: 1,       // 1 = circle diameter equals the photo's short side
  rotation: 0,   // degrees, clockwise
});

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Size (in source pixels) of the circle's diameter for a crop. */
export function cropDiameter(width, height, crop) {
  return cropFrameWidth(width, height, crop, 1);
}

/**
 * Resample the cropped circle area of `source` into a G x G RGBA raster.
 * source: CanvasImageSource with .width/.height (canvas, ImageBitmap, img).
 */
export function rasterize(source, crop, G = FIELD_SIZE, { format = 'square', aspect: requestedAspect } = {}) {
  const w = source.width, h = source.height;
  const dims = typeof G === 'object' ? G : getRasterDimensions(G, format);
  const W = Math.max(32, Math.round(dims.width || dims.W || FIELD_SIZE));
  const H = Math.max(32, Math.round(dims.height || dims.H || (W * (requestedAspect || 1))));
  const aspect = H / W;
  const canvas = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(W, H)
    : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.clearRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const frameWidth = cropFrameWidth(w, h, crop, aspect);
  const scale = W / frameWidth;
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate((crop.rotation || 0) * Math.PI / 180);
  ctx.scale(scale, scale);
  ctx.translate(-crop.x * w, -crop.y * h);
  ctx.drawImage(source, 0, 0, w, h);
  ctx.restore();
  const img = ctx.getImageData(0, 0, W, H);
  return rasterFromRGBA(img.data, W, H);
}

/** Pure part of rasterize: RGBA bytes -> luma (composited over white) + mask. */
export function rasterFromRGBA(rgba, W, H = W) {
  const N = W * H;
  const luma = new Float32Array(N);
  const mask = new Uint8Array(N);
  const rgb = new Uint8ClampedArray(N * 3);
  const halfW = W / 2, halfH = H / 2;
  const square = W === H;
  for (let i = 0, y = 0; y < H; y++) {
    const dy = (y + 0.5 - halfH) / halfH;
    for (let x = 0; x < W; x++, i++) {
      const a = rgba[i * 4 + 3] / 255;
      // Composite over white: transparent and uncovered image areas are paper, never stretched.
      const r = rgba[i * 4] * a + 255 * (1 - a);
      const g = rgba[i * 4 + 1] * a + 255 * (1 - a);
      const b = rgba[i * 4 + 2] * a + 255 * (1 - a);
      rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b;
      luma[i] = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      const dx = (x + 0.5 - halfW) / halfW;
      mask[i] = a > 0.5 && (!square || dx * dx + dy * dy <= 1) ? 1 : 0;
    }
  }
  return { G: W, W, H, aspect: H / W, luma, mask, rgb };
}

/**
 * Separable box blur, `passes` times (3 passes ~ Gaussian with sigma^2 = passes*r(r+1)/3). In place.
 * Edges clamp (repeat the border sample), so borders neither darken nor lighten. Running sums
 * over rows, and a row-major accumulator for columns, keep it cache friendly (~10 ms / pass at 1024^2).
 */
export function boxBlur(data, W, radius, passes = 3, channels = 1, H = W) {
  const r = Math.max(0, Math.round(radius));
  if (r < 1) return data;
  const tmp = new Float32Array(data.length);
  for (let p = 0; p < passes; p++) {
    blurRows(data, tmp, W, H, r, channels);
    blurCols(tmp, data, W, H, r, channels);
  }
  return data;
}

function blurRows(src, dst, W, H, r, ch) {
  const inv = 1 / (2 * r + 1);
  const last = W - 1;
  for (let y = 0; y < H; y++) {
    const row = y * W * ch;
    for (let c = 0; c < ch; c++) {
      const o = row + c;
      let acc = src[o] * (r + 1);
      for (let i = 1; i <= r; i++) acc += src[o + Math.min(i, last) * ch];
      for (let x = 0; x < W; x++) {
        dst[o + x * ch] = acc * inv;
        acc += src[o + Math.min(x + r + 1, last) * ch] - src[o + Math.max(x - r, 0) * ch];
      }
    }
  }
}

function blurCols(src, dst, W, H, r, ch) {
  const inv = 1 / (2 * r + 1);
  const rowLen = W * ch;
  const last = H - 1;
  const acc = new Float64Array(rowLen);
  for (let k = 0; k < rowLen; k++) {
    let a = src[k] * (r + 1);
    for (let i = 1; i <= r; i++) a += src[Math.min(i, last) * rowLen + k];
    acc[k] = a;
  }
  for (let y = 0; y < H; y++) {
    const out = y * rowLen;
    const add = Math.min(y + r + 1, last) * rowLen;
    const sub = Math.max(y - r, 0) * rowLen;
    for (let k = 0; k < rowLen; k++) {
      dst[out + k] = acc[k] * inv;
      acc[k] += src[add + k] - src[sub + k];
    }
  }
}

/** sigma (px) -> box radius for 3 passes. */
export function boxRadiusForSigma(sigma) {
  // 3 passes of radius r give variance r(r+1); solve r(r+1) = sigma^2
  return Math.max(0, Math.round((-1 + Math.sqrt(1 + 4 * sigma * sigma)) / 2));
}

// Subject bias: the centre of the frame matters more than the rim (Gaussian, sigma = half radius).
const weightMaps = new Map();
function centreWeights(W, H = W) {
  const key = W + 'x' + H;
  let w = weightMaps.get(key);
  if (w) return w;
  w = new Float32Array(W * H);
  const halfW = W / 2, halfH = H / 2;
  for (let i = 0, y = 0; y < H; y++) {
    const dy = (y + 0.5 - halfH) / halfH;
    for (let x = 0; x < W; x++, i++) {
      const dx = (x + 0.5 - halfW) / halfW;
      w[i] = Math.exp(-(dx * dx + dy * dy) * 2);
    }
  }
  weightMaps.set(key, w);
  return w;
}

/** Centre-weighted histogram (256 bins) of values over masked pixels. */
function weightedHistogram(values, mask, W, H = W) {
  const hist = new Float64Array(256);
  const wts = centreWeights(W, H);
  let total = 0;
  for (let i = 0, N = W * H; i < N; i++) {
    if (!mask[i]) continue;
    const w = wts[i];
    const v = values[i];
    hist[v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0] += w;
    total += w;
  }
  return { hist, total };
}

/** v^g for v in [0,1] via a 4096-entry table with linear interpolation (Math.pow per pixel is slow). */
function applyGamma(out, g) {
  const n = 4096;
  const lut = new Float32Array(n + 2);
  for (let i = 0; i <= n; i++) lut[i] = Math.pow(i / n, g);
  lut[n + 1] = 1;
  for (let i = 0; i < out.length; i++) {
    const x = out[i] * n;
    const k = x | 0;
    out[i] = lut[k] + (lut[k + 1] - lut[k]) * (x - k);
  }
}

function percentile({ hist, total }, p) {
  const target = total * p;
  let acc = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= target) return i / 255; }
  return 1;
}

/** Percentile levels over masked, centre-weighted pixels. Returns [lo, hi] in 0..1. */
export function levels(luma, mask, lowPct = 0.005, highPct = 0.995, G = Math.round(Math.sqrt(luma.length)), H = Math.round(luma.length / G)) {
  const h = weightedHistogram(luma, mask, G, H);
  if (h.total < 1e-6) return [0, 1];
  const lo = percentile(h, lowPct), hi = percentile(h, highPct);
  if (hi - lo < 12 / 255) return [0, 1];   // nearly flat photo: stretching would only amplify noise
  return [lo, hi];
}

/** Mean ink coverage for exponent g over a weighted histogram. */
function meanInk(h, g, flip) {
  let s = 0;
  for (let i = 0; i < 256; i++) {
    if (!h.hist[i]) continue;
    const v = Math.pow(i / 255, g);
    s += h.hist[i] * (flip ? v : 1 - v);
  }
  return s / (h.total || 1);
}

/** Midtone exponent that makes the mean ink coverage hit `target` (bisection in log space). */
export function solveGamma(h, target, flip) {
  if (h.total < 1e-6) return 1;
  let lo = Math.log(0.1), hi = Math.log(10);
  // ink grows with the exponent for dark-on-light and shrinks for light-on-dark
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    const ink = meanInk(h, Math.exp(mid), flip);
    if ((ink < target) !== flip) lo = mid; else hi = mid;
  }
  return Math.exp((lo + hi) / 2);
}

/**
 * Apply the tone controls. Returns { L: Float32Array lightness (0 black .. 1 white), stats }.
 * `flip` = light ink on dark paper (ink goes where the photo is LIGHT), after the invert toggle.
 * Statistics are measured inside the circle only, weighted toward its centre.
 */
export function processTone(raster, tone, { flip = false } = {}) {
  const t = { ...TONE_DEFAULTS, ...tone };
  const G = raster.W || raster.G, H = raster.H || G;
  const { luma, mask } = raster;
  const N = G * H;
  const out = new Float32Array(N);
  const [lo, hi] = t.auto ? levels(luma, mask, 0.005, 0.995, G, H) : [0, 1];
  const span = Math.max(1e-3, hi - lo);
  for (let i = 0; i < N; i++) out[i] = clamp01((luma[i] - lo) / span);

  // Local contrast: unsharp mask with a wide radius (~2.5% of the diameter) lifts features
  // (eyes, mouth, the edge of a silhouette) that a spiral would otherwise flatten. The boost is
  // clamped so it never paints halos.
  if (t.detail > 0) {
    const base = Float32Array.from(out);
    boxBlur(base, G, boxRadiusForSigma(G * 0.025), 3, 1, H);
    const k = t.detail * 1.6;
    for (let i = 0; i < N; i++) {
      const d = Math.max(-0.15, Math.min(0.15, k * (out[i] - base[i])));
      out[i] = clamp01(out[i] + d);
    }
  }

  let h = weightedHistogram(out, mask, G, H);
  const mid = t.auto && h.total > 0 ? percentile(h, 0.5) : 0.5;
  const c = t.contrast >= 0 ? 1 + 2 * t.contrast : 1 + t.contrast;
  const b = t.auto ? 0 : t.brightness * 0.4;
  if (c !== 1 || b !== 0) {
    for (let i = 0; i < N; i++) out[i] = clamp01((out[i] - mid) * c + mid + b);
    h = weightedHistogram(out, mask, G, H);
  }

  // spread of tones inside the circle, to warn about flat photos
  const tot = h.total || 1;
  let mean = 0;
  for (let i = 0; i < 256; i++) mean += h.hist[i] * i / 255;
  mean /= tot;
  let varr = 0;
  for (let i = 0; i < 256; i++) varr += h.hist[i] * (i / 255 - mean) ** 2;
  const std = Math.sqrt(varr / tot);

  let gamma;
  if (t.auto) gamma = solveGamma(h, coverageTarget(t.darkness), flip);
  else gamma = Math.pow(2, (flip ? -1 : 1) * t.darkness * 1.3);
  if (gamma !== 1) applyGamma(out, gamma);

  return { L: out, stats: { lo, hi, gamma, std, flat: std < 0.03, coverage: meanInk(h, gamma, flip) } };
}

/**
 * Darkness field for a given ring count: D = 1 - lightness (flipped for light-on-dark media
 * or the invert toggle), then blurred to ~0.35 ring spacing so the spiral samples a band,
 * not single pixels (prevents aliasing / moire between rings and photo detail).
 */
export function buildField(raster, lightness, { rings, flip = false }) {
  const W = raster.W || raster.G, H = raster.H || W;
  const N = W * H;
  const D = new Float32Array(N);
  for (let i = 0; i < N; i++) D[i] = flip ? lightness[i] : 1 - lightness[i];
  // Raster pixels have equal physical scale on both axes, so the horizontal reference spacing
  // also gives the correct vertical blur scale on a portrait sheet.
  const ringPx = (W / 2) / Math.max(1, rings);
  boxBlur(D, W, boxRadiusForSigma(ringPx * 0.35), 3, 1, H);
  return { G: W, W, H, aspect: H / W, D, rgb: null, raster, rings };
}

/** Blurred photo colour for "colour from photo" (lazily computed, cached on the field). */
export function ensureFieldColor(field) {
  if (field.rgb) return field.rgb;
  const G = field.W || field.G, H = field.H || G, raster = field.raster;
  const N = G * H;
  const rgb = new Float32Array(N * 3);
  for (let i = 0; i < N * 3; i++) rgb[i] = raster.rgb[i];
  const ringPx = (G / 2) / Math.max(1, field.rings);
  boxBlur(rgb, G, boxRadiusForSigma(ringPx * 0.5), 3, 3, H);
  field.rgb = rgb;
  return rgb;
}

/** Bilinear sample in physical geometry units: X in [-1,1], Y in [-aspect,aspect]. */
export function sampleField(field, x, y) {
  const W = field.W || field.G, H = field.H || W, aspect = field.aspect || H / W;
  const gx = (x + 1) * 0.5 * W - 0.5;
  const gy = (y / aspect + 1) * 0.5 * H - 0.5;
  if (gx < -0.5 || gy < -0.5 || gx > W - 0.5 || gy > H - 0.5) return 0;
  const x0 = Math.max(0, Math.min(W - 1, Math.floor(gx)));
  const y0 = Math.max(0, Math.min(H - 1, Math.floor(gy)));
  const x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1);
  const fx = clamp01(gx - x0), fy = clamp01(gy - y0);
  const D = field.D;
  const a = D[y0 * W + x0], b = D[y0 * W + x1], c = D[y1 * W + x0], d = D[y1 * W + x1];
  return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
}

/** Bilinear RGB sample (0..255) into out[0..2]. */
export function sampleColor(field, x, y, out) {
  const W = field.W || field.G, H = field.H || W, aspect = field.aspect || H / W, rgb = field.rgb;
  const gx = Math.max(0, Math.min(W - 1, (x + 1) * 0.5 * W - 0.5));
  const gy = Math.max(0, Math.min(H - 1, (y / aspect + 1) * 0.5 * H - 0.5));
  const x0 = Math.floor(gx), y0 = Math.floor(gy);
  const x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1);
  const fx = gx - x0, fy = gy - y0;
  for (let c = 0; c < 3; c++) {
    const a = rgb[(y0 * W + x0) * 3 + c], b = rgb[(y0 * W + x1) * 3 + c];
    const d0 = rgb[(y1 * W + x0) * 3 + c], d1 = rgb[(y1 * W + x1) * 3 + c];
    const top = a + (b - a) * fx, bot = d0 + (d1 - d0) * fx;
    out[c] = top + (bot - top) * fy;
  }
  return out;
}
