#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  DEFAULT_ROOT,
  MONITORED_REPOSITORIES,
  ZSTD_MAGIC,
  checkExternalDependencies,
  checkMonitoredRepositories,
  extractDependencies,
  extractSiriLlmDependencies,
  validateDependency
} = require('./check-external-dependencies');

const silentLogger = { info() {}, success() {}, warn() {}, error() {} };
const youtubeScript = '/* upstream fixture */\nconst ok = true;\n' + '/* padding */\n'.repeat(64);
const siriScript = '/* upstream Siri LLM fixture */\nconst ok = true;\n' + '/* padding */\n'.repeat(64);
const siriWebBundleWithInlineHtml = [
  '"use strict";',
  'const renderErrorPage = body => `<!doctype html>',
  '<html lang="zh-CN"><body>${body}</body></html>`;',
  '/* padding */\n'.repeat(64)
].join('\n');
const validMrsBuffer = Buffer.concat([ZSTD_MAGIC, Buffer.from('MRS1' + '0'.repeat(48), 'utf8')]);
const validateSyntheticMrs = (buffer, url, behavior) => {
  if (!buffer.equals(validMrsBuffer)) throw new Error('synthetic corrupt mrs stream: ' + behavior);
};

function textResponse(text) {
  return { ok: true, status: 200, text: async () => text };
}

function binaryResponse(buf) {
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    text: async () => buf.toString('utf8')
  };
}

function fixtureFor(url, scenario) {
  if (url.startsWith('https://api.github.com/repos/')) {
    const repo = url.slice('https://api.github.com/repos/'.length);
    if (scenario === 'archived-metacubex' && repo === 'MetaCubeX/meta-rules-dat') {
      return textResponse(JSON.stringify({ full_name: repo, archived: true, disabled: false, pushed_at: '2026-12-01T00:00:00Z' }));
    }
    if (scenario === 'archived-maasea' && repo === 'Maasea/sgmodule') {
      return textResponse(JSON.stringify({ full_name: repo, archived: true, disabled: false, pushed_at: '2026-12-01T00:00:00Z' }));
    }
    if (scenario === 'archived-siril' && repo === 'SirilLM/siri-llm') {
      return textResponse(JSON.stringify({ full_name: repo, archived: true, disabled: false, pushed_at: '2026-12-01T00:00:00Z' }));
    }
    return textResponse(JSON.stringify({ full_name: repo, archived: false, disabled: false, pushed_at: '2026-12-12T00:00:00Z' }));
  }
  if (url.includes('/Script/Youtube/')) return textResponse(youtubeScript);
  if (url.includes('/SirilLM/siri-llm/main/dist/')) return textResponse(siriScript);
  if (url.endsWith('.mrs')) {
    if (scenario === 'invalid-mrs-magic') return binaryResponse(Buffer.from('not-a-zstd-mrs-payload-at-all-1234567890', 'utf8'));
    if (scenario === 'tiny-mrs') return binaryResponse(Buffer.concat([ZSTD_MAGIC, Buffer.from('tiny', 'utf8')]));
    if (scenario === 'corrupt-mrs') return binaryResponse(Buffer.concat([ZSTD_MAGIC, Buffer.alloc(40, 0xff)]));
    return binaryResponse(validMrsBuffer);
  }
  if (scenario === 'empty-adult' && url.endsWith('/Adult.list')) {
    return textResponse('# only comments\n\n');
  }
  if (scenario === 'unconverted-domain-set' && url.includes('/rules/shadowrocket/geosite-')) {
    return textResponse('# unconverted\n+.example.com\n');
  }
  if (scenario === 'missing-no-resolve-geoip' && url.includes('/rules/shadowrocket/geoip-')) {
    return textResponse('# missing no-resolve\nIP-CIDR,10.0.0.0/8\n');
  }
  if (url.includes('/rules/shadowrocket/geosite-')) return textResponse('# fixture\n.example.com\nsub.example.com\n');
  if (url.includes('/rules/shadowrocket/geoip-')) return textResponse('# fixture\nIP-CIDR,198.51.100.0/24,no-resolve\nIP-CIDR,2001:db8::/32,no-resolve\n');
  return textResponse('# fixture\nDOMAIN-SUFFIX,example.com\n');
}

