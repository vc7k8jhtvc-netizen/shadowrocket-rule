#!/usr/bin/env node
'use strict';

const fs = require('fs');

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function findMarkerLineOffsets(normalized, marker) {
  const offsets = [];
  let lineStart = 0;
  while (lineStart <= normalized.length) {
    const newlineIndex = normalized.indexOf('\n', lineStart);
    const lineEnd = newlineIndex === -1 ? normalized.length : newlineIndex;
    if (normalized.slice(lineStart, lineEnd) === marker) {
      offsets.push({ start: lineStart, end: lineEnd });
    }
    if (newlineIndex === -1) break;
    lineStart = newlineIndex + 1;
  }
  return offsets;
}

function replaceBlock(content, beginMarker, endMarker, rendered, label, options = {}) {
  const normalized = content.replace(/\r\n/g, '\n');
  const markerKind = options.markerKind || 'generated-block';
  const beginMatches = findMarkerLineOffsets(normalized, beginMarker);
  assert(beginMatches.length > 0, label + ': missing ' + markerKind + ' begin marker');
  assert(beginMatches.length === 1, label + ': duplicate ' + markerKind + ' begin marker');

  const endMatches = findMarkerLineOffsets(normalized, endMarker);
  assert(endMatches.length > 0, label + ': missing ' + markerKind + ' end marker');
  assert(endMatches.length === 1, label + ': duplicate ' + markerKind + ' end marker');

  const beginIndex = beginMatches[0].start;
  const endIndex = endMatches[0].start;
  assert(beginIndex < endIndex, label + ': ' + markerKind + ' end marker precedes begin marker');

  const body = rendered.length > 0
    ? beginMarker + '\n' + rendered + '\n' + endMarker
    : beginMarker + '\n' + endMarker;
  const updated = normalized.slice(0, beginIndex) + body + normalized.slice(endMatches[0].end);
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
