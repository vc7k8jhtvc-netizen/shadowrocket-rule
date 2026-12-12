const Logger = require('./lib/logger');
const logger = new Logger('[dual-client]');
Logger.installProcessHandlers(logger, 'FAIL');

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { activeLines, extractSection, parseProxyGroups } = require('./lib/conf-parser');
const { loadAiRules } = require('./lib/ai-rules-loader');
const { getClashNonAiRules, getShadowrocketNonAiRules, loadRoutingPipeline } = require('./lib/routing-pipeline-loader');

const root = path.resolve(__dirname, '..');
const shadowrocket = fs.readFileSync(path.join(root, 'Shadowrocket_Routing.conf'), 'utf8');
const clashSource = fs.readFileSync(path.join(root, 'Clash_Verge_Rev_Script.js'), 'utf8');
const groupSpec = JSON.parse(fs.readFileSync(path.join(root, 'rules', 'proxy-groups.json'), 'utf8'));
const configuredGroups = groupSpec.sections.flatMap(section => section.groups);
const aiRules = loadAiRules({ root });
const pipeline = loadRoutingPipeline({ root });

const assert = (condition, message) => { if (!condition) throw new Error(message); };

const { choices: shadowGroups, filters: shadowFilters } = parseProxyGroups(shadowrocket);

const context = { console: { log() {}, warn() {}, error() {} } };
vm.createContext(context);
vm.runInContext(clashSource, context);
const clash = context.main({
  proxies: [
    { name: 'Hong Kong | HK-01', type: 'ss', server: '127.0.0.1', port: 1, cipher: 'aes-128-gcm', password: 'test-only' },
    { name: 'Taiwan | TW-01', type: 'ss', server: '127.0.0.1', port: 2, cipher: 'aes-128-gcm', password: 'test-only' },
    { name: 'Singapore | SG-01', type: 'ss', server: '127.0.0.1', port: 3, cipher: 'aes-128-gcm', password: 'test-only' },
    { name: 'Japan | JP-01', type: 'ss', server: '127.0.0.1', port: 4, cipher: 'aes-128-gcm', password: 'test-only' },
    { name: 'United States | US-01', type: 'ss', server: '127.0.0.1', port: 5, cipher: 'aes-128-gcm', password: 'test-only' }
  ]
});
const clashGroups = new Map(clash['proxy-groups'].map(g => [g.name, g]));

const expectedOrder = configuredGroups.map(group => group.name);
assert(JSON.stringify([...shadowGroups.keys()]) === JSON.stringify(expectedOrder), 'Shadowrocket display order drift');
assert(JSON.stringify([...clashGroups.keys()]) === JSON.stringify(expectedOrder), 'Clash display order drift');
assert(!shadowGroups.has('🛑 广告拦截') && !clashGroups.has('🛑 广告拦截'), 'legacy Advertising group must be absent in both clients');
assert(!shadowGroups.has('🧩 自定义') && !clashGroups.has('🧩 自定义'), 'removed Custom group must be absent in both clients');
assert(!clash['rule-providers'].Advertising && !clash['rule-providers'].Advertising_Domain, 'Clash Advertising providers must be absent');

const parityGroups = configuredGroups.filter(group => group.kind === 'fixed').map(group => group.name);
for (const name of parityGroups) {
  assert(shadowGroups.has(name), 'Shadowrocket missing parity group: ' + name);
  assert(clashGroups.has(name), 'Clash missing parity group: ' + name);
  assert(JSON.stringify(shadowGroups.get(name)) === JSON.stringify(clashGroups.get(name).proxies || []), 'proxy group drift between clients: ' + name);
}

assert(!clash['rule-providers'].Custom, 'removed Clash Custom rule-provider must be absent');
assert(!clash['rule-providers'].Global, 'old Clash Global rule-provider must be absent');
assert(!clash['rule-providers'].OpenAI_Voice, 'Clash removed OpenAI_Voice rule-provider must be absent');

// Validate every Clash rule-provider against the routing pipeline SSOT.
for (const expected of pipeline.providers) {
  const actual = clash['rule-providers'][expected.id];
  assert(actual, 'Clash ' + expected.id + ' rule-provider missing');
  assert(actual.behavior === expected.behavior, 'Clash ' + expected.id + ' provider behavior drift');
  assert(actual.format === expected.format, 'Clash ' + expected.id + ' provider format drift');
  assert(actual.url === expected.clashUrl, 'Clash ' + expected.id + ' provider source drift');
  assert(actual.path === expected.clashPath, 'Clash ' + expected.id + ' provider path drift');
}
assert(
  JSON.stringify(Object.keys(clash['rule-providers'])) === JSON.stringify(pipeline.providers.map(p => p.id)),
  'Clash rule-provider set drift from rules/routing-pipeline.json'
);

