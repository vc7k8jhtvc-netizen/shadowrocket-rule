#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Logger = require('./lib/logger');
const { loadClashScript, testNode } = require('./lib/clash-sandbox');
const { activeLines } = require('./lib/conf-parser');
const { loadRoutingPipeline } = require('./lib/routing-pipeline-loader');

const DEFAULT_ROOT = path.resolve(__dirname, '..');
const YOUTUBE_PREFIX = 'https://raw.githubusercontent.com/Maasea/sgmodule/master/Script/Youtube/';
const RETRY_COUNT = 3;
const REQUEST_TIMEOUT_MS = 30000;
const DEFAULT_CONCURRENCY = 5;
const MIN_BYTES = 16;
const MIN_YOUTUBE_BYTES = 512;

function escapeRegExp(value) {
  return value.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
}

function ensureTrailingSlash(value) {
  return value.endsWith('/') ? value : value + '/';
}

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function unique(values) {
  return [...new Set(values)].sort();
}

function extractDependencies(root, modulePath, pipeline = loadRoutingPipeline({ root })) {
  const routingPath = path.join(root, 'Shadowrocket_Routing.conf');
  const moduleSource = fs.readFileSync(modulePath, 'utf8');
  const routingSource = fs.readFileSync(routingPath, 'utf8');
  const blackmatrixPrefix = ensureTrailingSlash(pipeline.blackmatrixBase);
  const selfPrefix = ensureTrailingSlash(pipeline.selfRawBase);

  const youtubeUrls = unique([...moduleSource.matchAll(/script-path=(https:\/\/raw\.githubusercontent\.com\/[^,\s]+)/g)].map(match => match[1]));
  assert(youtubeUrls.length > 0, 'no YouTube external script-path URLs found');
  for (const url of youtubeUrls) {
    assert(url.startsWith(YOUTUBE_PREFIX), 'unexpected YouTube script URL: ' + url);
  }

  const blackmatrixPattern = new RegExp(escapeRegExp(blackmatrixPrefix) + '[^,\\s]+', 'g');
  const shadowrocketUrls = unique([...routingSource.matchAll(blackmatrixPattern)].map(match => match[0]));
  assert(shadowrocketUrls.length > 0, 'no Shadowrocket Blackmatrix rule URLs found');

  const selfPattern = new RegExp(escapeRegExp(selfPrefix) + '[^,\\s]+', 'g');
  const selfUrls = unique([...routingSource.matchAll(selfPattern)].map(match => match[0]));
  assert(selfUrls.length > 0, 'no self-hosted Shadowrocket rule URLs found');

  return { youtubeUrls, shadowrocketUrls, selfUrls, routingPath };
}

function generatedClashDependencies(root, pipeline = loadRoutingPipeline({ root })) {
  const blackmatrixPrefix = ensureTrailingSlash(pipeline.blackmatrixBase);
  const selfPrefix = ensureTrailingSlash(pipeline.selfRawBase);
  const { main } = loadClashScript({ root, console: { log() {}, warn() {}, error() {} } });
  const config = main({ proxies: [testNode('Hong Kong | HK-01')] });
  const specs = [];
  for (const provider of Object.values(config['rule-providers'] || {})) {
    if (typeof provider.url !== 'string') continue;
    if (provider.url.startsWith(blackmatrixPrefix) || provider.url.startsWith(selfPrefix)) {
      specs.push((provider.behavior || 'unknown') + ':' + (provider.format || 'yaml') + '\t' + provider.url);
    }
  }
  assert(specs.length > 0, 'no Clash external provider URLs found');
  return unique(specs);
}

