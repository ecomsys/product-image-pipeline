'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { computeBoundingBox, trimTransparent, computeScale, computePlacement } = require('../src/alpha-geometry');

test('computeBoundingBox finds visible pixels and ignores transparent', () => {
  const w = 10, h = 10;
  const buf = Buffer.alloc(w * h * 4);
  // Draw a 4x3 opaque rectangle at (2,3)
  for (let y = 3; y < 6; y++) {
    for (let x = 2; x < 6; x++) {
      const i = (y * w + x) * 4;
      buf[i] = 10; buf[i + 1] = 20; buf[i + 2] = 30; buf[i + 3] = 200;
    }
  }
  const bbox = computeBoundingBox(buf, w, h, 8);
  assert.deepEqual(bbox, { left: 2, top: 3, width: 4, height: 3, visibleCount: 12 });
});

test('computeBoundingBox returns null for fully transparent image', () => {
  const w = 5, h = 5;
  const buf = Buffer.alloc(w * h * 4);
  const bbox = computeBoundingBox(buf, w, h, 8);
  assert.equal(bbox, null);
});

test('computeBoundingBox respects threshold for semi-transparent pixels', () => {
  const w = 4, h = 4;
  const buf = Buffer.alloc(w * h * 4);
  // one pixel alpha 4 (below threshold 8)
  buf[3] = 4;
  // one pixel alpha 10 (above)
  const i = (1 * w + 1) * 4;
  buf[i + 3] = 10;
  const bbox = computeBoundingBox(buf, w, h, 8);
  assert.deepEqual(bbox, { left: 1, top: 1, width: 1, height: 1, visibleCount: 1 });
});

test('computeScale normalizes height and respects canvas width', () => {
  // tall-ish object 100x200, target 900, canvas 1000x1000, no padding
  const s1 = computeScale({ bboxWidth: 100, bboxHeight: 200, canvasWidth: 1000, canvasHeight: 1000, trimPadding: 0 });
  assert.ok(Math.abs(s1 - 1) < 1e-9);
  // very wide object: 2000x100 with padding 20
  const s2 = computeScale({ bboxWidth: 2000, bboxHeight: 100, targetVisibleHeight: 900, canvasWidth: 1000, canvasHeight: 1000, trimPadding: 20, extraMargin: 0 });
  const trimmedW = 2000 + 40;
  assert.ok(Math.abs(s2 - 1000 / trimmedW) < 1e-9);
});

test('computePlacement centers by default', () => {
  const p = computePlacement({ canvasWidth: 1000, canvasHeight: 1000, objectWidth: 400, objectHeight: 900, alignmentHorizontal: 'center', alignmentVertical: 'center', margin: 0 });
  assert.equal(p.x, 300);
  assert.equal(p.y, 50);
});

test('trimTransparent crops and adds padding', async () => {
  const w = 20, h = 20;
  const buf = Buffer.alloc(w * h * 4);
  for (let y = 5; y < 10; y++) {
    for (let x = 5; x < 10; x++) {
      const i = (y * w + x) * 4;
      buf[i + 3] = 255;
    }
  }
  const png = await sharp(buf, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
  const result = await trimTransparent({ imageBuffer: png, threshold: 8, padding: 4 });
  assert.ok(result);
  const meta = await sharp(result.buffer).metadata();
  // bbox 5x5 + 2*4 padding = 13x13
  assert.equal(meta.width, 13);
  assert.equal(meta.height, 13);
});
