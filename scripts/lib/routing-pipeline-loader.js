#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { HOST_PATTERN, isValidWildcardHost } = require('./domain-format-validator');
const { loadProxyGroups } = require('./proxy-groups-loader');
const { cidrFamily, isValidCidr } = require('./network-validator');

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');
const SOURCE_NAME_PATTERN = /^[a-z0-9][a-z0-9@!_-]*$/i;
const SHADOWROCKET_DIR_PATTERN = /^[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/i;
const SELF_TEXT_FILE_PATTERN = /^[a-z0-9][a-z0-9_.-]*$/i;
const PROVIDER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const META_RULES_BASE_PATTERN = /^https:\/\/raw\.githubusercontent\.com\/MetaCubeX\/meta-rules-dat\/[0-9a-f]{40}$/i;

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function jsSingleQuote(value) {
  return "'" + String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n') + "'";
}

function assertSingleLineText(value, label) {
  assert(typeof value === 'string' && value.trim().length > 0 && !/[\r\n]/.test(value),
    label + ' must be a non-empty single-line string');
}

function validateInlineRule(rule, allowedPolicies, seenInlineRules) {
  assert(typeof rule === 'string' && !/[\r\n]/.test(rule), 'invalid inline rule in rules/routing-pipeline.json: ' + rule);
  const parts = rule.split(',');
  const type = parts[0];
  let policy;
  let canonical;

  if (type === 'DOMAIN' || type === 'DOMAIN-SUFFIX') {
    assert(parts.length === 3 && HOST_PATTERN.test(parts[1]), 'invalid inline domain rule in rules/routing-pipeline.json: ' + rule);
    policy = parts[2];
    canonical = `${type},${parts[1].toLowerCase()}`;
  } else if (type === 'DOMAIN-WILDCARD') {
    assert(parts.length === 3 && (parts[1] === '*' || isValidWildcardHost(parts[1])),
      'invalid inline wildcard rule in rules/routing-pipeline.json: ' + rule);
    policy = parts[2];
    canonical = `${type},${parts[1].toLowerCase()}`;
  } else if (type === 'GEOIP') {
    assert((parts.length === 3 || (parts.length === 4 && parts[3] === 'no-resolve')) && /^[A-Z]{2}$/i.test(parts[1]),
      'invalid inline GEOIP rule in rules/routing-pipeline.json: ' + rule);
    policy = parts[2];
    canonical = `${type},${parts[1].toUpperCase()}`;
  } else if (type === 'IP-CIDR' || type === 'IP-CIDR6') {
    assert((parts.length === 3 || (parts.length === 4 && parts[3] === 'no-resolve')) && isValidCidr(parts[1]),
      'invalid inline CIDR rule in rules/routing-pipeline.json: ' + rule);
    if (type === 'IP-CIDR6') {
      assert(cidrFamily(parts[1]) === 6, 'IP-CIDR6 must use an IPv6 CIDR in rules/routing-pipeline.json: ' + rule);
    }
    policy = parts[2];
    canonical = `${type},${parts[1].toLowerCase()}`;
  } else if (type === 'MATCH') {
    assert(parts.length === 2, 'invalid inline MATCH rule in rules/routing-pipeline.json: ' + rule);
    policy = parts[1];
    canonical = `MATCH,${policy}`;
  } else {
    throw new Error('unsupported inline rule type in rules/routing-pipeline.json: ' + rule);
  }

  assert(allowedPolicies.has(policy), 'routing-pipeline.json references unknown policy: ' + policy);
  if (seenInlineRules) {
    assert(!seenInlineRules.has(canonical), 'duplicate inline rule in rules/routing-pipeline.json: ' + rule);
    seenInlineRules.add(canonical);
  }
}

function resolveProviderUrls(provider, metaRulesBase, selfRawBase, shadowrocketRulesDir) {
  if (provider.kind === 'metacubex-geosite') {
    assert(typeof provider.source === 'string' && SOURCE_NAME_PATTERN.test(provider.source),
      'invalid metacubex-geosite source in rules/routing-pipeline.json: ' + provider.source);
    return {
      upstreamListUrl: `${metaRulesBase}/geo/geosite/${provider.source}.list`,
      shadowrocketFile: `${shadowrocketRulesDir}/geosite-${provider.source}.list`,
      shadowrocketUrl: `${selfRawBase}/${shadowrocketRulesDir}/geosite-${provider.source}.list`,
      clashUrl: `${metaRulesBase}/geo/geosite/${provider.source}.mrs`,
      clashPath: `./rule_providers/geosite-${provider.source}.mrs`,
      behavior: 'domain',
      format: 'mrs'
    };
  }
  if (provider.kind === 'metacubex-geoip') {
    assert(typeof provider.source === 'string' && SOURCE_NAME_PATTERN.test(provider.source),
      'invalid metacubex-geoip source in rules/routing-pipeline.json: ' + provider.source);
    return {
      upstreamListUrl: `${metaRulesBase}/geo/geoip/${provider.source}.list`,
      shadowrocketFile: `${shadowrocketRulesDir}/geoip-${provider.source}.list`,
      shadowrocketUrl: `${selfRawBase}/${shadowrocketRulesDir}/geoip-${provider.source}.list`,
      clashUrl: `${metaRulesBase}/geo/geoip/${provider.source}.mrs`,
      clashPath: `./rule_providers/geoip-${provider.source}.mrs`,
      behavior: 'ipcidr',
      format: 'mrs'
    };
  }
  if (provider.kind === 'self-text') {
    assert(typeof provider.fileName === 'string' && SELF_TEXT_FILE_PATTERN.test(provider.fileName),
      'invalid self-text fileName in rules/routing-pipeline.json: ' + provider.fileName);
    return {
      shadowrocketFile: provider.fileName,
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
  assert(typeof data.metaRulesBase === 'string' && META_RULES_BASE_PATTERN.test(data.metaRulesBase),
    'rules/routing-pipeline.json metaRulesBase must pin a MetaCubeX/meta-rules-dat commit SHA');
  assert(typeof data.selfRawBase === 'string' && data.selfRawBase.startsWith('https://') && !data.selfRawBase.endsWith('/'),
    'rules/routing-pipeline.json missing valid selfRawBase');
  assert(
    typeof data.shadowrocketRulesDir === 'string' &&
    SHADOWROCKET_DIR_PATTERN.test(data.shadowrocketRulesDir) &&
    !data.shadowrocketRulesDir.split('/').some(seg => seg === '.' || seg === '..'),
    'rules/routing-pipeline.json missing valid shadowrocketRulesDir'
  );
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

  const allowedPolicies = loadProxyGroups({ root }).allowedPolicies;
  const providerMap = new Map();
  const seenClashPaths = new Set();
  const seenShadowrocketFiles = new Set();
  const usedProviders = new Set();
  const seenInlineRules = new Set();
  const resolvedProviders = data.providers.map(provider => {
    assert(provider && typeof provider.id === 'string' && PROVIDER_ID_PATTERN.test(provider.id), 'provider has invalid id');
    assert(!providerMap.has(provider.id), 'duplicate provider id in rules/routing-pipeline.json: ' + provider.id);
    if (provider.comment !== undefined) assertSingleLineText(provider.comment, 'provider[' + provider.id + '].comment');
    const urls = resolveProviderUrls(provider, data.metaRulesBase, data.selfRawBase, data.shadowrocketRulesDir);
    const clashPathKey = urls.clashPath.toLowerCase();
    assert(!seenClashPaths.has(clashPathKey), 'duplicate Clash rule-provider path in rules/routing-pipeline.json: ' + urls.clashPath);
    seenClashPaths.add(clashPathKey);
    const shadowrocketFileKey = urls.shadowrocketFile.toLowerCase();
    assert(!seenShadowrocketFiles.has(shadowrocketFileKey), 'duplicate Shadowrocket rule file in rules/routing-pipeline.json: ' + urls.shadowrocketFile);
    seenShadowrocketFiles.add(shadowrocketFileKey);
    const resolved = { ...provider, ...urls };
    providerMap.set(provider.id, resolved);
    return resolved;
  });

  const validateEntries = entries => {
    assert(Array.isArray(entries) && entries.length > 0, 'routing stage entries must be non-empty');
    for (const entry of entries) {
      if (entry.kind === 'inline') {
        validateInlineRule(entry.rule, allowedPolicies, seenInlineRules);
      } else if (entry.kind === 'rule-set' || entry.kind === 'domain-set') {
        const provider = providerMap.get(entry.provider);
        assert(provider, 'routing-pipeline.json references unknown provider: ' + entry.provider);
        assert(allowedPolicies.has(entry.policy), 'routing-pipeline.json references unknown policy: ' + entry.policy);
        if (entry.kind === 'domain-set') {
          assert(provider.kind === 'metacubex-geosite',
            'routing-pipeline.json domain-set entry must use metacubex-geosite provider: ' + entry.provider);
          assert(!entry.noResolve,
            'routing-pipeline.json domain-set entry must not set noResolve: ' + entry.provider);
        } else {
          assert(provider.kind === 'metacubex-geoip' || provider.kind === 'self-text',
            'routing-pipeline.json rule-set entry must use geoip or self-text provider: ' + entry.provider);
          if (provider.kind === 'metacubex-geoip') {
            assert(entry.noResolve === true,
              'routing-pipeline.json geoip rule-set entry must set noResolve: ' + entry.provider);
          }
        }
        usedProviders.add(entry.provider);
      } else {
        throw new Error('unsupported entry kind in routing-pipeline.json: ' + entry.kind);
      }
    }
  };

  for (const stage of data.preAi) {
    assertSingleLineText(stage.shadowrocketHeading, 'preAi[' + stage.id + '].shadowrocketHeading');
    for (const comment of stage.shadowrocketComments || []) assertSingleLineText(comment, 'preAi[' + stage.id + '].shadowrocketComments');
    if (stage.clashComment !== undefined) assertSingleLineText(stage.clashComment, 'preAi[' + stage.id + '].clashComment');
    validateEntries(stage.entries);
  }
  for (const stage of data.postAi) {
    assertSingleLineText(stage.shadowrocketHeading, 'postAi[' + stage.id + '].shadowrocketHeading');
    assert(Array.isArray(stage.groups) && stage.groups.length > 0, 'postAi stage missing groups: ' + stage.id);
    for (const group of stage.groups) {
      if (group.shadowrocketComment !== undefined) assertSingleLineText(group.shadowrocketComment, 'postAi[' + stage.id + '].shadowrocketComment');
      if (group.clashComment !== undefined) assertSingleLineText(group.clashComment, 'postAi[' + stage.id + '].clashComment');
      validateEntries(group.entries);
    }
  }

  assertSingleLineText(data.terminal.shadowrocketHeading, 'terminal.shadowrocketHeading');
  for (const comment of data.terminal.shadowrocketComments || []) assertSingleLineText(comment, 'terminal.shadowrocketComments');
  for (const rule of data.terminal.shadowrocket) validateInlineRule(rule, allowedPolicies, seenInlineRules);
  for (const rule of data.terminal.clash) validateInlineRule(rule, allowedPolicies);

  for (const provider of resolvedProviders) {
    assert(usedProviders.has(provider.id), 'unused provider in rules/routing-pipeline.json: ' + provider.id);
  }

  return {
    sourcePath,
    metaRulesBase: data.metaRulesBase,
    selfRawBase: data.selfRawBase,
    shadowrocketRulesDir: data.shadowrocketRulesDir,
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

function renderClashProviderBase(pipeline) {
  return `  const metaRules = ${jsSingleQuote(pipeline.metaRulesBase)};`;
}

function renderClashRuleProviders(pipeline) {
  const lines = [];
  pipeline.providers.forEach((provider, index) => {
    const comma = index === pipeline.providers.length - 1 ? '' : ',';
    if (provider.comment) lines.push(`    // ${provider.comment}`);
    if (provider.kind === 'metacubex-geosite') {
      lines.push(`    ${jsSingleQuote(provider.id)}: geositeProvider(${jsSingleQuote(provider.source)})${comma}`);
    } else if (provider.kind === 'metacubex-geoip') {
      lines.push(`    ${jsSingleQuote(provider.id)}: geoipProvider(${jsSingleQuote(provider.source)})${comma}`);
    } else if (provider.kind === 'self-text') {
      lines.push(`    ${jsSingleQuote(provider.id)}: {`);
      lines.push(`      type: 'http', behavior: 'classical', format: 'text',`);
      lines.push(`      url: ${jsSingleQuote(provider.clashUrl)},`);
      lines.push(`      path: ${jsSingleQuote(provider.clashPath)}, interval: 86400, proxy: '👆 手动选择'`);
      lines.push(`    }${comma}`);
    }
  });
  return lines.join('\n');
}

function renderClashPreAi(pipeline) {
  const lines = [];
  for (const stage of pipeline.preAi) {
    if (stage.clashComment) lines.push(`    // ${stage.clashComment}`);
    for (const entry of stage.entries) lines.push(`    ${jsSingleQuote(entryToClashRule(entry, pipeline.providerMap))},`);
  }
  return lines.join('\n');
}

function renderClashPostAi(pipeline) {
  const lines = [];
  for (const stage of pipeline.postAi) {
    for (const group of stage.groups) {
      if (group.clashComment) lines.push(`    // ${group.clashComment}`);
      for (const entry of group.entries) lines.push(`    ${jsSingleQuote(entryToClashRule(entry, pipeline.providerMap))},`);
    }
  }
  pipeline.terminal.clash.forEach((rule, index) => {
    const comma = index === pipeline.terminal.clash.length - 1 ? '' : ',';
    lines.push(`    ${jsSingleQuote(rule)}${comma}`);
  });
  return lines.join('\n');
}

module.exports = {
  DEFAULT_ROOT,
  entryToClashRule,
  entryToShadowrocketRule,
  getClashNonAiRules,
  getShadowrocketNonAiRules,
  jsSingleQuote,
  loadRoutingPipeline,
  renderClashPostAi,
  renderClashPreAi,
  renderClashProviderBase,
  renderClashRuleProviders,
  renderShadowrocketPostAi,
  renderShadowrocketPreAi
};
