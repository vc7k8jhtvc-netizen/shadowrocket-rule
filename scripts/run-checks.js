#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const Logger = require('./lib/logger');
const { loadProjectConfig } = require('./lib/project-config');
const { REQUIRED_FILES, TASKS, getCheckPlan, validateCheckPlan } = require('./lib/check-plan');

const root = path.resolve(__dirname, '..');
const logger = new Logger('[check-runner]');
const SKIP_DIRS = new Set(['.git', 'node_modules', 'private', '.private']);
const DEFAULT_CONCURRENCY = Math.min(8, Math.max(2, os.cpus().length));

function formatSeconds(startMs) {
  return ((Date.now() - startMs) / 1000).toFixed(2) + 's';
}

async function runPool(items, limit, worker) {
  const concurrency = Math.max(1, Math.min(limit || DEFAULT_CONCURRENCY, items.length || 1));
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runNext() {
    while (true) {
      const current = nextIndex++;
      if (current >= items.length) return;
      results[current] = await worker(items[current], current);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, runNext));
  return results;
}

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function parseVersion(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  assert(match, 'invalid minimum Node.js version: ' + value);
  return match.slice(1).map(Number);
}

function versionAtLeast(actual, minimum) {
  for (let index = 0; index < 3; index++) {
    if (actual[index] > minimum[index]) return true;
    if (actual[index] < minimum[index]) return false;
  }
  return true;
}

function ensureEnvironment() {
  const config = loadProjectConfig(root);
  const actual = process.versions.node.split('.').map(Number);
  const minimum = parseVersion(config.nodeMinVersion);
  assert(versionAtLeast(actual, minimum), 'Node.js ' + config.nodeMinVersion + ' or newer is required; current=' + process.versions.node);
  for (const relative of REQUIRED_FILES) {
    const filePath = path.join(root, relative);
    assert(fs.existsSync(filePath) && fs.statSync(filePath).isFile(), 'missing required file: ' + relative);
  }
  validateCheckPlan(root);
  return config;
}

function listJavaScriptFiles(current = root) {
  const files = [];
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      files.push(...listJavaScriptFiles(path.join(current, entry.name)));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(path.join(current, entry.name));
    }
  }
  return files.sort();
}

function runNodeCheck(file) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--check', file], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let spawnError = null;
    child.stdout.on('data', chunk => { stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('error', error => { spawnError = error; });
    child.on('close', code => { resolve({ file, code, stdout, stderr, spawnError }); });
  });
}

async function checkJavaScriptSyntax() {
  const startedAt = Date.now();
  const files = listJavaScriptFiles();
  const results = await runPool(files, DEFAULT_CONCURRENCY, runNodeCheck);
  for (const result of results) {
    if (result.spawnError || result.code !== 0) {
      const detail = (result.stdout || '') + (result.stderr || '') || (result.spawnError && result.spawnError.message) || 'unknown syntax error';
      throw new Error('JavaScript syntax check failed for ' + path.relative(root, result.file) + '\n' + detail.trim());
    }
  }
  logger.success('JavaScript syntax valid (' + files.length + ' files, ' + formatSeconds(startedAt) + ')');
  return files.length;
}

function runTaskSerial(task, envOverrides) {
  const startedAt = Date.now();
  const env = envOverrides && envOverrides[task.id] ? { ...process.env, ...envOverrides[task.id] } : process.env;
  const result = spawnSync(task.command.file, task.command.args, {
    cwd: root,
    env,
    stdio: 'inherit'
  });
  if (result.error) throw new Error(task.label + ' failed to start: ' + result.error.message);
  if (result.status !== 0) throw new Error(task.label + ' failed with exit code ' + result.status);
  return Date.now() - startedAt;
}

