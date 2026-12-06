'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { render, loadConfig } = require('../scripts/build');
const { dateKey, eventStart } = require('../functions/calendar');

test('branding is escaped for HTML and inline JavaScript without breaking names', () => {
  const name = 'Brothers\' "A&B" </script><script>alert(1)</script> \\ Lodge';
  const html = render('<h1>{{name}}</h1><script>var name = \'{{name}}\';</script>', { name }, '.html');
  assert.match(html, /&lt;\/script&gt;/);
  assert.equal((html.match(/<script>/g) || []).length, 1);
  const context = {};
  vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], context);
  assert.equal(context.name, name);
  assert.throws(() => render('{{unknown}}', {}, '.html'), /Unknown template token/);
});

test('every page and script builds with apostrophes and ampersands in lodge identity', () => {
  const config = { ...loadConfig(), name: 'St. John\'s & Friends', locality: 'King\'s Town', grandLodge: 'Brothers\' Grand Lodge' };
  for (const filename of fs.readdirSync(path.join(__dirname, '../public'))) {
    if (!/\.(js|html)$/.test(filename)) continue;
    const extension = path.extname(filename);
    const output = render(fs.readFileSync(path.join(__dirname, '../public', filename), 'utf8'), config, extension);
    assert.doesNotMatch(output, /\{\{\w+\}\}/);
    if (extension === '.js') new vm.Script(output);
    else for (const match of output.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(match[1]);
  }
});

test('calendar uses the configured lodge timezone across summer, winter, and date boundaries', () => {
  assert.equal(eventStart(new Date('2026-07-15T04:00:00Z'), 19, 30, 'America/New_York').toISOString(), '2026-07-15T23:30:00.000Z');
  assert.equal(eventStart(new Date('2026-01-15T05:00:00Z'), 19, 30, 'America/New_York').toISOString(), '2026-01-16T00:30:00.000Z');
  assert.equal(dateKey(new Date('2026-12-31T23:00:00Z'), 'Asia/Tokyo'), '20270101');
  assert.equal(eventStart(new Date('2026-07-15T00:00:00Z'), 7, 0, 'UTC').toISOString(), '2026-07-15T07:00:00.000Z');
  assert.throws(() => eventStart(new Date('2026-03-08T05:00:00Z'), 2, 30, 'America/New_York'), /does not exist/);
});
