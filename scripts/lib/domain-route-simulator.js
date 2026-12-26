#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { matchDomainRule, normalizeHost } = require('./domain-format-validator');

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function activeLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'));
}

function buildProviderMatcher(provider, root, cache) {
  if (!provider) return null;
  if (cache.has(provider.id)) return cache.get(provider.id);
  let matcher = null;
  if (provider.kind === 'metacubex-geosite') {
    const exact = new Set();
    const suffix = new Set();
    const text = fs.readFileSync(path.join(root, provider.shadowrocketFile), 'utf8');
    for (const line of activeLines(text)) {
      if (line.startsWith('.')) suffix.add(normalizeHost(line.slice(1)));
      else exact.add(normalizeHost(line));
    }
    matcher = host => exact.has(host) || suffix.has(host) || [...host.split('.')].slice(1).some((_, index, parts) => suffix.has(parts.slice(index).join('.')));
  } else if (provider.kind === 'self-text') {
    const exact = new Set();
    const suffix = new Set();
    const rules = [];
    const text = fs.readFileSync(path.join(root, provider.shadowrocketFile), 'utf8');
    for (const line of activeLines(text)) {
      if (line.startsWith('.')) suffix.add(normalizeHost(line.slice(1)));
      else if (/^(?:DOMAIN|DOMAIN-SUFFIX|DOMAIN-WILDCARD),/i.test(line)) rules.push(line + ',__provider_match__');
      else exact.add(normalizeHost(line));
    }
    matcher = host => {
      if (exact.has(host) || suffix.has(host)) return true;
      for (let index = host.indexOf('.'); index !== -1; index = host.indexOf('.', index + 1)) {
        if (suffix.has(host.slice(index + 1))) return true;
      }
      return rules.some(rule => matchDomainRule(rule, host) !== null);
    };
  } else if (provider.kind === 'metacubex-geoip') {
    matcher = () => false;
  } else {
    matcher = () => false;
  }
  cache.set(provider.id, matcher);
  return matcher;
}

function policyFromParts(parts) {
  let end = parts.length;
  if (end > 0 && parts[end - 1] === 'no-resolve') end--;
  return { policy: end > 0 ? parts[end - 1] : '', noResolve: end < parts.length };
}

function createDomainRouter(options = {}) {
  const root = options.root || path.resolve(__dirname, '..', '..');
  const pipeline = options.pipeline;
  const rules = options.rules || [];
  assert(pipeline && pipeline.providerMap, 'domain router requires a loaded routing pipeline');
  const providerByUrl = new Map();
  for (const provider of pipeline.providers) {
    if (provider.shadowrocketUrl) providerByUrl.set(provider.shadowrocketUrl, provider);
  }
  const matcherCache = new Map();
  const route = hostInput => {
    const host = normalizeHost(hostInput);
    for (const rawRule of rules) {
      if (typeof rawRule !== 'string') continue;
      const parts = rawRule.split(',');
      const type = parts[0];
      if (type === 'DOMAIN' || type === 'DOMAIN-SUFFIX' || type === 'DOMAIN-WILDCARD' || type === 'DOMAIN-KEYWORD') {
        const policy = matchDomainRule(rawRule, host);
        if (policy !== null) return policy;
        continue;
      }
      if (type === 'DOMAIN-SET' || type === 'RULE-SET') {
        const target = parts[1];
        const { policy } = policyFromParts(parts.slice(2));
        const provider = type === 'DOMAIN-SET'
          ? providerByUrl.get(target)
          : (providerByUrl.get(target) || pipeline.providerMap.get(target));
        if (!provider) continue;
        const matcher = buildProviderMatcher(provider, root, matcherCache);
        if (matcher && matcher(host)) return policy;
        continue;
      }
      if (type === 'MATCH' || type === 'FINAL') return parts[1] || '';
    }
    return null;
  };
  return { route };
}

module.exports = { activeLines, buildProviderMatcher, createDomainRouter };
