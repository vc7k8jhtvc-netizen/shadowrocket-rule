#!/usr/bin/env node
'use strict';

const net = require('net');

const PREFIX_INT_PATTERN = /^(?:0|[1-9]\d*)$/;

function parseCidr(value) {
  if (typeof value !== 'string') return null;
  const slash = value.indexOf('/');
  if (slash <= 0 || value.indexOf('/', slash + 1) !== -1) return null;
  const address = value.slice(0, slash);
  const prefixText = value.slice(slash + 1);
  if (!PREFIX_INT_PATTERN.test(prefixText)) return null;
  const prefix = Number(prefixText);
  const family = net.isIP(address);
  if (family === 4 && prefix >= 0 && prefix <= 32) return { address, prefix, family };
  if (family === 6 && prefix >= 0 && prefix <= 128) return { address, prefix, family };
  return null;
}

function isValidCidr(value) {
  return parseCidr(value) !== null;
}

function cidrFamily(value) {
  const parsed = parseCidr(value);
  return parsed ? parsed.family : 0;
}

module.exports = { cidrFamily, isValidCidr, parseCidr };
