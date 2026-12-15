// The Worker in the real Workers runtime with two schools, each with its own
// database. Google's key endpoint and Firestore are faked, and every Firestore
// URL asked for is recorded.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Miniflare, Response as MfResponse } from 'miniflare';

const PROJECT = 'school-msa';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(sub) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${enc({ alg: 'RS256', kid: 'k1' })}.${enc({
    sub, aud: PROJECT, iss: `https://securetoken.google.com/${PROJECT}`,
    iat: now, exp: now + 3600,
  })}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(privateKey).toString('base64url')}`;
}
const doc = (o) => ({
  fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { stringValue: v }])),
});

// What each database holds. The registrar exists only in school alpha.
const DATABASES = {
  platform: {
    'schools/alpha': { status: 'active', database: 'school-alpha' },
    'schools/beta': { status: 'active', database: 'school-beta' },
    'schools/gamma': { status: 'active', database: 'school-gamma' },
    'schools/off': { status: 'suspended', database: 'school-off' },
    'schools/sneaky': { status: 'active', database: 'platform' },
  },
  'school-alpha': { 'staff/reg': { role: 'registrar', status: 'active' } },
  'school-beta': {},
  '(default)': { 'staff/legacy': { role: 'registrar', status: 'active' } },
};
let asked = [];

async function outbound(request) {
  const url = new URL(request.url);
  if (url.hostname === 'www.googleapis.com') {
    return MfResponse.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] });
  }
  if (url.hostname === 'oauth2.googleapis.com') {
    return MfResponse.json({ access_token: 'svc', expires_in: 3600 });
  }
  const [, database, path] = url.pathname.match(/\/databases\/([^/]+)\/documents\/(.*)$/) || [];
  asked.push(`${database}:${path}`);
  const found = DATABASES[database]?.[path];
  return found ? MfResponse.json(doc(found)) : new MfResponse('{}', { status: 404 });
}

let mf;
before(() => {
  mf = new Miniflare({
    modules: true,
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    scriptPath: fileURLToPath(new URL('../src/index.js', import.meta.url)),
    compatibilityDate: '2026-08-01',
    r2Buckets: ['BUCKET'],
    bindings: {
      FIREBASE_PROJECT_ID: PROJECT,
      FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
        client_email: 'svc@example.com',
        private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      }),
    },
    outboundService: outbound,
  });
});
after(() => mf.dispose());
beforeEach(() => { asked = []; });

const upload = async (uid, school, name) => {
  const res = await fetch(new URL(`/files/subjects/anatomy/content/${name}`, await mf.ready), {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token(uid)}`, ...(school ? { 'X-School-Id': school } : {}) },
    body: 'hello',
  });
  await res.arrayBuffer();
  return res.status;
};

describe('two schools, two databases', () => {
  it('finds the registrar only in the school that has one', async () => {
    assert.equal(await upload('reg', 'alpha', 'a.pdf'), 201);
    assert.equal(await upload('reg', 'beta', 'b.pdf'), 403);
  });

  it('reads staff from the named school database and nowhere else', async () => {
    await upload('reg', 'alpha', 'c.pdf');
    const staff = asked.filter((a) => a.includes(':staff/'));
    assert.ok(staff.length > 0);
    assert.ok(staff.every((a) => a.startsWith('school-alpha:')), staff.join(', '));
    assert.ok(!asked.some((a) => a.startsWith('school-beta:') || a.startsWith('(default):')));
  });

  it('looks a school up in the platform database, once a minute', async () => {
    await upload('reg', 'gamma', 'd.pdf');
    assert.ok(asked.includes('platform:schools/gamma'), asked.join(', '));
    asked = [];
    await upload('reg', 'gamma', 'd2.pdf');
    assert.ok(!asked.includes('platform:schools/gamma'));
  });

  it('refuses a suspended school, an unknown one and a bad id', async () => {
    assert.equal(await upload('reg', 'off', 'e.pdf'), 403);
    assert.equal(await upload('reg', 'nobody', 'f.pdf'), 403);
    assert.equal(await upload('reg', 'sneaky', 'g.pdf'), 403);
    assert.equal(await upload('reg', '..%2Fplatform', 'h.pdf'), 400);
    assert.ok(!asked.some((a) => a.startsWith('school-off:')));
  });

  it('still uses the default database when a request names no school', async () => {
    assert.equal(await upload('legacy', null, 'i.pdf'), 201);
    assert.equal(await upload('reg', null, 'j.pdf'), 403);
  });
});
