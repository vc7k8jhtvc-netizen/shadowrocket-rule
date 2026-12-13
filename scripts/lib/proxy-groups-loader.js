#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function loadProxyGroups(options = {}) {
  const root = options.root || DEFAULT_ROOT;
  const sourcePath = options.sourcePath || path.join(root, 'rules', 'proxy-groups.json');
  let data;
  try {
    data = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  } catch (error) {
    throw new Error('rules/proxy-groups.json is not valid JSON: ' + error.message);
  }

  assert(data && typeof data === 'object' && Array.isArray(data.sections) && data.sections.length > 0,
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

  const groupEdges = new Map();
  for (const group of groups) {
    if (group.kind !== 'fixed') {
      groupEdges.set(group.name, []);
      continue;
    }
    for (const proxy of group.proxies) {
      assert(names.has(proxy) || ['DIRECT', 'REJECT'].includes(proxy),
        group.name + ' references an unknown proxy group: ' + proxy);
    }
    groupEdges.set(group.name, group.proxies.filter(proxy => names.has(proxy)));
  }

  const visiting = new Set();
  const visited = new Set();
  function visit(name) {
    assert(!visiting.has(name), 'proxy group cycle detected at: ' + name);
    if (visited.has(name)) return;
    visiting.add(name);
    for (const member of groupEdges.get(name)) visit(member);
    visiting.delete(name);
    visited.add(name);
  }
  for (const name of names) visit(name);

  const byName = new Map(groups.map(group => [group.name, group]));
  const manualGroup = groups.find(group => group.kind === 'manual');
  const regionGroups = groups.filter(group => group.kind === 'region');
  const fixedGroups = groups.filter(group => group.kind === 'fixed');
  const allowedPolicies = new Set([...names, 'DIRECT', 'REJECT']);

  return {
    sourcePath,
    sections: data.sections,
    groups,
    byName,
    manualGroup,
    regionGroups,
    fixedGroups,
    allowedPolicies
  };
}

module.exports = {
  DEFAULT_ROOT,
  loadProxyGroups
};
