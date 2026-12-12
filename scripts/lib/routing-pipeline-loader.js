#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function loadAllowedPolicies(root) {
  const groupSpec = JSON.parse(fs.readFileSync(path.join(root, 'rules', 'proxy-groups.json'), 'utf8'));
  const names = groupSpec.sections.flatMap(section => section.groups.map(group => group.name));
  return new Set([...names, 'DIRECT', 'REJECT']);
}

function resolveProviderUrls(provider, blackmatrixBase, selfRawBase) {
  if (provider.kind === 'blackmatrix-classical') {
    const clashFileName = provider.clashFileName || provider.source;
    return {
      shadowrocketUrl: `${blackmatrixBase}/Shadowrocket/${provider.source}/${provider.source}.list`,
      clashUrl: `${blackmatrixBase}/Clash/${provider.source}/${clashFileName}.yaml`,
      clashPath: `./rule_providers/${clashFileName}.yaml`,
      behavior: 'classical',
      format: 'yaml'
    };
  }
  if (provider.kind === 'blackmatrix-domain') {
    return {
      shadowrocketUrl: `${blackmatrixBase}/Shadowrocket/${provider.source}/${provider.source}_Domain.list`,
      clashUrl: `${blackmatrixBase}/Clash/${provider.source}/${provider.source}_Domain.yaml`,
      clashPath: `./rule_providers/${provider.source}_Domain.yaml`,
      behavior: 'domain',
      format: 'yaml'
    };
  }
  if (provider.kind === 'self-text') {
    return {
      shadowrocketUrl: `${selfRawBase}/${provider.fileName}`,
      clashUrl: `${selfRawBase}/${provider.fileName}`,
      clashPath: `./rule_providers/${provider.fileName}`,
      behavior: 'classical',
      format: 'text'
    };
  }
  throw new Error('unsupported provider kind in rules/routing-pipeline.json: ' + provider.kind);
}

function entryToShadowrocketRule(entry, providerMap) {
  if (entry.kind === 'inline') return entry.rule;
  const provider = providerMap.get(entry.provider);
  assert(provider, 'unknown provider referenced in routing-pipeline.json: ' + entry.provider);
  if (entry.kind === 'rule-set') {
    return `RULE-SET,${provider.shadowrocketUrl},${entry.policy}`;
  }
  if (entry.kind === 'domain-set') {
    return `DOMAIN-SET,${provider.shadowrocketUrl},${entry.policy}`;
  }
  throw new Error('unsupported entry kind: ' + entry.kind);
}

function entryToClashRule(entry, providerMap) {
  if (entry.kind === 'inline') return entry.rule;
  const provider = providerMap.get(entry.provider);
  assert(provider, 'unknown provider referenced in routing-pipeline.json: ' + entry.provider);
  if (entry.kind === 'rule-set') {
    return entry.noResolve
      ? `RULE-SET,${provider.id},${entry.policy},no-resolve`
      : `RULE-SET,${provider.id},${entry.policy}`;
  }
  if (entry.kind === 'domain-set') {
    return `RULE-SET,${provider.id},${entry.policy}`;
  }
  throw new Error('unsupported entry kind: ' + entry.kind);
}

function extractInlinePolicy(rule) {
  const parts = String(rule).split(',');
  assert(parts.length >= 3, 'invalid inline rule in rules/routing-pipeline.json: ' + rule);
  return parts[parts.length - 1] === 'no-resolve' ? parts[parts.length - 2] : parts[parts.length - 1];
}

