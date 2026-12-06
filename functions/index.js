'use strict';

// v2 callable API — fully compatible with the Firebase JS compat SDK (httpsCallable)
const crypto = require('crypto');
const ipaddr = require('ipaddr.js');
const nodemailer = require('nodemailer');
const { defineSecret } = require('firebase-functions/params');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

initializeApp();

const REGION = 'us-central1';
const PROJECT_ID = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || 'demo-lodge';
const SITE = require('./site-config.json');
const { dateKey, eventStart } = require('./calendar');
const FEED_COLLECTION = 'calendarFeeds';
const CAL_TZ = SITE.timeZone;

// Runtime config replacement using params/secrets.
const SMTP_HOST = defineSecret('SMTP_HOST');
const SMTP_PORT = defineSecret('SMTP_PORT');
const SMTP_USER = defineSecret('SMTP_USER');
const SMTP_PASS = defineSecret('SMTP_PASS');
const SMTP_FROM = defineSecret('SMTP_FROM');
const SMTP_SECURE = defineSecret('SMTP_SECURE');

function pad2(value) {
  return String(value).padStart(2, '0');
}

function formatUtcIcs(date) {
  return date.getUTCFullYear()
    + pad2(date.getUTCMonth() + 1)
    + pad2(date.getUTCDate())
    + 'T'
    + pad2(date.getUTCHours())
    + pad2(date.getUTCMinutes())
    + pad2(date.getUTCSeconds())
    + 'Z';
}


function escapeIcsText(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function parseEventTime(value) {
  var match = String(value || '').trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  var hours;
  var minutes;
  var meridiem;

  if (!match) {
    return null;
  }

  hours = parseInt(match[1], 10);
  minutes = parseInt(match[2] || '0', 10);
  meridiem = (match[3] || '').toUpperCase();

  if (minutes > 59) {
    return null;
  }

  if (meridiem) {
    if (hours < 1 || hours > 12) {
      return null;
    }
    if (hours === 12) {
      hours = 0;
    }
    if (meridiem === 'PM') {
      hours += 12;
    }
  } else if (hours > 23) {
    return null;
  }

  return { hours: hours, minutes: minutes };
}

function buildCalendarDescription(eventData) {
  var lines = [];

  if (eventData.type) {
    lines.push('Type: ' + eventData.type);
  }
  if (eventData.time) {
    lines.push('Time: ' + eventData.time + (eventData.timeNote ? ' (' + eventData.timeNote + ')' : ''));
  } else if (eventData.timeNote) {
    lines.push('Time Note: ' + eventData.timeNote);
  }
  if (eventData.location) {
    lines.push('Location: ' + eventData.location);
  }
  if (eventData.description) {
    if (lines.length) {
      lines.push('');
    }
    lines.push(String(eventData.description).trim());
  }

  return lines.join('\n');
}

function buildCalendarEvent(doc) {
  var data = doc.data() || {};
  var eventDate = data.date && data.date.toDate ? data.date.toDate() : null;
  var timeParts;
  var startDate;
  var endDate;
  var lines;
  var updatedAt;

  if (!data.active || !eventDate) {
    return null;
  }

  timeParts = parseEventTime(data.time);
  updatedAt = data.updatedAt && data.updatedAt.toDate ? data.updatedAt.toDate() : (data.createdAt && data.createdAt.toDate ? data.createdAt.toDate() : new Date());
  lines = [
    'BEGIN:VEVENT',
    'UID:' + doc.id + '@' + PROJECT_ID + '.calendar',
    'DTSTAMP:' + formatUtcIcs(new Date()),
    'LAST-MODIFIED:' + formatUtcIcs(updatedAt),
    'SUMMARY:' + escapeIcsText(data.title || 'Lodge Event')
  ];

  if (timeParts) {
    startDate = eventStart(eventDate, timeParts.hours, timeParts.minutes, CAL_TZ);
    endDate = new Date(startDate.getTime() + (90 * 60 * 1000));
    lines.push('DTSTART:' + formatUtcIcs(startDate));
    lines.push('DTEND:' + formatUtcIcs(endDate));
  } else {
    const day = dateKey(eventDate, CAL_TZ);
    endDate = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6)) + 1));
    lines.push('DTSTART;VALUE=DATE:' + day);
    lines.push('DTEND;VALUE=DATE:' + dateKey(endDate, 'UTC'));
  }

  if (data.location) {
    lines.push('LOCATION:' + escapeIcsText(data.location));
  }
  if (data.description || data.time || data.timeNote || data.type) {
    lines.push('DESCRIPTION:' + escapeIcsText(buildCalendarDescription(data)));
  }

  lines.push('STATUS:CONFIRMED');
  lines.push('END:VEVENT');
  return lines.join('\r\n');
}

