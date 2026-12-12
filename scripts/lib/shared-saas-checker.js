#!/usr/bin/env node
'use strict';

const SHARED_SAAS_HOSTS = [
  'ct.sendgrid.net',
  'intercom.io',
  'intercomcdn.com',
  'cdn.workos.com',
  'challenges.cloudflare.com',
  'forwarder.workos.com',
  'humb.apple.com',
  'images.workoscdn.com',
  'js.stripe.com',
  'rum.browser-intake-datadoghq.com',
  'setup.workos.com',
  'workos.imgix.net',
  'featureassets.org',
  'cdn.auth0.com'
];

const SHARED_GOOGLE_HOSTS = [
  'apis.google.com',
  'www.googleapis.com',
  'www.google.com',
  'play.google.com',
  'lh3.googleusercontent.com',
  'ssl.gstatic.com',
  'www.gstatic.com',
  'fonts.googleapis.com',
  'i.ytimg.com',
  'www.youtube.com',
  'www.googletagmanager.com',
  'www.google-analytics.com',
  'googleads.g.doubleclick.net',
  'accounts.google.com',
  'firebaseinstallations.googleapis.com',
  'jnn-pa.googleapis.com',
  'waa-pa.clients6.google.com'
];

const GEMINI_NEGATIVE_HOSTS = [
  'example.com',
  'google.com',
  'www.googleapis.com',
  'apis.google.com',
  'www.youtube.com',
  'jnn-pa.googleapis.com',
  'waa-pa.clients6.google.com',
  'gemini.google.evil.example',
  'x-aiplatform.googleapis.com.attacker.example',
  'aiplatform.googleapis.com.evil.example'
];

const CANVA_SUFFIX_PATTERN = /^(?:canva(?:-[a-z0-9-]+|code|status)?|my\.canvasite)\.[a-z]{2,10}$/i;

function assertAbsentFromAi(rules, hosts, route, label, diagnostic) {
  for (const host of hosts) {
    if (route(rules, host) === '🤖 AI') throw new Error(label + ' ' + diagnostic + ': ' + host);
  }
}

function assertRoutedToAi(rules, hosts, route, label, diagnostic) {
  for (const host of hosts) {
    if (route(rules, host) !== '🤖 AI') throw new Error(label + ' ' + diagnostic + ': ' + host);
  }
}

module.exports = {
  CANVA_SUFFIX_PATTERN,
  GEMINI_NEGATIVE_HOSTS,
  SHARED_GOOGLE_HOSTS,
  SHARED_SAAS_HOSTS,
  assertAbsentFromAi,
  assertRoutedToAi
};
