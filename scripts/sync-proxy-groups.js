#!/usr/bin/env node
'use strict';
const Logger = require('./lib/logger');
const logger = new Logger('[sync-proxy-groups]');
Logger.installProcessHandlers(logger, 'FAIL');


const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const sourcePath = path.join(root, 'rules', 'proxy-groups.json');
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
  let data;
  try {
    data = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  } catch (error) {
    throw new Error('rules/proxy-groups.json is not valid JSON: ' + error.message);
  }

  assert(data && Array.isArray(data.sections) && data.sections.length > 0,
    'rules/proxy-groups.json must contain a non-empty sections array');

  const names = new Set();
  const titles = new Set();
  const regionKeys = new Set();
  const groups = [];
  let manualCount = 0;

  for (const [sectionIndex, section] of data.sections.entries()) {
    assert(section && typeof section.title === 'string' && section.title.trim(),
      'section[' + sectionIndex + '] must have a title');
    assert(!titles.has(section.title), 'duplicate proxy group section: ' + section.title);
    assert(Array.isArray(section.groups) && section.groups.length > 0,
      'section[' + section.title + '] must contain groups');
    titles.add(section.title);

    for (const group of section.groups) {
      assert(group && typeof group.name === 'string' && group.name.trim(),
        'section[' + section.title + '] contains a group without a name');
      assert(!names.has(group.name), 'duplicate proxy group name: ' + group.name);
      names.add(group.name);

      if (group.kind === 'fixed') {
        assert(Array.isArray(group.proxies) && group.proxies.length > 0,
          group.name + ' must contain proxy choices');
        assert(new Set(group.proxies).size === group.proxies.length,
          group.name + ' contains duplicate proxy choices');
      } else if (group.kind === 'manual' || group.kind === 'region') {
        assert(typeof group.filter === 'string' && group.filter.length > 0,
          group.name + ' must contain a node filter');
        try {
          new RegExp(group.filter);
        } catch {
          throw new Error(group.name + ' contains an invalid node filter');
        }

        if (group.kind === 'manual') {
          manualCount++;
        } else {
          assert(typeof group.regionKey === 'string' && /^[a-z][a-z0-9]*$/.test(group.regionKey),
            group.name + ' must contain a valid regionKey');
          assert(!regionKeys.has(group.regionKey), 'duplicate regionKey: ' + group.regionKey);
          regionKeys.add(group.regionKey);
        }
      } else {
        throw new Error(group.name + ' has unsupported kind: ' + group.kind);
      }

      groups.push(group);
    }
  }

  assert(manualCount === 1, 'exactly one manual-selection group is required');
  assert(regionKeys.size > 0, 'at least one regional group is required');

  for (const group of groups) {
    if (group.kind !== 'fixed') continue;
    for (const proxy of group.proxies) {
      assert(names.has(proxy) || ['DIRECT', 'REJECT'].includes(proxy),
        group.name + ' references an unknown proxy group: ' + proxy);
    }
  }

  return { sections: data.sections, groups };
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

function replaceBlock(content, beginMarker, endMarker, rendered, label) {
  const normalized = content.replace(/\r\n/g, '\n');
  const beginIndex = normalized.indexOf(beginMarker);
  assert(beginIndex !== -1, label + ': missing generated-block begin marker');
  assert(normalized.indexOf(beginMarker, beginIndex + beginMarker.length) === -1,
    label + ': duplicate generated-block begin marker');

  const endIndex = normalized.indexOf(endMarker);
  assert(endIndex !== -1, label + ': missing generated-block end marker');
  assert(normalized.indexOf(endMarker, endIndex + endMarker.length) === -1,
    label + ': duplicate generated-block end marker');
  assert(beginIndex < endIndex, label + ': generated-block end marker precedes begin marker');

  const updated = normalized.slice(0, beginIndex) + beginMarker + '\n' + rendered + '\n' +
    normalized.slice(endIndex);
  return { updated, changed: updated !== normalized };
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

  const drifted = [];
  const renderedFiles = new Map();
  for (const target of targets) {
    const current = renderedFiles.has(target.filePath)
      ? renderedFiles.get(target.filePath)
      : fs.readFileSync(target.filePath, 'utf8');
    const result = replaceBlock(current, target.begin, target.end, target.rendered, target.label);
    if (result.changed && checkOnly) drifted.push(target.label);
    renderedFiles.set(target.filePath, result.updated);
  }

  if (checkOnly) {
    assert(drifted.length === 0,
      'proxy groups out of sync with rules/proxy-groups.json (' + drifted.join(', ') + '); run node scripts/sync-proxy-groups.js');
    logger.success('proxy groups in sync with rules/proxy-groups.json (' + groups.length + ' groups)');
    return;
  }

  for (const [filePath, content] of renderedFiles) fs.writeFileSync(filePath, content, 'utf8');
  logger.success('Synced proxy groups from rules/proxy-groups.json (' + groups.length + ' groups)');
}

try {
  main();
} catch (error) {
  logger.error('FAIL: ' + error.message);
  process.exit(1);
}
