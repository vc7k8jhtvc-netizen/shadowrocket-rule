#!/usr/bin/env node
'use strict';

const fs = require('fs');

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function replaceBlock(content, beginMarker, endMarker, rendered, label, options = {}) {
  const normalized = content.replace(/\r\n/g, '\n');
  const markerKind = options.markerKind || 'generated-block';
  const beginIndex = normalized.indexOf(beginMarker);
  assert(beginIndex !== -1, label + ': missing ' + markerKind + ' begin marker');
  assert(
    normalized.indexOf(beginMarker, beginIndex + beginMarker.length) === -1,
    label + ': duplicate ' + markerKind + ' begin marker'
  );

  const endIndex = normalized.indexOf(endMarker);
  assert(endIndex !== -1, label + ': missing ' + markerKind + ' end marker');
  assert(
    normalized.indexOf(endMarker, endIndex + endMarker.length) === -1,
    label + ': duplicate ' + markerKind + ' end marker'
  );
  assert(beginIndex < endIndex, label + ': ' + markerKind + ' end marker precedes begin marker');

  const body = rendered.length > 0
    ? beginMarker + '\n' + rendered + '\n' + endMarker
    : beginMarker + '\n' + endMarker;
  const updated = normalized.slice(0, beginIndex) + body + normalized.slice(endIndex + endMarker.length);
  return { normalized, updated, changed: updated !== normalized };
}

function syncTargets(targets, options = {}) {
  const checkOnly = Boolean(options.checkOnly);
  const markerKind = options.markerKind || 'generated-block';
  const drifted = [];
  const renderedFiles = new Map();
  const changedFiles = new Set();

  for (const target of targets) {
    const current = renderedFiles.has(target.filePath)
      ? renderedFiles.get(target.filePath)
      : fs.readFileSync(target.filePath, 'utf8');
    const result = replaceBlock(current, target.begin, target.end, target.rendered, target.label, { markerKind });
    if (result.changed) {
      changedFiles.add(target.filePath);
      if (checkOnly) drifted.push(target.label);
    }
    renderedFiles.set(target.filePath, result.updated);
  }

  if (!checkOnly) {
    for (const filePath of changedFiles) {
      fs.writeFileSync(filePath, renderedFiles.get(filePath), 'utf8');
    }
  }

  return { drifted, changedFiles };
}

module.exports = {
  replaceBlock,
  syncTargets
};
