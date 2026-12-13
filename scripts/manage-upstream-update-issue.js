#!/usr/bin/env node
'use strict';

const fs = require('fs');
const Logger = require('./lib/logger');
const { fetchJson } = require('./check-upstream-updates');

const ISSUE_TITLE = '[自动化] 上游客户端基线需要评估';
const DEFAULT_API_URL = 'https://api.github.com';
const USER_AGENT = 'shadowrocket-rule-upstream-issue';
const STATE_MARKER_REGEX = /<!-- upstream-update-state:([0-9a-f]{64}) -->/;
const TRUSTED_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function apiHeaders(githubToken) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: 'Bearer ' + githubToken,
    'Content-Type': 'application/json',
    'User-Agent': USER_AGENT,
    'X-GitHub-Api-Version': '2022-11-28'
  };
}

function stateMarker(stateHash) {
  return '<!-- upstream-update-state:' + stateHash + ' -->';
}

function extractStateHash(body) {
  const match = STATE_MARKER_REGEX.exec(String(body || ''));
  return match ? match[1] : '';
}

function isTrustedAuthor(issue, repository) {
  if (!issue || typeof issue !== 'object') return false;
  const login = issue.user && typeof issue.user.login === 'string' ? issue.user.login.trim().toLowerCase() : '';
  const association = typeof issue.author_association === 'string' ? issue.author_association.trim().toUpperCase() : '';
  if (!login && !association) return true;
  const owner = String(repository || '').split('/')[0].trim().toLowerCase();
  if (login === 'github-actions[bot]' || (owner && login === owner)) return true;
  return TRUSTED_ASSOCIATIONS.has(association);
}

function isManagedIssue(issue, repository) {
  if (!issue || issue.pull_request) return false;
  if (!isTrustedAuthor(issue, repository)) return false;
  return Boolean(extractStateHash(issue.body)) || issue.title === ISSUE_TITLE;
}

function buildIssueBody(report) {
  assert(report && typeof report.issueBody === 'string' && report.issueBody.trim(), 'report.issueBody is required');
  assert(typeof report.stateHash === 'string' && /^[0-9a-f]{64}$/.test(report.stateHash), 'report.stateHash must be a SHA-256 digest');
  return report.issueBody.trimEnd() + '\n\n' + stateMarker(report.stateHash) + '\n';
}

async function findManagedIssue(options, state, maxPages = 5) {
  const perPage = state === 'closed' ? 30 : 100;
  const sortQuery = state === 'closed' ? '&sort=updated&direction=desc' : '';
  for (let page = 1; page <= maxPages; page++) {
    const url = options.apiUrl + '/repos/' + options.repository + '/issues?state=' + encodeURIComponent(state) + sortQuery + '&per_page=' + perPage + '&page=' + page;
    const issues = await fetchJson(url, {
      fetchImpl: options.fetchImpl,
      retries: options.retries,
      retryDelayMs: options.retryDelayMs,
      headers: apiHeaders(options.githubToken)
    });
    assert(Array.isArray(issues), 'GitHub issues response must be an array');
    const managed = issues.filter(issue => isManagedIssue(issue, options.repository));
    const match = managed.find(issue => Boolean(extractStateHash(issue.body))) || managed[0] || null;
    if (match) return match;
    if (issues.length < perPage) break;
  }
  return null;
}

async function findOpenIssue(options) {
  return findManagedIssue(options, 'open', 5);
}

async function findClosedIssue(options) {
  return findManagedIssue(options, 'closed', 1);
}

