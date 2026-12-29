'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const sharp = require('sharp');

const bg = require('../src/background-remover');
const { processOne } = require('../src/index');

test('info processing never calls background removal', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inf-'));
  const inputDir = path.join(workDir, 'input');
  fs.mkdirSync(inputDir, { recursive: true });
  const imgPath = path.join(inputDir, 'info.png');
  const buf = Buffer.alloc(32 * 32 * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = 200; buf[i + 1] = 100; buf[i + 2] = 50; buf[i + 3] = 255;
  }
  await sharp(buf, { raw: { width: 32, height: 32, channels: 4 } }).png().toFile(imgPath);

  const original = bg.removeBackground;
  let called = false;
  bg.removeBackground = async () => {
    called = true;
    throw new Error('background removal must not be called for info');
  };

  const config = {
    paths: { input: inputDir, output: path.join(workDir, 'output'), models: path.join(workDir, 'models'), logs: path.join(workDir, 'logs') },
    export: { format: 'webp', quality: 90, lossless: false, preserve_alpha: true },
    geometry: { canvas_width: 64, canvas_height: 64, target_visible_height: 32, trim_padding: 0, extra_margin: 0, alignment_horizontal: 'center', alignment_vertical: 'center', preserve_aspect_ratio: true, trim_transparent: false },
    background_removal: { enabled: true, alpha_threshold: 8 },
    processing: { info: { remove_background: false } },
    execution: { skip_existing: false, overwrite: true },
  };

  const stats = { ok: 0, skipped: 0, errors: 0 };
  const logger = { info() {}, warn() {}, error() {} };
  const outputPath = path.join(workDir, 'output', 'info', 'info.webp');

  try {
    await processOne({ file: imgPath, category: 'info', outputPath, config, logger, stats });
  } finally {
    bg.removeBackground = original;
  }

  assert.equal(called, false, 'background removal was called for info');
  assert.ok(fs.existsSync(outputPath), 'info output missing');
});
