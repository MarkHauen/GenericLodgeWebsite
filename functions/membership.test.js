'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function fixture(failWrite = false) {
  const records = new Map([['admins/admin', {}]]);
  const users = new Map([['admin', { email: 'admin@example.com' }]]);
  let deletionFailure = false;
  const reference = documentPath => ({
    path: documentPath,
    get: async () => ({ exists: records.has(documentPath), data: () => records.get(documentPath) }),
    create: async data => {
      if (failWrite) throw new Error('write failed');
      if (records.has(documentPath)) throw Object.assign(new Error('exists'), { code: 6 });
      records.set(documentPath, data);
    }
  });
  const db = {
    doc: reference,
    runTransaction: async handler => handler({
      get: ref => ref.get(),
      update: (ref, data) => records.set(ref.path, { ...records.get(ref.path), ...data }),
      set: (ref, data) => records.set(ref.path, data),
      delete: ref => records.delete(ref.path)
    })
  };
  const auth = {
    createUser: async data => {
      const user = { ...data, uid: 'new-user' };
      users.set(user.uid, user);
      return user;
    },
    deleteUser: async uid => {
      if (deletionFailure) throw Object.assign(new Error('temporary failure'), { code: 'auth/internal-error' });
      if (!users.has(uid)) throw Object.assign(new Error('missing'), { code: 'auth/user-not-found' });
      users.delete(uid);
    },
    getUser: async uid => {
      if (!users.has(uid)) throw Object.assign(new Error('missing'), { code: 'auth/user-not-found' });
      return users.get(uid);
    }
  };
  class HttpsError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }
  const context = {
    exports: {}, process: { env: {} }, console,
    require: name => {
      if (name === './calendar') return require(name);
      if (name === './site-config.json') return require(name);
      if (name === 'crypto' || name === 'ipaddr.js') return require(name);
      if (name === 'nodemailer') return {};
      if (name === 'firebase-functions/params') return { defineSecret: () => ({}) };
      if (name === 'firebase-functions/v2/https') return { onCall: (options, handler) => handler, onRequest: (options, handler) => handler, HttpsError };
      if (name === 'firebase-admin/app') return { initializeApp() {} };
      if (name === 'firebase-admin/auth') return { getAuth: () => auth };
      if (name === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: { serverTimestamp: () => 'timestamp' } };
      throw new Error(name);
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8'), context);
  return { handlers: context.exports, records, users, failDeletion: value => { deletionFailure = value; } };
}

test('signup needs no lodge password and cannot forge approval', async () => {
  const setup = fixture();
  const result = await setup.handlers.createMember({ data: {
    email: 'member@example.com', password: 'secret123', displayName: 'New Member', status: 'approved'
  } });
  assert.equal(result.status, 'pending');
  const approval = setup.records.get('memberApprovals/new-user');
  assert.equal(approval.status, 'pending');
  assert.equal(approval.password, undefined);
});

test('failed approval record creation cleans up the auth account', async () => {
  const setup = fixture(true);
  await assert.rejects(() => setup.handlers.createMember({ data: {
    email: 'member@example.com', password: 'secret123', displayName: 'New Member'
  } }), error => error.code === 'internal');
  assert.equal(setup.users.has('new-user'), false);
});

test('only admins can approve or reject a request', async () => {
  const setup = fixture();
  setup.users.set('new-user', { email: 'member@example.com' });
  setup.records.set('memberApprovals/new-user', { status: 'pending' });
  setup.records.set('members/new-user', { displayName: 'Member' });
  setup.records.set('calendarFeeds/new-user', { token: 'private-token' });
  const data = { uid: 'new-user', status: 'approved' };
  await assert.rejects(() => setup.handlers.reviewMember({ data }), error => error.code === 'unauthenticated');
  await assert.rejects(() => setup.handlers.reviewMember({ auth: { uid: 'new-user' }, data }), error => error.code === 'permission-denied');
  assert.equal(setup.records.get('memberApprovals/new-user').status, 'pending');
  await setup.handlers.reviewMember({ auth: { uid: 'admin' }, data });
  assert.equal(setup.records.get('memberApprovals/new-user').status, 'approved');
  assert.equal(setup.records.get('memberApprovals/new-user').reviewedBy, 'admin');
  await setup.handlers.reviewMember({ auth: { uid: 'admin' }, data: { ...data, status: 'rejected' } });
  assert.equal(setup.users.has('new-user'), false);
  assert.equal(setup.records.get('memberApprovals/new-user').status, 'deleted');
  assert.equal(setup.records.get('memberApprovals/new-user').email, undefined);
  assert.equal(setup.records.has('members/new-user'), false);
  assert.equal(setup.records.has('calendarFeeds/new-user'), false);
  assert.equal((await setup.handlers.getMemberAccess({ auth: { uid: 'new-user' } })).status, 'deleted');
});

test('deletion failure blocks access and can be retried without reapproval', async () => {
  const setup = fixture();
  setup.users.set('new-user', { email: 'member@example.com' });
  setup.records.set('memberApprovals/new-user', { status: 'approved' });
  const request = { auth: { uid: 'admin' }, data: { uid: 'new-user', status: 'rejected' } };
  setup.failDeletion(true);
  await assert.rejects(() => setup.handlers.reviewMember(request), error => error.code === 'internal');
  assert.equal((await setup.handlers.getMemberAccess({ auth: { uid: 'new-user' } })).status, 'deleting');
  await assert.rejects(() => setup.handlers.reviewMember({ ...request, data: { ...request.data, status: 'approved' } }), error => error.code === 'failed-precondition');
  setup.failDeletion(false);
  await setup.handlers.reviewMember(request);
  await setup.handlers.reviewMember(request);
  assert.equal(setup.users.has('new-user'), false);
  assert.equal(setup.records.get('memberApprovals/new-user').status, 'deleted');
});

test('member review cannot delete self or another admin', async () => {
  const setup = fixture();
  setup.records.set('admins/other-admin', {});
  for (const uid of ['admin', 'other-admin']) {
    setup.records.set('memberApprovals/' + uid, { status: 'approved' });
    await assert.rejects(() => setup.handlers.reviewMember({ auth: { uid: 'admin' }, data: { uid, status: 'rejected' } }), error => error.code === 'failed-precondition');
    assert.equal(setup.records.get('memberApprovals/' + uid).status, 'approved');
  }
});

test('deleted or disabled Auth accounts cannot use stale approval records', async () => {
  const setup = fixture();
  setup.records.set('memberApprovals/missing', { status: 'approved' });
  setup.records.set('admins/missing', {});
  assert.equal((await setup.handlers.getMemberAccess({ auth: { uid: 'missing' } })).status, 'deleted');
  setup.users.set('disabled', { email: 'member@example.com', disabled: true });
  setup.records.set('memberApprovals/disabled', { status: 'approved' });
  assert.equal((await setup.handlers.getMemberAccess({ auth: { uid: 'disabled' } })).status, 'rejected');
});

test('review validates decision and target', async () => {
  const setup = fixture();
  await assert.rejects(() => setup.handlers.reviewMember({ auth: { uid: 'admin' }, data: { uid: 'missing', status: 'approved' } }), error => error.code === 'not-found');
  await assert.rejects(() => setup.handlers.reviewMember({ auth: { uid: 'admin' }, data: { uid: 'new-user', status: 'admin' } }), error => error.code === 'invalid-argument');
});

test('accounts of any age require explicit approval', async () => {
  const setup = fixture();
  setup.users.set('legacy', { email: 'legacy@example.com', metadata: { creationTime: '2026-11-01T00:00:00Z' } });
  setup.users.set('direct', { email: 'direct@example.com', metadata: { creationTime: '2026-11-06T00:00:00Z' } });
  assert.equal((await setup.handlers.getMemberAccess({ auth: { uid: 'legacy' } })).status, 'pending');
  assert.equal(setup.records.get('memberApprovals/legacy').reviewedBy, undefined);
  assert.equal((await setup.handlers.getMemberAccess({ auth: { uid: 'direct' }, data: { status: 'approved', uid: 'legacy' } })).status, 'pending');
  setup.records.set('memberApprovals/legacy', { status: 'rejected' });
  assert.equal((await setup.handlers.getMemberAccess({ auth: { uid: 'legacy' } })).status, 'rejected');
  assert.equal((await setup.handlers.getMemberAccess({ auth: { uid: 'admin' } })).status, 'approved');
});

test('pending accounts and anonymous callers cannot obtain calendar feeds', async () => {
  const setup = fixture();
  setup.records.set('memberApprovals/pending', { status: 'pending' });
  await assert.rejects(() => setup.handlers.getMemberAccess({}), error => error.code === 'unauthenticated');
  await assert.rejects(() => setup.handlers.getMemberCalendarFeed({}), error => error.code === 'unauthenticated');
  await assert.rejects(() => setup.handlers.getMemberCalendarFeed({ auth: { uid: 'pending' } }), error => error.code === 'permission-denied');
});

test('public first-admin bootstrap cannot bypass approval', async () => {
  const setup = fixture();
  await assert.rejects(() => setup.handlers.bootstrapFirstAdmin({ data: { uid: 'new-user' } }), error => error.code === 'failed-precondition');
});

test('member data rules require server-owned approval and deny client approval writes', () => {
  const rules = fs.readFileSync(path.join(__dirname, '../firestore.rules'), 'utf8');
  assert.match(rules, /match \/memberApprovals\/\{uid\}[\s\S]*?allow write: if false;/);
  assert.match(rules, /match \/posts\/\{postId\}\s*\{\s*allow read: if isMember\(\);/);
  assert.match(rules, /match \/members\/\{uid\}[\s\S]*?allow read: if isMember\(\)/);
  assert.match(rules, /memberApprovals\/\$\(request.auth.uid\)\)\.data.status == 'approved'/);
  const storage = fs.readFileSync(path.join(__dirname, '../storage.rules'), 'utf8');
  assert.match(storage, /isAdmin\(\) && isImage\(\)/);
  assert.match(storage, /isMember\(\) && request.auth.uid == uid && isImage\(\)/);
});

test('signup removes the shared password and all portal scripts parse', () => {
  for (const page of ['signup', 'login', 'members', 'profile', 'admin']) {
    const html = fs.readFileSync(path.join(__dirname, '../dist/' + page + '.html'), 'utf8');
    for (const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new vm.Script(match[1]);
    if (page === 'signup') assert.doesNotMatch(html, /lodgePassword|signInWithEmailAndPassword/);
    if (page === 'members' || page === 'profile') assert.match(html, /if \(!await window.lodgeRequireMember\(user\)\) return;/);
  }
});

test('portal guard fails closed for pending, rejected, signed-out, and failed checks', async () => {
  for (const status of ['approved', 'pending', 'rejected', 'deleting', 'deleted', 'error', 'signed-out']) {
    const redirects = [];
    const user = status === 'signed-out' ? null : { uid: 'member' };
    const context = {
      window: { location: { replace: url => redirects.push(url) } },
      document: { getElementById: () => ({ style: {} }) },
      firebase: {
        auth: () => ({ currentUser: user }),
        firestore: () => ({ doc: () => ({ get: async () => ({ exists: false }), onSnapshot: () => () => {} }) }),
        app: () => ({ functions: () => ({ httpsCallable: () => async () => {
          if (status === 'error') throw new Error('offline');
          return { data: { status } };
        } }) })
      }
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/member-access.js'), 'utf8'), context);
    assert.equal(await context.window.lodgeRequireMember(user), status === 'approved');
    assert.equal(redirects.length, status === 'approved' ? 0 : 1);
  }
});

test('an open portal hides and signs out when approval is removed', async () => {
  let approvalChanged;
  let signedOut = false;
  const elements = { portalPage: { style: {} }, portalNav: { style: {} } };
  const redirects = [];
  const user = { uid: 'member' };
  const context = {
    window: { location: { replace: url => redirects.push(url) } },
    document: { getElementById: id => elements[id] },
    firebase: {
      auth: () => ({ currentUser: user, signOut: async () => { signedOut = true; } }),
      app: () => ({ functions: () => ({ httpsCallable: () => async () => ({ data: { status: 'approved' } }) }) }),
      firestore: () => ({ doc: () => ({
        get: async () => ({ exists: false }),
        onSnapshot: callback => { approvalChanged = callback; return () => {}; }
      }) })
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/member-access.js'), 'utf8'), context);
  assert.equal(await context.window.lodgeRequireMember(user), true);
  approvalChanged({ exists: true, data: () => ({ status: 'deleting' }) });
  assert.equal(elements.portalPage.style.display, 'none');
  assert.equal(elements.portalNav.style.display, 'none');
  assert.equal(signedOut, true);
  await Promise.resolve();
  assert.equal(redirects[0], 'login.html');
});

test('Firebase rules enforce approval for direct SDK access', {
  skip: !process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST
}, async () => {
  const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
  const { doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, query, where, orderBy, serverTimestamp } = require('firebase/firestore');
  const { ref, uploadBytes, deleteObject } = require('firebase/storage');
  const environment = await initializeTestEnvironment({
    projectId: 'demo-lodge',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '../firestore.rules'), 'utf8') },
    storage: { rules: fs.readFileSync(path.join(__dirname, '../storage.rules'), 'utf8') }
  });
  try {
    await environment.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      for (const status of ['pending', 'approved', 'rejected', 'deleting', 'deleted']) {
        await setDoc(doc(db, 'memberApprovals', status), { status, requestedAt: serverTimestamp() });
      }
      await setDoc(doc(db, 'admins/admin'), {});
      await setDoc(doc(db, 'members/private'), { displayName: 'Private Member', isPublic: false });
      await setDoc(doc(db, 'members/public'), { displayName: 'Public Member', isPublic: true });
      await setDoc(doc(db, 'posts/private'), { uid: 'approved', displayName: 'Member', text: 'Private post', createdAt: serverTimestamp() });
    });

    for (const uid of [null, 'pending', 'rejected', 'deleting', 'deleted', 'missing', 'approved', 'admin']) {
      const context = uid ? environment.authenticatedContext(uid) : environment.unauthenticatedContext();
      const db = context.firestore();
      const memberCheck = uid === 'approved' || uid === 'admin' ? assertSucceeds : assertFails;
      await memberCheck(getDocs(collection(db, 'posts')));
      await memberCheck(getDoc(doc(db, 'members/private')));
      await memberCheck(getDocs(collection(db, 'members')));
      await assertSucceeds(getDocs(query(collection(db, 'members'), where('isPublic', '==', true))));
      await memberCheck(setDoc(doc(db, 'members', uid || 'anonymous'), { displayName: 'Member' }));
      await memberCheck(setDoc(doc(db, 'posts', uid || 'anonymous'), { uid: uid || 'anonymous', displayName: 'Member', text: 'Hello', createdAt: serverTimestamp() }));
      if (uid !== 'admin') {
        await assertFails(setDoc(doc(db, 'admins', uid || 'anonymous'), {}));
        await assertFails(getDocs(collection(db, 'memberApprovals')));
      } else {
        await assertSucceeds(getDocs(query(collection(db, 'memberApprovals'), orderBy('requestedAt', 'desc'))));
      }
      await assertFails(setDoc(doc(db, 'memberApprovals', uid || 'anonymous'), { status: 'approved' }));
      await assertFails(updateDoc(doc(db, 'memberApprovals/pending'), { status: 'approved' }));
      await assertFails(deleteDoc(doc(db, 'memberApprovals/pending')));
      await memberCheck(uploadBytes(ref(context.storage(), 'profile-photos/' + (uid || 'anonymous') + '/test.png'), new Uint8Array([1]), { contentType: 'image/png' }));
      await (uid === 'admin' ? assertSucceeds : assertFails)(uploadBytes(ref(context.storage(), 'news/' + (uid || 'anonymous') + '.png'), new Uint8Array([1]), { contentType: 'image/png' }));
    }
    const adminImage = ref(environment.authenticatedContext('admin').storage(), 'about/test.png');
    await assertSucceeds(uploadBytes(adminImage, new Uint8Array([1]), { contentType: 'image/png' }));
    await assertSucceeds(deleteObject(adminImage));
    await assertFails(uploadBytes(ref(environment.authenticatedContext('approved').storage(), 'about/test.png'), new Uint8Array([1]), { contentType: 'image/png' }));
    const pendingDb = environment.authenticatedContext('pending').firestore();
    await assertSucceeds(getDoc(doc(pendingDb, 'memberApprovals/pending')));
    await assertFails(getDoc(doc(pendingDb, 'memberApprovals/approved')));
    const approvedDb = environment.authenticatedContext('approved').firestore();
    await assertFails(setDoc(doc(approvedDb, 'members/private'), { displayName: 'Hijacked' }));
    await assertFails(updateDoc(doc(approvedDb, 'members/approved'), { displayName: '' }));
    await assertFails(updateDoc(doc(approvedDb, 'posts/private'), { uid: 'pending' }));
    await assertFails(setDoc(doc(approvedDb, 'posts/forged'), { uid: 'admin', displayName: 'Admin', text: 'forged', createdAt: serverTimestamp() }));
  } finally {
    await environment.cleanup();
  }
});

