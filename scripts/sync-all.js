#!/usr/bin/env node
'use strict';

const path = require('path');
const { spawnSync } = require('child_process');
const Logger = require('./lib/logger');

const root = path.resolve(__dirname, '..');
const logger = new Logger('[sync-all]');
const tasks = [
  ['version metadata', 'scripts/sync-version.js'],
  ['AI rules', 'scripts/sync-ai-rules.js'],
  ['proxy groups', 'scripts/sync-proxy-groups.js'],
  ['routing pipeline', 'scripts/sync-routing-pipeline.js']
];

try {
  for (const [label, script] of tasks) {
    const result = spawnSync(process.execPath, [path.join(root, script)], { cwd: root, stdio: 'inherit' });
    if (result.error) throw new Error(label + ' failed to start: ' + result.error.message);
    if (result.status !== 0) throw new Error(label + ' failed with exit code ' + result.status);
  }
  logger.success('all generated files synchronized');
} catch (error) {
  logger.error('FAIL: ' + error.message);
  process.exitCode = 1;
}
