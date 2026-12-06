import assert from 'node:assert/strict';
import { buildRectSpiral, LINE_DEFAULTS, STRIDE } from '../js/spiral.js';
import { buildMaze, MAZE_DEFAULTS } from '../js/maze.js';
import { buildWander } from '../js/freeline.js';
import { autoCrop } from '../js/imageio.js';
import { rasterFromRGBA, processTone, buildField } from '../js/tone.js';

const W = 120, H = 160;
const rgba = new Uint8ClampedArray(W * H * 4);
for (let i = 0; i < W * H; i++) {
  rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = 128;
  rgba[i * 4 + 3] = 255;
}
const raster = rasterFromRGBA(rgba, W, H);
assert.equal(raster.W, W);
assert.equal(raster.H, H);
assert.equal(raster.aspect, 4 / 3);
const tone = processTone(raster, { auto: false, detail: 0, contrast: 0, brightness: 0, darkness: 0 });
const field = buildField(raster, tone.L, { rings: 24 });
assert.equal(field.D.length, W * H);
assert.equal(field.aspect, 4 / 3);

// Automatic framing follows the actual sheet ratio. It preserves the old 1:1 face bias,
// but raises the vertical centre just enough to avoid exposing white above a 3:4 frame.
const photo23 = { width: 600, height: 900, alphaBox: null };
const squareCrop = autoCrop(photo23, 1);
const portraitCrop = autoCrop(photo23, 4 / 3);
assert.equal(squareCrop.y, 0.42);
assert.ok(Math.abs(portraitCrop.y - 4 / 9) < 1e-12);
assert.equal(portraitCrop.x, 0.5);
const photo34 = { width: 600, height: 800, alphaBox: null };
assert.equal(autoCrop(photo34, 4 / 3).y, 0.5);
const landscapePhoto = { width: 1600, height: 900, alphaBox: null };
assert.equal(autoCrop(landscapePhoto, 4 / 3).y, 0.5);
const cutout = autoCrop({ width: 600, height: 900, alphaBox: { x0: 0.2, y0: 0.1, x1: 0.8, y1: 0.9 } }, 4 / 3);
assert.ok(cutout.zoom > 0 && cutout.zoom <= 1);
assert.ok(Math.abs(cutout.x - 0.5) < 1e-12 && Math.abs(cutout.y - 0.5) < 1e-12);

const line = { ...LINE_DEFAULTS, rings: 24, wobble: 0, technique: 'thickness', start: 'center' };
const spiral = buildRectSpiral(field, line);
assert.equal(spiral.data.length, spiral.n * STRIDE);
assert.ok(spiral.n > 100);
let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
for (let i = 0; i < spiral.n; i++) {
  const x = spiral.data[i * STRIDE], y = spiral.data[i * STRIDE + 1];
  assert.ok(Number.isFinite(x) && Number.isFinite(y));
  minX = Math.min(minX, x); maxX = Math.max(maxX, x);
  minY = Math.min(minY, y); maxY = Math.max(maxY, y);
}
assert.ok(maxY - minY > (maxX - minX) * 1.1);
assert.ok(minY < -1 && maxY > 1, 'portrait geometry must use the extra vertical frame');

const maze = buildMaze(field, line, { ...MAZE_DEFAULTS, shape: 'square', x: 0, y: 0, flow: 0.2, seed: 7 });
assert.equal(maze.data.length, maze.n * STRIDE);
assert.ok(maze.grid.rows > maze.grid.cols, 'portrait maze must add rows');
assert.equal(maze.grid.rows, Math.floor(maze.grid.cols * field.aspect), 'portrait Maze must not spill beyond the sheet height');
for (let i = 0; i < maze.n; i++) {
  const x = maze.data[i * STRIDE], y = maze.data[i * STRIDE + 1];
  assert.ok(Number.isFinite(x) && Number.isFinite(y));
  assert.ok(x >= -1.05 && x <= 1.05);
  assert.ok(y >= -1.4 && y <= 1.4);
}
const wander = buildWander(field, { ...line, rings: 12, wobble: 0 }, {
  shape: 'square', x: 0, y: 0, seed: 7,
}, { draft: true });
assert.equal(wander.path, 'wander');
assert.ok(wander.n > 100, 'portrait Wander should generate a full route');
minX = Infinity; maxX = -Infinity; minY = Infinity; maxY = -Infinity;
for (let i = 0; i < wander.n; i++) {
  const x = wander.data[i * STRIDE], y = wander.data[i * STRIDE + 1];
  assert.ok(Number.isFinite(x) && Number.isFinite(y));
  minX = Math.min(minX, x); maxX = Math.max(maxX, x);
  minY = Math.min(minY, y); maxY = Math.max(maxY, y);
}
assert.ok(maxY - minY > (maxX - minX) * 1.1, 'portrait Wander should use the extra vertical frame');
assert.ok(minY < -1 && maxY > 1, 'portrait Wander must use the extra vertical frame');
assert.ok(minY >= -1.34 && maxY <= 1.34, 'portrait Wander must remain inside the sheet');