test('real Firebase Auth rejects sign-in after admin deletes a signup request', {
  skip: !process.env.FIREBASE_AUTH_EMULATOR_HOST || !process.env.FIRESTORE_EMULATOR_HOST
}, async () => {
  const { initializeApp, deleteApp } = require('firebase-admin/app');
  const { getAuth } = require('firebase-admin/auth');
  const { getFirestore, FieldValue } = require('firebase-admin/firestore');
  const { initializeTestEnvironment } = require('@firebase/rules-unit-testing');
  const projectId = 'demo-lodge';
  const app = initializeApp({ projectId }, 'membership-deletion-test');
  const auth = getAuth(app);
  const db = getFirestore(app);
  const environment = await initializeTestEnvironment({
    projectId,
    firestore: { rules: fs.readFileSync(path.join(__dirname, '../firestore.rules'), 'utf8') }
  });
  const context = {
    exports: {}, process, console,
    require: name => {
      if (name === './calendar') return require(name);
      if (name === './site-config.json') return require(name);
      if (name === 'firebase-functions/v2/https') return {
        onCall: (options, handler) => handler,
        onRequest: (options, handler) => handler,
        HttpsError: require(name).HttpsError
      };
      if (name === 'firebase-admin/app') return { initializeApp: () => app };
      if (name === 'firebase-admin/auth') return { getAuth: () => auth };
      if (name === 'firebase-admin/firestore') return {
        getFirestore: () => ({
          doc: documentPath => db.doc(documentPath),
          runTransaction: handler => db.runTransaction(transaction => Promise.resolve(handler(transaction)))
        }),
        FieldValue
      };
      return require(name);
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8'), context);
  const email = 'delete-test-' + Date.now() + '@example.com';
  const password = 'emulator-test-password';
  const signIn = () => fetch('http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST
    + '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-key', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  let admin;
  let uid;
  try {
    admin = await auth.createUser({ email: 'admin-' + email, password });
    await db.doc('admins/' + admin.uid).set({});
    ({ uid } = await context.exports.createMember({ data: { email, password, displayName: 'Deletion Test' } }));
    const before = await signIn();
    assert.equal(before.status, 200);
    const { idToken } = await before.json();
    assert.equal((await context.exports.getMemberAccess({ auth: { uid } })).status, 'pending');
    await context.exports.reviewMember({ auth: { uid: admin.uid }, data: { uid, status: 'rejected' } });
    await assert.rejects(() => auth.getUser(uid), error => error.code === 'auth/user-not-found');
    assert.equal((await context.exports.getMemberAccess({ auth: { uid } })).status, 'deleted');
    const after = await signIn();
    assert.equal(after.status, 400);
    assert.match((await after.json()).error.message, /EMAIL_NOT_FOUND|INVALID_LOGIN_CREDENTIALS/);
    const staleTokenRead = await fetch('http://' + process.env.FIRESTORE_EMULATOR_HOST
      + '/v1/projects/' + projectId + '/databases/(default)/documents/posts', {
      headers: { Authorization: 'Bearer ' + idToken }
    });
    assert.equal(staleTokenRead.status, 403);
    const marker = (await db.doc('memberApprovals/' + uid).get()).data();
    assert.equal(marker.status, 'deleted');
    assert.equal(marker.email, undefined);
  } finally {
    if (uid) {
      await auth.deleteUser(uid).catch(() => {});
      await db.doc('memberApprovals/' + uid).delete();
    }
    if (admin) {
      await auth.deleteUser(admin.uid);
      await db.doc('admins/' + admin.uid).delete();
    }
    await environment.cleanup();
    await deleteApp(app);
  }
});