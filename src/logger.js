'use strict';

const fs = require('fs');
const path = require('path');

class Logger {
  constructor(logFilePath) {
    this.logFilePath = logFilePath || null;
    if (this.logFilePath) {
      fs.mkdirSync(path.dirname(this.logFilePath), { recursive: true });
    }
  }

  _write(level, message) {
    const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${message}`;
    const stream = level === 'error' || level === 'warn' ? process.stderr : process.stdout;
    stream.write(line + '\n');
    if (this.logFilePath) {
      try {
        fs.appendFileSync(this.logFilePath, line + '\n');
      } catch (_err) {
        // Logging must never crash the pipeline.
      }
    }
  }

  info(message) {
    this._write('info', message);
  }

  warn(message) {
    this._write('warn', message);
  }

  error(message) {
    this._write('error', message);
  }
}

module.exports = { Logger };
