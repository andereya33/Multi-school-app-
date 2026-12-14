import { HttpError } from './common.js';

const REQUEST_BODY_LIMIT = 2000;
const PROPOSAL_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

// Key events about the Principal and the Directors' leadership that the other
// Directors hear about. The Worker reads the record itself, so a caller cannot
// announce something that has not happened.
const TERMINATION_EVENTS = {
  termination_proposed: {
    title: 'Principal termination proposed',
    body: (who) => `${who} proposed terminating the Principal. ` +
      'Open School App to review it and approve.',
    holds: (proposal, caller) =>
      proposal.state === 'open' && proposal.createdBy === caller.uid,
  },
  termination_approved: {
    title: 'Principal termination approved',
    body: (who) => `${who} approved terminating the Principal.`,
    holds: (proposal, caller) =>
      proposal.state === 'open' &&
      Array.isArray(proposal.approvals) &&
      proposal.approvals.includes(caller.uid),
  },
  termination_cancelled: {
    title: 'Principal termination cancelled',
    body: (who) => `${who} cancelled the proposal to terminate the Principal.`,
    holds: (proposal, caller) =>
      proposal.state === 'cancelled' && caller.leading === true,
  },
  termination_executed: {
    title: 'Principal terminated',
    body: (who) => `${who} terminated the Principal and appointed a replacement.`,
    holds: (proposal, caller) =>
      proposal.state === 'executed' && caller.leading === true,
  },
};

const REPLACEMENT_EVENTS = {
  replacement_proposed: {
    title: 'New Leading Director proposed',
    body: (who) => `${who} proposed replacing the Leading Director. ` +
      'Open School App to review it.',
    holds: (proposal, caller) =>
      proposal.state === 'open' && proposal.createdBy === caller.uid,
  },
  replacement_approved: {
    title: 'Leader replacement approved',
    body: (who) => `${who} approved replacing the Leading Director.`,
    holds: (proposal, caller) =>
      proposal.state === 'open' &&
      Array.isArray(proposal.approvals) &&
      proposal.approvals.includes(caller.uid),
  },
  replacement_cancelled: {
    title: 'Leader replacement cancelled',
    body: (who) => `${who} cancelled the proposal to replace the Leading Director.`,
    holds: (proposal, caller) =>
      proposal.state === 'cancelled' &&
      (proposal.createdBy === caller.uid || proposal.leaderUid === caller.uid),
  },
  replacement_executed: {
    title: 'Leading Director replaced',
    body: (who) => `${who} completed the replacement of the Leading Director.`,
    holds: (proposal, caller) =>
      proposal.state === 'executed' &&
      Array.isArray(proposal.approvals) &&
      proposal.approvals.includes(caller.uid),
  },
};

// Here the record is the other Director's staff record.
const STAFF_EVENTS = {
  leader_handed_over: {
    title: 'New Leading Director',
    body: (who) => `${who} handed over leadership of the Directors.`,
    holds: (target, caller, targetUid) =>
      caller.leading === false && caller.handedTo === targetUid &&
      target.role === 'director' && target.leading === true,
  },
  director_removed: {
    title: 'Director removed',
    body: (who) => `${who} removed a Director.`,
    holds: (target, caller) =>
      caller.leading === true && target.role === 'director' &&
      target.status === 'terminated' && target.terminatedBy === caller.uid,
    occurredAt: (target) => target.terminatedAt,
  },
  director_reinstated: {
    title: 'Director reinstated',
    body: (who) => `${who} reinstated a Director.`,
    holds: (target, caller) =>
      caller.leading === true && target.role === 'director' &&
      target.status === 'active' && target.reinstatedBy === caller.uid,
    occurredAt: (target) => target.reinstatedAt,
  },
};

const GROUPS = [
  { events: TERMINATION_EVENTS, collection: 'principal_terminations', type: 'principal_termination' },
  { events: REPLACEMENT_EVENTS, collection: 'leader_replacements', type: 'leader_replacement' },
  { events: STAFF_EVENTS, collection: 'staff', type: 'director' },
];

