'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const failures = [];
const skip = new Set(['node_modules', '.git', '.firebase', '.cache']);
function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (skip.has(entry.name) || entry.isSymbolicLink()) return [];
    const filename = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(filename) : [filename];
  });
}
const files = walk(root);
for (const filename of files) {
  const relative = path.relative(root, filename);
  // Supported local-only files are excluded by .gitignore and deployment ignores.
  if (['.firebaserc', 'site.local.json', path.join('functions', '.secret.local')].includes(relative)) continue;
  if (/(^|[/\\])(\.env(?:\..*)?|\.secret\.local|firebaseVars|.*service.?account.*\.json|.*firebase-adminsdk.*\.json|.*\.(?:pem|key))$/i.test(relative)
      && !relative.endsWith('.example')) failures.push('Local credentials must be excluded from release: ' + relative);
  if (!/\.(js|json|html|css|md|rules|svg)$/.test(filename) || filename === __filename || /package-lock\.json$/.test(filename)) continue;
  const text = fs.readFileSync(filename, 'utf8');
  if (/AIza[\w-]{30,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----|"private_key"\s*:\s*"/.test(text)) failures.push('Possible credential: ' + relative);
  if (/https?:\/\/[^\s'"<>]*(?:web\.app|firebaseapp\.com|appspot\.com|firebasestorage\.app)/.test(text)
      && !relative.startsWith('scripts' + path.sep)) failures.push('Hard-coded Firebase endpoint: ' + relative);
  if (relative.startsWith('dist' + path.sep) && /\{\{\w+\}\}/.test(text)) failures.push('Unresolved template token: ' + relative);
  try {
    if (filename.endsWith('.js')) new vm.Script(text, { filename });
    if (filename.endsWith('.json')) JSON.parse(text);
    if (filename.endsWith('.html')) {
      for (const match of text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(match[1], { filename });
      if (relative.startsWith('dist' + path.sep)) {
        const markup = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
        for (const match of markup.matchAll(/(?:src|href)="([^"{}]+)"/g)) {
          const url = match[1].split(/[?#]/)[0];
          if (!url || /^(?:[a-z]+:|\/\/|\/__\/)/i.test(url)) continue;
          const target = path.resolve(path.dirname(filename), url);
          if (!fs.existsSync(target)) failures.push('Missing local link in ' + relative + ': ' + url);
        }
      }
    }
  } catch (error) { failures.push(relative + ': ' + error.message); }
}
if (!fs.existsSync(path.join(root, 'dist/index.html'))) failures.push('Run npm run build first.');
if (fs.existsSync(path.join(root, 'dist/firebase-local.js'))) failures.push('Local emulator build is not a production release. Run npm run build.');
if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1; }
else console.log('Checked syntax, local links, template output, and common credential/environment patterns.');
