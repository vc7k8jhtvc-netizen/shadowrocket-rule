#!/usr/bin/env node
'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const Logger = require('./lib/logger');
const { loadRoutingPipeline } = require('./lib/routing-pipeline-loader');

const DEFAULT_ROOT = path.resolve(__dirname, '..');
const RETRY_COUNT = 3;
const REQUEST_TIMEOUT_MS = 30000;
const DEFAULT_CONCURRENCY = 5;
const DOMAIN_ENTRY_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;
const HTML_ERROR_PATTERN = /<!doctype html|<html\b|404: Not Found/i;
const PREFIX_INT_PATTERN = /^(?:0|[1-9]\d*)$/;

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function assertNotHtml(text, label) {
  assert(typeof text === 'string', 'expected text content for ' + label);
  assert(!HTML_ERROR_PATTERN.test(text), 'upstream dependency returned HTML/error content: ' + label);
}

function isValidCidr(value) {
  if (typeof value !== 'string') return false;
  const slash = value.indexOf('/');
  if (slash <= 0 || value.indexOf('/', slash + 1) !== -1) return false;
  const ip = value.slice(0, slash);
  const prefixText = value.slice(slash + 1);
  if (!PREFIX_INT_PATTERN.test(prefixText)) return false;
  const prefix = Number(prefixText);
  if (net.isIPv4(ip)) return prefix >= 0 && prefix <= 32;
  if (net.isIPv6(ip)) return prefix >= 0 && prefix <= 128;
  return false;
}

function activeRuleLines(text) {
  return String(text)
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith('#'));
}

function convertGeositeList(text, provider) {
  const label = provider.upstreamListUrl || provider.id || provider.source;
  assertNotHtml(text, label);
  const lines = activeRuleLines(text);
  assert(lines.length > 0, 'MetaCubeX geosite list has no active entries: ' + label);

  const seen = new Set();
  const entries = [];
  for (const raw of lines) {
    let converted;
    if (raw.startsWith('+.')) {
      const host = raw.slice(2).toLowerCase();
      assert(DOMAIN_ENTRY_PATTERN.test(host), 'unsupported geosite entry in ' + label + ': ' + raw);
      converted = '.' + host;
    } else {
      assert(DOMAIN_ENTRY_PATTERN.test(raw), 'unsupported geosite entry in ' + label + ': ' + raw);
      converted = raw.toLowerCase();
    }
    if (!seen.has(converted)) {
      seen.add(converted);
      entries.push(converted);
    }
  }
  assert(entries.length > 0, 'converted Shadowrocket DOMAIN-SET is empty: ' + label);

  return [
    `# Generated from MetaCubeX/meta-rules-dat (geo/geosite/${provider.source}.list)`,
    '# Format: Shadowrocket DOMAIN-SET (do not edit manually; run `npm run sync:rules`)',
    ...entries,
    ''
  ].join('\n');
}

function convertGeoipList(text, provider) {
  const label = provider.upstreamListUrl || provider.id || provider.source;
  assertNotHtml(text, label);
  const lines = activeRuleLines(text);
  assert(lines.length > 0, 'MetaCubeX geoip list has no active entries: ' + label);

  const seen = new Set();
  const entries = [];
  for (const raw of lines) {
    assert(isValidCidr(raw), 'unsupported geoip CIDR in ' + label + ': ' + raw);
    const converted = `IP-CIDR,${raw},no-resolve`;
    if (!seen.has(converted)) {
      seen.add(converted);
      entries.push(converted);
    }
  }
  assert(entries.length > 0, 'converted Shadowrocket RULE-SET is empty: ' + label);

  return [
    `# Generated from MetaCubeX/meta-rules-dat (geo/geoip/${provider.source}.list)`,
    '# Format: Shadowrocket RULE-SET IP-CIDR (do not edit manually; run `npm run sync:rules`)',
    ...entries,
    ''
  ].join('\n');
}

function validateShadowrocketDomainSetText(text, label) {
  assertNotHtml(text, label);
  const lines = activeRuleLines(text);
  assert(lines.length > 0, 'Shadowrocket DOMAIN-SET has no active entries: ' + label);
  for (const line of lines) {
    if (line.startsWith('+.')) {
      throw new Error("Shadowrocket DOMAIN-SET uses Clash '+.' prefix instead of leading '.': " + label + ' (' + line + ')');
    }
    const host = line.startsWith('.') ? line.slice(1) : line;
    assert(DOMAIN_ENTRY_PATTERN.test(host), 'invalid Shadowrocket DOMAIN-SET entry in ' + label + ': ' + line);
  }
}

