#!/usr/bin/env node
'use strict';

const path = require('path');
const Logger = require('./lib/logger');
const { syncTargets } = require('./lib/block-sync');
const { loadProxyGroups } = require('./lib/proxy-groups-loader');

const logger = new Logger('[sync-proxy-groups]');
Logger.installProcessHandlers(logger, 'FAIL');

const root = path.resolve(__dirname, '..');
const shadowrocketPath = path.join(root, 'Shadowrocket_Routing.conf');
const clashPath = path.join(root, 'Clash_Verge_Rev_Script.js');

const SHADOW_BEGIN = '# >>> BEGIN PROXY GROUPS (generated from rules/proxy-groups.json) >>>';
const SHADOW_END = '# <<< END PROXY GROUPS <<<';
const CLASH_FILTERS_BEGIN = '  // >>> BEGIN GENERATED PROXY FILTERS >>>';
const CLASH_FILTERS_END = '  // <<< END GENERATED PROXY FILTERS <<<';
const CLASH_GROUPS_BEGIN = '  // >>> BEGIN GENERATED PROXY GROUPS >>>';
const CLASH_GROUPS_END = '  // <<< END GENERATED PROXY GROUPS <<<';

const assert = (ok, message) => {
  if (!ok) throw new Error(message);
};

function loadSource() {
  return loadProxyGroups({ root });
}

function renderShadowrocket(sections) {
  return sections.map(section => {
    const lines = ['# ===== ' + section.title + ' ====='];
    for (const group of section.groups) {
      const choices = group.kind === 'fixed'
        ? group.proxies.join(',')
        : 'policy-regex-filter=' + group.filter;
      lines.push(group.name + ' = select,' + choices + ',select=0');
    }
    return lines.join('\n');
  }).join('\n\n');
}

function renderClashFilters(groups) {
  const manual = groups.find(group => group.kind === 'manual');
  const regions = groups.filter(group => group.kind === 'region');
  const lines = ['  const allPattern = new RegExp(' + JSON.stringify(manual.filter) + ');'];
  lines.push('  const regionPatterns = {');
  regions.forEach((group, index) => {
    const suffix = index === regions.length - 1 ? '' : ',';
    lines.push('    ' + group.regionKey + ': new RegExp(' + JSON.stringify(group.filter) + ')' + suffix);
  });
  lines.push('  };');
  lines.push('');
  lines.push('  const regionMatches = {');
  regions.forEach((group, index) => {
    const suffix = index === regions.length - 1 ? '' : ',';
    lines.push('    ' + group.regionKey + ': filterNodes(regionPatterns.' + group.regionKey + ')' + suffix);
  });
  lines.push('  };');
  lines.push('');
  lines.push("  writeLog('log', '地区匹配：' + [");
  regions.forEach((group, index) => {
    const suffix = index === regions.length - 1 ? '' : ',';
    lines.push('    ' + JSON.stringify(group.name + '=') + ' + regionMatches.' + group.regionKey + '.length' + suffix);
  });
  lines.push("  ].join('，'));");
  return lines.join('\n');
}

function renderClashGroups(sections) {
  const lines = [];
  for (const section of sections) {
    lines.push('    // ' + section.title);
    for (const group of section.groups) {
      if (group.kind === 'manual') {
        lines.push('    allNodesGroup,');
      } else if (group.kind === 'region') {
        lines.push('    regionalGroup(' + JSON.stringify(group.name) + ', regionPatterns.' + group.regionKey + ', regionMatches.' + group.regionKey + '),');
      } else {
        lines.push('    { name: ' + JSON.stringify(group.name) + ', type: \'select\', proxies: ' + JSON.stringify(group.proxies) + ' },');
      }
    }
  }
  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  for (const arg of args) assert(arg === '--check', 'unknown argument: ' + arg);

  const { sections, groups } = loadSource();
  const targets = [
    {
      label: 'Shadowrocket_Routing.conf',
      filePath: shadowrocketPath,
      begin: SHADOW_BEGIN,
      end: SHADOW_END,
      rendered: renderShadowrocket(sections)
    },
    {
      label: 'Clash_Verge_Rev_Script.js proxy filters',
      filePath: clashPath,
      begin: CLASH_FILTERS_BEGIN,
      end: CLASH_FILTERS_END,
      rendered: renderClashFilters(groups)
    },
    {
      label: 'Clash_Verge_Rev_Script.js proxy groups',
      filePath: clashPath,
      begin: CLASH_GROUPS_BEGIN,
      end: CLASH_GROUPS_END,
      rendered: renderClashGroups(sections)
    }
  ];

  const { drifted } = syncTargets(targets, { checkOnly, markerKind: 'generated-block' });

  if (checkOnly) {
    assert(drifted.length === 0,
      'proxy groups out of sync with rules/proxy-groups.json (' + drifted.join(', ') + '); run node scripts/sync-proxy-groups.js');
    logger.success('proxy groups in sync with rules/proxy-groups.json (' + groups.length + ' groups)');
    return;
  }

  logger.success('Synced proxy groups from rules/proxy-groups.json (' + groups.length + ' groups)');
}

try {
  main();
} catch (error) {
  logger.error('FAIL: ' + error.message);
  process.exit(1);
}
