'use strict';

const fs = require('fs');
const path = require('path');
const { loadConfig } = require('./config');
const { scanInputFiles, buildOutputPath } = require('./scanner');
const { loadImage } = require('./image-loader');
const { removeBackground } = require('./background-remover');
const { normalizeToCanvas, normalizeContentImage } = require('./image-transform');
const { exportWebp } = require('./exporter');
const { getCategoryFromRelative } = require('./scanner');
const { Logger } = require('./logger');

function parseArgs(argv) {
  const args = { config: 'config.yaml', dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run' || a === '-n') args.dryRun = true;
    else if (a === '--config' && argv[i + 1]) {
      args.config = argv[++i];
    } else if (a.startsWith('--config=')) {
      args.config = a.slice('--config='.length);
    }
  }
  return args;
}

function formatMs(ms) {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

const METADATA_FILES = ['description.html', 'images.json', 'product.json'];

function getProductDirs(file, inputDir, outputDir) {
  const absoluteInput = path.resolve(inputDir);
  const absoluteFile = path.resolve(file);
  const relative = path.relative(absoluteInput, absoluteFile);
  const segments = relative.split(path.sep);
  const idx = segments.findIndex((s) => s === 'product' || s === 'info');
  const prefix = idx > 0 ? segments.slice(0, idx) : [];
  return {
    srcDir: path.join(absoluteInput, ...prefix),
    destDir: path.join(path.resolve(outputDir), ...prefix),
  };
}

function copyMetadataFiles({ srcDir, destDir, overwrite, skipExisting, logger }) {
  try {
    fs.mkdirSync(destDir, { recursive: true });
  } catch (_err) {
    // Directory creation must not crash the pipeline.
  }
  for (const name of METADATA_FILES) {
    const src = path.join(srcDir, name);
    const dest = path.join(destDir, name);
    if (!fs.existsSync(src)) {
      if (logger && typeof logger.warn === 'function') {
        logger.warn(`SKIP (missing metadata): ${src}`);
      }
      continue;
    }
    if (fs.existsSync(dest) && !overwrite) {
      if (logger && typeof logger.info === 'function') {
        logger.info(`SKIP (exists): ${src} -> ${dest}`);
      }
      continue;
    }
    try {
      fs.copyFileSync(src, dest);
      if (logger && typeof logger.info === 'function') {
        logger.info(`COPIED: ${src} -> ${dest}`);
      }
    } catch (err) {
      if (logger && typeof logger.warn === 'function') {
        logger.warn(`FAIL (metadata copy): ${src} -> ${dest}: ${err && err.message ? err.message : err}`);
      }
    }
  }
}

async function processOne({ file, sourceFile, category, outputPath: providedOutputPath, config, logger, stats }) {
  const inputDir = config.paths.input;
  const outputDir = config.paths.output;
  const outputFormat = config.export.format;
  const source = sourceFile || file;
  const outputPath = providedOutputPath || buildOutputPath({ inputFile: source, inputDir, outputDir, outputFormat });
  const cat = category || 'product';
  const removeBackgroundEnabled = (config.processing && config.processing[cat] && config.processing[cat].remove_background) !== false
    && config.background_removal.enabled;

  const { srcDir: productInputDir, destDir: productOutputDir } = getProductDirs(source, config.paths.input, config.paths.output);
  copyMetadataFiles({
    srcDir: productInputDir,
    destDir: productOutputDir,
    overwrite: config.execution.overwrite,
    skipExisting: config.execution.skip_existing,
    logger,
  });

  if (config.execution.skip_existing && fs.existsSync(outputPath) && !config.execution.overwrite) {
    logger.info(`SKIP (exists): ${file} -> ${outputPath}`);
    stats.skipped++;
    return;
  }

  if (fs.existsSync(outputPath) && !config.execution.overwrite) {
    logger.warn(`Output exists, skipping (overwrite=false): ${outputPath}`);
    stats.skipped++;
    return;
  }

  const started = Date.now();
  logger.info(`START: ${file} [${cat}]`);

  // Stage 1: load.
  const loaded = await loadImage(file);
  logger.info(`  loaded ${loaded.width}x${loaded.height} format=${loaded.format} alpha=${loaded.hasAlpha}`);

  const sharp = require('sharp');
  const loadedPng = await sharp(loaded.buffer, { raw: { width: loaded.width, height: loaded.height, channels: 4 } }).png().toBuffer();

  if (cat === 'product' && removeBackgroundEnabled) {
    // Stage 2: background removal.
    const bgBuffer = await removeBackground({
      rgbaBuffer: loaded.buffer,
      width: loaded.width,
      height: loaded.height,
      hasAlpha: loaded.hasAlpha,
      modelsDir: path.resolve(config.paths.models),
      modelName: config.background_removal.model,
      refineEdges: config.background_removal.refine_edges,
      logger,
    });

    // Stage 3+4+5+6: geometry + canvas.
    const normalized = await normalizeToCanvas({
      imageBuffer: bgBuffer,
      geometry: config.geometry,
      alphaThreshold: config.background_removal.alpha_threshold,
    });

    await exportWebp({
      rawBuffer: normalized.buffer,
      width: normalized.width,
      height: normalized.height,
      outputPath,
      quality: config.export.quality,
      lossless: config.export.lossless,
      preserveAlpha: config.export.preserve_alpha,
    });

    const elapsed = Date.now() - started;
    logger.info(
      `  OK: ${path.basename(file)} -> ${path.basename(outputPath)} (${formatMs(elapsed)}, bbox=${normalized.bbox.width}x${normalized.bbox.height}, scale=${normalized.scale.toFixed(3)})`
    );
  } else {
    const normalized = await normalizeContentImage({
      imageBuffer: loadedPng,
      geometry: config.geometry,
    });

    await exportWebp({
      rawBuffer: normalized.buffer,
      width: normalized.width,
      height: normalized.height,
      outputPath,
      quality: config.export.quality,
      lossless: config.export.lossless,
      preserveAlpha: config.export.preserve_alpha,
    });

    const elapsed = Date.now() - started;
    logger.info(
      `  OK: ${path.basename(file)} -> ${path.basename(outputPath)} (${formatMs(elapsed)}, content, scale=${normalized.scale.toFixed(3)})`
    );
  }
  stats.ok++;
}

async function runPool(tasks, concurrency, fn) {
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
    while (true) {
      const i = index++;
      if (i >= tasks.length) break;
      await fn(tasks[i], i);
    }
  });
  await Promise.all(workers);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { config, configPath } = loadConfig(args.config);
  if (args.dryRun) config.execution.dry_run = true;

  // Remove obsolete classifier-only CLI flags.
  if (args.classifyDry || args.classify) {
    console.error('Classification commands are no longer supported. Use manual product/info folders.');
    process.exit(1);
  }

  const logDir = path.resolve(config.paths.logs);
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, 'pipeline.log');
  const logger = new Logger(logFile);

  logger.info('=== Product Image Pipeline ===');
  logger.info(`Config: ${configPath}`);
  logger.info(`Model: ${config.background_removal.enabled ? config.background_removal.model : 'disabled'}`);
  logger.info(`Geometry: maxCanvas=${config.geometry.canvas_width}x${config.geometry.canvas_height}, top/bottom margin=5%, trimPadding=${config.geometry.trim_padding}`);
  logger.info(`Execution: concurrency=${config.execution.concurrency}, overwrite=${config.execution.overwrite}, skip_existing=${config.execution.skip_existing}, dry_run=${config.execution.dry_run}`);

  const inputDir = path.resolve(config.paths.input);
  const outputDir = path.resolve(config.paths.output);
  const { inputExists, files } = scanInputFiles({
    inputDir: config.paths.input,
    outputDir: config.paths.output,
    extensions: config.files.extensions,
    recursive: config.files.recursive,
    excludedDirs: [config.paths.models, config.paths.logs, config.paths.output],
  });

  if (!inputExists) {
    logger.warn(`Input directory does not exist: ${inputDir}. Creating it.`);
    fs.mkdirSync(inputDir, { recursive: true });
  }

  // Separate recognized category files from files that need a warning.
  const recognized = [];
  let productCount = 0;
  let infoCount = 0;
  for (const file of files) {
    const relative = path.relative(inputDir, path.resolve(file));
    const category = getCategoryFromRelative(relative);
    if (!category) {
      logger.warn(`SKIP (no product/info category folder): ${file}`);
      continue;
    }
    if (category === 'product') productCount++;
    else infoCount++;
    recognized.push({ file, category });
  }

  logger.info(`Found ${files.length} image(s) in ${inputDir}`);
  logger.info(`Product images: ${productCount}; info images: ${infoCount}`);

  if (recognized.length === 0) {
    logger.info('Nothing to process.');
    process.exitCode = 0;
    return;
  }

  const stats = { total: recognized.length, ok: 0, skipped: 0, errors: 0 };
  const startedAt = Date.now();

  if (args.dryRun || config.execution.dry_run) {
    for (const item of recognized) {
      const outputPath = buildOutputPath({
        inputFile: item.file,
        inputDir: config.paths.input,
        outputDir: config.paths.output,
        outputFormat: config.export.format,
      });
      logger.info(`DRY-RUN: would process ${item.file} -> ${outputPath} [${item.category}]`);
    }
    process.exitCode = 0;
    return;
  }

  await runPool(recognized, config.execution.concurrency, async (item) => {
    try {
      await processOne({
        file: item.file,
        category: item.category,
        config,
        logger,
        stats,
      });
    } catch (err) {
      stats.errors++;
      const msg = err && err.message ? err.message : String(err);
      logger.error(`FAIL: ${item.file} -> ${msg}`);
      if (config.execution.stop_on_error) throw err;
    }
  });

  const elapsed = Date.now() - startedAt;
  logger.info('=== Summary ===');
  logger.info(`Total found: ${stats.total}`);
  logger.info(`Successfully processed: ${stats.ok}`);
  logger.info(`Skipped: ${stats.skipped}`);
  logger.info(`Errors: ${stats.errors}`);
  logger.info(`Elapsed: ${formatMs(elapsed)}`);

  process.exitCode = stats.errors > 0 && config.execution.stop_on_error ? 1 : 0;
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Fatal error:', err && err.message ? err.message : err);
    process.exit(1);
  });
} else {
  module.exports = {
    processOne,
    parseArgs,
    getProductDirs,
    copyMetadataFiles,
    METADATA_FILES,
    copyProductFiles: copyMetadataFiles,
    copyProductMetadata: copyMetadataFiles,
    copyAuxiliaryFiles: copyMetadataFiles,
  };
}
