#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const Logger = require('./lib/logger');
const { loadClashScript, testNode } = require('./lib/clash-sandbox');
const { activeLines, extractSection } = require('./lib/conf-parser');
const { loadRoutingPipeline } = require('./lib/routing-pipeline-loader');
const { validateShadowrocketDomainSetText, validateShadowrocketGeoipText } = require('./sync-shadowrocket-rules');

const DEFAULT_ROOT = path.resolve(__dirname, '..');
const YOUTUBE_PREFIX = 'https://raw.githubusercontent.com/Maasea/sgmodule/master/Script/Youtube/';
const SIRI_LLM_SCRIPT_PREFIX = 'https://raw.githubusercontent.com/SirilLM/siri-llm/main/dist/';
const MONITORED_REPOSITORIES = Object.freeze(['MetaCubeX/meta-rules-dat', 'Maasea/sgmodule', 'SirilLM/siri-llm']);
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const RETRY_COUNT = 3;
const REQUEST_TIMEOUT_MS = 30000;
const DEFAULT_CONCURRENCY = 5;
const MIN_BYTES = 16;
const MIN_MRS_BYTES = 32;
const MIN_YOUTUBE_BYTES = 512;
const MIN_SIRI_LLM_BYTES = 512;
const USER_AGENT = 'shadowrocket-rule-dependency-check';
const HTML_ERROR_RESPONSE = /^\s*(?:<!doctype html\b|<html\b|404: Not Found\b)/i;

function ensureTrailingSlash(value) {
  return value.endsWith('/') ? value : value + '/';
}

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function assertNotHtmlErrorResponse(content, url) {
  const text = Buffer.isBuffer(content) ? content.toString('utf8') : String(content);
  assert(!HTML_ERROR_RESPONSE.test(text), 'upstream dependency returned HTML/error content: ' + url);
}

function unique(values) {
  return [...new Set(values)].sort();
}

function extractDependencies(root, modulePath, pipeline = loadRoutingPipeline({ root })) {
  const routingPath = path.join(root, 'Shadowrocket_Routing.conf');
  const moduleSource = fs.readFileSync(modulePath, 'utf8');
  const routingSource = fs.readFileSync(routingPath, 'utf8');
  assert(!routingSource.includes('blackmatrix7/ios_rule_script'), 'deprecated blackmatrix7 URL still referenced in Shadowrocket_Routing.conf');

  const selfPrefix = ensureTrailingSlash(pipeline.selfRawBase);
  const geoipUrlPrefix = `${selfPrefix}${pipeline.shadowrocketRulesDir}/geoip-`;
  const geositeUrlPrefix = `${selfPrefix}${pipeline.shadowrocketRulesDir}/geosite-`;

  const youtubeUrls = unique([...moduleSource.matchAll(/script-path=(https:\/\/raw\.githubusercontent\.com\/[^,\s]+)/g)].map(match => match[1]));
  assert(youtubeUrls.length > 0, 'no YouTube external script-path URLs found');
  for (const url of youtubeUrls) {
    assert(url.startsWith(YOUTUBE_PREFIX), 'unexpected YouTube script URL: ' + url);
  }

  const shadowrocketDomainUrls = [];
  const shadowrocketGeoipUrls = [];
  const selfUrls = [];
  for (const line of activeLines(extractSection(routingSource, 'Rule'))) {
    const parts = line.split(',');
    const ruleType = parts[0];
    const targetUrl = parts[1] || '';
    if (!targetUrl.startsWith(selfPrefix)) continue;
    if (ruleType === 'DOMAIN-SET') {
      assert(targetUrl.startsWith(geositeUrlPrefix), 'unexpected Shadowrocket DOMAIN-SET URL: ' + targetUrl);
      shadowrocketDomainUrls.push(targetUrl);
    } else if (ruleType === 'RULE-SET') {
      if (targetUrl.startsWith(geoipUrlPrefix)) shadowrocketGeoipUrls.push(targetUrl);
      else selfUrls.push(targetUrl);
    }
  }

  const uniqueDomainUrls = unique(shadowrocketDomainUrls);
  const uniqueGeoipUrls = unique(shadowrocketGeoipUrls);
  const uniqueSelfUrls = unique(selfUrls);
  assert(uniqueDomainUrls.length > 0, 'no self-hosted Shadowrocket DOMAIN-SET rule URLs found');
  assert(uniqueGeoipUrls.length > 0, 'no self-hosted Shadowrocket geoip RULE-SET URLs found');
  assert(uniqueSelfUrls.length > 0, 'no self-hosted Shadowrocket rule URLs found');

  return {
    youtubeUrls,
    shadowrocketDomainUrls: uniqueDomainUrls,
    shadowrocketGeoipUrls: uniqueGeoipUrls,
    selfUrls: uniqueSelfUrls,
    routingPath
  };
}

