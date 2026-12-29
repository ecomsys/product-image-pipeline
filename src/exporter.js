'use strict';

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

async function exportWebp({ rawBuffer, width, height, outputPath, quality, lossless, preserveAlpha }) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  let pipeline = sharp(rawBuffer, { raw: { width, height, channels: 4 } });
  if (!preserveAlpha) {
    pipeline = pipeline.flatten({ background: { r: 255, g: 255, b: 255 } });
  }
  await pipeline
    .webp({
      quality: lossless ? 100 : quality,
      lossless,
      alphaQuality: 100,
      effort: 4,
    })
    .toFile(outputPath);
}

module.exports = { exportWebp };
