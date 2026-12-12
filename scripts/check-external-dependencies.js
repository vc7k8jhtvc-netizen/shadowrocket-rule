#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const Logger = require('./lib/logger');

const DEFAULT_ROOT = path.resolve(__dirname, '..');
const YOUTUBE_PREFIX = 'https://raw.githubusercontent.com/Maasea/sgmodule/master/Script/Youtube/';
const BLACKMATRIX_PREFIX = 'https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/';
const SELF_PREFIX = 'https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/';
const RETRY_COUNT = 3;
const REQUEST_TIMEOUT_MS = 30000;
const DEFAULT_CONCURRENCY = 5;
const MIN_BYTES = 16;
const MIN_YOUTUBE_BYTES = 512;

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function unique(values) {
  return [...new Set(values)].sort();
}

function extractDependencies(root, modulePath) {
  const routingPath = path.join(root, 'Shadowrocket_Routing.conf');
  const moduleSource = fs.readFileSync(modulePath, 'utf8');
  const routingSource = fs.readFileSync(routingPath, 'utf8');

  const youtubeUrls = unique([...moduleSource.matchAll(/script-path=(https:\/\/raw\.githubusercontent\.com\/[^,\s]+)/g)].map(match => match[1]));
  assert(youtubeUrls.length > 0, 'no YouTube external script-path URLs found');
  for (const url of youtubeUrls) {
    assert(url.startsWith(YOUTUBE_PREFIX), 'unexpected YouTube script URL: ' + url);
  }

  const shadowrocketUrls = unique([...routingSource.matchAll(/https:\/\/raw\.githubusercontent\.com\/blackmatrix7\/ios_rule_script\/master\/rule\/[^,\s]+/g)].map(match => match[0]));
  assert(shadowrocketUrls.length > 0, 'no Shadowrocket Blackmatrix rule URLs found');

  const selfUrls = unique([...routingSource.matchAll(/https:\/\/raw\.githubusercontent\.com\/vc7k8jhtvc-netizen\/shadowrocket-rule\/main\/[^,\s]+/g)].map(match => match[0]));
  assert(selfUrls.length > 0, 'no self-hosted Shadowrocket rule URLs found');

  return { youtubeUrls, shadowrocketUrls, selfUrls, routingPath };
}

function generatedClashDependencies(root, tempDir) {
  const scriptPath = path.join(root, 'Clash_Verge_Rev_Script.js');
  const checkerPath = path.join(root, 'scripts', 'check-clash-script.js');
  const outputPath = path.join(tempDir, 'clash.json');
  execFileSync(process.execPath, [checkerPath, scriptPath], {
    cwd: root,
    env: { ...process.env, MIHOMO_CONFIG_OUTPUT: outputPath },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const config = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
  const specs = [];
  for (const provider of Object.values(config['rule-providers'] || {})) {
    if (typeof provider.url !== 'string') continue;
    if (provider.url.startsWith(BLACKMATRIX_PREFIX) || provider.url.startsWith(SELF_PREFIX)) {
      specs.push((provider.behavior || 'unknown') + ':' + (provider.format || 'yaml') + '\t' + provider.url);
    }
  }
  assert(specs.length > 0, 'no Clash external provider URLs found');
  return unique(specs);
}

function activeLines(text) {
  return text.split(/\r?\n/).filter(line => !/^\s*(#|$)/.test(line));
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

  for (const required of [modulePath, path.join(root, 'Shadowrocket_Routing.conf'), path.join(root, 'Clash_Verge_Rev_Script.js'), path.join(root, 'scripts', 'check-clash-script.js')]) {
    assert(fs.existsSync(required) && fs.statSync(required).isFile(), 'required file not found: ' + required);
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'external-deps-'));
  try {
    const { youtubeUrls, shadowrocketUrls, selfUrls } = extractDependencies(root, modulePath);
    const clashSpecs = generatedClashDependencies(root, tempDir);
    const jobs = [
      ...youtubeUrls.map(url => ({ kind: 'youtube', url })),
      ...shadowrocketUrls.map(url => ({ kind: 'shadowrocket', url })),
      ...selfUrls.map(url => ({ kind: 'self-list', url })),
      ...clashSpecs.map(spec => {
        const tab = spec.indexOf('\t');
        return { kind: 'clash:' + spec.slice(0, tab), url: spec.slice(tab + 1) };
      })
    ];

    const records = await runWithConcurrency(jobs, concurrency, async job => {
      logger.info('Checking [' + job.kind + '] ' + job.url);
      try {
        const text = await fetchWithRetry(job.url, fetchImpl);
        try {
          validateDependency(job.kind, job.url, text);
        } catch (error) {
          throw new Error('validation failed for ' + job.url + ': ' + error.message);
        }
        const bytes = Buffer.byteLength(text, 'utf8');
        const sha256 = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
        logger.success('OK: bytes=' + bytes + ' sha256=' + sha256 + ' (' + job.url + ')');
        return { kind: job.kind, url: job.url, bytes, sha256, ok: true };
      } catch (error) {
        return { kind: job.kind, url: job.url, ok: false, error: error && error.message ? error.message : String(error) };
      }
    });

    writeStepSummary(summaryFile, records);
    const failed = records.filter(record => !record.ok);
    if (failed.length) {
      throw new Error(failed[0].error);
    }

    logger.success('Maasea, Blackmatrix and self-hosted live dependencies are reachable and structurally valid (' + records.length + ' sources)');
    return records.length;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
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
