import { HttpError } from './common.js';
import { jsonBody } from './device_common.js';
import { signedIn } from './student_account.js';
import { studentLink, studentSession } from './student_session.js';

const SENDERS = ['director', 'principal'];
const PROGRAMMES = [
  'certificateMidwifery', 'certificateNursing', 'diplomaDirectMidwifery',
  'diplomaDirectNursing', 'diplomaExtensionMidwifery', 'diplomaExtensionNursing',
];
const YEARS = [1, 2, 3];
const json = (data) => new Response(JSON.stringify(data), {
  headers: { 'Content-Type': 'application/json' },
});

// Also the FCM topic names (with a school_ prefix); the app builds the same ones.
export function audienceFor(programmes, years) {
  if (programmes.length && years.length) {
    return programmes.flatMap((p) => years.map((y) => `p_${p}_y_${y}`));
  }
  if (programmes.length) return programmes.map((p) => `p_${p}`);
  if (years.length) return years.map((y) => `y_${y}`);
  return ['all'];
}

export async function sendStudentNotice(request, env, tools) {
  const { sub } = await signedIn(request, env, tools);
  const staff = await tools.read(env, `staff/${sub}`);
  if (staff?.status !== 'active' || !SENDERS.includes(staff.role)) {
    throw new HttpError(403, 'Only a Director or the Principal can send this.');
  }
  const input = await jsonBody(request);
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  const { programmes, years, requestId } = input;
  const valid = (list, allowed) => Array.isArray(list) &&
    new Set(list).size === list.length && list.every((v) => allowed.includes(v));
  if (!title || title.length > 100 || !body || body.length > 1000 ||
      !valid(programmes, PROGRAMMES) || !valid(years, YEARS) ||
      typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(requestId)) {
    throw new HttpError(400, 'Enter a title, a message and who it is for.');
  }
  const audience = audienceFor(programmes, years);
  const created = await tools.createDocument(env, 'student_notices', requestId, {
    title, body, audience, fromUid: sub,
    fromName: staff.name || 'School', createdAt: new Date(),
  });
  if (!created) throw new HttpError(409, 'This notice was already sent.');
  let failed = 0;
  for (const key of audience) {
    try {
      const result = await tools.sendPush(env, { topic: `school_${key}` }, {
        id: requestId, title, body, sensitive: false, fromName: staff.name,
      });
      if (!result.sent) failed++;
    } catch (error) {
      failed++;
      console.error('Student push failed', error.message);
    }
  }
  return json({ saved: true, pushFailed: failed });
}

export async function studentNotices(request, env, tools) {
  const claims = await signedIn(request, env, tools);
  const link = await studentLink(env, claims.sub, tools.read);
  if (!link) throw new HttpError(403, 'Link your student number first.');
  const { student } = await studentSession(env, claims, link, tools.read);
  const p = student.programType;
  const y = Number(student.year);
  const mine = new Set(['all', `p_${p}`, `y_${y}`, `p_${p}_y_${y}`]);
  const rows = await tools.query(env, '', {
    from: [{ collectionId: 'student_notices' }],
    orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
    limit: 200,
  });
  return json({
    notices: rows
      .filter((n) => n.audience?.some((key) => mine.has(key)))
      .slice(0, 50)
      .map((n) => ({
        id: n.id, title: n.title, body: n.body,
        fromName: n.fromName, createdAt: n.createdAt,
      })),
  });
}
