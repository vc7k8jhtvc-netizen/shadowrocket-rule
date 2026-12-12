#!/usr/bin/env node
'use strict';

const Logger = require('./lib/logger');
const { loadAiRules } = require('./lib/ai-rules-loader');
const { checkAiRouting } = require('./lib/ai-routing-checker');
const { loadRoutingContext } = require('./lib/routing-hardening');
const { checkSubscriptionDependencies } = require('./lib/subscription-dependency-checker');

const logger = new Logger('[routing-hardening]');
Logger.installProcessHandlers(logger, 'FAIL');

try {
  const context = loadRoutingContext();
  const aiRules = loadAiRules();
  checkAiRouting(context, aiRules);
  checkSubscriptionDependencies(context);
  logger.success('routing hardening rejects namespace/dependency drift, locks Gemini/Google AI, Canva, Grok and migrated AI routing, retains listener/tunnel/DNS RULES dependencies, and avoids shared-SaaS AI capture');
} catch (error) {
  logger.error('FAIL: ' + error.message);
  process.exit(1);
}
