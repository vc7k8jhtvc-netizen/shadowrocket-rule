#!/usr/bin/env node
'use strict';

const fs = require('fs');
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
const transactionalFiles = [
  'package.json',
  'Shadowrocket_Routing.conf',
  'Clash_Verge_Rev_Script.js',
  'README.md'
];

const snapshots = new Map();
for (const relative of transactionalFiles) {
  const fullPath = path.join(root, relative);
  snapshots.set(fullPath, fs.existsSync(fullPath) ? fs.readFileSync(fullPath) : null);
}

let currentLabel = 'initialization';
try {
  for (const [label, script] of tasks) {
    currentLabel = label;
    const result = spawnSync(process.execPath, [path.join(root, script)], { cwd: root, stdio: 'inherit' });
    if (result.error) throw new Error(label + ' failed to start: ' + result.error.message);
    if (result.status !== 0) throw new Error(label + ' failed with exit code ' + result.status);
  }
  logger.success('core generated files synchronized (version, AI rules, proxy groups, routing pipeline); run `npm run sync:rules` separately for Shadowrocket rule lists');
} catch (error) {
  let restored = 0;
  for (const [fullPath, snapshot] of snapshots) {
    if (snapshot === null) {
      if (fs.existsSync(fullPath)) fs.rmSync(fullPath, { force: true });
      continue;
    }
    const current = fs.existsSync(fullPath) ? fs.readFileSync(fullPath) : null;
    if (current === null || !current.equals(snapshot)) {
      fs.writeFileSync(fullPath, snapshot);
      restored++;
    }
  }
  logger.error('FAIL: ' + currentLabel + ': ' + error.message + ' (rolled back ' + restored + ' file(s))');
  process.exitCode = 1;
}
