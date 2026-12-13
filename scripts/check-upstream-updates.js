#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Logger = require('./lib/logger');
const { loadProjectConfig } = require('./lib/project-config');

const DEFAULT_ROOT = path.resolve(__dirname, '..');
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_RETRIES = 2;
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']);
const USER_AGENT = 'shadowrocket-rule-upstream-check';

const SOURCES = Object.freeze({
  shadowrocket: Object.freeze({
    id: 'shadowrocket',
    name: 'Shadowrocket',
    currentKey: 'shadowrocketMinVersion',
    versionPrefix: '',
    appId: '932747118',
    country: 'us'
  }),
  clashVergeRev: Object.freeze({
    id: 'clashVergeRev',
    name: 'Clash Verge Rev',
    currentKey: 'clashVergeRevMinVersion',
    versionPrefix: 'v',
    repository: 'clash-verge-rev/clash-verge-rev'
  }),
  mihomo: Object.freeze({
    id: 'mihomo',
    name: 'Mihomo',
    currentKey: 'mihomoVersion',
    versionPrefix: 'v',
    repository: 'MetaCubeX/mihomo'
  })
});

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function normalizeVersion(value) {
  return String(value == null ? '' : value).trim().replace(/^v/i, '');
}

function parseVersionParts(value, label = 'version') {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(normalizeVersion(value));
  assert(match, label + ' must use 2 to 4 numeric segments (e.g. 2.2.93 or v2.5.10): ' + value);
  return [
    Number(match[1]),
    Number(match[2]),
    Number(match[3] || 0),
    Number(match[4] || 0)
  ];
}

function compareVersions(left, right) {
  const a = parseVersionParts(left);
  const b = parseVersionParts(right);
  for (let index = 0; index < a.length; index++) {
    if (a[index] > b[index]) return 1;
    if (a[index] < b[index]) return -1;
  }
  return 0;
}

function updateType(current, latest) {
  const currentParts = parseVersionParts(current);
  const latestParts = parseVersionParts(latest);
  if (latestParts[0] !== currentParts[0]) return 'major';
  if (latestParts[1] !== currentParts[1]) return 'minor';
  return 'patch';
}

function classifyVersion(current, latest) {
  const comparison = compareVersions(latest, current);
  if (comparison === 0) {
    return {
      status: 'current',
      updateType: null,
      recommendation: '无需跟随'
    };
  }
  if (comparison < 0) {
    return {
      status: 'ahead',
      updateType: null,
      recommendation: '检查上游来源或修正基线'
    };
  }

  const type = updateType(current, latest);
  const recommendation = {
    major: '建议跟随前重点评估兼容性（主版本变化）',
    minor: '建议跟随并核对兼容性（次版本变化）',
    patch: '建议跟随（补丁版本变化）'
  }[type];
  return {
    status: 'update',
    updateType: type,
    recommendation
  };
}

function truncate(value, limit) {
  const text = String(value == null ? '' : value).replace(/\r\n/g, '\n').trim();
  if (text.length <= limit) return text;
  return text.slice(0, Math.max(0, limit - 1)).trimEnd() + '…';
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchJson(url, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const method = String(options.method || 'GET').toUpperCase();
  const defaultRetries = IDEMPOTENT_METHODS.has(method) ? DEFAULT_RETRIES : 0;
  const retries = options.retries === undefined ? defaultRetries : options.retries;
  const retryDelayMs = options.retryDelayMs === undefined ? 500 : options.retryDelayMs;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const headers = options.headers || {};
  assert(typeof fetchImpl === 'function', 'Node.js fetch is unavailable');

  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method,
        headers,
        body: options.body,
        signal: controller.signal,
        redirect: options.redirect || 'follow'
      });
      const text = await response.text();
      if (!response.ok) {
        const error = new Error('HTTP ' + response.status + ' for ' + url + (text ? ': ' + truncate(text, 500) : ''));
        error.status = response.status;
        throw error;
      }
      try {
        return JSON.parse(text);
      } catch (error) {
        const parseError = new Error('invalid JSON from ' + url + ': ' + error.message);
        parseError.retryable = false;
        throw parseError;
      }
    } catch (error) {
      lastError = error;
      const status = error.status;
      const retryable = error.retryable !== false && (
        error.name === 'AbortError' ||
        !Number.isInteger(status) ||
        status === 429 ||
        status >= 500
      );
      if (attempt >= retries || !retryable) throw error;
      if (retryDelayMs > 0) await sleep(retryDelayMs * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

function githubHeaders(githubToken) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': USER_AGENT,
    'X-GitHub-Api-Version': '2022-11-28'
  };
  if (githubToken) headers.Authorization = 'Bearer ' + githubToken;
  return headers;
}

