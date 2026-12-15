// Gatekeeper for a private R2 bucket. PUT/GET/DELETE
// /files/subjects/{subjectId}/content/{name} and
// /files/public/{uid}/{postId}/{name}; UHPAB in uhpab.js. Auth: Bearer ID
// token (staff, tutors, and students with a linked account and a live PIN
// session). No endpoint accepts a bare student number. Staff and tutor records
// are read as the caller, so rules apply; a linked student account is read
// with the service account only.

// 100 MB Cloudflare limit; keep in step with UploadRules.
const MAX_BYTES = 95 * 1024 * 1024;

const CONTENT_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

import { authorize } from './access.js';
import { HttpError } from './common.js';
import { getDocument, findContentRecord } from './documents.js';
import { fees } from './fees.js';
import { forEachSchool, scopeToSchool } from './school.js';
import { publicFile } from './public.js';
import { verifyIdToken, verifyIdTokenClaims } from './token.js';
import {
  ACCESS_CLEANUP_CRON,
  cancelAccess,
  issueCodeForOther,
  runAccessCleanup,
} from './recovery.js';
import {
  accessCodeStatus,
  confirmCode,
  createOrChangeCode,
  deviceStatus,
  listDevices,
  registerDevice,
  removeDevice,
} from './devices.js';
import { uhpabFile, uhpabResults } from './uhpab.js';
import {
  claimAccept,
  decideClaim,
  pendingClaims,
  claimCheck,
  endSession,
  setPin,
  studentStatus,
  unlink,
  verifyPin,
} from './student_account.js';
import { relink, resetPin } from './student_recovery.js';
import { checkKind, recordKind, resetDevice } from './account_kind.js';
import { ROLLOVER_CRON, runRolloverJob } from './rollover.js';
import { runTrashJob } from './trash.js';
import { sendPush } from './fcm.js';
import { askQuestion, questionPhoto } from './questions.js';
import {
  notificationRecipients,
  registerNotificationDevice,
  sendNotification,
  unregisterNotificationDevice,
} from './notifications.js';
import { directorEvent } from './director_events.js';
import { approvalEvent } from './approval_events.js';
import { sendStudentNotice, studentNotices } from './student_notices.js';
import {
  decideRequest,
  ownRequest,
  requestVerification,
  waitingRequests,
} from './student_claim_requests.js';
import {
  createDocument,
  deleteDocument,
  deleteDocuments,
  incrementCounter,
  query,
  read,
  setPinClaim,
  writeDocument,
} from './service_account.js';

// ---------------------------------------------------------------- Handlers

function parseKey(pathname) {
  if (!pathname.startsWith('/files/')) return null;
  let parts;
  try {
    parts = pathname.slice('/files/'.length).split('/').map(decodeURIComponent);
  } catch {
    return null;
  }
  const [root, subjectId, folder, name, ...rest] = parts;
  if (
    rest.length || root !== 'subjects' || folder !== 'content' ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(subjectId || '') ||
    !name || name === '.' || name === '..' || name.length > 200 ||
    /[\/\\\u0000-\u001f]/.test(name)
  ) return null;
  return { key: parts.join('/'), subjectId, name };
}

const json = (status, body) => Response.json(body, { status });

async function upload(request, env, { key, name }, caller) {
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  if (!Object.hasOwn(CONTENT_TYPES, ext)) {
    throw new HttpError(415, 'This file type is not supported.');
  }
  const length = Number(request.headers.get('Content-Length'));
  if (!request.body || !(length > 0)) throw new HttpError(411, 'The file is empty.');
  if (length > MAX_BYTES) throw new HttpError(413, 'The file is larger than 95 MB.');

  const stored = await env.BUCKET.put(key, request.body, {
    // Never overwrite: only write if nothing is at this key yet.
    onlyIf: new Headers({ 'If-None-Match': '*' }),
    httpMetadata: { contentType: CONTENT_TYPES[ext] },
    customMetadata: { uploadedBy: caller.uid },
  });
  if (!stored) throw new HttpError(409, 'A file with this name already exists.');
  return json(201, { key, size: stored.size });
}

async function download(env, { key, name }) {
  const object = await env.BUCKET.get(key);
  if (!object) throw new HttpError(404, 'File not found.');
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('Content-Length', String(object.size));
  headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(object.body, { headers });
}

