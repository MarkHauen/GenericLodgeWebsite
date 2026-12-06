'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');

class HttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function fixture(failEmail = false) {
  const records = new Map();
  let clock = Date.now();
  let sequence = 0;
  let queue = Promise.resolve();
  let sends = 0;
  const reference = documentPath => ({
    path: documentPath,
    id: documentPath.split('/').pop(),
    get: async () => ({ exists: true, data: () => ({ emails: ['alerts@example.com'] }) }),
    set: async data => records.set(documentPath, { ...records.get(documentPath), ...data })
  });
  const db = {
    doc: reference,
    collection: name => ({ doc: () => reference(name + '/' + (++sequence)) }),
    runTransaction: handler => {
      const result = queue.then(async () => {
        const writes = [];
        await handler({
          get: async ref => ({ exists: records.has(ref.path), data: () => records.get(ref.path) }),
          set: (ref, data) => writes.push([ref.path, data])
        });
        for (const [documentPath, data] of writes) records.set(documentPath, data);
      });
      queue = result.catch(() => {});
      return result;
    }
  };
  const context = {
    exports: {}, process: { env: {} }, console: { error() {} },
    Date: class extends Date { static now() { return clock; } },
    require: name => {
      if (name === './calendar') return require(name);
      if (name === './site-config.json') return require(name);
      if (name === 'crypto' || name === 'ipaddr.js') return require(name);
      if (name === 'nodemailer') return { createTransport: () => ({ sendMail: async () => {
        sends++;
        if (failEmail) throw Object.assign(new Error('test'), { code: 'EAUTH' });
      } }) };
      if (name === 'firebase-functions/params') return { defineSecret: () => ({ value: () => 'test' }) };
      if (name === 'firebase-functions/v2/https') return { onCall: (options, handler) => handler, onRequest: (options, handler) => handler, HttpsError };
      if (name === 'firebase-admin/app') return { initializeApp() {} };
      if (name === 'firebase-admin/auth') return { getAuth() {} };
      if (name === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: { serverTimestamp: () => 'timestamp' } };
      throw new Error(name);
    }
  };
  vm.runInNewContext(source, context);
  const payload = {
    name: 'Test', phone: '(202) 555-0100', email: 'test@example.com', partySize: 10,
    preferredDate: '2026-12-01', startTime: '', endTime: '', eventType: '',
    additionalDetails: '', rentalNeeds: ['Kitchen'], status: 'admin', alertSentAt: 'forged'
  };
  return {
    records, payload,
    send: (ip = '192.0.2.1', data = payload, ips = []) => context.exports.notifyRentalInquiry({ data, rawRequest: { ip, ips } }),
    advance: minutes => { clock += minutes * 60000; },
    get sends() { return sends; }
  };
}

test('concurrent requests cannot exceed three submissions or forge server fields', async () => {
  const setup = fixture();
  const results = await Promise.allSettled(Array.from({ length: 8 }, () => setup.send()));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 3);
  assert.equal(results.filter(result => result.status === 'rejected').every(result => result.reason.code === 'resource-exhausted'), true);
  assert.equal(setup.sends, 3);
  const inquiries = [...setup.records.entries()].filter(([documentPath]) => documentPath.startsWith('rentalInquiries/'));
  assert.equal(inquiries.length, 3);
  assert.equal(inquiries[0][1].status, 'new');
  assert.equal(inquiries[0][1].alertSentAt, 'timestamp');
  assert.equal(JSON.stringify([...setup.records]).includes('192.0.2.1'), false);
  await setup.send('192.0.2.2');
  setup.advance(15);
  await setup.send();
});

test('daily limit survives short-window resets and resets after a day', async () => {
  const setup = fixture();
  for (let count = 0; count < 10; count++) {
    if (count && count % 3 === 0) setup.advance(15);
    await setup.send();
  }
  setup.advance(15);
  await assert.rejects(() => setup.send(), error => error.code === 'resource-exhausted');
  setup.advance(24 * 60);
  await setup.send();
});

test('IPv6 addresses share a /64 limit and mapped IPv4 cannot bypass IPv4 limits', async () => {
  const setup = fixture();
  for (const address of ['2001:db8::1', '2001:db8::2', '2001:db8::3']) await setup.send(address);
  await assert.rejects(() => setup.send('2001:db8::4'), error => error.code === 'resource-exhausted');
  await setup.send('::ffff:192.0.2.1');
  await setup.send();
  await setup.send();
  await assert.rejects(() => setup.send(), error => error.code === 'resource-exhausted');
});

test('spoofed forwarded prefixes do not change the platform-appended rate key', async () => {
  const setup = fixture();
  const results = await Promise.allSettled(Array.from({ length: 8 }, (_, index) =>
    setup.send('198.51.100.' + index, setup.payload, ['198.51.100.' + index, '192.0.2.1'])));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 3);
  assert.equal([...setup.records.keys()].filter(documentPath => documentPath.startsWith('rentalRateLimits/')).length, 1);
});

test('invalid requests do not consume quota or create inquiries', async () => {
  const setup = fixture();
  await assert.rejects(() => setup.send(''), error => error.code === 'unavailable');
  await assert.rejects(() => setup.send('192.0.2.1', { ...setup.payload, partySize: 501 }), error => error.code === 'invalid-argument');
  await assert.rejects(() => setup.send('192.0.2.1', { ...setup.payload, rentalNeeds: ['Invalid'] }), error => error.code === 'invalid-argument');
  assert.equal(setup.records.size, 0);
});

test('email failures preserve the inquiry and consume submission quota', async () => {
  const setup = fixture(true);
  await assert.rejects(() => setup.send(), error => error.code === 'internal' && /saved/.test(error.message));
  assert.equal([...setup.records.keys()].filter(documentPath => documentPath.startsWith('rentalInquiries/')).length, 1);
  const inquiry = [...setup.records.entries()].find(([documentPath]) => documentPath.startsWith('rentalInquiries/'))[1];
  assert.equal(inquiry.alertSentAt, undefined);
});

test('public form uses callable submission and rules deny direct creation', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/rental.html'), 'utf8');
  assert.equal(html.includes("db.collection('rentalInquiries').add"), false);
  assert.match(html, /httpsCallable\('notifyRentalInquiry'\)/);
  for (const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new vm.Script(match[1]);
  const rules = fs.readFileSync(path.join(__dirname, '../firestore.rules'), 'utf8');
  assert.match(rules, /match \/rentalInquiries\/\{id\}\s*\{\s*allow create: if false;/);
});
