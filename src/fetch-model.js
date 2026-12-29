'use strict';

const fs = require('fs');
const path = require('path');
const { loadConfig } = require('./config');
const { downloadModel, getModelSpec } = require('./background-remover');
const { Logger } = require('./logger');

async function main() {
  const args = process.argv.slice(2);
  let configPath = 'config.yaml';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--config' && args[i + 1]) configPath = args[++i];
  }
  const { config } = loadConfig(configPath);
  const modelsDir = path.resolve(config.paths.models);
  fs.mkdirSync(modelsDir, { recursive: true });
  const logDir = path.resolve(config.paths.logs);
  fs.mkdirSync(logDir, { recursive: true });
  const logger = new Logger(path.join(logDir, 'fetch-model.log'));

  const modelName = config.background_removal.model;
  const spec = getModelSpec(modelName);
  logger.info(`Model: ${modelName}`);
  logger.info(`License: ${spec.license}`);
  logger.info(`Target directory: ${modelsDir}`);
  logger.info(`Expected size: ${spec.sizeBytes} bytes`);
  logger.info(`Expected sha256: ${spec.sha256}`);

  const filePath = await downloadModel({ modelsDir, modelName, logger });
  logger.info(`Model ready: ${filePath}`);
}

main().catch((err) => {
  console.error('Fatal error:', err && err.message ? err.message : err);
  process.exit(1);
});
