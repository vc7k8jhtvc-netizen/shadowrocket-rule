#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const Logger = require('./lib/logger');

const DEFAULT_ROOT = path.resolve(__dirname, '..');
const API_URL = 'https://api.github.com/repos/MetaCubeX/meta-rules-dat/commits/meta';
const SHA_PATTERN = /^[0-9a-f]{40}$/i;
const BASE_LINE_PATTERN = /("metaRulesBase"\s*:\s*"https:\/\/raw\.githubusercontent\.com\/MetaCubeX\/meta-rules-dat\/)([0-9a-f]{40})(")/;

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

async function fetchLatestMetaCommit(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const githubToken = options.githubToken === undefined ? (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '') : options.githubToken;
  assert(typeof fetchImpl === 'function', 'Node.js fetch is unavailable');
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'shadowrocket-rule-meta-pin',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  if (githubToken) headers.Authorization = 'Bearer ' + githubToken;
  const response = await fetchImpl(API_URL, { headers, signal: AbortSignal.timeout(30000) });
  assert(response && response.ok, 'GitHub API failed while resolving MetaCubeX/meta-rules-dat meta: HTTP ' + (response ? response.status : 'unknown'));
  const data = await response.json();
  const sha = data && typeof data.sha === 'string' ? data.sha : '';
  assert(SHA_PATTERN.test(sha), 'MetaCubeX/meta-rules-dat meta commit response missing valid sha');
  return sha;
}

function renderPinnedPipeline(sourceText, sha) {
  assert(typeof sourceText === 'string' && sourceText.length > 0, 'routing-pipeline.json content missing');
  assert(SHA_PATTERN.test(String(sha || '')), 'meta commit SHA must be 40 hex characters');
  const matches = sourceText.match(new RegExp(BASE_LINE_PATTERN.source, 'g')) || [];
  assert(matches.length === 1, 'routing-pipeline.json must contain exactly one pinned metaRulesBase');
  return sourceText.replace(BASE_LINE_PATTERN, '$1' + sha.toLowerCase() + '$3');
}

async function updateMetaRulesPin(options = {}) {
  const root = options.root || DEFAULT_ROOT;
  const logger = options.logger || new Logger('[meta-pin]');
  const filePath = path.join(root, 'rules', 'routing-pipeline.json');
  const before = fs.readFileSync(filePath, 'utf8');
  const sha = await fetchLatestMetaCommit(options);
  const after = renderPinnedPipeline(before, sha);
  const changed = after !== before;
  if (changed) fs.writeFileSync(filePath, after, 'utf8');
  logger.success('MetaCubeX/meta-rules-dat meta commit=' + sha + (changed ? ' (routing-pipeline.json updated)' : ' (already pinned)'));
  return { sha, changed };
}

function usage() {
  console.log('Usage: node scripts/update-meta-rules-pin.js');
}

async function main() {
  if (process.argv.slice(2).includes('--help') || process.argv.slice(2).includes('-h')) {
    usage();
    return;
  }
  assert(process.argv.length === 2, 'unexpected arguments: ' + process.argv.slice(2).join(' '));
  await updateMetaRulesPin();
}

if (require.main === module) {
  main().catch(error => {
    const logger = new Logger('[meta-pin]');
    logger.error('FAIL: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  API_URL,
  BASE_LINE_PATTERN,
  SHA_PATTERN,
  fetchLatestMetaCommit,
  renderPinnedPipeline,
  updateMetaRulesPin
};
