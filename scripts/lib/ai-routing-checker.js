#!/usr/bin/env node
'use strict';

const { assertSectionLayout, getSection } = require('./ai-rules-loader');
const { matchFirstRule, sampleHostForRule } = require('./domain-format-validator');
const { createDomainRouter } = require('./domain-route-simulator');
const { loadRoutingPipeline } = require('./routing-pipeline-loader');
const {
  CANVA_SUFFIX_PATTERN,
  GEMINI_NEGATIVE_HOSTS,
  SHARED_GOOGLE_HOSTS,
  SHARED_SAAS_HOSTS,
  assertAbsentFromAi,
  assertRoutedToAi
} = require('./shared-saas-checker');

const EXPECTED_SECTION_IDS = ['openai', 'personal-relay', 'ai-search', 'ai-platforms', 'gemini', 'grok', 'claude', 'copilot', 'canva', 'other-ai'];
const CLAUDE_NEGATIVE_HOSTS = ['unrelated.example', 'fakeclaude.ai.evil.example', 'cdn.jsdelivr.net', 'deepseek.com'];

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function sectionRules(aiRules, id) {
  const section = getSection(aiRules, id);
  assert(Array.isArray(section.rules) && section.rules.length > 0, 'rules/ai-rules.json empty section: ' + id);
  return section.rules;
}