function buildCalendarUrl(token, scheme) {
  if (process.env.FUNCTIONS_EMULATOR === 'true') {
    return (scheme === 'webcal' ? 'webcal' : 'http') + '://127.0.0.1:5001/'
      + PROJECT_ID + '/' + REGION + '/memberCalendarFeed?token=' + encodeURIComponent(token);
  }
  return scheme
    + '://'
    + REGION
    + '-'
    + PROJECT_ID
    + '.cloudfunctions.net/memberCalendarFeed?token='
    + encodeURIComponent(token);
}


// ── Member sign-up ────────────────────────────────────────────────────────────
exports.createMember = onCall({ region: REGION }, async (request) => {
  const { email, password, displayName } = request.data || {};

  if (typeof email !== 'string' || !email.trim()
      || typeof password !== 'string' || password.length < 6
      || typeof displayName !== 'string' || !displayName.trim() || displayName.trim().length > 60) {
    throw new HttpsError('invalid-argument', 'All fields are required.');
  }

  let user;
  try {
    user = await getAuth().createUser({
      email: email.trim(),
      password: password,
      displayName: displayName.trim(),
    });
    await getFirestore().doc('memberApprovals/' + user.uid).create({
      email: user.email,
      displayName: user.displayName,
      status: 'pending',
      requestedAt: FieldValue.serverTimestamp(),
    });
    return { uid: user.uid, status: 'pending' };
  } catch (err) {
    if (user) {
      await getAuth().deleteUser(user.uid).catch(cleanupError => console.error('Signup cleanup failed', cleanupError.code));
    }
    if (err.code === 'auth/email-already-exists') {
      throw new HttpsError('already-exists', 'An account with this email already exists.');
    }
    if (err.code === 'auth/weak-password') {
      throw new HttpsError('invalid-argument', 'Password must be at least 6 characters.');
    }
    if (err.code === 'auth/invalid-email') {
      throw new HttpsError('invalid-argument', 'Please enter a valid email address.');
    }
    throw new HttpsError('internal', 'Account creation failed. Please try again.');
  }
});

exports.reviewMember = onCall({ region: REGION }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be signed in.');
  }
  const db = getFirestore();
  if (!(await db.doc('admins/' + request.auth.uid).get()).exists) {
    throw new HttpsError('permission-denied', 'You are not an admin.');
  }
  const { uid, status } = request.data || {};
  if (typeof uid !== 'string' || !uid || uid.includes('/') || !['approved', 'rejected'].includes(status)) {
    throw new HttpsError('invalid-argument', 'A valid member and decision are required.');
  }
  const approval = db.doc('memberApprovals/' + uid);
  await db.runTransaction(async transaction => {
    const targetAdmin = await transaction.get(db.doc('admins/' + uid));
    const snapshot = await transaction.get(approval);
    if (uid === request.auth.uid || targetAdmin.exists) {
      throw new HttpsError('failed-precondition', 'Admin accounts cannot be deleted or reviewed here.');
    }
    if (!snapshot.exists) {
      throw new HttpsError('not-found', 'Signup request not found.');
    }
    if (status === 'approved' && ['deleting', 'deleted'].includes(snapshot.data().status)) {
      throw new HttpsError('failed-precondition', 'This account is being deleted or has already been deleted.');
    }
    transaction.update(approval, {
      status: status === 'rejected' ? 'deleting' : status,
      reviewedAt: FieldValue.serverTimestamp(),
      reviewedBy: request.auth.uid,
    });
  });

  if (status === 'rejected') {
    try {
      await getAuth().deleteUser(uid);
    } catch (err) {
      if (err.code !== 'auth/user-not-found') {
        console.error('Member account deletion failed', err.code);
        throw new HttpsError('internal', 'Access is blocked, but account deletion failed. Retry deleting this request.');
      }
    }
    await db.runTransaction(async transaction => {
      transaction.delete(db.doc('members/' + uid));
      transaction.delete(db.doc(FEED_COLLECTION + '/' + uid));
      transaction.set(approval, {
        status: 'deleted',
        reviewedAt: FieldValue.serverTimestamp(),
        reviewedBy: request.auth.uid,
      });
    });
  }
  return { success: true };
});