async function request(options, method, url, body) {
  return fetchJson(url, {
    fetchImpl: options.fetchImpl,
    retries: options.retries,
    retryDelayMs: options.retryDelayMs,
    method,
    headers: apiHeaders(options.githubToken),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function manageUpstreamUpdateIssue(options = {}) {
  const logger = options.logger || new Logger('[upstream-issue]');
  const repository = options.repository || process.env.GITHUB_REPOSITORY;
  const githubToken = options.githubToken || process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const apiUrl = String(options.apiUrl || process.env.GITHUB_API_URL || DEFAULT_API_URL).replace(/\/+$/, '');
  const report = options.report;
  const dryRun = Boolean(options.dryRun);

  assert(report && typeof report === 'object', 'report is required');
  assert(typeof report.hasUpdates === 'boolean', 'report.hasUpdates must be boolean');
  if (report.hasAttention !== undefined) {
    assert(typeof report.hasAttention === 'boolean', 'report.hasAttention must be boolean');
    assert(!report.hasUpdates || report.hasAttention, 'report.hasAttention must be true when report.hasUpdates is true');
  }
  const needsAttention = typeof report.hasAttention === 'boolean' ? report.hasAttention : report.hasUpdates;
  assert(repository && /^[^/]+\/[^/]+$/.test(repository), 'GITHUB_REPOSITORY must use owner/repo');
  assert(githubToken, 'GITHUB_TOKEN or GH_TOKEN is required');

  const requestOptions = {
    apiUrl,
    repository,
    githubToken,
    fetchImpl: options.fetchImpl,
    retries: options.retries,
    retryDelayMs: options.retryDelayMs
  };
  const issue = await findOpenIssue(requestOptions);
  const body = needsAttention ? buildIssueBody(report) : '';

  if (needsAttention) {
    if (!issue) {
      const closedIssue = await findClosedIssue(requestOptions);
      if (closedIssue && extractStateHash(closedIssue.body) === report.stateHash) {
        logger.info('upstream update issue #' + closedIssue.number + ' was already closed for the current state; skipping creation');
        return { action: 'skipped', issueNumber: closedIssue.number };
      }

      let issueNumber = null;
      if (!dryRun) {
        const created = await request(requestOptions, 'POST', apiUrl + '/repos/' + repository + '/issues', {
          title: ISSUE_TITLE,
          body
        });
        issueNumber = created && Number.isInteger(created.number) ? created.number : null;
      }
      logger.success('upstream update issue ' + (issueNumber ? '#' + issueNumber + ' ' : '') + 'created' + (dryRun ? ' (dry run)' : ''));
      return { action: 'created', issueNumber };
    }

    if (extractStateHash(issue.body) === report.stateHash) {
      logger.info('upstream update issue #' + issue.number + ' is unchanged');
      return { action: 'unchanged', issueNumber: issue.number };
    }

    if (!dryRun) {
      await request(requestOptions, 'PATCH', apiUrl + '/repos/' + repository + '/issues/' + issue.number, { body });
      await request(requestOptions, 'POST', apiUrl + '/repos/' + repository + '/issues/' + issue.number + '/comments', {
        body: '检测到上游版本状态变化，已更新本 Issue。\n\n' + report.summary
      });
    }
    logger.success('upstream update issue #' + issue.number + ' updated' + (dryRun ? ' (dry run)' : ''));
    return { action: 'updated', issueNumber: issue.number };
  }

  if (!issue) {
    logger.info('no upstream update issue to close');
    return { action: 'none', issueNumber: null };
  }

  if (!dryRun) {
    await request(requestOptions, 'PATCH', apiUrl + '/repos/' + repository + '/issues/' + issue.number, { state: 'closed' });
    await request(requestOptions, 'POST', apiUrl + '/repos/' + repository + '/issues/' + issue.number + '/comments', {
      body: '上游基线已与当前检测到的最新版本对齐，自动关闭本 Issue。'
    });
  }
  logger.success('upstream update issue #' + issue.number + ' closed' + (dryRun ? ' (dry run)' : ''));
  return { action: 'closed', issueNumber: issue.number };
}

function usage() {
  console.log([
    'Usage: node scripts/manage-upstream-update-issue.js --report <file> [options]',
    '',
    'Options:',
    '  --report <file>    JSON report produced by check-upstream-updates.js',
    '  --repository <o/r> Repository override (default: GITHUB_REPOSITORY)',
    '  --api-url <url>    GitHub API URL override (default: GITHUB_API_URL)',
    '  --dry-run          Read GitHub state but do not create/update/close an issue',
    '  --help             Show this help',
    '',
    'Environment:',
    '  GITHUB_TOKEN / GH_TOKEN  Token with issues: write permission',
    '  GITHUB_REPOSITORY        owner/repo (set automatically in GitHub Actions)'
  ].join('\n'));
}

function parseArgs(argv) {
  const options = { report: '', repository: '', apiUrl: '', dryRun: false };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') return { help: true, options };
    if (arg === '--dry-run') {
      options.dryRun = true;
      continue;
    }
    if (arg === '--report' || arg === '--repository' || arg === '--api-url') {
      const value = argv[++index];
      assert(value && !value.startsWith('--'), 'missing value for ' + arg);
      if (arg === '--report') options.report = value;
      if (arg === '--repository') options.repository = value;
      if (arg === '--api-url') options.apiUrl = value;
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
  assert(parsed.options.report, '--report is required');
  const report = JSON.parse(fs.readFileSync(parsed.options.report, 'utf8'));
  const result = await manageUpstreamUpdateIssue({
    report,
    repository: parsed.options.repository || undefined,
    apiUrl: parsed.options.apiUrl || undefined,
    dryRun: parsed.options.dryRun
  });
  console.log('upstream issue action: ' + result.action);
}

if (require.main === module) {
  main().catch(error => {
    const logger = new Logger('[upstream-issue]');
    logger.error('FAIL: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  ISSUE_TITLE,
  buildIssueBody,
  extractStateHash,
  findClosedIssue,
  findOpenIssue,
  isTrustedAuthor,
  manageUpstreamUpdateIssue,
  parseArgs,
  stateMarker
};
