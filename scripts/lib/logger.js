#!/usr/bin/env node
'use strict';

/**
 * Unified logging module for all check scripts
 * Provides consistent formatting and error handling
 */

class Logger {
  constructor(prefix = '[check]', options = {}) {
    this.prefix = prefix;
    this.verbose = options.verbose !== undefined
      ? Boolean(options.verbose)
      : Boolean(process.env.DEBUG && process.env.DEBUG !== '0' && process.env.DEBUG !== 'false');
  }

  /**
   * Log info message
   * @param {string} msg - Message to log
   */
  info(msg) {
    console.log(`${this.prefix} ℹ ${msg}`);
  }

  /**
   * Log success message
   * @param {string} msg - Message to log
   */
  success(msg) {
    console.log(`${this.prefix} ✓ ${msg}`);
  }

  /**
   * Log warning message
   * @param {string} msg - Message to log
   */
  warn(msg) {
    console.warn(`${this.prefix} ⚠ ${msg}`);
  }

  /**
   * Log error message
   * @param {string} msg - Message to log
   */
  error(msg) {
    console.error(`${this.prefix} ✗ ${msg}`);
  }

  /**
   * Log debug message (only if verbose mode)
   * @param {string} msg - Message to log
   */
  debug(msg) {
    if (this.verbose) {
      console.log(`${this.prefix} ⚙ ${msg}`);
    }
  }

  /**
   * Assert condition and throw on failure
   * @param {boolean} ok - Condition to check
   * @param {string} message - Error message
   * @throws {Error} If condition is false
   */
  assert(ok, message) {
    if (!ok) {
      this.error(message);
      throw new Error(message);
    }
  }

  /**
   * Structured error report
   * @param {object} error - Error details
   * @param {string} error.type - Error type (e.g., 'INVALID_JSON')
   * @param {string} error.message - Error message
   * @param {string} error.file - File path
   * @param {string} error.suggestion - Suggestion to fix
   */
  reportError(error) {
    console.error(`${this.prefix} ✗ [${error.type}] ${error.message}`);
    if (error.file) {
      console.error(`  File: ${error.file}`);
    }
    if (error.suggestion) {
      console.error(`  Suggestion: ${error.suggestion}`);
    }
  }

  /**
   * Report multiple errors
   * @param {array} errors - Array of error details
   */
  reportErrors(errors) {
    for (const error of errors) {
      this.reportError(error);
    }
  }

  /**
   * Create child logger with extended prefix
   * @param {string} name - Additional prefix name
   * @returns {Logger} New logger instance
   */
  child(name) {
    return new Logger(`${this.prefix}[${name}]`, { verbose: this.verbose });
  }
}

Logger.create = function create(prefix, options) {
  return new Logger(prefix, options);
};

Logger.installProcessHandlers = function installProcessHandlers(logger, failurePrefix = 'FAIL') {
  const report = error => {
    const message = error && error.message ? error.message : String(error);
    logger.error(failurePrefix + ': ' + message);
  };
  process.once('uncaughtException', error => {
    report(error);
    process.exit(1);
  });
  process.once('unhandledRejection', error => {
    report(error);
    process.exit(1);
  });
};

module.exports = Logger;
