#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const REQUIRED_FILES = Object.freeze([
  'config.json',
  'package.json',
  'Shadowrocket_Routing.conf',
  'Clash_Verge_Rev_Script.js',
  'Adult.list',
  'YouTube.Enhance.Shadowrocket.sgmodule',
  'Siri.LLM.shadowrocket.sgmodule',
  'README.md',
  'CHANGELOG.md',
  'DEVELOPMENT.md',
  'SECURITY.md',
  'AGENTS.md',
  '.github/pull_request_template.md',
  'rules/ai-rules.json',
  'rules/shadowrocket-manifest.json',
  'rules/proxy-groups.json',
  'rules/routing-pipeline.json'
]);

function nodeTask(id, label, script, args = []) {
  return Object.freeze({
    id,
    label,
    command: Object.freeze({
      file: process.execPath,
      args: Object.freeze([script, ...args])
    })
  });
}

const TASKS = Object.freeze({
  sensitiveData: nodeTask('sensitive-data', 'Sensitive data', 'scripts/check-sensitive-data.js'),
  aiSync: nodeTask('ai-sync', 'AI rules sync', 'scripts/sync-ai-rules.js', ['--check']),
  groupSync: nodeTask('group-sync', 'Proxy groups sync', 'scripts/sync-proxy-groups.js', ['--check']),
  routingSync: nodeTask('routing-sync', 'Routing pipeline sync', 'scripts/sync-routing-pipeline.js', ['--check']),
  shadowrocketRulesSync: nodeTask('shadowrocket-rules-sync', 'Shadowrocket rules and manifest validation', 'scripts/sync-shadowrocket-rules.js', ['--validate-local']),
  versionSync: nodeTask('version-sync', 'Version metadata sync', 'scripts/sync-version.js', ['--check']),
  unitTests: nodeTask('unit-tests', 'In-process unit tests', 'scripts/test-unit.js'),
  shadowrocket: nodeTask('shadowrocket', 'Shadowrocket routing', 'scripts/check-shadowrocket-routing.js'),
  dualClient: nodeTask('dual-client', 'Dual-client parity', 'scripts/check-dual-client.js'),
  clash: nodeTask('clash', 'Clash script', 'scripts/check-clash-script.js', ['Clash_Verge_Rev_Script.js']),
  edgeCases: nodeTask('edge-cases', 'Clash edge cases', 'scripts/check-config-edge-cases.js'),
  youtube: nodeTask('youtube', 'YouTube module', 'scripts/check-youtube-module.js'),
  siriLlm: nodeTask('siri-llm', 'Siri LLM module', 'scripts/check-siri-llm-module.js'),
  hardening: nodeTask('hardening', 'Routing hardening', 'scripts/check-routing-hardening.js'),
  regressions: nodeTask('validator-regressions', 'Validator regressions', 'scripts/check-validator-regressions.js'),
  externalRegressions: nodeTask('external-regressions', 'External dependency regressions', 'scripts/check-external-dependencies.test.js'),
  upstreamRegressions: nodeTask('upstream-regressions', 'Upstream update regressions', 'scripts/check-upstream-updates.test.js'),
  shadowrocketRulesTests: nodeTask('shadowrocket-rules-tests', 'Shadowrocket rules regressions', 'scripts/sync-shadowrocket-rules.test.js'),
  metaPinTests: nodeTask('meta-pin-tests', 'Meta rules pin regressions', 'scripts/update-meta-rules-pin.test.js'),
  version: nodeTask('version', 'Version consistency', 'scripts/check-version.js'),
  mihomoRuntime: nodeTask('mihomo-runtime', 'Mihomo runtime', 'scripts/check-mihomo-runtime.js')
});

const PROFILES = Object.freeze({
  quick: Object.freeze([
    TASKS.aiSync,
    TASKS.groupSync,
    TASKS.routingSync,
    TASKS.shadowrocketRulesSync,
    TASKS.versionSync,
    TASKS.unitTests,
    TASKS.shadowrocket,
    TASKS.hardening,
    TASKS.version
  ]),
  full: Object.freeze([
    TASKS.sensitiveData,
    TASKS.aiSync,
    TASKS.groupSync,
    TASKS.routingSync,
    TASKS.shadowrocketRulesSync,
    TASKS.versionSync,
    TASKS.unitTests,
    TASKS.shadowrocket,
    TASKS.dualClient,
    TASKS.clash,
    TASKS.edgeCases,
    TASKS.youtube,
    TASKS.siriLlm,
    TASKS.hardening,
    TASKS.regressions,
    TASKS.externalRegressions,
    TASKS.upstreamRegressions,
    TASKS.shadowrocketRulesTests,
    TASKS.metaPinTests,
    TASKS.version
  ])
});

function getCheckPlan(profile) {
  if (!Object.prototype.hasOwnProperty.call(PROFILES, profile)) {
    throw new Error('unknown check profile: ' + profile);
  }
  return PROFILES[profile].slice();
}

function validateCheckPlan(root) {
  for (const task of Object.values(TASKS)) {
    const script = task.command.args[0];
    const filePath = path.join(root, script);
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      throw new Error('check task ' + task.id + ' points to missing script: ' + script);
    }
  }

  const fullIds = new Set(PROFILES.full.map(task => task.id));
  for (const task of PROFILES.quick) {
    if (!fullIds.has(task.id)) throw new Error('quick task is not covered by full profile: ' + task.id);
  }
  for (const profile of Object.keys(PROFILES)) {
    const ids = PROFILES[profile].map(task => task.id);
    if (new Set(ids).size !== ids.length) throw new Error(profile + ' profile contains duplicate tasks');
  }
}

module.exports = { REQUIRED_FILES, TASKS, PROFILES, getCheckPlan, validateCheckPlan };
