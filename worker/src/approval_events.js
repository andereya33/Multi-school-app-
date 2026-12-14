import { HttpError } from './common.js';

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const SENIORS = ['principal', 'registrar', 'bursar'];

async function jsonBody(request) {
  const text = await request.text();
  if (text.length > 2000) throw new HttpError(413, 'Request is too large.');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Invalid request.');
  }
}

const stamp = (value) =>
  value ? `_${new Date(value).toISOString().replace(/[^0-9]/g, '')}` : '';

async function activeStaff(env, tools, roles) {
  const all = await tools.query(env, '', { from: [{ collectionId: 'staff' }] });
  return all.filter((a) => a.status === 'active' && roles.includes(a.role));
}

// Saves the in-app notice first, then pushes. Fixed ids make repeats harmless.
export async function deliver(env, tools, id, notice) {
  const created = await tools.createDocument(env, 'notices', id, {
    ...notice, createdAt: new Date(), readAt: null,
  });
  if (!created) return 0;
  let sent = 0;
  try {
    const devices = await tools.query(env, `/notification_devices/${notice.toUid}`, {
      from: [{ collectionId: 'tokens' }],
    });
    for (const device of devices) {
      if (typeof device.token !== 'string') continue;
      const result = await tools.sendPush(env, device.token, { ...notice, id });
      if (result.sent) sent++;
      if (result.invalid) {
        await tools.deleteDocument(
          env, `notification_devices/${notice.toUid}/tokens/${device.id}`);
      }
    }
  } catch (error) {
    console.error('Approval push failed', error.message);
  }
  return sent;
}

/**
 * Announces an approval request, its decision, or a staff application.
 * The Worker reads the record itself, so only real events are announced.
 */
export async function approvalEvent(request, env, tools) {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) {
    throw new HttpError(401, 'Sign in to use notifications.');
  }
  const uid = await tools.verifyIdToken(header.slice(7), env.FIREBASE_PROJECT_ID);
  const { event, id } = (await jsonBody(request)) ?? {};
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    throw new HttpError(400, 'Unknown event.');
  }
  const nothing = () => new HttpError(409, 'That has not happened, so nobody was told.');
  let notified = 0;
  let pushSent = 0;
  const tell = async (noticeId, notice) => {
    pushSent += await deliver(env, tools, noticeId, notice);
    notified++;
  };

  if (event === 'application') {
    const application = await tools.read(env, `staff_applications/${id}`);
    if (id !== uid || application?.status !== 'pending' || !application.verified) {
      throw nothing();
    }
    const name = application.name || 'An applicant';
    for (const person of await activeStaff(env, tools, ['principal', 'deputyPrincipal'])) {
      await tell(`app_${id}${stamp(application.decidedAt)}_${person.id}`, {
        toUid: person.id, kind: 'staff_application',
        title: 'Staff application waiting',
        body: `${name} is waiting for approval.`,
        sensitive: false, fromUid: uid, fromName: name,
        ref: { type: 'staff_application', id },
      });
    }
  } else if (event === 'requested' || event === 'decided') {
    const action = await tools.read(env, `pending_actions/${id}`);
    if (!action || !SENIORS.includes(action.senior)) throw nothing();
    const summary = String(action.summary || 'Open School App to view it.').slice(0, 1000);
    const ref = { type: 'pending_action', id };
    if (event === 'requested') {
      if (action.status !== 'pending' || action.requestedBy !== uid) throw nothing();
      const name = action.requestedByName || 'An assistant';
      for (const person of await activeStaff(env, tools, [action.senior])) {
        await tell(`req_${id}_${person.id}`, {
          toUid: person.id, kind: 'approval_request',
          title: 'Approval waiting', body: summary,
          sensitive: true, fromUid: uid, fromName: name, ref,
        });
      }
    } else {
      if (!['approved', 'rejected'].includes(action.status) || action.decidedBy !== uid) {
        throw nothing();
      }
      const staff = await tools.read(env, `staff/${uid}`);
      const reason = action.status === 'rejected' && action.reason
        ? `\nReason: ${action.reason}` : '';
      await tell(`dec_${id}`, {
        toUid: action.requestedBy, kind: 'verification_result',
        title: `Request ${action.status}`,
        body: `${summary}${reason}`.slice(0, 1000),
        sensitive: true, fromUid: uid, fromName: staff?.name || 'Staff member', ref,
      });
    }
  } else {
    throw new HttpError(400, 'Unknown event.');
  }
  return Response.json({ notified, pushSent });
}

export const activeWith = activeStaff;

/**
 * One notice (kept) and one push for each person in [recipients]; [make]
 * returns { id, kind, title, body, fromUid, fromName, ref } for a person. Uses
 * the same delivery as the approval events, and fixed ids make repeats harmless.
 */
export async function tell(env, tools, recipients, make) {
  let notified = 0;
  let pushSent = 0;
  for (const person of recipients) {
    const n = make(person);
    pushSent += await deliver(env, tools, n.id, {
      toUid: person.id, kind: n.kind, title: n.title, body: n.body,
      sensitive: true, fromUid: n.fromUid, fromName: n.fromName, ref: n.ref,
    });
    notified++;
  }
  return { notified, pushSent };
}
