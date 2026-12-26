// Isolated synthetic configurations; never reads a private subscription or dials real nodes.
const Logger = require('./lib/logger');
const logger = new Logger('[mihomo-runtime]');
Logger.installProcessHandlers(logger, 'FAIL');

const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const dgram = require('dgram');
const { spawn, spawnSync } = require('child_process');
const { once } = require('events');
const { loadClashScript } = require('./lib/clash-sandbox');

const binary = process.argv[2];
if (!binary) throw new Error('usage: node check-mihomo-runtime.js /path/to/mihomo');
const { context: ctx } = loadClashScript({ console: { log() {}, warn() {}, error() {} } });
const assert = (ok, message) => { if (!ok) throw new Error(message); };
async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

const root = path.resolve(__dirname, '..');
const localListFiles = {
  Adult: path.join(root, 'Adult.list')
};

async function startTagSink(tag) {
  const server = net.createServer(socket => {
    let buffer = '';
    const respond = () => {
      const body = tag;
      socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
    };
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8');
      if (!buffer.includes('\r\n\r\n')) return;
      if (buffer.startsWith('CONNECT ')) {
        const end = buffer.indexOf('\r\n\r\n') + 4;
        buffer = buffer.slice(end);
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (buffer.includes('\r\n\r\n')) respond();
      } else {
        respond();
      }
    });
    socket.on('error', () => {});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, port: server.address().port };
}