function extractSiriLlmDependencies(root, modulePath = path.join(root, 'Siri.LLM.shadowrocket.sgmodule')) {
  const moduleSource = fs.readFileSync(modulePath, 'utf8');
  const siriLlmUrls = unique([...moduleSource.matchAll(/script-path=(https:\/\/raw\.githubusercontent\.com\/[^,\s]+)/g)].map(match => match[1]));
  assert(siriLlmUrls.length > 0, 'no Siri LLM external script-path URLs found');
  for (const url of siriLlmUrls) {
    assert(url.startsWith(SIRI_LLM_SCRIPT_PREFIX), 'unexpected Siri LLM script URL: ' + url);
  }
  return siriLlmUrls;
}

function generatedClashDependencies(root, pipeline = loadRoutingPipeline({ root })) {
  const metaRulesPrefix = ensureTrailingSlash(pipeline.metaRulesBase);
  const selfPrefix = ensureTrailingSlash(pipeline.selfRawBase);
  const { source, main } = loadClashScript({ root, console: { log() {}, warn() {}, error() {} } });
  assert(!source.includes('blackmatrix7/ios_rule_script'), 'deprecated blackmatrix7 URL still referenced in Clash_Verge_Rev_Script.js');
  const config = main({ proxies: [testNode('Hong Kong | HK-01')] });
  const specs = [];
  for (const provider of Object.values(config['rule-providers'] || {})) {
    if (typeof provider.url !== 'string') continue;
    assert(!provider.url.includes('blackmatrix7/ios_rule_script'), 'deprecated blackmatrix7 provider URL in Clash config: ' + provider.url);
    if (provider.url.startsWith(metaRulesPrefix) || provider.url.startsWith(selfPrefix)) {
      specs.push((provider.behavior || 'unknown') + ':' + (provider.format || 'yaml') + '\t' + provider.url);
    }
  }
  assert(specs.length > 0, 'no Clash external provider URLs found');
  return unique(specs);
}

