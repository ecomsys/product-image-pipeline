'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ort = require('onnxruntime-node');
const sharp = require('sharp');

const MODEL_REGISTRY = {
  'birefnet-lite-512': {
    filename: 'birefnet-lite-512-ort-basic-webgpu-v2.onnx',
    url:
      'https://github.com/jhomra21/bgcut/releases/download/model-birefnet-lite-512-ort-basic-webgpu-v2/birefnet-lite-512-ort-basic-webgpu-v2.onnx',
    sha256: '4461109672dda07a054892aef076b5fcc5fc40bbc91f51a357a7593c7f45ad9c',
    sizeBytes: 195872736,
    inputSize: 512,
    mean: [0.485, 0.456, 0.406],
    std: [0.229, 0.224, 0.225],
    logits: true,
    license: 'MIT (BiRefNet, derived by bgcut/studioludens)',
  },
};

const sessions = new Map();

function getModelSpec(modelName) {
  const spec = MODEL_REGISTRY[modelName];
  if (!spec) {
    const names = Object.keys(MODEL_REGISTRY).join(', ');
    throw new Error(`Unknown background-removal model "${modelName}". Available: ${names}`);
  }
  return spec;
}

function modelPathFor(modelsDir, modelName) {
  const spec = getModelSpec(modelName);
  return path.resolve(modelsDir, spec.filename);
}

function verifyModelFile(filePath, spec) {
  if (!fs.existsSync(filePath)) return { ok: false, reason: 'missing' };
  const stat = fs.statSync(filePath);
  if (stat.size !== spec.sizeBytes) {
    return { ok: false, reason: `size mismatch: ${stat.size} != ${spec.sizeBytes}` };
  }
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  const digest = hash.digest('hex');
  if (digest !== spec.sha256) {
    return { ok: false, reason: `sha256 mismatch: ${digest} != ${spec.sha256}` };
  }
  return { ok: true, reason: 'ok' };
}

async function downloadModel({ modelsDir, modelName, logger }) {
  const spec = getModelSpec(modelName);
  fs.mkdirSync(modelsDir, { recursive: true });
  const finalPath = path.resolve(modelsDir, spec.filename);
  const tempPath = finalPath + '.download';
  const check = verifyModelFile(finalPath, spec);
  if (check.ok) {
    logger.info(`Model already present and verified: ${finalPath}`);
    return finalPath;
  }
  if (fs.existsSync(finalPath) && !check.ok) {
    logger.warn(`Existing model file is invalid (${check.reason}); re-downloading.`);
    try { fs.unlinkSync(finalPath); } catch (_e) { /* ignore */ }
  }

  logger.info(`Downloading model "${modelName}" (${spec.sizeBytes} bytes) from ${spec.url}`);
  const response = await fetch(spec.url);
  if (!response.ok || !response.body) {
    throw new Error(`Model download failed with HTTP ${response.status}`);
  }

  const fileStream = fs.createWriteStream(tempPath);
  const reader = response.body.getReader();
  let received = 0;
  const total = spec.sizeBytes;
  let lastLog = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    fileStream.write(Buffer.from(value));
    received += value.length;
    const now = Date.now();
    if (now - lastLog > 2000) {
      const pct = Math.min(100, Math.round((received / total) * 100));
      logger.info(`Download progress: ${pct}% (${received}/${total})`);
      lastLog = now;
    }
  }
  await new Promise((resolve, reject) => {
    fileStream.end((err) => (err ? reject(err) : resolve()));
  });

  const postCheck = verifyModelFile(tempPath, spec);
  if (!postCheck.ok) {
    try { fs.unlinkSync(tempPath); } catch (_e) { /* ignore */ }
    throw new Error(`Downloaded model did not match expected artifact: ${postCheck.reason}`);
  }
  fs.renameSync(tempPath, finalPath);
  logger.info(`Model downloaded and verified: ${finalPath}`);
  return finalPath;
}

async function ensureModelFile({ modelsDir, modelName, logger, autoDownload = false }) {
  const spec = getModelSpec(modelName);
  const finalPath = path.resolve(modelsDir, spec.filename);
  const check = verifyModelFile(finalPath, spec);
  if (check.ok) return finalPath;
  if (!autoDownload) {
    throw new Error(
      `AI model file is missing or invalid (${check.reason}).\n` +
        `Expected: ${finalPath}\n` +
        `Run "npm run fetch-model" to download it (one-time, ~187 MB).`
    );
  }
  return downloadModel({ modelsDir, modelName, logger });
}

