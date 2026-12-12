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

    const checked = await checkExternalDependencies({
      modulePath: validModule,
      fetchImpl: async url => response(fixtureFor(url, 'valid')),
      logger: silentLogger
    });
    if (checked < 1) throw new Error('baseline dependency check returned no sources');

    for (const [scenario, diagnostic] of [
      ['malformed-classical', 'lost YAML payload structure'],
      ['empty-classical', 'has no active YAML payload entries'],
      ['domain-dot', "uses leading '.' entries"]
    ]) {
      await expectFailure(scenario, () => checkExternalDependencies({
        modulePath: validModule,
        fetchImpl: async url => response(fixtureFor(url, scenario)),
        logger: silentLogger
      }), diagnostic);
    }

    await expectFailure('HTML response', () => Promise.resolve(validateDependency('shadowrocket', 'https://example.invalid/list', '<!doctype html><html>not found</html>')), 'HTML/error content');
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
