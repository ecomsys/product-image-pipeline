'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { scanInputFiles, buildOutputPath } = require('../src/scanner');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('scanInputFiles finds images recursively at any depth', () => {
  const root = makeTempDir('scan-');
  const input = path.join(root, 'input');
  const output = path.join(root, 'output');
  fs.mkdirSync(path.join(input, 'Product_1', 'nested', 'deep'), { recursive: true });
  fs.writeFileSync(path.join(input, 'Product_1', 'a.jpg'), '');
  fs.writeFileSync(path.join(input, 'Product_1', 'nested', 'b.png'), '');
  fs.writeFileSync(path.join(input, 'Product_1', 'nested', 'deep', 'c.jpeg'), '');
  fs.writeFileSync(path.join(input, 'top.webp'), '');

  const { inputExists, files } = scanInputFiles({
    inputDir: input,
    outputDir: output,
    extensions: ['.jpg', '.png', '.jpeg', '.webp'],
    recursive: true,
  });
  assert.equal(inputExists, true);
  assert.equal(files.length, 4);
});

test('scanInputFiles ignores unsupported files and empty folders', () => {
  const root = makeTempDir('scan-');
  const input = path.join(root, 'input');
  const output = path.join(root, 'output');
  fs.mkdirSync(path.join(input, 'empty'), { recursive: true });
  fs.mkdirSync(path.join(input, 'Product_2'), { recursive: true });
  fs.writeFileSync(path.join(input, 'Product_2', 'image.jpg'), '');
  fs.writeFileSync(path.join(input, 'Product_2', 'notes.txt'), '');
  fs.writeFileSync(path.join(input, 'Product_2', 'readme.md'), '');

  const { files } = scanInputFiles({
    inputDir: input,
    outputDir: output,
    extensions: ['.jpg', '.png'],
    recursive: true,
  });
  assert.equal(files.length, 1);
  assert.ok(files[0].endsWith('image.jpg'));
});

test('scanInputFiles does not scan output or service folders', () => {
  const root = makeTempDir('scan-');
  const input = path.join(root, 'input');
  const output = path.join(input, 'output');
  fs.mkdirSync(path.join(input, 'Product_3'), { recursive: true });
  fs.mkdirSync(output, { recursive: true });
  fs.mkdirSync(path.join(input, 'models'), { recursive: true });
  fs.mkdirSync(path.join(input, 'logs'), { recursive: true });
  fs.writeFileSync(path.join(input, 'Product_3', 'image.jpg'), '');
  fs.writeFileSync(path.join(output, 'old.webp'), '');
  fs.writeFileSync(path.join(input, 'models', 'm.jpg'), '');
  fs.writeFileSync(path.join(input, 'logs', 'l.jpg'), '');

  const { files } = scanInputFiles({
    inputDir: input,
    outputDir: output,
    extensions: ['.jpg', '.webp'],
    recursive: true,
  });
  assert.equal(files.length, 1);
  assert.ok(files[0].includes('Product_3'));
});

test('scanInputFiles non-recursive mode scans only top level', () => {
  const root = makeTempDir('scan-');
  const input = path.join(root, 'input');
  const output = path.join(root, 'output');
  fs.mkdirSync(path.join(input, 'Product_4'), { recursive: true });
  fs.writeFileSync(path.join(input, 'top.jpg'), '');
  fs.writeFileSync(path.join(input, 'Product_4', 'nested.jpg'), '');

  const { files } = scanInputFiles({
    inputDir: input,
    outputDir: output,
    extensions: ['.jpg'],
    recursive: false,
  });
  assert.equal(files.length, 1);
  assert.ok(files[0].endsWith('top.jpg'));
});

test('buildOutputPath preserves relative folder structure', () => {
  const input = '/tmp/in';
  const output = '/tmp/out';
  const result = buildOutputPath({
    inputFile: '/tmp/in/Product_1/image_1.jpg',
    inputDir: input,
    outputDir: output,
    outputFormat: 'webp',
  });
  assert.equal(result, path.join(output, 'Product_1', 'image_1.webp'));
});

test('buildOutputPath keeps same names in different folders distinct', () => {
  const input = '/tmp/in';
  const output = '/tmp/out';
  const a = buildOutputPath({
    inputFile: '/tmp/in/Product_1/image_1.jpg',
    inputDir: input,
    outputDir: output,
    outputFormat: 'webp',
  });
  const b = buildOutputPath({
    inputFile: '/tmp/in/Product_2/image_1.jpg',
    inputDir: input,
    outputDir: output,
    outputFormat: 'webp',
  });
  assert.notEqual(a, b);
  assert.ok(a.includes('Product_1'));
  assert.ok(b.includes('Product_2'));
});

test('buildOutputPath accepts outputFormat with leading dot', () => {
  const result = buildOutputPath({
    inputFile: '/tmp/in/x.png',
    inputDir: '/tmp/in',
    outputDir: '/tmp/out',
    outputFormat: '.webp',
  });
  assert.equal(result, path.join('/tmp/out', 'x.webp'));
});

test('scanInputFiles returns inputExists false for missing input', () => {
  const root = makeTempDir('scan-');
  const { inputExists, files } = scanInputFiles({
    inputDir: path.join(root, 'nope'),
    outputDir: path.join(root, 'output'),
    extensions: ['.jpg'],
    recursive: true,
  });
  assert.equal(inputExists, false);
  assert.deepEqual(files, []);
});
