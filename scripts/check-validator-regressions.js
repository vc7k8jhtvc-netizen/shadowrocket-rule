// Negative fixtures verify that validators reject invalid input, not only today's valid config.
// The suite runs under both LF and CRLF: a Windows/macOS checkout must not silently skip fixtures.
const Logger = require('./lib/logger');
const logger = new Logger('[validator-regressions]');
Logger.installProcessHandlers(logger, 'FAIL');

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const assert = (ok, message) => { if (!ok) throw new Error(message); };
const normalize = text => text.replace(/\r\n/g, '\n');
const CA_FIELD_NAME = 'ca-' + 'passphrase';

function createSemaphore(limit) {
  let active = 0;
  const queue = [];
  return async function run(fn) {
    if (active >= limit) {
      await new Promise(resolve => queue.push(resolve));
    }
    active++;
    try {
      return await fn();
    } finally {
      active--;
      if (queue.length > 0) queue.shift()();
    }
  };
}

function listFixtures() {
  try {
    const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    })
      .split('\0')
      .filter(Boolean);
    return listed.filter(file => fs.existsSync(path.join(root, file)));
  } catch {
    const skip = new Set(['.git', 'node_modules', 'private', '.private']);
    const fixtures = [];
    const walk = current => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        if (skip.has(entry.name)) continue;
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) fixtures.push(path.relative(root, full).replace(/\\/g, '/'));
      }
    };
    walk(root);
    return fixtures.sort();
  }
}

function createWorkspace(fixtures, contentsByFile, eol) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'validator-check-'));
  const at = name => path.join(temp, name);
  const read = name => normalize(fs.readFileSync(at(name), 'utf8'));
  const write = (name, text) => fs.writeFileSync(at(name), eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text);

  fs.mkdirSync(path.join(temp, 'scripts'), { recursive: true });
  for (const file of fixtures) {
    const target = at(file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contentsByFile.get(file));
  }

  return { temp, at, read, write };
}

function spawnAsync(semaphore, command, args, options = {}) {
  return semaphore(() => new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd || root,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = options.timeout
      ? setTimeout(() => {
          timedOut = true;
          child.kill('SIGKILL');
        }, options.timeout)
      : null;
    child.stdout.on('data', chunk => { stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('error', error => {
      if (timer) clearTimeout(timer);
      reject(error);
    });
    child.on('close', code => {
      if (timer) clearTimeout(timer);
      resolve({ status: timedOut ? 1 : code, stdout, stderr, timedOut });
    });
  }));
}

function mutate(label, name, text, before, after) {
  assert(typeof before === 'string' && text.includes(before), `${label}: fixture anchor missing in ${name}: ${before}`);
  const next = text.replace(before, after);
  assert(next !== text, `${label}: fixture mutation was not applied in ${name}`);
  return next;
}

function mutatePattern(label, name, text, pattern, replacement) {
  assert(pattern.test(text), `${label}: fixture pattern missing in ${name}: ${pattern}`);
  const next = text.replace(pattern, replacement);
  assert(next !== text, `${label}: fixture regex mutation was not applied in ${name}`);
  return next;
}