function loadRoutingPipeline(options = {}) {
  const root = options.root || DEFAULT_ROOT;
  const sourcePath = options.sourcePath || path.join(root, 'rules', 'routing-pipeline.json');
  let data;
  try {
    data = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  } catch (error) {
    throw new Error('rules/routing-pipeline.json is not valid JSON: ' + error.message);
  }

  assert(data && typeof data === 'object', 'rules/routing-pipeline.json must be an object');
  assert(typeof data.blackmatrixBase === 'string' && data.blackmatrixBase.startsWith('https://'),
    'rules/routing-pipeline.json missing valid blackmatrixBase');
  assert(typeof data.selfRawBase === 'string' && data.selfRawBase.startsWith('https://'),
    'rules/routing-pipeline.json missing valid selfRawBase');
  assert(Array.isArray(data.providers) && data.providers.length > 0,
    'rules/routing-pipeline.json must contain a non-empty providers array');
  assert(Array.isArray(data.preAi) && data.preAi.length > 0,
    'rules/routing-pipeline.json must contain a non-empty preAi array');
  assert(Array.isArray(data.postAi) && data.postAi.length > 0,
    'rules/routing-pipeline.json must contain a non-empty postAi array');
  assert(data.terminal && Array.isArray(data.terminal.shadowrocket) && data.terminal.shadowrocket.length > 0,
    'rules/routing-pipeline.json missing terminal.shadowrocket');
  assert(Array.isArray(data.terminal.clash) && data.terminal.clash.length > 0,
    'rules/routing-pipeline.json missing terminal.clash');

  const allowedPolicies = loadAllowedPolicies(root);
  const providerMap = new Map();
  const resolvedProviders = data.providers.map(provider => {
    assert(provider && typeof provider.id === 'string' && provider.id.trim(), 'provider missing id');
    assert(!providerMap.has(provider.id), 'duplicate provider id in rules/routing-pipeline.json: ' + provider.id);
    const urls = resolveProviderUrls(provider, data.blackmatrixBase, data.selfRawBase);
    const resolved = { ...provider, ...urls };
    providerMap.set(provider.id, resolved);
    return resolved;
  });

  const validateEntries = entries => {
    assert(Array.isArray(entries) && entries.length > 0, 'routing stage entries must be non-empty');
    for (const entry of entries) {
      if (entry.kind === 'inline') {
        const policy = extractInlinePolicy(entry.rule);
        assert(allowedPolicies.has(policy), 'routing-pipeline.json references unknown policy: ' + policy);
      } else if (entry.kind === 'rule-set' || entry.kind === 'domain-set') {
        assert(providerMap.has(entry.provider), 'routing-pipeline.json references unknown provider: ' + entry.provider);
        assert(allowedPolicies.has(entry.policy), 'routing-pipeline.json references unknown policy: ' + entry.policy);
      } else {
        throw new Error('unsupported entry kind in routing-pipeline.json: ' + entry.kind);
      }
    }
  };

  for (const stage of data.preAi) validateEntries(stage.entries);
  for (const stage of data.postAi) {
    assert(Array.isArray(stage.groups) && stage.groups.length > 0, 'postAi stage missing groups: ' + stage.id);
    for (const group of stage.groups) validateEntries(group.entries);
  }

  return {
    sourcePath,
    blackmatrixBase: data.blackmatrixBase,
    selfRawBase: data.selfRawBase,
    providers: resolvedProviders,
    providerMap,
    preAi: data.preAi,
    postAi: data.postAi,
    terminal: data.terminal
  };
}

function getShadowrocketNonAiRules(pipeline, aiDirectRules = []) {
  const pre = [];
  for (const stage of pipeline.preAi) {
    for (const entry of stage.entries) pre.push(entryToShadowrocketRule(entry, pipeline.providerMap));
  }
  const post = [];
  for (const stage of pipeline.postAi) {
    for (const group of stage.groups) {
      for (const entry of group.entries) post.push(entryToShadowrocketRule(entry, pipeline.providerMap));
    }
  }
  return [...pre, ...aiDirectRules, ...post, ...pipeline.terminal.shadowrocket];
}

function getClashNonAiRules(pipeline, aiDirectRules = []) {
  const pre = [];
  for (const stage of pipeline.preAi) {
    for (const entry of stage.entries) pre.push(entryToClashRule(entry, pipeline.providerMap));
  }
  const post = [];
  for (const stage of pipeline.postAi) {
    for (const group of stage.groups) {
      for (const entry of group.entries) post.push(entryToClashRule(entry, pipeline.providerMap));
    }
  }
  return [...pre, ...aiDirectRules, ...post, ...pipeline.terminal.clash];
}

