#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');

function testNode(name, port = 8388) {
  return { name, type: 'ss', server: '127.0.0.1', port, cipher: 'aes-128-gcm', password: 'test-only' };
}

function loadClashScript(options = {}) {
  const root = options.root || DEFAULT_ROOT;
  const scriptPath = options.scriptPath ? path.resolve(options.scriptPath) : path.join(root, 'Clash_Verge_Rev_Script.js');
  const source = fs.readFileSync(scriptPath, 'utf8');
  const logs = [];
  const consoleImpl = options.console || {
    log: message => logs.push({ level: 'log', message }),
    warn: message => logs.push({ level: 'warn', message }),
    error: message => logs.push({ level: 'error', message })
  };
  const context = { console: consoleImpl };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: scriptPath });
  if (typeof context.main !== 'function') {
    throw new Error('Clash main(config) entry point missing');
  }
  return {
    scriptPath,
    source,
    context,
    main: context.main,
    logs
  };
}

module.exports = {
  DEFAULT_ROOT,
  loadClashScript,
  testNode
};