async function remove(env, { key }, caller) {
  const object = await env.BUCKET.head(key);
  if (object) {
    if (!caller.admin) {
      // Delete by current record owner, never a held file; without a record,
      // the original uploader.
      const record = key.startsWith('subjects/')
        ? await findContentRecord(env, key)
        : null;
      const allowed = record
        ? record.owner === caller.uid && !record.held
        : object.customMetadata?.uploadedBy === caller.uid;
      if (!allowed) throw new HttpError(403, 'You can only delete files you own.');
    }
    await env.BUCKET.delete(key);
  }
  return new Response(null, { status: 204 }); // already gone counts as deleted
}

// Browsers only: lets the listed website origins call this Worker.
function withCors(request, env, response) {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((o) => o.trim());
  if (!origin || !allowed.includes(origin)) return response;
  const out = new Response(response.body, response);
  out.headers.set('Access-Control-Allow-Origin', origin);
  out.headers.set('Access-Control-Allow-Methods', 'GET, PUT, POST, DELETE, OPTIONS');
  out.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Device-Id, X-School-Id');
  out.headers.set('Access-Control-Max-Age', '86400');
  out.headers.append('Vary', 'Origin');
  return out;
}

async function handle(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
  const { pathname } = new URL(request.url);
  if (pathname === '/fees') {
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
    return fees(request, env);
  }
  if (pathname === '/uhpab') {
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
    return uhpabResults(request, env);
  }
  const deviceTools = { verifyIdTokenClaims, read, query, writeDocument, deleteDocument };
  const only = (method) => {
    if (request.method !== method) throw new HttpError(405, 'Method not allowed.');
  };
  if (pathname === '/device/status') {
    only('POST');
    return deviceStatus(request, env, deviceTools);
  }
  if (pathname === '/device/register') {
    only('POST');
    return registerDevice(request, env, deviceTools);
  }
  if (pathname === '/devices') {
    only('GET');
    return listDevices(request, env, deviceTools);
  }
  if (pathname.startsWith('/device/')) {
    only('DELETE');
    const id = decodeURIComponent(pathname.slice('/device/'.length));
    return removeDevice(request, env, deviceTools, id);
  }
  if (pathname === '/access-code') {
    if (request.method === 'GET') return accessCodeStatus(request, env, deviceTools);
    only('POST');
    return createOrChangeCode(request, env, deviceTools);
  }
  if (pathname === '/access-code/issue') {
    only('POST');
    return issueCodeForOther(request, env, deviceTools);
  }
  if (pathname === '/access-code/cancel') {
    only('POST');
    return cancelAccess(request, env, deviceTools);
  }
  if (pathname === '/access-code/confirm') {
    only('POST');
    return confirmCode(request, env, deviceTools);
  }
  const studentTools = {
    verifyIdTokenClaims,
    read,
    query,
    createDocument,
    writeDocument,
    deleteDocument,
    increment: incrementCounter,
    setPinClaim,
  };
  if (pathname === '/student/status') {
    only('GET');
    return studentStatus(request, env, studentTools);
  }
  if (pathname === '/student/claim') {
    only('POST');
    return claimCheck(request, env, studentTools);
  }
  const claimRequestTools = { ...studentTools, sendPush };
  if (pathname === '/student/claim/request') {
    if (request.method === 'GET') return ownRequest(request, env, claimRequestTools);
    only('POST');
    return requestVerification(request, env, claimRequestTools);
  }
  if (pathname === '/student/claim/requests') {
    only('GET');
    return waitingRequests(request, env, claimRequestTools);
  }
  if (pathname === '/student/claim/requests/decide') {
    only('POST');
    return decideRequest(request, env, claimRequestTools);
  }
  if (pathname === '/student/claim/accept') {
    only('POST');
    return claimAccept(request, env, { ...studentTools, sendPush });
  }
  if (pathname === '/student/pin') {
    only('POST');
    return setPin(request, env, studentTools);
  }
  if (pathname === '/student/pin/verify') {
    only('POST');
    return verifyPin(request, env, studentTools);
  }
  if (pathname === '/student/signout') {
    only('POST');
    return endSession(request, env, studentTools);
  }
  if (pathname === '/student/notices') {
    if (request.method === 'GET') {
      return studentNotices(request, env, studentTools);
    }
    only('POST');
    return sendStudentNotice(request, env, { ...studentTools, sendPush });
  }
  if (pathname === '/student/claims') {
    only('GET');
    return pendingClaims(request, env, studentTools);
  }
  if (pathname === '/student/claims/decide') {
    only('POST');
    return decideClaim(request, env, { ...studentTools, sendPush });
  }
  if (pathname === '/student/unlink') {
    only('POST');
    return unlink(request, env, studentTools);
  }
  const questionTools = { ...studentTools, sendPush };
  if (pathname === '/questions') {
    only('POST');
    return askQuestion(request, env, questionTools);
  }
  const photoOfQuestion = pathname.match(/^\/questions\/([^/]+)\/photo$/);
  if (photoOfQuestion) {
    only('GET');
    return questionPhoto(request, env, questionTools, photoOfQuestion[1]);
  }
  const notificationTools = {
    verifyIdToken,
    read,
    query,
    createDocument,
    writeDocument,
    deleteDocument,
    sendPush,
  };
  if (pathname === '/student/pin/reset') {
    only('POST');
    return resetPin(request, env, studentTools);
  }
  if (pathname === '/student/relink') {
    only('POST');
    return relink(request, env, studentTools);
  }
  if (pathname === '/account/kind/check') {
    only('POST');
    return checkKind(request, env, deviceTools);
  }
  if (pathname === '/account/kind') {
    only('POST');
    return recordKind(request, env, deviceTools);
  }
  if (pathname === '/account/kind/reset') {
    only('POST');
    return resetDevice(request, env, deviceTools);
  }
  if (pathname === '/notifications/recipients') {
    if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.');
    return notificationRecipients(request, env, notificationTools);
  }
  if (pathname === '/notifications/devices') {
    if (request.method === 'POST') {
      return registerNotificationDevice(request, env, notificationTools);
    }
    if (request.method === 'DELETE') {
      return unregisterNotificationDevice(request, env, notificationTools);
    }
    throw new HttpError(405, 'Method not allowed.');
  }
  if (pathname === '/notifications/director-events') {
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
    return directorEvent(request, env, notificationTools);
  }
  if (pathname === '/notifications/approval-events') {
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
    return approvalEvent(request, env, notificationTools);
  }
  if (pathname === '/notifications') {
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
    return sendNotification(request, env, notificationTools);
  }
  if (pathname.startsWith('/files/uhpab/')) {
    return uhpabFile(request, env, pathname,
      { verifyIdToken, getDocument, upload, download, remove });
  }
  if (pathname.startsWith('/files/public/')) {
    return publicFile(request, env, pathname, { verifyIdToken, getDocument, upload, download, remove });
  }
  const file = parseKey(pathname);
  if (!file) throw new HttpError(404, 'Not found.');
  if (!['GET', 'PUT', 'DELETE'].includes(request.method)) {
    throw new HttpError(405, 'Method not allowed.');
  }
  const caller = await authorize(request, env, file.subjectId);
  if (request.method === 'PUT') return upload(request, env, file, caller);
  if (request.method === 'DELETE') return remove(env, file, caller);
  return download(env, file);
}

export default {
  async fetch(request, env) {
    let response;
    try {
      // Which school's database this request works in (see school.js).
      const scoped = request.method === 'OPTIONS' ? env : await scopeToSchool(request, env);
      response = await handle(request, scoped);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      response = json(e.status || 500, {
        error: e instanceof HttpError ? e.message : 'Something went wrong.',
      });
    }
    return withCors(request, env, response);
  },

  // Daily crons (wrangler.toml), each a separate run with its own subrequest
  // budget: the semester clean of Trash at 03:00 UTC, then the semester
  // rollover at 03:10 so Trash is clean before the calendar moves on.
  async scheduled(event, env, ctx) {
    const job =
      event.cron === ROLLOVER_CRON
        ? ['Rollover', (e) => runRolloverJob(e)]
        : event.cron === ACCESS_CLEANUP_CRON
          ? ['Access cleanup', (e) => runAccessCleanup(e,
              { query, deleteDocuments })]
          : ['Trash', (e) => runTrashJob(e)];
    // One school at a time, each in its own database.
    ctx.waitUntil(
      forEachSchool(env, job[1]).catch((e) => console.error(`${job[0]} job failed`, e)),
    );
  },
};