async function expectFailure(label, fn, diagnostic) {
  try {
    await fn();
  } catch (error) {
    if (diagnostic) {
      if (!error.message.includes(diagnostic)) throw new Error(label + ': expected diagnostic "' + diagnostic + '", got: ' + error.message);
    }
    return;
  }
  throw new Error(label + ': expected failure');
}

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'external-deps-test-'));
  try {
    const validModule = path.join(temp, 'valid.sgmodule');
    fs.writeFileSync(validModule, [
      '[Script]',
      'youtube.response = type=http-response,script-path=https://raw.githubusercontent.com/Maasea/sgmodule/master/Script/Youtube/youtube.response.js'
    ].join('\n'));

    const badUrlModule = path.join(temp, 'bad-url.sgmodule');
    fs.writeFileSync(badUrlModule, [
      '[Script]',
      'youtube.response = type=http-response,script-path=https://raw.githubusercontent.com/example/repo/master/youtube.response.js'
    ].join('\n'));

    const noUrlModule = path.join(temp, 'no-url.sgmodule');
    fs.writeFileSync(noUrlModule, '[Script]\n# no external script-path\n');

    const validSiriModule = path.join(temp, 'valid-siri.sgmodule');
    fs.writeFileSync(validSiriModule, [
      '[Script]',
      'SiriLLM.request = type=http-request,script-path=https://raw.githubusercontent.com/SirilLM/siri-llm/main/dist/SiriLLM.request.js'
    ].join('\n'));
    const badSiriUrlModule = path.join(temp, 'bad-siri-url.sgmodule');
    fs.writeFileSync(badSiriUrlModule, [
      '[Script]',
      'SiriLLM.request = type=http-request,script-path=https://raw.githubusercontent.com/example/repo/main/SiriLLM.request.js'
    ].join('\n'));
    const noSiriUrlModule = path.join(temp, 'no-siri-url.sgmodule');
    fs.writeFileSync(noSiriUrlModule, '[Script]\n# no external script-path\n');

    await expectFailure('unexpected YouTube URL', () => extractDependencies(DEFAULT_ROOT, badUrlModule), 'unexpected YouTube script URL');
    await expectFailure('missing YouTube URL', () => extractDependencies(DEFAULT_ROOT, noUrlModule), 'no YouTube external script-path URLs');
    await expectFailure('unexpected Siri LLM URL', () => extractSiriLlmDependencies(DEFAULT_ROOT, badSiriUrlModule), 'unexpected Siri LLM script URL');
    await expectFailure('missing Siri LLM URL', () => extractSiriLlmDependencies(DEFAULT_ROOT, noSiriUrlModule), 'no Siri LLM external script-path URLs');
    const extractedSiri = extractSiriLlmDependencies(DEFAULT_ROOT, validSiriModule);
    if (!extractedSiri.includes('https://raw.githubusercontent.com/SirilLM/siri-llm/main/dist/SiriLLM.request.js')) {
      throw new Error('extractSiriLlmDependencies must include the request script');
    }
    const defaultSiriUrls = extractSiriLlmDependencies(DEFAULT_ROOT);
    if (defaultSiriUrls.length !== 4) {
      throw new Error('default Siri LLM module must expose four upstream script URLs');
    }
    const extracted = extractDependencies(DEFAULT_ROOT, validModule);
    if (!extracted.selfUrls.some(url => url.endsWith('/Adult.list'))) {
      throw new Error('extractDependencies must include self-hosted Adult.list');
    }
    if (!extracted.shadowrocketDomainUrls.some(url => url.endsWith('/rules/shadowrocket/geosite-netflix.list'))) {
      throw new Error('extractDependencies must include self-hosted Shadowrocket geosite rules');
    }
    if (!extracted.shadowrocketDomainUrls.some(url => url.endsWith('/rules/shadowrocket/geosite-disney.list'))) {
      throw new Error('extractDependencies must include self-hosted Shadowrocket Disney geosite rules');
    }
    if (!extracted.shadowrocketDomainUrls.some(url => url.endsWith('/rules/shadowrocket/geosite-primevideo.list'))) {
      throw new Error('extractDependencies must include self-hosted Shadowrocket PrimeVideo geosite rules');
    }
    if (!extracted.shadowrocketDomainUrls.some(url => url.endsWith('/rules/shadowrocket/geosite-hbo.list'))) {
      throw new Error('extractDependencies must include self-hosted Shadowrocket HBO geosite rules');
    }
    if (!extracted.shadowrocketDomainUrls.some(url => url.endsWith('/rules/shadowrocket/geosite-apple-tvplus.list'))) {
      throw new Error('extractDependencies must include self-hosted Shadowrocket Apple TV+ geosite rules');
    }
    if (!extracted.shadowrocketGeoipUrls.some(url => url.endsWith('/rules/shadowrocket/geoip-netflix.list'))) {
      throw new Error('extractDependencies must include self-hosted Shadowrocket geoip rules');
    }

    let inFlight = 0;
    let peakInFlight = 0;
    const fetchCounts = new Map();
    const summaryFile = path.join(temp, 'step-summary.md');
    const checked = await checkExternalDependencies({
      mrsValidator: validateSyntheticMrs,
      modulePath: validModule,
      concurrency: 4,
      retryDelayMs: 0,
      summaryFile,
      githubToken: 'test-token',
      fetchImpl: async url => {
        fetchCounts.set(url, (fetchCounts.get(url) || 0) + 1);
        inFlight++;
        if (inFlight > peakInFlight) peakInFlight = inFlight;
        await new Promise(resolve => setTimeout(resolve, 10));
        inFlight--;
        return fixtureFor(url, 'valid');
      },
      logger: silentLogger
    });
    if (checked < 1) throw new Error('baseline dependency check returned no sources');
    const adultUrl = extracted.selfUrls.find(url => url.endsWith('/Adult.list'));
    if (fetchCounts.get(adultUrl) !== 1) {
      throw new Error('Adult.list must be fetched once despite shared Shadowrocket/Clash checks, got ' + fetchCounts.get(adultUrl));
    }
    for (const repo of MONITORED_REPOSITORIES) {
      if (fetchCounts.get('https://api.github.com/repos/' + repo) !== 1) {
        throw new Error('monitored repo must be checked once: ' + repo);
      }
    }
    for (const url of defaultSiriUrls) {
      if (fetchCounts.get(url) !== 1) {
        throw new Error('Siri LLM script must be checked once: ' + url);
      }
    }
    if (peakInFlight < 2 || peakInFlight > 4) {
      throw new Error('expected bounded concurrency between 2 and 4, got peak=' + peakInFlight);
    }
    const summaryText = fs.readFileSync(summaryFile, 'utf8');
    if (!summaryText.includes('External Dependency Check Summary') || !summaryText.includes('/Adult.list')) {
      throw new Error('step summary missing Adult.list table entry');
    }
    if (!summaryText.includes('Upstream Repository Health') || !summaryText.includes('MetaCubeX/meta-rules-dat') || !summaryText.includes('SirilLM/siri-llm')) {
      throw new Error('step summary missing Upstream Repository Health table entry');
    }

    for (const [scenario, diagnostic] of [
      ['empty-adult', 'no active entries'],
      ['invalid-mrs-magic', 'not a valid zstd-compressed MRS payload'],
      ['corrupt-mrs', 'synthetic corrupt mrs stream'],
      ['tiny-mrs', 'unexpectedly small'],
      ['unconverted-domain-set', 'DOMAIN-SET'],
      ['missing-no-resolve-geoip', 'no-resolve'],
      ['archived-metacubex', 'upstream repository is archived: MetaCubeX/meta-rules-dat'],
      ['archived-maasea', 'upstream repository is archived: Maasea/sgmodule'],
      ['archived-siril', 'upstream repository is archived: SirilLM/siri-llm']
    ]) {
      await expectFailure(scenario, () => checkExternalDependencies({
        mrsValidator: validateSyntheticMrs,
        modulePath: validModule,
        retryDelayMs: 0,
        summaryFile: '',
        fetchImpl: async url => fixtureFor(url, scenario),
        logger: silentLogger
      }), diagnostic);
    }

    await expectFailure('multiple failures aggregated', () => checkExternalDependencies({
      mrsValidator: validateSyntheticMrs,
      modulePath: validModule,
      retryDelayMs: 0,
      summaryFile: '',
      fetchImpl: async url => {
        if (url.endsWith('/Adult.list')) return textResponse('# empty\n');
        if (url.endsWith('/Maasea/sgmodule')) return textResponse(JSON.stringify({ archived: true, disabled: false }));
        return fixtureFor(url, 'valid');
      },
      logger: silentLogger
    }), 'external dependency checks failed');

    const repoResults = await checkMonitoredRepositories({
      retryDelayMs: 0,
      githubToken: 'token-123',
      fetchImpl: async url => fixtureFor(url, 'valid'),
      logger: silentLogger
    });
    if (repoResults.length !== 3 || !repoResults.every(item => item.ok && item.archived === false)) {
      throw new Error('checkMonitoredRepositories failed on valid active repos');
    }

    await expectFailure('HTML response', () => Promise.resolve(validateDependency('shadowrocket', 'https://example.invalid/list', '<!doctype html><html>not found</html>')), 'HTML/error content');
    await expectFailure('leading-whitespace HTML response', () => Promise.resolve(validateDependency('shadowrocket', 'https://example.invalid/list', '\n  <html><body>not found</body></html>')), 'HTML/error content');
    validateDependency('clash:domain:mrs', 'https://example.invalid/geosite.mrs', validMrsBuffer, { mrsValidator: validateSyntheticMrs });
    validateDependency('clash:ipcidr:mrs', 'https://example.invalid/geoip.mrs', validMrsBuffer, { mrsValidator: validateSyntheticMrs });
    await expectFailure('bad mrs payload', () => Promise.resolve(validateDependency('clash:domain:mrs', 'https://example.invalid/bad.mrs', Buffer.from('<!doctype html><html>404</html>', 'utf8'))), 'HTML/error content');
    validateDependency('siri-llm', 'https://raw.githubusercontent.com/SirilLM/siri-llm/main/dist/SiriLLM.request.js', siriScript);
    validateDependency('siri-llm', 'https://raw.githubusercontent.com/SirilLM/siri-llm/main/dist/SiriLLM.web.js', siriWebBundleWithInlineHtml);
    await expectFailure('bad Siri LLM script URL', () => Promise.resolve(validateDependency('siri-llm', 'https://example.invalid/SiriLLM.request.js', siriScript)), 'unexpected Siri LLM script URL');
    await expectFailure('tiny Siri LLM script', () => Promise.resolve(validateDependency('siri-llm', 'https://raw.githubusercontent.com/SirilLM/siri-llm/main/dist/SiriLLM.request.js', '/* tiny */')), 'unexpectedly small');
    validateDependency('clash:classical:text', 'https://example.invalid/Adult.list', '# fixture\nDOMAIN-SUFFIX,jable.tv\n');    validateDependency('clash:domain:text', 'https://example.invalid/domain.txt', '# fixture\n+.example.com\nDOMAIN-SUFFIX,foo.example\n');
    await expectFailure('leading-dot text domain', () => Promise.resolve(validateDependency('clash:domain:text', 'https://example.invalid/domain.txt', '# fixture\n+.example.com\n.example.com\nDOMAIN-SUFFIX,foo.example\n')), "leading '.'");

    const sanitizedSummary = path.join(temp, 'sanitized-summary.md');
    await expectFailure('markdown summary sanitization', () => checkExternalDependencies({
      mrsValidator: () => { throw new Error('[phish](https://evil.invalid) @evil <img src=x>'); },
      modulePath: validModule,
      retryDelayMs: 0,
      summaryFile: sanitizedSummary,
      fetchImpl: async url => fixtureFor(url, 'valid'),
      logger: silentLogger
    }), 'external dependency checks failed');
    const sanitizedText = fs.readFileSync(sanitizedSummary, 'utf8');
    if (sanitizedText.includes('@evil') || sanitizedText.includes('<img')) {
      throw new Error('step summary did not escape untrusted Markdown/html');
    }
    if (!sanitizedText.includes('&#64;evil') || !sanitizedText.includes('&lt;img')) {
      throw new Error('step summary sanitization entities missing');
    }

    console.log('PASS: external dependency checker offline regressions');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error('FAIL: ' + error.message);
  process.exitCode = 1;
});
