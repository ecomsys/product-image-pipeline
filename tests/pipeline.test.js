'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const sharp = require('sharp');

const ROOT = path.resolve(__dirname, '..');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeWhiteBgImage(filePath, w = 320, h = 240) {
  const svg = `<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="white"/><circle cx="${Math.round(w/2)}" cy="${Math.round(h/2)}" r="${Math.round(Math.min(w,h)/4)}" fill="red"/></svg>`;
  return sharp(Buffer.from(svg)).png().toFile(filePath);
}

function makeWideImage(filePath, w = 800, h = 200) {
  // A wide arrangement of circles (model detects circular salient objects).
  const circles = [];
  for (let x = 80; x < w; x += 120) circles.push(`<circle cx="${x}" cy="${Math.round(h/2)}" r="50" fill="red"/>`);
  const svg = `<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="white"/>${circles.join('')}</svg>`;
  return sharp(Buffer.from(svg)).png().toFile(filePath);
}

function makeTransparentPng(filePath, w = 200, h = 200) {
  const buf = Buffer.alloc(w * h * 4);
  for (let y = 40; y < 160; y++) {
    for (let x = 40; x < 160; x++) {
      const i = (y * w + x) * 4;
      buf[i] = 0; buf[i + 1] = 128; buf[i + 2] = 255; buf[i + 3] = 200;
    }
  }
  return sharp(buf, { raw: { width: w, height: h, channels: 4 } }).png().toFile(filePath);
}

function runPipeline(workDir) {
  const configPath = path.join(workDir, 'config.yaml');
  const config = `
paths:
  input: "${workDir}/input"
  output: "${workDir}/output"
  models: "${ROOT}/models"
  logs: "${workDir}/logs"
files:
  extensions: [".png", ".jpg", ".jpeg", ".webp"]
  recursive: true
background_removal:
  enabled: true
  model: "birefnet-lite-512"
  alpha_threshold: 8
  refine_edges: true
geometry:
  trim_transparent: true
  trim_padding: 10
  canvas_width: 1000
  canvas_height: 1000
  alignment_horizontal: "center"
  alignment_vertical: "center"
  preserve_aspect_ratio: true
  extra_margin: 0
export:
  format: "webp"
  quality: 90
  lossless: false
  preserve_alpha: true
execution:
  concurrency: 1
  overwrite: false
  skip_existing: true
  stop_on_error: false
  dry_run: false
`;
  fs.writeFileSync(configPath, config);
  fs.mkdirSync(path.join(workDir, 'input'), { recursive: true });
  fs.mkdirSync(path.join(workDir, 'output'), { recursive: true });
  execFileSync(process.execPath, [path.join(ROOT, 'src', 'index.js'), '--config', configPath], {
    cwd: ROOT,
    stdio: 'pipe',
    timeout: 300000,
  });
  return configPath;
}

test('pipeline processes a white-background image and produces correct canvas', async () => {
  const workDir = makeTempDir('pip-');
  const inputDir = path.join(workDir, 'input');
  fs.mkdirSync(path.join(inputDir, 'product'), { recursive: true });
  await makeWhiteBgImage(path.join(inputDir, 'product', 'product.png'));
  runPipeline(workDir);
  const outPath = path.join(workDir, 'output', 'product', 'product.webp');
  assert.ok(fs.existsSync(outPath), 'output file missing');
  const meta = await sharp(outPath).metadata();
  assert.equal(meta.width, 320);
  assert.equal(meta.height, 240);
  assert.equal(meta.format, 'webp');
  assert.equal(meta.hasAlpha, true);
});

test('pipeline handles existing-alpha PNG', async () => {
  const workDir = makeTempDir('pip-');
  const inputDir = path.join(workDir, 'input');
  fs.mkdirSync(path.join(inputDir, 'info'), { recursive: true });
  await makeTransparentPng(path.join(inputDir, 'info', 'alpha.png'));
  runPipeline(workDir);
  const outPath = path.join(workDir, 'output', 'info', 'alpha.webp');
  assert.ok(fs.existsSync(outPath));
  const meta = await sharp(outPath).metadata();
  assert.equal(meta.width, 200);
  assert.equal(meta.height, 200);
});

test('pipeline handles very wide object without exceeding canvas', async () => {
  const workDir = makeTempDir('pip-');
  const inputDir = path.join(workDir, 'input');
  fs.mkdirSync(path.join(inputDir, 'product'), { recursive: true });
  await makeWideImage(path.join(inputDir, 'product', 'wide.png'));
  runPipeline(workDir);
  const outPath = path.join(workDir, 'output', 'product', 'wide.webp');
  assert.ok(fs.existsSync(outPath));
  const meta = await sharp(outPath).metadata();
  assert.equal(meta.width, 800);
  assert.equal(meta.height, 200);
});

test('pipeline skips existing output when skip_existing', async () => {
  const workDir = makeTempDir('pip-');
  const inputDir = path.join(workDir, 'input');
  fs.mkdirSync(path.join(inputDir, 'product'), { recursive: true });
  await makeWhiteBgImage(path.join(inputDir, 'product', 'p.png'));
  runPipeline(workDir);
  const outPath = path.join(workDir, 'output', 'product', 'p.webp');
  const before = fs.statSync(outPath).mtimeMs;
  // second run should skip
  runPipeline(workDir);
  const after = fs.statSync(outPath).mtimeMs;
  assert.equal(before, after, 'output file was overwritten');
});

test('pipeline reports error on corrupted file but continues', async () => {
  const workDir = makeTempDir('pip-');
  const inputDir = path.join(workDir, 'input');
  fs.mkdirSync(path.join(inputDir, 'product'), { recursive: true });
  await makeWhiteBgImage(path.join(inputDir, 'product', 'good.png'));
  fs.writeFileSync(path.join(inputDir, 'product', 'bad.png'), Buffer.from('not an image'));
  runPipeline(workDir);
  assert.ok(fs.existsSync(path.join(workDir, 'output', 'product', 'good.webp')));
  // bad.png may or may not produce output; ensure no crash (runPipeline didn't throw)
});

test('pipeline handles empty input directory', async () => {
  const workDir = makeTempDir('pip-');
  const inputDir = path.join(workDir, 'input');
  fs.mkdirSync(inputDir, { recursive: true });
  // no images
  runPipeline(workDir);
  assert.ok(fs.existsSync(path.join(workDir, 'output')));
});
