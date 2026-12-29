'use strict';

const sharp = require('sharp');

/**
 * Load an image from disk, apply EXIF orientation, and return raw RGBA pixels.
 * Returns: { width, height, format, hasAlpha, channels, buffer (RGBA raw) }.
 */
async function loadImage(filePath) {
  const input = sharp(filePath, { failOn: 'none' });
  const meta = await input.metadata();
  if (!meta || !meta.width || !meta.height) {
    throw new Error('Cannot read image dimensions');
  }

  // .rotate() with no argument applies the EXIF orientation tag.
  const rotated = sharp(filePath, { failOn: 'none' }).rotate();
  const info = await rotated.metadata();
  const width = info.width;
  const height = info.height;

  const { data, info: rawInfo } = await rotated
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return {
    width,
    height,
    format: meta.format || 'unknown',
    hasAlpha: meta.hasAlpha === true,
    channels: rawInfo.channels,
    buffer: data,
  };
}

/**
 * Build a sharp pipeline from raw RGBA pixels.
 */
function fromRawRgba(buffer, width, height) {
  return sharp(buffer, { raw: { width, height, channels: 4 } });
}

module.exports = { loadImage, fromRawRgba };
