import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { HttpError, documentsRoot, firestoreBase } from '../src/common.js';
import {
  PLATFORM_DATABASE,
  clearSchoolCache,
  forEachSchool,
  isSchoolDatabase,
  isSchoolId,
  resolveSchool,
  schoolEnv,
  scopeToSchool,
  usableSchools,
} from '../src/school.js';

const env = { FIREBASE_PROJECT_ID: 'proj', BUCKET: { name: 'bucket' } };
const readerOf = (records, seen = []) => ({
  read: async (e, path) => {
    seen.push([e.FIRESTORE_DATABASE, path]);
    return records[path] ?? null;
  },
});
const request = (id) =>
  new Request('https://w.example/x', { headers: id ? { 'X-School-Id': id } : {} });
const refusal = async (promise, status) => {
  await assert.rejects(promise, (e) => e instanceof HttpError && e.status === status);
};

beforeEach(() => clearSchoolCache());

describe('ids', () => {
  it('accepts plain school ids and database names only', () => {
    assert.ok(isSchoolId('rcsn'));
    assert.ok(isSchoolId('st-mary-2'));
    for (const bad of ['', 'A', 'x', 'Rcsn', '-a', 'a b', 'a/b', '../x', 'a'.repeat(42), null, 5]) {
      assert.equal(isSchoolId(bad), false, String(bad));
    }
    assert.ok(isSchoolDatabase('school-rcsn'));
    for (const bad of ['(default)', PLATFORM_DATABASE, 'abc', 'School-x', '1abc', 'a-b-', 'a'.repeat(64), 'a/b']) {
      assert.equal(isSchoolDatabase(bad), false, String(bad));
    }
  });
});

describe('database in env', () => {
  it('is the default database unless a school sets it', () => {
    assert.equal(documentsRoot(env), 'projects/proj/databases/(default)/documents');
    const scoped = schoolEnv(env, { id: 'rcsn', database: 'school-rcsn' });
    assert.equal(documentsRoot(scoped), 'projects/proj/databases/school-rcsn/documents');
    assert.equal(
      firestoreBase(scoped),
      'https://firestore.googleapis.com/v1/projects/proj/databases/school-rcsn/documents',
    );
    assert.equal(scoped.SCHOOL_ID, 'rcsn');
    assert.equal(scoped.BUCKET, env.BUCKET);
    assert.equal(env.FIRESTORE_DATABASE, undefined);
  });
});

describe('resolveSchool', () => {
  it('takes the database from the platform record', async () => {
    const seen = [];
    const tools = readerOf({ 'schools/rcsn': { status: 'active', database: 'school-rcsn' } }, seen);
    assert.deepEqual(await resolveSchool(env, 'rcsn', tools),
      { id: 'rcsn', database: 'school-rcsn', status: 'active' });
    assert.deepEqual(seen, [[PLATFORM_DATABASE, 'schools/rcsn']]);
  });

  it('also serves a school awaiting its director', async () => {
    const tools = readerOf({ 'schools/new': { status: 'awaiting_director', database: 'school-new' } });
    assert.equal((await resolveSchool(env, 'new', tools)).database, 'school-new');
  });

  it('refuses a suspended, unknown or badly recorded school', async () => {
    const tools = readerOf({
      'schools/off': { status: 'suspended', database: 'school-off' },
      'schools/odd': { status: 'active', database: 'platform' },
      'schools/dflt': { status: 'active', database: '(default)' },
      'schools/none': { status: 'active' },
    });
    for (const id of ['off', 'odd', 'dflt', 'none', 'missing']) {
      await refusal(resolveSchool(env, id, tools), 403);
    }
  });

  it('refuses a malformed id without reading anything', async () => {
    const seen = [];
    await refusal(resolveSchool(env, '../platform', readerOf({}, seen)), 400);
    await refusal(resolveSchool(env, undefined, readerOf({}, seen)), 400);
    assert.equal(seen.length, 0);
  });

  it('keeps a record for a minute, then reads it again', async () => {
    const seen = [];
    const tools = readerOf({ 'schools/rcsn': { status: 'active', database: 'school-rcsn' } }, seen);
    await resolveSchool(env, 'rcsn', tools, 1000);
    await resolveSchool(env, 'rcsn', tools, 30_000);
    assert.equal(seen.length, 1);
    await resolveSchool(env, 'rcsn', tools, 70_000);
    assert.equal(seen.length, 2);
  });

  it('keeps a refusal for a minute too', async () => {
    const seen = [];
    const tools = readerOf({}, seen);
    await refusal(resolveSchool(env, 'gone', tools, 1000), 403);
    await refusal(resolveSchool(env, 'gone', tools, 2000), 403);
    assert.equal(seen.length, 1);
  });
});

describe('scopeToSchool', () => {
  const tools = readerOf({
    'schools/alpha': { status: 'active', database: 'school-alpha' },
    'schools/beta': { status: 'active', database: 'school-beta' },
  });

  it('gives each request its own school database', async () => {
    const a = await scopeToSchool(request('alpha'), env, tools);
    const b = await scopeToSchool(request('beta'), env, tools);
    assert.equal(a.FIRESTORE_DATABASE, 'school-alpha');
    assert.equal(b.FIRESTORE_DATABASE, 'school-beta');
    assert.equal(env.FIRESTORE_DATABASE, undefined);
  });

  it('uses the legacy default database only while a school is not required', async () => {
    assert.equal(await scopeToSchool(request(null), env, tools), env);
    await refusal(scopeToSchool(request(null), { ...env, REQUIRE_SCHOOL: 'true' }, tools), 400);
  });

  it('ignores a database name sent by the caller', async () => {
    const req = new Request('https://w.example/x', {
      headers: { 'X-School-Id': 'alpha', 'X-Firestore-Database': 'school-beta' },
    });
    assert.equal((await scopeToSchool(req, env, tools)).FIRESTORE_DATABASE, 'school-alpha');
  });
});

describe('jobs per school', () => {
  const rows = [
    { id: 'alpha', status: 'active', database: 'school-alpha' },
    { id: 'beta', status: 'awaiting_director', database: 'school-beta' },
    { id: 'bad', status: 'active', database: 'platform' },
  ];
  const tools = { query: async () => rows };

  it('lists only schools that can be worked on', async () => {
    assert.deepEqual((await usableSchools(env, tools)).map((s) => s.id), ['alpha', 'beta']);
  });

  it('runs once per school, with the legacy default database first', async () => {
    const used = [];
    await forEachSchool(env, async (e) => used.push(e.FIRESTORE_DATABASE ?? '(default)'), tools);
    assert.deepEqual(used, ['(default)', 'school-alpha', 'school-beta']);
  });

  it('skips the legacy default once a school is required', async () => {
    const used = [];
    await forEachSchool({ ...env, REQUIRE_SCHOOL: 'true' },
      async (e) => used.push(e.FIRESTORE_DATABASE), tools);
    assert.deepEqual(used, ['school-alpha', 'school-beta']);
  });

  it('carries on with the other schools when one fails', async () => {
    const used = [];
    const errors = console.error;
    console.error = () => {};
    try {
      await forEachSchool({ ...env, REQUIRE_SCHOOL: 'true' }, async (e) => {
        used.push(e.SCHOOL_ID);
        if (e.SCHOOL_ID === 'alpha') throw new Error('boom');
      }, tools);
    } finally {
      console.error = errors;
    }
    assert.deepEqual(used, ['alpha', 'beta']);
  });
});
