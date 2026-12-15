'use strict';

// The platform database rules, tested on their own (they are loaded as the
// only ruleset of the emulator's database). Run like the main rules test:
//   firebase emulators:exec --only firestore --project demo-platform \
//     "npm --prefix rules-tests run test:platform"

const fs = require('fs');
const path = require('path');
const {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} = require('@firebase/rules-unit-testing');
const { collection, doc, getDoc, getDocs, query, setDoc, where } = require('firebase/firestore');

let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-platform',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '..', 'platform.rules'), 'utf8') },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'schools/alpha'), { name: 'Alpha', database: 'school-alpha', status: 'active' });
    await setDoc(doc(db, 'schools/new'), { name: 'New', database: 'school-new', status: 'awaiting_director' });
    await setDoc(doc(db, 'schools/alpha/private/info'), { uhpabNumber: 'U028' });
    await setDoc(doc(db, 'uhpabNumbers/U028'), { schoolId: 'alpha' });
  });
});
after(() => env.cleanup());

const anyone = () => env.unauthenticatedContext().firestore();
const signedIn = () => env.authenticatedContext('someone').firestore();

describe('platform database rules', () => {
  it('lets anyone read one school, whatever its status', async () => {
    await assertSucceeds(getDoc(doc(anyone(), 'schools/alpha')));
    await assertSucceeds(getDoc(doc(anyone(), 'schools/new')));
  });

  it('lists only live schools', async () => {
    const live = query(collection(anyone(), 'schools'), where('status', '==', 'active'));
    await assertSucceeds(getDocs(live));
    await assertFails(getDocs(collection(anyone(), 'schools')));
    await assertFails(getDocs(query(collection(anyone(), 'schools'),
      where('status', '==', 'awaiting_director'))));
  });

  it('cannot be written from the app, signed in or not', async () => {
    await assertFails(setDoc(doc(anyone(), 'schools/x'), { name: 'X', database: 'school-x', status: 'active' }));
    await assertFails(setDoc(doc(signedIn(), 'schools/alpha'), { name: 'Changed', database: 'school-alpha', status: 'active' }));
  });

  it('keeps registration numbers and the number index private', async () => {
    await assertFails(getDoc(doc(signedIn(), 'schools/alpha/private/info')));
    await assertFails(getDoc(doc(signedIn(), 'uhpabNumbers/U028')));
    await assertFails(getDocs(collection(signedIn(), 'uhpabNumbers')));
    await assertFails(setDoc(doc(signedIn(), 'uhpabNumbers/Z1'), { schoolId: 'alpha' }));
  });
});
