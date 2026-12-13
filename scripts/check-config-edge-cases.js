#!/usr/bin/env node
'use strict';

const path = require('path');
const Logger = require('./lib/logger');
const { loadClashScript, testNode } = require('./lib/clash-sandbox');
const { loadProxyGroups } = require('./lib/proxy-groups-loader');

const root = path.resolve(__dirname, '..');
const logger = new Logger('[config-edge]');
Logger.installProcessHandlers(logger, 'FAIL');

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

const node = testNode;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

const groupSpec = loadProxyGroups({ root });
const expectedGroups = groupSpec.groups.map(group => group.name);
const { context } = loadClashScript({ root, console: { log() {}, warn() {}, error() {} } });

function run(input) {
  return context.main(clone(input));
}

function expectFailure(input, diagnostic, label) {
  const before = JSON.stringify(input);
  let error;
  try {
    context.main(input);
  } catch (caught) {
    error = caught;
  }
  assert(error, label + ' must fail closed');
  assert(String(error.message).includes(diagnostic), label + ' diagnostic missing: ' + String(error.message));
  assert(JSON.stringify(input) === before, label + ' must not mutate rejected input');
}

try {
  expectFailure({ proxies: [] }, '没有可用的 proxies 或 proxy-providers', 'empty subscription');
  expectFailure({}, '没有可用的 proxies 或 proxy-providers', 'undefined node sources');
  expectFailure({ proxies: [node('Fixture-01', 1)] }, '没有符合 WestData 命名规则', 'non-matching node names');

  const single = run({ proxies: [node('Hong Kong | HK-01', 1)] });
  assert(single['proxy-groups'].length === expectedGroups.length, 'single-node output group count changed');
  const simpleGroup = name => single['proxy-groups'].find(group => group.name === name);
  assert(JSON.stringify(simpleGroup('🇭🇰 香港').proxies) === JSON.stringify(['Hong Kong | HK-01']), 'matched region must contain its node');
  for (const missing of ['🏝️ 台湾', '🇸🇬 新加坡', '🇯🇵 日本', '🇺🇸 美国']) {
    assert(JSON.stringify(simpleGroup(missing).proxies) === JSON.stringify(['REJECT']), missing + ' must fail closed with REJECT');
  }
  assert(simpleGroup('👆 手动选择').proxies.includes('Hong Kong | HK-01'), 'single node must remain selectable manually');

  const sparse = run({ proxies: [node('Singapore | SG-01', 1)] });
  assert(sparse['proxy-groups'].find(group => group.name === '🇸🇬 新加坡').proxies.includes('Singapore | SG-01'), 'sparse region match lost');
  assert(sparse['proxy-groups'].find(group => group.name === '🇭🇰 香港').proxies[0] === 'REJECT', 'sparse missing region must REJECT');

  const providerOnly = run({
    proxies: [],
    'proxy-providers': {
      WestData: { type: 'inline', payload: [node('Singapore | Provider-01', 1)] }
    }
  });
  const providerGroup = providerOnly['proxy-groups'].find(group => group.name === '👆 手动选择');
  assert(JSON.stringify(providerGroup.use) === JSON.stringify(['WestData']), 'provider-only subscription must keep provider selection');
  assert(providerOnly['proxy-groups'].every(group => group.name !== '👆 手动选择' || typeof group.filter === 'string'), 'provider-only manual group filter missing');

  const regions = ['Hong Kong', 'Taiwan', 'Singapore', 'Japan', 'United States'];
  const largeProxies = [];
  let port = 10000;
  for (const region of regions) {
    for (let index = 0; index < 240; index++) largeProxies.push(node(region + ' | ' + region.replace(/ /g, '') + '-' + index, port++));
  }
  const largeInput = {
    proxies: largeProxies,
    rules: Array.from({ length: 1500 }, (_, index) => 'DOMAIN-SUFFIX,large-' + index + '.example,DIRECT')
  };
  const large = run(largeInput);
  const manual = large['proxy-groups'].find(group => group.name === '👆 手动选择');
  assert(manual.proxies.length === 1200, 'large subscription must retain all 1200 compatible nodes');
  for (const region of regions) {
    const groupName = {'Hong Kong':'🇭🇰 香港','Taiwan':'🏝️ 台湾','Singapore':'🇸🇬 新加坡','Japan':'🇯🇵 日本','United States':'🇺🇸 美国'}[region];
    const group = large['proxy-groups'].find(item => item.name === groupName);
    assert(group.proxies.length === 240, groupName + ' large-node filtering changed');
  }
  assert(Array.isArray(large.rules) && large.rules.length > 0, 'large subscription must still generate project rules');

  logger.success('empty, sparse, provider-only and 1200-node/1500-rule subscriptions remain fail-closed and deterministic');
} catch (error) {
  logger.error('FAIL: ' + error.message);
  process.exit(1);
}
