#!/usr/bin/env node
'use strict';

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
}

function extractSection(text, name, options = {}) {
  const flags = options.caseInsensitive ? 'i' : '';
  const pattern = new RegExp(
    '(?:^|\\r?\\n)\\[' + escapeRegExp(name) + '\\][ \\t]*\\r?\\n([\\s\\S]*?)(?=\\r?\\n\\[[^\\]]+\\]|$)',
    flags
  );
  const match = text.match(pattern);
  if (!match) {
    if (options.required === false) return '';
    throw new Error('missing [' + name + '] section');
  }
  return match[1];
}

function activeLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'));
}

function listSectionNames(text) {
  return [...String(text || '').matchAll(/^\[([^\]]+)\][ \t]*$/gm)].map(match => match[1]);
}

function parseProxyGroups(text) {
  const groupLines = activeLines(extractSection(text, 'Proxy Group'));
  const groups = new Map();
  const choices = new Map();
  const filters = new Map();

  for (const line of groupLines) {
    const eq = line.indexOf('=');
    assert(eq !== -1, 'invalid proxy group line: ' + line);
    const name = line.slice(0, eq).trim();
    assert(!groups.has(name), 'duplicate proxy group: ' + name);
    const parts = line.slice(eq + 1).split(',').map(item => item.trim());
    assert(parts[0] === 'select', 'unsupported proxy group type: ' + name);
    const rawOptions = parts.slice(1);
    groups.set(name, rawOptions);
    choices.set(name, rawOptions.filter(item => !item.startsWith('policy-regex-filter=') && !item.startsWith('select=')));
    const filter = rawOptions.find(item => item.startsWith('policy-regex-filter='));
    if (filter) filters.set(name, filter.slice('policy-regex-filter='.length));
  }

  return { groups, choices, filters };
}

module.exports = {
  activeLines,
  extractSection,
  listSectionNames,
  parseProxyGroups
};