async function fetchShadowrocketRelease(fetchOptions) {
  const source = SOURCES.shadowrocket;
  const url = 'https://itunes.apple.com/lookup?id=' + encodeURIComponent(source.appId) + '&country=' + encodeURIComponent(source.country);
  const data = await fetchJson(url, {
    ...fetchOptions,
    headers: {
      Accept: 'application/json',
      'User-Agent': USER_AGENT
    }
  });
  const results = Array.isArray(data.results) ? data.results : [];
  const app = results.find(item => String(item.trackId) === source.appId);
  assert(app, 'Shadowrocket App Store lookup returned no app record (appId=' + source.appId + ', country=' + source.country + ')');
  assert(app.version, 'Shadowrocket App Store record is missing version');
  return {
    latestVersion: app.version,
    releaseUrl: app.trackViewUrl || 'https://apps.apple.com/us/app/shadowrocket/id' + source.appId,
    publishedAt: app.currentVersionReleaseDate || '',
    notes: app.releaseNotes || ''
  };
}

async function fetchGitHubRelease(fetchOptions, githubToken, source) {
  const url = 'https://api.github.com/repos/' + source.repository + '/releases/latest';
  const data = await fetchJson(url, {
    ...fetchOptions,
    headers: githubHeaders(githubToken)
  });
  assert(data && typeof data.tag_name === 'string' && data.tag_name.trim(), source.name + ' release is missing tag_name');
  assert(!data.draft, source.name + ' latest release is unexpectedly a draft');
  assert(!data.prerelease, source.name + ' latest release is unexpectedly a prerelease');
  return {
    latestVersion: data.tag_name,
    releaseUrl: data.html_url || 'https://github.com/' + source.repository + '/releases/tag/' + encodeURIComponent(data.tag_name),
    publishedAt: data.published_at || '',
    notes: data.body || ''
  };
}

async function collectUpstreamVersions(options = {}) {
  const fetchOptions = {
    fetchImpl: options.fetchImpl || globalThis.fetch,
    retries: options.retries,
    timeoutMs: options.timeoutMs,
    retryDelayMs: options.retryDelayMs
  };
  const githubToken = options.githubToken === undefined ? (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '') : options.githubToken;
  const specs = [SOURCES.shadowrocket, SOURCES.clashVergeRev, SOURCES.mihomo];
  const settled = await Promise.allSettled([
    fetchShadowrocketRelease(fetchOptions),
    fetchGitHubRelease(fetchOptions, githubToken, SOURCES.clashVergeRev),
    fetchGitHubRelease(fetchOptions, githubToken, SOURCES.mihomo)
  ]);

  const results = {};
  const failures = [];
  for (let index = 0; index < specs.length; index++) {
    const spec = specs[index];
    const outcome = settled[index];
    if (outcome.status === 'fulfilled') {
      results[spec.id] = outcome.value;
    } else {
      failures.push({ id: spec.id, name: spec.name, error: outcome.reason });
    }
  }

  if (failures.length) {
    const message = failures.length === 1
      ? failures[0].name + ': ' + failures[0].error.message
      : failures.length + ' upstream checks failed:\n- ' + failures.map(item => item.name + ': ' + item.error.message).join('\n- ');
    const aggregated = new Error(message);
    aggregated.failures = failures;
    aggregated.partialUpstreams = results;
    throw aggregated;
  }

  return results;
}

function formatTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(date).replace(/\//g, '-') + '（Asia/Shanghai）';
}

function statusLabel(source) {
  if (source.status === 'update') return '🔔 有新版本';
  if (source.status === 'ahead') return '⚠ 基线高于上游';
  return '✅ 已对齐';
}

function renderSummary(report) {
  const rows = report.sources.map(source =>
    '| ' + source.name + ' | `' + source.currentDisplay + '` | `' + source.latestDisplay + '` | ' + statusLabel(source) + ' | ' + source.recommendation + ' |'
  );
  const updates = report.sources.filter(source => source.status === 'update');
  const ahead = report.sources.filter(source => source.status === 'ahead');
  let conclusion;
  if (updates.length) {
    conclusion = '发现 ' + updates.length + ' 项上游更新，建议评估并跟随。版本号变化不等于兼容性已确认，请结合发布说明与自动化检查决定。';
  } else if (ahead.length) {
    conclusion = '未发现上游新版本；存在基线高于上游的项目，请检查来源或基线配置。';
  } else {
    conclusion = '未发现上游更新，项目无需跟随。';
  }
  return [
    '## 上游版本检测',
    '',
    '- 检测时间：' + formatTimestamp(report.generatedAt),
    '- 检测范围：Shadowrocket、Clash Verge Rev、Mihomo',
    '',
    '| 项目 | 当前基线 | 上游最新 | 状态 | 建议 |',
    '|---|---|---|---|---|',
    ...rows,
    '',
    '**结论：** ' + conclusion
  ].join('\n');
}