function renderShadowrocketPreAi(pipeline) {
  return pipeline.preAi.map(stage => {
    const lines = [`# ===== ${stage.shadowrocketHeading} =====`];
    for (const comment of stage.shadowrocketComments || []) lines.push(`# ${comment}`);
    for (const entry of stage.entries) lines.push(entryToShadowrocketRule(entry, pipeline.providerMap));
    return lines.join('\n');
  }).join('\n\n');
}

function renderShadowrocketPostAi(pipeline) {
  const stageBlocks = pipeline.postAi.map(stage => {
    const lines = [`# ===== ${stage.shadowrocketHeading} =====`];
    const groupBlocks = stage.groups.map(group => {
      const groupLines = [];
      if (group.shadowrocketComment) groupLines.push(`# ${group.shadowrocketComment}`);
      for (const entry of group.entries) groupLines.push(entryToShadowrocketRule(entry, pipeline.providerMap));
      return groupLines.join('\n');
    });
    lines.push(groupBlocks.join('\n\n'));
    return lines.join('\n');
  });

  const terminalLines = [`# ===== ${pipeline.terminal.shadowrocketHeading} =====`];
  for (const comment of pipeline.terminal.shadowrocketComments || []) terminalLines.push(`# ${comment}`);
  for (const rule of pipeline.terminal.shadowrocket) terminalLines.push(rule);
  stageBlocks.push(terminalLines.join('\n'));
  return stageBlocks.join('\n\n');
}

function renderClashRuleProviders(pipeline) {
  const lines = [];
  pipeline.providers.forEach((provider, index) => {
    const comma = index === pipeline.providers.length - 1 ? '' : ',';
    if (provider.comment) lines.push(`    // ${provider.comment}`);
    if (provider.kind === 'blackmatrix-classical') {
      const call = provider.clashFileName
        ? `classicalProvider('${provider.source}', '${provider.clashFileName}')`
        : `classicalProvider('${provider.source}')`;
      lines.push(`    ${provider.id}: ${call}${comma}`);
    } else if (provider.kind === 'blackmatrix-domain') {
      lines.push(`    ${provider.id}: domainProvider('${provider.source}')${comma}`);
    } else if (provider.kind === 'self-text') {
      lines.push(`    ${provider.id}: {`);
      lines.push(`      type: 'http', behavior: 'classical', format: 'text',`);
      lines.push(`      url: '${provider.clashUrl}',`);
      lines.push(`      path: '${provider.clashPath}', interval: 86400, proxy: '🚀 默认代理'`);
      lines.push(`    }${comma}`);
    }
  });
  return lines.join('\n');
}

function renderClashPreAi(pipeline) {
  const lines = [];
  for (const stage of pipeline.preAi) {
    if (stage.clashComment) lines.push(`    // ${stage.clashComment}`);
    for (const entry of stage.entries) lines.push(`    '${entryToClashRule(entry, pipeline.providerMap)}',`);
  }
  return lines.join('\n');
}

function renderClashPostAi(pipeline) {
  const lines = [];
  for (const stage of pipeline.postAi) {
    for (const group of stage.groups) {
      if (group.clashComment) lines.push(`    // ${group.clashComment}`);
      for (const entry of group.entries) lines.push(`    '${entryToClashRule(entry, pipeline.providerMap)}',`);
    }
  }
  pipeline.terminal.clash.forEach((rule, index) => {
    const comma = index === pipeline.terminal.clash.length - 1 ? '' : ',';
    lines.push(`    '${rule}'${comma}`);
  });
  return lines.join('\n');
}

module.exports = {
  DEFAULT_ROOT,
  entryToClashRule,
  entryToShadowrocketRule,
  getClashNonAiRules,
  getShadowrocketNonAiRules,
  loadRoutingPipeline,
  renderClashPostAi,
  renderClashPreAi,
  renderClashRuleProviders,
  renderShadowrocketPostAi,
  renderShadowrocketPreAi
};