function checkAiRouting(context, aiRules) {
  const clash = context.getClashConfig();
  const clients = [['Clash', clash.rules], ['Shadowrocket', context.routingRules]];
  const allAiSourceRules = aiRules.sections.flatMap(section => section.rules);
  const route = context.routeManualRule;
  const pipeline = loadRoutingPipeline({ root: context.root });
  const routers = [
    ['Clash', createDomainRouter({ rules: clash.rules, pipeline, root: context.root })],
    ['Shadowrocket', createDomainRouter({ rules: context.routingRules, pipeline, root: context.root })]
  ];

  assertSectionLayout(aiRules, EXPECTED_SECTION_IDS);
  assert(context.routing.includes('include = WestData.conf'), 'WestData include must be preserved');



  // Shared SaaS/CDN dependencies must never be globally captured by AI.
  for (const [name, rules] of [['ai-rules.json', allAiSourceRules], ['Clash', clash.rules], ['Shadowrocket', context.routingRules]]) {
    assertAbsentFromAi(rules, SHARED_SAAS_HOSTS, route, name, 'must not globally force shared SaaS through AI');
  }

  const openaiRules = sectionRules(aiRules, 'openai');
  for (const rule of openaiRules) {
    assert(rule.endsWith(',🤖 AI'), 'OpenAI section rule must route to AI: ' + rule);
    assert(clash.rules.includes(rule), 'Clash missing scoped OpenAI rule: ' + rule);
    assert(context.routingRules.includes(rule), 'Shadowrocket missing scoped OpenAI rule: ' + rule);
  }
  for (const anchor of [
    'DOMAIN-SUFFIX,openai.com,🤖 AI',
    'DOMAIN-SUFFIX,chatgpt.com,🤖 AI',
    'DOMAIN,openai-api.arkoselabs.com,🤖 AI',
    'DOMAIN-WILDCARD,chatgpt-async-webps-prod-*.webpubsub.azure.com,🤖 AI'
  ]) {
    assert(openaiRules.includes(anchor), 'OpenAI core anchor missing from ai-rules.json: ' + anchor);
  }

  const grokRules = sectionRules(aiRules, 'grok');
  for (const rule of grokRules) {
    assert(rule.endsWith(',🤖 AI'), 'Grok section rule must route to AI: ' + rule);
    assert(clash.rules.includes(rule), 'Clash missing scoped Grok rule: ' + rule);
    assert(context.routingRules.includes(rule), 'Shadowrocket missing scoped Grok rule: ' + rule);
  }
  const grokRule = 'DOMAIN-SUFFIX,grok.x.com,🤖 AI';
  assert(grokRules.includes(grokRule), 'Grok core anchor missing from ai-rules.json: ' + grokRule);
  assert(clash.rules.indexOf(grokRule) < clash.rules.indexOf('RULE-SET,Twitter,📱 社交媒体'),
    'Clash grok.x.com must precede Twitter');
  assert(context.routingRules.indexOf(grokRule) < context.routingRules.indexOf('DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-twitter.list,📱 社交媒体'),
    'Shadowrocket grok.x.com must precede Twitter');

  assert(!clash['rule-providers'].OpenAI_Voice && !clash.rules.some(rule => rule.startsWith('RULE-SET,OpenAI_Voice,')),
    'Clash removed OpenAI_Voice routing must stay absent');
  assert(!context.routingRules.some(rule => rule.includes('OpenAI_Voice.list')),
    'Shadowrocket removed OpenAI_Voice routing must stay absent');
  for (const removedVoiceHost of ['chatgpt.livekit.cloud', 'host.livekit.cloud', 'turn.livekit.cloud']) {
    for (const [name, rules] of [['ai-rules.json', allAiSourceRules], ['Clash', clash.rules], ['Shadowrocket', context.routingRules]]) {
      assert(route(rules, removedVoiceHost) !== '🤖 AI', name + ' must not reintroduce removed OpenAI Voice host: ' + removedVoiceHost);
    }
  }

  // Declared personal AI relay: an explicit cap outside vendor domains.
  const personalRelayRules = [
    'DOMAIN-SUFFIX,a6api.vip,🤖 AI',
    'DOMAIN-SUFFIX,a6api.com,🤖 AI'
  ];
  assert(JSON.stringify(sectionRules(aiRules, 'personal-relay')) === JSON.stringify(personalRelayRules),
    'personal AI relay rule set must match exact declared entries');
  for (const rule of personalRelayRules) {
    assert(clash.rules.includes(rule), 'Clash missing personal AI relay rule: ' + rule);
    assert(context.routingRules.includes(rule), 'Shadowrocket missing personal AI relay rule: ' + rule);
  }

  assert(!clash['rule-providers'].Custom && !clash.rules.some(rule => rule.startsWith('RULE-SET,Custom,')),
    'Clash removed Custom routing must stay absent');
  assert(!context.routingRules.some(rule => rule.includes('Custom.list')), 'Shadowrocket removed Custom routing must stay absent');
  assert(!context.routing.includes('📺 Apple TV'), 'Shadowrocket removed Apple TV group must stay absent');
  assert(!context.clashSource.includes('📺 Apple TV'), 'Clash removed Apple TV group must stay absent');
  assert(clash['rule-providers'].AppleTV, 'Clash AppleTV streaming provider missing');
  assert(clash['rule-providers'].AppleTV.url.endsWith('/geo/geosite/apple-tvplus.mrs'),
    'Clash AppleTV provider must use MetaCubeX geosite/apple-tvplus');
  const clashAppleTvRule = 'RULE-SET,AppleTV,🎬 流媒体';
  assert(clash.rules.includes(clashAppleTvRule), 'Clash AppleTV must route to streaming');
  const clashAppleIndex = clash.rules.indexOf('RULE-SET,Apple,🍎 Apple');
  assert(clashAppleIndex !== -1 && clash.rules.indexOf(clashAppleTvRule) < clashAppleIndex,
    'Clash AppleTV streaming rule must precede Apple');
  const shadowAppleTvRule = context.routingRules.find(rule => /\/geosite-apple-tvplus\.list,🎬 流媒体$/.test(rule));
  assert(shadowAppleTvRule, 'Shadowrocket AppleTV must route to streaming via geosite-apple-tvplus.list');
  const shadowAppleIndex = context.routingRules.findIndex(rule => /\/geosite-apple\.list,🍎 Apple$/.test(rule));
  assert(shadowAppleIndex !== -1 && context.routingRules.indexOf(shadowAppleTvRule) < shadowAppleIndex,
    'Shadowrocket AppleTV streaming rule must precede Apple');
  assert(!context.routingRules.some(rule => rule.includes('/AppleTV.list')),
    'Shadowrocket legacy AppleTV routing must stay absent');
  assert(!clash.rules.some(rule => rule.includes('/AppleTV.list')),
    'Clash legacy AppleTV routing must stay absent');

  const aiSearchRules = sectionRules(aiRules, 'ai-search');
  for (const anchor of ['DOMAIN-SUFFIX,exa.ai,🤖 AI', 'DOMAIN-SUFFIX,tavily.com,🤖 AI', 'DOMAIN-SUFFIX,jina.ai,🤖 AI']) {
    assert(aiSearchRules.includes(anchor), 'Exa/Tavily/Jina AI search anchor missing: ' + anchor);
  }
  for (const rule of aiSearchRules) {
    assert(rule.endsWith(',🤖 AI'), 'AI search rule must route to AI: ' + rule);
    assert(clash.rules.includes(rule), 'Clash missing Exa/Tavily/Jina AI search rule: ' + rule);
    assert(context.routingRules.includes(rule), 'Shadowrocket missing Exa/Tavily/Jina AI search rule: ' + rule);
  }

  const aiPlatformRules = sectionRules(aiRules, 'ai-platforms');
  for (const anchor of [
    'DOMAIN-SUFFIX,huggingface.co,🤖 AI',
    'DOMAIN-SUFFIX,hf.co,🤖 AI',
    'DOMAIN-SUFFIX,hf.space,🤖 AI'
  ]) {
    assert(aiPlatformRules.includes(anchor), 'Hugging Face AI platform anchor missing: ' + anchor);
  }
  for (const rule of aiPlatformRules) {
    assert(rule.endsWith(',🤖 AI'), 'AI platform rule must route to AI: ' + rule);
    assert(clash.rules.includes(rule), 'Clash missing Hugging Face AI platform rule: ' + rule);
    assert(context.routingRules.includes(rule), 'Shadowrocket missing Hugging Face AI platform rule: ' + rule);
  }
  for (const host of ['supabase.com', 'supabase.co', 'supabase.in']) {
    assert(!allAiSourceRules.some(rule => rule.startsWith('DOMAIN-SUFFIX,' + host + ',')), host + ' must not be an AI rule');
    for (const [name, rules] of [['ai-rules.json', allAiSourceRules], ...clients]) {
      assert(route(rules, host) !== '🤖 AI', name + ' must not route ' + host + ' through AI');
    }
    for (const [name, rules] of clients) {
      assert(matchFirstRule(rules, host) === '💻 开发工具', name + ' must route ' + host + ' through dev tools');
      assert(matchFirstRule(rules, 'api.' + host) === '💻 开发工具', name + ' must route ' + host + ' API subdomains through dev tools');
    }
  }

  const migratedAiRules = [...aiSearchRules, ...aiPlatformRules];
  const geminiRules = sectionRules(aiRules, 'gemini');
  assert(geminiRules.includes('DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI'),
    'Gemini anchored regional Vertex wildcard missing');
  for (const rule of geminiRules) assert(rule.endsWith(',🤖 AI'), 'Gemini rule must route to AI: ' + rule);
  const geminiPositiveHosts = geminiRules.map(sampleHostForRule).filter(Boolean);
  for (const [name, rules] of [['ai-rules.json', allAiSourceRules], ['Clash', clash.rules], ['Shadowrocket', context.routingRules]]) {
    for (const rule of geminiRules) assert(rules.includes(rule), name + ' missing Gemini/Google AI rule: ' + rule);
    assert(!rules.some(rule => rule.startsWith('DOMAIN-KEYWORD,') && rule.endsWith(',🤖 AI')),
      name + ' AI rules must not use unanchored DOMAIN-KEYWORD');
    const first = rules.indexOf(geminiRules[0]);
    const last = rules.indexOf(geminiRules[geminiRules.length - 1]);
    const aiPlatformLast = rules.indexOf(aiPlatformRules[aiPlatformRules.length - 1]);
    const grokFirst = rules.indexOf(grokRules[0]);
    assert(first !== -1 && last !== -1 && aiPlatformLast !== -1 && grokFirst !== -1,
      name + ' Gemini order boundary rule missing');
    assert(first > aiPlatformLast, name + ' Gemini rules must follow AI platforms');
    assert(last < grokFirst, name + ' Gemini rules must precede Grok');
    assert(JSON.stringify(rules.slice(first, last + 1)) === JSON.stringify(geminiRules),
      name + ' Gemini dedicated-domain rules must match exact AI list');
    assertAbsentFromAi(rules, SHARED_GOOGLE_HOSTS, route, name, 'shared Google host must not be globally routed to AI');
    assertRoutedToAi(rules, geminiPositiveHosts, matchFirstRule, name, 'Gemini host not routed through AI');
    for (const host of GEMINI_NEGATIVE_HOSTS) {
      assert(route(rules, host) !== '🤖 AI', name + ' unintended Gemini AI match: ' + host);
    }
  }

  // Claude / Anthropic dedicated routing assertions (consolidated from legacy check-claude-routing.js).
  const claudeRules = sectionRules(aiRules, 'claude');
  for (const rule of claudeRules) {
    assert(rule.endsWith(',🤖 AI') && !rule.startsWith('DOMAIN-KEYWORD,'),
      'Claude rules must route dedicated domains to AI: ' + rule);
  }
  const claudePositiveHosts = claudeRules.map(sampleHostForRule).filter(Boolean);
  const grokLastRule = grokRules[grokRules.length - 1];
  const isRuleOrDomainSet = rule => rule.startsWith('RULE-SET,') || rule.startsWith('DOMAIN-SET,');
  const githubRulePattern = /(?:\/geosite-github\.list|,GitHub,💻 开发工具)/;
  const appleRulePattern = /(?:\/geosite-apple\.list|,Apple,🍎 Apple)/;
  for (const [name, rules] of clients) {
    const first = rules.indexOf(claudeRules[0]);
    const last = rules.indexOf(claudeRules[claudeRules.length - 1]);
    assert(first !== -1 && last !== -1, name + ' Claude rules missing');
    const grokLast = rules.indexOf(grokLastRule);
    assert(grokLast !== -1 && first > grokLast, name + ' Claude rules must follow Grok');
    const github = rules.findIndex(rule => isRuleOrDomainSet(rule) && githubRulePattern.test(rule));
    assert(github !== -1 && github > last, name + ' Claude rules must precede GitHub, Apple and China/fallback');
    const apple = rules.findIndex(rule => isRuleOrDomainSet(rule) && appleRulePattern.test(rule));
    assert(apple !== -1 && apple > last, name + ' Claude rules must precede Apple and China/fallback');
    assert(JSON.stringify(rules.slice(first, last + 1)) === JSON.stringify(claudeRules),
      name + ' Claude rules must remain contiguous and complete');
    assertRoutedToAi(rules, claudePositiveHosts, matchFirstRule, name, 'Claude host not routed through AI');
    for (const host of CLAUDE_NEGATIVE_HOSTS) {
      assert(matchFirstRule(rules, host) !== '🤖 AI', name + ' unintended Claude-related AI match: ' + host);
    }
  }

  const copilotRules = sectionRules(aiRules, 'copilot');
  for (const anchor of [
    'DOMAIN-SUFFIX,githubcopilot.com,🤖 AI',
    'DOMAIN,copilot-proxy.githubusercontent.com,🤖 AI',
    'DOMAIN-SUFFIX,copilot.microsoft.com,🤖 AI',
    'DOMAIN-SUFFIX,copilot.com,🤖 AI',
    'DOMAIN-SUFFIX,copilot.cloud.microsoft,🤖 AI'
  ]) {
    assert(copilotRules.includes(anchor), 'GitHub Copilot rules anchor missing: ' + anchor);
  }
  for (const rule of copilotRules) {
    assert(rule.endsWith(',🤖 AI') && !rule.startsWith('DOMAIN-KEYWORD,'),
      'GitHub Copilot rules must route dedicated domains to AI: ' + rule);
  }
  const microsoftRulePattern = /(?:\/geosite-microsoft\.list|,Microsoft,🪟 Microsoft)/;
  for (const [name, rules] of clients) {
    const first = rules.indexOf(copilotRules[0]);
    const last = rules.indexOf(copilotRules[copilotRules.length - 1]);
    assert(first !== -1 && last !== -1, name + ' GitHub Copilot rules missing');
    const claudeLast = rules.indexOf(claudeRules[claudeRules.length - 1]);
    assert(claudeLast !== -1 && first > claudeLast, name + ' GitHub Copilot rules must follow Claude');
    const github = rules.findIndex(rule => isRuleOrDomainSet(rule) && githubRulePattern.test(rule));
    assert(github !== -1 && github > last, name + ' GitHub Copilot rules must precede GitHub rule-set');
    const microsoft = rules.findIndex(rule => isRuleOrDomainSet(rule) && microsoftRulePattern.test(rule));
    assert(microsoft !== -1 && microsoft > last, name + ' GitHub Copilot rules must precede Microsoft rule-set');
    assert(JSON.stringify(rules.slice(first, last + 1)) === JSON.stringify(copilotRules),
      name + ' GitHub Copilot rules must remain contiguous and complete');
    assertRoutedToAi(rules, [
      'api.githubcopilot.com',
      'copilot-proxy.githubusercontent.com',
      'copilot.microsoft.com',
      'copilot.com',
      'copilot.cloud.microsoft'
    ], matchFirstRule, name, 'GitHub Copilot host not routed through AI');
    assert(matchFirstRule(rules, 'raw.githubusercontent.com') !== '🤖 AI',
      name + ' must not route non-Copilot githubusercontent.com hosts through AI');
    assert(matchFirstRule(rules, 'www.microsoft.com') !== '🤖 AI',
      name + ' must not route general microsoft.com hosts through AI');
  }

  const expectedCanvaRules = sectionRules(aiRules, 'canva');
  assert(expectedCanvaRules.includes('DOMAIN-SUFFIX,canva.cn,DIRECT'),
    'Canva dedicated-domain rules must keep canva.cn DIRECT');
  assert(expectedCanvaRules.includes('DOMAIN-SUFFIX,canva.com,🤖 AI'),
    'Canva dedicated-domain rules must keep canva.com on AI');
  for (const rule of expectedCanvaRules) {
    const parts = rule.split(',');
    assert(parts.length === 3 && parts[0] === 'DOMAIN-SUFFIX' && CANVA_SUFFIX_PATTERN.test(parts[1]),
      'Canva dedicated-domain rules must only contain Canva-owned suffixes: ' + rule);
    const [, domain, policy] = parts;
    const expectedPolicy = domain.toLowerCase().endsWith('.cn') ? 'DIRECT' : '🤖 AI';
    assert(policy === expectedPolicy, 'Canva dedicated-domain rules must keep .cn DIRECT and global AI: ' + rule);
  }

  for (const [name, rules] of clients) {
    const github = rules.findIndex(rule => isRuleOrDomainSet(rule) && githubRulePattern.test(rule));
    assert(github !== -1, name + ' GitHub routing rule missing');
    const apple = rules.findIndex(rule => isRuleOrDomainSet(rule) && appleRulePattern.test(rule));
    assert(apple !== -1, name + ' Apple routing rule missing');
    for (const rule of migratedAiRules) {
      const index = rules.indexOf(rule);
      assert(index !== -1 && index < github && index < apple, name + ' AI-migrated rule must precede GitHub and Apple: ' + rule);
    }
    const actualCanva = rules.filter(rule => /^DOMAIN-SUFFIX,(?:canva|my\.canvasite\.)/i.test(rule));
    assert(JSON.stringify(actualCanva) === JSON.stringify(expectedCanvaRules),
      name + ' Canva dedicated-domain rules must match exact DIRECT/AI list');
    const first = rules.indexOf(expectedCanvaRules[0]);
    const last = rules.indexOf(expectedCanvaRules[expectedCanvaRules.length - 1]);
    const copilotLast = rules.indexOf(copilotRules[copilotRules.length - 1]);
    assert(first !== -1 && last !== -1, name + ' Canva rules missing');
    assert(copilotLast !== -1 && first > copilotLast, name + ' Canva rules must follow Copilot');
    assert(github > last && apple > last, name + ' Canva rules must precede GitHub, Apple and China/fallback');
    assert(JSON.stringify(rules.slice(first, last + 1)) === JSON.stringify(expectedCanvaRules),
      name + ' Canva rules must remain contiguous');
  }

  const otherAiRules = sectionRules(aiRules, 'other-ai');
  for (const anchor of [
    'DOMAIN-SUFFIX,cursor.com,🤖 AI',
    'DOMAIN-SUFFIX,cursor.sh,🤖 AI',
    'DOMAIN-SUFFIX,perplexity.ai,🤖 AI',
    'DOMAIN-SUFFIX,openrouter.ai,🤖 AI',
    'DOMAIN-SUFFIX,poe.com,🤖 AI',
    'DOMAIN-SUFFIX,opencode.ai,🤖 AI',
    'DOMAIN-SUFFIX,manus.im,🤖 AI'
  ]) {
    assert(otherAiRules.includes(anchor), 'other-ai rule missing: ' + anchor);
  }
  for (const rule of otherAiRules) {
    assert(rule.endsWith(',🤖 AI') && !rule.startsWith('DOMAIN-KEYWORD,'),
      'other-ai rules must route dedicated domains to AI: ' + rule);
  }
  for (const [name, rules] of clients) {
    const first = rules.indexOf(otherAiRules[0]);
    const last = rules.indexOf(otherAiRules[otherAiRules.length - 1]);
    assert(first !== -1 && last !== -1, name + ' other-ai rules missing');
    const canvaLast = rules.indexOf(expectedCanvaRules[expectedCanvaRules.length - 1]);
    assert(canvaLast !== -1 && first > canvaLast, name + ' other-ai rules must follow Canva');
    const github = rules.findIndex(rule => isRuleOrDomainSet(rule) && githubRulePattern.test(rule));
    const apple = rules.findIndex(rule => isRuleOrDomainSet(rule) && appleRulePattern.test(rule));
    assert(github > last && apple > last, name + ' other-ai rules must precede GitHub and Apple');
    assert(JSON.stringify(rules.slice(first, last + 1)) === JSON.stringify(otherAiRules),
      name + ' other-ai rules must remain contiguous and complete');
    assertRoutedToAi(rules, ['api2.cursor.sh', 'www.perplexity.ai', 'openrouter.ai', 'poe.com', 'opencode.ai', 'manus.im'],
      matchFirstRule, name, 'other-ai host not routed through AI');
  }

  const manualAi = rules => rules.filter(rule => rule.startsWith('DOMAIN') && rule.endsWith(',🤖 AI'));
  assert(JSON.stringify(manualAi(context.routingRules)) === JSON.stringify(manualAi(clash.rules)),
    'Manual AI routing parity between clients');

  // Every AI-section rule must be the effective first match in both clients, including pre-AI and provider overlays.
  for (const parsed of aiRules.parsedRules) {
    const host = sampleHostForRule(parsed.raw);
    if (!host) continue;
    for (const [name, router] of routers) {
      const actual = router.route(host);
      assert(actual === parsed.policy,
        name + ' effective route for ' + parsed.raw + ' on ' + host + ' is ' + actual + ', expected ' + parsed.policy);
    }
  }

  return { clash, allAiSourceRules };
}

module.exports = { CLAUDE_NEGATIVE_HOSTS, EXPECTED_SECTION_IDS, checkAiRouting, sectionRules };
