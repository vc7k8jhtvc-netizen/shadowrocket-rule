#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const Logger = require('./lib/logger');
const { loadProjectConfig, packageVersion } = require('./lib/project-config');

const root = path.resolve(__dirname, '..');
const logger = new Logger('[sync-version]');

const config = loadProjectConfig(root);
const version = config.scriptVersion;
const packageSemver = packageVersion(version);

const targets = [
  {
    file: 'package.json',
    label: 'package.json version',
    pattern: /("version"\s*:\s*")[^"]+(")/,
    replacement: (_, before, after) => before + packageSemver + after
  },
  {
    file: 'Shadowrocket_Routing.conf',
    label: 'Shadowrocket routing header',
    pattern: /^# 版本：v\d+\.\d+\.\d+$/m,
    replacement: () => '# 版本：' + version
  },
  {
    file: 'Clash_Verge_Rev_Script.js',
    label: 'Clash script header',
    pattern: /^ \* 版本：v\d+\.\d+\.\d+$/m,
    replacement: () => ' * 版本：' + version
  },
  {
    file: 'Clash_Verge_Rev_Script.js',
    label: 'Clash runtime version',
    pattern: /const scriptVersion = 'v\d+\.\d+\.\d+';/,
    replacement: () => "const scriptVersion = '" + version + "';"
  },
  {
    file: 'README.md',
    label: 'README current version',
    pattern: new RegExp('内部版本为 `v\\d+\\.\\d+\\.\\d+`'),
    replacement: () => '内部版本为 `' + version + '`'
  }
];

function renderTarget(target, text) {
  if (!target.pattern.test(text)) throw new Error(target.file + ': missing ' + target.label + ' anchor');
  target.pattern.lastIndex = 0;
  return text.replace(target.pattern, target.replacement);
}

function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  for (const arg of args) {
    if (arg !== '--check') throw new Error('unknown argument: ' + arg);
  }

  const outputs = new Map();
  const drifted = [];
  for (const target of targets) {
    const current = outputs.has(target.file) ? outputs.get(target.file) : fs.readFileSync(path.join(root, target.file), 'utf8');
    const next = renderTarget(target, current);
    if (next !== current) drifted.push(target.label);
    outputs.set(target.file, next);
  }

  if (checkOnly) {
    if (drifted.length) {
      throw new Error('version metadata out of sync with config.json (' + drifted.join(', ') + '); run npm run version:sync');
    }
    logger.success('version metadata in sync with config.json (' + version + ')');
    return;
  }

  for (const [relative, output] of outputs) fs.writeFileSync(path.join(root, relative), output, 'utf8');
  if (drifted.length) logger.success('synchronized version metadata from config.json (' + version + ')');
  else logger.info('version metadata already up to date (' + version + ')');
}

try {
  main();
} catch (error) {
  logger.error('FAIL: ' + error.message);
  process.exit(1);
}
