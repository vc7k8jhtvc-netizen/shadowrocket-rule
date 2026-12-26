#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadRoutingPipeline } = require('./lib/routing-pipeline-loader');
const {
  DEFAULT_ROOT,
  MANIFEST_RELATIVE_PATH,
  convertGeoipList,
  convertGeositeList,
  isValidCidr,
  managedShadowrocketProviders,
  parseArgs,
  syncShadowrocketRules,
  validateLocalShadowrocketRules,
  validateShadowrocketDomainSetText,
  validateShadowrocketGeoipText
} = require('./sync-shadowrocket-rules');

const silentLogger = { info() {}, success() {}, warn() {}, error() {} };

async function expectReject(label, fn, pattern) {
  let caught = null;
  try {
    await fn();
  } catch (error) {
    caught = error;
  }
  assert(caught, label + ': expected failure');
  if (pattern) assert.match(caught.message, pattern, label + ': got "' + caught.message + '"');
}

function createTempPipelineWorkspace(tempRoot) {
  fs.mkdirSync(path.join(tempRoot, 'rules'), { recursive: true });
  fs.copyFileSync(path.join(DEFAULT_ROOT, 'rules', 'proxy-groups.json'), path.join(tempRoot, 'rules', 'proxy-groups.json'));
  fs.copyFileSync(path.join(DEFAULT_ROOT, 'rules', 'routing-pipeline.json'), path.join(tempRoot, 'rules', 'routing-pipeline.json'));
  return loadRoutingPipeline({ root: tempRoot });
}

function testConverters() {
  const domainOut = convertGeositeList(
    '# header\n\n+.Example.COM\napi.example.com\n+.example.com\ncn\n',
    { id: 'Sample', source: 'sample', upstreamListUrl: 'https://example.invalid/geosite/sample.list' }
  );
  assert.deepStrictEqual(
    domainOut.trim().split('\n'),
    [
      '# Generated from MetaCubeX/meta-rules-dat (geo/geosite/sample.list)',
      '# Format: Shadowrocket DOMAIN-SET (do not edit manually; run `npm run sync:rules`)',
      '.example.com',
      'api.example.com',
      'cn'
    ]
  );

  for (const [label, text, pattern] of [
    ['HTML response', '<!doctype html><html>404</html>', /HTML\/error/],
    ['empty list', '# comment only\n\n', /no active entries/],
    ['leading dot without +', '.example.com\n', /unsupported geosite entry/],
    ['DOMAIN-REGEX entry', 'DOMAIN-REGEX,^foo$\n', /unsupported geosite entry/],
    ['wildcard entry', '*.example.com\n', /unsupported geosite entry/]
  ]) {
    assert.throws(() => convertGeositeList(text, { source: 'bad' }), pattern, label);
  }

  assert.strictEqual(isValidCidr('10.0.0.0/8'), true);
  assert.strictEqual(isValidCidr('2001:db8::/32'), true);
  assert.strictEqual(isValidCidr('999.0.0.0/8'), false);
  assert.strictEqual(isValidCidr('10.0.0.0/33'), false);
  assert.strictEqual(isValidCidr('2001:db8::/129'), false);
  assert.strictEqual(isValidCidr('10.0.0.0/08'), false);
  assert.strictEqual(isValidCidr('example.com'), false);

  assert.throws(() => convertGeositeList('+.com\n', { source: 'cn', upstreamListUrl: 'fixture' }), /unsafe single-label/);
  assert.throws(() => convertGeositeList('+.ms\n', { source: 'cn', upstreamListUrl: 'fixture' }), /unsafe single-label/);
  assert.throws(() => convertGeositeList('+.internal\n', { source: 'google', upstreamListUrl: 'fixture' }), /unsafe single-label/);
  assert.match(convertGeositeList('+.cn\n', { source: 'cn', upstreamListUrl: 'fixture' }), /^\.cn$/m);
  assert.match(convertGeositeList('+.google\n', { source: 'google', upstreamListUrl: 'fixture' }), /^\.google$/m);
  assert.match(convertGeositeList('+.internal\n', { source: 'private', upstreamListUrl: 'fixture' }), /^\.internal$/m);

  const ipOut = convertGeoipList(
    '# header\n10.0.0.0/8\n2001:db8::/32\n10.0.0.0/8\n',
    { id: 'Sample_IP', source: 'sample', upstreamListUrl: 'https://example.invalid/geoip/sample.list' }
  );
  assert.deepStrictEqual(
    ipOut.trim().split('\n'),
    [
      '# Generated from MetaCubeX/meta-rules-dat (geo/geoip/sample.list)',
      '# Format: Shadowrocket RULE-SET IP-CIDR (do not edit manually; run `npm run sync:rules`)',
      'IP-CIDR,10.0.0.0/8,no-resolve',
      'IP-CIDR,2001:db8::/32,no-resolve'
    ]
  );

  for (const [label, text, pattern] of [
    ['HTML response', '<html>error</html>', /HTML\/error/],
    ['empty geoip', '# comments\n', /no active entries/],
    ['invalid IPv4 octet', '256.0.0.1/24\n', /unsupported geoip CIDR/],
    ['invalid IPv4 prefix', '10.0.0.0/33\n', /unsupported geoip CIDR/],
    ['invalid IPv6 prefix', '2001:db8::/129\n', /unsupported geoip CIDR/],
    ['non-CIDR line', 'not-a-cidr\n', /unsupported geoip CIDR/]
  ]) {
    assert.throws(() => convertGeoipList(text, { source: 'bad' }), pattern, label);
  }
}

