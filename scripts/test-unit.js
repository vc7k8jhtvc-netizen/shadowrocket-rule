#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Logger = require('./lib/logger');
const { loadClashScript, testNode } = require('./lib/clash-sandbox');
const { activeLines, extractSection, listSectionNames, parseProxyGroups } = require('./lib/conf-parser');
const { replaceBlock } = require('./lib/block-sync');
const { matchDomainRule, matchFirstRule, parseAiRule, sampleHostForRule } = require('./lib/domain-format-validator');
const { loadAiRules } = require('./lib/ai-rules-loader');
const { loadProxyGroups } = require('./lib/proxy-groups-loader');
const { getClashNonAiRules, getShadowrocketNonAiRules, jsSingleQuote, loadRoutingPipeline, renderClashProviderBase, renderClashRuleProviders } = require('./lib/routing-pipeline-loader');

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
  assert.strictEqual(matchDomainRule('DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI', 'a.b-aiplatform.googleapis.com'), '🤖 AI');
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
  assert.strictEqual(pipeline.providers.length, 23);
  assert.strictEqual(pipeline.providerMap.get('HBO').source, 'hbo');
  assert.strictEqual(pipeline.providerMap.get('AppleTV').source, 'apple-tvplus');
  const shadowRules = getShadowrocketNonAiRules(pipeline);
  const clashRules = getClashNonAiRules(pipeline);
  assert.ok(shadowRules.some(rule => rule.includes('/geoip-cn.list,DIRECT')));
  assert.ok(clashRules.includes('RULE-SET,China_IP,DIRECT,no-resolve'));
  assert.ok(!shadowRules.some(rule => rule.startsWith('GEOIP,')));
  assert.ok(!clashRules.some(rule => rule.startsWith('GEOIP,')));
  assert.strictEqual(clashRules[clashRules.length - 1], 'MATCH,🐟 漏网之鱼');
  assert.strictEqual(shadowRules[shadowRules.length - 1], 'IP-CIDR,::/0,🐟 漏网之鱼,no-resolve');
});

