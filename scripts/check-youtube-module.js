const Logger = require('./lib/logger');
const logger = new Logger('[youtube-module]');
Logger.installProcessHandlers(logger, 'FAIL');

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const text = fs.readFileSync(path.join(root, 'YouTube.Enhance.Shadowrocket.sgmodule'), 'utf8');
const config = fs.readFileSync(path.join(root, 'Shadowrocket_Routing.conf'), 'utf8');
const assert = (ok, message) => { if (!ok) throw new Error(message); };
function section(name) {
  const escaped = name.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
  const match = text.match(new RegExp('(?:^|\\r?\\n)\\[' + escaped + '\\][ \\t]*\\r?\\n([\\s\\S]*?)(?=\\r?\\n\\[[^\\]]+\\]|$)'));
  assert(match, 'missing section: ' + name);
  return match[1].split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
}

const rules = section('Rule');
assert(rules.includes('DOMAIN,init-stream.maasea.workers.dev,▶️ YouTube'), 'Worker must follow YouTube policy');
assert(!rules.some(rule => rule.startsWith('DOMAIN-SUFFIX,workers.dev,')), 'Worker policy must not cover shared workers.dev');
assert(config.split(/\r?\n/).some(line => line.startsWith('▶️ YouTube = select,')), 'Worker policy group missing');
for (const rule of [
  'AND,((DOMAIN-SUFFIX,googlevideo.com),(PROTOCOL,UDP)),REJECT',
  'AND,((DOMAIN,youtubei.googleapis.com),(PROTOCOL,UDP)),REJECT'
]) assert(rules.includes(rule), 'YouTube QUIC restriction missing');
assert(rules.length === 3, 'unexpected YouTube module rule scope');

const scripts = section('Script');
assert(scripts.length === 3, 'expected three YouTube script hooks');
const upstreamBase = 'https://raw.githubusercontent.com/Maasea/sgmodule/master/Script/Youtube/';
const cases = [
  ['youtube.response', 'http-response', 'youtube.response.js', 'https://youtubei.googleapis.com/youtubei/v1/player?key=test'],
  ['youtube.request.init', 'http-request', 'youtube.request.js', 'https://rr1---test.googlevideo.com/initplayback?foo=1&ack=1'],
  ['youtube.request.log_event', 'http-request', 'youtube.request.js', 'https://youtubei.googleapis.com/youtubei/v1/log_event?key=test']
];
for (const [name, type, file, sample] of cases) {
  const line = scripts.find(item => item.startsWith(name + ' = '));
  assert(line && line.includes('type=' + type + ','), 'missing hook: ' + name);
  const url = line.match(/script-path=([^,]+)/)?.[1];
  assert(url === upstreamBase + file, 'unexpected upstream script');
  for (const field of ['requires-body=1', 'max-size=-1', 'binary-body-mode=1']) assert(line.includes(field), 'missing body option');
  const patternMatch = line.match(/pattern=(.*?),requires-body=/);
  assert(patternMatch && patternMatch[1], 'missing pattern: ' + name);
  const pattern = new RegExp(patternMatch[1]);
  assert(pattern.test(sample), 'hook does not match expected endpoint');
  assert(!pattern.test('https://example.invalid/youtubei/v1/player'), 'hook matches unrelated host');
  const argument = line.match(/,argument="(.*)"$/);
  if (name !== 'youtube.request.log_event') assert(argument, 'missing arguments: ' + name);
  if (argument) {
    const options = JSON.parse(argument[1]);
    assert(options.captionLang === 'off', 'caption default changed');
    if (name === 'youtube.response') {
      assert(options.blockShorts === true, 'Shorts blocking must be enabled by default');
      assert(options.blockUpload === true && options.blockImmersive === true && options.debug === false,
        'unrelated YouTube feature defaults changed');
      assert(JSON.stringify(Object.keys(options).sort()) === JSON.stringify(['blockImmersive','blockShorts','blockUpload','captionLang','debug'].sort()),
        'unexpected YouTube response arguments');
    }
  }
}
assert(!/raw\.githubusercontent\.com\/Maasea\/sgmodule\/[0-9a-f]{40}\//i.test(text), 'YouTube scripts must not be pinned to a commit SHA');
assert(/^#!name=YouTube Enhance \(Upstream\)$/m.test(text), 'YouTube-only module metadata drift');
assert(JSON.stringify(section('MITM')) === JSON.stringify(['hostname = %APPEND% *.googlevideo.com, youtubei.googleapis.com']), 'unexpected YouTube-only MITM scope');
assert(!/\b(?:ca-passphrase|ca-p12)\s*=/.test(text), 'YouTube module must not contain CA material');
logger.success('YouTube-only module routing, Shorts enabled, master-tracking hooks and minimal MITM scope (not device playback)');
