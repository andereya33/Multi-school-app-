#!/usr/bin/env node
// Adds a school you have verified to the platform database and creates the
// school's own Firestore database. Nobody can register a school you have not
// added first.
//
//   node tool/owner/add_school.mjs --id rcsn --name "Rakai Community School of Nursing" \
//     --uhpab U028 --location eur3 [--dry-run]
//
// Needs, as environment variables:
//   FIREBASE_PROJECT_ID        e.g. mult-school-app-1
//   FIREBASE_SERVICE_ACCOUNT   the service account key (the JSON itself, or the
//                              path to the file). It must be allowed to create
//                              Firestore databases and edit their data, for
//                              example the Cloud Datastore Owner role.
//
// The platform database (`platform`) must already exist. A school's UHPAB
// number can be registered once; a second try is refused.

import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  createDocument,
  deleteDocument,
  mergeDocument,
  read,
  serviceToken,
} from '../../worker/src/service_account.js';
import { PLATFORM_DATABASE } from '../../worker/src/school.js';
import {
  databaseIdFor,
  privateRecord,
  publicRecord,
  uhpabKey,
  validateNewSchool,
} from './school_record.mjs';

const { values } = parseArgs({
  options: {
    id: { type: 'string' },
    name: { type: 'string' },
    uhpab: { type: 'string' },
    location: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
  },
});

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const checked = validateNewSchool(values);
if (!checked.ok) fail(`Fix these first:\n- ${checked.problems.join('\n- ')}`);
if (!values.location) {
  fail('--location: where the school database is kept, e.g. eur3. Use the same place as your other databases.');
}

const { id } = values;
const database = databaseIdFor(id);
const key = uhpabKey(checked.uhpab);

if (values['dry-run']) {
  console.log(`Would add school "${checked.name}" (${id}), UHPAB ${checked.uhpab}`);
  console.log(`  platform: schools/${id}, schools/${id}/private/info, uhpabNumbers/${key}`);
  console.log(`  new database: ${database} in ${values.location}`);
  process.exit(0);
}

const project = process.env.FIREBASE_PROJECT_ID;
let account = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!project || !account) fail('Set FIREBASE_PROJECT_ID and FIREBASE_SERVICE_ACCOUNT first.');
if (existsSync(account)) account = readFileSync(account, 'utf8');

const platform = {
  FIREBASE_PROJECT_ID: project,
  FIREBASE_SERVICE_ACCOUNT: account,
  FIRESTORE_DATABASE: PLATFORM_DATABASE,
};

async function createDatabase() {
  const headers = {
    Authorization: `Bearer ${await serviceToken(platform, 'https://www.googleapis.com/auth/cloud-platform')}`,
    'Content-Type': 'application/json',
  };
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${project}/databases?databaseId=${database}`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ type: 'FIRESTORE_NATIVE', locationId: values.location }),
    },
  );
  if (res.status === 409) throw new Error(`The database ${database} already exists.`);
  if (!res.ok) throw new Error(`Could not create the database (${res.status}): ${await res.text()}`);
  let operation = await res.json();
  for (let i = 0; i < 60 && !operation.done; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    operation = await (await fetch(`https://firestore.googleapis.com/v1/${operation.name}`, { headers })).json();
  }
  if (!operation.done) throw new Error('The database is still being created. Check the Firebase console.');
  if (operation.error) throw new Error(`Could not create the database: ${operation.error.message}`);
}

const now = new Date();
let createdSchool = false;
let createdPrivate = false;
let createdDatabase = false;

// 1. Claim the UHPAB number: a second school with it is refused.
if (!(await createDocument(platform, 'uhpabNumbers', key, { schoolId: id, createdAt: now }))) {
  const existing = await read(platform, `uhpabNumbers/${key}`);
  fail(`UHPAB number ${checked.uhpab} is already registered${existing?.schoolId ? ` as school "${existing.schoolId}"` : ''}.`);
}

try {
  // 2. The school's records. It cannot be used until its database exists.
  createdSchool = await createDocument(platform, 'schools', id,
    publicRecord({ name: checked.name, database, status: 'provisioning' }));
  if (!createdSchool) throw new Error(`A school with the id "${id}" already exists.`);
  createdPrivate = await createDocument(platform, `schools/${id}/private`, 'info',
    privateRecord({ uhpab: checked.uhpab, createdAt: now }));

  // 3. Its own database.
  await createDatabase();
  createdDatabase = true;

  // 4. Ready for its director to register.
  await mergeDocument(platform, `schools/${id}`, { status: 'awaiting_director' });
} catch (e) {
  if (!createdDatabase) {
    // Undo what was written, so the number and the id can be used again.
    if (createdPrivate) await deleteDocument(platform, `schools/${id}/private/info`).catch(() => {});
    if (createdSchool) await deleteDocument(platform, `schools/${id}`).catch(() => {});
    await deleteDocument(platform, `uhpabNumbers/${key}`).catch(() => {});
  }
  fail(`${e.message}${createdDatabase ? '\nThe database exists; finish the school by hand.' : '\nNothing was added.'}`);
}

console.log(`Added "${checked.name}" as ${id}; its database is ${database}.`);
console.log('Next: deploy the school rules and indexes to that database, then the director registers.');