function validateShadowrocketGeoipText(text, label) {
  assertNotHtml(text, label);
  const lines = activeRuleLines(text);
  assert(lines.length > 0, 'Shadowrocket geoip RULE-SET has no active entries: ' + label);
  for (const line of lines) {
    const parts = line.split(',');
    assert(parts.length >= 2 && parts[0] === 'IP-CIDR', 'invalid Shadowrocket geoip RULE-SET entry in ' + label + ': ' + line);
    assert(parts.length === 3 && parts[2] === 'no-resolve', "Shadowrocket geoip RULE-SET entry missing ',no-resolve' in " + label + ': ' + line);
    assert(isValidCidr(parts[1]), 'invalid CIDR in Shadowrocket geoip RULE-SET ' + label + ': ' + line);
  }
}

function managedShadowrocketProviders(pipeline) {
  return pipeline.providers.filter(
    provider => provider.kind === 'metacubex-geosite' || provider.kind === 'metacubex-geoip'
  );
}

function validateLocalShadowrocketRules(options = {}) {
  const root = options.root || DEFAULT_ROOT;
  const pipeline = options.pipeline || loadRoutingPipeline({ root });
  const rulesDir = path.join(root, pipeline.shadowrocketRulesDir);
  assert(fs.existsSync(rulesDir) && fs.statSync(rulesDir).isDirectory(),
    'Shadowrocket rules directory missing: ' + pipeline.shadowrocketRulesDir);

  const providers = managedShadowrocketProviders(pipeline);
  const expectedFiles = new Set(providers.map(provider => path.posix.basename(provider.shadowrocketFile)));
  for (const entry of fs.readdirSync(rulesDir, { withFileTypes: true })) {
    if (!entry.isFile() || !expectedFiles.has(entry.name)) {
      throw new Error('unexpected orphaned file in ' + pipeline.shadowrocketRulesDir + ': ' + entry.name);
    }
  }

  for (const provider of providers) {
    const fullPath = path.join(root, provider.shadowrocketFile);
    assert(fs.existsSync(fullPath) && fs.statSync(fullPath).isFile(),
      'missing converted Shadowrocket rule file: ' + provider.shadowrocketFile);
    const content = fs.readFileSync(fullPath, 'utf8');
    if (provider.kind === 'metacubex-geosite') {
      validateShadowrocketDomainSetText(content, provider.shadowrocketFile);
    } else {
      validateShadowrocketGeoipText(content, provider.shadowrocketFile);
    }
  }
  return providers.length;
}

async function fetchTextWithRetry(url, fetchImpl, retryDelayMs = 250) {
  let lastError;
  for (let attempt = 1; attempt <= RETRY_COUNT; attempt++) {
    try {
      const response = await fetchImpl(url, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { 'user-agent': 'shadowrocket-rule-sync' }
      });
      if (!response || !response.ok) {
        throw new Error('HTTP ' + (response ? response.status : 'unknown'));
      }
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < RETRY_COUNT && retryDelayMs > 0) await new Promise(resolve => setTimeout(resolve, attempt * retryDelayMs));
    }
  }
  throw new Error('download failed after ' + RETRY_COUNT + ' attempts: ' + url + ': ' +
    (lastError && lastError.message ? lastError.message : String(lastError)));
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

