'use strict';

const sharp = require('sharp');
const { computeBoundingBox, trimTransparent, computeScale, computePlacement } = require('./alpha-geometry');

/**
 * Normalize an RGBA image onto a fixed transparent canvas.
 * Returns a Buffer of raw RGBA pixels (canvasWidth x canvasHeight).
 */
function outputCanvasSize(srcWidth, srcHeight, maxSize) {
  const max = Math.max(1, Math.min(1000, maxSize || 1000));
  const scale = Math.min(1, max / srcWidth, max / srcHeight);
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

async function normalizeToCanvas({ imageBuffer, geometry, alphaThreshold }) {
  const meta = await sharp(imageBuffer).metadata();
  const srcWidth = meta.width;
  const srcHeight = meta.height;
  const { data } = await sharp(imageBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  const bbox = computeBoundingBox(data, srcWidth, srcHeight, alphaThreshold);
  if (!bbox) {
    throw new Error('FULLY_TRANSPARENT');
  }

  const trimPadding = geometry.trim_transparent ? geometry.trim_padding : 0;

  // Trim to bbox (+ transparent padding).
  let workingBuffer = imageBuffer;
  if (geometry.trim_transparent) {
    const trimmed = await trimTransparent({ imageBuffer, threshold: alphaThreshold, padding: trimPadding });
    if (!trimmed) throw new Error('FULLY_TRANSPARENT');
    workingBuffer = trimmed.buffer;
  }

  const trimmedMeta = await sharp(workingBuffer).metadata();
  const trimmedW = trimmedMeta.width;
  const trimmedH = trimmedMeta.height;

  const maxSize = Math.min(geometry.canvas_width || 1000, geometry.canvas_height || 1000, 1000);
  const canvasSize = outputCanvasSize(srcWidth, srcHeight, maxSize);
  const canvasWidth = canvasSize.width;
  const canvasHeight = canvasSize.height;

  // Top and bottom margins are 5% of the actual canvas height.
  const marginY = Math.max(1, Math.round(canvasHeight * 0.05));
  const availableHeight = Math.max(1, canvasHeight - 2 * marginY);
  const availableWidth = canvasWidth;

  // Scale only down, never up. Preserve proportions.
  let scale = Math.min(1, availableHeight / trimmedH, availableWidth / trimmedW);
  if (!Number.isFinite(scale) || scale <= 0) scale = 1;

  const scaledW = Math.max(1, Math.round(trimmedW * scale));
  const scaledH = Math.max(1, Math.round(trimmedH * scale));

  const scaledBuffer = await sharp(workingBuffer)
    .resize(scaledW, scaledH, { fit: 'fill', kernel: 'lanczos3' })
    .png()
    .toBuffer();

  const x = Math.round((canvasWidth - scaledW) / 2);
  const y = marginY + Math.round((availableHeight - scaledH) / 2);

  const canvas = sharp({
    create: {
      width: canvasWidth,
      height: canvasHeight,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  });

  const finalBuffer = await canvas
    .composite([{ input: scaledBuffer, left: Math.max(0, x), top: Math.max(0, y) }])
    .raw()
    .toBuffer();

  return {
    buffer: finalBuffer,
    width: canvasWidth,
    height: canvasHeight,
    bbox,
    scale,
    scaledWidth: scaledW,
    scaledHeight: scaledH,
    placement: { x, y },
    margins: { top: marginY, bottom: marginY },
  };
}

async function normalizeContentImage({ imageBuffer, geometry }) {
  const meta = await sharp(imageBuffer).metadata();
  const width = meta.width;
  const height = meta.height;
  const maxW = geometry.canvas_width;
  const maxH = geometry.canvas_height;

  let scale = 1;
  if (width > maxW || height > maxH) {
    scale = Math.min(maxW / width, maxH / height);
  }
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));

  const { data, info } = await sharp(imageBuffer)
    .resize(outW, outH, { fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return { buffer: data, width: info.width, height: info.height, scale };
}

async function normalizeInfoImage(options) {
  return normalizeContentImage(options);
}

module.exports = { normalizeToCanvas, normalizeContentImage, normalizeInfoImage, outputCanvasSize };
