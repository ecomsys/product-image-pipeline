'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { exportWebp } = require('../src/exporter');
const sharp = require('sharp');

test('exportWebp creates nested output directories', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exp-'));
  const outPath = path.join(root, 'Product_1', 'nested', 'image.webp');
  const buf = await sharp({
    create: { width: 4, height: 4, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 1 } },
  }).raw().toBuffer();
  await exportWebp({
    rawBuffer: buf,
    width: 4,
    height: 4,
    outputPath: outPath,
    quality: 90,
    lossless: false,
    preserveAlpha: true,
  });
  assert.ok(fs.existsSync(outPath));
  const meta = await sharp(outPath).metadata();
  assert.equal(meta.width, 4);
  assert.equal(meta.height, 4);
});
