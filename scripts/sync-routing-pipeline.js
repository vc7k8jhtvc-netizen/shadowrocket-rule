#!/usr/bin/env node
'use strict';

const path = require('path');
const Logger = require('./lib/logger');
const { syncTargets } = require('./lib/block-sync');
const {
  loadRoutingPipeline,
  renderClashPostAi,
  renderClashPreAi,
  renderClashProviderBase,
  renderClashRuleProviders,
  renderShadowrocketPostAi,
  renderShadowrocketPreAi
} = require('./lib/routing-pipeline-loader');

const logger = new Logger('[sync-routing-pipeline]');
Logger.installProcessHandlers(logger, 'FAIL');

const root = path.resolve(__dirname, '..');
const shadowrocketPath = path.join(root, 'Shadowrocket_Routing.conf');
const clashPath = path.join(root, 'Clash_Verge_Rev_Script.js');

const SHADOW_PRE_BEGIN = '# >>> BEGIN ROUTING PRE-AI (generated from rules/routing-pipeline.json) >>>';
const SHADOW_PRE_END = '# <<< END ROUTING PRE-AI <<<';
const SHADOW_POST_BEGIN = '# >>> BEGIN ROUTING POST-AI (generated from rules/routing-pipeline.json) >>>';
const SHADOW_POST_END = '# <<< END ROUTING POST-AI <<<';

const CLASH_PROVIDER_BASE_BEGIN = '  // >>> BEGIN GENERATED RULE PROVIDER BASE (generated from rules/routing-pipeline.json) >>>';
const CLASH_PROVIDER_BASE_END = '  // <<< END GENERATED RULE PROVIDER BASE <<<';
const CLASH_PROVIDERS_BEGIN = '    // >>> BEGIN GENERATED RULE PROVIDERS (generated from rules/routing-pipeline.json) >>>';
const CLASH_PROVIDERS_END = '    // <<< END GENERATED RULE PROVIDERS <<<';
const CLASH_PRE_BEGIN = '    // >>> BEGIN ROUTING PRE-AI (generated from rules/routing-pipeline.json) >>>';
const CLASH_PRE_END = '    // <<< END ROUTING PRE-AI <<<';
const CLASH_POST_BEGIN = '    // >>> BEGIN ROUTING POST-AI (generated from rules/routing-pipeline.json) >>>';
const CLASH_POST_END = '    // <<< END ROUTING POST-AI <<<';

function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  for (const arg of args) {
    if (arg !== '--check') throw new Error('unknown argument: ' + arg);
  }

  const pipeline = loadRoutingPipeline({ root });
  const targets = [
    {
      label: 'Shadowrocket_Routing.conf pre-AI routing',
      filePath: shadowrocketPath,
      begin: SHADOW_PRE_BEGIN,
      end: SHADOW_PRE_END,
      rendered: renderShadowrocketPreAi(pipeline)
    },
    {
      label: 'Shadowrocket_Routing.conf post-AI routing',
      filePath: shadowrocketPath,
      begin: SHADOW_POST_BEGIN,
      end: SHADOW_POST_END,
      rendered: renderShadowrocketPostAi(pipeline)
    },
    {
      label: 'Clash_Verge_Rev_Script.js rule-provider base',
      filePath: clashPath,
      begin: CLASH_PROVIDER_BASE_BEGIN,
      end: CLASH_PROVIDER_BASE_END,
      rendered: renderClashProviderBase(pipeline)
    },
    {
      label: 'Clash_Verge_Rev_Script.js rule-providers',
      filePath: clashPath,
      begin: CLASH_PROVIDERS_BEGIN,
      end: CLASH_PROVIDERS_END,
      rendered: renderClashRuleProviders(pipeline)
    },
    {
      label: 'Clash_Verge_Rev_Script.js pre-AI routing',
      filePath: clashPath,
      begin: CLASH_PRE_BEGIN,
      end: CLASH_PRE_END,
      rendered: renderClashPreAi(pipeline)
    },
    {
      label: 'Clash_Verge_Rev_Script.js post-AI routing',
      filePath: clashPath,
      begin: CLASH_POST_BEGIN,
      end: CLASH_POST_END,
      rendered: renderClashPostAi(pipeline)
    }
  ];

  const { drifted } = syncTargets(targets, { checkOnly, markerKind: 'routing-pipeline' });
  if (checkOnly) {
    if (drifted.length) {
      throw new Error(
        'routing pipeline out of sync with rules/routing-pipeline.json (' +
        drifted.join(', ') +
        '); run `node scripts/sync-routing-pipeline.js`'
      );
    }
    logger.success('routing pipeline in sync with rules/routing-pipeline.json (' + pipeline.providers.length + ' providers)');
    return;
  }

  logger.success('Synced routing pipeline from rules/routing-pipeline.json (' + pipeline.providers.length + ' providers)');
}

try {
  main();
} catch (error) {
  logger.error('FAIL: ' + error.message);
  process.exit(1);
}
