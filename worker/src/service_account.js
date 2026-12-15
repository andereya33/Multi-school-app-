// Firestore reads and writes with the service account.

import { HttpError, documentsRoot, firestoreBase } from './common.js';

// ---------------------------------------------------------------- Service account

const tokenCache = new Map();

const encode = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const encodeJson = (o) => encode(new TextEncoder().encode(JSON.stringify(o)));

export async function serviceToken(
  env,
  scope = 'https://www.googleapis.com/auth/datastore',
) {
  if (!env.FIREBASE_SERVICE_ACCOUNT) throw new HttpError(503, 'This service is not set up yet.');
  const account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const cached = tokenCache.get(scope);
  if (cached?.email === account.client_email && Date.now() < cached.expires) {
    return cached.token;
  }

  const pem = account.private_key.replace(/-----[^-]+-----|\s/g, '');
  const key = await crypto.subtle.importKey(
    'pkcs8', Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'],
  );
  const now = Math.floor(Date.now() / 1000);
  const body = `${encodeJson({ alg: 'RS256', typ: 'JWT' })}.${encodeJson({
    iss: account.client_email,
    scope,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600,
  })}`;
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(body));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${body}.${encode(signature)}`,
    }),
  });
  if (!res.ok) throw new HttpError(503, 'This service is unavailable. Try again.');
  const data = await res.json();
  tokenCache.set(scope, {
    token: data.access_token,
    email: account.client_email,
    expires: Date.now() + 1000 * (data.expires_in - 60),
  });
  return data.access_token;
}

// ---------------------------------------------------------------- Firestore

function plain(value) {
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('bytesValue' in value) {
    return Uint8Array.from(atob(value.bytesValue), (c) => c.charCodeAt(0));
  }
  if ('mapValue' in value) return fields(value.mapValue);
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(plain);
  return value.stringValue ?? value.timestampValue ?? null;
}
const fields = (doc) =>
  Object.fromEntries(Object.entries(doc.fields || {}).map(([k, v]) => [k, plain(v)]));

export async function firestore(env, path, init = {}) {
  const res = await fetch(`${firestoreBase(env)}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${await serviceToken(env)}`,
      'Content-Type': 'application/json',
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new HttpError(503, 'This service is unavailable. Try again.');
  return res.json();
}

export async function read(env, path) {
  const doc = await firestore(env, `/${path}`);
  return doc ? fields(doc) : null;
}

export async function query(env, parent, structuredQuery) {
  const rows = await firestore(env, `${parent}:runQuery`, {
    method: 'POST', body: JSON.stringify({ structuredQuery }),
  });
  return (rows || []).filter((r) => r.document).map((r) => ({
    id: r.document.name.split('/').pop(), ...fields(r.document),
  }));
}

const firestoreValue = (value) => {
  if (value === null) return { nullValue: null };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (value instanceof Uint8Array) {
    return { bytesValue: btoa(String.fromCharCode(...value)) };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (Number.isInteger(value)) return { integerValue: String(value) };
  if (typeof value === 'number') return { doubleValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(firestoreValue) } };
  }
  if (typeof value === 'object') {
    return { mapValue: { fields: encodeFields(value) } };
  }
  throw new TypeError('Unsupported Firestore value.');
};

const encodeFields = (data) =>
  Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, firestoreValue(value)]),
  );

async function serviceFirestoreRequest(env, path, init = {}) {
  const token = await serviceToken(env);
  return fetch(`${firestoreBase(env)}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });
}

export async function createDocument(env, collectionPath, id, data) {
  const query = new URLSearchParams({ documentId: id });
  const response = await serviceFirestoreRequest(
    env,
    `/${collectionPath}?${query}`,
    { method: 'POST', body: JSON.stringify({ fields: encodeFields(data) }) },
  );
  if (response.status === 409) return false;
  if (!response.ok) throw new HttpError(503, 'This service is unavailable. Try again.');
  return true;
}

export async function writeDocument(env, path, data) {
  const response = await serviceFirestoreRequest(env, `/${path}`, {
    method: 'PATCH',
    body: JSON.stringify({ fields: encodeFields(data) }),
  });
  if (!response.ok) throw new HttpError(503, 'This service is unavailable. Try again.');
  return response.json();
}

export async function deleteDocument(env, path) {
  const response = await serviceFirestoreRequest(env, `/${path}`, {
    method: 'DELETE',
  });
  if (response.status === 404) return;
  if (!response.ok) throw new HttpError(503, 'This service is unavailable. Try again.');
}

// Changes only the named fields; the rest of the document stays as it is.
export async function mergeDocument(env, path, data) {
  const mask = new URLSearchParams();
  for (const key of Object.keys(data)) mask.append('updateMask.fieldPaths', key);
  const response = await serviceFirestoreRequest(env, `/${path}?${mask}`, {
    method: 'PATCH',
    body: JSON.stringify({ fields: encodeFields(data) }),
  });
  if (!response.ok) throw new HttpError(503, 'This service is unavailable. Try again.');
}

// Deletes up to 500 documents in one request (one Worker subrequest).
export async function deleteDocuments(env, paths) {
  if (paths.length === 0) return;
  const root = documentsRoot(env);
  const response = await serviceFirestoreRequest(env, ':commit', {
    method: 'POST',
    body: JSON.stringify({ writes: paths.map((p) => ({ delete: `${root}/${p}` })) }),
  });
  if (!response.ok) throw new HttpError(503, 'This service is unavailable. Try again.');
}

// Changes only the named fields of up to 500 existing documents in one request
// (one Worker subrequest). A document that does not exist fails the commit.
export async function updateDocuments(env, items) {
  if (items.length === 0) return;
  const root = documentsRoot(env);
  const response = await serviceFirestoreRequest(env, ':commit', {
    method: 'POST',
    body: JSON.stringify({
      writes: items.map(({ path, data }) => ({
        update: { name: `${root}/${path}`, fields: encodeFields(data) },
        updateMask: { fieldPaths: Object.keys(data) },
        currentDocument: { exists: true },
      })),
    }),
  });
  if (!response.ok) throw new HttpError(503, 'This service is unavailable. Try again.');
}

// Adds `by` to a number field in one atomic step (creating the document if it
// is missing) and returns the new value. Parallel requests cannot both see
// the old value.
export async function incrementCounter(env, path, field = 'failures', by = 1) {
  const name = `${documentsRoot(env)}/${path}`;
  const result = await firestore(env, ':commit', {
    method: 'POST',
    body: JSON.stringify({
      writes: [{
        transform: {
          document: name,
          fieldTransforms: [{ fieldPath: field, increment: { integerValue: String(by) } }],
        },
      }],
    }),
  });
  return Number(result.writeResults[0].transformResults[0].integerValue);
}

// Sets a student's `pinUntil` sign-in claim (seconds since 1970; 0 clears it).
// The app refreshes its ID token afterwards and the rules read the claim.
// Needs the service account to be allowed to edit Firebase Auth users.
export async function setPinClaim(env, uid, pinUntil) {
  const token = await serviceToken(env, 'https://www.googleapis.com/auth/cloud-platform');
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts:update`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        localId: uid,
        customAttributes: JSON.stringify(pinUntil > 0 ? { pinUntil } : {}),
      }),
    },
  );
  if (!res.ok) throw new HttpError(503, 'This service is unavailable. Try again.');
}