function validateMrsWithMihomo(buffer, url, behavior, options = {}) {
  if (typeof options.mrsValidator === 'function') return options.mrsValidator(buffer, url, behavior);
  const mihomoBin = options.mihomoBin || process.env.MIHOMO_BIN || '';
  assert(mihomoBin, 'MIHOMO_BIN is required to validate .mrs payload: ' + url);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mrs-validate-'));
  const suffix = crypto.randomBytes(6).toString('hex');
  const input = path.join(tempDir, 'input-' + suffix + '.mrs');
  const output = path.join(tempDir, 'output-' + suffix + '.txt');
  try {
    fs.writeFileSync(input, buffer);
    const result = spawnSync(mihomoBin, ['convert-ruleset', behavior, 'mrs', input, output], { encoding: 'utf8', timeout: 15000 });
    if (result.error) throw new Error('Mihomo .mrs validation failed to start: ' + result.error.message);
    if (result.status !== 0) throw new Error('Mihomo rejected .mrs payload: ' + String(result.stderr || result.stdout || ('exit ' + result.status)).trim());
    assert(fs.existsSync(output) && fs.statSync(output).isFile() && fs.statSync(output).size > 0, 'Mihomo .mrs conversion returned empty output: ' + url);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function validateDependency(kind, url, content, options = {}) {
  if (kind === 'clash:domain:mrs' || kind === 'clash:ipcidr:mrs') {
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    assertNotHtmlErrorResponse(buffer.subarray(0, Math.min(buffer.length, 512)), url);
    assert(buffer.length >= MIN_MRS_BYTES, 'upstream dependency is unexpectedly small: ' + url + ' (' + buffer.length + ' bytes)');
    assert(buffer.subarray(0, 4).equals(ZSTD_MAGIC), 'Clash .mrs provider is not a valid zstd-compressed MRS payload: ' + url);
    validateMrsWithMihomo(buffer, url, kind === 'clash:domain:mrs' ? 'domain' : 'ipcidr', options);
    return;
  }

  const text = Buffer.isBuffer(content) ? content.toString('utf8') : String(content);
  const bytes = Buffer.byteLength(text, 'utf8');
  assertNotHtmlErrorResponse(text, url);
  assert(bytes >= MIN_BYTES, 'upstream dependency is unexpectedly small: ' + url + ' (' + bytes + ' bytes)');

  if (kind === 'youtube') {
    assert(url.startsWith(YOUTUBE_PREFIX), 'unexpected YouTube script URL: ' + url);
    assert(bytes >= MIN_YOUTUBE_BYTES, 'upstream YouTube script is unexpectedly small: ' + url + ' (' + bytes + ' bytes)');
    new vm.Script(text, { filename: url });
    return;
  }

  if (kind === 'siri-llm') {
    assert(url.startsWith(SIRI_LLM_SCRIPT_PREFIX), 'unexpected Siri LLM script URL: ' + url);
    assert(bytes >= MIN_SIRI_LLM_BYTES, 'upstream Siri LLM script is unexpectedly small: ' + url + ' (' + bytes + ' bytes)');
    new vm.Script(text, { filename: url });
    return;
  }

  if (kind === 'shadowrocket-domain-set') {
    const sourceMatch = /\/geosite-([^/]+)\.list(?:[?#]|$)/.exec(url);
    validateShadowrocketDomainSetText(text, url, { source: sourceMatch ? sourceMatch[1] : '' });
    return;
  }

  if (kind === 'shadowrocket-geoip') {
    validateShadowrocketGeoipText(text, url);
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

async function fetchWithRetry(url, fetchImpl, options = {}) {
  const retryDelayMs = options.retryDelayMs === undefined ? 250 : options.retryDelayMs;
  const binary = Boolean(options.binary);
  const headers = { 'user-agent': USER_AGENT, ...(options.headers || {}) };
  let lastError;
  for (let attempt = 1; attempt <= RETRY_COUNT; attempt++) {
    try {
      const response = await fetchImpl(url, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers
      });
      if (!response || !response.ok) {
        throw new Error('HTTP ' + (response ? response.status : 'unknown'));
      }
      if (binary) {
        if (typeof response.arrayBuffer === 'function') {
          return Buffer.from(await response.arrayBuffer());
        }
        return Buffer.from(await response.text(), 'utf8');
      }
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < RETRY_COUNT && retryDelayMs > 0) {
        await new Promise(resolve => setTimeout(resolve, attempt * retryDelayMs));
      }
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

async function checkSingleRepository(repo, { fetchImpl, headers, logger, retryDelayMs }) {
  const apiUrl = 'https://api.github.com/repos/' + repo;
  logger.info('Checking upstream repository health: ' + repo);
  try {
    const raw = await fetchWithRetry(apiUrl, fetchImpl, { headers, retryDelayMs });
    const data = JSON.parse(raw);
    assert(data && typeof data === 'object' && typeof data.archived === 'boolean',
      'GitHub repository response missing archived flag for ' + repo);
    const disabled = Boolean(data.disabled);
    const pushedAt = typeof data.pushed_at === 'string' ? data.pushed_at : '';
    if (data.archived) {
      return { repo, archived: true, disabled, pushedAt, ok: false, error: 'upstream repository is archived: ' + repo };
    }
    if (disabled) {
      return { repo, archived: false, disabled: true, pushedAt, ok: false, error: 'upstream repository is disabled: ' + repo };
    }
    logger.success('OK: repository active (' + repo + (pushedAt ? ', pushed_at=' + pushedAt : '') + ')');
    return { repo, archived: false, disabled: false, pushedAt, ok: true };
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    return { repo, archived: null, disabled: null, pushedAt: '', ok: false, error: 'repository health check failed for ' + repo + ': ' + message };
  }
}

function repoHeaders(githubToken) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  if (githubToken) headers.Authorization = 'Bearer ' + githubToken;
  return headers;
}

async function checkMonitoredRepositories(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const githubToken = options.githubToken === undefined ? (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '') : options.githubToken;
  const repositories = options.repositories || MONITORED_REPOSITORIES;
  const logger = options.logger || new Logger('[external-deps]');
  const concurrency = options.concurrency || DEFAULT_CONCURRENCY;
  const retryDelayMs = options.retryDelayMs;
  const headers = repoHeaders(githubToken);

  return runWithConcurrency(repositories, concurrency, repo =>
    checkSingleRepository(repo, { fetchImpl, headers, logger, retryDelayMs })
  );
}

function summaryCell(value, limit = 500) {
  let text = Array.from(String(value == null ? '' : value), ch => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : ch;
  }).join('').trim().split(' ').filter(Boolean).join(' ');
  if (text.length > limit) text = text.slice(0, Math.max(0, limit - 1)) + '…';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .split('|').join('&#124;')
    .split('@').join('&#64;')
    .split(String.fromCharCode(96)).join('&#96;');
}

function writeStepSummary(summaryFile, records, repoRecords = []) {
  if (!summaryFile) return;
  const lines = [
    '### External Dependency Check Summary',
    '',
    '| Kind | Source | Bytes | SHA-256 (12) | Status |',
    '|---|---|---:|---|---|'
  ];
  for (const record of records) {
    const shortHash = record.sha256 ? record.sha256.slice(0, 12) : '-';
    const status = record.ok ? 'OK' : '<code>' + summaryCell('FAIL: ' + String(record.error || ''), 500) + '</code>';
    const kind = '<code>' + summaryCell(record.kind, 80) + '</code>';
    lines.push('| ' + kind + ' | ' + summaryCell(record.url, 1000) + ' | ' + (record.bytes == null ? '-' : summaryCell(record.bytes, 40)) + ' | ' + shortHash + ' | ' + status + ' |');
  }
  lines.push('');
  if (repoRecords.length > 0) {
    lines.push(
      '### Upstream Repository Health',
      '',
      '| Repository | Archived | Disabled | Pushed At | Status |',
      '|---|---|---|---|---|'
    );
    for (const repo of repoRecords) {
      const archived = repo.archived === null ? '-' : String(repo.archived);
      const disabled = repo.disabled === null ? '-' : String(repo.disabled);
      const pushedAt = summaryCell(repo.pushedAt || '-', 80);
      const status = repo.ok ? 'OK' : '<code>' + summaryCell('FAIL: ' + String(repo.error || ''), 500) + '</code>';
      lines.push('| ' + summaryCell(repo.repo, 200) + ' | ' + archived + ' | ' + disabled + ' | ' + pushedAt + ' | ' + status + ' |');
    }
    lines.push('');
  }
  fs.appendFileSync(summaryFile, lines.join(String.fromCharCode(10)), 'utf8');
}
async function checkExternalDependencies(options = {}) {
  const root = options.root || DEFAULT_ROOT;
  const youtubeModulePath = path.resolve(options.modulePath || path.join(root, 'YouTube.Enhance.Shadowrocket.sgmodule'));
  const siriLlmModulePath = path.resolve(options.siriLlmModulePath || path.join(root, 'Siri.LLM.shadowrocket.sgmodule'));
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const logger = options.logger || new Logger('[external-deps]');
  const concurrency = options.concurrency || DEFAULT_CONCURRENCY;
  const retryDelayMs = options.retryDelayMs;
  const summaryFile = options.summaryFile !== undefined ? options.summaryFile : process.env.GITHUB_STEP_SUMMARY;
  const githubToken = options.githubToken !== undefined ? options.githubToken : (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '');
  const mihomoBin = options.mihomoBin !== undefined ? options.mihomoBin : (process.env.MIHOMO_BIN || '');
  const mrsValidator = options.mrsValidator;
  const repositories = options.repositories !== undefined ? options.repositories : MONITORED_REPOSITORIES;
  assert(typeof fetchImpl === 'function', 'Node.js fetch is unavailable');

  for (const required of [youtubeModulePath, siriLlmModulePath, path.join(root, 'Shadowrocket_Routing.conf'), path.join(root, 'Clash_Verge_Rev_Script.js'), path.join(root, 'rules', 'routing-pipeline.json')]) {
    assert(fs.existsSync(required) && fs.statSync(required).isFile(), 'required file not found: ' + required);
  }

  const pipeline = loadRoutingPipeline({ root });
  const { youtubeUrls, shadowrocketDomainUrls, shadowrocketGeoipUrls, selfUrls } = extractDependencies(root, youtubeModulePath, pipeline);
  const siriLlmUrls = extractSiriLlmDependencies(root, siriLlmModulePath);
  const clashSpecs = generatedClashDependencies(root, pipeline);
  const rawJobs = [
    ...youtubeUrls.map(url => ({ kind: 'youtube', url })),
    ...siriLlmUrls.map(url => ({ kind: 'siri-llm', url })),
    ...shadowrocketDomainUrls.map(url => ({ kind: 'shadowrocket-domain-set', url })),
    ...shadowrocketGeoipUrls.map(url => ({ kind: 'shadowrocket-geoip', url })),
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
  const headers = repoHeaders(githubToken);

  const combinedTasks = [
    ...uniqueJobs.map(job => ({ type: 'url', job })),
    ...repositories.map(repo => ({ type: 'repo', repo }))
  ];

  const taskResults = await runWithConcurrency(combinedTasks, concurrency, async task => {
    if (task.type === 'repo') {
      return { type: 'repo', result: await checkSingleRepository(task.repo, { fetchImpl, headers, logger, retryDelayMs }) };
    }
    const job = task.job;
    const kindLabel = job.kinds.join('+');
    const binary = job.kinds.some(kind => kind.endsWith(':mrs'));
    logger.info('Checking [' + kindLabel + '] ' + job.url);
    try {
      const content = await fetchWithRetry(job.url, fetchImpl, { binary, retryDelayMs });
      const bytes = Buffer.isBuffer(content) ? content.length : Buffer.byteLength(content, 'utf8');
      const sha256 = crypto.createHash('sha256').update(content).digest('hex');
      const perKindRecords = [];
      for (const kind of job.kinds) {
        try {
          validateDependency(kind, job.url, content, { mihomoBin, mrsValidator });
          perKindRecords.push({ kind, url: job.url, bytes, sha256, ok: true });
        } catch (error) {
          perKindRecords.push({ kind, url: job.url, ok: false, error: 'validation failed for ' + job.url + ': ' + error.message });
        }
      }
      if (perKindRecords.every(item => item.ok)) {
        logger.success('OK: bytes=' + bytes + ' sha256=' + sha256 + ' (' + job.url + ')');
      }
      return { type: 'url', results: perKindRecords };
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      return { type: 'url', results: job.kinds.map(kind => ({ kind, url: job.url, ok: false, error: message })) };
    }
  });

  const records = taskResults.filter(item => item.type === 'url').flatMap(item => item.results);
  const repoRecords = taskResults.filter(item => item.type === 'repo').map(item => item.result);

  writeStepSummary(summaryFile, records, repoRecords);
  const failed = [...records.filter(record => !record.ok), ...repoRecords.filter(repo => !repo.ok)];
  if (failed.length) {
    for (const item of failed) logger.error(item.error);
    const uniqueErrors = [...new Set(failed.map(item => item.error))];
    throw new Error(uniqueErrors.length === 1
      ? uniqueErrors[0]
      : `${uniqueErrors.length} external dependency checks failed:\n- ${uniqueErrors.join('\n- ')}`);
  }

  logger.success('Maasea, SirilLM, MetaCubeX and self-hosted live dependencies are reachable and structurally valid (' + uniqueJobs.length + ' unique URLs, ' + records.length + ' checks, ' + repoRecords.length + ' repos)');
  return uniqueJobs.length;
}

function usage() {
  console.log('Usage: node scripts/check-external-dependencies.js [youtube-module.sgmodule]');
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

module.exports = {
  DEFAULT_ROOT,
  MONITORED_REPOSITORIES,
  ZSTD_MAGIC,
  checkExternalDependencies,
  checkMonitoredRepositories,
  extractDependencies,
  extractSiriLlmDependencies,
  runWithConcurrency,
  validateDependency,
  validateMrsWithMihomo
};
