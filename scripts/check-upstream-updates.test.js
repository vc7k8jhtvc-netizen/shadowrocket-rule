#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  buildReport,
  checkUpstreamUpdates,
  classifyVersion,
  compareVersions
} = require('./check-upstream-updates');
const {
  ISSUE_TITLE,
  buildIssueBody,
  manageUpstreamUpdateIssue
} = require('./manage-upstream-update-issue');

const silentLogger = {
  info() {},
  success() {},
  warn() {},
  error() {},
  debug() {}
};

function response(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(data)
  };
}

function baseConfig() {
  return {
    scriptVersion: 'v1.0.0',
    mihomoVersion: 'v1.19.33',
    mihomoChecksum: '0'.repeat(64),
    mihomoDownloadUrl: 'https://example.invalid/mihomo-v1.19.33.gz',
    shadowrocketMinVersion: '2.2.93',
    clashVergeRevMinVersion: '2.5.10',
    nodeMinVersion: '20.0.0'
  };
}

function baseUpstreams(overrides = {}) {
  return {
    shadowrocket: {
      latestVersion: '2.2.93',
      releaseUrl: 'https://apps.apple.com/us/app/shadowrocket/id932747118',
      publishedAt: '2026-10-29T03:15:39Z',
      notes: 'Shadowrocket release notes'
    },
    clashVergeRev: {
      latestVersion: 'v2.5.10',
      releaseUrl: 'https://github.com/clash-verge-rev/clash-verge-rev/releases/tag/v2.5.10',
      publishedAt: '2026-10-01T00:00:00Z',
      notes: 'Clash Verge release notes'
    },
    mihomo: {
      latestVersion: 'v1.19.33',
      releaseUrl: 'https://github.com/MetaCubeX/mihomo/releases/tag/v1.19.33',
      publishedAt: '2026-10-01T00:00:00Z',
      notes: 'Mihomo release notes'
    },
    ...overrides
  };
}

function createIssueFetcher(initialIssues = []) {
  const calls = [];
  const issues = initialIssues.slice();
  const fetchImpl = async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push({ url, method, body: init.body });
    if (method === 'GET') return response(issues);
    if (method === 'POST' && /\/issues$/.test(url)) {
      const payload = JSON.parse(init.body);
      const issue = { number: issues.length + 1, title: payload.title, body: payload.body };
      issues.push(issue);
      return response(issue, 201);
    }
    if (method === 'PATCH') {
      const number = Number(url.split('/').pop());
      const issue = issues.find(item => item.number === number);
      const payload = JSON.parse(init.body);
      if (issue) Object.assign(issue, payload);
      return response(issue || {});
    }
    if (method === 'POST' && /\/comments$/.test(url)) return response({ id: 1 }, 201);
    throw new Error('unexpected fake GitHub request: ' + method + ' ' + url);
  };
  return { fetchImpl, calls, issues };
}

async function testBuildReport() {
  const report = buildReport(baseConfig(), baseUpstreams({
    shadowrocket: {
      ...baseUpstreams().shadowrocket,
      latestVersion: '2.2.94'
    },
    clashVergeRev: {
      ...baseUpstreams().clashVergeRev,
      latestVersion: 'v2.6.0'
    }
  }), '2026-12-13T02:23:00.000Z');

  assert.strictEqual(report.hasUpdates, true);
  assert.strictEqual(report.sources[0].status, 'update');
  assert.strictEqual(report.sources[0].updateType, 'patch');
  assert.strictEqual(report.sources[1].updateType, 'minor');
  assert.strictEqual(report.sources[2].status, 'current');
  assert.match(report.summary, /发现 2 项上游更新/);
  assert.match(report.issueBody, /Shadowrocket/);
  assert.strictEqual(report.stateHash.length, 64);
}

async function testVersionClassification() {
  assert.strictEqual(compareVersions('v2.5.10', '2.5.9'), 1);
  assert.strictEqual(compareVersions('1.19.33', 'v1.19.33'), 0);
  assert.strictEqual(classifyVersion('1.19.33', '1.20.0').updateType, 'minor');
  assert.strictEqual(classifyVersion('1.19.33', '2.0.0').updateType, 'major');
  assert.strictEqual(classifyVersion('1.19.33', '1.19.32').status, 'ahead');
}