async function jsonBody(request) {
  const text = await request.text();
  if (text.length > REQUEST_BODY_LIMIT) throw new HttpError(413, 'Request is too large.');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Invalid request.');
  }
}

function bearerToken(request) {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) {
    throw new HttpError(401, 'Sign in to use notifications.');
  }
  return header.slice(7);
}

/**
 * A Director announces a key event to the other active Directors. Each gets a
 * private in-app notice and a push whose text is hidden. The notice id is fixed
 * by event, proposal, sender and recipient, so a repeat call changes nothing.
 */
export async function directorEvent(request, env, tools) {
  const uid = await tools.verifyIdToken(bearerToken(request), env.FIREBASE_PROJECT_ID);
  const staff = await tools.read(env, `staff/${uid}`);
  if (!staff || staff.status !== 'active' || staff.role !== 'director') {
    throw new HttpError(403, 'Only an active Director can send this.');
  }
  const caller = {
    uid,
    name: staff.name || 'A Director',
    leading: staff.leading === true,
    handedTo: staff.handedTo,
  };

  const body = await jsonBody(request);
  const group = GROUPS.find((g) => Object.hasOwn(g.events, body?.event ?? ''));
  const event = group?.events[body.event];
  const proposalId = body?.proposalId;
  if (!event || typeof proposalId !== 'string' || !PROPOSAL_ID_PATTERN.test(proposalId)) {
    throw new HttpError(400, 'Unknown event.');
  }
  const record = await tools.read(env, `${group.collection}/${proposalId}`);
  if (!record || !event.holds(record, caller, proposalId)) {
    throw new HttpError(409, 'That has not happened, so nobody was told.');
  }
  // A handover, removal or return can happen to the same person again, so each
  // is told apart by when it was made.
  const when = body.event === 'leader_handed_over'
    ? staff.updatedAt
    : event.occurredAt?.(record);
  const occurrence = when
    ? `_${new Date(when).toISOString().replace(/[^0-9]/g, '')}`
    : '';

  const accounts = await tools.query(env, '', { from: [{ collectionId: 'staff' }] });
  const directors = accounts.filter((a) =>
    a.role === 'director' && a.status === 'active' && a.id !== uid);

  let notified = 0;
  let pushSent = 0;
  for (const director of directors) {
    const noticeId = `dir_${body.event}_${proposalId}${occurrence}_${uid}_${director.id}`;
    const created = await tools.createDocument(env, 'notices', noticeId, {
      toUid: director.id,
      kind: 'director_event',
      title: event.title,
      body: event.body(caller.name),
      sensitive: true,
      fromUid: uid,
      fromName: caller.name,
      createdAt: new Date(),
      readAt: null,
      ref: { type: group.type, id: proposalId },
    });
    if (!created) continue; // already announced
    notified++;

    let devices = [];
    try {
      devices = await tools.query(env, `/notification_devices/${director.id}`, {
        from: [{ collectionId: 'tokens' }],
      });
    } catch (error) {
      // The in-app notice is durable even if token lookup is temporarily down.
      console.error('Director device lookup failed', error.message);
      continue;
    }
    for (const device of devices) {
      if (typeof device.token !== 'string') continue;
      try {
        const result = await tools.sendPush(env, device.token, {
          id: noticeId,
          title: event.title,
          body: event.body(caller.name),
          sensitive: true,
          fromName: caller.name,
        });
        if (result.sent) pushSent++;
        if (result.invalid) {
          await tools.deleteDocument(
            env,
            `notification_devices/${director.id}/tokens/${device.id}`,
          );
        }
      } catch (error) {
        if (error instanceof HttpError && error.status < 500) throw error;
        console.error('Director push delivery failed', error.message);
      }
    }
  }
  return Response.json({ notified, pushSent });
}
