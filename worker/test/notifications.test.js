import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { sendNotification, registerNotificationDevice } from '../src/notifications.js';
import { sendPush } from '../src/fcm.js';

const env = { FIREBASE_PROJECT_ID: 'test-project' };
const post = (body, token = 'firebase-id-token') => new Request(
  'https://worker.example/notifications',
  {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  },
);

function toolsFor({ sender, recipient, tokens = [], created = true } = {}) {
  const writes = [];
  const pushes = [];
  const deleted = [];
  return {
    writes,
    pushes,
    deleted,
    verifyIdToken: async (token, project) => {
      assert.equal(token, 'firebase-id-token');
      assert.equal(project, env.FIREBASE_PROJECT_ID);
      return 'sender-1';
    },
    read: async (_env, path) => {
      if (path === 'staff/sender-1') return sender || null;
      if (path === 'tutors/sender-1') return null;
      if (path === 'staff/recipient-1') return recipient?.type === 'staff' ? recipient : null;
      if (path === 'tutors/recipient-1') return recipient?.type === 'tutor' ? recipient : null;
      return null;
    },
    createDocument: async (_env, collection, id, data) => {
      writes.push({ collection, id, data });
      return created;
    },
    writeDocument: async (_env, path, data) => writes.push({ path, data }),
    deleteDocument: async (_env, path) => deleted.push(path),
    query: async () => tokens,
    sendPush: async (_env, token, notice) => {
      pushes.push({ token, notice });
      return { sent: true, invalid: false };
    },
  };
}

const payload = (overrides = {}) => ({
  requestId: 'request_12345678901234567890',
  toUid: 'recipient-1',
  title: 'Fee review',
  body: 'Your payment record needs attention.',
  sensitive: true,
  ...overrides,
});

describe('Worker notification endpoint', () => {
  it('creates an in-app notice and passes sensitivity to push delivery', async () => {
    const tools = toolsFor({
      sender: { status: 'active', role: 'bursar', name: 'Bursar' },
      recipient: { type: 'tutor', status: 'active', name: 'Tutor' },
      tokens: [{ id: 'device-1', token: 'fcm-token' }],
    });

    const response = await sendNotification(post(payload()), env, tools);
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.inAppSaved, true);
    assert.equal(result.pushSent, 1);
    assert.equal(tools.writes[0].data.kind, 'direct_message');
    assert.equal(tools.writes[0].data.sensitive, true);
    assert.equal(tools.writes[0].data.body, 'Your payment record needs attention.');
    assert.equal(tools.pushes[0].notice.sensitive, true);
  });

  it('rejects senders outside the allowed staff roles', async () => {
    const tools = toolsFor({
      sender: { status: 'active', role: 'staffMember', name: 'Assistant' },
      recipient: { type: 'tutor', status: 'active' },
    });
    await assert.rejects(
      sendNotification(post(payload()), env, tools),
      (error) => error.status === 403,
    );
    assert.equal(tools.writes.length, 0);
  });

  it('rejects inactive recipients and self-notifications', async () => {
    const inactive = toolsFor({
      sender: { status: 'active', role: 'registrar', name: 'Registrar' },
      recipient: { type: 'tutor', status: 'suspended' },
    });
    await assert.rejects(
      sendNotification(post(payload()), env, inactive),
      (error) => error.status === 404,
    );

    const self = toolsFor({
      sender: { status: 'active', role: 'registrar', name: 'Registrar' },
    });
    await assert.rejects(
      sendNotification(post(payload({ toUid: 'sender-1' })), env, self),
      (error) => error.status === 400,
    );
  });

  it('rejects duplicate request IDs rather than duplicating messages', async () => {
    const tools = toolsFor({
      sender: { status: 'active', role: 'principal', name: 'Principal' },
      recipient: { type: 'staff', status: 'active' },
      created: false,
    });
    await assert.rejects(
      sendNotification(post(payload()), env, tools),
      (error) => error.status === 409,
    );
    assert.equal(tools.pushes.length, 0);
  });

  it('registers tokens only for an active account', async () => {
    const tools = toolsFor({
      sender: { status: 'active', role: 'staffMember', name: 'Assistant' },
    });
    const response = await registerNotificationDevice(
      post({ token: 'a'.repeat(60), platform: 'android' }),
      env,
      tools,
    );
    assert.equal(response.status, 200);
    assert.equal(tools.writes[0].path.startsWith('notification_devices/sender-1/tokens/'), true);

    const inactive = toolsFor({
      sender: { status: 'suspended', role: 'registrar', name: 'Old Registrar' },
    });
    await assert.rejects(
      registerNotificationDevice(post({ token: 'a'.repeat(60), platform: 'android' }), env, inactive),
      (error) => error.status === 403,
    );
  });
});

describe('FCM sensitivity redaction', () => {
  it('sends generic visible text and only the notice ID for a sensitive notice', async () => {
    const originalFetch = globalThis.fetch;
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    let sentMessage;
    globalThis.fetch = async (input, init = {}) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        return Response.json({ access_token: 'oauth-token', expires_in: 3600 });
      }
      if (url.includes('fcm.googleapis.com/v1/projects/')) {
        sentMessage = JSON.parse(init.body).message;
        return Response.json({ name: 'projects/test-project/messages/m1' });
      }
      throw new Error(`Unexpected request: ${url}`);
    };
    try {
      await sendPush({
        FIREBASE_PROJECT_ID: 'test-project',
        FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
          client_email: 'worker@example.com',
          private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
        }),
      }, 'fcm-token', {
        id: 'notice-123',
        title: 'Private fee issue',
        body: 'The detailed account balance is UGX 420000.',
        sensitive: true,
        fromName: 'Bursar',
      });
      assert.equal(sentMessage.notification.title, 'New sensitive message');
      assert.equal(sentMessage.notification.body, 'You have a private message from Bursar. Open School App to view it.');
      assert.deepEqual(sentMessage.data, { noticeId: 'notice-123' });
      assert.equal(JSON.stringify(sentMessage).includes('420000'), false);
      assert.equal(sentMessage.android.priority, 'HIGH');
      assert.equal(sentMessage.android.notification.channel_id, 'school_alerts');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
