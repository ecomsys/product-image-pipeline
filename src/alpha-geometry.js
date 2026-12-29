'use strict';

const sharp = require('sharp');

/**
 * Compute the bounding box of visible pixels in an RGBA image.
 * threshold: alpha value (0..255) above which a pixel counts as visible.
 * Returns null if the image is fully transparent.
 */
function computeBoundingBox(rgbaBuffer, width, height, threshold) {
  const t = Math.max(0, Math.min(255, threshold));
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let visibleCount = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = rgbaBuffer[(y * width + x) * 4 + 3];
      if (alpha > t) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        visibleCount++;
      }
    }
  }

  if (visibleCount === 0) return null;
  return {
    left: minX,
    top: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    visibleCount,
  };
}

/**
 * Crop an RGBA image to its visible bounding box plus transparent padding.
 * Returns a PNG buffer. If fully transparent, returns null.
 */
async function trimTransparent({ imageBuffer, threshold, padding }) {
  const meta = await sharp(imageBuffer).metadata();
  const width = meta.width;
  const height = meta.height;
  const { data } = await sharp(imageBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const bbox = computeBoundingBox(data, width, height, threshold);
  if (!bbox) return null;

  const cropped = await sharp(imageBuffer)
    .extract({ left: bbox.left, top: bbox.top, width: bbox.width, height: bbox.height })
    .png()
    .toBuffer();

  if (padding > 0) {
    const extended = await sharp(cropped)
      .extend({
        top: padding,
        bottom: padding,
        left: padding,
        right: padding,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .png()
      .toBuffer();
    return { buffer: extended, bbox };
  }
  return { buffer: cropped, bbox };
}

/**
 * Calculate a uniform scale factor. Never scale up. Keep 5% top/bottom margins.
 */
function computeScale({ bboxWidth, bboxHeight, canvasWidth, canvasHeight, trimPadding }) {
  const pad = trimPadding || 0;
  const trimmedWidth = bboxWidth + 2 * pad;
  const trimmedHeight = bboxHeight + 2 * pad;
  const marginY = Math.max(1, Math.round((canvasHeight || 0) * 0.05));
  const availHeight = Math.max(1, (canvasHeight || 1) - 2 * marginY);
  const availWidth = Math.max(1, canvasWidth || 1);

  let scale = Math.min(1, availHeight / trimmedHeight, availWidth / trimmedWidth);
  if (!Number.isFinite(scale) || scale <= 0) scale = 1;
  return scale;
}

function computePlacement({ canvasWidth, canvasHeight, objectWidth, objectHeight, alignmentHorizontal, alignmentVertical, margin }) {
  let x;
  if (alignmentHorizontal === 'left') x = margin;
  else if (alignmentHorizontal === 'right') x = canvasWidth - objectWidth - margin;
  else x = Math.round((canvasWidth - objectWidth) / 2);

  let y;
  if (alignmentVertical === 'top') y = margin;
  else if (alignmentVertical === 'bottom') y = canvasHeight - objectHeight - margin;
  else y = Math.round((canvasHeight - objectHeight) / 2);

  return { x, y };
}

module.exports = {
  computeBoundingBox,
  trimTransparent,
  computeScale,
  computePlacement,
};