function runTaskCaptured(task, envOverrides) {
  return new Promise(resolve => {
    const startedAt = Date.now();
    const env = envOverrides && envOverrides[task.id] ? { ...process.env, ...envOverrides[task.id] } : process.env;
    const child = spawn(task.command.file, task.command.args, {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let spawnError = null;
    child.stdout.on('data', chunk => { stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('error', error => { spawnError = error; });
    child.on('close', code => {
      resolve({ task, code, stdout, stderr, spawnError, durationMs: Date.now() - startedAt });
    });
  });
}

async function runTasks(tasks, parallel, envOverrides = {}) {
  if (!parallel) {
    for (const task of tasks) {
      const durationMs = runTaskSerial(task, envOverrides);
      logger.info('[' + task.label + '] finished in ' + (durationMs / 1000).toFixed(2) + 's');
    }
    return;
  }

  const results = await runPool(tasks, DEFAULT_CONCURRENCY, task => runTaskCaptured(task, envOverrides));
  const failures = [];
  for (const result of results) {
    logger.info('----- ' + result.task.label + ' (' + (result.durationMs / 1000).toFixed(2) + 's) -----');
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.spawnError || result.code !== 0) failures.push(result);
  }
  if (failures.length) {
    const names = failures.map(result => result.task.label + '(' + (result.code == null ? 'spawn error' : result.code) + ')');
    throw new Error(failures.length + ' check group(s) failed: ' + names.join(', '));
  }
}

function isExecutableFile(filePath) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveExecutable(value) {
  if (!value) return '';
  const candidates = [];
  if (path.isAbsolute(value) || value.includes('/') || value.includes('\\')) {
    candidates.push(path.resolve(value));
  } else {
    for (const directory of String(process.env.PATH || '').split(path.delimiter)) {
      if (!directory) continue;
      candidates.push(path.join(directory, value));
      if (process.platform === 'win32') {
        for (const extension of String(process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';')) {
          candidates.push(path.join(directory, value + extension));
        }
      }
    }
  }
  const found = candidates.find(isExecutableFile);
  assert(found, 'MIHOMO_BIN is not executable or available on PATH: ' + value);
  return found;
}

function runChecked(file, args, env, label) {
  const result = spawnSync(file, args, {
    cwd: root,
    env: env || process.env,
    stdio: 'inherit'
  });
  if (result.error) throw new Error(label + ' failed to start: ' + result.error.message);
  if (result.status !== 0) throw new Error(label + ' failed with exit code ' + result.status);
}

function runMihomo(mihomoBin, preGeneratedConfigPath) {
  const executable = resolveExecutable(mihomoBin);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadowrocket-check-'));
  const configPath = preGeneratedConfigPath || path.join(tempDir, 'generated-mihomo.json');
  try {
    if (!fs.existsSync(configPath)) {
      runChecked(process.execPath, [path.join(root, 'scripts', 'check-clash-script.js'), path.join(root, 'Clash_Verge_Rev_Script.js')], {
        ...process.env,
        MIHOMO_CONFIG_OUTPUT: configPath
      }, 'Mihomo config generation');
    }
    // 静态配置验证使用隔离 Home，并移除需要外部 MMDB 的 GEOIP 规则；端到端方向由 runtime 用例覆盖。
    const offlineConfigPath = path.join(tempDir, 'generated-mihomo-offline.json');
    const offlineConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (Array.isArray(offlineConfig.rules)) {
      offlineConfig.rules = offlineConfig.rules.filter(rule => typeof rule !== 'string' || !rule.startsWith('GEOIP,'));
    }
    fs.writeFileSync(offlineConfigPath, JSON.stringify(offlineConfig, null, 2), 'utf8');
    runChecked(executable, ['-t', '-d', tempDir, '-f', offlineConfigPath], process.env, 'Mihomo offline config verification');
    runChecked(process.execPath, [path.join(root, TASKS.mihomoRuntime.command.args[0]), executable], process.env, 'Mihomo runtime verification');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function addWestDataTask(tasks) {
  const configured = process.env.WESTDATA_CONFIG;
  if (!configured) return tasks;
  const configPath = path.resolve(process.cwd(), configured);
  assert(fs.existsSync(configPath) && fs.statSync(configPath).isFile(), 'WESTDATA_CONFIG file not found: ' + configPath);
  const task = {
    id: 'westdata',
    label: 'WestData contract',
    command: { file: process.execPath, args: ['scripts/check-westdata-local.js', configPath] }
  };
  const next = tasks.slice();
  next.splice(Math.max(0, next.length - 1), 0, task);
  return next;
}

function usage() {
  console.log([
    'Usage: node scripts/run-checks.js [options]',
    '',
    'Options:',
    '  --quick      Run the fast synchronization and routing checks (default profile: full)',
    '  --full       Run all static and regression checks',
    '  --parallel   Run independent full checks concurrently',
    '  --serial     Force serial execution',
    '  --help       Show this help',
    '',
    'Environment:',
    '  MIHOMO_BIN       Optional Mihomo executable for runtime verification',
    '  WESTDATA_CONFIG  Optional private WestData.conf for contract verification',
    '  CHECK_MODE       Compatibility default: serial or parallel'
  ].join('\n'));
}

function parseOptions(argv) {
  let profile = 'full';
  const envMode = process.env.CHECK_MODE || 'serial';
  assert(envMode === 'serial' || envMode === 'parallel', 'CHECK_MODE must be serial or parallel: ' + envMode);
  let parallel = envMode === 'parallel';
  for (const arg of argv) {
    if (arg === '--quick') profile = 'quick';
    else if (arg === '--full') profile = 'full';
    else if (arg === '--parallel') parallel = true;
    else if (arg === '--serial') parallel = false;
    else if (arg === '--help' || arg === '-h') return { help: true };
    else throw new Error('unknown argument: ' + arg);
  }
  return { help: false, profile, parallel };
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }

  const startedAt = Date.now();
  const config = ensureEnvironment();
  logger.info('Node.js ' + process.versions.node + ', project ' + config.scriptVersion + ', profile=' + options.profile + ', mode=' + (options.parallel ? 'parallel' : 'serial'));
  await checkJavaScriptSyntax();

  let tasks = getCheckPlan(options.profile);
  if (options.profile === 'full') tasks = addWestDataTask(tasks);

  let mihomoTempDir = '';
  let preGeneratedConfigPath = '';
  const envOverrides = {};
  if (options.profile === 'full' && process.env.MIHOMO_BIN) {
    mihomoTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadowrocket-check-'));
    preGeneratedConfigPath = path.join(mihomoTempDir, 'generated-mihomo.json');
    envOverrides[TASKS.clash.id] = { MIHOMO_CONFIG_OUTPUT: preGeneratedConfigPath };
  }

  try {
    await runTasks(tasks, options.parallel, envOverrides);
    if (options.profile === 'full' && process.env.MIHOMO_BIN) runMihomo(process.env.MIHOMO_BIN, preGeneratedConfigPath);
  } finally {
    if (mihomoTempDir) fs.rmSync(mihomoTempDir, { recursive: true, force: true });
  }

  if (options.profile === 'quick') logger.success('configuration quick checks passed in ' + formatSeconds(startedAt));
  else logger.success('configuration static checks passed in ' + formatSeconds(startedAt));
}

main().catch(error => {
  logger.error('FAIL: ' + error.message);
  process.exitCode = 1;
});
