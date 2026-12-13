const Logger = require('./lib/logger');
const logger = new Logger('[sensitive-data]');
Logger.installProcessHandlers(logger, 'FAIL');

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const self = path.relative(root, __filename).replace(/\\/g, '/');

function listRepoFiles(dir) {
  try {
    const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString('utf8')
      .split('\0')
      .filter(Boolean);
    const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString('utf8')
      .split('\0')
      .filter(Boolean);
    return [...new Set([...tracked, ...untracked])];
  } catch {
    const ignoredNames = new Set(['.git', 'node_modules', 'private', '.private', 'coverage', '.idea', '.vscode']);
    const ignoredFilePattern = /^(?:Shadowrocket_Generated\.conf|westdata.*\.conf|.*\.(?:local|private)\.conf|\.env(?:\.(?!example$).*)?|\.DS_Store|Thumbs\.db|.*\.log)$/i;
    const walked = [];
    const walk = current => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        if (ignoredNames.has(entry.name)) continue;
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile() && !ignoredFilePattern.test(entry.name)) {
          walked.push(path.relative(dir, full).replace(/\\/g, '/'));
        }
      }
    };
    walk(dir);
    return walked.sort();
  }
}

const files = listRepoFiles(root).filter(file => file !== self);

const patterns = [
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['proxy URI', /\b(?:ss|ssr|vmess|vless|trojan|hysteria2?|tuic|anytls|socks5|snell|wireguard|wg|shadowtls|mieru):\/\/[^\s"'<>]+/i],
  ['credentialed URL', /https?:\/\/[^\s/:]+:[^\s/@]+@[^\s"'<>]+/i],
  ['secret query parameter', /[?&](?:token|access_token|auth|key|api_key|secret|password|passwd|uuid)=[^&\s"'<>]{6,}/i],
  ['GitHub token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['JWT token', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ['OpenAI-style key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/],
  ['UUID credential', /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i],
  ['authorization header', /\bAuthorization\s*:\s*(?:Bearer|Basic)\s+[A-Za-z0-9+/_=.-]{8,}/i],
  ['credential assignment', /\b(?:password|passwd|secret|token|api[_-]?key|psk|private[_-]?key|auth[_-]?str)\s*[:=]\s*["']?[^\s"',}]{6,}/i]
].map(([label, pattern]) => [label, new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g')]);

// Exempt the matched placeholder value, never an entire line or a real token.
const placeholder = /^(?:test-only|placeholder|changeme|YOUR_[A-Z0-9_]+|<[^<>\r\n]+>)$/;
const allowMatch = (label, match) => {
  if (label === 'credential assignment') {
    const value = match.replace(/^.*?[:=]\s*["']?/, '');
    return placeholder.test(value);
  }
  if (label === 'proxy URI' || label === 'credentialed URL') {
    try { return new URL(match).hostname === 'example.invalid'; } catch { return false; }
  }
  if (label === 'secret query parameter') return placeholder.test(match.slice(match.indexOf('=') + 1));
  return false;
};

const findings = [];
for (const file of files) {
  const full = path.join(root, file);
  let stat;
  try {
    stat = fs.statSync(full);
  } catch {
    continue;
  }
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue;

  let text;
  try {
    text = fs.readFileSync(full, 'utf8');
  } catch {
    continue;
  }
  if (text.includes('\u0000')) continue;

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    // CA exports must never bypass detection through a generic example/placeholder allowlist,
    // and an empty CA assignment must never skip scanning the rest of the same line.
    const ca = lines[i].match(/^\s*ca-(?:passphrase|p12)\s*=\s*(.*)$/i);
    if (ca) {
      const value = ca[1].replace(/\s*#.*$/, '').trim();
      if (value && value !== '""' && value !== "''") {
        findings.push({ file, line: i + 1, label: 'MITM CA material' });
      }
    }
    for (const [label, pattern] of patterns) {
      pattern.lastIndex = 0;
      const matches = lines[i].matchAll(pattern);
      if ([...matches].some(match => !allowMatch(label, match[0]))) findings.push({ file, line: i + 1, label });
    }
  }
}

if (findings.length) {
  for (const item of findings) {
    logger.error('FAIL: possible ' + item.label + ' in ' + item.file + ':' + item.line);
  }
  process.exit(1);
}

logger.success('no obvious credentials in tracked or untracked non-ignored files');