async function getMemberStatus(uid) {
  let user;
  try {
    user = await getAuth().getUser(uid);
  } catch (err) {
    if (err.code === 'auth/user-not-found') return 'deleted';
    throw err;
  }
  if (user.disabled) return 'rejected';
  const db = getFirestore();
  if ((await db.doc('admins/' + uid).get()).exists) {
    return 'approved';
  }
  const approval = db.doc('memberApprovals/' + uid);
  let snapshot = await approval.get();
  if (snapshot.exists) return snapshot.data().status;
  if (!user.email) return 'rejected';
  try {
    await approval.create({
      email: user.email,
      displayName: user.displayName || user.email,
      status: 'pending',
      requestedAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    if (err.code !== 6 && err.code !== 'already-exists') throw err;
  }
  snapshot = await approval.get();
  return snapshot.data().status;
}

exports.getMemberAccess = onCall({ region: REGION }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be signed in.');
  }
  return { status: await getMemberStatus(request.auth.uid) };
});

exports.bootstrapFirstAdmin = onCall({ region: REGION }, async () => {
  throw new HttpsError('failed-precondition', 'Initial admin setup is closed. Contact an existing admin or the Firebase project owner.');
});

// ── Add an admin (existing admins only) ──────────────────────────────────────
exports.addAdmin = onCall({ region: REGION }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be signed in.');
  }

  const db = getFirestore();
  const callerDoc = await db.doc('admins/' + request.auth.uid).get();
  if (!callerDoc.exists) {
    throw new HttpsError('permission-denied', 'You are not an admin.');
  }

  const { uid } = request.data || {};
  if (!uid) {
    throw new HttpsError('invalid-argument', 'UID is required.');
  }

  let userRecord;
  try {
    userRecord = await getAuth().getUser(uid);
  } catch (err) {
    throw new HttpsError('not-found', 'No user account found with that UID.');
  }

  await db.doc('admins/' + uid).set({
    email: userRecord.email || '',
    displayName: userRecord.displayName || '',
    addedAt: FieldValue.serverTimestamp(),
    addedBy: request.auth.uid,
  });

  return { success: true, displayName: userRecord.displayName, email: userRecord.email };
});

// ── Remove an admin (existing admins only) ────────────────────────────────────
exports.removeAdmin = onCall({ region: REGION }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be signed in.');
  }

  const db = getFirestore();
  const callerDoc = await db.doc('admins/' + request.auth.uid).get();
  if (!callerDoc.exists) {
    throw new HttpsError('permission-denied', 'You are not an admin.');
  }

  const { uid } = request.data || {};
  if (!uid) {
    throw new HttpsError('invalid-argument', 'UID is required.');
  }
  if (uid === request.auth.uid) {
    throw new HttpsError('invalid-argument', 'You cannot remove yourself as admin.');
  }

  await db.doc('admins/' + uid).delete();
  return { success: true };
});

