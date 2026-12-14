// Student accounts: a Google or email sign-in tied to one student number and
// protected by a PIN that only this Worker checks.
//
//   GET  /student/status         {linked, pinSet, locked}
//   POST /student/claim          {studentNumber, fullNames, dateOfBirth}
//                                -> the student's details and a 10 minute ticket
//   POST /student/claim/accept   {ticket} -> ties the number to the account
//   POST /student/pin            {pin} sets the PIN (6 digits); changing it
//                                needs a sign-in within the last 5 minutes
//   POST /student/pin/verify     {pin} -> {pinUntil}; also sets the pinUntil
//                                claim the rules read
//   POST /student/signout        clears the pinUntil claim, so the next sign-in
//                                asks for the PIN again
//   POST /student/unlink         {studentNumber}  Registrar, Principal, Deputy
//
// Collections, written and read by this Worker only (default-deny blocks apps
// until the rules phase adds owner reads):
//   student_links/{uid}              studentId, studentNumber, studentKey
//   student_link_owners/{studentKey} uid (one account per number)
//   student_pins/{uid}               keyed hash of the PIN
//   claim_attempts/{key}_{window}    attempts, counted atomically per 15 minutes
//
// Secrets: STUDENT_PIN_KEY (`wrangler secret put STUDENT_PIN_KEY`) keys the
// PIN hashes and claim tickets. Never change it once students have PINs.

import { HttpError } from './common.js';
import { jsonBody, sameHash } from './device_common.js';
import { accountKind } from './account_kind.js';
import { followReentry } from './student_recovery.js';
import { deliver } from './approval_events.js';

const WINDOW_MS = 15 * 60 * 1000;
const UID_LIMIT = 5; // claim attempts per account per window
const NUMBER_LIMIT = 10; // claim attempts per student number per window
const PIN_LIMIT = 5; // PIN attempts per account per window
const TICKET_MS = 10 * 60 * 1000;
const PIN_SESSION_SECONDS = 12 * 60 * 60;
const REAUTH_SECONDS = 300;
const UNLINK_ROLES = ['registrar', 'principal', 'deputyPrincipal'];
const NO_MATCH = 'These details do not match. Check them or contact the Registrar.';

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

// Capitals, punctuation, extra spaces and word order do not matter (same
// rule as the fees check).
export const words = (text) =>
  String(text ?? '').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean).sort().join(' ');

// Same id as StudentNumber.bioKey in the app.
export const studentKey = (number) =>
  number.includes('/') ? number.replaceAll('/', '_') : `N_${number}`;

const windowId = () => Math.floor(Date.now() / WINDOW_MS);
export const counterPath = (key) => `claim_attempts/${key}_${windowId()}`;

async function hmac(env, purpose, value) {
  if (!env.STUDENT_PIN_KEY) {
    console.error('STUDENT_PIN_KEY is not set.');
    throw new HttpError(503, 'This service is unavailable. Try again.');
  }
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(env.STUDENT_PIN_KEY),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign(
    'HMAC', key, new TextEncoder().encode(`${purpose}:${value}`));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Counts the attempt before it is checked, so parallel guesses all count.
export async function countAttempt(env, tools, key, limit) {
  const used = await tools.increment(env, counterPath(key), 'failures', 1);
  if (used > limit) throw new HttpError(429, 'Too many tries. Try again in 15 minutes.');
}

export async function signedIn(request, env, tools) {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) throw new HttpError(401, 'Sign in to continue.');
  const claims = await tools.verifyIdTokenClaims(header.slice(7), env.FIREBASE_PROJECT_ID);
  if (claims.email_verified === false) throw new HttpError(403, 'Verify your email first.');
  return claims;
}

export async function findStudent(env, tools, number) {
  const rows = await tools.query(env, '', {
    from: [{ collectionId: 'students' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'studentNumber' }, op: 'EQUAL', value: { stringValue: number },
      },
    },
    limit: 1,
  });
  return rows[0] || null;
}

export const cleanNumber = (value) =>
  typeof value === 'string' ? value.trim().toUpperCase() : '';

