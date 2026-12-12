#!/usr/bin/env node
'use strict';

const path = require('path');
const Logger = require('./lib/logger');
const { loadAiRules } = require('./lib/ai-rules-loader');
const { syncTargets } = require('./lib/block-sync');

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
  return blocks.join('\n\n');
}

function renderClash(sections) {
  const blocks = sections.map(section => {
    const lines = [`    // ${section.title}`];
    for (const comment of section.headerComments) lines.push(`    // ${comment}`);
    for (const rule of section.rules) lines.push(`    '${rule}',`);
    for (const comment of section.footerComments) lines.push(`    // ${comment}`);
    return lines.join('\n');
  });
  return blocks.join('\n');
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

  const { drifted } = syncTargets(targets, { checkOnly, markerKind: 'AI rules' });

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
