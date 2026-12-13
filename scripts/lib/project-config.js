#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');
const SEMVER = /^v\d+\.\d+\.\d+$/;
const PLAIN_SEMVER = /^\d+\.\d+\.\d+$/;

function loadProjectConfig(root = DEFAULT_ROOT) {
  const filePath = path.join(root, 'config.json');
  let data;
  try {
    data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new Error('config.json is not valid JSON: ' + error.message);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('config.json must contain an object');
  }
  if (typeof data.scriptVersion !== 'string' || !SEMVER.test(data.scriptVersion)) {
    throw new Error('config.json scriptVersion must use vMAJOR.MINOR.PATCH');
  }
  if (typeof data.mihomoVersion !== 'string' || !SEMVER.test(data.mihomoVersion)) {
    throw new Error('config.json mihomoVersion must use vMAJOR.MINOR.PATCH');
  }
  if (typeof data.mihomoChecksum !== 'string' || !/^[0-9a-f]{64}$/i.test(data.mihomoChecksum)) {
    throw new Error('config.json mihomoChecksum must be a SHA-256 hex digest');
  }
  if (typeof data.mihomoDownloadUrl !== 'string' || !data.mihomoDownloadUrl.trim()) {
    throw new Error('config.json missing mihomoDownloadUrl');
  }
  for (const key of ['shadowrocketMinVersion', 'clashVergeRevMinVersion', 'nodeMinVersion']) {
    if (typeof data[key] !== 'string' || !PLAIN_SEMVER.test(data[key])) {
      throw new Error('config.json ' + key + ' must use MAJOR.MINOR.PATCH');
    }
  }
  return { ...data, filePath };
}

function packageVersion(scriptVersion) {
  return scriptVersion.replace(/^v/, '');
}

module.exports = { DEFAULT_ROOT, SEMVER, loadProjectConfig, packageVersion };