function wrapPlainTextFence(text) {
  const content = String(text == null ? '' : text).replace(/\r\n/g, '\n').trim();
  let maxRun = 2;
  for (const match of content.matchAll(/`+/g)) {
    if (match[0].length > maxRun) maxRun = match[0].length;
  }
  const fence = '`'.repeat(maxRun + 1);
  return fence + 'text\n' + content + '\n' + fence;
}

function renderFailureSummary(config, failures, partialUpstreams = {}, generatedAt = new Date().toISOString()) {
  const failureById = new Map((failures || []).map(item => [item.id, item]));
  const specs = [SOURCES.shadowrocket, SOURCES.clashVergeRev, SOURCES.mihomo];
  const rows = specs.map(spec => {
    const baseline = config && config[spec.currentKey]
      ? '`' + spec.versionPrefix + normalizeVersion(config[spec.currentKey]) + '`'
      : '-';
    const failure = failureById.get(spec.id);
    if (failure) {
      const detail = String(failure.error && failure.error.message || failure.error || 'unknown error').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
      return '| ' + spec.name + ' | ' + baseline + ' | ❌ 检测失败 | ' + truncate(detail, 200) + ' |';
    }
    const fetched = partialUpstreams[spec.id];
    const latest = fetched && fetched.latestVersion
      ? '`' + spec.versionPrefix + normalizeVersion(fetched.latestVersion) + '`'
      : '-';
    return '| ' + spec.name + ' | ' + baseline + ' | ✅ 已获取 | 上游版本：' + latest + ' |';
  });
  return [
    '## 上游版本检测',
    '',
    '- 检测时间：' + formatTimestamp(generatedAt),
    '- 检测范围：Shadowrocket、Clash Verge Rev、Mihomo',
    '',
    '| 项目 | 当前基线 | 状态 | 详情 |',
    '|---|---|---|---|',
    ...rows,
    '',
    '**结论：** 部分或全部上游检测失败，已跳过 Issue 创建与关闭操作。'
  ].join('\n');
}

function renderIssueBody(report) {
  const details = report.sources.map(source => {
    const notes = truncate(source.notes, 1800);
    const lines = [
      '### ' + source.name,
      '',
      '- 当前基线：`' + source.currentDisplay + '`',
      '- 上游最新：`' + source.latestDisplay + '`',
      '- 状态：' + statusLabel(source),
      '- 跟进建议：' + source.recommendation
    ];
    if (source.publishedAt) lines.push('- 发布时间：' + source.publishedAt);
    if (source.releaseUrl) lines.push('- 发布链接：' + source.releaseUrl);
    if (source.status !== 'current' && notes) {
      lines.push(
        '',
        '<details>',
        '<summary>上游发布说明摘录（纯文本）</summary>',
        '',
        wrapPlainTextFence(notes),
        '',
        '</details>'
      );
    }
    return lines.join('\n');
  }).join('\n\n');

  return [
    renderSummary(report),
    '',
    '## 来源明细',
    '',
    details,
    '',
    '## 跟进步骤',
    '',
    '1. 查看对应上游发布说明，确认是否存在配置格式、脚本 API 或客户端行为变化（如暂不跟随，可保持本 Issue 开启以静默，或手动关闭以忽略当前版本组合直至上游再次变化）。',
    '2. 如需跟随，更新 `config.json` 中对应版本基线；Mihomo 还需同步校验和与下载地址。',
    '3. 按项目文档同步 `README.md`、`CHANGELOG.md` 等受影响文档，并运行 `npm run version:sync`。',
    '4. 运行 `npm run check:parallel && npm test`，验证通过后提交推送；本 Issue 可手动关闭，或等待下次定时巡检 / 手动触发工作流时自动关闭。'
  ].join('\n');
}

function buildReport(config, upstreams, generatedAt = new Date().toISOString()) {
  const specs = [SOURCES.shadowrocket, SOURCES.clashVergeRev, SOURCES.mihomo];
  const sources = specs.map(spec => {
    const currentVersion = normalizeVersion(config[spec.currentKey]);
    const upstream = upstreams[spec.id];
    assert(upstream && upstream.latestVersion, spec.name + ' upstream version is missing');
    const latestVersion = normalizeVersion(upstream.latestVersion);
    const classification = classifyVersion(currentVersion, latestVersion);
    return {
      id: spec.id,
      name: spec.name,
      currentVersion,
      currentDisplay: spec.versionPrefix + currentVersion,
      latestVersion,
      latestDisplay: spec.versionPrefix + latestVersion,
      status: classification.status,
      updateType: classification.updateType,
      recommendation: classification.recommendation,
      publishedAt: upstream.publishedAt || '',
      releaseUrl: upstream.releaseUrl || '',
      notes: truncate(upstream.notes, 1800)
    };
  });
  const report = {
    generatedAt,
    sources,
    hasUpdates: sources.some(source => source.status === 'update'),
    hasAttention: sources.some(source => source.status !== 'current')
  };
  report.stateHash = crypto.createHash('sha256').update(JSON.stringify(sources.map(source => ({
    id: source.id,
    currentVersion: source.currentVersion,
    latestVersion: source.latestVersion,
    status: source.status
  })))).digest('hex');
  report.summary = renderSummary(report);
  report.issueBody = renderIssueBody(report);
  return report;
}

async function checkUpstreamUpdates(options = {}) {
  const root = options.root || DEFAULT_ROOT;
  const logger = options.logger || new Logger('[upstream]');
  const config = loadProjectConfig(root);
  const upstreams = await collectUpstreamVersions(options);
  const report = buildReport(config, upstreams, (options.now || new Date()).toISOString());
  logger.success('upstream versions checked (' + report.sources.map(source => source.name + '=' + source.latestDisplay).join(', ') + ')');
  return report;
}

function writeTextFile(filePath, text) {
  assert(filePath, 'file path is required');
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  fs.writeFileSync(filePath, text, 'utf8');
}

function appendTextFile(filePath, text) {
  if (!filePath) return;
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  fs.appendFileSync(filePath, text, 'utf8');
}

function writeGitHubOutputs(filePath, report) {
  if (!filePath) return;
  appendTextFile(filePath, [
    'has_updates=' + report.hasUpdates,
    'has_attention=' + report.hasAttention,
    'state_hash=' + report.stateHash,
    ''
  ].join('\n'));
}

function usage() {
  console.log([
    'Usage: node scripts/check-upstream-updates.js [options]',
    '',
    'Options:',
    '  --output <file>        Write the JSON report to a file',
    '  --summary <file>       Append the Markdown summary to a GitHub step summary',
    '  --github-output <file> Append GitHub Actions step outputs',
    '  --help                 Show this help',
    '',
    'Environment:',
    '  GITHUB_TOKEN / GH_TOKEN  Optional token for the GitHub Releases API'
  ].join('\n'));
}

function parseArgs(argv) {
  const options = { output: '', summary: '', githubOutput: '' };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') return { help: true };
    if (arg === '--output' || arg === '--summary' || arg === '--github-output') {
      const value = argv[++index];
      assert(value && !value.startsWith('--'), 'missing value for ' + arg);
      if (arg === '--output') options.output = value;
      if (arg === '--summary') options.summary = value;
      if (arg === '--github-output') options.githubOutput = value;
      continue;
    }
    throw new Error('unknown argument: ' + arg);
  }
  return { help: false, options };
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    usage();
    return;
  }
  const logger = new Logger('[upstream]');
  let report;
  try {
    report = await checkUpstreamUpdates({ logger });
  } catch (error) {
    if (error && Array.isArray(error.failures) && parsed.options.summary) {
      let config = null;
      try {
        config = loadProjectConfig(DEFAULT_ROOT);
      } catch {
        config = null;
      }
      appendTextFile(parsed.options.summary, renderFailureSummary(config, error.failures, error.partialUpstreams) + '\n\n');
    }
    throw error;
  }
  if (parsed.options.output) writeTextFile(parsed.options.output, JSON.stringify(report, null, 2) + '\n');
  if (parsed.options.summary) appendTextFile(parsed.options.summary, report.summary + '\n\n');
  if (parsed.options.githubOutput) writeGitHubOutputs(parsed.options.githubOutput, report);
  console.log(report.summary);
  if (report.hasUpdates) {
    logger.warn('upstream updates detected; evaluate the release notes before changing baselines');
  } else if (report.hasAttention) {
    logger.warn('baseline is ahead of upstream; verify upstream source or config.json');
  }
}

if (require.main === module) {
  main().catch(error => {
    const logger = new Logger('[upstream]');
    logger.error('FAIL: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  DEFAULT_ROOT,
  SOURCES,
  appendTextFile,
  buildReport,
  checkUpstreamUpdates,
  classifyVersion,
  collectUpstreamVersions,
  compareVersions,
  fetchJson,
  formatTimestamp,
  normalizeVersion,
  parseArgs,
  parseVersionParts,
  renderFailureSummary,
  renderIssueBody,
  renderSummary,
  wrapPlainTextFence,
  writeGitHubOutputs,
  writeTextFile
};