// ── Member calendar subscription feed ──────────────────────────────────────
exports.getMemberCalendarFeed = onCall({ region: REGION }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be signed in.');
  }
  if (await getMemberStatus(request.auth.uid) !== 'approved') {
    throw new HttpsError('permission-denied', 'Admin approval is required.');
  }
  const db = getFirestore();
  const feedRef = db.doc(FEED_COLLECTION + '/' + request.auth.uid);
  let token;
  let feedSnap;

  feedSnap = await feedRef.get();
  if (feedSnap.exists && feedSnap.get('token')) {
    token = feedSnap.get('token');
  } else {
    token = crypto.randomBytes(24).toString('hex');
    await feedRef.set({
      token: token,
      uid: request.auth.uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
  }

  return {
    httpsUrl: buildCalendarUrl(token, 'https'),
    webcalUrl: buildCalendarUrl(token, 'webcal')
  };
});

exports.memberCalendarFeed = onRequest({ region: REGION }, async (req, res) => {
  const db = getFirestore();
  const token = String(req.query.token || '').trim();
  const today = new Date();
  const cutoff = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30);
  let tokenSnap;
  let eventsSnap;
  let eventBlocks;

  if (!token) {
    res.status(403).set('Content-Type', 'text/plain; charset=utf-8').send('Missing calendar token.');
    return;
  }

  tokenSnap = await db.collection(FEED_COLLECTION).where('token', '==', token).limit(1).get();
  if (tokenSnap.empty) {
    res.status(403).set('Content-Type', 'text/plain; charset=utf-8').send('Invalid calendar token.');
    return;
  }

  const ownerUid = tokenSnap.docs[0].data().uid;
  if (!ownerUid || await getMemberStatus(ownerUid) !== 'approved') {
    res.status(403).set('Content-Type', 'text/plain; charset=utf-8').send('Member access is not approved.');
    return;
  }

  eventsSnap = await db.collection('events').orderBy('date', 'asc').get();
  eventBlocks = [];
  eventsSnap.forEach((doc) => {
    const data = doc.data() || {};
    const eventDate = data.date && data.date.toDate ? data.date.toDate() : null;
    const block = eventDate && eventDate >= cutoff ? buildCalendarEvent(doc) : null;

    if (block) {
      eventBlocks.push(block);
    }
  });

  res.status(200);
  res.set('Content-Type', 'text/calendar; charset=utf-8');
  res.set('Content-Disposition', 'inline; filename="lodge-events.ics"');
  res.set('Cache-Control', 'private, max-age=900');
  res.send([
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Generic Lodge//Member Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:' + escapeIcsText(SITE.name + ' Events'),
    'X-WR-TIMEZONE:' + CAL_TZ,
    'REFRESH-INTERVAL;VALUE=DURATION:PT12H',
    'X-PUBLISHED-TTL:PT12H'
  ].concat(eventBlocks).concat(['END:VCALENDAR']).join('\r\n'));
});

