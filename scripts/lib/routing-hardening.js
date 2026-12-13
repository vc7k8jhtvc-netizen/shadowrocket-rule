#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { loadClashScript, testNode } = require('./clash-sandbox');
const { activeLines, extractSection } = require('./conf-parser');
const { matchDomainRule } = require('./domain-format-validator');

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function parseRuleSection(text, name) {
  return activeLines(extractSection(text, name));
}

function routeManualRule(rules, host) {
  for (const rule of rules) {
    if (!rule.endsWith(',🤖 AI')) continue;
    const policy = matchDomainRule(rule, host);
    if (policy !== null) return policy;
  }
  return null;
}

function loadRoutingContext(root = DEFAULT_ROOT) {
  const routingPath = path.join(root, 'Shadowrocket_Routing.conf');
  const { scriptPath: clashPath, source: clashSource, context } = loadClashScript({
    root,
    console: { log() {}, warn() {}, error() {} }
  });
  const routing = fs.readFileSync(routingPath, 'utf8');
  const routingRules = parseRuleSection(routing, 'Rule');
  return {
    root,
    clashPath,
    routingPath,
    clashSource,
    routing,
    context,
    routingRules,
    node: testNode,
    routeManualRule,
    getClashConfig(input = { proxies: [testNode('Hong Kong | HK-01')] }) {
      return context.main(JSON.parse(JSON.stringify(input)));
    }
  };
}

module.exports = { DEFAULT_ROOT, assert, loadRoutingContext, parseRuleSection, routeManualRule, testNode };
