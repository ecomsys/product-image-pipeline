'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const DEFAULTS = {
  paths: {
    input: './input',
    output: './output',
    models: './models',
    logs: './logs',
  },
  files: {
    extensions: ['.jpg', '.jpeg', '.png', '.webp', '.tiff', '.tif'],
    recursive: true,
  },
  processing: {
    product: { remove_background: true, normalize_visible_object: true, target_visible_height_ratio: 0.8 },
    info: { remove_background: false, preserve_composition: true },
  },
  background_removal: {
    enabled: true,
    model: 'birefnet-lite-512',
    alpha_threshold: 8,
    refine_edges: true,
  },
  geometry: {
    trim_transparent: true,
    trim_padding: 20,
    target_visible_height: 900,
    canvas_width: 1000,
    canvas_height: 1000,
    alignment_horizontal: 'center',
    alignment_vertical: 'center',
    preserve_aspect_ratio: true,
    extra_margin: 0,
  },
  export: {
    format: 'webp',
    quality: 95,
    lossless: false,
    preserve_alpha: true,
  },
  execution: {
    concurrency: 1,
    overwrite: false,
    skip_existing: true,
    stop_on_error: false,
    dry_run: false,
  },
};

const ALIGN_H = new Set(['left', 'center', 'right']);
const ALIGN_V = new Set(['top', 'center', 'bottom']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function mergeDeep(base, override) {
  const result = { ...base };
  if (!isPlainObject(override)) return result;
  for (const key of Object.keys(override)) {
    const value = override[key];
    if (isPlainObject(value) && isPlainObject(base[key])) {
      result[key] = mergeDeep(base[key], value);
    } else if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

function requireNumber(value, name, { min = -Infinity, integer = false } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || (integer && !Number.isInteger(value))) {
    throw new Error(`Invalid config value "${name}": expected ${integer ? 'an integer' : 'a number'} >= ${min}, got ${JSON.stringify(value)}`);
  }
}

function validateConfig(config) {
  const { paths, files, background_removal: bg, geometry: geo, export: exp, execution: ex } = config;

  for (const key of ['input', 'output', 'models', 'logs']) {
    if (typeof paths[key] !== 'string' || paths[key].trim() === '') {
      throw new Error(`Invalid config value "paths.${key}": expected a non-empty string`);
    }
  }
  if (!Array.isArray(files.extensions) || files.extensions.length === 0) {
    throw new Error('Invalid config value "files.extensions": expected a non-empty list');
  }
  files.extensions = files.extensions.map((ext) => String(ext).toLowerCase());

  if (typeof bg.enabled !== 'boolean') throw new Error('Invalid config value "background_removal.enabled": expected true or false');
  if (typeof bg.model !== 'string' || bg.model.trim() === '') throw new Error('Invalid config value "background_removal.model": expected a model name');
  requireNumber(bg.alpha_threshold, 'background_removal.alpha_threshold', { min: 0, integer: true });
  if (bg.alpha_threshold > 255) throw new Error('Invalid config value "background_removal.alpha_threshold": expected 0..255');
  if (typeof bg.refine_edges !== 'boolean') throw new Error('Invalid config value "background_removal.refine_edges": expected true or false');

  if (typeof geo.trim_transparent !== 'boolean') throw new Error('Invalid config value "geometry.trim_transparent": expected true or false');
  requireNumber(geo.trim_padding, 'geometry.trim_padding', { min: 0, integer: true });
  requireNumber(geo.target_visible_height, 'geometry.target_visible_height', { min: 1, integer: true });
  requireNumber(geo.canvas_width, 'geometry.canvas_width', { min: 1, integer: true });
  requireNumber(geo.canvas_height, 'geometry.canvas_height', { min: 1, integer: true });
  requireNumber(geo.extra_margin, 'geometry.extra_margin', { min: 0, integer: true });
  if (!ALIGN_H.has(geo.alignment_horizontal)) {
    throw new Error('Invalid config value "geometry.alignment_horizontal": expected left, center or right');
  }
  if (!ALIGN_V.has(geo.alignment_vertical)) {
    throw new Error('Invalid config value "geometry.alignment_vertical": expected top, center or bottom');
  }
  if (typeof geo.preserve_aspect_ratio !== 'boolean') throw new Error('Invalid config value "geometry.preserve_aspect_ratio": expected true or false');
  if (geo.preserve_aspect_ratio === false) {
    throw new Error('Invalid config value "geometry.preserve_aspect_ratio": aspect ratio must be preserved (set true)');
  }

  if (String(exp.format).toLowerCase() !== 'webp') {
    throw new Error('Invalid config value "export.format": only "webp" is supported');
  }
  requireNumber(exp.quality, 'export.quality', { min: 1, integer: true });
  if (exp.quality > 100) throw new Error('Invalid config value "export.quality": expected 1..100');
  if (typeof exp.lossless !== 'boolean') throw new Error('Invalid config value "export.lossless": expected true or false');
  if (typeof exp.preserve_alpha !== 'boolean') throw new Error('Invalid config value "export.preserve_alpha": expected true or false');

  for (const key of ['product', 'info']) {
    if (!isPlainObject(config.processing[key])) throw new Error(`Invalid config value "processing.${key}": expected an object`);
  }
  for (const key of ['product', 'info']) {
    const p = config.processing[key];
    if (typeof p.remove_background !== 'boolean') throw new Error(`Invalid config value "processing.${key}.remove_background": expected true or false`);
  }

  requireNumber(ex.concurrency, 'execution.concurrency', { min: 1, integer: true });
  if (ex.concurrency > 8) throw new Error('Invalid config value "execution.concurrency": expected 1..8');
  for (const key of ['overwrite', 'skip_existing', 'stop_on_error', 'dry_run']) {
    if (typeof ex[key] !== 'boolean') throw new Error(`Invalid config value "execution.${key}": expected true or false`);
  }
  if (ex.overwrite && ex.skip_existing) {
    throw new Error('Invalid config: "execution.overwrite" and "execution.skip_existing" cannot both be true');
  }
}

function loadConfig(configPath) {
  const absolutePath = path.resolve(configPath || 'config.yaml');
  if (!fs.existsSync(absolutePath)) {
    throw new Error(`Config file not found: ${absolutePath}`);
  }
  let parsed;
  try {
    parsed = yaml.load(fs.readFileSync(absolutePath, 'utf8'));
  } catch (err) {
    throw new Error(`Cannot parse config file ${absolutePath}: ${err.message}`);
  }
  const config = mergeDeep(DEFAULTS, parsed || {});
  validateConfig(config);
  return { config, configPath: absolutePath };
}

module.exports = { DEFAULTS, loadConfig, validateConfig };
