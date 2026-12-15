// Which school a request or a job is for.
//
// Every school has its own Firestore database. A small `platform` database,
// edited only by the app owner, lists them: `schools/{schoolId}` holds the
// school's name, its database name and its status. The app sends only the
// school's id (X-School-Id); the database name always comes from the platform
// record, never from the request, so a caller cannot point the Worker at
// another database. The rest of the Worker works on the `env` this returns.

import { HttpError } from './common.js';
import { query, read } from './service_account.js';

export const SCHOOL_HEADER = 'X-School-Id';
export const PLATFORM_DATABASE = 'platform';

// A school may be used while it awaits its director's registration or is live;
// a suspended or unknown school is refused.
const USABLE = new Set(['awaiting_director', 'active']);

const SCHOOL_ID = /^[a-z0-9][a-z0-9-]{1,40}$/;
// Firestore database ids: 4 to 63 lowercase letters, digits and hyphens.
const DATABASE_ID = /^[a-z][a-z0-9-]{2,61}[a-z0-9]$/;

export const isSchoolId = (value) =>
  typeof value === 'string' && SCHOOL_ID.test(value);

// The platform database itself and the legacy default can never be a school's.
export const isSchoolDatabase = (value) =>
  typeof value === 'string' && DATABASE_ID.test(value) &&
  value !== PLATFORM_DATABASE;

const CACHE_MS = 60 * 1000;
const cache = new Map();

export const clearSchoolCache = () => cache.clear();

const platformEnv = (env) => ({ ...env, FIRESTORE_DATABASE: PLATFORM_DATABASE });

export const schoolEnv = (env, school) => ({
  ...env,
  FIRESTORE_DATABASE: school.database,
  SCHOOL_ID: school.id,
});

const toSchool = (id, record) => {
  if (!record || !USABLE.has(record.status) || !isSchoolDatabase(record.database)) {
    return null;
  }
  return { id, database: record.database, status: record.status };
};

// Reads the school's platform record (kept for a minute per Worker instance).
export async function resolveSchool(env, id, tools = { read }, now = Date.now()) {
  if (!isSchoolId(id)) throw new HttpError(400, 'Choose a school first.');
  const hit = cache.get(id);
  if (hit && hit.expires > now) {
    if (!hit.school) throw new HttpError(403, 'This school is not available.');
    return hit.school;
  }
  const record = await tools.read(platformEnv(env), `schools/${id}`);
  const school = toSchool(id, record);
  cache.set(id, { school, expires: now + CACHE_MS });
  if (!school) throw new HttpError(403, 'This school is not available.');
  return school;
}

// The env to handle one request with. Without a school header the legacy
// default database is used, until REQUIRE_SCHOOL is turned on.
export async function scopeToSchool(request, env, tools = { read }) {
  const id = request.headers.get(SCHOOL_HEADER);
  if (!id) {
    if (env.REQUIRE_SCHOOL === 'true') throw new HttpError(400, 'Choose a school first.');
    return env;
  }
  return schoolEnv(env, await resolveSchool(env, id, tools));
}

// Every school that can be worked on, read from the platform database.
export async function usableSchools(env, tools = { query }) {
  const rows = await tools.query(platformEnv(env), '', {
    from: [{ collectionId: 'schools' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'status' },
        op: 'IN',
        value: {
          arrayValue: { values: [...USABLE].map((stringValue) => ({ stringValue })) },
        },
      },
    },
  });
  return rows.map((row) => toSchool(row.id, row)).filter(Boolean);
}

// Runs a job for one school at a time; one school failing does not stop the
// others. The legacy default database is included until REQUIRE_SCHOOL is on.
export async function forEachSchool(env, run, tools = { query }) {
  const targets = [];
  if (env.REQUIRE_SCHOOL !== 'true') targets.push({ label: 'default', env });
  for (const school of await usableSchools(env, tools)) {
    targets.push({ label: school.id, env: schoolEnv(env, school) });
  }
  for (const target of targets) {
    try {
      await run(target.env);
    } catch (e) {
      console.error(`Job failed for school ${target.label}`, e);
    }
  }
}