// Wave offsets the Wander route laterally; Both combines the wave with variable stroke width.
const waveLine = { ...line, technique: 'wave', penWidth: 0.22, amplitude: 0.9, frequency: 1.25 };
const bothLine = { ...waveLine, technique: 'both' };
const widthLine = { ...line, technique: 'thickness' };
const wave = buildWander(field, waveLine, { shape: 'square', x: 0, y: 0, seed: 7 }, { draft: true });
const both = buildWander(field, bothLine, { shape: 'square', x: 0, y: 0, seed: 7 }, { draft: true });
const widthOnly = buildWander(field, widthLine, { shape: 'square', x: 0, y: 0, seed: 7 }, { draft: true });
assert.equal(wave.technique, 'wave');
assert.equal(both.technique, 'both');
assert.equal(wave.n, widthOnly.n);
assert.equal(both.n, widthOnly.n);
let waveDelta = 0, bothWidthDelta = 0, widthRange = 0;
for (let i = 0; i < wave.n; i++) {
  const o = i * STRIDE;
  waveDelta = Math.max(waveDelta, Math.hypot(wave.data[o] - widthOnly.data[o], wave.data[o + 1] - widthOnly.data[o + 1]));
  bothWidthDelta = Math.max(bothWidthDelta, Math.abs(both.data[o + 2] - wave.data[o + 2]));
  widthRange = Math.max(widthRange, widthOnly.data[o + 2]);
  assert.ok(Number.isFinite(wave.data[o]) && Number.isFinite(wave.data[o + 1]) && Number.isFinite(wave.data[o + 2]));
  assert.ok(Number.isFinite(both.data[o]) && Number.isFinite(both.data[o + 1]) && Number.isFinite(both.data[o + 2]));
}
assert.ok(waveDelta > 1e-4, 'Wander wave must displace the route');
assert.ok(bothWidthDelta > 1e-5, 'Wander both must vary stroke width as well as wave');
assert.ok(widthRange > 0, 'Wander width technique must retain a visible stroke');

const squareRaster = rasterFromRGBA(rgba.slice(0, W * W * 4), W, W);
const squareTone = processTone(squareRaster, { auto: false, detail: 0, contrast: 0, brightness: 0, darkness: 0 });
const squareField = buildField(squareRaster, squareTone.L, { rings: 24 });
const squareMaze = buildMaze(squareField, line, {
  ...MAZE_DEFAULTS, shape: 'square', x: 0, y: 0, flow: 0.2, seed: 7,
});
assert.equal(squareMaze.grid.rows, squareMaze.grid.cols, '1:1 Maze must keep its original square grid');

const squareWander = buildWander(squareField, { ...line, rings: 12, wobble: 0 }, {
  shape: 'square', x: 0, y: 0, seed: 7,
}, { draft: true });
assert.equal(squareWander.path, 'wander');
assert.ok(squareWander.n > 100, '1:1 Wander should still generate its route');
for (let i = 0; i < squareWander.n; i++) {
  const x = squareWander.data[i * STRIDE], y = squareWander.data[i * STRIDE + 1];
  assert.ok(Number.isFinite(x) && Number.isFinite(y));
  assert.ok(Math.abs(x) <= 1 && Math.abs(y) <= 1, '1:1 Wander must remain inside its original square');
}

console.log('portrait generation: ok');