function sendProxyRequest(proxyPort, targetUrl, hostHeader) {
  return new Promise((resolve, reject) => {
    let raw = '';
    const socket = net.connect(proxyPort, '127.0.0.1', () => {
      socket.write(`GET ${targetUrl} HTTP/1.1\r\nHost: ${hostHeader}\r\nConnection: close\r\n\r\n`);
    });
    socket.setTimeout(3000, () => {
      socket.destroy();
      reject(new Error('proxy routing request timed out for ' + hostHeader));
    });
    socket.on('data', chunk => { raw += chunk.toString('utf8'); });
    socket.on('error', reject);
    socket.on('close', () => {
      const sep = raw.indexOf('\r\n\r\n');
      resolve(sep === -1 ? raw.trim() : raw.slice(sep + 4).trim());
    });
  });
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mihomo-audit-'));
  const dns = dgram.createSocket('udp4');
  let queries = 0;
  dns.on('message', () => { queries++; });
  dns.bind(0, '127.0.0.1');
  await once(dns, 'listening');
  let child;
  let routeChild;
  const sinks = [];
  let logs = '';
  try {
    const listenerPort = await freePort();
    const fixtureNode = { name: 'Hong Kong | Dependency', type: 'ss', server: '127.0.0.1', port: 1, cipher: 'aes-128-gcm', password: 'test-only' };
    const dependencyInput = {
      mode: 'rule',
      proxies: [{ ...fixtureNode, 'dialer-proxy': '🚀 默认代理' }],
      'proxy-groups': [
        { name: '🚀 默认代理', type: 'select', proxies: ['Transport'] },
        { name: 'Transport', type: 'select', proxies: ['DIRECT'] },
        { name: 'DnsExit', type: 'select', proxies: ['DIRECT'] }
      ],
      'proxy-providers': { Fixture: { type: 'inline', payload: [{ ...fixtureNode, name: 'Singapore | Provider', 'dialer-proxy': 'Transport' }], override: { 'dialer-proxy': 'Transport' } } },
      sniffer: {
        enable: true,
        'force-domain': ['rule-set:SubscriptionDomain'],
        'skip-domain': ['rule-set:SubscriptionDomain'],
        'skip-src-address': ['rule-set:RouteCIDR'],
        'skip-dst-address': ['rule-set:ExcludeCIDR']
      },
      tun: {
        enable: false,
        'route-address-set': ['RouteCIDR'],
        'route-exclude-address-set': ['ExcludeCIDR']
      },
      dns: {
        enable: true,
        nameserver: ['1.1.1.1', 'https://dns.google/dns-query#DnsExit&h3=true', 'https://dns.google/dns-query#RULES'],
        'nameserver-policy': {
          'rule-set:China,SubscriptionDomain': ['1.1.1.1', 'https://dns.google/dns-query#Transport'],
          'example.com,rule-set:SubscriptionDomain': 'https://dns.google/dns-query#DnsExit'
        },
        'fake-ip-filter': ['rule-set:SubscriptionDomain']
      },
      // Mihomo resolves ntp dialer-proxy, listeners, tunnel exits and sub-rules at load time; the script must keep them loadable.
      ntp: { enable: true, server: 'time.apple.com', port: 123, 'dialer-proxy': 'Transport' },
      listeners: [{ name: 'audit-socks', type: 'socks', port: listenerPort, proxy: 'Transport' }],
      tunnels: [{ network: ['tcp'], address: '127.0.0.1:1', target: 'audit.invalid:80', proxy: 'Transport' }],
      'sub-rules': { Orphan: ['MATCH,DnsExit'] },
      'rule-providers': {
        China: { type: 'inline', behavior: 'domain', payload: ['+.fixture.invalid'] },
        SubscriptionDomain: { type: 'inline', behavior: 'domain', payload: ['+.subscription.invalid'] },
        RouteCIDR: { type: 'inline', behavior: 'ipcidr', payload: ['198.51.100.0/24'] },
        ExcludeCIDR: { type: 'inline', behavior: 'ipcidr', payload: ['203.0.113.0/24'] }
      },
      rules: ['MATCH,REJECT']
    };
    const dependencyOutput = ctx.main(JSON.parse(JSON.stringify(dependencyInput)));
    const stageLocalLists = baseDir => {
      const targetDir = path.join(baseDir, 'rule_providers');
      fs.mkdirSync(targetDir, { recursive: true });
      for (const srcPath of Object.values(localListFiles)) {
        fs.copyFileSync(srcPath, path.join(targetDir, path.basename(srcPath)));
      }
    };
    stageLocalLists(dir);
    const offlineProviders = config => {
      for (const [name, provider] of Object.entries(config['rule-providers'])) {
        if (provider.type === 'inline') continue;
        if (localListFiles[name]) {
          config['rule-providers'][name] = {
            type: 'file', behavior: provider.behavior, format: provider.format, path: provider.path
          };
          continue;
        }
        config['rule-providers'][name] = {
          type: 'inline', behavior: provider.behavior,
          payload: provider.behavior === 'domain'
            ? ['+.audit.invalid']
            : (provider.behavior === 'ipcidr' ? ['198.51.100.0/24'] : ['DOMAIN-SUFFIX,audit.invalid'])
        };
      }
    };
    // Mount real repository text rule-sets directly via file providers inside Mihomo's home dir (SAFE_PATHS).
    offlineProviders(dependencyOutput);
    const ruleModeInput = {
      mode: 'rule',
      proxies: [fixtureNode],
      'proxy-groups': [{ name: 'NtpExit', type: 'select', proxies: ['DIRECT'] }],
      ntp: { enable: true, server: 'time.apple.com', port: 123, 'dialer-proxy': 'NtpExit' },
      dns: {
        enable: true,
        'enhanced-mode': 'fake-ip',
        'fake-ip-filter-mode': 'rule',
        nameserver: ['1.1.1.1'],
        'fake-ip-filter': ['RULE-SET,RuleModeDomain,real-ip', 'MATCH,fake-ip']
      },
      'rule-providers': {
        RuleModeDomain: { type: 'inline', behavior: 'domain', payload: ['+.rulemode.invalid'] }
      },
      rules: ['MATCH,REJECT']
    };
    const ruleModeOutput = ctx.main(JSON.parse(JSON.stringify(ruleModeInput)));
    offlineProviders(ruleModeOutput);
    for (const [label, input] of [
      ['before', dependencyInput],
      ['after', dependencyOutput],
      ['rule-mode-before', ruleModeInput],
      ['rule-mode-after', ruleModeOutput]
    ]) {
      const fixturePath = path.join(dir, 'dependencies-' + label + '.json');
      fs.writeFileSync(fixturePath, JSON.stringify(input));
      const checked = spawnSync(binary, ['-t', '-d', dir, '-f', fixturePath], { encoding: 'utf8', timeout: 10000 });
      assert(checked.status === 0, 'Mihomo subscription dependency validation failed (' + label + '):\n' + checked.stdout + checked.stderr);
    }
    logger.success('Mihomo loads preserved dialer/provider/ntp/tunnel/sniffer/tun dependencies, DNS RULES tag, rule-mode fake-ip-filter, DNS rule-set dependencies and local text rule files');
    const apiPort = await freePort();
    const proxyPort = await freePort();
    const output = ctx.main({ 'proxy-providers': { Test: { type: 'inline', payload: [
      { name: 'unmatched-test-node', type: 'ss', server: '127.0.0.1', port: 1, cipher: 'aes-128-gcm', password: 'test-only' }
    ] } } });
    // Inject IP-CIDR into every ipcidr/classical provider before the terminal fallback.
    // so any missing no-resolve on LAN_IP/Telegram_IP/Twitter_IP/Netflix_IP/Google_IP/Adult/China_IP triggers DNS.
    for (const [name, provider] of Object.entries(output['rule-providers'])) {
      output['rule-providers'][name] = {
        type: 'inline',
        behavior: provider.behavior,
        payload: provider.behavior === 'domain'
          ? ['+.audit.invalid']
          : (provider.behavior === 'ipcidr' ? ['10.0.0.0/8'] : ['IP-CIDR,10.0.0.0/8'])
      };
    }
    output.rules = [...output.rules.filter(rule => !rule.startsWith('MATCH,')), 'MATCH,REJECT'];
    output.dns = { enable: true, 'enhanced-mode': 'redir-host', nameserver: ['udp://127.0.0.1:' + dns.address().port] };
    output['external-controller'] = '127.0.0.1:' + apiPort;
    output['mixed-port'] = proxyPort;
    output['allow-lan'] = false;
    const config = path.join(dir, 'config.json');
    fs.writeFileSync(config, JSON.stringify(output));
    child = spawn(binary, ['-d', dir, '-f', config], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', data => { logs += data; });
    child.stderr.on('data', data => { logs += data; });
    let groups;
    for (let attempt = 0; attempt < 50; attempt++) {
      if (child.exitCode !== null) throw new Error('Mihomo stopped before API readiness');
      try {
        const response = await fetch('http://127.0.0.1:' + apiPort + '/proxies', { signal: AbortSignal.timeout(300) });
        if (response.ok) { groups = (await response.json()).proxies; break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert(groups, 'Mihomo API did not become ready');
    for (const name of ['👆 手动选择', '🇭🇰 香港', '🏝️ 台湾', '🇸🇬 新加坡', '🇯🇵 日本', '🇺🇸 美国']) {
      assert(groups[name].now === 'REJECT' && JSON.stringify(groups[name].all) === '["REJECT"]', 'empty filtered group is not blocked: ' + name);
    }
    // Domain-only HTTP proxy traffic must traverse all pre-terminal rules and reach REJECT without querying DNS.
    await new Promise((resolve, reject) => {
      const socket = net.connect(proxyPort, '127.0.0.1', () => socket.write('GET http://audit.example.invalid/ HTTP/1.1\r\nHost: audit.example.invalid\r\nConnection: close\r\n\r\n'));
      socket.setTimeout(2000, () => {
        socket.destroy();
        reject(new Error(queries > 0
          ? 'LAN unexpectedly triggered DNS before domain routing (pre-terminal RULE-SET resolved DNS)'
          : 'domain request stalled before REJECT'));
      });
      socket.on('data', () => {});
      socket.on('error', reject);
      socket.on('close', resolve);
    });
    assert(queries === 0, 'LAN unexpectedly triggered DNS before domain routing (pre-terminal RULE-SET resolved DNS)');
    logger.success('Mihomo rejects empty provider groups and pre-terminal rules perform no early DNS lookup');

    // End-to-end offline routing verification with real local text rule file (Adult) and DOMAIN-WILDCARD rules.
    const sgSink = await startTagSink('SG'); sinks.push(sgSink.server);
    const hkSink = await startTagSink('HK'); sinks.push(hkSink.server);
    const twSink = await startTagSink('TW'); sinks.push(twSink.server);
    const jpSink = await startTagSink('JP'); sinks.push(jpSink.server);
    const usSink = await startTagSink('US'); sinks.push(usSink.server);
    const directSink = await startTagSink('DIRECT'); sinks.push(directSink.server);

    const routeApiPort = await freePort();
    const routeProxyPort = await freePort();
    const routeConfig = ctx.main({
      mode: 'rule',
      hosts: {
        'canva.cn': '127.0.0.1',
        'snssdk.com': '127.0.0.1',
        'doubao.com': '127.0.0.1',
        'www.microsoft.com': '127.0.0.1',
        'shanghaidisneyresort.com': '127.0.0.1',
        'china-audit.invalid': '127.0.0.1',
        'sub.china-audit.invalid': '127.0.0.1'
      },
      proxies: [
        { name: 'Hong Kong | HK-Sink', type: 'http', server: '127.0.0.1', port: hkSink.port },
        { name: 'Taiwan | TW-Sink', type: 'http', server: '127.0.0.1', port: twSink.port },
        { name: 'Singapore | SG-Sink', type: 'http', server: '127.0.0.1', port: sgSink.port },
        { name: 'Japan | JP-Sink', type: 'http', server: '127.0.0.1', port: jpSink.port },
        { name: 'United States | US-Sink', type: 'http', server: '127.0.0.1', port: usSink.port }
      ]
    });
    for (const [name, provider] of Object.entries(routeConfig['rule-providers'])) {
      if (localListFiles[name]) {
        routeConfig['rule-providers'][name] = {
          type: 'file', behavior: provider.behavior, format: provider.format, path: provider.path
        };
      } else if (name === 'Apple') {
        routeConfig['rule-providers'][name] = { type: 'inline', behavior: 'domain', payload: ['+.apple-audit.invalid', '+.apple.com'] };
      } else if (name === 'China') {
        routeConfig['rule-providers'][name] = { type: 'inline', behavior: 'domain', payload: ['+.china-audit.invalid'] };
      } else if (name === 'GitHub') {
        routeConfig['rule-providers'][name] = { type: 'inline', behavior: 'domain', payload: ['+.githubcopilot.com', '+.githubusercontent.com'] };
      } else if (name === 'Microsoft') {
        routeConfig['rule-providers'][name] = { type: 'inline', behavior: 'domain', payload: ['+.edgesuite.net', '+.microsoft.com', '+.copilot.com'] };
      } else if (name === 'Twitter') {
        routeConfig['rule-providers'][name] = { type: 'inline', behavior: 'domain', payload: ['+.x.com'] };
      } else if (name === 'Instagram') {
        routeConfig['rule-providers'][name] = { type: 'inline', behavior: 'domain', payload: ['+.instagram.com', '+.cdninstagram.com'] };
      } else if (name === 'TikTok') {
        routeConfig['rule-providers'][name] = { type: 'inline', behavior: 'domain', payload: ['+.tiktok.com', '+.snssdk.com'] };
      } else if (name === 'Netflix') {
        routeConfig['rule-providers'][name] = { type: 'inline', behavior: 'domain', payload: ['+.netflix.com', '+.nflxvideo.net', '+.netflix.com.edgesuite.net'] };
      } else if (name === 'Disney') {
        routeConfig['rule-providers'][name] = { type: 'inline', behavior: 'domain', payload: ['+.disneyplus.com', '+.bamgrid.com', '+.shanghaidisneyresort.com'] };
      } else if (name === 'PrimeVideo') {
        routeConfig['rule-providers'][name] = { type: 'inline', behavior: 'domain', payload: ['+.primevideo.com', '+.aiv-cdn.net'] };
      } else if (name === 'HBO') {
        routeConfig['rule-providers'][name] = { type: 'inline', behavior: 'domain', payload: ['+.hbo.com', '+.hbomax.com', '+.hbo.com.edgesuite.net'] };
      } else if (name === 'AppleTV') {
        routeConfig['rule-providers'][name] = { type: 'inline', behavior: 'domain', payload: ['+.tv.apple.com', '+.hls.itunes.apple.com'] };
      } else if (name === 'Google') {
        routeConfig['rule-providers'][name] = { type: 'inline', behavior: 'domain', payload: ['+.googleapis.com', '+.google.com'] };
      } else {
        routeConfig['rule-providers'][name] = {
          type: 'inline', behavior: provider.behavior,
          payload: provider.behavior === 'domain'
            ? ['+.audit.invalid']
            : (provider.behavior === 'ipcidr' ? ['198.51.100.0/24'] : ['DOMAIN-SUFFIX,audit.invalid'])
        };
      }
    }
    routeConfig.profile = { 'store-selected': false, 'store-fake-ip': false };
    routeConfig['external-controller'] = '127.0.0.1:' + routeApiPort;
    routeConfig['mixed-port'] = routeProxyPort;
    routeConfig['allow-lan'] = false;

    const routeDir = path.join(dir, 'routing');
    fs.mkdirSync(routeDir);
    stageLocalLists(routeDir);
    const routeConfigPath = path.join(routeDir, 'config.json');
    fs.writeFileSync(routeConfigPath, JSON.stringify(routeConfig));
    routeChild = spawn(binary, ['-d', routeDir, '-f', routeConfigPath], { stdio: ['ignore', 'pipe', 'pipe'] });
    routeChild.stdout.on('data', data => { logs += data; });
    routeChild.stderr.on('data', data => { logs += data; });

    let routeReady = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      if (routeChild.exitCode !== null) throw new Error('Mihomo routing instance stopped before API readiness');
      try {
        const response = await fetch('http://127.0.0.1:' + routeApiPort + '/proxies', { signal: AbortSignal.timeout(300) });
        if (response.ok) { routeReady = true; break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert(routeReady, 'Mihomo routing API did not become ready');

    // Verify 🎬 流媒体 and 📱 社交媒体 default to 🇸🇬 新加坡 before pinning distinct regions across groups.
    for (const streamingHost of ['netflix.com', 'disneyplus.com', 'primevideo.com', 'hbo.com', 'tv.apple.com']) {
      const defaultStreamingTag = await sendProxyRequest(routeProxyPort, `http://${streamingHost}/`, streamingHost);
      assert(defaultStreamingTag === 'SG', `Mihomo routing mismatch for streaming default exit (${streamingHost}): expected SG, got ${defaultStreamingTag}`);
    }
    const defaultSocialTag = await sendProxyRequest(routeProxyPort, 'http://tiktok.com/', 'tiktok.com');
    assert(defaultSocialTag === 'SG', `Mihomo routing mismatch for Social default exit (tiktok.com): expected SG, got ${defaultSocialTag}`);

    // Pin distinct regions on non-AI groups so each policy decision produces a distinct tag.
    for (const [groupName, target] of [
      ['🍎 Apple', '🏝️ 台湾'],
      ['💻 开发工具', '🏝️ 台湾'],
      ['🎬 流媒体', '🇺🇸 美国'],
      ['🔎 Google', '🇯🇵 日本'],
      ['📱 社交媒体', '🇯🇵 日本'],
      ['🔞 NSFW', '🇺🇸 美国']
    ]) {
      const response = await fetch(`http://127.0.0.1:${routeApiPort}/proxies/${encodeURIComponent(groupName)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: target })
      });
      assert(response.ok, `failed to switch Mihomo group ${groupName} -> ${target}: HTTP ${response.status}`);
    }

    const routeCases = [
      ['http://us-central1-aiplatform.googleapis.com/', 'us-central1-aiplatform.googleapis.com', 'SG', 'Vertex AI DOMAIN-WILDCARD'],
      ['http://foo.bar-aiplatform.googleapis.com/', 'foo.bar-aiplatform.googleapis.com', 'SG', 'Vertex AI DOMAIN-WILDCARD crosses dots'],
      ['http://openai-api.arkoselabs.com/', 'openai-api.arkoselabs.com', 'SG', 'OpenAI dedicated Arkose host routes to AI'],
      ['http://api.githubcopilot.com/', 'api.githubcopilot.com', 'SG', 'GitHub Copilot routes to AI before GitHub'],
      ['http://raw.githubusercontent.com/', 'raw.githubusercontent.com', 'TW', 'Non-Copilot GitHub content routes to 开发工具'],
      ['http://chatgpt-async-webps-prod-eastus.webpubsub.azure.com/', 'chatgpt-async-webps-prod-eastus.webpubsub.azure.com', 'SG', 'OpenAI WebPubSub DOMAIN-WILDCARD'],
      ['http://grok.x.com/', 'grok.x.com', 'SG', 'Grok x.com precedes Twitter'],
      ['http://x.com/', 'x.com', 'JP', 'Twitter x.com remains social media'],
      ['http://instagram.com/', 'instagram.com', 'JP', 'Instagram domain routes to social media'],
      ['http://instagr.am/', 'instagr.am', 'JP', 'Instagram shortlink instagr.am routes to social media'],
      ['http://scontent.fbcdn.net/', 'scontent.fbcdn.net', 'JP', 'Instagram fbcdn media routes to social media'],
      ['http://www.threads.net/', 'www.threads.net', 'JP', 'Threads .net routes to social media'],
      ['http://www.threads.com/', 'www.threads.com', 'JP', 'Threads .com routes to social media'],
      ['http://nflxvideo.net/', 'nflxvideo.net', 'US', 'Netflix media domain routes via streaming group'],
      ['http://netflix.com.edgesuite.net/', 'netflix.com.edgesuite.net', 'US', 'Netflix edgesuite domain is not hijacked by Microsoft'],
      ['http://disneyplus.com/', 'disneyplus.com', 'US', 'Disney+ domain routes via streaming group'],
      ['http://disney.api.edge.bamgrid.com/', 'disney.api.edge.bamgrid.com', 'US', 'Disney+ BAMGrid routes via streaming group'],
      [`http://shanghaidisneyresort.com:${directSink.port}/`, `shanghaidisneyresort.com:${directSink.port}`, 'DIRECT', 'Shanghai Disney Resort routes DIRECT before Disney'],
      ['http://primevideo.com/', 'primevideo.com', 'US', 'Prime Video domain routes via streaming group'],
      ['http://aiv-delivery.net/', 'aiv-delivery.net', 'US', 'Prime Video aiv-delivery.net routes via streaming group'],
      ['http://atv-ps.amazon.com/', 'atv-ps.amazon.com', 'US', 'Prime Video atv-ps.amazon.com routes via streaming group'],
      ['http://hbo.com/', 'hbo.com', 'US', 'HBO domain routes via streaming group'],
      ['http://hbomax.com/', 'hbomax.com', 'US', 'HBO Max domain routes via streaming group'],
      ['http://hbo.com.edgesuite.net/', 'hbo.com.edgesuite.net', 'US', 'HBO edgesuite host routes via streaming group before Microsoft'],
      ['http://tv.apple.com/', 'tv.apple.com', 'US', 'Apple TV+ domain routes via streaming group before Apple'],
      ['http://hls.itunes.apple.com/', 'hls.itunes.apple.com', 'US', 'Apple TV+ HLS host routes via streaming group before Apple'],
      [`http://snssdk.com:${directSink.port}/`, `snssdk.com:${directSink.port}`, 'DIRECT', 'ByteDance domestic snssdk.com routes DIRECT before TikTok'],
      [`http://doubao.com:${directSink.port}/`, `doubao.com:${directSink.port}`, 'DIRECT', 'Domestic AI doubao.com routes DIRECT'],
      ['http://jnn-pa.googleapis.com/', 'jnn-pa.googleapis.com', 'JP', 'Shared Google BotGuard stays on Google'],
      ['http://waa-pa.clients6.google.com/', 'waa-pa.clients6.google.com', 'JP', 'Shared Google WAA stays on Google'],
      ['http://r.jina.ai/', 'r.jina.ai', 'SG', 'Jina migrated AI search routes to AI'],
      ['http://pypi.org/', 'pypi.org', 'TW', 'Dev tools rule routes to 开发工具'],
      ['http://supabase.com/', 'supabase.com', 'TW', 'supabase.com routes to 开发工具'],
      ['http://supabase.co/', 'supabase.co', 'TW', 'supabase.co routes to 开发工具'],
      ['http://supabase.in/', 'supabase.in', 'TW', 'supabase.in routes to 开发工具'],
      ['http://api.supabase.com/', 'api.supabase.com', 'TW', 'Supabase API routes to 开发工具'],
      ['http://api.supabase.co/', 'api.supabase.co', 'TW', 'Supabase .co API routes to 开发工具'],
      ['http://wikipedia.org/', 'wikipedia.org', 'TW', 'Migrated reference rule routes to 开发工具'],
      ['http://jable.tv/', 'jable.tv', 'US', 'Adult.list routes to NSFW'],
      [`http://canva.cn:${directSink.port}/`, `canva.cn:${directSink.port}`, 'DIRECT', 'Canva China routes DIRECT'],
      ['http://canva.com/', 'canva.com', 'SG', 'Canva international routes to AI'],
      ['http://apple-audit.invalid/', 'apple-audit.invalid', 'TW', 'Apple +. matches apex domain'],
      ['http://sub.apple-audit.invalid/', 'sub.apple-audit.invalid', 'TW', 'Apple +. matches subdomain'],
      [`http://china-audit.invalid:${directSink.port}/`, `china-audit.invalid:${directSink.port}`, 'DIRECT', 'China +. matches apex domain'],
      [`http://sub.china-audit.invalid:${directSink.port}/`, `sub.china-audit.invalid:${directSink.port}`, 'DIRECT', 'China +. matches subdomain'],
      ['http://copilot.microsoft.com/', 'copilot.microsoft.com', 'SG', 'Microsoft Copilot routes to AI before Microsoft'],
      ['http://copilot.com/', 'copilot.com', 'SG', 'copilot.com routes to AI before Microsoft'],
      [`http://www.microsoft.com:${directSink.port}/`, `www.microsoft.com:${directSink.port}`, 'DIRECT', 'General Microsoft host stays DIRECT'],
      ['http://api2.cursor.sh/', 'api2.cursor.sh', 'SG', 'Cursor routes to AI'],
      ['http://www.perplexity.ai/', 'www.perplexity.ai', 'SG', 'Perplexity routes to AI'],
      ['http://openrouter.ai/', 'openrouter.ai', 'SG', 'OpenRouter routes to AI'],
      ['http://poe.com/', 'poe.com', 'SG', 'Poe routes to AI'],
      ['http://manus.im/', 'manus.im', 'SG', 'Manus routes to AI'],
      ['http://facebook.com/', 'facebook.com', 'JP', 'Facebook routes to social media'],
      ['http://www.fbsbx.com/', 'www.fbsbx.com', 'JP', 'Facebook fbsbx routes to social media'],
      ['http://x-aiplatform.googleapis.com.attacker.invalid/', 'x-aiplatform.googleapis.com.attacker.invalid', 'HK', 'Unmatched host falls back to default']
    ];
    for (const [url, host, expectedTag, desc] of routeCases) {
      const actualTag = await sendProxyRequest(routeProxyPort, url, host);
      assert(actualTag === expectedTag, `Mihomo routing mismatch for ${desc} (${host}): expected ${expectedTag}, got ${actualTag}`);
    }
    logger.success('Mihomo runtime matches DOMAIN-WILDCARD, AI, Streaming, Google, Direct and Adult.list rules accurately');
  } catch (error) {
    logger.error(logs);
    throw error;
  } finally {
    const stopProcess = async (proc, timeoutMs = 5000) => {
      if (!proc || proc.exitCode !== null) return;
      const exited = once(proc, 'exit');
      proc.kill('SIGTERM');
      let timer;
      const timedOut = await Promise.race([
        exited.then(() => false),
        new Promise(resolve => {
          timer = setTimeout(() => resolve(true), timeoutMs);
        })
      ]);
      clearTimeout(timer);
      if (timedOut && proc.exitCode === null) {
        proc.kill('SIGKILL');
        await exited;
      }
    };
    for (const proc of [child, routeChild]) {
      await stopProcess(proc);
    }
    for (const server of sinks) {
      await new Promise(resolve => server.close(resolve));
    }
    dns.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(error => { logger.error(error && error.stack ? error.stack : error); process.exitCode = 1; });