// ── Rental inquiry email alerts ───────────────────────────────────────────────
exports.notifyRentalInquiry = onCall({
  region: REGION,
  secrets: [SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_SECURE]
}, async (request) => {
  const db = getFirestore();
  const host = String(SMTP_HOST.value() || '').trim();
  const user = String(SMTP_USER.value() || '').trim();
  const pass = String(SMTP_PASS.value() || '').trim();
  const port = parseInt(String(SMTP_PORT.value() || '587').trim(), 10);
  const from = String(SMTP_FROM.value() || user).trim();
  const secure = String(SMTP_SECURE.value() || 'false').trim().toLowerCase() === 'true';
  const payload = request.data || {};
  const limits = { name: 80, phone: 30, email: 120, preferredDate: 20, startTime: 10, endTime: 10, eventType: 80, additionalDetails: 1500 };
  const required = ['name', 'phone', 'email', 'preferredDate'];
  const d = {};
  for (const [field, maxLength] of Object.entries(limits)) {
    const value = payload[field];
    if (typeof value !== 'string' || value.length > maxLength || (required.includes(field) && !value.trim())) {
      throw new HttpsError('invalid-argument', 'Please check the inquiry fields.');
    }
    d[field] = value.trim();
  }
  const allowedNeeds = ['Lodge Room', 'Fellowship Hall', 'Kitchen', 'Bar Area', 'Entire Building'];
  if (!Number.isInteger(payload.partySize) || payload.partySize < 1 || payload.partySize > 500
      || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)
      || d.phone.replace(/\D/g, '').length !== 10
      || !/^\d{4}-\d{2}-\d{2}$/.test(d.preferredDate)
      || !Array.isArray(payload.rentalNeeds) || !payload.rentalNeeds.length
      || payload.rentalNeeds.length > allowedNeeds.length
      || payload.rentalNeeds.some(need => !allowedNeeds.includes(need))) {
    throw new HttpsError('invalid-argument', 'Please check the inquiry fields.');
  }
  d.partySize = payload.partySize;
  d.rentalNeeds = [...new Set(payload.rentalNeeds)];
  d.status = 'new';
  d.createdAt = FieldValue.serverTimestamp();

  if (!host || !user || !pass) {
    throw new HttpsError('failed-precondition', 'SMTP is not configured.');
  }
  const forwardedAddresses = request.rawRequest && request.rawRequest.ips;
  const address = Array.isArray(forwardedAddresses) && forwardedAddresses.length
    ? forwardedAddresses[forwardedAddresses.length - 1]
    : request.rawRequest && request.rawRequest.ip;
  if (!address || !ipaddr.isValid(address)) {
    throw new HttpsError('unavailable', 'Unable to verify this request. Please try again later.');
  }
  const parsedAddress = ipaddr.process(address);
  const network = parsedAddress.kind() === 'ipv6'
    ? parsedAddress.parts.slice(0, 4).map(part => part.toString(16)).join(':') + '::/64'
    : parsedAddress.toString();
  const networkHash = crypto.createHash('sha256').update(PROJECT_ID + ':rental:' + network).digest('hex');
  const rateRef = db.doc('rentalRateLimits/' + networkHash);
  const inquiryRef = db.collection('rentalInquiries').doc();
  const docId = inquiryRef.id;
  const now = Date.now();
  const shortWindow = 15 * 60 * 1000;
  const dailyWindow = 24 * 60 * 60 * 1000;
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(rateRef);
    const previous = snapshot.exists ? snapshot.data() : {};
    const shortActive = Number.isFinite(previous.shortStart) && now - previous.shortStart < shortWindow;
    const dailyActive = Number.isFinite(previous.dailyStart) && now - previous.dailyStart < dailyWindow;
    const shortCount = shortActive ? previous.shortCount : 0;
    const dailyCount = dailyActive ? previous.dailyCount : 0;
    if (shortCount >= 3 || dailyCount >= 10) {
      throw new HttpsError('resource-exhausted', 'Too many rental requests. Please try again later.');
    }
    transaction.set(rateRef, {
      shortStart: shortActive ? previous.shortStart : now,
      shortCount: shortCount + 1,
      dailyStart: dailyActive ? previous.dailyStart : now,
      dailyCount: dailyCount + 1,
      expiresAt: new Date(now + dailyWindow)
    });
    transaction.set(inquiryRef, d);
  });

  const alertsSnap = await db.doc('adminSettings/rentalAlerts').get();
  const emails = alertsSnap.exists ? (alertsSnap.data().emails || []) : [];

  if (!emails.length) {
    console.error('Rental inquiry alert has no configured recipients.', { docId: docId });
    throw new HttpsError('failed-precondition', 'Your inquiry was saved, but email alerts are not configured. Please do not submit it again.');
  }

  const needs = Array.isArray(d.rentalNeeds) ? d.rentalNeeds.join(', ') : '';
  const adminUrl = 'https://' + PROJECT_ID + '.web.app/admin.html';

  const subject = 'New Rental Inquiry: ' + (d.name || 'Unknown') +
                  ' \u2014 ' + (d.preferredDate || 'Date TBD');

  const textBody = [
    'New Rental Inquiry \u2014 ' + SITE.name + ' #' + SITE.number,
    '=====================================================',
    '',
    'Name:            ' + (d.name || ''),
    'Phone:           ' + (d.phone || ''),
    'Email:           ' + (d.email || ''),
    'Party Size:      ' + (d.partySize || ''),
    'Preferred Date:  ' + (d.preferredDate || ''),
    'Start / End:     ' + (d.startTime || '') + ' \u2013 ' + (d.endTime || ''),
    'Event Type:      ' + (d.eventType || ''),
    'Spaces Needed:   ' + needs,
    '',
    'Additional Details:',
    d.additionalDetails || '(none)',
    '',
    'Review in Admin Panel: ' + adminUrl
  ].join('\n');

  const esc = (s) => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const htmlBody = '<div style="font-family:sans-serif;max-width:600px">' +
    '<h2 style="color:#1a2744;margin-bottom:4px">New Rental Inquiry</h2>' +
    '<p style="color:#888;margin-top:0">' + esc(SITE.name + ' #' + SITE.number) + '</p>' +
    '<table style="border-collapse:collapse;font-size:14px;width:100%">' +
      '<tr><td style="padding:5px 14px 5px 0;color:#555;font-weight:bold;white-space:nowrap">Name</td><td style="padding:5px 0">' + esc(d.name) + '</td></tr>' +
      '<tr><td style="padding:5px 14px 5px 0;color:#555;font-weight:bold;white-space:nowrap">Phone</td><td style="padding:5px 0">' + esc(d.phone) + '</td></tr>' +
      '<tr><td style="padding:5px 14px 5px 0;color:#555;font-weight:bold;white-space:nowrap">Email</td><td style="padding:5px 0">' + esc(d.email) + '</td></tr>' +
      '<tr><td style="padding:5px 14px 5px 0;color:#555;font-weight:bold;white-space:nowrap">Party Size</td><td style="padding:5px 0">' + esc(d.partySize) + '</td></tr>' +
      '<tr><td style="padding:5px 14px 5px 0;color:#555;font-weight:bold;white-space:nowrap">Preferred Date</td><td style="padding:5px 0">' + esc(d.preferredDate) + '</td></tr>' +
      '<tr><td style="padding:5px 14px 5px 0;color:#555;font-weight:bold;white-space:nowrap">Start / End</td><td style="padding:5px 0">' + esc(d.startTime) + ' \u2013 ' + esc(d.endTime) + '</td></tr>' +
      '<tr><td style="padding:5px 14px 5px 0;color:#555;font-weight:bold;white-space:nowrap">Event Type</td><td style="padding:5px 0">' + esc(d.eventType) + '</td></tr>' +
      '<tr><td style="padding:5px 14px 5px 0;color:#555;font-weight:bold;white-space:nowrap">Spaces Needed</td><td style="padding:5px 0">' + esc(needs) + '</td></tr>' +
    '</table>' +
    (d.additionalDetails ? '<p style="margin-top:14px"><strong>Additional Details:</strong><br>' + esc(d.additionalDetails) + '</p>' : '') +
    '<p style="margin-top:22px"><a href="' + adminUrl + '" style="background:#c9a84c;color:#fff;padding:10px 22px;text-decoration:none;border-radius:4px;font-weight:bold;display:inline-block">Review in Admin Panel</a></p>' +
    '</div>';

  // Local development never sends messages, even if real credentials are present.
  const transporter = nodemailer.createTransport(process.env.FUNCTIONS_EMULATOR === 'true' ? { jsonTransport: true } : {
    host: host,
    port: Number.isFinite(port) ? port : 587,
    secure: secure,
    auth: { user: user, pass: pass }
  });

  try {
    await transporter.sendMail({
      from: '"Lodge Website" <' + from + '>',
      to: emails.join(', '),
      subject: subject,
      text: textBody,
      html: htmlBody
    });
  } catch (err) {
    console.error('Rental inquiry SMTP delivery failed.', {
      docId: docId,
      code: err.code || 'unknown',
      responseCode: err.responseCode || null,
      command: err.command || null
    });
    throw new HttpsError('internal', 'Your inquiry was saved, but the email alert could not be sent. Please do not submit it again.');
  }

  await inquiryRef.set({
    alertSentAt: FieldValue.serverTimestamp(),
    alertSentBy: 'callable'
  }, { merge: true });

  return { success: true, recipientCount: emails.length };
});

