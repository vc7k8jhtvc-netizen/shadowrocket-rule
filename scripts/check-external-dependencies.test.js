#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { DEFAULT_ROOT, checkExternalDependencies, extractDependencies, validateDependency } = require('./check-external-dependencies');

const silentLogger = { info() {}, success() {}, warn() {}, error() {} };
const youtubeScript = '/* upstream fixture */\nconst ok = true;\n' + '/* padding */\n'.repeat(64);

function response(text) {
  return { ok: true, status: 200, text: async () => text };
}

function fixtureFor(url, scenario) {
  if (url.includes('/Script/Youtube/')) return youtubeScript;
  if (scenario === 'empty-adult' && url.endsWith('/Adult.list')) {
    return '# only comments\n\n';
  }
  if (scenario === 'malformed-classical' && url.endsWith('.yaml') && !url.includes('_Domain.yaml')) {
    return '# malformed but non-empty\nDOMAIN-SUFFIX,example.com\n';
  }
  if (scenario === 'empty-classical' && url.endsWith('.yaml') && !url.includes('_Domain.yaml')) {
    return '# empty payload\npayload:\n';
  }
  if (scenario === 'domain-dot' && url.includes('_Domain.yaml')) {
    return "# fixture\npayload:\n  - '+.example.com'\n  - '.legacy.example.com'\n";
  }
  if (url.includes('_Domain.yaml')) return "# fixture\npayload:\n  - '+.example.com'\n";
  if (url.endsWith('.yaml')) return '# fixture\npayload:\n  - DOMAIN-SUFFIX,example.com\n';
  return '# fixture\nDOMAIN-SUFFIX,example.com\n';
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

    await expectFailure('unexpected YouTube URL', () => extractDependencies(DEFAULT_ROOT, badUrlModule), 'unexpected YouTube script URL');
    await expectFailure('missing YouTube URL', () => extractDependencies(DEFAULT_ROOT, noUrlModule), 'no YouTube external script-path URLs');

    const extracted = extractDependencies(DEFAULT_ROOT, validModule);
    if (!extracted.selfUrls.some(url => url.endsWith('/Adult.list'))) {
      throw new Error('extractDependencies must include self-hosted Adult.list');
    }

    let inFlight = 0;
    let peakInFlight = 0;
    const fetchCounts = new Map();
    const summaryFile = path.join(temp, 'step-summary.md');
    const checked = await checkExternalDependencies({
      modulePath: validModule,
      concurrency: 4,
      summaryFile,
      fetchImpl: async url => {
        fetchCounts.set(url, (fetchCounts.get(url) || 0) + 1);
        inFlight++;
        if (inFlight > peakInFlight) peakInFlight = inFlight;
        await new Promise(resolve => setTimeout(resolve, 10));
        inFlight--;
        return response(fixtureFor(url, 'valid'));
      },
      logger: silentLogger
    });
    if (checked < 1) throw new Error('baseline dependency check returned no sources');
    const adultUrl = extracted.selfUrls.find(url => url.endsWith('/Adult.list'));
    if (fetchCounts.get(adultUrl) !== 1) {
      throw new Error('Adult.list must be fetched once despite shared Shadowrocket/Clash checks, got ' + fetchCounts.get(adultUrl));
    }
    if (peakInFlight < 2 || peakInFlight > 4) {
      throw new Error('expected bounded concurrency between 2 and 4, got peak=' + peakInFlight);
    }
    const summaryText = fs.readFileSync(summaryFile, 'utf8');
    if (!summaryText.includes('External Dependency Check Summary') || !summaryText.includes('/Adult.list')) {
      throw new Error('step summary missing Adult.list table entry');
    }

    for (const [scenario, diagnostic] of [
      ['empty-adult', 'no active entries'],
      ['malformed-classical', 'lost YAML payload structure'],
      ['empty-classical', 'has no active YAML payload entries'],
      ['domain-dot', "uses leading '.' entries"]
    ]) {
      await expectFailure(scenario, () => checkExternalDependencies({
        modulePath: validModule,
        summaryFile: '',
        fetchImpl: async url => response(fixtureFor(url, scenario)),
        logger: silentLogger
      }), diagnostic);
    }

    await expectFailure('multiple failures aggregated', () => checkExternalDependencies({
      modulePath: validModule,
      summaryFile: '',
      fetchImpl: async url => {
        if (url.endsWith('/Adult.list')) return response('# empty\n');
        if (url.includes('_Domain.yaml')) return response("# bad\npayload:\n  - '.bad.example'\n");
        return response(fixtureFor(url, 'valid'));
      },
      logger: silentLogger
    }), 'external dependency checks failed');

    await expectFailure('HTML response', () => Promise.resolve(validateDependency('shadowrocket', 'https://example.invalid/list', '<!doctype html><html>not found</html>')), 'HTML/error content');
    validateDependency('clash:classical:text', 'https://example.invalid/Adult.list', '# fixture\nDOMAIN-SUFFIX,jable.tv\n');
    validateDependency('clash:domain:text', 'https://example.invalid/domain.txt', '# fixture\n+.example.com\nDOMAIN-SUFFIX,foo.example\n');
    await expectFailure('leading-dot text domain', () => Promise.resolve(validateDependency('clash:domain:text', 'https://example.invalid/domain.txt', '# fixture\n+.example.com\n.example.com\nDOMAIN-SUFFIX,foo.example\n')), "leading '.'");

    console.log('PASS: external dependency checker offline regressions');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error('FAIL: ' + error.message);
  process.exitCode = 1;
});