async function testSyncAndValidation() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-shadowrocket-test-'));
  try {
    const pipeline = createTempPipelineWorkspace(temp);
    const providers = managedShadowrocketProviders(pipeline);
    const rulesDir = path.join(temp, pipeline.shadowrocketRulesDir);
    fs.mkdirSync(rulesDir, { recursive: true });
    fs.writeFileSync(path.join(rulesDir, 'orphan.list'), '.orphan.invalid\n', 'utf8');

    const fixtureText = url => {
      if (url.includes('/geo/geosite/')) return '+.example.com\nsub.example.com\n';
      if (url.includes('/geo/geoip/')) return '198.51.100.0/24\n2001:db8::/32\n';
      throw new Error('unexpected URL: ' + url);
    };

    const first = await syncShadowrocketRules({
      root: temp,
      pipeline,
      concurrency: 4,
      retryDelayMs: 0,
      fetchImpl: async url => ({ ok: true, status: 200, text: async () => fixtureText(url) }),
      logger: silentLogger
    });
    assert.strictEqual(first.total, providers.length);
    assert.strictEqual(first.written, providers.length);
    assert.strictEqual(first.removed, 1);
    assert(!fs.existsSync(path.join(rulesDir, 'orphan.list')), 'orphan file must be removed');

    const second = await syncShadowrocketRules({
      root: temp,
      pipeline,
      retryDelayMs: 0,
      fetchImpl: async url => ({ ok: true, status: 200, text: async () => fixtureText(url) }),
      logger: silentLogger
    });
    assert.strictEqual(second.written, 0);
    assert.strictEqual(second.removed, 0);
    assert.strictEqual(second.unchanged, providers.length);

    await syncShadowrocketRules({
      root: temp,
      pipeline,
      checkOnly: true,
      retryDelayMs: 0,
      fetchImpl: async url => ({ ok: true, status: 200, text: async () => fixtureText(url) }),
      logger: silentLogger
    });

    assert.strictEqual(validateLocalShadowrocketRules({ root: temp, pipeline }), providers.length);
    const manifest = JSON.parse(fs.readFileSync(path.join(temp, MANIFEST_RELATIVE_PATH), 'utf8'));
    assert.strictEqual(manifest.metaRulesBase, pipeline.metaRulesBase);
    assert.strictEqual(Object.keys(manifest.files).length, providers.length);

    // CRLF checkouts must still pass offline validation and checkOnly comparison.
    const sampleGeoipPath = path.join(rulesDir, 'geoip-netflix.list');
    const originalGeoip = fs.readFileSync(sampleGeoipPath, 'utf8');
    fs.writeFileSync(sampleGeoipPath, originalGeoip.replace(/\n/g, '\r\n'), 'utf8');
    assert.strictEqual(validateLocalShadowrocketRules({ root: temp, pipeline }), providers.length);
    await syncShadowrocketRules({
      root: temp,
      pipeline,
      checkOnly: true,
      retryDelayMs: 0,
      fetchImpl: async url => ({ ok: true, status: 200, text: async () => fixtureText(url) }),
      logger: silentLogger
    });

    // Failed upstream fetch must not mutate or remove any existing local file.
    await expectReject('atomic fetch failure', () => syncShadowrocketRules({
      root: temp,
      pipeline,
      retryDelayMs: 0,
      fetchImpl: async url => {
        if (url.includes('/geo/geoip/cn.list')) return { ok: false, status: 503, text: async () => 'unavailable' };
        return {
          ok: true,
          status: 200,
          text: async () => (url.includes('/geo/geoip/') ? '203.0.113.0/24\n' : '+.changed.example\n')
        };
      },
      logger: silentLogger
    }), /download failed/);
    assert(fs.readFileSync(path.join(rulesDir, 'geosite-netflix.list'), 'utf8').includes('.example.com'));

    // Drift detection in --check mode.
    const geositeNetflixPath = path.join(rulesDir, 'geosite-netflix.list');
    const originalNetflix = fs.readFileSync(geositeNetflixPath, 'utf8');
    fs.writeFileSync(geositeNetflixPath, originalNetflix + '.manual-edit.example\n', 'utf8');
    assert.throws(() => validateLocalShadowrocketRules({ root: temp, pipeline }), /checksum mismatch/);
    fs.writeFileSync(geositeNetflixPath, originalNetflix, 'utf8');
    const manifestPath = path.join(temp, MANIFEST_RELATIVE_PATH);
    const originalManifest = fs.readFileSync(manifestPath, 'utf8');
    fs.unlinkSync(manifestPath);
    assert.throws(() => validateLocalShadowrocketRules({ root: temp, pipeline }), /missing generated Shadowrocket rules manifest/);
    fs.writeFileSync(manifestPath, originalManifest, 'utf8');
    fs.writeFileSync(geositeNetflixPath, originalNetflix + '.extra.example\n', 'utf8');
    await expectReject('drift check', () => syncShadowrocketRules({
      root: temp,
      pipeline,
      checkOnly: true,
      fetchImpl: async url => ({ ok: true, status: 200, text: async () => fixtureText(url) }),
      logger: silentLogger
    }), /out of sync/);

    // Offline validator negative regressions.
    fs.writeFileSync(geositeNetflixPath, '+.netflix.com\n', 'utf8');
    assert.throws(() => validateLocalShadowrocketRules({ root: temp, pipeline }), /\+\./);
    fs.writeFileSync(geositeNetflixPath, originalNetflix, 'utf8');

    fs.writeFileSync(sampleGeoipPath, 'IP-CIDR,198.51.100.0/24\n', 'utf8');
    assert.throws(() => validateLocalShadowrocketRules({ root: temp, pipeline }), /no-resolve/);
    fs.writeFileSync(sampleGeoipPath, 'IP-CIDR,999.0.0.0/8,no-resolve\n', 'utf8');
    assert.throws(() => validateLocalShadowrocketRules({ root: temp, pipeline }), /invalid CIDR/);
    fs.writeFileSync(sampleGeoipPath, originalGeoip, 'utf8');

    fs.writeFileSync(path.join(rulesDir, 'extra.list'), '.extra.example\n', 'utf8');
    assert.throws(() => validateLocalShadowrocketRules({ root: temp, pipeline }), /orphaned file/);
    fs.unlinkSync(path.join(rulesDir, 'extra.list'));

    fs.unlinkSync(geositeNetflixPath);
    assert.throws(() => validateLocalShadowrocketRules({ root: temp, pipeline }), /missing converted Shadowrocket rule file/);

    validateShadowrocketDomainSetText('.example.com\nfoo.example\n', 'inline-domain');
    validateShadowrocketGeoipText('IP-CIDR,198.51.100.0/24,no-resolve\nIP-CIDR,2001:db8::/32,no-resolve\n', 'inline-geoip');
    assert.throws(() => validateShadowrocketDomainSetText('+.example.com\n', 'bad-domain'), /DOMAIN-SET/);
    assert.throws(() => validateShadowrocketDomainSetText('.cn\n', 'bad-single-label'), /unsafe single-label/);
    validateShadowrocketDomainSetText('.cn\n', 'good-single-label', { source: 'cn' });
    assert.throws(() => validateShadowrocketGeoipText('IP-CIDR,10.0.0.0/8\n', 'bad-geoip'), /no-resolve/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function testCliParser() {
  assert.deepStrictEqual(parseArgs([]), { help: false, mode: 'sync' });
  assert.deepStrictEqual(parseArgs(['--validate-local']), { help: false, mode: 'validate-local' });
  assert.deepStrictEqual(parseArgs(['--check']), { help: false, mode: 'check' });
  assert.deepStrictEqual(parseArgs(['--help']).help, true);
  assert.throws(() => parseArgs(['--unknown']), /unknown argument/);
  assert.throws(() => parseArgs(['--check', '--validate-local']), /cannot combine/);
}

async function main() {
  testConverters();
  await testSyncAndValidation();
  testCliParser();
  console.log('PASS: Shadowrocket rule converter and validator regressions');
}

main().catch(error => {
  console.error('FAIL: ' + error.message);
  process.exitCode = 1;
});
