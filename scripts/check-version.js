#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const Logger = require('./lib/logger');
const { loadProjectConfig, packageVersion } = require('./lib/project-config');

const root = path.resolve(__dirname, '..');
const logger = new Logger('[check-version]');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function fail(message) {
  throw new Error(message);
}

function extractExactly(text, pattern, label) {
  const matches = [...text.matchAll(pattern)].map(match => match[1]);
  if (matches.length !== 1) fail(label + ' must contain exactly one current version');
  return matches[0];
}

function extractFirst(text, pattern, label) {
  const match = pattern.exec(text);
  if (!match) fail(label + ' must contain a current version');
  return match[1];
}

try {
  const config = loadProjectConfig(root);
  const packageData = JSON.parse(read('package.json'));
  const routingVersion = extractExactly(read('Shadowrocket_Routing.conf'), /^# 版本：(v\d+\.\d+\.\d+)$/gm, 'Routing config');
  const clashSource = read('Clash_Verge_Rev_Script.js');
  const clashHeaderVersion = extractExactly(clashSource, /^\s*\*\s*版本：(v\d+\.\d+\.\d+)$/gm, 'Clash script header');
  const clashRuntimeVersion = extractExactly(clashSource, /const\s+scriptVersion\s*=\s*'(v\d+\.\d+\.\d+)'\s*;/g, 'Clash script runtime version');
  const readmeText = read('README.md');
  const readmeVersion = extractExactly(readmeText, /内部版本为\s+`(v\d+\.\d+\.\d+)`/g, 'README');
  const readmeShadowrocketMin = extractFirst(readmeText, /Shadowrocket 客户端：上游最新版为\s+`(\d+\.\d+\.\d+)`/g, 'README Shadowrocket baseline');
  const readmeClashMin = extractFirst(readmeText, /Clash Verge Rev\s+`(v\d+\.\d+\.\d+)`\s+正式版/g, 'README Clash baseline');
  const readmeMihomo = extractFirst(readmeText, /Mihomo\s+`(v\d+\.\d+\.\d+)`/g, 'README Mihomo baseline');
  const developmentText = read('DEVELOPMENT.md');
  const developmentNodeMin = extractFirst(developmentText, /Node\.js\s+>=\s*(\d+\.\d+\.\d+)/g, 'DEVELOPMENT Node.js baseline');

  const changelogSections = read('CHANGELOG.md').split(/^## /m).slice(1);
  if (!changelogSections.length) fail('CHANGELOG has no dated section');
  const changelogVersion = extractFirst(changelogSections[0], /内部版本(?:升至|为)\s+`(v\d+\.\d+\.\d+)`/g, 'current CHANGELOG section');

  const expectedPackageVersion = packageVersion(config.scriptVersion);
  const versions = [config.scriptVersion, routingVersion, clashHeaderVersion, clashRuntimeVersion, readmeVersion, changelogVersion];
  if (packageData.version !== expectedPackageVersion) {
    fail('version mismatch: package.json=' + packageData.version + ', config.json=' + expectedPackageVersion);
  }
  if (new Set(versions).size !== 1) {
    fail('version mismatch: config=' + config.scriptVersion +
      ', Routing=' + routingVersion +
      ', ClashHeader=' + clashHeaderVersion +
      ', ClashRuntime=' + clashRuntimeVersion +
      ', README=' + readmeVersion + ', CHANGELOG=' + changelogVersion);
  }
  if (readmeShadowrocketMin !== config.shadowrocketMinVersion) {
    fail('Shadowrocket baseline mismatch: README=' + readmeShadowrocketMin + ', config.json=' + config.shadowrocketMinVersion);
  }
  if (readmeClashMin !== 'v' + config.clashVergeRevMinVersion) {
    fail('Clash Verge Rev baseline mismatch: README=' + readmeClashMin + ', config.json=v' + config.clashVergeRevMinVersion);
  }
  if (readmeMihomo !== config.mihomoVersion) {
    fail('Mihomo baseline mismatch: README=' + readmeMihomo + ', config.json=' + config.mihomoVersion);
  }
  if (developmentNodeMin !== config.nodeMinVersion) {
    fail('Node.js baseline mismatch: DEVELOPMENT=' + developmentNodeMin + ', config.json=' + config.nodeMinVersion);
  }

  if (!config.mihomoDownloadUrl.includes('/' + config.mihomoVersion + '/') ||
      !config.mihomoDownloadUrl.endsWith('-' + config.mihomoVersion + '.gz')) {
    fail('Mihomo download URL does not match mihomoVersion ' + config.mihomoVersion);
  }
  const nodeEngine = String(packageData.engines && packageData.engines.node || '').replace(/^>=/, '');
  if (nodeEngine !== config.nodeMinVersion) {
    fail('Node.js engine mismatch: package.json=' + nodeEngine + ', config.json=' + config.nodeMinVersion);
  }
  const workflow = read('.github/workflows/check-config.yml');
  const mihomoAction = read('.github/actions/setup-mihomo/action.yml');
  if (!workflow.includes('./.github/actions/setup-mihomo')) {
    fail('CI workflow must use the shared setup-mihomo action');
  }
  if (!workflow.includes('node scripts/run-checks.js --parallel')) {
    fail('CI workflow must use the shared Node.js check runner');
  }
  if (!workflow.includes('windows-latest')) {
    fail('CI workflow must retain a Windows runner');
  }
  const nodeMajor = config.nodeMinVersion.split('.')[0];
  if (!workflow.includes("node: '" + nodeMajor + "'")) {
    fail('CI workflow minimum Node.js version must match config.json (' + nodeMajor + ')');
  }
  if (workflow.includes(config.mihomoVersion) || workflow.includes(config.mihomoChecksum)) {
    fail('CI workflow must not hardcode the Mihomo version or checksum');
  }
  if (!mihomoAction.includes("require('./config.json').mihomoVersion") ||
      !mihomoAction.includes("require('./config.json').mihomoChecksum")) {
    fail('setup-mihomo action must resolve version metadata from config.json');
  }

  logger.success('version consistency (' + routingVersion + ', Mihomo ' + config.mihomoVersion + ')');
} catch (error) {
  logger.error('FAIL: ' + error.message);
  process.exit(1);
}
