#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Logger = require('./lib/logger');
const { activeLines, extractSection, listSectionNames, parseProxyGroups } = require('./lib/conf-parser');
const { replaceBlock } = require('./lib/block-sync');
const { matchDomainRule, matchFirstRule, parseAiRule, sampleHostForRule } = require('./lib/domain-format-validator');
const { loadAiRules } = require('./lib/ai-rules-loader');
const { getClashNonAiRules, getShadowrocketNonAiRules, loadRoutingPipeline } = require('./lib/routing-pipeline-loader');

const root = path.resolve(__dirname, '..');
const logger = new Logger('[unit-tests]');
Logger.installProcessHandlers(logger, 'FAIL');

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('conf-parser ignores [Rule] inside comments under LF and CRLF', () => {
  for (const eol of ['\n', '\r\n']) {
    const sample = [
      '# note mentioning [Rule] in comment',
      '[General]',
      'include = WestData.conf',
      '[Proxy Group]',
      '🚀 默认代理 = select,DIRECT,select=0',
      '👆 手动选择 = select,policy-regex-filter=^.+ \\| .+$,select=0',
      '[Rule]',
      '# comment',
      'GEOIP,CN,DIRECT'
    ].join(eol);
    assert.deepStrictEqual(listSectionNames(sample), ['General', 'Proxy Group', 'Rule']);
    assert.deepStrictEqual(activeLines(extractSection(sample, 'General')), ['include = WestData.conf']);
    assert.deepStrictEqual(activeLines(extractSection(sample, 'Rule')), ['GEOIP,CN,DIRECT']);
    const parsed = parseProxyGroups(sample);
    assert.deepStrictEqual(parsed.choices.get('🚀 默认代理'), ['DIRECT']);
    assert.strictEqual(parsed.filters.get('👆 手动选择'), '^.+ \\| .+$');
  }
});

test('block-sync enforces unique ordered markers and idempotency', () => {
  const begin = '# >>> BEGIN >>>';
  const end = '# <<< END <<<';
  const input = 'header\r\n' + begin + '\r\nold\r\n' + end + '\r\nfooter\r\n';
  const updated = replaceBlock(input, begin, end, 'new-line', 'fixture');
  assert.strictEqual(updated.changed, true);
  assert.strictEqual(updated.updated, 'header\n' + begin + '\nnew-line\n' + end + '\nfooter\n');

  const second = replaceBlock(updated.updated, begin, end, 'new-line', 'fixture');
  assert.strictEqual(second.changed, false);

  assert.throws(() => replaceBlock('no markers', begin, end, 'x', 'fixture'), /missing generated-block begin marker/);
  assert.throws(() => replaceBlock(begin + '\n' + begin + '\n' + end, begin, end, 'x', 'fixture'), /duplicate generated-block begin marker/);
  assert.throws(() => replaceBlock(end + '\n' + begin, begin, end, 'x', 'fixture'), /end marker precedes begin marker/);
});

test('domain-format-validator validates syntax and matches rules accurately', () => {
  assert.strictEqual(parseAiRule('DOMAIN,generativelanguage.googleapis.com,🤖 AI', 'gemini').type, 'DOMAIN');
  assert.strictEqual(parseAiRule('DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI', 'gemini').type, 'DOMAIN-WILDCARD');
  assert.throws(() => parseAiRule('DOMAIN-KEYWORD,openai,🤖 AI', 'openai'), /unsupported AI rule syntax/);
  assert.throws(() => parseAiRule('DOMAIN-SUFFIX,*.grok.me,🤖 AI', 'grok'), /unsupported AI rule syntax/);

  assert.strictEqual(matchDomainRule('DOMAIN,generativelanguage.googleapis.com,🤖 AI', 'generativelanguage.googleapis.com'), '🤖 AI');
  assert.strictEqual(matchDomainRule('DOMAIN,generativelanguage.googleapis.com,🤖 AI', 'sub.generativelanguage.googleapis.com'), null);
  assert.strictEqual(matchDomainRule('DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI', 'us-central1-aiplatform.googleapis.com'), '🤖 AI');
  assert.strictEqual(matchDomainRule('DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI', 'a.b-aiplatform.googleapis.com'), null);
  assert.strictEqual(matchFirstRule(['DOMAIN-SUFFIX,canva.cn,DIRECT', 'DOMAIN-SUFFIX,canva.com,🤖 AI'], 'www.canva.cn'), 'DIRECT');
  assert.strictEqual(sampleHostForRule('DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI'), 'wildcard-aiplatform.googleapis.com');
});

