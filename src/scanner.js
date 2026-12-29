'use strict';

const fs = require('fs');
const path = require('path');

// Service folders that must never be scanned, even if they appear inside input.
const EXCLUDED_DIR_NAMES = new Set(['output', 'tmp', 'models', 'logs', 'node_modules', '.git']);

/**
 * Scan the input directory for image files.
 * The output directory and other service folders are always excluded.
 */
function scanInputFiles({ inputDir, outputDir, extensions, recursive = true, excludedDirs = [] }) {
  const absoluteInput = path.resolve(inputDir);
  const absoluteOutput = path.resolve(outputDir);
  const allowed = new Set(extensions.map((ext) => ext.toLowerCase()));
  const files = [];

  const excludedPaths = new Set([absoluteOutput]);
  for (const dir of excludedDirs) {
    if (typeof dir === 'string' && dir.trim() !== '') {
      excludedPaths.add(path.resolve(dir));
    }
  }

  if (!fs.existsSync(absoluteInput)) {
    return { inputExists: false, files };
  }

  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_err) {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const resolved = path.resolve(fullPath);

      if (entry.isDirectory()) {
        if (EXCLUDED_DIR_NAMES.has(entry.name.toLowerCase())) continue;
        if (excludedPaths.has(resolved)) continue;
        if (recursive) walk(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (allowed.has(ext)) files.push(fullPath);
      }
    }
  }

  walk(absoluteInput);
  return { inputExists: true, files };
}

/**
 * Build the output path for a given input file.
 * The relative subfolder structure is always kept.
 */
function buildOutputPath({ inputFile, inputDir, outputDir, outputFormat, category }) {
  const relative = path.relative(path.resolve(inputDir), path.resolve(inputFile));
  const parsed = path.parse(relative);
  const ext = outputFormat.startsWith('.') ? outputFormat.slice(1) : outputFormat;
  const dir = category ? path.join(parsed.dir, category) : parsed.dir;
  return path.join(path.resolve(outputDir), dir, `${parsed.name}.${ext}`);
}

function getCategoryFromRelative(relativePath) {
  const segments = String(relativePath).split(path.sep);
  for (const segment of segments) {
    if (segment === 'product' || segment === 'info') return segment;
  }
  return null;
}

module.exports = { scanInputFiles, buildOutputPath, getCategoryFromRelative };
