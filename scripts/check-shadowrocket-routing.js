const Logger = require('./lib/logger');
const logger = new Logger('[shadowrocket-routing]');
Logger.installProcessHandlers(logger, 'FAIL');

const fs = require('fs');
const path = require('path');
const { activeLines, extractSection, listSectionNames, parseProxyGroups } = require('./lib/conf-parser');
const { loadProxyGroups } = require('./lib/proxy-groups-loader');
const { getShadowrocketNonAiRules, loadRoutingPipeline } = require('./lib/routing-pipeline-loader');
const { validateLocalShadowrocketRules } = require('./sync-shadowrocket-rules');

const root = path.resolve(__dirname, '..');
const routing = fs.readFileSync(path.join(root, 'Shadowrocket_Routing.conf'), 'utf8');
const groupSpec = loadProxyGroups({ root });
const configuredGroups = groupSpec.groups;
const pipeline = loadRoutingPipeline({ root });
const assert = (condition, message) => { if (!condition) throw new Error(message); };
assert(!routing.includes('blackmatrix7/ios_rule_script'), 'deprecated blackmatrix7 URL must be absent');
validateLocalShadowrocketRules({ root, pipeline });

const sections = listSectionNames(routing);
assert(JSON.stringify(sections) === JSON.stringify(['General', 'Proxy Group', 'Rule']),
  'routing config must contain only [General], [Proxy Group] and [Rule]');
assert(JSON.stringify(activeLines(extractSection(routing, 'General'))) === JSON.stringify(['include = WestData.conf']),
  'routing [General] must only include WestData.conf');

for (const forbidden of ['[Proxy]', '[Host]', '[URL Rewrite]', '[MITM]', '[Script]', 'dns-server', 'fallback-dns-server', 'tun-excluded-routes', 'skip-proxy', 'use-local-host-item-for-proxy', 'ca-passphrase', 'ca-p12']) {
  assert(!routing.includes(forbidden), 'routing config must not own base setting: ' + forbidden);
}

const { groups } = parseProxyGroups(routing);

const expectedGroups = configuredGroups.map(group => group.name);
assert(JSON.stringify([...groups.keys()]) === JSON.stringify(expectedGroups), 'proxy group display order changed unexpectedly');
assert(!groups.has('🛑 广告拦截'), 'legacy Advertising group must be absent');
assert(!groups.has('🧩 自定义'), 'removed Custom group must be absent');
assert(!groups.has('🎬 Netflix'), 'renamed Netflix group must be absent');

const expectedDefaults = {
  '🚀 默认代理': '🇭🇰 香港',
  '🔞 NSFW': '🚀 默认代理',
  '🐟 漏网之鱼': '🚀 默认代理',
  '🤖 AI': '🇸🇬 新加坡',
  '🍎 Apple': 'DIRECT',
  '🔎 Google': '🚀 默认代理',
  '💻 开发工具': '🚀 默认代理',
  '🪟 Microsoft': 'DIRECT',
  '📱 社交媒体': '🇸🇬 新加坡',
  '▶️ YouTube': '🚀 默认代理',
  '🎬 流媒体': '🇸🇬 新加坡',
  '✈️ Telegram': '🚀 默认代理'
};
for (const [name, expected] of Object.entries(expectedDefaults)) {
  assert(groups.get(name)[0] === expected, name + ' default changed: expected ' + expected);
}

assert(JSON.stringify(groups.get('🎬 流媒体').filter(x => !x.includes('='))) === JSON.stringify(['🇸🇬 新加坡', '🇭🇰 香港', '🏝️ 台湾', '🇯🇵 日本', '🇺🇸 美国', '🚀 默认代理', '👆 手动选择']), 'Streaming group options changed unexpectedly');
assert(JSON.stringify(groups.get('📱 社交媒体').filter(x => !x.includes('='))) === JSON.stringify(['🇸🇬 新加坡', '🇭🇰 香港', '🏝️ 台湾', '🇯🇵 日本', '🇺🇸 美国', '🚀 默认代理', '👆 手动选择']), 'Social media group options changed unexpectedly');
assert(JSON.stringify(groups.get('🤖 AI').filter(x => !x.includes('='))) === JSON.stringify(['🇸🇬 新加坡', '🇯🇵 日本', '🇺🇸 美国', '🏝️ 台湾', '🇭🇰 香港', '🚀 默认代理', '👆 手动选择']), 'AI group options changed unexpectedly');
assert(JSON.stringify(groups.get('🔞 NSFW').filter(x => !x.includes('='))) === JSON.stringify(['🚀 默认代理', '🇭🇰 香港', '🏝️ 台湾', '🇸🇬 新加坡', '🇯🇵 日本', '🇺🇸 美国', '👆 手动选择']), 'NSFW group options changed unexpectedly');
const fullChoiceGroups = configuredGroups.filter(group => group.kind === 'fixed').map(group => group.name);
for (const name of fullChoiceGroups) {
  for (const choice of ['🇭🇰 香港', '🏝️ 台湾', '🇸🇬 新加坡', '🇯🇵 日本', '🇺🇸 美国', '👆 手动选择']) {
    assert(groups.get(name).includes(choice), name + ' missing shared routing choice: ' + choice);
  }
}
assert(groups.get('🐟 漏网之鱼').includes('DIRECT'), 'fallback group must include DIRECT');
assert(groups.get('🐟 漏网之鱼').includes('👆 手动选择'), 'fallback group must include manual selection');

