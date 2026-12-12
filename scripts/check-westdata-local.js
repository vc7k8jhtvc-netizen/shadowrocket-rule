const Logger = require('./lib/logger');
const logger = new Logger('[westdata-local]');
Logger.installProcessHandlers(logger, 'FAIL');

const fs = require('fs');
const path = require('path');
const { extractSection } = require('./lib/conf-parser');

const input = process.argv[2];
if (!input) {
  logger.error('Usage: node scripts/check-westdata-local.js /path/to/private-westdata.conf');
  process.exit(2);
}

const root = path.resolve(__dirname, '..');
const groupSpec = JSON.parse(fs.readFileSync(path.join(root, 'rules', 'proxy-groups.json'), 'utf8'));
const configuredGroups = groupSpec.sections.flatMap(section => section.groups);
const manualGroup = configuredGroups.find(group => group.kind === 'manual');
const regionGroups = configuredGroups.filter(group => group.kind === 'region');
if (!manualGroup || regionGroups.length === 0) {
  logger.error('FAIL: rules/proxy-groups.json missing manual or region filter definitions');
  process.exit(1);
}

const file = path.resolve(process.cwd(), input);
const text = fs.readFileSync(file, 'utf8');

// WestData.conf is a provider-owned, read-only subscription artifact. Validate only
// the integration contract this project actually depends on; do not pin provider
// implementation details such as General/Host/URL Rewrite/MITM contents.
const proxyProtocols = new Set([
  'ss', 'ssr', 'vmess', 'vless', 'trojan', 'http', 'https', 'socks5',
  'snell', 'hysteria', 'hysteria2', 'tuic', 'wireguard'
]);

const names = [];
for (const raw of extractSection(text, 'Proxy', { required: false, caseInsensitive: true }).split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const match = line.match(/^(.+?)\s*=\s*([A-Za-z0-9_-]+)\s*,/);
  if (!match || !proxyProtocols.has(match[2].toLowerCase())) continue;
  names.push(match[1].trim());
}

if (!names.length) {
  logger.error('FAIL: no supported proxy entries found in [Proxy]');
  process.exit(1);
}

const allPattern = new RegExp(manualGroup.filter);
const regions = regionGroups.map(group => [group.name, new RegExp(group.filter)]);

const informationalPattern = /流量|剩余|traffic|quota|到期|expire|expiry|有效期/i;
const compatibleNames = names.filter(name => allPattern.test(name));
const informationalNames = names.filter(name => !allPattern.test(name) && informationalPattern.test(name));
const unexpectedNames = names.filter(name => !allPattern.test(name) && !informationalPattern.test(name));
const duplicateNames = [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];

logger.info('WestData local compatibility check');
logger.info('Provider-owned subscription: validating project integration contract only');
logger.info('Proxy entries: ' + names.length);
logger.info('Compatible with all-node filter: ' + compatibleNames.length);
logger.info('Ignored informational entries: ' + informationalNames.length);
logger.info('Unexpected incompatible entries: ' + unexpectedNames.length);
logger.info('Duplicate proxy names: ' + duplicateNames.length);

let failed = unexpectedNames.length !== 0 || duplicateNames.length !== 0;
for (const [region, pattern] of regions) {
  const count = names.filter(name => pattern.test(name)).length;
  logger.info(region + ': ' + count);
  if (count === 0) failed = true;
}

if (failed) {
  logger.error('FAIL: WestData subscription no longer satisfies the node-selection contract used by this project');
  process.exit(1);
}

logger.success('WestData subscription satisfies the current node-selection contract');