async function testNetworkCollection() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'upstream-check-'));
  try {
    fs.writeFileSync(path.join(temp, 'config.json'), JSON.stringify(baseConfig()), 'utf8');
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
      calls.push({ url, headers: init.headers || {} });
      if (url.includes('itunes.apple.com')) {
        return response({ resultCount: 1, results: [{ trackId: 932747118, version: '2.2.94', trackViewUrl: 'https://apps.apple.com/us/app/shadowrocket/id932747118', currentVersionReleaseDate: '2026-12-01', releaseNotes: 'Apple notes' }] });
      }
      if (url.includes('clash-verge-rev')) {
        return response({ tag_name: 'v2.6.0', html_url: 'https://github.com/clash-verge-rev/clash-verge-rev/releases/tag/v2.6.0', published_at: '2026-12-01T00:00:00Z', body: 'Clash notes' });
      }
      if (url.includes('MetaCubeX')) {
        return response({ tag_name: 'v1.19.33', html_url: 'https://github.com/MetaCubeX/mihomo/releases/tag/v1.19.33', published_at: '2026-10-01T00:00:00Z', body: 'Mihomo notes' });
      }
      throw new Error('unexpected URL: ' + url);
    };

    const report = await checkUpstreamUpdates({
      root: temp,
      fetchImpl,
      githubToken: 'test-token',
      now: new Date('2026-12-13T02:23:00.000Z'),
      logger: silentLogger
    });
    assert.strictEqual(calls.length, 3);
    assert.ok(calls.every(call => call.headers.Authorization === 'Bearer test-token' || call.url.includes('itunes.apple.com')));
    assert.strictEqual(report.hasUpdates, true);
    assert.strictEqual(report.sources[0].latestVersion, '2.2.94');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function testIssueManager() {
  const updateReport = buildReport(baseConfig(), baseUpstreams({
    shadowrocket: { ...baseUpstreams().shadowrocket, latestVersion: '2.2.94' }
  }), '2026-12-13T02:23:00.000Z');
  const noUpdateReport = buildReport(baseConfig(), baseUpstreams(), '2026-12-13T02:23:00.000Z');

  const created = createIssueFetcher([]);
  const createResult = await manageUpstreamUpdateIssue({
    report: updateReport,
    repository: 'owner/repo',
    githubToken: 'test-token',
    apiUrl: 'https://api.example.test',
    fetchImpl: created.fetchImpl,
    logger: silentLogger
  });
  assert.strictEqual(createResult.action, 'created');
  assert.strictEqual(created.issues.length, 1);
  assert.strictEqual(created.issues[0].title, ISSUE_TITLE);
  assert.match(created.issues[0].body, /upstream-update-state:/);

  const unchanged = createIssueFetcher([{ number: 7, title: ISSUE_TITLE, body: buildIssueBody(updateReport) }]);
  const unchangedResult = await manageUpstreamUpdateIssue({
    report: updateReport,
    repository: 'owner/repo',
    githubToken: 'test-token',
    apiUrl: 'https://api.example.test',
    fetchImpl: unchanged.fetchImpl,
    logger: silentLogger
  });
  assert.strictEqual(unchangedResult.action, 'unchanged');
  assert.strictEqual(unchanged.calls.length, 1);

  const changed = createIssueFetcher([{ number: 7, title: ISSUE_TITLE, body: 'old body' }]);
  const changedResult = await manageUpstreamUpdateIssue({
    report: updateReport,
    repository: 'owner/repo',
    githubToken: 'test-token',
    apiUrl: 'https://api.example.test',
    fetchImpl: changed.fetchImpl,
    logger: silentLogger
  });
  assert.strictEqual(changedResult.action, 'updated');
  assert.ok(changed.calls.some(call => call.method === 'PATCH'));
  assert.ok(changed.calls.some(call => call.method === 'POST' && call.url.endsWith('/comments')));

  const closed = createIssueFetcher([{ number: 7, title: ISSUE_TITLE, body: 'old body' }]);
  const closeResult = await manageUpstreamUpdateIssue({
    report: noUpdateReport,
    repository: 'owner/repo',
    githubToken: 'test-token',
    apiUrl: 'https://api.example.test',
    fetchImpl: closed.fetchImpl,
    logger: silentLogger
  });
  assert.strictEqual(closeResult.action, 'closed');
  assert.ok(closed.calls.some(call => call.method === 'PATCH' && call.body === JSON.stringify({ state: 'closed' })));
}

async function main() {
  await testBuildReport();
  await testVersionClassification();
  await testNetworkCollection();
  await testIssueManager();
  console.log('PASS: upstream update checker regressions');
}

main().catch(error => {
  console.error('FAIL: ' + error.message);
  process.exitCode = 1;
});