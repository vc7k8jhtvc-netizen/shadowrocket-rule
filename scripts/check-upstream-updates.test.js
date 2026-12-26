#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  appendTextFile,
  buildReport,
  checkUpstreamUpdates,
  classifyVersion,
  collectUpstreamVersions,
  compareVersions,
  fetchJson,
  parseArgs,
  parseVersionParts,
  renderFailureSummary,
  summarySafeCell,
  wrapPlainTextFence,
  writeGitHubOutputs,
  writeTextFile
} = require('./check-upstream-updates');
const {
  ISSUE_TITLE,
  buildIssueBody,
  extractStateHash,
  isTrustedAuthor,
  manageUpstreamUpdateIssue,
  parseArgs: parseIssueArgs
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
    text: async () => (typeof data === 'string' ? data : JSON.stringify(data))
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

function baseRepositories(overrides = {}) {
  return {
    metaRulesDat: {
      archived: false,
      disabled: false,
      pushedAt: '2026-12-12T11:58:01Z',
      htmlUrl: 'https://github.com/MetaCubeX/meta-rules-dat'
    },
    maaseaSgmodule: {
      archived: false,
      disabled: false,
      pushedAt: '2026-07-19T08:34:04Z',
      htmlUrl: 'https://github.com/Maasea/sgmodule'
    },
    sirilLlm: {
      archived: false,
      disabled: false,
      pushedAt: '2026-12-17T03:35:42Z',
      htmlUrl: 'https://github.com/SirilLM/siri-llm'
    },
    ...overrides
  };
}

function createIssueFetcher(initialOpenIssues = [], initialClosedIssues = []) {
  const calls = [];
  const openIssues = initialOpenIssues.slice();
  const closedIssues = initialClosedIssues.slice();
  const fetchImpl = async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push({ url, method, body: init.body });
    if (method === 'GET') {
      if (url.includes('state=closed')) return response(closedIssues);
      return response(openIssues);
    }
    if (method === 'POST' && /\/issues$/.test(url)) {
      const payload = JSON.parse(init.body);
      const issue = {
        number: openIssues.length + closedIssues.length + 1,
        title: payload.title,
        body: payload.body,
        user: { login: 'github-actions[bot]' },
        author_association: 'NONE'
      };
      openIssues.push(issue);
      return response(issue, 201);
    }
    if (method === 'PATCH') {
      const number = Number(url.split('/').pop());
      const index = openIssues.findIndex(item => item.number === number);
      const payload = JSON.parse(init.body);
      if (index !== -1) {
        Object.assign(openIssues[index], payload);
        if (payload.state === 'closed') {
          const [moved] = openIssues.splice(index, 1);
          closedIssues.unshift(moved);
          return response(moved);
        }
        return response(openIssues[index]);
      }
      return response({});
    }
    if (method === 'POST' && /\/comments$/.test(url)) return response({ id: 1 }, 201);
    throw new Error('unexpected fake GitHub request: ' + method + ' ' + url);
  };
  return { fetchImpl, calls, openIssues, closedIssues };
}

async function expectReject(label, fn, pattern) {
  let caught = null;
  try {
    await fn();
  } catch (error) {
    caught = error;
  }
  assert(caught, label + ': expected rejection');
  if (pattern) assert.match(caught.message, pattern, label);
  return caught;
}

