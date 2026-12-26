#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DEFAULT_ROOT } = require('./lib/routing-pipeline-loader');
const {
  API_URL,
  fetchLatestMetaCommit,
  renderPinnedPipeline
} = require('./update-meta-rules-pin');

async function main() {
  const source = fs.readFileSync(path.join(DEFAULT_ROOT, 'rules', 'routing-pipeline.json'), 'utf8');
  const nextSha = 'a'.repeat(40);
  const rendered = renderPinnedPipeline(source, nextSha);
  assert(rendered.includes('meta-rules-dat/' + nextSha + '"'), 'metaRulesBase SHA was not updated');
  assert.strictEqual((rendered.match(/metaRulesBase/g) || []).length, 1, 'metaRulesBase count changed');
  assert.throws(() => renderPinnedPipeline(source, 'bad-sha'), /40 hex/);
  assert.throws(() => renderPinnedPipeline(source.replace('"metaRulesBase"', '"metaRulesBaseDuplicate"'), nextSha), /exactly one pinned/);

  let seenUrl = '';
  let seenHeaders = null;
  const sha = await fetchLatestMetaCommit({
    githubToken: 'test-token',
    fetchImpl: async (url, options) => {
      seenUrl = url;
      seenHeaders = options.headers;
      return { ok: true, status: 200, json: async () => ({ sha: nextSha }) };
    }
  });
  assert.strictEqual(seenUrl, API_URL);
  assert.strictEqual(seenHeaders.Authorization, 'Bearer test-token');
  assert.strictEqual(sha, nextSha);

  await assert.rejects(() => fetchLatestMetaCommit({
    githubToken: '',
    fetchImpl: async () => ({ ok: false, status: 403 })
  }), /HTTP 403/);
  await assert.rejects(() => fetchLatestMetaCommit({
    githubToken: '',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ sha: 'invalid' }) })
  }), /valid sha/);

  console.log('PASS: meta rules pin updater regressions');
}

main().catch(error => {
  console.error('FAIL: ' + error.message);
  process.exitCode = 1;
});