async function runSuite(eol, semaphore) {
  const label = eol === '\r\n' ? 'CRLF' : 'LF';
  const fixtures = listFixtures();
  assert(fixtures.length > 0, `${label}: git ls-files returned no tracked files`);

  const contentsByFile = new Map();
  for (const file of fixtures) {
    const raw = fs.readFileSync(path.join(root, file));
    if (eol === '\r\n') {
      const normalized = normalize(raw.toString('utf8'));
      contentsByFile.set(file, Buffer.from(normalized.replace(/\n/g, '\r\n'), 'utf8'));
    } else {
      contentsByFile.set(file, raw);
    }
  }

  const textOf = name => normalize(contentsByFile.get(name).toString('utf8'));
  const routing = textOf('Shadowrocket_Routing.conf');
  const aiRules = textOf('rules/ai-rules.json');
  const proxyGroups = textOf('rules/proxy-groups.json');
  const routingPipeline = textOf('rules/routing-pipeline.json');
  const adult = textOf('Adult.list');
  const readme = textOf('README.md');
  const development = textOf('DEVELOPMENT.md');
  const projectConfig = textOf('config.json');
  const changelog = textOf('CHANGELOG.md');
  const clash = textOf('Clash_Verge_Rev_Script.js');
  const ciWorkflow = textOf('.github/workflows/check-config.yml');

  async function check(ws, script, args, expected, diagnostic) {
    const result = await spawnAsync(semaphore, process.execPath, [path.join(ws.temp, 'scripts', script), ...args], { timeout: 10000 });
    assert(result.status === expected, `${label}: ${script}: expected exit ${expected}, got ${result.status}${diagnostic ? ' (' + diagnostic + ')' : ''}\n${result.stdout}${result.stderr}`);
    if (diagnostic) assert((result.stdout + result.stderr).includes(diagnostic), `${label}: ${script}: expected rejection "${diagnostic}" missing; got: ${result.stdout}${result.stderr}`);
  }

  // Shard 1: Baseline checks, JS syntax under target EOL, and source-level M4/runtime guards.
  async function runBaselineAndSyntax() {
    const ws = createWorkspace(fixtures, contentsByFile, eol);
    try {
      const jsFiles = fixtures.filter(file => file.endsWith('.js'));
      assert(jsFiles.length >= 20, `${label}: expected at least 20 JS fixtures, got ${jsFiles.length}`);

      await Promise.all([
        check(ws, 'sync-ai-rules.js', ['--check'], 0),
        check(ws, 'sync-proxy-groups.js', ['--check'], 0),
        check(ws, 'sync-routing-pipeline.js', ['--check'], 0),
        check(ws, 'sync-shadowrocket-rules.js', ['--validate-local'], 0),
        check(ws, 'sync-version.js', ['--check'], 0),
        check(ws, 'test-unit.js', [], 0),
        check(ws, 'check-shadowrocket-routing.js', [], 0),
        check(ws, 'check-dual-client.js', [], 0),
        check(ws, 'check-clash-script.js', [ws.at('Clash_Verge_Rev_Script.js')], 0),
        check(ws, 'check-config-edge-cases.js', [], 0),
        check(ws, 'check-routing-hardening.js', [], 0),
        check(ws, 'check-youtube-module.js', [], 0),
        check(ws, 'check-external-dependencies.test.js', [], 0),
        check(ws, 'sync-shadowrocket-rules.test.js', [], 0),
        check(ws, 'update-meta-rules-pin.test.js', [], 0),
        check(ws, 'check-version.js', [], 0),
        ...jsFiles.map(async file => {
          const result = await spawnAsync(semaphore, process.execPath, ['--check', ws.at(file)], { timeout: 10000 });
          assert(result.status === 0, `${label}: node --check failed for ${file}\n${result.stdout}${result.stderr}`);
        })
      ]);

      // CI-only checkers cannot execute here (Mihomo binary) and the local gate would
      // recurse into this suite. Guard their safety nets at source level instead.
      const runtimeChecker = ws.read('scripts/check-mihomo-runtime.js');
      for (const marker of [
        'empty filtered group is not blocked',
        'LAN unexpectedly triggered DNS before domain routing',
        'Mihomo subscription dependency validation failed',
        'Mihomo routing mismatch'
      ]) assert(runtimeChecker.includes(marker), `${label}: Mihomo runtime checker lost assertion: ${marker}`);

      const runner = ws.read('scripts/run-checks.js');
      for (const marker of [
        'function listJavaScriptFiles',
        'async function checkJavaScriptSyntax',
        "['--check', file]",
        'validateCheckPlan(root)',
        'resolveExecutable(mihomoBin)',
        'MIHOMO_CONFIG_OUTPUT: configPath',
        'generated-mihomo-offline.json',
        'Mihomo runtime verification',
        'WESTDATA_CONFIG'
      ]) assert(runner.includes(marker), `${label}: run-checks.js lost M4 guard: ${marker}`);

      const plan = ws.read('scripts/lib/check-plan.js');
      for (const marker of [
        'scripts/sync-ai-rules.js',
        'scripts/sync-proxy-groups.js',
        'scripts/sync-routing-pipeline.js',
        'scripts/sync-shadowrocket-rules.js',
        'scripts/sync-shadowrocket-rules.test.js',
        'scripts/test-unit.js',
        'scripts/check-routing-hardening.js',
        'scripts/check-external-dependencies.test.js',
        'scripts/update-meta-rules-pin.test.js',
        'scripts/check-upstream-updates.test.js',
        'scripts/check-mihomo-runtime.js'
      ]) assert(plan.includes(marker), `${label}: check-plan.js lost required task: ${marker}`);
    } finally {
      fs.rmSync(ws.temp, { recursive: true, force: true });
    }
  }

  // Shard 2: SSOT source mutations (proxy-groups.json, routing-pipeline.json, ai-rules.json).
  async function runSourceSyncMutations() {
    const ws = createWorkspace(fixtures, contentsByFile, eol);
    try {
      // Proxy group source must detect generated-output drift, cycles, and recover in write mode.
      ws.write('rules/proxy-groups.json', mutate(label, 'rules/proxy-groups.json', proxyGroups, 'United States', 'USA'));
      await check(ws, 'sync-proxy-groups.js', ['--check'], 1, 'proxy groups out of sync');
      await check(ws, 'sync-proxy-groups.js', [], 0);
      await check(ws, 'sync-proxy-groups.js', ['--check'], 0);
      ws.write('rules/proxy-groups.json', mutate(label, 'rules/proxy-groups.json', proxyGroups,
        '"proxies": ["🇭🇰 香港", "🏝️ 台湾", "🇸🇬 新加坡", "🇯🇵 日本", "🇺🇸 美国", "👆 手动选择"]',
        '"proxies": ["🤖 AI", "🇭🇰 香港", "🏝️ 台湾", "🇸🇬 新加坡", "🇯🇵 日本", "🇺🇸 美国", "👆 手动选择"]'));
      await check(ws, 'sync-proxy-groups.js', ['--check'], 1, 'proxy group cycle detected');
      ws.write('rules/proxy-groups.json', proxyGroups);
      ws.write('Shadowrocket_Routing.conf', routing);
      ws.write('Clash_Verge_Rev_Script.js', clash);

      // sync-all must roll back earlier writes when a later sync task fails.
      const packageBefore = ws.read('package.json');
      ws.write('config.json', mutatePattern(label, 'config.json', projectConfig, /"scriptVersion": "v\d+\.\d+\.\d+"/, '"scriptVersion": "v9.9.9"'));
      ws.write('rules/proxy-groups.json', mutate(label, 'rules/proxy-groups.json', proxyGroups,
        '"proxies": ["🇭🇰 香港", "🏝️ 台湾", "🇸🇬 新加坡", "🇯🇵 日本", "🇺🇸 美国", "👆 手动选择"]',
        '"proxies": ["🤖 AI", "🇭🇰 香港", "🏝️ 台湾", "🇸🇬 新加坡", "🇯🇵 日本", "🇺🇸 美国", "👆 手动选择"]'));
      await check(ws, 'sync-all.js', [], 1, 'proxy group cycle detected');
      assert(ws.read('package.json') === packageBefore, `${label}: sync-all did not roll back package.json`);
      assert(ws.read('README.md') === readme, `${label}: sync-all did not roll back README.md`);
      assert(ws.read('Shadowrocket_Routing.conf') === routing, `${label}: sync-all did not roll back Shadowrocket_Routing.conf`);
      assert(ws.read('Clash_Verge_Rev_Script.js') === clash, `${label}: sync-all did not roll back Clash_Verge_Rev_Script.js`);
      ws.write('config.json', projectConfig);
      ws.write('rules/proxy-groups.json', proxyGroups);

      // Routing pipeline SSOT must detect drift (including metaRulesBase), invalid entries, and recover.
      ws.write('rules/routing-pipeline.json', mutate(label, 'rules/routing-pipeline.json', routingPipeline, 'greasyfork.org', 'greasyfork-alt.org'));
      await check(ws, 'sync-routing-pipeline.js', ['--check'], 1, 'routing pipeline out of sync');
      await check(ws, 'sync-routing-pipeline.js', [], 0);
      await check(ws, 'sync-routing-pipeline.js', ['--check'], 0);
      ws.write('rules/routing-pipeline.json', mutate(label, 'rules/routing-pipeline.json', routingPipeline,
        'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/e3cc6f2a78092bb9cd4edbdd86555443951fd714',
        'https://mirror.example.invalid/meta-rules-dat'));
      await check(ws, 'sync-routing-pipeline.js', ['--check'], 1, 'metaRulesBase must pin');
      ws.write('rules/routing-pipeline.json', mutate(label, 'rules/routing-pipeline.json', routingPipeline, 'greasyfork.org', 'https://greasyfork.org'));
      await check(ws, 'sync-routing-pipeline.js', ['--check'], 1, 'invalid inline domain rule');
      ws.write('rules/routing-pipeline.json', mutate(label, 'rules/routing-pipeline.json', routingPipeline, '"rule": "DOMAIN-SUFFIX,deepseek.com,DIRECT"', '"rule": "IP-CIDR,not-a-cidr/999,DIRECT"'));
      await check(ws, 'sync-routing-pipeline.js', ['--check'], 1, 'invalid inline CIDR rule');
      ws.write('rules/routing-pipeline.json', mutate(label, 'rules/routing-pipeline.json', routingPipeline,
        '{ "kind": "domain-set", "provider": "Apple", "policy": "🍎 Apple" }',
        '{ "kind": "rule-set", "provider": "Apple", "policy": "🍎 Apple" }'));
      await check(ws, 'sync-routing-pipeline.js', ['--check'], 1, 'must use geoip or self-text provider');
      ws.write('rules/routing-pipeline.json', mutate(label, 'rules/routing-pipeline.json', routingPipeline,
        '{ "kind": "rule-set", "provider": "Lan_IP", "policy": "DIRECT", "noResolve": true }',
        '{ "kind": "rule-set", "provider": "Lan_IP", "policy": "DIRECT" }'));
      await check(ws, 'sync-routing-pipeline.js', ['--check'], 1, 'geoip rule-set entry must set noResolve');
      ws.write('rules/routing-pipeline.json', mutate(label, 'rules/routing-pipeline.json', routingPipeline,
        '{ "kind": "rule-set", "provider": "Adult", "policy": "🔞 NSFW", "noResolve": true }',
        '{ "kind": "inline", "rule": "DOMAIN-SUFFIX,adult-placeholder.example,🔞 NSFW" }'));
      await check(ws, 'sync-routing-pipeline.js', ['--check'], 1, 'unused provider');
      ws.write('rules/routing-pipeline.json', mutate(label, 'rules/routing-pipeline.json', routingPipeline, '"rule": "DOMAIN-SUFFIX,deepseek.com,DIRECT"', '"rule": "DOMAIN-SUFFIX,openai.com,DIRECT"'));
      await check(ws, 'sync-routing-pipeline.js', [], 0);
      await check(ws, 'check-routing-hardening.js', [], 1, 'effective route for DOMAIN-SUFFIX,openai.com,🤖 AI');
      ws.write('rules/routing-pipeline.json', routingPipeline);
      ws.write('Shadowrocket_Routing.conf', routing);
      ws.write('Clash_Verge_Rev_Script.js', clash);

      // AI rules SSOT checks: drift, invalid syntax, TLD wildcard, shadowing, conflicts, and write recovery.
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,grok.me,🤖 AI",\n', ''));
      await check(ws, 'sync-ai-rules.js', ['--check'], 1, 'AI rules out of sync with rules/ai-rules.json');
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI"', '"DOMAIN-KEYWORD,-aiplatform.googleapis.com,🤖 AI"'));
      await check(ws, 'sync-ai-rules.js', ['--check'], 1, 'unsupported AI rule syntax');
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,grok.me,🤖 AI"', '"DOMAIN-SUFFIX,*.grok.me,🤖 AI"'));
      await check(ws, 'sync-ai-rules.js', ['--check'], 1, 'unsupported AI rule syntax');
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI"', '"DOMAIN-WILDCARD,*.com,🤖 AI"'));
      await check(ws, 'sync-ai-rules.js', ['--check'], 1, 'unsupported AI rule syntax');
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI"', '"DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI",\n        "DOMAIN-WILDCARD,*.grok.me,🤖 AI"'));
      await check(ws, 'sync-ai-rules.js', ['--check'], 1, 'redundant shadowed AI rule');
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,a6api.com,🤖 AI"', '"DOMAIN-SUFFIX,a6api.vip,🤖 AI"'));
      await check(ws, 'sync-ai-rules.js', ['--check'], 1, 'duplicate AI rule');
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,a6api.com,🤖 AI"', '"DOMAIN-SUFFIX,a6api.vip,DIRECT"'));
      await check(ws, 'sync-ai-rules.js', ['--check'], 1, 'conflicting AI rule policies');

      // Direct mutations of rules/ai-rules.json must still trip independent security/policy redlines.
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,grokipedia.com,🤖 AI"', '"DOMAIN-SUFFIX,grokipedia.com,🤖 AI",\n        "DOMAIN-SUFFIX,featureassets.org,🤖 AI"'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'must not globally force shared SaaS through AI');
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,grokipedia.com,🤖 AI"', '"DOMAIN-SUFFIX,grokipedia.com,🤖 AI",\n        "DOMAIN,featureassets.org,🤖 AI"'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'must not globally force shared SaaS through AI');
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,grokipedia.com,🤖 AI"', '"DOMAIN-SUFFIX,grokipedia.com,🤖 AI",\n        "DOMAIN-SUFFIX,stripe.com,🤖 AI"'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'must not globally force shared SaaS through AI');
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,gemini.google,🤖 AI"', '"DOMAIN-SUFFIX,gemini.google,🤖 AI",\n        "DOMAIN-SUFFIX,googleusercontent.com,🤖 AI"'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'shared Google host must not be globally routed to AI');
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,gemini.google,🤖 AI"', '"DOMAIN-SUFFIX,gemini.google,🤖 AI",\n        "DOMAIN-WILDCARD,*.gstatic.com,🤖 AI"'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'shared Google host must not be globally routed to AI');
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,canva-apps.cn,DIRECT"', '"DOMAIN-SUFFIX,canva-apps.cn,🤖 AI"'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'must keep .cn DIRECT and global AI');
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,canvastatus.com,🤖 AI"', '"DOMAIN-SUFFIX,canvastatus.com,🤖 AI",\n        "DOMAIN-SUFFIX,canva-attacker.evil.com,🤖 AI"'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'must only contain Canva-owned suffixes');
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, '"DOMAIN-SUFFIX,a6api.com,🤖 AI"', '"DOMAIN-SUFFIX,a6api.com,🤖 AI",\n        "DOMAIN-SUFFIX,extra-relay.example,🤖 AI"'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'personal AI relay rule set');
      ws.write('rules/ai-rules.json', mutate(label, 'rules/ai-rules.json', aiRules, ',\n        "DOMAIN-SUFFIX,hf.space,🤖 AI"', ''));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Hugging Face AI platform anchor missing');
    } finally {
      fs.rmSync(ws.temp, { recursive: true, force: true });
    }
  }

  // Shard 3: Shadowrocket, Adult.list, YouTube/Siri LLM modules, and WestData local contract mutations.
  async function runShadowrocketAndYoutubeMutations() {
    const ws = createWorkspace(fixtures, contentsByFile, eol);
    try {
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, '# ===== 开发工具 =====\n', 'RULE-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/OpenAI_Voice.list,🤖 AI\n\n# ===== 开发工具 =====\n'));
      await check(ws, 'check-shadowrocket-routing.js', [], 1, 'removed OpenAI_Voice.list must be absent');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,grok.me,🤖 AI\n', ''));
      await check(ws, 'sync-ai-rules.js', ['--check'], 1, 'Shadowrocket_Routing.conf');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, '# >>> BEGIN AI RULES (generated from rules/ai-rules.json; run `node scripts/sync-ai-rules.js`) >>>\n', ''));
      await check(ws, 'sync-ai-rules.js', ['--check'], 1, 'missing AI rules begin marker');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, '# ===== NSFW =====\n', 'RULE-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Custom.list,🚀 默认代理\n\n# ===== NSFW =====\n'));
      await check(ws, 'check-shadowrocket-routing.js', [], 1, 'removed Custom.list must be absent');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, '[Rule]\n', '[Rule]\nRULE-SET,https://example.invalid/Advertising.list,DIRECT\n'));
      await check(ws, 'check-shadowrocket-routing.js', [], 1, 'legacy Advertising routing rule must be absent');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, '[Proxy Group]\n', '[Proxy Group]\n🛑 广告拦截 = select,REJECT,DIRECT,select=0\n'));
      await check(ws, 'check-shadowrocket-routing.js', [], 1, 'proxy group display order');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,claudeusercontent.com,🤖 AI\n', ''));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Claude rules');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,claude.ai,🤖 AI', 'DOMAIN-SUFFIX,claude.ai,DIRECT'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Claude rules');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,aistudio.google.com,🤖 AI\n', ''));
      await check(ws, 'check-routing-hardening.js', [], 1, 'missing Gemini/Google AI rule');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, '# Gemini / Google AI\n', '# Gemini / Google AI\nDOMAIN-SUFFIX,www.googleapis.com,🤖 AI\n'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'shared Google host must not be globally routed to AI');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, '# Gemini / Google AI\n', '# Gemini / Google AI\nDOMAIN-SUFFIX,jnn-pa.googleapis.com,🤖 AI\n'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'shared Google host must not be globally routed to AI');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, '# Gemini / Google AI\n', '# Gemini / Google AI\nDOMAIN-SUFFIX,waa-pa.clients6.google.com,🤖 AI\n'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'shared Google host must not be globally routed to AI');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI\n', 'DOMAIN-WILDCARD,*-aiplatform.googleapis.com,🤖 AI\nDOMAIN-KEYWORD,-aiplatform.googleapis.com,🤖 AI\n'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'unanchored DOMAIN-KEYWORD');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,grokipedia.com,🤖 AI\n', 'DOMAIN-SUFFIX,grokipedia.com,🤖 AI\nDOMAIN-SUFFIX,featureassets.org,🤖 AI\n'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'must not globally force shared SaaS through AI');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,canva.cn,DIRECT', 'DOMAIN-SUFFIX,canva.cn,🤖 AI'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Canva dedicated-domain rules must match exact DIRECT/AI list');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,a6api.vip,🤖 AI\n', ''));
      await Promise.all([
        check(ws, 'check-dual-client.js', [], 1, 'AI manual rules drift between clients'),
        check(ws, 'check-routing-hardening.js', [], 1, 'personal AI relay rule')
      ]);
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,a6api.vip,🤖 AI\n', '# DOMAIN-SUFFIX,a6api.vip,🤖 AI\n'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'personal AI relay rule');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, '[Proxy Group]\n', '[Proxy Group]\n📺 Apple TV = select,🚀 默认代理,select=0\n'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Shadowrocket removed Apple TV group must stay absent');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-apple.list,🍎 Apple\n', 'RULE-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/AppleTV.list,🍎 Apple\nDOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-apple.list,🍎 Apple\n'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Shadowrocket legacy AppleTV routing must stay absent');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-apple-tvplus.list,🎬 流媒体\n', 'DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-apple-tvplus.list,🍎 Apple\n'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Shadowrocket AppleTV must route to streaming');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-apple-tvplus.list,🎬 流媒体\n', '').replace('DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-apple.list,🍎 Apple\n', 'DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-apple.list,🍎 Apple\nDOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-apple-tvplus.list,🎬 流媒体\n'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Shadowrocket AppleTV streaming rule must precede Apple');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,supabase.com,💻 开发工具\n', 'DOMAIN-SUFFIX,supabase.com,🤖 AI\n'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Shadowrocket must not route supabase.com through AI');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,supabase.in,💻 开发工具\n', 'DOMAIN-SUFFIX,supabase.in,🤖 AI\n'));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Shadowrocket must not route supabase.in through AI');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,exa.ai,🤖 AI\n', ''));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Exa/Tavily/Jina AI search rule');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,jina.ai,🤖 AI\n', ''));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Exa/Tavily/Jina AI search rule');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,huggingface.co,🤖 AI\n', ''));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Hugging Face AI platform rule');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,canvastatus.com,🤖 AI\n', ''));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Canva dedicated-domain rules');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,githubcopilot.com,🤖 AI\n', ''));
      await check(ws, 'check-routing-hardening.js', [], 1, 'GitHub Copilot rules');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,copilot.microsoft.com,🤖 AI\n', ''));
      await check(ws, 'check-routing-hardening.js', [], 1, 'GitHub Copilot rules');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,cursor.com,🤖 AI\n', ''));
      await check(ws, 'check-routing-hardening.js', [], 1, 'other-ai');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'RULE-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Adult.list,🔞 NSFW\n', ''));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 1, 'Adult.list routing rule missing'),
        check(ws, 'check-dual-client.js', [], 1, 'Shadowrocket Adult rule missing')
      ]);
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, '🐟 漏网之鱼 = select,🚀 默认代理,DIRECT,', '🐟 漏网之鱼 = select,🚀 默认代理,'));
      await check(ws, 'check-shadowrocket-routing.js', [], 1, 'fallback group must include DIRECT');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-WILDCARD,*,🐟 漏网之鱼\n', ''));
      await check(ws, 'check-shadowrocket-routing.js', [], 1, 'explicit terminal rules');
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-tiktok.list,📱 社交媒体\n', ''));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 1, 'missing required rule'),
        check(ws, 'check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift')
      ]);
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-netflix.list,🎬 流媒体\n', ''));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 1, 'missing required rule'),
        check(ws, 'check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift')
      ]);
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-disney.list,🎬 流媒体\n', ''));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 1, 'missing required rule'),
        check(ws, 'check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift')
      ]);
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-primevideo.list,🎬 流媒体\n', ''));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 1, 'missing required rule'),
        check(ws, 'check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift')
      ]);
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,aiv-delivery.net,🎬 流媒体\n', ''));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 1, 'missing required rule'),
        check(ws, 'check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift')
      ]);
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,shanghaidisneyresort.com,DIRECT\n', '').replace('DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-disney.list,🎬 流媒体\n', 'DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-disney.list,🎬 流媒体\nDOMAIN-SUFFIX,shanghaidisneyresort.com,DIRECT\n'));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 1, 'rule order regression'),
        check(ws, 'check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift')
      ]);
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, '🎬 流媒体 = select,🇸🇬 新加坡,🇭🇰 香港,', '🎬 流媒体 = select,🚀 默认代理,🇭🇰 香港,'));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 1, '🎬 流媒体 default changed'),
        check(ws, 'check-dual-client.js', [], 1, 'proxy group drift between clients: 🎬 流媒体')
      ]);
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,docker.io,💻 开发工具\n', ''));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 1, 'missing required rule'),
        check(ws, 'check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift')
      ]);
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,bytedance.com,DIRECT\n', '').replace('DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-tiktok.list,📱 社交媒体\n', 'DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-tiktok.list,📱 社交媒体\nDOMAIN-SUFFIX,bytedance.com,DIRECT\n'));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 1, 'rule order regression'),
        check(ws, 'check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift')
      ]);
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,snssdk.com,DIRECT\n', '').replace('DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-tiktok.list,📱 社交媒体\n', 'DOMAIN-SET,https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/rules/shadowrocket/geosite-tiktok.list,📱 社交媒体\nDOMAIN-SUFFIX,snssdk.com,DIRECT\n'));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 1, 'rule order regression'),
        check(ws, 'check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift')
      ]);
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,fbcdn.net,📱 社交媒体\n', ''));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 1, 'missing required rule'),
        check(ws, 'check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift')
      ]);
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, 'DOMAIN-SUFFIX,facebook.com,📱 社交媒体\n', ''));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 1, 'missing required rule'),
        check(ws, 'check-dual-client.js', [], 1, 'Shadowrocket non-AI rule sequence drift')
      ]);
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, '📱 社交媒体 = select,🇸🇬 新加坡,🇭🇰 香港,', '📱 社交媒体 = select,🚀 默认代理,🇭🇰 香港,'));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 1, '📱 社交媒体 default changed'),
        check(ws, 'check-dual-client.js', [], 1, 'proxy group drift between clients: 📱 社交媒体')
      ]);
      const pool = '👆 手动选择 = select,';
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, pool, pool + 'missing-policy,'));
      await check(ws, 'check-shadowrocket-routing.js', [], 1, 'missing policy');
      // Comment containing [Rule] must not hijack anchored section() parsing (L3).
      ws.write('Shadowrocket_Routing.conf', mutate(label, 'Shadowrocket_Routing.conf', routing, '[General]\n', '# note mentioning [Rule] in comment\n[General]\n'));
      await Promise.all([
        check(ws, 'check-shadowrocket-routing.js', [], 0),
        check(ws, 'check-dual-client.js', [], 0),
        check(ws, 'check-routing-hardening.js', [], 0)
      ]);
      ws.write('Shadowrocket_Routing.conf', routing);

      // Converted Shadowrocket rule files negative checks
      const geositeNetflix = ws.read('rules/shadowrocket/geosite-netflix.list');
      ws.write('rules/shadowrocket/geosite-netflix.list', geositeNetflix + '+.netflix.com\n');
      await check(ws, 'sync-shadowrocket-rules.js', ['--validate-local'], 1, 'DOMAIN-SET');
      ws.write('rules/shadowrocket/geosite-netflix.list', geositeNetflix);

      const geoipNetflix = ws.read('rules/shadowrocket/geoip-netflix.list');
      ws.write('rules/shadowrocket/geoip-netflix.list', geoipNetflix + 'IP-CIDR,198.51.100.0/24\n');
      await check(ws, 'sync-shadowrocket-rules.js', ['--validate-local'], 1, 'no-resolve');
      ws.write('rules/shadowrocket/geoip-netflix.list', geoipNetflix);

      // Adult.list negative checks
      ws.write('Adult.list', adult + 'DOMAIN-SUFFIX,jable.tv\n');
      await check(ws, 'check-shadowrocket-routing.js', [], 1, 'duplicate Adult.list entry');
      ws.write('Adult.list', adult + 'INVALID,example.com\n');
      await check(ws, 'check-shadowrocket-routing.js', [], 1, 'unsupported Adult.list rule syntax');
      ws.write('Adult.list', adult + 'DOMAIN-SUFFIX,https://example.com\n');
      await check(ws, 'check-shadowrocket-routing.js', [], 1, 'unsupported Adult.list rule syntax');
      ws.write('Adult.list', adult + 'DOMAIN,www.jable.tv\n');
      await check(ws, 'check-shadowrocket-routing.js', [], 1, 'overlapping/redundant Adult.list entries');
      ws.write('Adult.list', adult + 'DOMAIN-SUFFIX,openai.com\n');
      await check(ws, 'check-shadowrocket-routing.js', [], 1, 'overlapping rule between Adult.list and Shadowrocket_Routing.conf');
      ws.write('Adult.list', adult);

      // YouTube module negative checks
      const youtubeModule = ws.read('YouTube.Enhance.Shadowrocket.sgmodule');
      ws.write('YouTube.Enhance.Shadowrocket.sgmodule', mutate(label, 'YouTube.Enhance.Shadowrocket.sgmodule', youtubeModule, 'youtubei.googleapis.com\n', 'youtubei.googleapis.com, *.beacon.qq.com\n'));
      await check(ws, 'check-youtube-module.js', [], 1, 'unexpected YouTube-only MITM scope');
      for (const hook of ['youtube.response', 'youtube.request.init']) {
        const missingArguments = youtubeModule.split('\n').map(line => line.startsWith(hook + ' = ') ? line.replace(/,argument=.*$/, '') : line).join('\n');
        assert(missingArguments !== youtubeModule, hook + ': fixture anchor missing');
        ws.write('YouTube.Enhance.Shadowrocket.sgmodule', missingArguments);
        await check(ws, 'check-youtube-module.js', [], 1, 'missing arguments: ' + hook);
      }
      ws.write('YouTube.Enhance.Shadowrocket.sgmodule', mutate(label, 'YouTube.Enhance.Shadowrocket.sgmodule', youtubeModule, '"blockShorts":true', '"blockShorts":false'));
      await check(ws, 'check-youtube-module.js', [], 1, 'Shorts blocking must be enabled');
      ws.write('YouTube.Enhance.Shadowrocket.sgmodule', mutate(label, 'YouTube.Enhance.Shadowrocket.sgmodule', youtubeModule, '/Maasea/sgmodule/master/', '/Maasea/sgmodule/0123456789abcdef0123456789abcdef01234567/'));
      await check(ws, 'check-youtube-module.js', [], 1, 'unexpected upstream script');
      ws.write('YouTube.Enhance.Shadowrocket.sgmodule', youtubeModule);

      // Siri LLM module negative checks
      const siriModule = ws.read('Siri.LLM.shadowrocket.sgmodule');
      ws.write('Siri.LLM.shadowrocket.sgmodule', mutate(label, 'Siri.LLM.shadowrocket.sgmodule', siriModule, 'yabuli-sh-prod.oss-cn-shanghai.aliyuncs.com\n', 'yabuli-sh-prod.oss-cn-shanghai.aliyuncs.com, *.example.com\n'));
      await check(ws, 'check-siri-llm-module.js', [], 1, 'unexpected Siri LLM MITM scope');
      ws.write('Siri.LLM.shadowrocket.sgmodule', mutate(label, 'Siri.LLM.shadowrocket.sgmodule', siriModule, 'engine=webview', 'engine=script'));
      await check(ws, 'check-siri-llm-module.js', [], 1, 'missing option engine=webview');
      ws.write('Siri.LLM.shadowrocket.sgmodule', mutate(label, 'Siri.LLM.shadowrocket.sgmodule', siriModule, '/SirilLM/siri-llm/main/dist/SiriLLM.request.js', '/SirilLM/siri-llm/0123456789abcdef0123456789abcdef01234567/dist/SiriLLM.request.js'));
      await check(ws, 'check-siri-llm-module.js', [], 1, 'unexpected upstream script');
      ws.write('Siri.LLM.shadowrocket.sgmodule', mutate(label, 'Siri.LLM.shadowrocket.sgmodule', siriModule, 'SiriLLM.web = type=http-request', 'SiriLLM.web = type=http-response'));
      await check(ws, 'check-siri-llm-module.js', [], 1, 'unexpected hook type: SiriLLM.web');
      ws.write('Siri.LLM.shadowrocket.sgmodule', siriModule + '\n[MITM]\n' + CA_FIELD_NAME + ' = test-only\n');
      await check(ws, 'check-siri-llm-module.js', [], 1, 'must not contain CA material');
      ws.write('Siri.LLM.shadowrocket.sgmodule', siriModule);

      // WestData local contract smoke check
      const basePath = path.join(ws.temp, 'base.conf');
      const base = '[General]\nuse-local-host-item-for-proxy = true\n[Proxy]\n' + ['Hong Kong', 'Taiwan', 'Singapore', 'Japan', 'United States'].map(region => region + ' | Fixture = ss,127.0.0.1,1,password=test-only').join('\n') + '\n[Host]\ncos-ap-beijing.toshiba-asdf.com = cos-ap-beijing.micron-asdf.com\noss-cn-guangzhou.toshiba-asdf.com = oss-cn-guangzhou.micron-asdf.com\noss-cn-shanghai.toshiba-asdf.com = oss-cn-shanghai.micron-asdf.com\n';
      const valid = '^https?://(www.)?g.cn($|/.*) https://www.google.com$2 302\n^https?://(www.)?google.cn($|/.*) https://www.google.com$2 302';
      fs.writeFileSync(basePath, base + '[URL Rewrite]\n' + valid + '\n[MITM]\nenable = true\nhostname = *.google.cn\n');
      await check(ws, 'check-westdata-local.js', [basePath], 0);
    } finally {
      fs.rmSync(ws.temp, { recursive: true, force: true });
    }
  }

  // Shard 4: Clash_Verge_Rev_Script.js mutations.
  async function runClashMutations() {
    const ws = createWorkspace(fixtures, contentsByFile, eol);
    try {
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "    'China': geositeProvider('cn'),", "    OpenAI_Voice: { type: 'http', behavior: 'classical', format: 'text', url: 'https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/OpenAI_Voice.list', path: './rule_providers/OpenAI_Voice.list', interval: 86400, proxy: '🚀 默认代理' },\n    'China': geositeProvider('cn'),"));
      await check(ws, 'check-clash-script.js', [ws.at('Clash_Verge_Rev_Script.js')], 1, 'removed OpenAI_Voice provider must be absent');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "    'DOMAIN-SUFFIX,grok.me,🤖 AI',\n", ''));
      await check(ws, 'sync-ai-rules.js', ['--check'], 1, 'Clash_Verge_Rev_Script.js');
      await check(ws, 'sync-ai-rules.js', [], 0);
      await check(ws, 'sync-ai-rules.js', ['--check'], 0);
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "    'Adult': {", "    'Custom': { type: 'http', behavior: 'classical', format: 'text', url: 'https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Custom.list', path: './rule_providers/Custom.list', interval: 86400, proxy: '🚀 默认代理' },\n    'Adult': {"));
      await check(ws, 'check-clash-script.js', [ws.at('Clash_Verge_Rev_Script.js')], 1, 'removed Custom provider must be absent');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "'DOMAIN,generativelanguage.googleapis.com,🤖 AI',", "'DOMAIN,generativelanguage.googleapis.com,DIRECT',"));
      await check(ws, 'check-routing-hardening.js', [], 1, 'missing Gemini/Google AI rule');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "    if (decodedProxy === 'RULES') return server;\n", ''));
      await check(ws, 'check-routing-hardening.js', [], 1, '不存在的策略');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, '  if (preserved.tunnels) config.tunnels = preserved.tunnels;\n', ''));
      await check(ws, 'check-routing-hardening.js', [], 1, 'tunnel proxy must map to the retained group');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "  delete config['sub-rules'];\n", ''));
      await check(ws, 'check-routing-hardening.js', [], 1, 'orphaned sub-rules must be removed');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, '  if (preserved.ntp !== undefined) config.ntp = preserved.ntp;\n', ''));
      await check(ws, 'check-clash-script.js', [ws.at('Clash_Verge_Rev_Script.js')], 1, 'ntp.dialer-proxy must map to retained group');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "      if (key === 'fake-ip-filter' && isFakeIpRuleMode && Array.isArray(value)) {\n        return [key, value.map(preserveFakeIpFilterRule)];\n      }\n", ''));
      await check(ws, 'check-clash-script.js', [ws.at('Clash_Verge_Rev_Script.js')], 1, 'rule-mode fake-ip-filter RULE-SET must map to retained rule-provider');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "'DOMAIN-SUFFIX,a6api.com,🤖 AI'", "'DOMAIN-SUFFIX,a6api.com,DIRECT'"));
      await check(ws, 'check-dual-client.js', [], 1, 'AI manual rules drift between clients');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, '    allNodesGroup,\n', "    { name: '📺 Apple TV', type: 'select', proxies: ['🚀 默认代理'] },\n    allNodesGroup,\n"));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Clash removed Apple TV group must stay absent');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "'AppleTV': geositeProvider('apple-tvplus'),", "'AppleTV': geositeProvider('appletv'),"));
      await Promise.all([
        check(ws, 'check-clash-script.js', [ws.at('Clash_Verge_Rev_Script.js')], 1, 'AppleTV provider source'),
        check(ws, 'check-dual-client.js', [], 1, 'Clash AppleTV provider source drift')
      ]);
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "    'RULE-SET,AppleTV,🎬 流媒体',", "    'RULE-SET,AppleTV,🍎 Apple',"));
      await Promise.all([
        check(ws, 'check-clash-script.js', [ws.at('Clash_Verge_Rev_Script.js')], 1, 'AppleTV routing rule missing'),
        check(ws, 'check-routing-hardening.js', [], 1, 'Clash AppleTV must route to streaming'),
        check(ws, 'check-dual-client.js', [], 1, 'Clash non-AI rule sequence drift')
      ]);
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "    'RULE-SET,AppleTV,🎬 流媒体',\n", '').replace("    'RULE-SET,Apple,🍎 Apple',\n", "    'RULE-SET,Apple,🍎 Apple',\n    'RULE-SET,AppleTV,🎬 流媒体',\n"));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Clash AppleTV streaming rule must precede Apple');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "'DOMAIN-SUFFIX,supabase.com,💻 开发工具'", "'DOMAIN-SUFFIX,supabase.com,🤖 AI'"));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Clash must not route supabase.com through AI');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "'DOMAIN-SUFFIX,supabase.co,💻 开发工具'", "'DOMAIN-SUFFIX,supabase.co,🤖 AI'"));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Clash must not route supabase.co through AI');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "'DOMAIN-SUFFIX,canva.com,🤖 AI'", "'DOMAIN-SUFFIX,canva.com,DIRECT'"));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Canva dedicated-domain rules');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "    'RULE-SET,Adult,🔞 NSFW,no-resolve',\n", ''));
      await check(ws, 'check-dual-client.js', [], 1, 'Clash Adult rule missing');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, 'url: `${metaRules}/geo/geosite/${name}.mrs`', 'url: `${metaRules}/geo/geosite/${name}.txt`'));
      await Promise.all([
        check(ws, 'check-clash-script.js', [ws.at('Clash_Verge_Rev_Script.js')], 1, 'Lan geosite URL'),
        check(ws, 'check-dual-client.js', [], 1, 'Clash Lan provider source drift')
      ]);
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "    'RULE-SET,Telegram_IP,✈️ Telegram,no-resolve',", "    'RULE-SET,Telegram_IP,✈️ Telegram',"));
      await Promise.all([
        check(ws, 'check-clash-script.js', [ws.at('Clash_Verge_Rev_Script.js')], 1, 'Clash geoip/classical RULE-SET must use no-resolve'),
        check(ws, 'check-dual-client.js', [], 1, 'Clash non-AI rule sequence drift')
      ]);
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "    'RULE-SET,China_IP,DIRECT,no-resolve',\n", ''));
      await check(ws, 'check-clash-script.js', [ws.at('Clash_Verge_Rev_Script.js')], 1, 'GitHub/YouTube/Streaming/Google/Adult/China order');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "    'China': geositeProvider('cn'),", "    Advertising: geositeProvider('category-ads-all'),\n    'China': geositeProvider('cn'),"));
      await check(ws, 'check-clash-script.js', [ws.at('Clash_Verge_Rev_Script.js')], 1, 'legacy Advertising providers must be absent');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "    'DOMAIN-SUFFIX,anthropic.com,🤖 AI',", ''));
      await check(ws, 'check-routing-hardening.js', [], 1, 'Claude rules');
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "'Netflix': geositeProvider('netflix'),", "'Netflix': geoipProvider('netflix'),"));
      await Promise.all([
        check(ws, 'check-clash-script.js', [ws.at('Clash_Verge_Rev_Script.js')], 1, 'Netflix provider behavior'),
        check(ws, 'check-dual-client.js', [], 1, 'Clash Netflix provider behavior drift')
      ]);
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "'Disney': geositeProvider('disney'),", "'Disney': geoipProvider('disney'),"));
      await Promise.all([
        check(ws, 'check-clash-script.js', [ws.at('Clash_Verge_Rev_Script.js')], 1, 'Disney provider behavior'),
        check(ws, 'check-dual-client.js', [], 1, 'Clash Disney provider behavior drift')
      ]);
      ws.write('Clash_Verge_Rev_Script.js', mutate(label, 'Clash_Verge_Rev_Script.js', clash, "    'RULE-SET,Netflix,🎬 流媒体',", "    'RULE-SET,Netflix,🎬 流媒体,no-resolve',"));
      await Promise.all([
        check(ws, 'check-clash-script.js', [ws.at('Clash_Verge_Rev_Script.js')], 1, 'Netflix routing rule missing'),
        check(ws, 'check-dual-client.js', [], 1, 'Clash non-AI rule sequence drift')
      ]);
    } finally {
      fs.rmSync(ws.temp, { recursive: true, force: true });
    }
  }

  // Shard 5: Version metadata, CI workflow, and sensitive-data scanner mutations.
  async function runVersionAndSensitiveMutations() {
    const ws = createWorkspace(fixtures, contentsByFile, eol);
    try {
      ws.write('config.json', mutatePattern(label, 'config.json', projectConfig, /"scriptVersion": "v\d+\.\d+\.\d+"/, '"scriptVersion": "v9.9.9"'));
      await Promise.all([
        check(ws, 'sync-version.js', ['--check'], 1, 'version metadata out of sync'),
        check(ws, 'check-version.js', [], 1, 'version mismatch')
      ]);
      await check(ws, 'sync-version.js', [], 0);
      assert(ws.read('package.json').includes('"version": "9.9.9"'), label + ': version sync did not update package.json');
      assert(ws.read('Clash_Verge_Rev_Script.js').includes("const scriptVersion = 'v9.9.9';"), label + ': version sync did not update Clash runtime');
      ws.write('config.json', projectConfig);
      await check(ws, 'sync-version.js', [], 0);
      await Promise.all([
        check(ws, 'sync-version.js', ['--check'], 0),
        check(ws, 'check-version.js', [], 0)
      ]);

      ws.write('.github/workflows/check-config.yml', mutate(label, '.github/workflows/check-config.yml', ciWorkflow, 'windows-latest', 'macos-latest'));
      await check(ws, 'check-version.js', [], 1, 'Windows runner');
      ws.write('.github/workflows/check-config.yml', ciWorkflow);

      ws.write('README.md', mutatePattern(label, 'README.md', readme, /内部版本为 `v\d+\.\d+\.\d+`/, '内部版本为 `v9.9.9`'));
      await check(ws, 'check-version.js', [], 1, 'version mismatch');
      ws.write('README.md', mutatePattern(label, 'README.md', readme, /Shadowrocket 客户端：上游最新版为 `\d+\.\d+\.\d+`/, 'Shadowrocket 客户端：上游最新版为 `0.0.1`'));
      await check(ws, 'check-version.js', [], 1, 'Shadowrocket baseline mismatch');
      ws.write('README.md', readme);
      ws.write('README.md', readme.replace(/Mihomo `v\d+\.\d+\.\d+`/, 'Mihomo `v0.0.1`'));
      await check(ws, 'check-version.js', [], 1, 'Mihomo baseline mismatch');
      ws.write('README.md', readme);
      ws.write('DEVELOPMENT.md', development.replace('Node.js >= ', 'Node.js >= 19.0.0 # '));
      await check(ws, 'check-version.js', [], 1, 'Node.js baseline mismatch');
      ws.write('DEVELOPMENT.md', development);

      ws.write('CHANGELOG.md', mutatePattern(label, 'CHANGELOG.md', changelog, /内部版本(?:升至|为) `v\d+\.\d+\.\d+`/, '内部版本为 `v9.9.9`'));
      await check(ws, 'check-version.js', [], 1, 'version mismatch');
      ws.write('CHANGELOG.md', changelog);

      ws.write('Clash_Verge_Rev_Script.js', mutatePattern(label, 'Clash_Verge_Rev_Script.js', clash, /const scriptVersion = 'v\d+\.\d+\.\d+';/, "const scriptVersion = 'v9.9.9';"));
      await check(ws, 'check-version.js', [], 1, 'version mismatch');
      ws.write('Clash_Verge_Rev_Script.js', clash);

      execFileSync('git', ['init', '-q', ws.temp], { stdio: ['ignore', 'pipe', 'pipe'] });
      const candidate = path.join(ws.temp, 'candidate.sgmodule');
      fs.writeFileSync(candidate, '[MITM]\n' + CA_FIELD_NAME + ' = test-only\n');
      execFileSync('git', ['-C', ws.temp, 'add', 'candidate.sgmodule', 'scripts/check-sensitive-data.js'], { stdio: ['ignore', 'pipe', 'pipe'] });
      await check(ws, 'check-sensitive-data.js', [], 1, 'MITM CA material');

      // Build synthetic credentials in pieces so this test source contains no credential.
      const assignment = 'password' + '=';
      const synthetic = 'synthetic-review-' + 'secret';
      for (const suffix of ['', ' # <note>', ' # placeholder', ' # test-only', ' # example.invalid']) {
        fs.writeFileSync(candidate, assignment + synthetic + suffix + '\n');
        await check(ws, 'check-sensitive-data.js', [], 1, 'credential assignment');
      }
      fs.writeFileSync(candidate, assignment + 'test-only, ' + assignment + synthetic + '\n');
      await check(ws, 'check-sensitive-data.js', [], 1, 'credential assignment');
      const syntheticToken = 'ghp_' + 'A'.repeat(24);
      fs.writeFileSync(candidate, syntheticToken + ' # placeholder\n');
      await check(ws, 'check-sensitive-data.js', [], 1, 'GitHub token');
      const syntheticGoogleKey = 'AIza' + 'A'.repeat(35);
      fs.writeFileSync(candidate, syntheticGoogleKey + '\n');
      await check(ws, 'check-sensitive-data.js', [], 1, 'Google API key');
      const syntheticJwt = 'eyJhbGciOiJIUzI1NiJ9.' + 'eyJzdWIiOiJ0ZXN0In0.' + 'ABCDEFGHIJ1234567890';
      fs.writeFileSync(candidate, syntheticJwt + '\n');
      await check(ws, 'check-sensitive-data.js', [], 1, 'JWT token');
      const syntheticUuid = '11111111-' + '2222-4333-' + '8444-555555555555';
      fs.writeFileSync(candidate, syntheticUuid + '\n');
      await check(ws, 'check-sensitive-data.js', [], 1, 'UUID credential');
      // Bare UUID in generated geosite list must still be flagged (only pure domain lines are exempted).
      const geositeNetflix = ws.read('rules/shadowrocket/geosite-netflix.list');
      ws.write('rules/shadowrocket/geosite-netflix.list', geositeNetflix + syntheticUuid + '\n');
      await check(ws, 'check-sensitive-data.js', [], 1, 'UUID credential');
      ws.write('rules/shadowrocket/geosite-netflix.list', geositeNetflix);
      // Empty CA field must not skip scanning tokens on the same line (M7).
      fs.writeFileSync(candidate, 'ca-passphrase = "" # ' + syntheticToken + '\n');
      await check(ws, 'check-sensitive-data.js', [], 1, 'GitHub token');
      // Modern proxy URI must be detected (M7).
      fs.writeFileSync(candidate, 'any' + 'tls://synthetic@198.51.100.1:443\n');
      await check(ws, 'check-sensitive-data.js', [], 1, 'proxy URI');
      fs.writeFileSync(candidate, assignment + 'test-only\n' + assignment + 'placeholder\n' + assignment + 'YOUR_PASSWORD\n');
      // Untracked non-ignored files with secrets must also be caught before git add (M7).
      const untrackedLeak = path.join(ws.temp, 'untracked-leak.txt');
      fs.writeFileSync(untrackedLeak, syntheticToken + '\n');
      await check(ws, 'check-sensitive-data.js', [], 1, 'GitHub token');
      fs.rmSync(untrackedLeak);
      const p12Leak = path.join(ws.temp, 'cert.p12');
      fs.writeFileSync(p12Leak, Buffer.from([0x30, 0x82, 0x01, 0x00]));
      execFileSync('git', ['-C', ws.temp, 'add', '-f', 'cert.p12'], { stdio: ['ignore', 'pipe', 'pipe'] });
      await check(ws, 'check-sensitive-data.js', [], 1, 'binary key/CA container');
      execFileSync('git', ['-C', ws.temp, 'rm', '--cached', '--force', 'cert.p12'], { stdio: ['ignore', 'pipe', 'pipe'] });
      fs.rmSync(p12Leak);
      const largeLeak = path.join(ws.temp, 'large-leak.txt');
      fs.writeFileSync(largeLeak, syntheticToken + '\n' + 'x'.repeat(4 * 1024 * 1024));
      await check(ws, 'check-sensitive-data.js', [], 1, 'GitHub token');
      fs.rmSync(largeLeak);
      fs.writeFileSync(candidate, Buffer.from(assignment + synthetic + '\n', 'utf16le'));
      await check(ws, 'check-sensitive-data.js', [], 1, 'credential assignment');
      const tokenKey = 'to' + 'ken';
      fs.writeFileSync(candidate, '{"'+tokenKey+'":"' + synthetic + '"}\n');
      await check(ws, 'check-sensitive-data.js', [], 1, 'credential assignment');
      const caP12Field = 'ca-' + 'p12';
      fs.writeFileSync(candidate, caP12Field + ': ' + synthetic + '\n');
      await check(ws, 'check-sensitive-data.js', [], 1, 'MITM CA material');
      fs.writeFileSync(candidate, 'hy' + '2://synthetic@198.51.100.1:443\n');
      await check(ws, 'check-sensitive-data.js', [], 1, 'proxy URI');
      fs.writeFileSync(candidate, '-----BEGIN ' + 'ENCRYPTED PRIVATE KEY-----\nAAAA\n');
      await check(ws, 'check-sensitive-data.js', [], 1, 'private key');
      const scannerText = ws.read('scripts/check-sensitive-data.js');
      ws.write('scripts/check-sensitive-data.js', scannerText + '\n// ' + syntheticToken + '\n');
      await check(ws, 'check-sensitive-data.js', [], 1, 'GitHub token');
      ws.write('scripts/check-sensitive-data.js', scannerText);
      fs.writeFileSync(candidate, assignment + 'test-only\n' + assignment + 'placeholder\n' + assignment + 'YOUR_PASSWORD\n');
      await check(ws, 'check-sensitive-data.js', [], 0);
    } finally {
      fs.rmSync(ws.temp, { recursive: true, force: true });
    }
  }

  await Promise.all([
    runBaselineAndSyntax(),
    runSourceSyncMutations(),
    runShadowrocketAndYoutubeMutations(),
    runClashMutations(),
    runVersionAndSensitiveMutations()
  ]);

  logger.success(`validator regressions cover tracked and non-ignored checkers, EOL syntax, hardening and M4 guards (${label})`);
}

async function main() {
  const mode = process.argv[2];
  const semaphore = createSemaphore(Math.min(8, Math.max(4, os.cpus().length)));
  if (mode === '--lf') {
    await runSuite('\n', semaphore);
    return;
  }
  if (mode === '--crlf') {
    await runSuite('\r\n', semaphore);
    return;
  }
  if (mode) throw new Error('unknown argument: ' + mode);
  await Promise.all([runSuite('\n', semaphore), runSuite('\r\n', semaphore)]);
  logger.success('validator regressions hold under both LF and CRLF checkouts');
}

main().catch(error => {
  logger.error('FAIL: ' + error.message);
  process.exit(1);
});
