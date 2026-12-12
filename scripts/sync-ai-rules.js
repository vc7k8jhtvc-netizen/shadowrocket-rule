#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const Logger = require('./lib/logger');
const { loadAiRules } = require('./lib/ai-rules-loader');

const logger = new Logger('[sync-ai-rules]');

const root = path.resolve(__dirname, '..');
const sourcePath = path.join(root, 'rules', 'ai-rules.json');
const shadowrocketPath = path.join(root, 'Shadowrocket_Routing.conf');
const clashPath = path.join(root, 'Clash_Verge_Rev_Script.js');

const SHADOW_BEGIN = '# >>> BEGIN AI RULES (generated from rules/ai-rules.json; run `node scripts/sync-ai-rules.js`) >>>';
const SHADOW_END = '# <<< END AI RULES <<<';
const CLASH_BEGIN = '    // >>> BEGIN AI RULES (generated from rules/ai-rules.json; run `node scripts/sync-ai-rules.js`) >>>';
const CLASH_END = '    // <<< END AI RULES <<<';

const assert = (ok, message) => {
  if (!ok) throw new Error(message);
};

function loadSource() {
  return loadAiRules({ root, sourcePath });
}

function renderShadowrocket(sections) {
  const blocks = sections.map(section => {
    const lines = [`# ${section.title}`];
    for (const comment of section.headerComments) lines.push(`# ${comment}`);
    for (const rule of section.rules) lines.push(rule);
    for (const comment of section.footerComments) lines.push(`# ${comment}`);
    return lines.join('\n');
  });
  return `${SHADOW_BEGIN}\n${blocks.join('\n\n')}\n${SHADOW_END}`;
}

function renderClash(sections) {
  const blocks = sections.map(section => {
    const lines = [`    // ${section.title}`];
    for (const comment of section.headerComments) lines.push(`    // ${comment}`);
    for (const rule of section.rules) lines.push(`    '${rule}',`);
    for (const comment of section.footerComments) lines.push(`    // ${comment}`);
    return lines.join('\n');
  });
  return `${CLASH_BEGIN}\n${blocks.join('\n')}\n${CLASH_END}`;
}

function replaceBlock(content, beginMarker, endMarker, rendered, label) {
  const normalized = content.replace(/\r\n/g, '\n');
  const beginIndex = normalized.indexOf(beginMarker);
  assert(beginIndex !== -1, `${label}: missing AI rules begin marker`);
  assert(normalized.indexOf(beginMarker, beginIndex + beginMarker.length) === -1, `${label}: duplicate AI rules begin marker`);

  const endIndex = normalized.indexOf(endMarker);
  assert(endIndex !== -1, `${label}: missing AI rules end marker`);
  assert(normalized.indexOf(endMarker, endIndex + endMarker.length) === -1, `${label}: duplicate AI rules end marker`);
  assert(beginIndex < endIndex, `${label}: AI rules end marker precedes begin marker`);

  const updated = normalized.slice(0, beginIndex) + rendered + normalized.slice(endIndex + endMarker.length);
  return { normalized, updated, changed: updated !== normalized };
}

function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  for (const arg of args) {
    assert(arg === '--check', `unknown argument: ${arg}`);
  }

  const { sections, totalRules } = loadSource();
  const targets = [
    {
      label: 'Shadowrocket_Routing.conf',
      filePath: shadowrocketPath,
      begin: SHADOW_BEGIN,
      end: SHADOW_END,
      rendered: renderShadowrocket(sections)
    },
    {
      label: 'Clash_Verge_Rev_Script.js',
      filePath: clashPath,
      begin: CLASH_BEGIN,
      end: CLASH_END,
      rendered: renderClash(sections)
    }
  ];

  const drifted = [];
  for (const target of targets) {
    const current = fs.readFileSync(target.filePath, 'utf8');
    const result = replaceBlock(current, target.begin, target.end, target.rendered, target.label);
    if (result.changed) {
      if (checkOnly) {
        drifted.push(target.label);
      } else {
        fs.writeFileSync(target.filePath, result.updated, 'utf8');
      }
    }
  }

  if (checkOnly) {
    assert(drifted.length === 0, `AI rules out of sync with rules/ai-rules.json (${drifted.join(', ')}); run \`node scripts/sync-ai-rules.js\``);
    logger.success(`AI rules in sync with rules/ai-rules.json (${sections.length} sections, ${totalRules} rules)`);
  } else {
    logger.success(`Synced AI rules from rules/ai-rules.json (${sections.length} sections, ${totalRules} rules)`);
  }
}

try {
  main();
} catch (error) {
  logger.error('FAIL: ' + error.message);
  process.exit(1);
}