const expectedFilters = Object.fromEntries(configuredGroups
  .filter(group => group.kind !== 'fixed')
  .map(group => [group.name, group.filter]));
for (const [name, filter] of Object.entries(expectedFilters)) {
  assert(groups.get(name).includes('policy-regex-filter=' + filter), name + ' node filter changed unexpectedly');
}

const groupEdges = new Map();
for (const [name, options] of groups) {
  const members = options.filter(option => !option.includes('='));
  for (const member of members) {
    assert(groups.has(member) || ['DIRECT', 'REJECT'].includes(member), 'group references missing policy: ' + name + ' -> ' + member);
  }
  groupEdges.set(name, members.filter(member => groups.has(member)));
}
const visiting = new Set(), visited = new Set();
function visitGroup(name) {
  assert(!visiting.has(name), 'proxy group cycle detected at: ' + name);
  if (visited.has(name)) return;
  visiting.add(name);
  for (const member of groupEdges.get(name)) visitGroup(member);
  visiting.delete(name);
  visited.add(name);
}
for (const name of groups.keys()) visitGroup(name);

const rules = activeLines(extractSection(routing, 'Rule'));
assert(new Set(rules).size === rules.length, 'duplicate Shadowrocket rules detected');
assert(!rules.some(rule => /Advertising|广告拦截/.test(rule)), 'legacy Advertising routing rule must be absent');
const builtins = new Set(['DIRECT', 'REJECT']);
const allowedRuleTypes = new Set(['DOMAIN', 'DOMAIN-SUFFIX', 'DOMAIN-WILDCARD', 'IP-CIDR', 'IP-CIDR6', 'GEOIP', 'RULE-SET', 'DOMAIN-SET']);
for (const rule of rules) {
  const parts = rule.split(',');
  assert(allowedRuleTypes.has(parts[0]), 'unsupported Shadowrocket rule type: ' + rule);
  const policy = parts[0] === 'GEOIP'
    ? parts[2]
    : (parts[parts.length - 1] === 'no-resolve' ? parts[parts.length - 2] : parts[parts.length - 1]);
  assert(builtins.has(policy) || groups.has(policy), 'rule references missing policy: ' + policy);
}

const hboMarker = `DOMAIN-SET,${pipeline.providerMap.get('HBO').shadowrocketUrl},🎬 流媒体`;
const appleTvMarker = `DOMAIN-SET,${pipeline.providerMap.get('AppleTV').shadowrocketUrl},🎬 流媒体`;
const appleMarker = `DOMAIN-SET,${pipeline.providerMap.get('Apple').shadowrocketUrl},🍎 Apple`;
assert(rules.includes(hboMarker), 'HBO routing rule missing');
assert(rules.includes(appleTvMarker), 'AppleTV routing rule missing');
assert(rules.indexOf(appleTvMarker) < rules.indexOf(appleMarker), 'AppleTV streaming rule must precede Apple');
const adultMarker = `RULE-SET,${pipeline.providerMap.get('Adult').shadowrocketUrl},🔞 NSFW`;
assert(rules.includes(adultMarker), 'Adult.list routing rule missing');
assert(!routing.includes('/Custom.list'), 'removed Custom.list must be absent');
assert(!routing.includes('/OpenAI_Voice.list'), 'removed OpenAI_Voice.list must be absent');
assert(!routing.includes('/Global.list'), 'routing must not use old Global.list');
assert(!groups.has('🌍 Global'), 'old Global policy group must not return');