async function testVersionParsingAndClassification() {
  assert.deepStrictEqual(parseVersionParts('2.3'), [2, 3, 0, 0]);
  assert.deepStrictEqual(parseVersionParts('v2.2.93.1'), [2, 2, 93, 1]);
  assert.strictEqual(compareVersions('2.3', '2.2.93'), 1);
  assert.strictEqual(compareVersions('2.3', '2.3.0'), 0);
  assert.strictEqual(compareVersions('2.2.93.1', '2.2.93'), 1);
  assert.strictEqual(compareVersions('3.0', '2.2.93'), 1);
  assert.strictEqual(compareVersions('v2.5.10', '2.5.9'), 1);
  assert.strictEqual(compareVersions('1.19.33', 'v1.19.33'), 0);
  assert.strictEqual(classifyVersion('1.19.33', '1.20.0').updateType, 'minor');
  assert.strictEqual(classifyVersion('1.19.33', '2.0.0').updateType, 'major');
  assert.strictEqual(classifyVersion('1.19.33', '1.19.32').status, 'ahead');
  assert.strictEqual(classifyVersion('2.2.93', '2.3').updateType, 'minor');

  for (const invalid of ['abc', '2', '1.2.3.4.5', 'v2.6.0-rc']) {
    assert.throws(() => parseVersionParts(invalid), /numeric segments/);
  }
}

