// Negative fixtures verify that validators reject invalid input, not only today's valid config.
// The suite runs under both LF and CRLF: a Windows/macOS checkout must not silently skip fixtures.
const Logger = require('./lib/logger');
const logger = new Logger('[validator-regressions]');
Logger.installProcessHandlers(logger, 'FAIL');

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync, execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const assert = (ok, message) => { if (!ok) throw new Error(message); };
const normalize = text => text.replace(/\r\n/g, '\n');

function runSuite(eol) {
  const label = eol === '\r\n' ? 'CRLF' : 'LF';
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'validator-check-'));
  const at = name => path.join(temp, name);
  const read = name => normalize(fs.readFileSync(at(name), 'utf8'));
  const write = (name, text) => fs.writeFileSync(at(name), eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text);
  const mutate = (name, text, before, after) => {
    assert(typeof before === 'string' && text.includes(before), `${label}: fixture anchor missing in ${name}: ${before}`);
    const next = text.replace(before, after);
    assert(next !== text, `${label}: fixture mutation was not applied in ${name}`);
    return next;
  };
  const mutatePattern = (name, text, pattern, replacement) => {
    assert(pattern.test(text), `${label}: fixture pattern missing in ${name}: ${pattern}`);
    const next = text.replace(pattern, replacement);
    assert(next !== text, `${label}: fixture regex mutation was not applied in ${name}`);
    return next;
  };

  function check(script, args, expected, diagnostic) {
    const result = spawnSync(process.execPath, [path.join(temp, 'scripts', script), ...args], { encoding: 'utf8', timeout: 10000 });
    assert(result.status === expected, `${label}: ${script}: unexpected validation result\n${result.stdout}${result.stderr}`);
    if (diagnostic) assert((result.stdout + result.stderr).includes(diagnostic), `${label}: ${script}: expected rejection "${diagnostic}" missing; got: ${result.stdout}${result.stderr}`);
  }

  try {
    fs.mkdirSync(path.join(temp, 'scripts'));
    // Derive fixtures from tracked and non-ignored files so new local checkers and
    // their source data are covered before they have been staged.
    let fixtures;
    try {
      const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split('\0').filter(Boolean);
      fixtures = listed.filter(file => fs.existsSync(path.join(root, file)));
    } catch {
      const skip = new Set(['.git', 'node_modules', 'private', '.private']);
      fixtures = [];
      const walk = current => {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
          if (skip.has(entry.name)) continue;
          const full = path.join(current, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.isFile()) fixtures.push(path.relative(root, full).replace(/\\/g, '/'));
        }
      };
      walk(root);
      fixtures.sort();
    }
    assert(fixtures.length > 0, `${label}: git ls-files returned no tracked files`);
    for (const file of fixtures) {
      fs.mkdirSync(path.dirname(at(file)), { recursive: true });
      fs.copyFileSync(path.join(root, file), at(file));
    }
    // Convert every fixture before the baseline pass, so the CRLF run validates all checkers, not only mutations.
    if (eol === '\r\n') for (const file of fixtures) write(file, read(file));

    let routing = read('Shadowrocket_Routing.conf');
    const aiRules = read('rules/ai-rules.json');
    const proxyGroups = read('rules/proxy-groups.json');
    const routingPipeline = read('rules/routing-pipeline.json');
    const adult = read('Adult.list');
    const readme = read('README.md');
    const projectConfig = read('config.json');
    let changelog = read('CHANGELOG.md');
    let clash = read('Clash_Verge_Rev_Script.js');
    const ciWorkflow = read('.github/workflows/check-config.yml');

    check('sync-ai-rules.js', ['--check'], 0);
    check('sync-proxy-groups.js', ['--check'], 0);
    check('sync-routing-pipeline.js', ['--check'], 0);
    check('sync-version.js', ['--check'], 0);
    check('test-unit.js', [], 0);
    check('check-shadowrocket-routing.js', [], 0);
    check('check-dual-client.js', [], 0);
    check('check-clash-script.js', [at('Clash_Verge_Rev_Script.js')], 0);
    check('check-config-edge-cases.js', [], 0);
    check('check-routing-hardening.js', [], 0);
    check('check-youtube-module.js', [], 0);
    check('check-external-dependencies.test.js', [], 0);
    check('check-version.js', [], 0);

    // Every JavaScript fixture must remain syntactically valid in both LF and CRLF checkouts.
    const jsFiles = fixtures.filter(file => file.endsWith('.js'));
    assert(jsFiles.length >= 20, `${label}: expected at least 20 JS fixtures, got ${jsFiles.length}`);
    for (const file of jsFiles) {
      const result = spawnSync(process.execPath, ['--check', at(file)], { encoding: 'utf8', timeout: 10000 });
      assert(result.status === 0, `${label}: node --check failed for ${file}\n${result.stdout}${result.stderr}`);
    }

    // CI-only checkers cannot execute here (Mihomo binary) and the local gate would
    // recurse into this suite. Guard their safety nets at source level instead.
    const runtimeChecker = read('scripts/check-mihomo-runtime.js');
    for (const marker of [
      'empty filtered group is not blocked',
      'LAN unexpectedly triggered DNS before domain routing',
      'Mihomo subscription dependency validation failed',
      'Mihomo routing mismatch'
    ]) assert(runtimeChecker.includes(marker), `${label}: Mihomo runtime checker lost assertion: ${marker}`);
    const runner = read('scripts/run-checks.js');
    for (const marker of ['function listJavaScriptFiles', "spawnSync(process.execPath, ['--check', file]", 'validateCheckPlan(root)', 'resolveExecutable(mihomoBin)', 'MIHOMO_CONFIG_OUTPUT: configPath', 'Mihomo runtime verification', 'WESTDATA_CONFIG'])
      assert(runner.includes(marker), `${label}: run-checks.js lost M4 guard: ${marker}`);
    const plan = read('scripts/lib/check-plan.js');
    for (const marker of ['scripts/sync-ai-rules.js', 'scripts/sync-proxy-groups.js', 'scripts/sync-routing-pipeline.js', 'scripts/test-unit.js', 'scripts/check-routing-hardening.js', 'scripts/check-external-dependencies.test.js', 'scripts/check-mihomo-runtime.js'])
      assert(plan.includes(marker), `${label}: check-plan.js lost required task: ${marker}`);

    // Proxy group source must detect generated-output drift and recover in write mode.
    write('rules/proxy-groups.json', mutate('rules/proxy-groups.json', proxyGroups, 'United States', 'USA'));
    check('sync-proxy-groups.js', ['--check'], 1, 'proxy groups out of sync');
    check('sync-proxy-groups.js', [], 0);
    check('sync-proxy-groups.js', ['--check'], 0);
    write('rules/proxy-groups.json', proxyGroups);
    write('Shadowrocket_Routing.conf', routing);
    write('Clash_Verge_Rev_Script.js', clash);

    // Routing pipeline SSOT must detect generated-output drift and recover in write mode.
    write('rules/routing-pipeline.json', mutate('rules/routing-pipeline.json', routingPipeline, 'greasyfork.org', 'greasyfork-alt.org'));
    check('sync-routing-pipeline.js', ['--check'], 1, 'routing pipeline out of sync');
    check('sync-routing-pipeline.js', [], 0);
    check('sync-routing-pipeline.js', ['--check'], 0);
    write('rules/routing-pipeline.json', routingPipeline);
    write('Shadowrocket_Routing.conf', routing);
    write('Clash_Verge_Rev_Script.js', clash);

    // AI rules single-source-of-truth sync checks: drift, missing markers, invalid rules, conflicts, and write-mode recovery.
    write('rules/ai-rules.json', mutate('rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,grok.me,🤖 AI",\n', ''));
    check('sync-ai-rules.js', ['--check'], 1, 'AI rules out of sync with rules/ai-rules.json');
    write('rules/ai-rules.json', mutate('rules/ai-rules.json', aiRules, '"DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI"', '"DOMAIN-KEYWORD,-aiplatform.googleapis.com,🤖 AI"'));
    check('sync-ai-rules.js', ['--check'], 1, 'unsupported AI rule syntax');
    write('rules/ai-rules.json', mutate('rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,grok.me,🤖 AI"', '"DOMAIN-SUFFIX,*.grok.me,🤖 AI"'));
    check('sync-ai-rules.js', ['--check'], 1, 'unsupported AI rule syntax');
    write('rules/ai-rules.json', mutate('rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,a6api.com,🤖 AI"', '"DOMAIN-SUFFIX,a6api.vip,🤖 AI"'));
    check('sync-ai-rules.js', ['--check'], 1, 'duplicate AI rule');
    write('rules/ai-rules.json', mutate('rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,a6api.com,🤖 AI"', '"DOMAIN-SUFFIX,a6api.vip,DIRECT"'));
    check('sync-ai-rules.js', ['--check'], 1, 'conflicting AI rule policies');
    write('rules/ai-rules.json', aiRules);
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, '# ===== 系统与开发 =====\n', 'RULE-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/OpenAI_Voice.list,🤖 AI\n\n# ===== 系统与开发 =====\n'));
    check('check-shadowrocket-routing.js', [], 1, 'removed OpenAI_Voice.list must be absent');
    write('Shadowrocket_Routing.conf', routing);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "    China: classicalProvider('China'),", "    OpenAI_Voice: { type: 'http', behavior: 'classical', format: 'text', url: 'https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/OpenAI_Voice.list', path: './rule_providers/OpenAI_Voice.list', interval: 86400, proxy: '🚀 默认代理' },\n    China: classicalProvider('China'),"));
    check('check-clash-script.js', [at('Clash_Verge_Rev_Script.js')], 1, 'removed OpenAI_Voice provider must be absent');
    write('Clash_Verge_Rev_Script.js', clash);

    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,grok.me,🤖 AI\n', ''));
    check('sync-ai-rules.js', ['--check'], 1, 'Shadowrocket_Routing.conf');
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, '# >>> BEGIN AI RULES (generated from rules/ai-rules.json; run `node scripts/sync-ai-rules.js`) >>>\n', ''));
    check('sync-ai-rules.js', ['--check'], 1, 'missing AI rules begin marker');
    write('Shadowrocket_Routing.conf', routing);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "    'DOMAIN-SUFFIX,grok.me,🤖 AI',\n", ''));
    check('sync-ai-rules.js', ['--check'], 1, 'Clash_Verge_Rev_Script.js');
    check('sync-ai-rules.js', [], 0);
    check('sync-ai-rules.js', ['--check'], 0);
    write('Clash_Verge_Rev_Script.js', clash);

    let youtubeModule = read('YouTube.Enhance.Shadowrocket.sgmodule');
    write('YouTube.Enhance.Shadowrocket.sgmodule', mutate('YouTube.Enhance.Shadowrocket.sgmodule', youtubeModule, 'youtubei.googleapis.com\n', 'youtubei.googleapis.com, *.beacon.qq.com\n'));
    check('check-youtube-module.js', [], 1, 'unexpected YouTube-only MITM scope');
    write('YouTube.Enhance.Shadowrocket.sgmodule', youtubeModule);

    for (const hook of ['youtube.response', 'youtube.request.init']) {
      const missingArguments = youtubeModule.split('\n').map(line => line.startsWith(hook + ' = ') ? line.replace(/,argument=.*$/, '') : line).join('\n');
      assert(missingArguments !== youtubeModule, hook + ': fixture anchor missing');
      write('YouTube.Enhance.Shadowrocket.sgmodule', missingArguments);
      check('check-youtube-module.js', [], 1, 'missing arguments: ' + hook);
    }
    write('YouTube.Enhance.Shadowrocket.sgmodule', mutate('YouTube.Enhance.Shadowrocket.sgmodule', youtubeModule, '"blockShorts":true', '"blockShorts":false'));
    check('check-youtube-module.js', [], 1, 'Shorts blocking must be enabled');
    write('YouTube.Enhance.Shadowrocket.sgmodule', mutate('YouTube.Enhance.Shadowrocket.sgmodule', youtubeModule, '/Maasea/sgmodule/master/', '/Maasea/sgmodule/0123456789abcdef0123456789abcdef01234567/'));
    check('check-youtube-module.js', [], 1, 'unexpected upstream script');
    write('YouTube.Enhance.Shadowrocket.sgmodule', youtubeModule);

    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, '# ===== NSFW =====\n', 'RULE-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Custom.list,🚀 默认代理\n\n# ===== NSFW =====\n'));
    check('check-shadowrocket-routing.js', [], 1, 'removed Custom.list must be absent');
    write('Shadowrocket_Routing.conf', routing);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, '    Adult: {', "    Custom: { type: 'http', behavior: 'classical', format: 'text', url: 'https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Custom.list', path: './rule_providers/Custom.list', interval: 86400, proxy: '🚀 默认代理' },\n    Adult: {"));
    check('check-clash-script.js', [at('Clash_Verge_Rev_Script.js')], 1, 'removed Custom provider must be absent');
    write('Clash_Verge_Rev_Script.js', clash);

    // Reintroduction of either Advertising source or the old group must fail.
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, '[Rule]\n', '[Rule]\nRULE-SET,https://example.invalid/Advertising.list,DIRECT\n'));
    check('check-shadowrocket-routing.js', [], 1, 'legacy Advertising routing rule must be absent');
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, '[Proxy Group]\n', '[Proxy Group]\n🛑 广告拦截 = select,REJECT,DIRECT,select=0\n'));
    check('check-shadowrocket-routing.js', [], 1, 'proxy group display order');
    write('Shadowrocket_Routing.conf', routing);

    // Claude rules must be complete, use the AI policy, and preserve ordering (consolidated in check-routing-hardening.js).
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,claudeusercontent.com,🤖 AI\n', ''));
    check('check-routing-hardening.js', [], 1, 'Claude rules');
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,claude.ai,🤖 AI', 'DOMAIN-SUFFIX,claude.ai,DIRECT'));
    check('check-routing-hardening.js', [], 1, 'Claude rules');
    write('Shadowrocket_Routing.conf', routing);

    // Gemini / Google AI rules must remain complete, scoped and consistent across clients.
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,aistudio.google.com,🤖 AI\n', ''));
    check('check-routing-hardening.js', [], 1, 'missing Gemini/Google AI rule');
    write('Shadowrocket_Routing.conf', routing);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "'DOMAIN,generativelanguage.googleapis.com,🤖 AI',", "'DOMAIN,generativelanguage.googleapis.com,DIRECT',"));
    check('check-routing-hardening.js', [], 1, 'missing Gemini/Google AI rule');
    write('Clash_Verge_Rev_Script.js', clash);
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, '# Gemini / Google AI\n', '# Gemini / Google AI\nDOMAIN-SUFFIX,www.googleapis.com,🤖 AI\n'));
    check('check-routing-hardening.js', [], 1, 'shared Google host must not be globally routed to AI');
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, '# Gemini / Google AI\n', '# Gemini / Google AI\nDOMAIN-SUFFIX,jnn-pa.googleapis.com,🤖 AI\n'));
    check('check-routing-hardening.js', [], 1, 'shared Google host must not be globally routed to AI');
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, '# Gemini / Google AI\n', '# Gemini / Google AI\nDOMAIN-SUFFIX,waa-pa.clients6.google.com,🤖 AI\n'));
    check('check-routing-hardening.js', [], 1, 'shared Google host must not be globally routed to AI');
    write('Shadowrocket_Routing.conf', routing);

    // v2.7.33: regional Vertex AI must stay anchored, shared Statsig CDN and mainland Canva stay out of AI.
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI\n', 'DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI\nDOMAIN-KEYWORD,-aiplatform.googleapis.com,🤖 AI\n'));
    check('check-routing-hardening.js', [], 1, 'unanchored DOMAIN-KEYWORD');
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,grokipedia.com,🤖 AI\n', 'DOMAIN-SUFFIX,grokipedia.com,🤖 AI\nDOMAIN-SUFFIX,featureassets.org,🤖 AI\n'));
    check('check-routing-hardening.js', [], 1, 'must not globally force shared SaaS through AI');
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,canva.cn,DIRECT', 'DOMAIN-SUFFIX,canva.cn,🤖 AI'));
    check('check-routing-hardening.js', [], 1, 'Canva dedicated-domain rules must match exact DIRECT/AI list');
    write('Shadowrocket_Routing.conf', routing);

    // Clash dependency retention for DNS #RULES, listeners/tunnels, ntp, fake-ip-filter rule-mode and sub-rules.
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "    if (decodedProxy === 'RULES') return server;\n", ''));
    check('check-routing-hardening.js', [], 1, '不存在的策略');
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, '  if (preserved.tunnels) config.tunnels = preserved.tunnels;\n', ''));
    check('check-routing-hardening.js', [], 1, 'tunnel proxy must map to the retained group');
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "  delete config['sub-rules'];\n", ''));
    check('check-routing-hardening.js', [], 1, 'orphaned sub-rules must be removed');
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, '  if (preserved.ntp !== undefined) config.ntp = preserved.ntp;\n', ''));
    check('check-clash-script.js', [at('Clash_Verge_Rev_Script.js')], 1, 'ntp.dialer-proxy must map to retained group');
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "      if (key === 'fake-ip-filter' && isFakeIpRuleMode && Array.isArray(value)) {\n        return [key, value.map(preserveFakeIpFilterRule)];\n      }\n", ''));
    check('check-clash-script.js', [at('Clash_Verge_Rev_Script.js')], 1, 'rule-mode fake-ip-filter RULE-SET must map to retained rule-provider');
    write('Clash_Verge_Rev_Script.js', clash);

    // Personal AI relay rules are explicit exceptions and must not silently disappear.
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,a6api.vip,🤖 AI\n', ''));
    check('check-dual-client.js', [], 1, 'AI manual rules drift between clients');
    write('Shadowrocket_Routing.conf', routing);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "'DOMAIN-SUFFIX,a6api.com,🤖 AI'", "'DOMAIN-SUFFIX,a6api.com,DIRECT'"));
    check('check-dual-client.js', [], 1, 'AI manual rules drift between clients');
    write('Clash_Verge_Rev_Script.js', clash);

    // The hardening checker itself must reject drift and commented-out rules.
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,a6api.vip,🤖 AI\n', ''));
    check('check-routing-hardening.js', [], 1, 'personal AI relay rule');
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,a6api.vip,🤖 AI\n', '# DOMAIN-SUFFIX,a6api.vip,🤖 AI\n'));
    check('check-routing-hardening.js', [], 1, 'personal AI relay rule');
    write('Shadowrocket_Routing.conf', routing);

    // Removed Apple TV groups and rule sets must stay blocked on both clients.
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, '[Proxy Group]\n', '[Proxy Group]\n📺 Apple TV = select,🚀 默认代理,select=0\n'));
    check('check-routing-hardening.js', [], 1, 'Shadowrocket removed Apple TV group must stay absent');
    write('Shadowrocket_Routing.conf', routing);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, '    allNodesGroup,\n', "    { name: '📺 Apple TV', type: 'select', proxies: ['🚀 默认代理'] },\n    allNodesGroup,\n"));
    check('check-routing-hardening.js', [], 1, 'Clash removed Apple TV group must stay absent');
    write('Clash_Verge_Rev_Script.js', clash);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "    Apple: classicalProvider('Apple'),\n", "    AppleTV: classicalProvider('AppleTV'),\n    Apple: classicalProvider('Apple'),\n"));
    check('check-routing-hardening.js', [], 1, 'Clash removed AppleTV routing must stay absent');
    write('Clash_Verge_Rev_Script.js', clash);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "    'RULE-SET,Apple,🍎 Apple,no-resolve',", "    'RULE-SET,AppleTV,🍎 Apple,no-resolve',\n    'RULE-SET,Apple,🍎 Apple,no-resolve',"));
    check('check-routing-hardening.js', [], 1, 'Clash removed AppleTV routing must stay absent');
    write('Clash_Verge_Rev_Script.js', clash);
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'RULE-SET,https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Shadowrocket/Apple/Apple.list,🍎 Apple\n', 'RULE-SET,https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Shadowrocket/AppleTV/AppleTV.list,🍎 Apple\nRULE-SET,https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Shadowrocket/Apple/Apple.list,🍎 Apple\n'));
    check('check-routing-hardening.js', [], 1, 'Shadowrocket removed AppleTV routing must stay absent');
    write('Shadowrocket_Routing.conf', routing);

    // Exa / Tavily / Jina are AI search/reader services; deleting the explicit rule must fail hardening.
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,exa.ai,🤖 AI\n', ''));
    check('check-routing-hardening.js', [], 1, 'Exa/Tavily/Jina AI search rule');
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,jina.ai,🤖 AI\n', ''));
    check('check-routing-hardening.js', [], 1, 'Exa/Tavily/Jina AI search rule');
    write('Shadowrocket_Routing.conf', routing);

    // Direct mutations of rules/ai-rules.json must still trip independent security/policy redlines.
    write('rules/ai-rules.json', mutate('rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,grokipedia.com,🤖 AI"', '"DOMAIN-SUFFIX,grokipedia.com,🤖 AI",\n        "DOMAIN-SUFFIX,featureassets.org,🤖 AI"'));
    check('check-routing-hardening.js', [], 1, 'must not globally force shared SaaS through AI');
    write('rules/ai-rules.json', mutate('rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,grokipedia.com,🤖 AI"', '"DOMAIN-SUFFIX,grokipedia.com,🤖 AI",\n        "DOMAIN,featureassets.org,🤖 AI"'));
    check('check-routing-hardening.js', [], 1, 'must not globally force shared SaaS through AI');
    write('rules/ai-rules.json', mutate('rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,grokipedia.com,🤖 AI"', '"DOMAIN-SUFFIX,grokipedia.com,🤖 AI",\n        "DOMAIN-SUFFIX,stripe.com,🤖 AI"'));
    check('check-routing-hardening.js', [], 1, 'must not globally force shared SaaS through AI');
    write('rules/ai-rules.json', mutate('rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,gemini.google,🤖 AI"', '"DOMAIN-SUFFIX,gemini.google,🤖 AI",\n        "DOMAIN-SUFFIX,googleusercontent.com,🤖 AI"'));
    check('check-routing-hardening.js', [], 1, 'shared Google host must not be globally routed to AI');
    write('rules/ai-rules.json', mutate('rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,gemini.google,🤖 AI"', '"DOMAIN-SUFFIX,gemini.google,🤖 AI",\n        "DOMAIN-WILDCARD,*.gstatic.com,🤖 AI"'));
    check('check-routing-hardening.js', [], 1, 'shared Google host must not be globally routed to AI');
    write('rules/ai-rules.json', mutate('rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,canva-apps.cn,DIRECT"', '"DOMAIN-SUFFIX,canva-apps.cn,🤖 AI"'));
    check('check-routing-hardening.js', [], 1, 'must keep .cn DIRECT and global AI');
    write('rules/ai-rules.json', mutate('rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,canvastatus.com,🤖 AI"', '"DOMAIN-SUFFIX,canvastatus.com,🤖 AI",\n        "DOMAIN-SUFFIX,canva-attacker.evil.com,🤖 AI"'));
    check('check-routing-hardening.js', [], 1, 'must only contain Canva-owned suffixes');
    write('rules/ai-rules.json', mutate('rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,a6api.com,🤖 AI"', '"DOMAIN-SUFFIX,a6api.com,🤖 AI",\n        "DOMAIN-SUFFIX,extra-relay.example,🤖 AI"'));
    check('check-routing-hardening.js', [], 1, 'personal AI relay rule set');
    write('rules/ai-rules.json', mutate('rules/ai-rules.json', aiRules, ',\n        "DOMAIN-SUFFIX,hf.space,🤖 AI"', ''));
    check('check-routing-hardening.js', [], 1, 'Supabase/HuggingFace AI platform anchor missing');
    write('rules/ai-rules.json', aiRules);

    // Supabase / Hugging Face are explicit AI choices and must remain locked.
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,huggingface.co,🤖 AI\n', ''));
    check('check-routing-hardening.js', [], 1, 'Supabase/HuggingFace AI platform rule');
    write('Shadowrocket_Routing.conf', routing);

    // Canva rules are a dedicated AI application group and must not disappear or drift.
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,canvastatus.com,🤖 AI\n', ''));
    check('check-routing-hardening.js', [], 1, 'Canva dedicated-domain rules');
    write('Shadowrocket_Routing.conf', routing);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "'DOMAIN-SUFFIX,canva.com,🤖 AI'", "'DOMAIN-SUFFIX,canva.com,DIRECT'"));
    check('check-routing-hardening.js', [], 1, 'Canva dedicated-domain rules');
    write('Clash_Verge_Rev_Script.js', clash);

    write('Adult.list', adult + 'DOMAIN-SUFFIX,jable.tv\n');
    check('check-shadowrocket-routing.js', [], 1, 'duplicate Adult.list entry');
    write('Adult.list', adult + 'INVALID,example.com\n');
    check('check-shadowrocket-routing.js', [], 1, 'unsupported Adult.list rule syntax');
    write('Adult.list', adult + 'DOMAIN-SUFFIX,https://example.com\n');
    check('check-shadowrocket-routing.js', [], 1, 'unsupported Adult.list rule syntax');
    write('Adult.list', adult + 'DOMAIN,www.jable.tv\n');
    check('check-shadowrocket-routing.js', [], 1, 'overlapping/redundant Adult.list entries');
    write('Adult.list', adult + 'DOMAIN-SUFFIX,openai.com\n');
    check('check-shadowrocket-routing.js', [], 1, 'overlapping rule between Adult.list and Shadowrocket_Routing.conf');
    write('Adult.list', adult);
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'RULE-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Adult.list,🔞 NSFW\n', ''));
    check('check-shadowrocket-routing.js', [], 1, 'Adult.list routing rule missing');
    check('check-dual-client.js', [], 1, 'Shadowrocket Adult rule missing');
    write('Shadowrocket_Routing.conf', routing);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "    'RULE-SET,Adult,🔞 NSFW,no-resolve',\n", ''));
    check('check-dual-client.js', [], 1, 'Clash Adult rule missing');
    write('Clash_Verge_Rev_Script.js', clash);

    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, '🐟 漏网之鱼 = select,🚀 默认代理,DIRECT,', '🐟 漏网之鱼 = select,🚀 默认代理,'));
    check('check-shadowrocket-routing.js', [], 1, 'fallback group must include DIRECT');
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-WILDCARD,*,🐟 漏网之鱼\n', ''));
    check('check-shadowrocket-routing.js', [], 1, 'explicit terminal rules');
    // Comment containing [Rule] must not hijack anchored section() parsing (L3).
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, '[General]\n', '# note mentioning [Rule] in comment\n[General]\n'));
    check('check-shadowrocket-routing.js', [], 0);
    check('check-dual-client.js', [], 0);
    check('check-routing-hardening.js', [], 0);
    write('Shadowrocket_Routing.conf', routing);

    write('config.json', mutatePattern('config.json', projectConfig, /"scriptVersion": "v\d+\.\d+\.\d+"/, '"scriptVersion": "v9.9.9"'));
    check('sync-version.js', ['--check'], 1, 'version metadata out of sync');
    check('check-version.js', [], 1, 'version mismatch');
    write('config.json', projectConfig);
    write('config.json', mutatePattern('config.json', projectConfig, /"scriptVersion": "v\d+\.\d+\.\d+"/, '"scriptVersion": "v9.9.9"'));
    check('sync-version.js', [], 0);
    assert(read('package.json').includes('"version": "9.9.9"'), label + ': version sync did not update package.json');
    assert(read('Clash_Verge_Rev_Script.js').includes("const scriptVersion = 'v9.9.9';"), label + ': version sync did not update Clash runtime');
    write('config.json', projectConfig);
    check('sync-version.js', [], 0);
    check('sync-version.js', ['--check'], 0);
    check('check-version.js', [], 0);

    write('.github/workflows/check-config.yml', mutate('.github/workflows/check-config.yml', ciWorkflow, 'windows-latest', 'macos-latest'));
    check('check-version.js', [], 1, 'Windows runner');
    write('.github/workflows/check-config.yml', ciWorkflow);

    write('README.md', mutatePattern('README.md', readme, /内部版本为 `v\d+\.\d+\.\d+`/, '内部版本为 `v9.9.9`'));
    check('check-version.js', [], 1, 'version mismatch');
    write('README.md', readme);

    write('CHANGELOG.md', mutatePattern('CHANGELOG.md', changelog, /内部版本(?:升至|为) `v\d+\.\d+\.\d+`/, '内部版本为 `v9.9.9`'));
    check('check-version.js', [], 1, 'version mismatch');
    write('CHANGELOG.md', changelog);

    write('Clash_Verge_Rev_Script.js', mutatePattern('Clash_Verge_Rev_Script.js', clash, /const scriptVersion = 'v\d+\.\d+\.\d+';/, "const scriptVersion = 'v9.9.9';"));
    check('check-version.js', [], 1, 'version mismatch');
    write('Clash_Verge_Rev_Script.js', clash);

    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, 'url: `${blackmatrix}/Clash/${name}/${name}_Domain.yaml`', 'url: `${blackmatrix}/Clash/${name}/${name}_Domain.txt`'));
    check('check-clash-script.js', [at('Clash_Verge_Rev_Script.js')], 1, 'Apple domain rule-provider source');
    check('check-dual-client.js', [], 1, 'Clash Apple_Domain provider source drift');
    write('Clash_Verge_Rev_Script.js', clash);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "    'RULE-SET,Apple,🍎 Apple,no-resolve',", "    'RULE-SET,Apple,🍎 Apple',"));
    check('check-clash-script.js', [at('Clash_Verge_Rev_Script.js')], 1, 'Clash classical RULE-SET must use no-resolve');
    check('check-dual-client.js', [], 1, 'Clash non-AI rule sequence drift');
    write('Clash_Verge_Rev_Script.js', clash);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "    'GEOIP,CN,DIRECT',", "    'GEOIP,CN,DIRECT,no-resolve',"));
    check('check-clash-script.js', [at('Clash_Verge_Rev_Script.js')], 1, 'Clash GEOIP rule must not use no-resolve');
    write('Clash_Verge_Rev_Script.js', clash);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "    China: classicalProvider('China'),", "    Advertising: classicalProvider('Advertising'),\n    China: classicalProvider('China'),"));
    check('check-clash-script.js', [at('Clash_Verge_Rev_Script.js')], 1, 'legacy Advertising providers must be absent');
    write('Clash_Verge_Rev_Script.js', clash);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "    'DOMAIN-SUFFIX,anthropic.com,🤖 AI',", ''));
    check('check-routing-hardening.js', [], 1, 'Claude rules');
    write('Clash_Verge_Rev_Script.js', clash);

    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'RULE-SET,https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Shadowrocket/TikTok/TikTok.list,📱 社交媒体\n', ''));
    check('check-shadowrocket-routing.js', [], 1, 'missing required rule');
    check('check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift');
    write('Shadowrocket_Routing.conf', routing);
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'RULE-SET,https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Shadowrocket/Netflix/Netflix.list,🎬 Netflix\n', ''));
    check('check-shadowrocket-routing.js', [], 1, 'missing required rule');
    check('check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift');
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, '🎬 Netflix = select,🇸🇬 新加坡,🇭🇰 香港,', '🎬 Netflix = select,🚀 默认代理,🇭🇰 香港,'));
    check('check-shadowrocket-routing.js', [], 1, '🎬 Netflix default changed');
    check('check-dual-client.js', [], 1, 'proxy group drift between clients: 🎬 Netflix');
    write('Shadowrocket_Routing.conf', routing);
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "Netflix: classicalProvider('Netflix', 'Netflix_Classical'),", "Netflix: classicalProvider('Netflix'),"));
    check('check-clash-script.js', [at('Clash_Verge_Rev_Script.js')], 1, 'Netflix provider source');
    check('check-dual-client.js', [], 1, 'Clash Netflix provider source drift');
    write('Clash_Verge_Rev_Script.js', mutate('Clash_Verge_Rev_Script.js', clash, "    'RULE-SET,Netflix,🎬 Netflix,no-resolve',", "    'RULE-SET,Netflix,🎬 Netflix',"));
    check('check-clash-script.js', [at('Clash_Verge_Rev_Script.js')], 1, 'Netflix routing rule missing');
    check('check-dual-client.js', [], 1, 'Clash non-AI rule sequence drift');
    write('Clash_Verge_Rev_Script.js', clash);
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,docker.io,💻 开发工具\n', ''));
    check('check-shadowrocket-routing.js', [], 1, 'missing required rule');
    check('check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift');
    write('Shadowrocket_Routing.conf', routing);
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,bytedance.com,DIRECT\n', '').replace('RULE-SET,https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Shadowrocket/TikTok/TikTok.list,📱 社交媒体\n', 'RULE-SET,https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Shadowrocket/TikTok/TikTok.list,📱 社交媒体\nDOMAIN-SUFFIX,bytedance.com,DIRECT\n'));
    check('check-shadowrocket-routing.js', [], 1, 'rule order regression');
    check('check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift');
    write('Shadowrocket_Routing.conf', routing);

    const pool = '👆 手动选择 = select,';
    write('Shadowrocket_Routing.conf', mutate('Shadowrocket_Routing.conf', routing, pool, pool + 'missing-policy,'));
    check('check-shadowrocket-routing.js', [], 1, 'missing policy');
    write('Shadowrocket_Routing.conf', routing);

    const basePath = path.join(temp, 'base.conf');
    const base = '[General]\nuse-local-host-item-for-proxy = true\n[Proxy]\n' + ['Hong Kong', 'Taiwan', 'Singapore', 'Japan', 'United States'].map(region => region + ' | Fixture = ss,127.0.0.1,1,password=test-only').join('\n') + '\n[Host]\ncos-ap-beijing.toshiba-asdf.com = cos-ap-beijing.micron-asdf.com\noss-cn-guangzhou.toshiba-asdf.com = oss-cn-guangzhou.micron-asdf.com\noss-cn-shanghai.toshiba-asdf.com = oss-cn-shanghai.micron-asdf.com\n';
    const valid = '^https?://(www.)?g.cn($|/.*) https://www.google.com$2 302\n^https?://(www.)?google.cn($|/.*) https://www.google.com$2 302';
    fs.writeFileSync(basePath, base + '[URL Rewrite]\n' + valid + '\n[MITM]\nenable = true\nhostname = *.google.cn\n');
    check('check-westdata-local.js', [basePath], 0);

    execFileSync('git', ['init', '-q', temp]);
    const candidate = path.join(temp, 'candidate.sgmodule');
    fs.writeFileSync(candidate, '[MITM]\nca-passphrase = test-only\n');
    execFileSync('git', ['-C', temp, 'add', 'candidate.sgmodule', 'scripts/check-sensitive-data.js']);
    check('check-sensitive-data.js', [], 1, 'MITM CA material');

    // Build synthetic credentials in pieces so this test source contains no credential.
    const assignment = 'password' + '=';
    const synthetic = 'synthetic-review-' + 'secret';
    for (const suffix of ['', ' # <note>', ' # placeholder', ' # test-only', ' # example.invalid']) {
      fs.writeFileSync(candidate, assignment + synthetic + suffix + '\n');
      check('check-sensitive-data.js', [], 1, 'credential assignment');
    }
    fs.writeFileSync(candidate, assignment + 'test-only, ' + assignment + synthetic + '\n');
    check('check-sensitive-data.js', [], 1, 'credential assignment');
    const syntheticToken = 'ghp_' + 'A'.repeat(24);
    fs.writeFileSync(candidate, syntheticToken + ' # placeholder\n');
    check('check-sensitive-data.js', [], 1, 'GitHub token');
    const syntheticGoogleKey = 'AIza' + 'A'.repeat(35);
    fs.writeFileSync(candidate, syntheticGoogleKey + '\n');
    check('check-sensitive-data.js', [], 1, 'Google API key');
    const syntheticJwt = 'eyJhbGciOiJIUzI1NiJ9.' + 'eyJzdWIiOiJ0ZXN0In0.' + 'ABCDEFGHIJ1234567890';
    fs.writeFileSync(candidate, syntheticJwt + '\n');
    check('check-sensitive-data.js', [], 1, 'JWT token');
    // Empty CA field must not skip scanning tokens on the same line (M7).
    fs.writeFileSync(candidate, 'ca-passphrase = "" # ' + syntheticToken + '\n');
    check('check-sensitive-data.js', [], 1, 'GitHub token');
    // Modern proxy URI must be detected (M7).
    fs.writeFileSync(candidate, 'any' + 'tls://synthetic@198.51.100.1:443\n');
    check('check-sensitive-data.js', [], 1, 'proxy URI');
    fs.writeFileSync(candidate, assignment + 'test-only\n' + assignment + 'placeholder\n' + assignment + 'YOUR_PASSWORD\n');
    // Untracked non-ignored files with secrets must also be caught before git add (M7).
    const untrackedLeak = path.join(temp, 'untracked-leak.txt');
    fs.writeFileSync(untrackedLeak, syntheticToken + '\n');
    check('check-sensitive-data.js', [], 1, 'GitHub token');
    fs.rmSync(untrackedLeak);
    check('check-sensitive-data.js', [], 0);

    logger.success(`validator regressions cover tracked and non-ignored checkers, EOL syntax, hardening and M4 guards (${label})`);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function runWorker(argument, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, argument], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => {
      if (stdout) process.stdout.write(stdout);
      if (stderr) process.stderr.write(stderr);
      if (code === 0) resolve(label);
      else reject(new Error(label + ' regression worker failed with exit code ' + code));
    });
  });
}

async function main() {
  const mode = process.argv[2];
  if (mode === '--lf') {
    runSuite('\n');
    return;
  }
  if (mode === '--crlf') {
    runSuite('\r\n');
    return;
  }
  if (mode) throw new Error('unknown argument: ' + mode);
  await Promise.all([runWorker('--lf', 'LF'), runWorker('--crlf', 'CRLF')]);
  logger.success('validator regressions hold under both LF and CRLF checkouts');
}

main().catch(error => {
  logger.error('FAIL: ' + error.message);
  process.exit(1);
});