const strictListRulePattern = /^DOMAIN(?:-SUFFIX)?,[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const parseDomainRule = (rule, label) => {
  const [type, domain] = rule.split(',');
  return { type, domain: domain.toLowerCase(), raw: rule, label };
};
const rulesOverlap = (a, b) => (
  a.domain === b.domain ||
  (a.type === 'DOMAIN-SUFFIX' && b.domain.endsWith('.' + a.domain)) ||
  (b.type === 'DOMAIN-SUFFIX' && a.domain.endsWith('.' + b.domain))
);

const adultRulesText = fs.readFileSync(path.join(root, 'Adult.list'), 'utf8');
const adultRules = activeLines(adultRulesText);
assert(adultRules.length > 0, 'Adult.list must not be empty');
assert(new Set(adultRules).size === adultRules.length, 'duplicate Adult.list entry detected');
for (const rule of adultRules) assert(strictListRulePattern.test(rule), 'unsupported Adult.list rule syntax: ' + rule);

const parsedAdult = adultRules.map(rule => parseDomainRule(rule, 'Adult.list'));
for (let i = 0; i < parsedAdult.length; i++) {
  for (let j = i + 1; j < parsedAdult.length; j++) {
    assert(!rulesOverlap(parsedAdult[i], parsedAdult[j]), `overlapping/redundant Adult.list entries: ${parsedAdult[i].raw} vs ${parsedAdult[j].raw}`);
  }
}
const mainDomainRules = rules
  .filter(rule => rule.startsWith('DOMAIN,') || rule.startsWith('DOMAIN-SUFFIX,'))
  .map(rule => parseDomainRule(rule, 'Shadowrocket_Routing.conf'));
for (const item of parsedAdult) {
  for (const mainItem of mainDomainRules) {
    assert(!rulesOverlap(item, mainItem), `overlapping rule between Adult.list and Shadowrocket_Routing.conf: ${item.raw} vs ${mainItem.raw}`);
  }
}

const terminalRules = pipeline.terminal.shadowrocket;
assert(!rules.some(rule => rule.startsWith('FINAL,')), 'Shadowrocket FINAL must not be used');
assert(JSON.stringify(rules.slice(-terminalRules.length)) === JSON.stringify(terminalRules),
  'explicit terminal rules must be the final three Shadowrocket rules');

// Verify full non-AI pipeline ordering plus key AI anchors.
const expectedNonAi = getShadowrocketNonAiRules(pipeline);
const preAiCount = pipeline.preAi.reduce((count, stage) => count + stage.entries.length, 0);
const requiredOrder = [
  ...expectedNonAi.slice(0, preAiCount),
  'DOMAIN-SUFFIX,chatgpt.com,🤖 AI',
  'DOMAIN-SUFFIX,gemini.google,🤖 AI',
  'DOMAIN-SUFFIX,grok.com,🤖 AI',
  'DOMAIN-SUFFIX,githubcopilot.com,🤖 AI',
  ...expectedNonAi.slice(preAiCount)
];
let previous = -1;
for (const marker of requiredOrder) {
  const index = rules.indexOf(marker);
  assert(index !== -1, 'missing required rule: ' + marker);
  assert(index > previous, 'rule order regression near: ' + marker);
  previous = index;
}

for (const requiredRule of [
  'DOMAIN-SUFFIX,supabase.com,💻 开发工具',
  'DOMAIN-SUFFIX,supabase.co,💻 开发工具',
  'DOMAIN-SUFFIX,supabase.in,💻 开发工具',
  'DOMAIN-SUFFIX,instagr.am,📱 社交媒体',
  'DOMAIN-SUFFIX,fbcdn.net,📱 社交媒体',
  'DOMAIN-SUFFIX,fbcdn.com,📱 社交媒体',
  'DOMAIN-SUFFIX,threads.net,📱 社交媒体',
  'DOMAIN-SUFFIX,threads.com,📱 社交媒体',
  'DOMAIN-SUFFIX,facebook.com,📱 社交媒体',
  'DOMAIN-SUFFIX,fbsbx.com,📱 社交媒体',
  'DOMAIN-SUFFIX,shanghaidisneyresort.com,DIRECT',
  'DOMAIN-SUFFIX,aiv-delivery.net,🎬 流媒体',
  'DOMAIN,atv-ps.amazon.com,🎬 流媒体',
  'DOMAIN,atv-ps-eu.amazon.com,🎬 流媒体',
  'DOMAIN,atv-ps-eu.amazon.co.uk,🎬 流媒体',
  'DOMAIN,atv-ps-fe.amazon.com,🎬 流媒体',
  'DOMAIN,atv-ps-fe.amazon.co.jp,🎬 流媒体',
  'DOMAIN,atv-ext.amazon.com,🎬 流媒体',
  'DOMAIN,atv-ext-eu.amazon.com,🎬 流媒体',
  'DOMAIN,atv-ext-fe.amazon.com,🎬 流媒体',
  'DOMAIN,avodmp4s3ww-a.akamaihd.net,🎬 流媒体',
  'IP-CIDR,17.0.0.0/8,🍎 Apple,no-resolve'
]) {
  assert(rules.includes(requiredRule), 'missing required inline routing rule: ' + requiredRule);
}

assert(!routing.includes('🐟 FINAL'), 'obsolete FINAL policy group must be absent');
logger.success('Shadowrocket routing, no Advertising, and Adult.list checks');