function validateDependency(kind, url, text) {
  const bytes = Buffer.byteLength(text, 'utf8');
  assert(bytes >= MIN_BYTES, 'upstream dependency is unexpectedly small: ' + url + ' (' + bytes + ' bytes)');
  assert(!/<!doctype html|<html\b|404: Not Found/i.test(text), 'upstream dependency returned HTML/error content: ' + url);

  if (kind === 'youtube') {
    assert(url.startsWith(YOUTUBE_PREFIX), 'unexpected YouTube script URL: ' + url);
    assert(bytes >= MIN_YOUTUBE_BYTES, 'upstream YouTube script is unexpectedly small: ' + url + ' (' + bytes + ' bytes)');
    new vm.Script(text, { filename: url });
    return;
  }

  if (kind === 'shadowrocket' || kind === 'self-list') {
    assert(activeLines(text).length > 0, 'rule source has no active entries: ' + url);
    return;
  }

  const parts = kind.split(':');
  assert(parts[0] === 'clash' && parts.length === 3, 'unknown dependency kind: ' + kind);
  const behavior = parts[1];
  const format = parts[2];

  if (behavior === 'classical' && format === 'yaml') {
    assert(/^\s*payload:/m.test(text), 'Clash classical provider lost YAML payload structure: ' + url);
    assert(/^\s*-\s+[^\s#]/m.test(text), 'Clash classical provider has no active YAML payload entries: ' + url);
    return;
  }

  if (behavior === 'classical' && format === 'text') {
    assert(activeLines(text).length > 0, 'Clash classical text provider has no active entries: ' + url);
    return;
  }

  if (behavior === 'domain' && format === 'yaml') {
    assert(/^\s*payload:/m.test(text), 'Clash domain provider lost YAML payload structure: ' + url);
    assert(/^\s*-\s*['"]?\+\./m.test(text), "Clash domain YAML provider missing '+.' apex+subdomain suffix entries: " + url);
    assert(!/^\s*-\s*['"]?\./m.test(text), "Clash domain YAML provider uses leading '.' entries that miss apex domains in Mihomo: " + url);
    return;
  }

  if (behavior === 'domain' && format === 'text') {
    assert(/^\+\./m.test(text), "Clash domain text provider missing '+.' apex+subdomain suffix entries: " + url);
    assert(!/^\./m.test(text), "Clash domain text provider uses leading '.' entries that miss apex domains in Mihomo: " + url);
    return;
  }

  throw new Error('unknown dependency kind: ' + kind);
}

async function fetchWithRetry(url, fetchImpl) {
  let lastError;
  for (let attempt = 1; attempt <= RETRY_COUNT; attempt++) {
    try {
      const response = await fetchImpl(url, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { 'user-agent': 'shadowrocket-rule-dependency-check' }
      });
      if (!response || !response.ok) {
        throw new Error('HTTP ' + (response ? response.status : 'unknown'));
      }
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < RETRY_COUNT) await new Promise(resolve => setTimeout(resolve, attempt * 250));
    }
  }
  throw new Error('download failed after ' + RETRY_COUNT + ' attempts: ' + url + ': ' + (lastError && lastError.message ? lastError.message : String(lastError)));
}

async function runWithConcurrency(items, limit, worker) {
  const concurrency = Math.max(1, Math.min(limit || DEFAULT_CONCURRENCY, items.length || 1));
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const current = nextIndex++;
      if (current >= items.length) return;
      results[current] = await worker(items[current], current);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, runWorker));
  return results;
}

function writeStepSummary(summaryFile, records) {
  if (!summaryFile) return;
  const lines = [
    '### External Dependency Check Summary',
    '',
    '| Kind | Source | Bytes | SHA-256 (12) | Status |',
    '|---|---|---:|---|---|'
  ];
  for (const record of records) {
    const shortHash = record.sha256 ? '`' + record.sha256.slice(0, 12) + '`' : '-';
    const status = record.ok ? 'OK' : 'FAIL: ' + String(record.error || '').replace(/\|/g, '\\|');
    lines.push(`| \`${record.kind}\` | ${record.url} | ${record.bytes ?? '-'} | ${shortHash} | ${status} |`);
  }
  lines.push('');
  fs.appendFileSync(summaryFile, lines.join('\n'), 'utf8');
}

async function checkExternalDependencies(options = {}) {
  const root = options.root || DEFAULT_ROOT;
  const modulePath = path.resolve(options.modulePath || path.join(root, 'YouTube.Enhance.Shadowrocket.sgmodule'));
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const logger = options.logger || new Logger('[external-deps]');
  const concurrency = options.concurrency || DEFAULT_CONCURRENCY;
  const summaryFile = options.summaryFile !== undefined ? options.summaryFile : process.env.GITHUB_STEP_SUMMARY;
  assert(typeof fetchImpl === 'function', 'Node.js fetch is unavailable');

  for (const required of [modulePath, path.join(root, 'Shadowrocket_Routing.conf'), path.join(root, 'Clash_Verge_Rev_Script.js'), path.join(root, 'rules', 'routing-pipeline.json')]) {
    assert(fs.existsSync(required) && fs.statSync(required).isFile(), 'required file not found: ' + required);
  }

  const pipeline = loadRoutingPipeline({ root });
  const { youtubeUrls, shadowrocketUrls, selfUrls } = extractDependencies(root, modulePath, pipeline);
  const clashSpecs = generatedClashDependencies(root, pipeline);
  const rawJobs = [
    ...youtubeUrls.map(url => ({ kind: 'youtube', url })),
    ...shadowrocketUrls.map(url => ({ kind: 'shadowrocket', url })),
    ...selfUrls.map(url => ({ kind: 'self-list', url })),
    ...clashSpecs.map(spec => {
      const tab = spec.indexOf('\t');
      return { kind: 'clash:' + spec.slice(0, tab), url: spec.slice(tab + 1) };
    })
  ];

  // Deduplicate repeated URLs across clients (e.g. Adult.list) so each URL is fetched once.
  const jobsByUrl = new Map();
  for (const job of rawJobs) {
    if (!jobsByUrl.has(job.url)) jobsByUrl.set(job.url, { url: job.url, kinds: [] });
    const entry = jobsByUrl.get(job.url);
    if (!entry.kinds.includes(job.kind)) entry.kinds.push(job.kind);
  }
  const uniqueJobs = [...jobsByUrl.values()];

  const records = (await runWithConcurrency(uniqueJobs, concurrency, async job => {
    const kindLabel = job.kinds.join('+');
    logger.info('Checking [' + kindLabel + '] ' + job.url);
    try {
      const text = await fetchWithRetry(job.url, fetchImpl);
      const bytes = Buffer.byteLength(text, 'utf8');
      const sha256 = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
      const perKindRecords = [];
      for (const kind of job.kinds) {
        try {
          validateDependency(kind, job.url, text);
          perKindRecords.push({ kind, url: job.url, bytes, sha256, ok: true });
        } catch (error) {
          perKindRecords.push({ kind, url: job.url, ok: false, error: 'validation failed for ' + job.url + ': ' + error.message });
        }
      }
      if (perKindRecords.every(item => item.ok)) {
        logger.success('OK: bytes=' + bytes + ' sha256=' + sha256 + ' (' + job.url + ')');
      }
      return perKindRecords;
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      return job.kinds.map(kind => ({ kind, url: job.url, ok: false, error: message }));
    }
  })).flat();

  writeStepSummary(summaryFile, records);
  const failed = records.filter(record => !record.ok);
  if (failed.length) {
    for (const item of failed) logger.error(item.error);
    const uniqueErrors = [...new Set(failed.map(item => item.error))];
    throw new Error(uniqueErrors.length === 1
      ? uniqueErrors[0]
      : `${uniqueErrors.length} external dependency checks failed:\n- ${uniqueErrors.join('\n- ')}`);
  }

  logger.success('Maasea, Blackmatrix and self-hosted live dependencies are reachable and structurally valid (' + uniqueJobs.length + ' unique URLs, ' + records.length + ' checks)');
  return uniqueJobs.length;
}

function usage() {
  console.log('Usage: node scripts/check-external-dependencies.js [module.sgmodule]');
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    usage();
    return;
  }
  assert(args.length <= 1, 'unexpected arguments: ' + args.join(' '));
  await checkExternalDependencies({ modulePath: args[0] });
}

if (require.main === module) {
  main().catch(error => {
    const logger = new Logger('[external-deps]');
    logger.error('FAIL: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = { DEFAULT_ROOT, checkExternalDependencies, extractDependencies, runWithConcurrency, validateDependency };