async function syncShadowrocketRules(options = {}) {
  const root = options.root || DEFAULT_ROOT;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const concurrency = options.concurrency || DEFAULT_CONCURRENCY;
  const retryDelayMs = options.retryDelayMs === undefined ? 250 : options.retryDelayMs;
  const checkOnly = Boolean(options.checkOnly);
  const logger = options.logger || new Logger('[sync-shadowrocket-rules]');
  assert(typeof fetchImpl === 'function', 'Node.js fetch is unavailable');

  const pipeline = options.pipeline || loadRoutingPipeline({ root });
  const providers = managedShadowrocketProviders(pipeline);
  assert(providers.length > 0, 'no MetaCubeX providers found in rules/routing-pipeline.json');

  // Download and convert every upstream list in memory before touching the filesystem.
  const renderedFiles = await runWithConcurrency(providers, concurrency, async provider => {
    logger.info('Fetching ' + provider.upstreamListUrl);
    const upstreamText = await fetchTextWithRetry(provider.upstreamListUrl, fetchImpl, retryDelayMs);
    const rendered = provider.kind === 'metacubex-geosite'
      ? convertGeositeList(upstreamText, provider)
      : convertGeoipList(upstreamText, provider);
    return {
      provider,
      relativePath: provider.shadowrocketFile,
      fileName: path.posix.basename(provider.shadowrocketFile),
      fullPath: path.join(root, provider.shadowrocketFile),
      rendered
    };
  });

  const rulesDir = path.join(root, pipeline.shadowrocketRulesDir);
  const expectedNames = new Set(renderedFiles.map(item => item.fileName));
  const existingEntries = fs.existsSync(rulesDir)
    ? fs.readdirSync(rulesDir, { withFileTypes: true })
    : [];
  const orphanedEntries = existingEntries.filter(entry => !entry.isFile() || !expectedNames.has(entry.name));

  if (checkOnly) {
    const drifted = [];
    for (const item of renderedFiles) {
      if (!fs.existsSync(item.fullPath) || !fs.statSync(item.fullPath).isFile()) {
        drifted.push(item.relativePath + ' (missing)');
        continue;
      }
      const current = fs.readFileSync(item.fullPath, 'utf8').replace(/\r\n/g, '\n');
      if (current !== item.rendered) {
        drifted.push(item.relativePath);
      }
    }
    for (const orphan of orphanedEntries) {
      drifted.push(path.posix.join(pipeline.shadowrocketRulesDir, orphan.name) + ' (orphaned)');
    }
    if (drifted.length) {
      throw new Error(
        'Shadowrocket rule files out of sync with MetaCubeX/meta-rules-dat (' +
        drifted.join(', ') +
        '); run `npm run sync:rules`'
      );
    }
    logger.success('Shadowrocket rules in sync (' + renderedFiles.length + ' files)');
    return { total: renderedFiles.length, written: 0, removed: 0, unchanged: renderedFiles.length };
  }

  fs.mkdirSync(rulesDir, { recursive: true });
  let written = 0;
  let unchanged = 0;
  for (const item of renderedFiles) {
    const current = fs.existsSync(item.fullPath) && fs.statSync(item.fullPath).isFile()
      ? fs.readFileSync(item.fullPath, 'utf8')
      : null;
    if (current === item.rendered) {
      unchanged++;
      continue;
    }
    fs.writeFileSync(item.fullPath, item.rendered, 'utf8');
    written++;
  }

  let removed = 0;
  for (const orphan of orphanedEntries) {
    fs.rmSync(path.join(rulesDir, orphan.name), { recursive: true, force: true });
    removed++;
  }

  logger.success(
    'Synced Shadowrocket rules (' +
    renderedFiles.length + ' total, ' +
    written + ' written, ' +
    unchanged + ' unchanged, ' +
    removed + ' removed)'
  );
  return { total: renderedFiles.length, written, removed, unchanged };
}

function usage() {
  console.log([
    'Usage: node scripts/sync-shadowrocket-rules.js [options]',
    '',
    'Options:',
    '  --validate-local  Validate existing rules/shadowrocket/*.list offline',
    '  --check           Fetch MetaCubeX/meta-rules-dat and verify local files match',
    '  --help            Show this help'
  ].join('\n'));
}

function parseArgs(argv) {
  let mode = 'sync';
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') return { help: true, mode };
    if (arg === '--validate-local') {
      assert(mode === 'sync', 'cannot combine --validate-local with ' + mode);
      mode = 'validate-local';
      continue;
    }
    if (arg === '--check') {
      assert(mode === 'sync', 'cannot combine --check with ' + mode);
      mode = 'check';
      continue;
    }
    throw new Error('unknown argument: ' + arg);
  }
  return { help: false, mode };
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    usage();
    return;
  }
  const logger = new Logger('[sync-shadowrocket-rules]');
  if (parsed.mode === 'validate-local') {
    const count = validateLocalShadowrocketRules({ root: DEFAULT_ROOT });
    logger.success('local Shadowrocket rule files validated (' + count + ' files)');
    return;
  }
  await syncShadowrocketRules({
    root: DEFAULT_ROOT,
    checkOnly: parsed.mode === 'check',
    logger
  });
}

if (require.main === module) {
  main().catch(error => {
    const logger = new Logger('[sync-shadowrocket-rules]');
    logger.error('FAIL: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  DEFAULT_ROOT,
  DOMAIN_ENTRY_PATTERN,
  convertGeoipList,
  convertGeositeList,
  isValidCidr,
  managedShadowrocketProviders,
  parseArgs,
  syncShadowrocketRules,
  validateLocalShadowrocketRules,
  validateShadowrocketDomainSetText,
  validateShadowrocketGeoipText
};
