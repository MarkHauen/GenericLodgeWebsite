'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

function loadConfig() {
  const defaults = JSON.parse(fs.readFileSync(path.join(root, 'site.config.json'), 'utf8'));
  const local = path.join(root, 'site.local.json');
  const overrides = fs.existsSync(local) ? JSON.parse(fs.readFileSync(local, 'utf8')) : {};
  for (const key of Object.keys(overrides)) {
    if (!(key in defaults)) throw new Error('Unknown configuration key: ' + key);
  }
  const config = { ...defaults, ...overrides };
  for (const [key, value] of Object.entries(config)) {
    if (typeof value !== 'string' || !value.trim() || /[\r\n]/.test(value)) throw new Error('Invalid configuration value: ' + key);
  }
  for (const key of ['grandLodgeUrl', 'communityUrl', 'mapUrl']) {
    if (new URL(config[key]).protocol !== 'https:') throw new Error(key + ' must be an HTTPS URL');
  }
  for (const key of ['primaryColor', 'accentColor']) {
    if (!/^#[\da-f]{6}$/i.test(config[key])) throw new Error(key + ' must be a six-digit hex color');
  }
  if (!/^\+?[\d -]+$/.test(config.phoneLink)) throw new Error('Invalid phoneLink');
  new Intl.DateTimeFormat('en', { timeZone: config.timeZone });
  return config;
}
function escapeHtml(value) {
  return value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeJs(value) {
  return JSON.stringify(value).slice(1, -1).replace(/'/g, '\\u0027').replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}
function replaceTokens(text, config, escape) {
  return text.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!(key in config)) throw new Error('Unknown template token: ' + key);
    return escape(config[key]);
  });
}
function render(text, config, extension) {
  if (extension === '.html') {
    return text.split(/(<script\b[^>]*>[\s\S]*?<\/script>)/gi).map(part =>
      replaceTokens(part, config, /^<script\b/i.test(part) ? escapeJs : escapeHtml)).join('');
  }
  return replaceTokens(text, config, extension === '.js' ? escapeJs : value => value);
}
function build(emulator = false) {
  const config = loadConfig();
  const output = path.join(root, 'dist');
  // Remove only this script's fixed generated output, never a user-supplied path.
  fs.rmSync(output, { recursive: true, force: true });
  fs.mkdirSync(output, { recursive: true });
  function copy(directory, relative = '') {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error('Symlinks are not supported in public/');
      const name = path.join(relative, entry.name);
      const target = path.join(output, name);
      if (entry.isDirectory()) { fs.mkdirSync(target, { recursive: true }); copy(path.join(directory, entry.name), name); continue; }
      const extension = path.extname(entry.name);
      if (['.html', '.js', '.css', '.svg'].includes(extension)) {
        let text = render(fs.readFileSync(path.join(directory, entry.name), 'utf8'), config, extension);
        if (emulator) text = text.replaceAll('/__/firebase/init.js?useEmulator=true', 'firebase-local.js');
        fs.writeFileSync(target, text);
      } else fs.copyFileSync(path.join(directory, entry.name), target);
    }
  }
  copy(path.join(root, 'public'));
  fs.writeFileSync(path.join(output, 'site-config.js'), 'window.LODGE_SITE = ' + JSON.stringify(config).replace(/</g, '\\u003c') + ';\n');
  fs.writeFileSync(path.join(root, 'functions/site-config.json'), JSON.stringify(config, null, 2) + '\n');
  if (emulator) {
    fs.writeFileSync(path.join(output, 'firebase-local.js'), `// Demo configuration; never connects to a live Firebase project.
if (!['localhost', '127.0.0.1'].includes(location.hostname)) throw new Error('Local build requires localhost');
firebase.initializeApp({apiKey:'demo-key',projectId:'demo-lodge',authDomain:'demo-lodge.firebaseapp.com',storageBucket:'demo-lodge.appspot.com',appId:'demo-app'});
if(firebase.auth) firebase.auth().useEmulator('http://127.0.0.1:9099');
if(firebase.firestore) firebase.firestore().useEmulator('127.0.0.1',8080);
if(firebase.storage) firebase.storage().useEmulator('127.0.0.1',9199);
if(firebase.functions) firebase.app().functions('us-central1').useEmulator('127.0.0.1',5001);
`);
  }
  console.log('Built dist/ and functions/site-config.json (' + (emulator ? 'local demo' : 'Firebase Hosting') + ').');
}
if (require.main === module) build(process.argv.includes('--emulator'));
module.exports = { loadConfig, render, build };
