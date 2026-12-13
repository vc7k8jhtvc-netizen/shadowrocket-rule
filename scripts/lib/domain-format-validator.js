#!/usr/bin/env node
'use strict';

const HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const WILDCARD_HOST_PATTERN = /^(?=.*\*)[a-z0-9*](?:[a-z0-9*-]{0,61}[a-z0-9*])?(?:\.[a-z0-9*](?:[a-z0-9*-]{0,61}[a-z0-9*])?)*\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const AI_POLICIES = new Set(['🤖 AI', 'DIRECT']);

function isValidWildcardHost(host) {
  if (!WILDCARD_HOST_PATTERN.test(host)) return false;
  const labels = host.split('.');
  if (labels[labels.length - 1].includes('*')) return false;
  // Reject bare TLD wildcards such as *.com
  if (labels.length === 2 && labels[0] === '*') return false;
  return true;
}

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function parseRule(rule, options = {}) {
  const sectionId = options.sectionId || 'unknown';
  const source = options.source || 'rules/ai-rules.json';
  const allowedPolicies = options.allowedPolicies || AI_POLICIES;
  const diagnostic = 'unsupported AI rule syntax in ' + source + ' (' + sectionId + '): ' + rule;
  assert(typeof rule === 'string', diagnostic);
  const parts = rule.split(',');
  assert(parts.length === 3, diagnostic);
  const [type, host, policy] = parts;
  assert(allowedPolicies.has(policy), diagnostic);
  if (type === 'DOMAIN' || type === 'DOMAIN-SUFFIX') {
    assert(HOST_PATTERN.test(host), diagnostic);
  } else if (type === 'DOMAIN-WILDCARD') {
    assert(isValidWildcardHost(host), diagnostic);
  } else {
    throw new Error(diagnostic);
  }
  return { type, host, policy, raw: rule, sectionId };
}

function parseAiRule(rule, sectionId) {
  return parseRule(rule, { sectionId, source: 'rules/ai-rules.json' });
}

function normalizeHost(host) {
  return String(host || '').toLowerCase().replace(/\.$/, '');
}

function wildcardPattern(host) {
  return host
    .split('*')
    .map(part => part.replace(/[.+?^$()|\[\]\\]/g, '\\$&'))
    .join('[^.]*');
}

function matchDomainRule(rule, host) {
  if (typeof rule !== 'string') return null;
  const parts = rule.split(',');
  if (parts.length !== 3) return null;
  const [type, rawDomain, policy] = parts;
  const normalizedHost = normalizeHost(host);
  const domain = normalizeHost(rawDomain);
  if (type === 'DOMAIN' && normalizedHost === domain) return policy;
  if (type === 'DOMAIN-SUFFIX' && (normalizedHost === domain || normalizedHost.endsWith('.' + domain))) return policy;
  if (type === 'DOMAIN-KEYWORD' && normalizedHost.includes(domain)) return policy;
  if (type === 'DOMAIN-WILDCARD') return new RegExp('^' + wildcardPattern(domain) + '$').test(normalizedHost) ? policy : null;
  return null;
}

function matchFirstRule(rules, host) {
  for (const rule of rules) {
    const policy = matchDomainRule(rule, host);
    if (policy !== null) return policy;
  }
  return null;
}

function sampleHostForRule(rule) {
  const parts = String(rule).split(',');
  if (parts.length !== 3) return null;
  const [type, domain] = parts;
  if (type === 'DOMAIN' || type === 'DOMAIN-SUFFIX') return domain;
  if (type === 'DOMAIN-WILDCARD') return domain.replace(/\*/g, 'wildcard');
  if (type === 'DOMAIN-KEYWORD') return 'probe-' + domain.replace(/[^a-z0-9-]/gi, '') + '.example';
  return null;
}

module.exports = {
  AI_POLICIES,
  HOST_PATTERN,
  WILDCARD_HOST_PATTERN,
  assert,
  isValidWildcardHost,
  matchDomainRule,
  matchFirstRule,
  normalizeHost,
  parseAiRule,
  parseRule,
  sampleHostForRule,
  wildcardPattern
};