const nodeGroups = configuredGroups.filter(group => group.kind !== 'fixed').map(group => group.name);
const provider = context.main({ 'proxy-providers': { WestData: { type: 'http', url: 'https://example.invalid/sub' } } });
const providerGroups = new Map(provider['proxy-groups'].map(g => [g.name, g]));
for (const name of nodeGroups) {
  assert(shadowFilters.has(name), 'Shadowrocket missing node filter: ' + name);
  assert(providerGroups.has(name), 'Clash missing node group: ' + name);
  assert(shadowFilters.get(name) === providerGroups.get(name).filter, 'node filter drift between clients: ' + name);
}

const shadowRules = activeLines(extractSection(shadowrocket, 'Rule'));
assert(!shadowRules.some(r => /Advertising|广告拦截/.test(r)) && !clash.rules.some(r => /Advertising|广告拦截/.test(r)),
  'Advertising must be absent in both routing rule lists');
assert(shadowRules.includes('GEOIP,CN,DIRECT'), 'Shadowrocket GEOIP direct rule missing');
assert(clash.rules.includes('GEOIP,CN,DIRECT'), 'Clash GEOIP direct rule missing');
assert(!clash.rules.includes('GEOIP,CN,DIRECT,no-resolve'), 'Clash GEOIP must not use no-resolve for parity');

const rulePolicy = rule => {
  const parts = rule.split(',');
  return parts[parts.length - 1] === 'no-resolve' ? parts[parts.length - 2] : parts[parts.length - 1];
};
const isAiRule = rule => rulePolicy(rule) === '🤖 AI';
const shadowAi = shadowRules.filter(r => r.startsWith('DOMAIN') && isAiRule(r));
const clashAi = clash.rules.filter(r => r.startsWith('DOMAIN') && isAiRule(r));
assert(JSON.stringify(shadowAi) === JSON.stringify(clashAi), 'AI manual rules drift between clients');
assert(!shadowrocket.includes('/OpenAI_Voice.list'), 'Shadowrocket removed OpenAI_Voice.list reference must be absent');
assert(!clashSource.includes('/OpenAI_Voice.list'), 'Clash removed OpenAI_Voice.list reference must be absent');
assert(!clash.rules.some(r => r.startsWith('RULE-SET,OpenAI_Voice,')), 'Clash removed OpenAI_Voice rule must be absent');
assert(!shadowrocket.includes('/Custom.list'), 'Shadowrocket removed Custom.list reference must be absent');
assert(!clashSource.includes('/Custom.list'), 'Clash removed Custom.list reference must be absent');
assert(!clash.rules.some(r => r.startsWith('RULE-SET,Custom,')), 'Clash removed Custom rule must be absent');
assert(!shadowrocket.includes('/Global.list'), 'Shadowrocket old Global.list reference must be absent');
assert(!clashSource.includes('/Global.list'), 'Clash old Global.list reference must be absent');

const shadowAdult = `RULE-SET,${pipeline.providerMap.get('Adult').shadowrocketUrl},🔞 NSFW`;
const clashAdult = 'RULE-SET,Adult,🔞 NSFW,no-resolve';
assert(shadowRules.includes(shadowAdult), 'Shadowrocket Adult rule missing');
assert(clash.rules.includes(clashAdult), 'Clash Adult rule missing');

const aiDirectRules = aiRules.sections.flatMap(section => section.rules).filter(rule => !isAiRule(rule));
const expectedShadowNonAi = getShadowrocketNonAiRules(pipeline, aiDirectRules);
const expectedClashNonAi = getClashNonAiRules(pipeline, aiDirectRules);
const shadowNonAi = shadowRules.filter(r => !isAiRule(r));
const clashNonAi = clash.rules.filter(r => !isAiRule(r));
assert(JSON.stringify(shadowNonAi) === JSON.stringify(expectedShadowNonAi), 'Shadowrocket non-AI rule sequence drift');
assert(JSON.stringify(clashNonAi) === JSON.stringify(expectedClashNonAi), 'Clash non-AI rule sequence drift');

logger.success('Shadowrocket and Clash parity checks (no Advertising)');