async function testBuildReportAndIssueBody() {
  const longUnsafeNotes = [
    'Fix by @someone (#3496)',
    '```js',
    'console.log("hi");',
    '<details><summary>nested</summary>',
    'a'.repeat(1900),
    '</details>'
  ].join('\n');

  const report = buildReport(baseConfig(), baseUpstreams({
    shadowrocket: {
      ...baseUpstreams().shadowrocket,
      latestVersion: '2.2.94',
      notes: longUnsafeNotes
    },
    clashVergeRev: {
      ...baseUpstreams().clashVergeRev,
      latestVersion: 'v2.6.0',
      notes: 'Short Clash notes'
    }
  }), '2026-12-13T02:23:00.000Z');

  assert.strictEqual(report.hasUpdates, true);
  assert.strictEqual(report.hasArchivedRepos, false);
  assert.strictEqual(report.hasAttention, true);
  assert.strictEqual(report.sources[0].status, 'update');
  assert.strictEqual(report.sources[0].updateType, 'patch');
  assert.strictEqual(report.sources[1].updateType, 'minor');
  assert.strictEqual(report.sources[2].status, 'current');
  assert.match(report.summary, /发现 2 项上游版本更新/);
  assert.match(report.issueBody, /### Shadowrocket\n\n- 当前基线/);
  assert.match(report.issueBody, /````text\nFix by @someone \(#3496\)/);
  assert.doesNotMatch(report.issueBody, /Mihomo release notes/);
  assert.match(report.issueBody, /## 跟进步骤\n\n1\. 查看对应上游发布说明/);
  assert.match(report.issueBody, /npm run check:parallel/);
  assert.doesNotMatch(report.issueBody, /check:parallel && npm test/);
  assert.strictEqual(report.stateHash.length, 64);

  const aheadReport = buildReport(baseConfig(), baseUpstreams({
    mihomo: { ...baseUpstreams().mihomo, latestVersion: 'v1.19.32' }
  }), '2026-12-13T02:23:00.000Z');
  assert.strictEqual(aheadReport.hasUpdates, false);
  assert.strictEqual(aheadReport.hasAttention, true);
  assert.match(aheadReport.summary, /基线高于上游/);
  assert.match(aheadReport.issueBody, /### Mihomo\n\n- 当前基线/);
  assert.match(aheadReport.issueBody, /Mihomo release notes/);

  // Active repositories must keep hasAttention=false and stateHash stable across pushedAt changes.
  const activeRepoA = buildReport(baseConfig(), baseUpstreams(), '2026-12-13T02:23:00.000Z', baseRepositories());
  const activeRepoB = buildReport(baseConfig(), baseUpstreams(), '2026-12-13T02:23:00.000Z', baseRepositories({
    metaRulesDat: { ...baseRepositories().metaRulesDat, pushedAt: '2026-12-13T08:00:00Z' }
  }));
  assert.strictEqual(activeRepoA.hasArchivedRepos, false);
  assert.strictEqual(activeRepoA.hasAttention, false);
  assert.strictEqual(activeRepoA.stateHash, activeRepoB.stateHash, 'routine upstream push must not churn stateHash');
  assert.match(activeRepoA.summary, /上游仓库状态/);
  assert.match(activeRepoA.summary, /MetaCubeX\/meta-rules-dat/);

  // Archived repository triggers attention even when all client versions are current.
  const archivedReport = buildReport(baseConfig(), baseUpstreams(), '2026-12-13T02:23:00.000Z', baseRepositories({
    metaRulesDat: { ...baseRepositories().metaRulesDat, archived: true }
  }));
  assert.strictEqual(archivedReport.hasUpdates, false);
  assert.strictEqual(archivedReport.hasArchivedRepos, true);
  assert.strictEqual(archivedReport.hasAttention, true);
  assert.notStrictEqual(archivedReport.stateHash, activeRepoA.stateHash);
  assert.match(archivedReport.summary, /已归档/);
  assert.match(archivedReport.issueBody, /## 上游仓库明细/);
  assert.match(archivedReport.issueBody, /迁移至活跃维护的规则或脚本替代源/);

  const archivedSiriReport = buildReport(baseConfig(), baseUpstreams(), '2026-12-13T02:23:00.000Z', baseRepositories({
    sirilLlm: { ...baseRepositories().sirilLlm, archived: true }
  }));
  assert.strictEqual(archivedSiriReport.hasArchivedRepos, true);
  assert.strictEqual(archivedSiriReport.hasAttention, true);
  assert.match(archivedSiriReport.summary, /SirilLM\/siri-llm/);
  assert.match(archivedSiriReport.issueBody, /SirilLM\/siri-llm/);

  const fenced = wrapPlainTextFence('hello ``` world');
  assert.ok(fenced.startsWith('````text\n') && fenced.endsWith('\n````'));
}

async function testFetchRetrySemantics() {
  for (const status of [500, 429]) {
    let attempts = 0;
    const data = await fetchJson('https://example.test/retry', {
      retryDelayMs: 0,
      fetchImpl: async () => {
        attempts++;
        if (attempts < 3) return response({ message: 'temporary' }, status);
        return response({ ok: true });
      }
    });
    assert.deepStrictEqual(data, { ok: true });
    assert.strictEqual(attempts, 3);
  }

  let abortAttempts = 0;
  const abortData = await fetchJson('https://example.test/abort', {
    retryDelayMs: 0,
    fetchImpl: async () => {
      abortAttempts++;
      if (abortAttempts === 1) {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      }
      return response({ ok: true });
    }
  });
  assert.deepStrictEqual(abortData, { ok: true });
  assert.strictEqual(abortAttempts, 2);

  for (const status of [403, 404]) {
    let attempts = 0;
    await expectReject('GET ' + status, () => fetchJson('https://example.test/no-retry', {
      retryDelayMs: 0,
      fetchImpl: async () => {
        attempts++;
        return response({ message: 'denied' }, status);
      }
    }), new RegExp('HTTP ' + status));
    assert.strictEqual(attempts, 1);
  }

  let invalidJsonAttempts = 0;
  await expectReject('invalid JSON', () => fetchJson('https://example.test/bad-json', {
    retryDelayMs: 0,
    fetchImpl: async () => {
      invalidJsonAttempts++;
      return response('<html>not json</html>', 200);
    }
  }), /invalid JSON/);
  assert.strictEqual(invalidJsonAttempts, 1);

  let postAttempts = 0;
  await expectReject('POST 500 no retry', () => fetchJson('https://example.test/post', {
    method: 'POST',
    retryDelayMs: 0,
    fetchImpl: async () => {
      postAttempts++;
      return response({ message: 'err' }, 500);
    }
  }), /HTTP 500/);
  assert.strictEqual(postAttempts, 1);

  let postAbortAttempts = 0;
  await expectReject('POST AbortError no retry', () => fetchJson('https://example.test/post-abort', {
    method: 'POST',
    retryDelayMs: 0,
    fetchImpl: async () => {
      postAbortAttempts++;
      const err = new Error('timeout');
      err.name = 'AbortError';
      throw err;
    }
  }), /timeout/);
  assert.strictEqual(postAbortAttempts, 1);
}

async function testNetworkCollectionAndFailures() {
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
      if (url.includes('/repos/MetaCubeX/mihomo/releases/latest')) {
        return response({ tag_name: 'v1.19.33', html_url: 'https://github.com/MetaCubeX/mihomo/releases/tag/v1.19.33', published_at: '2026-10-01T00:00:00Z', body: 'Mihomo notes' });
      }
      if (url.endsWith('/repos/MetaCubeX/meta-rules-dat')) {
        return response({ full_name: 'MetaCubeX/meta-rules-dat', archived: false, disabled: false, pushed_at: '2026-12-12T11:58:01Z', html_url: 'https://github.com/MetaCubeX/meta-rules-dat' });
      }
      if (url.endsWith('/repos/Maasea/sgmodule')) {
        return response({ full_name: 'Maasea/sgmodule', archived: false, disabled: false, pushed_at: '2026-07-19T08:34:04Z', html_url: 'https://github.com/Maasea/sgmodule' });
      }
      if (url.endsWith('/repos/SirilLM/siri-llm')) {
        return response({ full_name: 'SirilLM/siri-llm', archived: false, disabled: false, pushed_at: '2026-12-17T03:35:42Z', html_url: 'https://github.com/SirilLM/siri-llm' });
      }
      throw new Error('unexpected URL: ' + url);
    };

    const report = await checkUpstreamUpdates({
      root: temp,
      fetchImpl,
      githubToken: 'test-token',
      retryDelayMs: 0,
      now: new Date('2026-12-13T02:23:00.000Z'),
      logger: silentLogger
    });
    assert.strictEqual(calls.length, 6);
    assert.ok(calls.every(call => call.headers.Authorization === 'Bearer test-token' || call.url.includes('itunes.apple.com')));
    assert.strictEqual(report.hasUpdates, true);
    assert.strictEqual(report.hasArchivedRepos, false);
    assert.strictEqual(report.sources[0].latestVersion, '2.2.94');
    assert.strictEqual(report.repositories.length, 3);

    await expectReject('draft release', () => collectUpstreamVersions({
      retryDelayMs: 0,
      fetchImpl: async url => {
        if (url.includes('clash-verge-rev')) return response({ tag_name: 'v2.6.0', draft: true, prerelease: false });
        return fetchImpl(url);
      }
    }), /draft/);

    await expectReject('prerelease', () => collectUpstreamVersions({
      retryDelayMs: 0,
      fetchImpl: async url => {
        if (url.includes('/repos/MetaCubeX/mihomo/releases/latest')) return response({ tag_name: 'v1.20.0-alpha', draft: false, prerelease: true });
        return fetchImpl(url);
      }
    }), /prerelease/);

    await expectReject('missing trackId', () => collectUpstreamVersions({
      retryDelayMs: 0,
      fetchImpl: async url => {
        if (url.includes('itunes.apple.com')) return response({ resultCount: 1, results: [{ trackId: 123, version: '1.0.0' }] });
        return fetchImpl(url);
      }
    }), /no app record/);

    const repoErr = await expectReject('repo check failure', () => checkUpstreamUpdates({
      root: temp,
      retryDelayMs: 0,
      retries: 0,
      fetchImpl: async url => {
        if (url.endsWith('/repos/Maasea/sgmodule')) return response({ message: 'not found' }, 404);
        return fetchImpl(url);
      },
      logger: silentLogger
    }), /Maasea\/sgmodule/);
    assert.strictEqual(repoErr.failures.length, 1);
    assert.strictEqual(repoErr.partialRepositories.metaRulesDat.archived, false);
    assert.strictEqual(repoErr.partialRepositories.sirilLlm.archived, false);

    const multiErr = await expectReject('multiple failures aggregated', () => checkUpstreamUpdates({
      root: temp,
      retryDelayMs: 0,
      retries: 0,
      fetchImpl: async url => {
        if (url.includes('itunes.apple.com')) return response({ results: [] });
        if (url.includes('clash-verge-rev')) return response({ message: 'rate limited' }, 403);
        if (url.endsWith('/repos/MetaCubeX/meta-rules-dat')) return response({ message: 'server error' }, 500);
        return fetchImpl(url);
      },
      logger: silentLogger
    }), /3 upstream checks failed/);
    assert.strictEqual(multiErr.failures.length, 3);
    assert.strictEqual(multiErr.partialUpstreams.mihomo.latestVersion, 'v1.19.33');
    assert.strictEqual(multiErr.partialRepositories.maaseaSgmodule.archived, false);
    assert.strictEqual(multiErr.partialRepositories.sirilLlm.archived, false);

    const failureMd = renderFailureSummary(
      baseConfig(),
      multiErr.failures,
      multiErr.partialUpstreams,
      '2026-12-13T02:23:00.000Z',
      multiErr.partialRepositories
    );
    assert.match(failureMd, /❌ 检测失败/);
    assert.match(failureMd, /✅ 已获取/);
    assert.match(failureMd, /✅ 活跃/);
    assert.match(failureMd, /已跳过 Issue 创建与关闭操作/);
    const safeCell = summarySafeCell('[phish](https://evil.invalid) @evil | <img src=x>', 200);
    assert(!safeCell.includes('@evil') && safeCell.includes('&#64;evil'), 'summary cell must entity-encode mentions');
    assert(!safeCell.includes('|') && safeCell.includes('&#124;'), 'summary cell must entity-encode table pipes');
    assert(!safeCell.includes('<img') && safeCell.includes('&lt;img'), 'summary cell must HTML-escape untrusted markup');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function testIssueManager() {
  const updateReport = buildReport(baseConfig(), baseUpstreams({
    shadowrocket: { ...baseUpstreams().shadowrocket, latestVersion: '2.2.94' }
  }), '2026-12-13T02:23:00.000Z');
  const nextUpdateReport = buildReport(baseConfig(), baseUpstreams({
    shadowrocket: { ...baseUpstreams().shadowrocket, latestVersion: '2.2.95' }
  }), '2026-12-13T02:23:00.000Z');
  const aheadReport = buildReport(baseConfig(), baseUpstreams({
    mihomo: { ...baseUpstreams().mihomo, latestVersion: 'v1.19.32' }
  }), '2026-12-13T02:23:00.000Z');
  const archivedRepoReport = buildReport(baseConfig(), baseUpstreams(), '2026-12-13T02:23:00.000Z', baseRepositories({
    maaseaSgmodule: { ...baseRepositories().maaseaSgmodule, archived: true }
  }));
  const noUpdateReport = buildReport(baseConfig(), baseUpstreams(), '2026-12-13T02:23:00.000Z', baseRepositories());

  // Create returns actual issueNumber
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
  assert.strictEqual(createResult.issueNumber, 1);
  assert.strictEqual(created.openIssues.length, 1);
  assert.strictEqual(created.openIssues[0].title, ISSUE_TITLE);
  assert.strictEqual(extractStateHash(created.openIssues[0].body), updateReport.stateHash);

  // Archived repository alone triggers issue creation even when hasUpdates is false
  const archivedOpen = createIssueFetcher([]);
  const archivedIssueResult = await manageUpstreamUpdateIssue({
    report: archivedRepoReport,
    repository: 'owner/repo',
    githubToken: 'test-token',
    apiUrl: 'https://api.example.test',
    fetchImpl: archivedOpen.fetchImpl,
    logger: silentLogger
  });
  assert.strictEqual(archivedIssueResult.action, 'created');
  assert.strictEqual(archivedIssueResult.issueNumber, 1);
  assert.match(archivedOpen.openIssues[0].body, /Maasea\/sgmodule/);

  // Unchanged skips writes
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

  // Updated even when trusted issue title was customized (matched by state marker)
  const changed = createIssueFetcher([{
    number: 7,
    title: 'Custom title by maintainer',
    body: buildIssueBody(updateReport),
    user: { login: 'owner' },
    author_association: 'OWNER'
  }]);
  const changedResult = await manageUpstreamUpdateIssue({
    report: nextUpdateReport,
    repository: 'owner/repo',
    githubToken: 'test-token',
    apiUrl: 'https://api.example.test',
    fetchImpl: changed.fetchImpl,
    logger: silentLogger
  });
  assert.strictEqual(changedResult.action, 'updated');
  assert.ok(changed.calls.some(call => call.method === 'PATCH'));
  assert.ok(changed.calls.some(call => call.method === 'POST' && call.url.endsWith('/comments')));

  // Closed: PATCH closed MUST precede POST comment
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
  const writeCalls = closed.calls.filter(call => call.method !== 'GET');
  assert.strictEqual(writeCalls.length, 2);
  assert.strictEqual(writeCalls[0].method, 'PATCH');
  assert.strictEqual(writeCalls[0].body, JSON.stringify({ state: 'closed' }));
  assert.strictEqual(writeCalls[1].method, 'POST');
  assert.ok(writeCalls[1].url.endsWith('/comments'));

  // None: no open issue and no updates -> zero writes
  const none = createIssueFetcher([]);
  const noneResult = await manageUpstreamUpdateIssue({
    report: noUpdateReport,
    repository: 'owner/repo',
    githubToken: 'test-token',
    apiUrl: 'https://api.example.test',
    fetchImpl: none.fetchImpl,
    logger: silentLogger
  });
  assert.strictEqual(noneResult.action, 'none');
  assert.strictEqual(none.calls.filter(c => c.method !== 'GET').length, 0);

  // Ahead triggers creation and does NOT close open issue
  const aheadOpen = createIssueFetcher([]);
  const aheadResult = await manageUpstreamUpdateIssue({
    report: aheadReport,
    repository: 'owner/repo',
    githubToken: 'test-token',
    apiUrl: 'https://api.example.test',
    fetchImpl: aheadOpen.fetchImpl,
    logger: silentLogger
  });
  assert.strictEqual(aheadResult.action, 'created');
  assert.strictEqual(aheadResult.issueNumber, 1);

  // Dry run performs zero write requests across create / update / close
  for (const [scenario, fetcher, report] of [
    ['dry-create', createIssueFetcher([]), updateReport],
    ['dry-update', createIssueFetcher([{ number: 9, title: ISSUE_TITLE, body: 'old' }]), updateReport],
    ['dry-close', createIssueFetcher([{ number: 9, title: ISSUE_TITLE, body: 'old' }]), noUpdateReport]
  ]) {
    const res = await manageUpstreamUpdateIssue({
      report,
      repository: 'owner/repo',
      githubToken: 'test-token',
      apiUrl: 'https://api.example.test',
      fetchImpl: fetcher.fetchImpl,
      dryRun: true,
      logger: silentLogger
    });
    assert.strictEqual(fetcher.calls.filter(c => c.method !== 'GET').length, 0, scenario + ' must not write');
    assert.ok(res.action);
  }

  // Ignores PR entries & untrusted external authors
  assert.strictEqual(isTrustedAuthor({ user: { login: 'stranger' }, author_association: 'NONE' }, 'owner/repo'), false);
  assert.strictEqual(isTrustedAuthor({ user: { login: 'github-actions[bot]' }, author_association: 'NONE' }, 'owner/repo'), true);
  const spoofed = createIssueFetcher([
    { number: 3, title: ISSUE_TITLE, body: buildIssueBody(updateReport), pull_request: {} },
    { number: 4, title: ISSUE_TITLE, body: buildIssueBody(updateReport), user: { login: 'stranger' }, author_association: 'NONE' }
  ]);
  const spoofResult = await manageUpstreamUpdateIssue({
    report: updateReport,
    repository: 'owner/repo',
    githubToken: 'test-token',
    apiUrl: 'https://api.example.test',
    fetchImpl: spoofed.fetchImpl,
    logger: silentLogger
  });
  assert.strictEqual(spoofResult.action, 'created');
  assert.strictEqual(spoofed.openIssues.length, 3);

  // Skips re-creating when a trusted closed issue matches stateHash; creates when hash changes
  const dismissed = createIssueFetcher([], [{
    number: 12,
    title: ISSUE_TITLE,
    body: buildIssueBody(updateReport),
    user: { login: 'github-actions[bot]' },
    author_association: 'NONE'
  }]);
  const skippedResult = await manageUpstreamUpdateIssue({
    report: updateReport,
    repository: 'owner/repo',
    githubToken: 'test-token',
    apiUrl: 'https://api.example.test',
    fetchImpl: dismissed.fetchImpl,
    logger: silentLogger
  });
  assert.strictEqual(skippedResult.action, 'skipped');
  assert.strictEqual(skippedResult.issueNumber, 12);
  assert.strictEqual(dismissed.calls.filter(c => c.method !== 'GET').length, 0);

  const reopenedResult = await manageUpstreamUpdateIssue({
    report: nextUpdateReport,
    repository: 'owner/repo',
    githubToken: 'test-token',
    apiUrl: 'https://api.example.test',
    fetchImpl: dismissed.fetchImpl,
    logger: silentLogger
  });
  assert.strictEqual(reopenedResult.action, 'created');
  assert.strictEqual(dismissed.openIssues.length, 1);
}

async function testCliHelpers() {
  const parsed = parseArgs(['--output', 'out.json', '--summary', 'sum.md', '--github-output', 'gh.out']);
  assert.strictEqual(parsed.help, false);
  assert.deepStrictEqual(parsed.options, { output: 'out.json', summary: 'sum.md', githubOutput: 'gh.out' });
  assert.throws(() => parseArgs(['--unknown']), /unknown argument/);
  assert.throws(() => parseArgs(['--output']), /missing value/);

  const issueParsed = parseIssueArgs(['--report', 'rep.json', '--dry-run', '--repository', 'a/b']);
  assert.strictEqual(issueParsed.help, false);
  assert.strictEqual(issueParsed.options.dryRun, true);
  assert.strictEqual(issueParsed.options.repository, 'a/b');
  assert.throws(() => parseIssueArgs(['--bad']), /unknown argument/);

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'upstream-cli-'));
  try {
    const outFile = path.join(temp, 'nested', 'out.txt');
    writeTextFile(outFile, 'hello');
    appendTextFile(outFile, ' world\n');
    assert.strictEqual(fs.readFileSync(outFile, 'utf8'), 'hello world\n');

    const ghFile = path.join(temp, 'gh-out.txt');
    writeGitHubOutputs(ghFile, { hasUpdates: true, hasArchivedRepos: false, hasAttention: true, stateHash: 'a'.repeat(64) });
    const ghText = fs.readFileSync(ghFile, 'utf8');
    assert.match(ghText, /has_updates=true/);
    assert.match(ghText, /has_archived_repos=false/);
    assert.match(ghText, /has_attention=true/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function main() {
  await testVersionParsingAndClassification();
  await testBuildReportAndIssueBody();
  await testFetchRetrySemantics();
  await testNetworkCollectionAndFailures();
  await testIssueManager();
  await testCliHelpers();
  console.log('PASS: upstream update checker regressions');
}

main().catch(error => {
  console.error('FAIL: ' + error.message);
  process.exitCode = 1;
});
