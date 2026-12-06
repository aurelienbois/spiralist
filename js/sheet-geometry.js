// Physical sheet formats and the one coordinate contract shared by generators and the stage.
//
// Geometry units are half the drawable width. One unit has the same physical length on X and Y.
// The art frame is centred on (0, 0): square [-1, 1]², portrait [-1, 1] × [-4/3, 4/3].
// Pixel dimensions and CSS dimensions are projections of this geometry, never its source.

export const SHEET_FORMATS = Object.freeze({
  square: Object.freeze({ id: 'square', label: '1:1', width: 1, height: 1, aspect: 1 }),
  portrait: Object.freeze({ id: 'portrait', label: '3:4', width: 1, height: 4 / 3, aspect: 3 / 4 }),
});

export const DEFAULT_SHEET_WIDTH_MM = 200;
export const DEFAULT_MARGINS = Object.freeze({ left: 0.08, right: 0.08, top: 0.08, bottom: 0.08 });

export function getSheetFormat(format = 'square') {
  return SHEET_FORMATS[format] || SHEET_FORMATS.square;
}

// aspect is the conventional paper ratio (width / height).
export function getSheetAspect(format = 'square') {
  return getSheetFormat(format).aspect;
}

export function getSheetDimensions(format = 'square', widthMm = DEFAULT_SHEET_WIDTH_MM) {
  const f = getSheetFormat(format);
  const width = Math.max(1, Number(widthMm) || DEFAULT_SHEET_WIDTH_MM);
  return { widthMm: width, heightMm: width * f.height / f.width, aspect: f.aspect, heightOverWidth: f.height / f.width };
}

// Paper coordinates are millimetres from the top-left. Normalized coordinates use the paper width
// as their unit, so portrait Y naturally ranges to 4/3 without scaling either axis.
export function paperToNormalized(xMm, yMm, sheet) {
  const widthMm = Number(sheet?.widthMm) || DEFAULT_SHEET_WIDTH_MM;
  return { x: xMm / widthMm, y: yMm / widthMm };
}

export function normalizedToPaper(x, y, sheet) {
  const widthMm = Number(sheet?.widthMm) || DEFAULT_SHEET_WIDTH_MM;
  return { xMm: x * widthMm, yMm: y * widthMm };
}

// Useful rectangle in top-left paper-width units. Margins are explicit fractions of each
// corresponding paper dimension; the returned height is therefore larger on a 3:4 sheet.
export function getArtBounds(format = 'square', margins = DEFAULT_MARGINS) {
  const f = getSheetFormat(format);
  const h = f.height / f.width;
  const left = clamp(Number(margins.left ?? DEFAULT_MARGINS.left), 0, 0.45);
  const right = clamp(Number(margins.right ?? DEFAULT_MARGINS.right), 0, 0.45);
  const top = clamp(Number(margins.top ?? DEFAULT_MARGINS.top), 0, 0.45);
  const bottom = clamp(Number(margins.bottom ?? DEFAULT_MARGINS.bottom), 0, 0.45);
  const x = left, y = top * h;
  const width = Math.max(0.1, 1 - left - right);
  const height = Math.max(0.1, h * (1 - top - bottom));
  return {
    x, y, width, height,
    xMin: (x - 0.5) * 2 / width,
    xMax: (x + width - 0.5) * 2 / width,
    yMin: (y - h / 2) * 2 / width,
    yMax: (y + height - h / 2) * 2 / width,
    centerX: x + width / 2,
    centerY: y + height / 2,
  };
}

// The stage uses the same physical units as the generators: r=0.42 means an art width of 84%
// of the sheet width. The vertical centre is measured in sheet-width units, not CSS pixels.
export function getSheetLayout(format = 'square', artWidth = 0.84) {
  const h = getSheetFormat(format).height / getSheetFormat(format).width;
  const art = clamp(Number(artWidth) || 0.84, 0.1, 0.9);
  const r = art / 2;
  const margin = (1 - art) / 2;
  const bounds = getArtBounds(format, { ...DEFAULT_MARGINS, left: margin, right: margin });
  return {
    cx: 0.5, cy: h / 2, r,
    width: art, height: art * h,
    xMin: -r, xMax: r, yMin: -r * h, yMax: r * h,
    bounds,
  };
}

export function getRasterDimensions(resolution = 1024, format = 'square') {
  const width = Math.max(32, Math.round(Number(resolution) || 1024));
  const h = getSheetFormat(format).height / getSheetFormat(format).width;
  return { width, height: Math.max(32, Math.round(width * h)), aspect: h };
}

// Width of the source-image crop represented by a paper frame. Unlike a diameter, this works for
// portrait frames and keeps the original photo's proportions; uncovered pixels stay paper white.
export function cropFrameWidth(width, height, crop = {}, frameHeightOverWidth = 1) {
  const frameH = Math.max(0.1, Number(frameHeightOverWidth) || 1);
  return Math.min(width, height / frameH) / Math.max(0.05, Number(crop.zoom) || 1);
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
