#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { matchDomainRule } = require('./domain-format-validator');

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function parseRuleSection(text, name) {
  const lines = text.split(/\r?\n/);
  const marker = '[' + name + ']';
  const start = lines.findIndex(line => line.trim() === marker);
  assert(start !== -1, 'Shadowrocket ' + marker + ' section missing');
  const rules = [];
  for (let index = start + 1; index < lines.length; index++) {
    const trimmed = lines[index].trim();
    if (/^\[[^\]]+\]$/.test(trimmed)) break;
    if (trimmed && !trimmed.startsWith('#')) rules.push(trimmed);
  }
  return rules;
}
function testNode(name, port = 8388) {
  return { name, type: 'ss', server: '127.0.0.1', port, cipher: 'aes-128-gcm', password: 'test-only' };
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
  const clashPath = path.join(root, 'Clash_Verge_Rev_Script.js');
  const routingPath = path.join(root, 'Shadowrocket_Routing.conf');
  const clashSource = fs.readFileSync(clashPath, 'utf8');
  const routing = fs.readFileSync(routingPath, 'utf8');
  const context = { console: { log() {}, warn() {}, error() {} } };
  vm.createContext(context);
  vm.runInContext(clashSource, context, { filename: clashPath });
  assert(typeof context.main === 'function', 'Clash main(config) entry point missing');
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
