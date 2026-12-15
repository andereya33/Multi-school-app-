import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, '..', 'add_school.mjs');
const preload = path.join(here, 'fake_google.mjs');
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const account = JSON.stringify({
  client_email: 'svc@example.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
});

let store;
beforeEach(() => { store = path.join(mkdtempSync(path.join(tmpdir(), 'owner-')), 'store.json'); });

const add = (args, extra = {}) =>
  spawnSync(process.execPath, ['--import', preload, script, ...args, '--location', 'eur3'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      FIREBASE_PROJECT_ID: 'proj',
      FIREBASE_SERVICE_ACCOUNT: account,
      FAKE_STORE: store,
      ...extra,
    },
  });
const state = () => (existsSync(store) ? JSON.parse(readFileSync(store, 'utf8')) : { docs: {}, databases: [] });
const status = (id) => state().docs[`platform/schools/${id}`]?.status?.stringValue;

describe('add_school', () => {
  it('adds a school, its records and its own database', () => {
    const r = add(['--id', 'alpha', '--name', 'Alpha School', '--uhpab', 'U028']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(state().databases, ['school-alpha']);
    assert.equal(status('alpha'), 'awaiting_director');
    assert.equal(state().docs['platform/schools/alpha'].database.stringValue, 'school-alpha');
    assert.ok(state().docs['platform/schools/alpha/private/info'].uhpabNumber);
    assert.ok(state().docs['platform/uhpabNumbers/U028']);
  });

  it('keeps registration numbers out of the public school record', () => {
    add(['--id', 'alpha', '--name', 'Alpha School', '--uhpab', 'U028']);
    assert.deepEqual(Object.keys(state().docs['platform/schools/alpha']).sort(),
      ['database', 'name', 'status']);
  });

  it('refuses the same UHPAB number a second time, however it is typed', () => {
    assert.equal(add(['--id', 'alpha', '--name', 'Alpha School', '--uhpab', 'U028']).status, 0);
    const again = add(['--id', 'beta', '--name', 'Beta School', '--uhpab', 'u-028']);
    assert.notEqual(again.status, 0);
    assert.match(again.stderr, /already registered as school "alpha"/);
    assert.equal(status('beta'), undefined);
    assert.deepEqual(state().databases, ['school-alpha']);
  });

  it('refuses a school id that is taken and frees the number it claimed', () => {
    assert.equal(add(['--id', 'alpha', '--name', 'Alpha School', '--uhpab', 'U028']).status, 0);
    const r = add(['--id', 'alpha', '--name', 'Other School', '--uhpab', 'U999']);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /already exists/);
    assert.equal(state().docs['platform/uhpabNumbers/U999'], undefined);
    assert.equal(status('alpha'), 'awaiting_director');
  });

  it('undoes everything when the database cannot be created', () => {
    const r = add(['--id', 'gamma', '--name', 'Gamma School', '--uhpab', 'U777'], { FAKE_DB_FAILS: '1' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Nothing was added/);
    assert.equal(status('gamma'), undefined);
    assert.equal(state().docs['platform/uhpabNumbers/U777'], undefined);
    assert.equal(state().docs['platform/schools/gamma/private/info'], undefined);
    // The number and id can be used again afterwards.
    assert.equal(add(['--id', 'gamma', '--name', 'Gamma School', '--uhpab', 'U777']).status, 0);
  });
});
