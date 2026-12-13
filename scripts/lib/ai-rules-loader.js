#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { AI_POLICIES, matchDomainRule, parseAiRule } = require('./domain-format-validator');

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function validateComments(comments, label) {
  if (comments === undefined) return [];
  assert(Array.isArray(comments), label + ' must be an array of strings');
  for (const line of comments) {
    assert(typeof line === 'string' && line.trim().length > 0 && !/[\r\n]/.test(line), label + ' contains an invalid comment line');
  }
  return comments;
}

function loadAiRules(options = {}) {
  const root = options.root || DEFAULT_ROOT;
  const sourcePath = options.sourcePath || path.join(root, 'rules', 'ai-rules.json');
  let data;
  try {
    data = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  } catch (error) {
    throw new Error('rules/ai-rules.json is not valid JSON: ' + error.message);
  }
  assert(data && typeof data === 'object' && Array.isArray(data.sections) && data.sections.length > 0,
    'rules/ai-rules.json must contain a non-empty sections array');

  const seenIds = new Set();
  const seenRules = new Set();
  const seenDomainPolicies = new Map();
  const parsedRules = [];
  const hostsByPolicy = {
    '🤖 AI': new Set(),
    DIRECT: new Set()
  };
  let totalRules = 0;

  const sections = data.sections.map((section, index) => {
    assert(section && typeof section === 'object', 'section[' + index + '] must be an object');
    assert(typeof section.id === 'string' && section.id.trim().length > 0, 'section[' + index + '] missing id');
    assert(!seenIds.has(section.id), 'duplicate section id in rules/ai-rules.json: ' + section.id);
    seenIds.add(section.id);

    assert(typeof section.title === 'string' && section.title.trim().length > 0 && !/[\r\n]/.test(section.title),
      'section[' + section.id + '] missing valid title');
    const headerComments = validateComments(section.headerComments, 'section[' + section.id + '].headerComments');
    const footerComments = validateComments(section.footerComments, 'section[' + section.id + '].footerComments');

    assert(Array.isArray(section.rules) && section.rules.length > 0,
      'section[' + section.id + '] must have a non-empty rules array');
    for (const rule of section.rules) {
      const parsed = parseAiRule(rule, section.id);
      const canonicalKey = parsed.type + ',' + parsed.host.toLowerCase() + ',' + parsed.policy;
      assert(!seenRules.has(canonicalKey), 'duplicate AI rule in rules/ai-rules.json: ' + rule);
      seenRules.add(canonicalKey);

      const hostKey = parsed.host.toLowerCase();
      if (seenDomainPolicies.has(hostKey)) {
        const previous = seenDomainPolicies.get(hostKey);
        assert(previous.policy === parsed.policy,
          'conflicting AI rule policies in rules/ai-rules.json: ' + previous.raw + ' vs ' + rule);
        throw new Error('duplicate AI rule in rules/ai-rules.json: ' + rule);
      }
      seenDomainPolicies.set(hostKey, parsed);
      parsedRules.push(parsed);
      if (hostsByPolicy[parsed.policy]) hostsByPolicy[parsed.policy].add(parsed.host.toLowerCase());
      totalRules++;
    }

    return {
      id: section.id,
      title: section.title,
      headerComments,
      footerComments,
      rules: section.rules
    };
  });

  // A suffix or wildcard rule must not silently swallow a later child or duplicate an earlier child policy.
  for (let i = 0; i < parsedRules.length; i++) {
    const parent = parsedRules[i];
    if (parent.type === 'DOMAIN-SUFFIX') {
      const parentSuffix = '.' + parent.host.toLowerCase();
      for (let j = 0; j < parsedRules.length; j++) {
        if (i === j) continue;
        const child = parsedRules[j];
        if (child.host.toLowerCase().endsWith(parentSuffix)) {
          if (child.policy === parent.policy) {
            throw new Error('redundant shadowed AI rule in rules/ai-rules.json: ' + child.raw + ' is already covered by ' + parent.raw);
          }
          if (i < j) {
            throw new Error('shadowed AI rule order in rules/ai-rules.json: ' + child.raw + ' is preceded by ' + parent.raw);
          }
        }
      }
    } else if (parent.type === 'DOMAIN-WILDCARD') {
      for (let j = 0; j < parsedRules.length; j++) {
        if (i === j) continue;
        const child = parsedRules[j];
        if (child.type !== 'DOMAIN') continue;
        if (matchDomainRule(parent.raw, child.host) !== null) {
          if (child.policy === parent.policy) {
            throw new Error('redundant shadowed AI rule in rules/ai-rules.json: ' + child.raw + ' is already covered by ' + parent.raw);
          }
          if (i < j) {
            throw new Error('shadowed AI rule order in rules/ai-rules.json: ' + child.raw + ' is preceded by ' + parent.raw);
          }
        }
      }
    }
  }

  const bySection = new Map(sections.map(section => [section.id, section]));
  return {
    sourcePath,
    sections,
    bySection,
    parsedRules,
    hostsByPolicy,
    policies: AI_POLICIES,
    totalRules
  };
}

function getSection(aiRules, id, options = {}) {
  const section = aiRules.bySection ? aiRules.bySection.get(id) : (aiRules.sections || []).find(item => item.id === id);
  if (!section && options.required !== false) throw new Error('rules/ai-rules.json missing section: ' + id);
  return section;
}

function assertSectionLayout(aiRules, expectedIds) {
  const actualIds = aiRules.sections.map(section => section.id);
  assert(JSON.stringify(actualIds) === JSON.stringify(expectedIds), 'rules/ai-rules.json section layout drift');
}

module.exports = { DEFAULT_ROOT, assertSectionLayout, getSection, loadAiRules, validateComments };
