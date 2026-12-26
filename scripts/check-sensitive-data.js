const Logger = require('./lib/logger');
const logger = new Logger('[sensitive-data]');
Logger.installProcessHandlers(logger, 'FAIL');

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(root, 'rules', 'shadowrocket-manifest.json');
const FORBIDDEN_BINARY_EXTENSION = /\.(?:p12|pfx|jks|keystore)$/i;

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

function sha256Lf(text) {
  return crypto.createHash('sha256').update(String(text).replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}

function loadTrustedGeneratedRuleFiles() {
  const trusted = new Set();
  if (!fs.existsSync(MANIFEST_PATH)) return trusted;
  try {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    if (!manifest || !manifest.files || typeof manifest.files !== 'object') return trusted;
    for (const [name, expected] of Object.entries(manifest.files)) {
      const relative = path.posix.join('rules', 'shadowrocket', name);
      const full = path.join(root, relative);
      if (fs.existsSync(full) && fs.statSync(full).isFile() && sha256Lf(fs.readFileSync(full, 'utf8')) === expected) {
        trusted.add(relative);
      }
    }
  } catch {}
  return trusted;
}

const trustedGeneratedRuleFiles = loadTrustedGeneratedRuleFiles();
const files = listRepoFiles(root);

const PEM_BEGIN = '-----BEGIN ';
const patterns = [
  ['private key', new RegExp(PEM_BEGIN + '(?:[A-Z0-9 ]+ )?PRIVATE KEY-----|' + PEM_BEGIN + 'PGP PRIVATE KEY BLOCK-----', 'i')],
  ['proxy URI', /\b(?:ss|ssr|vmess|vless|trojan|hysteria2?|hy2|tuic|anytls|socks5|snell|wireguard|wg|shadowtls|mieru):\/\/[^\s"'<>]+/i],
  ['credentialed URL', /https?:\/\/[^\s/:]+:[^\s/@]+@[^\s"'<>]+/i],
  ['secret query parameter', /[?&](?:token|access_token|auth|key|api_key|secret|password|passwd|uuid|sig|signature|x-amz-signature|x-amz-credential)=[^&\s"'<>]{6,}/i],
  ['GitHub token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Google OAuth token', /\bya29\.[A-Za-z0-9._-]{20,}\b/],
  ['JWT token', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ['OpenAI-style key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/],
  ['Stripe key', /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['npm token', /\bnpm_[A-Za-z0-9]{20,}\b/],
  ['PyPI token', /\bpypi-[A-Za-z0-9_-]{20,}\b/],
  ['Hugging Face token', /\bhf_[A-Za-z0-9]{20,}\b/],
  ['Telegram bot URL', /https:\/\/api\.telegram\.org\/bot\d+:[A-Za-z0-9_-]{20,}/i],
  ['Discord webhook URL', /https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{20,}/i],
  ['UUID credential', /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i],
  ['authorization header', /\bAuthorization[^\S\r\n]*:[^\S\r\n]*(?:Bearer|Basic)[^\S\r\n]+[A-Za-z0-9+/_=.-]{8,}/i],
  ['credential assignment', /\b(?:access[_-]?token|refresh[_-]?token|client[_-]?secret|aws[_-]?secret(?:[_-]?access)?[_-]?key|password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|psk|auth[_-]?str)["']?[^\S\r\n]*[:=][^\S\r\n]*(?:"[^"\r\n]{6,}"|'[^'\r\n]{6,}'|[^\s"',}]{6,})/i]
].map(([label, pattern]) => [label, new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g')]);
const caPattern = /["']?\bca-(?:passphrase|p12)\b["']?\s*[:=]\s*([^\r\n,}]+)/gim;

// Exempt only exact placeholder values, never an entire line or a hostname.
const placeholder = /^(?:test-only|placeholder|changeme|YOUR_[A-Z0-9_]+|<[^<>\r\n]+>|null)$/;
const generatedGeositeDomainLine = /^\.?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

function credentialValue(match) {
  const valueMatch = /[:=][^\S\r\n]*(?:"([^"]*)"|'([^']*)'|([^\s"',}]+))/.exec(match);
  return valueMatch ? (valueMatch[1] ?? valueMatch[2] ?? valueMatch[3] ?? '') : '';
}

function uriUserInfoIsPlaceholder(match) {
  try {
    const parsed = new URL(match);
    const pieces = [parsed.username, parsed.password].filter(Boolean).map(value => decodeURIComponent(value));
    return pieces.length > 0 && pieces.every(value => placeholder.test(value));
  } catch {
    return false;
  }
}

const allowMatch = (label, match, file, line) => {
  if (label === 'UUID credential' &&
      trustedGeneratedRuleFiles.has(file) &&
      generatedGeositeDomainLine.test(String(line || '').trim())) {
    return true;
  }
  if (label === 'credential assignment') {
    return placeholder.test(credentialValue(match));
  }
  if (label === 'proxy URI' || label === 'credentialed URL') {
    return uriUserInfoIsPlaceholder(match);
  }
  if (label === 'secret query parameter') {
    return placeholder.test(match.slice(match.indexOf('=') + 1));
  }
  return false;
};

function lineTextAt(text, index) {
  const start = index === 0 ? 0 : text.lastIndexOf('\n', index - 1) + 1;
  let end = text.indexOf('\n', index);
  if (end === -1) end = text.length;
  if (end > start && text.charCodeAt(end - 1) === 13) end--;
  return text.slice(start, end);
}

function lineNumberAt(text, index) {
  let line = 1;
  let pos = -1;
  while ((pos = text.indexOf('\n', pos + 1)) !== -1 && pos < index) {
    line++;
  }
  return line;
}

function swapUtf16Be(buffer) {
  const even = buffer.length - (buffer.length % 2);
  const swapped = Buffer.from(buffer.subarray(0, even));
  for (let index = 0; index + 1 < swapped.length; index += 2) {
    const first = swapped[index];
    swapped[index] = swapped[index + 1];
    swapped[index + 1] = first;
  }
  return swapped.toString('utf16le');
}

function decodedTexts(buffer) {
  const texts = new Set([buffer.toString('utf8')]);
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    texts.add(buffer.subarray(2).toString('utf16le'));
  } else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    texts.add(swapUtf16Be(buffer.subarray(2)));
  } else if (buffer.includes(0)) {
    texts.add(buffer.toString('utf16le'));
    texts.add(swapUtf16Be(buffer));
  }
  return [...texts];
}

const findings = [];
const seenFindings = new Set();
function addFinding(file, line, label) {
  const key = file + '\0' + line + '\0' + label;
  if (seenFindings.has(key)) return;
  seenFindings.add(key);
  findings.push({ file, line, label });
}

function scanText(text, file) {
  caPattern.lastIndex = 0;
  let ca;
  while ((ca = caPattern.exec(text)) !== null) {
    const value = ca[1]
      .replace(/[ \t]+#.*$/, '')
      .trim()
      .replace(/^["']|["']$/g, '')
      .trim();
    if (value && value.toLowerCase() !== 'null') {
      addFinding(file, lineNumberAt(text, ca.index), 'MITM CA material');
    }
  }
  for (const [label, pattern] of patterns) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      if (allowMatch(label, match[0], file, lineTextAt(text, match.index))) continue;
      addFinding(file, lineNumberAt(text, match.index), label);
    }
  }
}

for (const file of files) {
  if (FORBIDDEN_BINARY_EXTENSION.test(file)) {
    addFinding(file, 1, 'binary key/CA container');
  }
  const full = path.join(root, file);
  let stat;
  try {
    stat = fs.statSync(full);
  } catch {
    addFinding(file, 1, 'unreadable tracked file');
    continue;
  }
  if (!stat.isFile()) continue;

  let buffer;
  try {
    buffer = fs.readFileSync(full);
  } catch {
    addFinding(file, 1, 'unreadable tracked file');
    continue;
  }
  for (const text of decodedTexts(buffer)) {
    if (text) scanText(text, file);
  }
}

if (findings.length) {
  for (const item of findings) {
    logger.error('FAIL: possible ' + item.label + ' in ' + item.file + ':' + item.line);
  }
  process.exit(1);
}

logger.success('no obvious credentials in tracked or untracked non-ignored files');