test('ai-rules-loader rejects shadowed and conflicting rules', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-loader-test-'));
  try {
    const writeJson = (name, obj) => {
      const target = path.join(temp, name);
      fs.writeFileSync(target, JSON.stringify(obj), 'utf8');
      return target;
    };
    const shadowed = writeJson('shadowed.json', {
      sections: [{ id: 's1', title: 'S1', rules: ['DOMAIN-SUFFIX,example.com,🤖 AI', 'DOMAIN,api.example.com,🤖 AI'] }]
    });
    assert.throws(() => loadAiRules({ root, sourcePath: shadowed }), /redundant shadowed AI rule/);

    const wrongOrder = writeJson('order.json', {
      sections: [{ id: 's1', title: 'S1', rules: ['DOMAIN-SUFFIX,example.com,🤖 AI', 'DOMAIN,cn.example.com,DIRECT'] }]
    });
    assert.throws(() => loadAiRules({ root, sourcePath: wrongOrder }), /shadowed AI rule order/);

    const valid = loadAiRules({ root });
    assert.ok(valid.totalRules > 100);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('routing-pipeline-loader renders consistent non-AI rules for both clients', () => {
  const pipeline = loadRoutingPipeline({ root });
  assert.strictEqual(pipeline.providers.length, 15);
  const shadowRules = getShadowrocketNonAiRules(pipeline);
  const clashRules = getClashNonAiRules(pipeline);
  assert.ok(shadowRules.includes('GEOIP,CN,DIRECT'));
  assert.ok(clashRules.includes('GEOIP,CN,DIRECT'));
  assert.strictEqual(clashRules[clashRules.length - 1], 'MATCH,🐟 漏网之鱼');
  assert.strictEqual(shadowRules[shadowRules.length - 1], 'IP-CIDR,::/0,🐟 漏网之鱼,no-resolve');
});

test('Clash_Verge_Rev_Script top-level helpers and dependency edge cases', () => {
  const clashSource = fs.readFileSync(path.join(root, 'Clash_Verge_Rev_Script.js'), 'utf8');
  const ctx = { console: { log() {}, warn() {}, error() {} } };
  vm.createContext(ctx);
  vm.runInContext(clashSource, ctx, { filename: 'Clash_Verge_Rev_Script.js' });

  assert.strictEqual(ctx.normalizeRulePath('.\\rule_providers\\China.yaml'), 'rule_providers/china.yaml');
  assert.strictEqual(ctx.normalizeRulePath('././rule_providers//China.YAML'), 'rule_providers/china.yaml');
  assert.strictEqual(ctx.isDnsMatcherToken('geosite:cn'), true);
  assert.strictEqual(ctx.isDnsMatcherToken('example.org'), true);
  assert.strictEqual(ctx.isDnsMatcherToken('SubscriptionDomain'), false);

  const node = { name: 'Hong Kong | HK-01', type: 'ss', server: '127.0.0.1', port: 1, cipher: 'aes-128-gcm', password: 'test-only' };
  const lowercaseBuiltin = ctx.main({
    proxies: [{ ...node, 'dialer-proxy': 'direct' }],
    dns: { enable: true, nameserver: ['https://1.1.1.1/dns-query#direct&h3=true'] }
  });
  assert.strictEqual(lowercaseBuiltin.proxies[0]['dialer-proxy'], 'DIRECT');
  assert.strictEqual(lowercaseBuiltin.dns.nameserver[0], 'https://1.1.1.1/dns-query#DIRECT&h3=true');

  assert.throws(() => ctx.main({
    proxies: [node],
    dns: { enable: true, nameserver: ['https://1.1.1.1/dns-query#DIRECT&ProxyTwo'] }
  }), /多个代理策略段/);
});

let passed = 0;
for (const item of tests) {
  item.fn();
  passed++;
}
logger.success('in-process unit tests passed (' + passed + '/' + tests.length + ')');