// A ticket proves this account passed the check for this student: a signed
// payload {studentId, studentKey, expires}, bound to the account.
async function ticketFor(env, uid, payload) {
  const text = btoa(JSON.stringify(payload));
  return `${text}.${await hmac(env, 'claim-ticket', `${uid}|${text}`)}`;
}

async function readTicket(env, uid, ticket) {
  const [text, mac] = typeof ticket === 'string' ? ticket.split('.') : [];
  if (!text || !mac || !sameHash(mac, await hmac(env, 'claim-ticket', `${uid}|${text}`))) return null;
  try {
    const payload = JSON.parse(atob(text));
    return payload.expires > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- Status

export async function studentStatus(request, env, tools) {
  const { sub } = await signedIn(request, env, tools);
  const link = await followReentry(
    env, tools, sub, await tools.read(env, `student_links/${sub}`));
  const pin = link ? await tools.read(env, `student_pins/${sub}`) : null;
  const used = link
    ? Number((await tools.read(env, counterPath(`pin_${sub}`)))?.failures) || 0
    : 0;
  const claim = link ? null : await tools.read(env, `student_claims/${sub}`);
  return json({
    linked: !!link, pinSet: !!pin, locked: used >= PIN_LIMIT,
    pending: claim?.status === 'pending',
    rejectionReason: claim?.status === 'rejected' ? claim.reason : null,
  });
}

// ---------------------------------------------------------------- Claim

// A staff or tutor account never claims a student number.
export async function refuseStaff(env, tools, uid) {
  if (await accountKind(env, tools, uid) === 'staff') {
    throw new HttpError(403, 'A staff account cannot claim a student number.');
  }
}

export async function claimCheck(request, env, tools) {
  const { sub } = await signedIn(request, env, tools);
  const body = await jsonBody(request);
  const number = cleanNumber(body.studentNumber);
  if (!number || number.length > 80) throw new HttpError(400, 'Enter your student number.');
  const key = studentKey(number);
  await refuseStaff(env, tools, sub);

  await countAttempt(env, tools, `uid_${sub}`, UID_LIMIT);
  await countAttempt(env, tools, `num_${key}`, NUMBER_LIMIT);

  const student = await findStudent(env, tools, number);
  const bio = student ? await tools.read(env, `student_bio/${key}`) : null;
  const givenName = words(body.fullNames);
  // Evaluate everything before deciding, so timing does not say which part failed.
  const checks = [
    !!student && !student.movedToId,
    givenName.split(' ').length >= 2 && givenName === words(student?.name),
    typeof body.dateOfBirth === 'string' &&
      /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(body.dateOfBirth) &&
      body.dateOfBirth === bio?.dateOfBirth,
  ];
  if (!checks.every(Boolean)) throw new HttpError(403, NO_MATCH);

  const owner = await tools.read(env, `student_link_owners/${key}`);
  if (owner && owner.uid !== sub) {
    throw new HttpError(409, 'This student number is already linked to another account. Contact the Registrar.');
  }
  return json({
    student: {
      name: student.name,
      studentNumber: student.studentNumber,
      programType: student.programType ?? '',
      status: student.status ?? '',
    },
    ticket: await ticketFor(env, sub, {
      studentId: student.id, studentKey: key, expires: Date.now() + TICKET_MS,
    }),
  });
}

export async function claimAccept(request, env, tools) {
  const { sub } = await signedIn(request, env, tools);
  const body = await jsonBody(request);
  const ticket = await readTicket(env, sub, body.ticket);
  if (!ticket) throw new HttpError(403, 'This confirmation expired. Enter your details again.');
  const { studentId, studentKey: key } = ticket;
  await refuseStaff(env, tools, sub);

  const existing = await tools.read(env, `student_links/${sub}`);
  if (existing && existing.studentKey !== key) {
    throw new HttpError(409, 'This account is already linked to a student number.');
  }
  if (existing) return json({ linked: true });
  const waiting = await tools.read(env, `student_claims/${sub}`);
  if (waiting?.status === 'pending') {
    if (waiting.studentKey !== key) {
      throw new HttpError(409, 'You already have a request waiting.');
    }
    return json({ linked: false, pending: true });
  }

  const student = await tools.read(env, `students/${studentId}`);
  if (!student) throw new HttpError(403, NO_MATCH);

  // createDocument returns false when the number already has an owner.
  const created = await tools.createDocument(env, 'student_link_owners', key, {
    uid: sub, linkedAt: new Date(),
  });
  // An owner that is already this account is a retry after a failed save.
  if (!created && (await tools.read(env, `student_link_owners/${key}`))?.uid !== sub) {
    throw new HttpError(409, 'This student number is already linked to another account. Contact the Registrar.');
  }
  // No link yet: without one every student path stays closed.
  await tools.writeDocument(env, `student_claims/${sub}`, {
    studentId,
    studentNumber: student.studentNumber,
    studentKey: key,
    name: student.name ?? '',
    status: 'pending',
    requestedAt: new Date(),
  });
  await tellRegistrar(env, tools, sub, student);
  return json({ linked: false, pending: true });
}

async function tellRegistrar(env, tools, uid, student) {
  try {
    const staff = await tools.query(env, '', { from: [{ collectionId: 'staff' }] });
    const when = Date.now();
    for (const person of staff.filter((a) => a.role === 'registrar' && a.status === 'active')) {
      await deliver(env, tools, `claim_${uid}_${when}_${person.id}`, {
        toUid: person.id, kind: 'student_claim',
        title: 'Student account waiting',
        body: `${student.name} (${student.studentNumber}) is waiting to be verified.`,
        sensitive: true, fromUid: uid, fromName: student.name ?? 'Student',
      });
    }
  } catch (error) {
    // The claim is saved and listed for the Registrar either way.
    console.error('Claim notice failed', error.message);
  }
}

export async function pendingClaims(request, env, tools) {
  await requireLinkAdmin(request, env, tools);
  const rows = await tools.query(env, '', {
    from: [{ collectionId: 'student_claims' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'pending' },
      },
    },
  });
  return json({
    claims: rows.map((c) => ({ uid: c.id, name: c.name, studentNumber: c.studentNumber })),
  });
}

export async function decideClaim(request, env, tools) {
  const admin = await requireLinkAdmin(request, env, tools);
  const { uid, approve, reason } = await jsonBody(request);
  if (typeof uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(uid) ||
      typeof approve !== 'boolean') {
    throw new HttpError(400, 'Invalid request.');
  }
  const claim = await tools.read(env, `student_claims/${uid}`);
  if (claim?.status !== 'pending') throw new HttpError(404, 'That request is no longer waiting.');
  const owner = await tools.read(env, `student_link_owners/${claim.studentKey}`);
  if (approve) {
    if (owner?.uid !== uid) throw new HttpError(409, 'That student number is no longer held.');
    await tools.writeDocument(env, `student_links/${uid}`, {
      studentId: claim.studentId,
      studentNumber: claim.studentNumber,
      studentKey: claim.studentKey,
      linkedAt: new Date(),
      verifiedBy: admin,
    });
    await tools.deleteDocument(env, `student_claims/${uid}`);
  } else {
    const why = typeof reason === 'string' ? reason.trim().slice(0, 200) : '';
    if (why.length < 2) throw new HttpError(400, 'Give a short reason.');
    if (owner?.uid === uid) {
      await tools.deleteDocument(env, `student_link_owners/${claim.studentKey}`);
    }
    await tools.writeDocument(env, `student_claims/${uid}`, {
      ...claim, status: 'rejected', reason: why, decidedBy: admin,
    });
  }
  try {
    await tools.sendPush?.(env, { topic: `school_user_${uid}` }, {
      id: `claim_${uid}`, title: 'Student account',
      body: 'Your account has been reviewed. Open School App.', sensitive: false,
    });
  } catch (error) {
    console.error('Claim decision push failed', error.message);
  }
  return json({ ok: true });
}

// ---------------------------------------------------------------- PIN

export async function linkedAccount(env, tools, sub) {
  const link = await tools.read(env, `student_links/${sub}`);
  if (!link) throw new HttpError(403, 'Link your student number first.');
  return link;
}

export async function setPin(request, env, tools) {
  const claims = await signedIn(request, env, tools);
  const sub = claims.sub;
  const body = await jsonBody(request);
  await linkedAccount(env, tools, sub);
  if (typeof body.pin !== 'string' || !/^[0-9]{6}$/.test(body.pin)) {
    throw new HttpError(400, 'The PIN must be 6 digits.');
  }
  const existing = await tools.read(env, `student_pins/${sub}`);
  if (existing) {
    const age = Math.floor(Date.now() / 1000) - Number(claims.auth_time || 0);
    if (!(age >= 0 && age <= REAUTH_SECONDS)) {
      throw new HttpError(403, 'Sign in again to change your PIN.');
    }
  }
  await tools.writeDocument(env, `student_pins/${sub}`, {
    hash: await hmac(env, `student-pin:${sub}`, body.pin),
    setAt: new Date(),
  });
  return verified(env, tools, sub);
}

async function verified(env, tools, sub) {
  const pinUntil = Math.floor(Date.now() / 1000) + PIN_SESSION_SECONDS;
  await tools.setPinClaim(env, sub, pinUntil);
  return json({ ok: true, pinUntil });
}

export async function verifyPin(request, env, tools) {
  const { sub } = await signedIn(request, env, tools);
  const body = await jsonBody(request);
  const link = await linkedAccount(env, tools, sub);
  await countAttempt(env, tools, `pin_${sub}`, PIN_LIMIT);
  const record = await tools.read(env, `student_pins/${sub}`);
  const given = typeof body.pin === 'string' && /^[0-9]{6}$/.test(body.pin)
    ? await hmac(env, `student-pin:${sub}`, body.pin) : '';
  if (!record || !sameHash(given, record.hash)) throw new HttpError(401, 'Wrong PIN.');
  await tools.deleteDocument(env, counterPath(`pin_${sub}`));
  await followReentry(env, tools, sub, link);
  return verified(env, tools, sub);
}

// ---------------------------------------------------------------- Sign-out

// The app calls this as the student signs out. Without it the claim would
// stay valid for its 12 hours and a new sign-in would skip the PIN.
export async function endSession(request, env, tools) {
  const { sub } = await signedIn(request, env, tools);
  await tools.setPinClaim(env, sub, 0);
  return json({ ok: true });
}

// ---------------------------------------------------------------- Unlink

export async function requireLinkAdmin(request, env, tools) {
  const { sub } = await signedIn(request, env, tools);
  const staff = await tools.read(env, `staff/${sub}`);
  if (staff?.status !== 'active' || !UNLINK_ROLES.includes(staff.role)) {
    throw new HttpError(403, 'Only the Registrar or the Principal level can do this.');
  }
  return sub;
}

export async function unlink(request, env, tools) {
  const sub = await requireLinkAdmin(request, env, tools);
  const body = await jsonBody(request);
  const number = cleanNumber(body.studentNumber);
  if (!number) throw new HttpError(400, 'Enter the student number.');
  const key = studentKey(number);
  const owner = await tools.read(env, `student_link_owners/${key}`);
  if (!owner?.uid) throw new HttpError(404, 'That student number is not linked.');
  // After a re-entry the link may point at a newer number: free that too.
  const link = await tools.read(env, `student_links/${owner.uid}`);
  if (link?.studentKey && link.studentKey !== key) {
    await tools.deleteDocument(env, `student_link_owners/${link.studentKey}`);
  }
  // A wrong claimant's photo must not stay on the record.
  for (const used of new Set([key, link?.studentKey ?? key])) {
    await tools.deleteDocument(env, `student_profiles/${used}`);
  }
  await tools.deleteDocument(env, `student_links/${owner.uid}`);
  await tools.deleteDocument(env, `student_pins/${owner.uid}`);
  await tools.deleteDocument(env, `student_link_owners/${key}`);
  await tools.setPinClaim(env, owner.uid, 0);
  console.log(`student unlinked ${key} by ${sub}`);
  return json({ unlinked: true });
}
