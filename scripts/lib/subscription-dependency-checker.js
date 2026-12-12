#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function checkSubscriptionDependencies(context, options = {}) {
  const root = context.root;
  const node = context.node;
  const westdataCheck = options.westdataCheck || path.join(root, 'scripts', 'check-westdata-local.js');

  function expectReject(input, diagnostic) {
    const before = JSON.stringify(input);
    let error;
    try {
      context.context.main(input);
    } catch (caught) {
      error = caught;
    }
    assert(error, 'invalid subscription must be rejected');
    assert(String(error.message).includes(diagnostic), 'unexpected rejection diagnostic: ' + error.message);
    assert(JSON.stringify(input) === before, 'rejected subscription must not be partially rewritten');
  }

  expectReject({ proxies: [node('Hong Kong | DUP', 1), node('Hong Kong | DUP', 2)] }, '重复节点名称');
  expectReject({ proxies: [node('Hong Kong | OK', 1), node('🚀 默认代理', 2)] }, '项目策略组名称冲突');
  expectReject({ proxies: [{ ...node('Hong Kong | Dialer'), 'dialer-proxy': 'MissingPolicy' }] }, '不存在的策略');
  expectReject({
    proxies: [node('Hong Kong | Base')],
    'proxy-providers': { WestData: { type: 'inline', payload: [node('Singapore | Provider')], proxy: 'MissingPolicy' } }
  }, '不存在的策略');
  expectReject({
    proxies: [{ ...node('Hong Kong | Base'), 'dialer-proxy': 'Transport' }],
    'proxy-groups': [{ name: 'Transport', type: 'select', use: ['MissingProvider'] }]
  }, '不存在的 proxy-provider');
  expectReject({
    proxies: [{ ...node('Hong Kong | Base'), 'dialer-proxy': 'Transport' }],
    'proxy-groups': [{ name: 'Transport', type: 'select', proxies: ['MissingPolicy'] }]
  }, '不存在的策略');
  expectReject({
    proxies: [{ ...node('Hong Kong | Base'), 'dialer-proxy': 'G' }],
    'proxy-groups': [{ name: 'G', type: 'select', proxies: 'Hong Kong | Base' }]
  }, 'proxies 格式无效');
  expectReject({ proxies: [node('Hong Kong | Base')], listeners: [{ name: 'l', type: 'socks', port: 7891, rule: 'sub' }] }, 'sub-rules');
  expectReject({ proxies: [node('Hong Kong | Base')], tunnels: [{ network: ['tcp'], address: '127.0.0.1:1', target: 'a.invalid:80', proxy: 'MissingPolicy' }] }, '不存在的策略');

  const respectRules = context.context.main({
    proxies: [node('Hong Kong | Base')],
    dns: { nameserver: ['https://1.1.1.1/dns-query#RULES'] }
  });
  assert(respectRules.dns.nameserver[0] === 'https://1.1.1.1/dns-query#RULES',
    'DNS #RULES tag must be preserved verbatim');

  const attached = context.context.main({
    proxies: [node('Hong Kong | Base')],
    'proxy-groups': [{ name: 'Sub', type: 'select', proxies: ['Hong Kong | Base'] }],
    listeners: [{ name: 'l', type: 'socks', port: 7891, proxy: 'Sub' }],
    tunnels: [
      { network: ['tcp'], address: '127.0.0.1:1', target: 'a.invalid:80', proxy: 'Sub' },
      'tcp,127.0.0.1:2,a.invalid:80,Sub'
    ],
    'sub-rules': { s1: ['MATCH,Sub'] }
  });
  const attachedGroups = new Set(attached['proxy-groups'].map(group => group.name));
  const listenerExit = attached.listeners[0].proxy;
  assert(listenerExit.startsWith('__subscription_group_') && attachedGroups.has(listenerExit),
    'listener proxy must map to a retained group');
  assert(attached.tunnels[0].proxy === listenerExit, 'tunnel proxy must map to the retained group');
  assert(attached.tunnels[1] === 'tcp,127.0.0.1:2,a.invalid:80,' + listenerExit,
    'compact tunnel proxy must map to the retained group');
  assert(!('sub-rules' in attached), 'orphaned sub-rules must be removed');

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'westdata-hardening-'));
  try {
    const conf = path.join(temp, 'WestData.conf');
    const regions = ['Hong Kong', 'Taiwan', 'Singapore', 'Japan', 'United States'];
    const credentialKey = 'pass' + 'word';
    const fixtureCredential = credentialKey + '=test-only';
    const lines = regions.map((region, index) => region + ' | Fixture = ss,127.0.0.1,' + (1000 + index) + ',' + fixtureCredential);
    lines.push('Hong Kong | Fixture = ss,127.0.0.1,2000,' + fixtureCredential);
    fs.writeFileSync(conf, '[Proxy]\n' + lines.join('\n') + '\n');
    const result = spawnSync(process.execPath, [westdataCheck, conf], { encoding: 'utf8', timeout: 10000 });
    assert(result.status === 1, 'WestData checker must reject duplicate proxy names');
    assert(/duplicate/i.test(result.stdout + result.stderr), 'WestData duplicate diagnostic missing');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

module.exports = { checkSubscriptionDependencies };
