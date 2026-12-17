#!/usr/bin/env node
'use strict';

const Logger = require('./lib/logger');
const logger = new Logger('[siri-llm-module]');
Logger.installProcessHandlers(logger, 'FAIL');

const fs = require('fs');
const path = require('path');
const { activeLines, extractSection } = require('./lib/conf-parser');

const root = path.resolve(__dirname, '..');
const moduleFile = 'Siri.LLM.shadowrocket.sgmodule';
const text = fs.readFileSync(path.join(root, moduleFile), 'utf8');
const assert = (ok, message) => { if (!ok) throw new Error(message); };
const section = name => activeLines(extractSection(text, name));

const lines = text.split(/\r?\n/);
for (const [line, label] of [
  ['#!name=Siri 大模型', 'module name'],
  ['#!author=baby', 'module author'],
  ['#!system=ios', 'iOS system scope'],
  ['#!category=AI', 'AI category'],
  ['#!icon=https://raw.githubusercontent.com/SirilLM/siri-llm/main/icons/siri-llm.png', 'upstream icon']
]) {
  assert(lines.includes(line), 'unexpected Siri LLM ' + label);
}
assert(/^#!version=\d+\.\d+\.\d+$/m.test(text), 'Siri LLM module version metadata missing');

const scripts = section('Script');
assert(scripts.length === 4, 'expected four SiriLLM script hooks');
const upstreamBase = 'https://raw.githubusercontent.com/SirilLM/siri-llm/main/dist/';
const cases = [
  {
    name: 'SiriLLM.request',
    file: 'SiriLLM.request.js',
    options: ['requires-body=true', 'max-size=4194304', 'timeout=120', 'engine=webview'],
    matches: [
      'https://prod-yabuli.qianwen.com/v1/sessions/responses',
      'https://prod-yabuli.qianwen.com/v1/sessions/abc-123/responses?foo=bar'
    ],
    rejects: [
      'https://example.invalid/v1/sessions/responses',
      'https://prod-yabuli.qianwen.com/v1/sessions/abc-123/other'
    ]
  },
  {
    name: 'SiriLLM.account',
    file: 'SiriLLM.account.js',
    options: ['timeout=30', 'engine=webview'],
    matches: [
      'https://oauth2-open.qianwen.com/gateway/oauth2/me',
      'https://oauth2-open.qianwen.com/gateway/oauth2/me?foo=bar'
    ],
    rejects: [
      'https://example.invalid/gateway/oauth2/me',
      'https://oauth2-open.qianwen.com/gateway/oauth2/other'
    ]
  },
  {
    name: 'SiriLLM.image',
    file: 'SiriLLM.image.js',
    options: ['binary-body-mode=1', 'timeout=30', 'engine=webview'],
    matches: [
      'https://yabuli-sh-prod.oss-cn-shanghai.aliyuncs.com/yabuli/image-generation/prod/final/siri-llm/abc123.png',
      'https://yabuli-sh-prod.oss-cn-shanghai.aliyuncs.com/yabuli/image-generation/prod/final/siri-llm/abc123.webp?x=1'
    ],
    rejects: [
      'https://example.invalid/yabuli/image-generation/prod/final/siri-llm/abc123.png',
      'https://yabuli-sh-prod.oss-cn-shanghai.aliyuncs.com/yabuli/image-generation/prod/final/siri-llm/not-hex.png'
    ]
  },
  {
    name: 'SiriLLM.web',
    file: 'SiriLLM.web.js',
    options: ['requires-body=true', 'max-size=262144', 'timeout=70', 'engine=webview'],
    matches: [
      'https://oauth2-open.qianwen.com/gateway/oauth/banned',
      'https://oauth2-open.qianwen.com/gateway/oauth/banned?foo=bar',
      'https://oauth2-open.qianwen.com/siri-llm/settings'
    ],
    rejects: [
      'https://example.invalid/siri-llm/settings',
      'https://oauth2-open.qianwen.com/other'
    ]
  }
];

for (const item of cases) {
  const line = scripts.find(entry => entry.startsWith(item.name + ' = '));
  assert(line, 'missing hook: ' + item.name);
  const tokens = line.split(',');
  assert(tokens[0] === item.name + ' = type=http-request', 'unexpected hook type: ' + item.name);
  const scriptPaths = tokens.filter(token => token.startsWith('script-path='));
  assert(scriptPaths.length === 1 && scriptPaths[0] === 'script-path=' + upstreamBase + item.file,
    'unexpected upstream script for ' + item.name);
  for (const option of item.options) {
    assert(tokens.includes(option), 'missing option ' + option + ' for ' + item.name);
  }
  const patternMatch = line.match(/,pattern=(.*?),script-path=/);
  assert(patternMatch, 'missing pattern: ' + item.name);
  const pattern = new RegExp(patternMatch[1]);
  for (const sample of item.matches) {
    assert(pattern.test(sample), 'hook does not match expected endpoint: ' + item.name + ' <- ' + sample);
  }
  for (const sample of item.rejects) {
    assert(!pattern.test(sample), 'hook matches unrelated endpoint: ' + item.name + ' <- ' + sample);
  }
}

assert(!/raw\.githubusercontent\.com\/SirilLM\/siri-llm\/[0-9a-f]{40}\//i.test(text),
  'Siri LLM scripts must not be pinned to a commit SHA');
assert(JSON.stringify(section('MITM')) === JSON.stringify([
  'hostname = %APPEND% prod-yabuli.qianwen.com, oauth2-open.qianwen.com, yabuli-sh-prod.oss-cn-shanghai.aliyuncs.com'
]), 'unexpected Siri LLM MITM scope');
assert(!/\b(?:ca-passphrase|ca-p12)\s*=/.test(text), 'Siri LLM module must not contain CA material');
logger.success('Siri LLM module hooks, main-tracking scripts, iOS WebView contract and minimal MITM scope');
