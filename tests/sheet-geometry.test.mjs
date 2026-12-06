import assert from 'node:assert/strict';
import {
  SHEET_FORMATS, getSheetAspect, getSheetDimensions, getArtBounds,
  paperToNormalized, normalizedToPaper, getRasterDimensions, cropFrameWidth, getSheetLayout,
} from '../js/sheet-geometry.js';

assert.deepEqual(Object.keys(SHEET_FORMATS), ['square', 'portrait']);
assert.equal(getSheetAspect('square'), 1);
assert.equal(getSheetAspect('portrait'), 0.75);
const portraitDimensions = getSheetDimensions('portrait', 200);
assert.equal(portraitDimensions.widthMm, 200);
assert.ok(Math.abs(portraitDimensions.heightMm - 200 * 4 / 3) < 1e-10);
assert.equal(portraitDimensions.aspect, 0.75);
assert.equal(portraitDimensions.heightOverWidth, 4 / 3);
const p = paperToNormalized(100, 200, { widthMm: 200 });
assert.deepEqual(p, { x: 0.5, y: 1 });
assert.deepEqual(normalizedToPaper(p.x, p.y, { widthMm: 200 }), { xMm: 100, yMm: 200 });
const square = getArtBounds('square'), portrait = getArtBounds('portrait');
assert.ok(Math.abs(square.width - 0.84) < 1e-12);
assert.ok(Math.abs(portrait.height / square.height - 4 / 3) < 1e-12);
assert.ok(Math.abs(square.xMin + 1) < 1e-12 && Math.abs(square.xMax - 1) < 1e-12);
assert.ok(Math.abs(portrait.yMin + 4 / 3) < 1e-12 && Math.abs(portrait.yMax - 4 / 3) < 1e-12);
assert.deepEqual(getRasterDimensions(900, 'portrait'), { width: 900, height: 1200, aspect: 4 / 3 });
assert.equal(cropFrameWidth(1600, 900, {}, 4 / 3), 675);
assert.equal(getSheetLayout('portrait').cy, 2 / 3);
console.log('sheet geometry: ok');