async function loadSession({ modelsDir, modelName, logger, autoDownload = false }) {
  const cacheKey = `${modelsDir}::${modelName}`;
  if (sessions.has(cacheKey)) return sessions.get(cacheKey);
  const modelPath = await ensureModelFile({ modelsDir, modelName, logger, autoDownload });
  logger.info(`Loading AI model into memory: ${modelName}`);
  const session = await ort.InferenceSession.create(modelPath, {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
  });
  sessions.set(cacheKey, session);
  return session;
}

function disposeSessions() {
  for (const session of sessions.values()) {
    try { session.release(); } catch (_e) { /* ignore */ }
  }
  sessions.clear();
}

/**
 * Preprocess a raw RGBA image into a 512x512 NCHW float32 tensor.
 * Composites over white when the source has transparency.
 */
async function preprocessImage(rgbaBuffer, width, height, spec) {
  const size = spec.inputSize;
  // Composite over white for model input.
  const whiteBg = sharp({
    create: { width, height, channels: 3, background: { r: 255, g: 255, b: 255 } },
  });
  const src = sharp(rgbaBuffer, { raw: { width, height, channels: 4 } });
  const __png = await src.png().toBuffer();
  let compositedRgb;
  try {
    const compositedBuf = await whiteBg
      .composite([{ input: __png, blend: 'over' }])
      .removeAlpha()
      .raw()
      .toBuffer();
    compositedRgb = await sharp(compositedBuf, { raw: { width, height, channels: 3 } })
      .resize(size, size, { fit: 'fill' })
      .removeAlpha()
      .raw()
      .toBuffer();
  } catch (e) {
    throw e;
  }

  const n = size * size;
  const data = new Float32Array(3 * n);
  const { mean, std } = spec;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      data[c * n + i] = (compositedRgb[i * 3 + c] / 255 - mean[c]) / std[c];
    }
  }
  return new ort.Tensor('float32', data, [1, 3, size, size]);
}

/**
 * Convert a 512x512 logits tensor into an 8-bit grayscale mask buffer.
 */
function logitsToMaskBuffer(outputTensor, spec) {
  const size = spec.inputSize;
  const buf = Buffer.alloc(size * size);
  const data = outputTensor.data;
  for (let i = 0; i < size * size; i++) {
    const logit = data[i];
    const alpha = 1 / (1 + Math.exp(-logit));
    buf[i] = Math.round(alpha * 255);
  }
  return buf;
}

async function resizeMaskToOriginal(maskBuf, maskSize, width, height, refineEdges) {
  let pipeline = sharp(maskBuf, { raw: { width: maskSize, height: maskSize, channels: 1 } }).greyscale();
  if (refineEdges) {
    pipeline = pipeline.blur(0.4);
  }
  const resized = await pipeline
    .resize(width, height, { fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer();
  return resized;
}

/**
 * Remove the background from an image.
 * Input: raw RGBA pixels (width, height) + original hasAlpha flag.
 * Output: Buffer (PNG) of the same dimensions with alpha channel.
 */
async function removeBackground({ rgbaBuffer, width, height, hasAlpha, modelsDir, modelName, refineEdges, logger }) {
  const spec = getModelSpec(modelName);
  const session = await loadSession({ modelsDir, modelName, logger, autoDownload: false });

  const tensor = await preprocessImage(rgbaBuffer, width, height, spec);
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  const outputs = await session.run({ [inputName]: tensor });
  const outputTensor = outputs[outputName];
  if (!outputTensor) {
    throw new Error('Model returned no output tensor');
  }

  const maskBuf = logitsToMaskBuffer(outputTensor, spec);
  const resizedMask = await resizeMaskToOriginal(maskBuf, spec.inputSize, width, height, refineEdges);

  // Combine: keep original RGB, set alpha = min(aiMask, originalAlpha).
  const out = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const srcIdx = i * 4;
    const ai = resizedMask[i];
    const origAlpha = hasAlpha ? rgbaBuffer[srcIdx + 3] : 255;
    const finalAlpha = Math.min(ai, origAlpha);
    out[srcIdx] = rgbaBuffer[srcIdx];
    out[srcIdx + 1] = rgbaBuffer[srcIdx + 1];
    out[srcIdx + 2] = rgbaBuffer[srcIdx + 2];
    out[srcIdx + 3] = finalAlpha;
  }

  // Apply a light edge cleanup: zero out very low alpha and nudge high.
  if (refineEdges) {
    for (let i = 0; i < width * height; i++) {
      const a = out[i * 4 + 3];
      if (a < 4) out[i * 4 + 3] = 0;
    }
  }

  return sharp(out, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

module.exports = {
  MODEL_REGISTRY,
  getModelSpec,
  modelPathFor,
  verifyModelFile,
  downloadModel,
  ensureModelFile,
  loadSession,
  disposeSessions,
  removeBackground,
};