test('Clash_Verge_Rev_Script top-level helpers and dependency edge cases', () => {
  const { context: ctx } = loadClashScript({ root, console: { log() {}, warn() {}, error() {} } });

  assert.strictEqual(ctx.normalizeRulePath('.\\rule_providers\\China.yaml'), 'rule_providers/china.yaml');
  assert.strictEqual(ctx.normalizeRulePath('././rule_providers//China.YAML'), 'rule_providers/china.yaml');
  assert.strictEqual(ctx.isDnsMatcherToken('geosite:cn'), true);
  assert.strictEqual(ctx.isDnsMatcherToken('example.org'), true);
  assert.strictEqual(ctx.isDnsMatcherToken('SubscriptionDomain'), false);

  const node = testNode('Hong Kong | HK-01', 1);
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

test('proxy-groups-loader validates cycles and regex filters', () => {
  const loaded = loadProxyGroups({ root });
  assert.strictEqual(loaded.groups.length, 18);
  assert.ok(loaded.allowedPolicies.has('🚀 默认代理'));

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-groups-unit-'));
  try {
    const baseSpec = JSON.parse(fs.readFileSync(path.join(root, 'rules', 'proxy-groups.json'), 'utf8'));
    const cycleSpec = JSON.parse(JSON.stringify(baseSpec));
    cycleSpec.sections[0].groups[0].proxies = ['🤖 AI', '🇭🇰 香港', '🏝️ 台湾', '🇸🇬 新加坡', '🇯🇵 日本', '🇺🇸 美国', '👆 手动选择'];
    const cyclePath = path.join(temp, 'cycle.json');
    fs.writeFileSync(cyclePath, JSON.stringify(cycleSpec), 'utf8');
    assert.throws(() => loadProxyGroups({ root, sourcePath: cyclePath }), /proxy group cycle detected/);

    const badRegexSpec = JSON.parse(JSON.stringify(baseSpec));
    badRegexSpec.sections[0].groups[1].filter = '[unclosed';
    const badRegexPath = path.join(temp, 'bad-regex.json');
    fs.writeFileSync(badRegexPath, JSON.stringify(badRegexSpec), 'utf8');
    assert.throws(() => loadProxyGroups({ root, sourcePath: badRegexPath }), /invalid node filter/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('routing-pipeline-loader enforces entry kinds, inline syntax, unused providers, and safe escaping', () => {
  assert.strictEqual(jsSingleQuote("a'b\\c\nd"), "'a\\'b\\\\c\\nd'");
  const pipeline = loadRoutingPipeline({ root });
  assert.strictEqual(renderClashProviderBase(pipeline), `  const metaRules = '${pipeline.metaRulesBase}';`);

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-unit-'));
  try {
    const base = JSON.parse(fs.readFileSync(path.join(root, 'rules', 'routing-pipeline.json'), 'utf8'));
    const writePipeline = (name, obj) => {
      const target = path.join(temp, name);
      fs.writeFileSync(target, JSON.stringify(obj), 'utf8');
      return target;
    };

    const badDomain = JSON.parse(JSON.stringify(base));
    badDomain.preAi[1].entries[0].rule = 'DOMAIN-SUFFIX,not valid host,DIRECT';
    assert.throws(() => loadRoutingPipeline({ root, sourcePath: writePipeline('bad-domain.json', badDomain) }), /invalid inline domain rule/);

    const badCidr = JSON.parse(JSON.stringify(base));
    badCidr.preAi[1].entries[0].rule = 'IP-CIDR,not-a-cidr/999,DIRECT';
    assert.throws(() => loadRoutingPipeline({ root, sourcePath: writePipeline('bad-cidr.json', badCidr) }), /invalid inline CIDR rule/);
    const wrongFamily = JSON.parse(JSON.stringify(base));
    wrongFamily.preAi[1].entries[0].rule = 'IP-CIDR6,10.0.0.0/8,DIRECT';
    assert.throws(() => loadRoutingPipeline({ root, sourcePath: writePipeline('wrong-cidr-family.json', wrongFamily) }), /IP-CIDR6 must use an IPv6 CIDR/);
    const badProviderId = JSON.parse(JSON.stringify(base));
    badProviderId.providers[0].id = 'bad id';
    assert.throws(() => loadRoutingPipeline({ root, sourcePath: writePipeline('bad-provider-id.json', badProviderId) }), /provider has invalid id/);
    const hyphenId = JSON.parse(JSON.stringify(base));
    hyphenId.providers.find(provider => provider.id === 'GitHub').id = 'GitHub-Test';
    for (const stage of [...hyphenId.preAi, ...hyphenId.postAi]) {
      for (const entry of stage.entries || stage.groups.flatMap(group => group.entries)) {
        if (entry.provider === 'GitHub') entry.provider = 'GitHub-Test';
      }
    }
    const hyphenPipeline = loadRoutingPipeline({ root, sourcePath: writePipeline('hyphen-provider-id.json', hyphenId) });
    assert(renderClashRuleProviders(hyphenPipeline).includes("'GitHub-Test': geositeProvider('github')"), 'provider IDs must be emitted as quoted JS object keys');

    const mismatchKind = JSON.parse(JSON.stringify(base));
    const domainSetEntry = mismatchKind.postAi
      .flatMap(stage => stage.groups)
      .flatMap(group => group.entries)
      .find(entry => entry.kind === 'domain-set');
    assert.ok(domainSetEntry, 'expected at least one domain-set entry in routing-pipeline.json');
    domainSetEntry.kind = 'rule-set';
    assert.throws(() => loadRoutingPipeline({ root, sourcePath: writePipeline('mismatch.json', mismatchKind) }), /must use geoip or self-text provider/);

    const badNoResolveDomainSet = JSON.parse(JSON.stringify(base));
    badNoResolveDomainSet.preAi[0].entries[0].noResolve = true;
    assert.throws(() => loadRoutingPipeline({ root, sourcePath: writePipeline('bad-noresolve-domain.json', badNoResolveDomainSet) }), /must not set noResolve/);

    const missingNoResolveGeoip = JSON.parse(JSON.stringify(base));
    missingNoResolveGeoip.preAi[0].entries[1].noResolve = false;
    assert.throws(() => loadRoutingPipeline({ root, sourcePath: writePipeline('missing-noresolve-geoip.json', missingNoResolveGeoip) }), /geoip rule-set entry must set noResolve/);

    const unused = JSON.parse(JSON.stringify(base));
    unused.providers.push({ id: 'UnusedProvider', kind: 'metacubex-geosite', source: 'unused' });
    assert.throws(() => loadRoutingPipeline({ root, sourcePath: writePipeline('unused.json', unused) }), /unused provider/);

    const badTerminal = JSON.parse(JSON.stringify(base));
    badTerminal.terminal.clash = ['MATCH,MissingGroup'];
    assert.throws(() => loadRoutingPipeline({ root, sourcePath: writePipeline('bad-terminal.json', badTerminal) }), /unknown policy/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('block-sync rejects indented or inline-suffixed markers', () => {
  const begin = '# >>> BEGIN >>>';
  const end = '# <<< END <<<';
  assert.throws(() => replaceBlock('  ' + begin + '\nold\n' + end, begin, end, 'new', 'indented'), /missing generated-block begin marker/);
  assert.throws(() => replaceBlock(begin + ' extra\nold\n' + end, begin, end, 'new', 'trailing'), /missing generated-block begin marker/);
});

test('conf-parser handles trailing whitespace on section headers', () => {
  const sample = '[General]   \ninclude = WestData.conf\n[Rule]\t\nGEOIP,CN,DIRECT\n';
  assert.deepStrictEqual(listSectionNames(sample), ['General', 'Rule']);
  assert.deepStrictEqual(activeLines(extractSection(sample, 'General')), ['include = WestData.conf']);
});

test('domain-format-validator rejects TLD wildcards while keeping valid wildcards', () => {
  assert.strictEqual(parseAiRule('DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI', 'gemini').type, 'DOMAIN-WILDCARD');
  assert.strictEqual(parseAiRule('DOMAIN-WILDCARD,*.example.com,🤖 AI', 'openai').type, 'DOMAIN-WILDCARD');
  assert.throws(() => parseAiRule('DOMAIN-WILDCARD,*.com,🤖 AI', 'openai'), /unsupported AI rule syntax/);
  assert.throws(() => parseAiRule('DOMAIN-WILDCARD,example.*,🤖 AI', 'openai'), /unsupported AI rule syntax/);
});

test('ai-rules-loader detects wildcard shadowing', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-wildcard-unit-'));
  try {
    const suffixShadowsWildcard = path.join(temp, 'suffix-wildcard.json');
    fs.writeFileSync(suffixShadowsWildcard, JSON.stringify({
      sections: [{ id: 's1', title: 'S1', rules: ['DOMAIN-SUFFIX,example.com,🤖 AI', 'DOMAIN-WILDCARD,*.example.com,🤖 AI'] }]
    }), 'utf8');
    assert.throws(() => loadAiRules({ root, sourcePath: suffixShadowsWildcard }), /redundant shadowed AI rule/);

    const wildcardShadowsDomain = path.join(temp, 'wildcard-domain.json');
    fs.writeFileSync(wildcardShadowsDomain, JSON.stringify({
      sections: [{ id: 's1', title: 'S1', rules: ['DOMAIN-WILDCARD,*-ai.example.com,🤖 AI', 'DOMAIN,us-ai.example.com,DIRECT'] }]
    }), 'utf8');
    assert.throws(() => loadAiRules({ root, sourcePath: wildcardShadowsDomain }), /shadowed AI rule order/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('Clash_Verge_Rev_Script normalizes dot segments and rejects array/empty-string dependencies', () => {
  const { context: ctx } = loadClashScript({ root, console: { log() {}, warn() {}, error() {} } });
  assert.strictEqual(ctx.normalizeRulePath('./rule_providers/a/../China.yaml'), 'rule_providers/china.yaml');
  assert.strictEqual(ctx.normalizeRulePath('./rule_providers/./China.yaml'), 'rule_providers/china.yaml');

  const node = testNode('Hong Kong | HK-01', 1);
  assert.throws(() => ctx.main({ proxies: [node], listeners: [[]] }), /listeners 格式无效/);
  assert.throws(() => ctx.main({ proxies: [node], tunnels: [[]] }), /tunnels 格式无效/);
  assert.throws(() => ctx.main({ proxies: [node], 'proxy-providers': { Bad: [] } }), /Provider 格式无效/);
  assert.throws(() => ctx.main({ proxies: [{ ...node, 'dialer-proxy': '' }] }), /无效策略/);
  assert.throws(() => ctx.main({
    proxies: [node],
    'proxy-providers': { WestData: { type: 'http', url: 'https://example.invalid/sub', proxy: '' } }
  }), /无效策略/);
});

test('logger respects DEBUG environment variable', () => {
  const prev = process.env.DEBUG;
  try {
    process.env.DEBUG = '1';
    assert.strictEqual(new Logger('[test]').verbose, true);
    process.env.DEBUG = '0';
    assert.strictEqual(new Logger('[test]').verbose, false);
  } finally {
    if (prev === undefined) delete process.env.DEBUG;
    else process.env.DEBUG = prev;
  }
});

let passed = 0;
for (const item of tests) {
  item.fn();
  passed++;
}
logger.success('in-process unit tests passed (' + passed + '/' + tests.length + ')');
