#!/usr/bin/env node
'use strict';

const Logger = require('./lib/logger');
const { getSection, loadAiRules } = require('./lib/ai-rules-loader');
const { matchFirstRule, sampleHostForRule } = require('./lib/domain-format-validator');
const { loadRoutingContext } = require('./lib/routing-hardening');

const logger = new Logger('[check-claude]');
Logger.installProcessHandlers(logger, 'FAIL');

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

try {
  const context = loadRoutingContext();
  const aiRules = loadAiRules();
  const clash = context.getClashConfig();
  const claudeRules = getSection(aiRules, 'claude');
  const grokRules = getSection(aiRules, 'grok');
  const expected = claudeRules.rules;

  for (const rule of expected) {
    assert(rule.endsWith(',🤖 AI') && !rule.startsWith('DOMAIN-KEYWORD,'), 'Claude rules must route dedicated domains to AI: ' + rule);
  }

  const positiveHosts = expected.map(sampleHostForRule).filter(Boolean);
  const negativeHosts = ['unrelated.example', 'fakeclaude.ai.evil.example', 'cdn.jsdelivr.net', 'deepseek.com'];
  const grokLastRule = grokRules.rules[grokRules.rules.length - 1];

  for (const [name, rules] of [['Shadowrocket', context.routingRules], ['Clash', clash.rules]]) {
    const first = rules.indexOf(expected[0]);
    const last = rules.indexOf(expected[expected.length - 1]);
    assert(first !== -1 && last !== -1, name + ' Claude rules missing');
    const grokLast = rules.indexOf(grokLastRule);
    assert(grokLast !== -1 && first > grokLast, name + ' Claude rules must follow Grok');
    const apple = rules.findIndex(rule => rule.startsWith('RULE-SET,') && /(?:\/Apple\/Apple\.list|,Apple,🍎 Apple)/.test(rule));
    assert(apple !== -1 && apple > last, name + ' Claude rules must precede Apple and China/fallback');
    assert(JSON.stringify(rules.slice(first, last + 1)) === JSON.stringify(expected), name + ' Claude rules must remain contiguous and complete');

    for (const host of positiveHosts) {
      assert(matchFirstRule(rules, host) === '🤖 AI', name + ' Claude host not routed through AI: ' + host);
    }
    for (const host of negativeHosts) {
      assert(matchFirstRule(rules, host) !== '🤖 AI', name + ' unintended Claude-related AI match: ' + host);
    }
  }

  const manualAi = rules => rules.filter(rule => rule.startsWith('DOMAIN') && rule.endsWith(',🤖 AI'));
  assert(JSON.stringify(manualAi(context.routingRules)) === JSON.stringify(manualAi(clash.rules)),
    'Manual AI routing parity between clients');
  assert(context.routing.includes('include = WestData.conf'), 'WestData include must be preserved');
  logger.success('Claude dedicated domains, order, AI parity, and negative-match samples');
} catch (error) {
  logger.error('FAIL: ' + error.message);
  process.exit(1);
}
