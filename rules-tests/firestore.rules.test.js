'use strict';

// Run with: firebase emulators:exec --only firestore --project demo-school \
//   "npm --prefix rules-tests test"
// (CI does this in the `rules` job.)

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = require('@firebase/rules-unit-testing');
const {
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  serverTimestamp,
  writeBatch,
  query,
  where,
  Timestamp,
  deleteField,
  FieldPath,
  arrayUnion,
  arrayRemove,
  Bytes,
} = require('firebase/firestore');

let env;

const subject = {
  name: 'Anatomy',
  programType: 'nursing',
  year: 1,
  semester: 1,
};

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-school',
    firestore: {
      rules: fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8'),
    },
  });
});

after(async () => {
  await env.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const staff = (name, role, status = 'active') => ({
      name,
      email: `${name.toLowerCase()}@example.com`,
      role,
      status,
    });
    await setDoc(doc(db, 'system/setup'), { principalUid: 'principal1', createdAt: new Date() });
    // The Worker records these at sign-up; new people must be staff accounts.
    for (const uid of ['applicant1', 'newtutor', 'newtutor2', 'newtutor3']) {
      await setDoc(doc(db, `account_kinds/${uid}`), { kind: 'staff' });
    }
    await setDoc(doc(db, 'staff/principal1'), staff('Principal', 'principal'));
    await setDoc(doc(db, 'staff/registrar1'), staff('Registrar', 'registrar'));
    await setDoc(doc(db, 'staff/registrar2'), staff('Suspended', 'registrar', 'suspended'));
    await setDoc(doc(db, 'staff/bursar1'), staff('Bursar', 'bursar'));
    await setDoc(doc(db, 'staff/deputy1'), staff('Deputy', 'deputyPrincipal'));
    await setDoc(doc(db, 'staff/deputy2'), staff('Terminated', 'deputyPrincipal', 'suspended'));
    await setDoc(doc(db, 'staff/director1'), { ...staff('Director1', 'director'), leading: true });
    await setDoc(doc(db, 'staff/director2'), { ...staff('Director2', 'director'), leading: false });
    await setDoc(doc(db, 'staff/director3'), { ...staff('Director3', 'director', 'suspended'), leading: false });
    await setDoc(doc(db, 'staff/askari1'), { ...staff('Askari', 'staffMember'), position: 'Askari' });
    await setDoc(doc(db, 'staff/regasst1'), { ...staff('RegAsst', 'staffMember'), position: 'Deputy Registrar', roles: ['registrarAssistant'] });
    await setDoc(doc(db, 'staff/bursarasst1'), { ...staff('BursarAsst', 'staffMember'), position: 'Assistant Bursar', roles: ['bursarAssistant'] });
    await setDoc(doc(db, 'staff/publisher1'), { ...staff('Publisher', 'staffMember'), position: 'Chaplain', roles: ['publisher'] });
    await setDoc(doc(db, 'staff/regasst2'), { ...staff('RegAsstOff', 'staffMember', 'suspended'), position: 'Deputy Registrar', roles: ['registrarAssistant'] });
    await setDoc(doc(db, 'tutors/tutor1'), { name: 'T', email: 't@example.com', status: 'active' });
    await setDoc(doc(db, 'tutors/tutor2'), { name: 'S', email: 's@example.com', status: 'suspended' });
    await setDoc(doc(db, 'tutors/tutor3'), { name: 'U', email: 'u@example.com', status: 'active' });
    await setDoc(doc(db, 'tutors/tutorP'), { name: 'Pending', email: 'p@example.com', status: 'pending' });
    await setDoc(doc(db, 'tutor_assignments/tutor1_s1'), { tutorId: 'tutor1', subjectId: 's1' });
    await setDoc(doc(db, 'tutor_assignments/tutor2_s1'), { tutorId: 'tutor2', subjectId: 's1' });
    await setDoc(doc(db, 'public_posts/pub1'), { ...basePost('tutor1', 'T', 'tutor'), status: 'published', createdAt: new Date() });
    await setDoc(doc(db, 'public_posts/pend1'), { ...basePost('tutor1', 'T', 'tutor'), status: 'pending', createdAt: new Date() });
    await setDoc(doc(db, 'timetables/tt_draft'), { ...ttBase('registrar1'), status: 'draft', createdAt: new Date(), updatedAt: new Date() });
    await setDoc(doc(db, 'timetables/tt_pub'), { ...ttBase('registrar1'), status: 'published', createdAt: new Date(), updatedAt: new Date() });
    await setDoc(doc(db, 'subjects/s1'), subject);
    await setDoc(doc(db, 'content_items/existing1'), {
      subjectId: 's1', category: 'Notes', fileName: 'a.pdf',
      fileUrl: 'https://example.com/a.pdf', storagePath: 'x/a.pdf',
      isArchived: false, uploadedByTutorId: 'tutor1',
    });
    await setDoc(doc(db, 'students/stu1'), { studentNumber: 'X', name: 'Student', status: 'active' });
    await setDoc(doc(db, 'intakes/JULY26'), { label: 'JULY26', admissionOpen: true, uhpabVerified: false, sets: {}, createdBy: 'registrar1', createdAt: new Date() });
    await setDoc(doc(db, 'intakes/JAN26'), { label: 'JAN26', admissionOpen: false, uhpabVerified: false, sets: {}, createdBy: 'registrar1', createdAt: new Date() });
    await setDoc(doc(db, 'intakes/JULY25'), { label: 'JULY25', admissionOpen: false, uhpabVerified: true, sets: {}, createdBy: 'registrar1', createdAt: new Date() });
    await setDoc(doc(db, 'admins/legacy'), { name: 'Old', email: 'old@example.com' });
  });
});

const newStaff = (createdBy, role) => ({
  name: 'New Person',
  email: 'new.person@example.com',
  role,
  status: 'active',
  createdAt: serverTimestamp(),
  createdBy,
});

const statusChange = (updatedBy, status) => ({
  status,
  updatedAt: serverTimestamp(),
  updatedBy,
});

const terminateStamp = (uid, reason = 'dismissed', extra = {}) => ({
  terminatedAt: serverTimestamp(),
  terminatedBy: uid,
  terminationReason: reason,
  ...extra,
});
const staffTerminate = (uid, reason, extra) => ({
  ...statusChange(uid, 'terminated'),
  ...terminateStamp(uid, reason, extra),
});
const tutorTerminate = (uid, reason, extra) => ({
  status: 'terminated',
  ...terminateStamp(uid, reason, extra),
});
const tutorSelfEnd = (uid) => tutorTerminate(uid, 'resigned');
const reinstate = (uid, extra = {}) => ({
  status: 'active',
  reinstatedAt: serverTimestamp(),
  reinstatedBy: uid,
  terminatedAt: deleteField(),
  terminatedBy: deleteField(),
  terminationReason: deleteField(),
  ...extra,
});
const basePost = (authorId, authorName, authorRole) => ({
  title: 'Open day',
  body: 'Everyone is welcome.',
  category: 'announcement',
  authorId,
  authorName,
  authorRole,
});

const newPost = (authorId, authorName, authorRole, status, extra = {}) => ({
  ...basePost(authorId, authorName, authorRole),
  status,
  createdAt: serverTimestamp(),
  ...extra,
});

// A student record belongs to a person; a new person's ID is the record's ID.
const withPerson = (id, data) => ({ personId: id, ...data });

// A student number's document in student_numbers; same key as the app's
// StudentNumber.bioKey.
const numberKey = (n) => (n.includes('/') ? n.replaceAll('/', '_') : `N_${n}`);

// An admission is one batch: the student record and the reservation of its
// number (the rules refuse a record without it). Takes the record's reference.
const admitStudent = (ref, data) => {
  const db = ref.firestore;
  const batch = writeBatch(db);
  batch.set(ref, data);
  if (typeof data.studentNumber === 'string') {
    batch.set(doc(db, `student_numbers/${numberKey(data.studentNumber)}`),
      { studentNumber: data.studentNumber, studentId: ref.id });
  }
  return batch.commit();
};

const ttBase = (uid) => ({
  title: 'Class Timetable',
  type: 'class',
  audience: 'students',
  status: 'draft',
  rows: 2,
  cols: 2,
  colWidths: [120, 120],
  cells: { r0c0: { t: 'Time', B: true } },
  footnotes: [],
  createdBy: uid,
  updatedBy: uid,
});

const newTimetable = (uid, extra = {}) => ({
  ...ttBase(uid),
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  ...extra,
});

const ttEdit = (uid, extra = {}) => ({
  title: 'Edited title',
  updatedAt: serverTimestamp(),
  updatedBy: uid,
  ...extra,
});

const as = (uid) => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();
// A signed-in student account. `pinUntil` is the PIN session the Worker sets
// after a correct PIN (seconds since 1970): live by default; null leaves the
// claim off, as it is before the PIN is entered or after sign-out.
const student = (uid, pinUntil = Math.floor(Date.now() / 1000) + 3600) =>
  env.authenticatedContext(uid, pinUntil === null ? {} : { pinUntil }).firestore();

describe('staff collection', () => {
  it('signed-out users cannot read or list staff', async () => {
    await assertFails(getDoc(doc(anon(), 'staff/principal1')));
    await assertFails(getDocs(collection(anon(), 'staff')));
  });

  it('a staff member can read their own record', async () => {
    await assertSucceeds(getDoc(doc(as('registrar1'), 'staff/registrar1')));
    await assertSucceeds(getDoc(doc(as('bursar1'), 'staff/bursar1')));
  });

  it('a suspended staff member can still read their own record (login explains why)', async () => {
    await assertSucceeds(getDoc(doc(as('registrar2'), 'staff/registrar2')));
  });

  it('registrar and bursar cannot read another staff record or list staff', async () => {
    await assertFails(getDoc(doc(as('registrar1'), 'staff/principal1')));
    await assertFails(getDoc(doc(as('bursar1'), 'staff/registrar1')));
    await assertFails(getDocs(collection(as('registrar1'), 'staff')));
  });

  it('a tutor or any other signed-in user cannot read staff', async () => {
    await assertFails(getDoc(doc(as('tutor1'), 'staff/principal1')));
    await assertFails(getDocs(collection(as('tutor1'), 'staff')));
  });

  it('the principal can read any record and list staff', async () => {
    await assertSucceeds(getDoc(doc(as('principal1'), 'staff/bursar1')));
    await assertSucceeds(getDocs(collection(as('principal1'), 'staff')));
  });

  it('active and suspended staff cannot be deleted, even by the principal', async () => {
    await assertFails(deleteDoc(doc(as('principal1'), 'staff/bursar1')));
    await assertFails(deleteDoc(doc(as('principal1'), 'staff/registrar2')));
    await assertFails(deleteDoc(doc(as('registrar1'), 'staff/registrar1')));
  });

  it('a new user cannot make themselves staff (the old admin-takeover bug)', async () => {
    await assertFails(setDoc(doc(as('attacker'), 'staff/attacker'), newStaff('attacker', 'principal')));
    await assertFails(setDoc(doc(as('attacker'), 'staff/attacker'), newStaff('attacker', 'registrar')));
    await assertFails(updateDoc(doc(as('registrar1'), 'staff/registrar1'), { role: 'principal' }));
  });

  it('only the principal can create staff, and only registrar or bursar', async () => {
    await assertSucceeds(setDoc(doc(as('principal1'), 'staff/new1'), newStaff('principal1', 'registrar')));
    await assertSucceeds(setDoc(doc(as('principal1'), 'staff/new2'), newStaff('principal1', 'bursar')));
    await assertFails(setDoc(doc(as('principal1'), 'staff/new3'), newStaff('principal1', 'principal')));
    await assertFails(setDoc(doc(as('principal1'), 'staff/new8'), newStaff('principal1', 'deputyPrincipal')));
    await assertFails(setDoc(doc(as('registrar1'), 'staff/new4'), newStaff('registrar1', 'bursar')));
    await assertFails(setDoc(doc(as('bursar1'), 'staff/new5'), newStaff('bursar1', 'registrar')));
    await assertFails(setDoc(doc(as('tutor1'), 'staff/new6'), newStaff('tutor1', 'registrar')));
    await assertFails(setDoc(doc(anon(), 'staff/new7'), newStaff('principal1', 'registrar')));
  });

  it('the principal adds staff with a phone; a bad phone is refused', async () => {
    await assertSucceeds(setDoc(doc(as('principal1'), 'staff/ph1'), { ...newStaff('principal1', 'registrar'), phone: '0700000000' }));
    await assertFails(setDoc(doc(as('principal1'), 'staff/ph2'), { ...newStaff('principal1', 'bursar'), phone: '123' }));
    await assertFails(setDoc(doc(as('principal1'), 'staff/ph3'), { ...newStaff('principal1', 'bursar'), phone: 700000000 }));
    await assertFails(setDoc(doc(as('principal1'), 'staff/ph4'), { ...newStaff('principal1', 'bursar'), phone: '0'.repeat(16) }));
  });

  it('a created staff record must be well-formed', async () => {
    const db = as('principal1');
    await assertFails(setDoc(doc(db, 'staff/bad1'), { ...newStaff('principal1', 'registrar'), status: 'suspended' }));
    await assertFails(setDoc(doc(db, 'staff/bad2'), { ...newStaff('principal1', 'registrar'), createdBy: 'someone-else' }));
    await assertFails(setDoc(doc(db, 'staff/bad3'), { ...newStaff('principal1', 'registrar'), extra: true }));
    await assertFails(setDoc(doc(db, 'staff/bad4'), { ...newStaff('principal1', 'registrar'), name: 'X' }));
    await assertFails(setDoc(doc(db, 'staff/bad5'), { ...newStaff('principal1', 'registrar'), email: 'not-an-email' }));
    await assertFails(setDoc(doc(db, 'staff/bad6'), { ...newStaff('principal1', 'registrar'), createdAt: new Date(0) }));
  });

  it('the principal cannot overwrite an existing staff record via create', async () => {
    await assertFails(setDoc(doc(as('principal1'), 'staff/principal1'), newStaff('principal1', 'registrar')));
  });

  it('the principal can suspend and reactivate others', async () => {
    const db = as('principal1');
    await assertSucceeds(updateDoc(doc(db, 'staff/bursar1'), statusChange('principal1', 'suspended')));
    await assertSucceeds(updateDoc(doc(db, 'staff/registrar2'), statusChange('principal1', 'active')));
  });

  it('the principal cannot change anything but status, nor themselves', async () => {
    const db = as('principal1');
    await assertFails(updateDoc(doc(db, 'staff/bursar1'), { ...statusChange('principal1', 'suspended'), role: 'principal' }));
    await assertFails(updateDoc(doc(db, 'staff/bursar1'), { ...statusChange('principal1', 'suspended'), name: 'Renamed' }));
    await assertFails(updateDoc(doc(db, 'staff/bursar1'), statusChange('someone-else', 'suspended')));
    await assertFails(updateDoc(doc(db, 'staff/bursar1'), statusChange('principal1', 'deleted')));
    await assertFails(updateDoc(doc(db, 'staff/principal1'), statusChange('principal1', 'suspended')));
  });

  it('other staff cannot change status, including un-suspending themselves', async () => {
    await assertFails(updateDoc(doc(as('registrar1'), 'staff/bursar1'), statusChange('registrar1', 'suspended')));
    await assertFails(updateDoc(doc(as('registrar2'), 'staff/registrar2'), statusChange('registrar2', 'active')));
    await assertFails(updateDoc(doc(as('bursar1'), 'staff/bursar1'), statusChange('bursar1', 'suspended')));
  });
});

describe('deputy principal and custom positions (staff)', () => {
  const withPosition = (data, position) => ({ ...data, position });

  it('the deputy can read any staff record and list staff', async () => {
    await assertSucceeds(getDoc(doc(as('deputy1'), 'staff/bursar1')));
    await assertSucceeds(getDoc(doc(as('deputy1'), 'staff/principal1')));
    await assertSucceeds(getDocs(collection(as('deputy1'), 'staff')));
  });

  it('custom-position staff can read only their own record and cannot list', async () => {
    await assertSucceeds(getDoc(doc(as('askari1'), 'staff/askari1')));
    await assertFails(getDoc(doc(as('askari1'), 'staff/bursar1')));
    await assertFails(getDocs(collection(as('askari1'), 'staff')));
  });

  it('the principal cannot appoint the deputy or add custom-position staff by hand', async () => {
    const db = as('principal1');
    await assertFails(setDoc(doc(db, 'staff/dep9'), newStaff('principal1', 'deputyPrincipal')));
    await assertFails(setDoc(doc(db, 'staff/ask9'), withPosition(newStaff('principal1', 'staffMember'), 'Askari')));
  });

  it('the deputy cannot add anyone: registrar, bursar, custom staff, another deputy or a principal', async () => {
    const db = as('deputy1');
    await assertFails(setDoc(doc(db, 'staff/n1'), newStaff('deputy1', 'registrar')));
    await assertFails(setDoc(doc(db, 'staff/n2'), newStaff('deputy1', 'bursar')));
    await assertFails(setDoc(doc(db, 'staff/n3'), withPosition(newStaff('deputy1', 'staffMember'), 'Accountant')));
    await assertFails(setDoc(doc(db, 'staff/n4'), newStaff('deputy1', 'deputyPrincipal')));
    await assertFails(setDoc(doc(db, 'staff/n5'), newStaff('deputy1', 'principal')));
  });

  it('nobody else can create staff, including custom-position staff', async () => {
    const rec = withPosition(newStaff('askari1', 'staffMember'), 'Askari');
    await assertFails(setDoc(doc(as('askari1'), 'staff/m1'), rec));
    await assertFails(setDoc(doc(as('registrar1'), 'staff/m2'), withPosition(newStaff('registrar1', 'staffMember'), 'Askari')));
    await assertFails(setDoc(doc(as('tutor1'), 'staff/m3'), withPosition(newStaff('tutor1', 'staffMember'), 'Askari')));
    await assertFails(setDoc(doc(anon(), 'staff/m4'), withPosition(newStaff('principal1', 'staffMember'), 'Askari')));
  });

  it('a custom position needs a sensible title, and only custom-position staff carry one', async () => {
    const db = as('principal1');
    await assertFails(setDoc(doc(db, 'staff/p1'), newStaff('principal1', 'staffMember')));
    await assertFails(setDoc(doc(db, 'staff/p2'), withPosition(newStaff('principal1', 'staffMember'), 'A')));
    await assertFails(setDoc(doc(db, 'staff/p3'), withPosition(newStaff('principal1', 'staffMember'), 'x'.repeat(61))));
    await assertFails(setDoc(doc(db, 'staff/p4'), withPosition(newStaff('principal1', 'staffMember'), 42)));
    await assertFails(setDoc(doc(db, 'staff/p5'), withPosition(newStaff('principal1', 'registrar'), 'Askari')));
  });

  it('the deputy can suspend and reactivate registrar, bursar and custom-position staff', async () => {
    const db = as('deputy1');
    await assertSucceeds(updateDoc(doc(db, 'staff/bursar1'), statusChange('deputy1', 'suspended')));
    await assertSucceeds(updateDoc(doc(db, 'staff/askari1'), statusChange('deputy1', 'suspended')));
    await assertSucceeds(updateDoc(doc(db, 'staff/registrar2'), statusChange('deputy1', 'active')));
  });

  it('the deputy cannot touch the principal or the deputy record', async () => {
    const db = as('deputy1');
    await assertFails(updateDoc(doc(db, 'staff/principal1'), statusChange('deputy1', 'suspended')));
    await assertFails(updateDoc(doc(db, 'staff/deputy1'), statusChange('deputy1', 'suspended')));
    await assertFails(updateDoc(doc(db, 'staff/deputy2'), statusChange('deputy1', 'active')));
  });

  it('only the principal can suspend or reactivate the deputy', async () => {
    await assertSucceeds(updateDoc(doc(as('principal1'), 'staff/deputy1'), statusChange('principal1', 'suspended')));
    await assertSucceeds(updateDoc(doc(as('principal1'), 'staff/deputy2'), statusChange('principal1', 'active')));
    await assertFails(updateDoc(doc(as('registrar1'), 'staff/deputy1'), statusChange('registrar1', 'suspended')));
    await assertFails(updateDoc(doc(as('askari1'), 'staff/deputy1'), statusChange('askari1', 'suspended')));
  });

  it('a terminated deputy loses all staff powers at once', async () => {
    await assertSucceeds(updateDoc(doc(as('principal1'), 'staff/deputy1'), statusChange('principal1', 'suspended')));
    await assertFails(getDocs(collection(as('deputy1'), 'staff')));
    await assertFails(setDoc(doc(as('deputy1'), 'staff/late1'), newStaff('deputy1', 'registrar')));
    await assertFails(setDoc(doc(as('deputy1'), 'subjects/late2'), subject));
  });

  it('custom-position staff cannot change anyone\'s status', async () => {
    await assertFails(updateDoc(doc(as('askari1'), 'staff/bursar1'), statusChange('askari1', 'suspended')));
    await assertFails(updateDoc(doc(as('askari1'), 'staff/askari1'), statusChange('askari1', 'active')));
  });
});

describe('staff_positions (the list on the Staff screen)', () => {
  const newPosition = (createdBy, title = 'Askari') => ({
    title,
    createdAt: serverTimestamp(),
    createdBy,
  });

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'staff_positions/pos1'), { title: 'Accountant', createdBy: 'principal1', createdAt: new Date() });
    });
  });

  it('anyone can read the list without signing in', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'staff_positions/pos1')));
    await assertSucceeds(getDocs(collection(anon(), 'staff_positions')));
  });

  it('the principal and the deputy can add a position', async () => {
    await assertSucceeds(setDoc(doc(as('principal1'), 'staff_positions/a1'), newPosition('principal1')));
    await assertSucceeds(setDoc(doc(as('deputy1'), 'staff_positions/a2'), newPosition('deputy1', 'Clinical Instructor')));
  });

  it('nobody else can add a position', async () => {
    await assertFails(setDoc(doc(as('registrar1'), 'staff_positions/b1'), newPosition('registrar1')));
    await assertFails(setDoc(doc(as('bursar1'), 'staff_positions/b2'), newPosition('bursar1')));
    await assertFails(setDoc(doc(as('askari1'), 'staff_positions/b3'), newPosition('askari1')));
    await assertFails(setDoc(doc(as('tutor1'), 'staff_positions/b4'), newPosition('tutor1')));
    await assertFails(setDoc(doc(anon(), 'staff_positions/b5'), newPosition('principal1')));
    await assertFails(setDoc(doc(as('registrar2'), 'staff_positions/b6'), newPosition('registrar2')));
  });

  it('a position must be well-formed', async () => {
    const db = as('principal1');
    await assertFails(setDoc(doc(db, 'staff_positions/c1'), newPosition('principal1', 'A')));
    await assertFails(setDoc(doc(db, 'staff_positions/c2'), newPosition('principal1', 'x'.repeat(61))));
    await assertFails(setDoc(doc(db, 'staff_positions/c3'), newPosition('someone-else')));
    await assertFails(setDoc(doc(db, 'staff_positions/c4'), { ...newPosition('principal1'), extra: true }));
    await assertFails(setDoc(doc(db, 'staff_positions/c5'), { ...newPosition('principal1'), createdAt: new Date(0) }));
  });

  it('positions are never edited; the principal and deputy can remove them, nobody else', async () => {
    await assertFails(updateDoc(doc(as('principal1'), 'staff_positions/pos1'), { title: 'Renamed' }));
    await assertFails(deleteDoc(doc(as('registrar1'), 'staff_positions/pos1')));
    await assertFails(deleteDoc(doc(as('askari1'), 'staff_positions/pos1')));
    await assertFails(deleteDoc(doc(anon(), 'staff_positions/pos1')));
    await assertSucceeds(deleteDoc(doc(as('deputy1'), 'staff_positions/pos1')));
  });
});

describe('deputy principal in the rest of the app', () => {
  it('the deputy views academics but cannot change them, like the principal', async () => {
    await assertFails(setDoc(doc(as('deputy1'), 'subjects/ds1'), subject));
    await assertFails(updateDoc(doc(as('deputy1'), 'students/stu1'), { status: 'suspended' }));
  });

  it('custom-position staff cannot write academic structure', async () => {
    await assertFails(setDoc(doc(as('askari1'), 'subjects/ds2'), subject));
    await assertFails(updateDoc(doc(as('askari1'), 'students/stu1'), { status: 'suspended' }));
  });

  it('the deputy publishes to the Public Space as themselves, like the principal', async () => {
    await assertSucceeds(setDoc(doc(as('deputy1'), 'public_posts/d1'), newPost('deputy1', 'Deputy', 'deputyPrincipal', 'published')));
    await assertFails(setDoc(doc(as('deputy1'), 'public_posts/d2'), newPost('deputy1', 'Deputy', 'principal', 'published')));
  });

  it('custom-position staff read the Public Space and post live under their own name', async () => {
    await assertSucceeds(getDoc(doc(as('askari1'), 'public_posts/pub1')));
    await assertSucceeds(setDoc(doc(as('askari1'), 'public_posts/k1'), newPost('askari1', 'Askari', 'staffMember', 'published')));
    await assertFails(setDoc(doc(as('askari1'), 'public_posts/k2'), newPost('askari1', 'Askari', 'staffMember', 'pending')));
    await assertFails(setDoc(doc(as('askari1'), 'public_posts/k3'), newPost('askari1', 'The Principal', 'staffMember', 'published')));
  });

  it('the deputy moderates like the principal; custom-position staff cannot', async () => {
    const stamp = (uid, status) => ({ status, reviewedBy: uid, reviewedAt: serverTimestamp() });
    // Custom-position staff first: once the deputy publishes pend1 it is
    // public and anyone could read it.
    await assertFails(getDoc(doc(as('askari1'), 'public_posts/pend1')));
    await assertFails(updateDoc(doc(as('askari1'), 'public_posts/pend1'), stamp('askari1', 'published')));
    await assertFails(deleteDoc(doc(as('askari1'), 'public_posts/pend1')));
    await assertSucceeds(getDoc(doc(as('deputy1'), 'public_posts/pend1')));
    await assertSucceeds(updateDoc(doc(as('deputy1'), 'public_posts/pend1'), stamp('deputy1', 'published')));
    await assertFails(deleteDoc(doc(as('deputy1'), 'public_posts/pub1')));
  });
});

describe('legacy admins collection is retired', () => {
  it('cannot be read or written by anyone', async () => {
    await assertFails(getDoc(doc(as('principal1'), 'admins/legacy')));
    await assertFails(getDoc(doc(anon(), 'admins/legacy')));
    await assertFails(setDoc(doc(as('attacker'), 'admins/attacker'), { name: 'A', email: 'a@example.com' }));
    await assertFails(setDoc(doc(as('principal1'), 'admins/principal1'), { name: 'P', email: 'p@example.com' }));
  });
});

describe('academic structure writes (the Registrar only)', () => {
  it('the registrar creates a subject; the principal cannot', async () => {
    await assertFails(setDoc(doc(as('principal1'), 'subjects/s2'), subject));
    await assertSucceeds(setDoc(doc(as('registrar1'), 'subjects/s3'), subject));
  });

  it('bursar, suspended staff, tutors and signed-out users cannot', async () => {
    await assertFails(setDoc(doc(as('bursar1'), 'subjects/s4'), subject));
    await assertFails(setDoc(doc(as('registrar2'), 'subjects/s5'), subject));
    await assertFails(setDoc(doc(as('tutor1'), 'subjects/s6'), subject));
    await assertFails(setDoc(doc(anon(), 'subjects/s7'), subject));
  });

  it('registrar can update a student record, bursar cannot', async () => {
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'students/stu1'), { status: 'suspended' }));
    await assertFails(updateDoc(doc(as('bursar1'), 'students/stu1'), { status: 'suspended' }));
    await assertFails(updateDoc(doc(as('principal1'), 'students/stu1'), { status: 'suspended' }));
  });

  it('a suspended tutor cannot suspend or edit other tutors', async () => {
    await assertFails(updateDoc(doc(as('tutor2'), 'tutors/tutor1'), { status: 'suspended' }));
    await assertFails(updateDoc(doc(as('tutor1'), 'tutors/tutor2'), { status: 'active' }));
  });
});

describe('content uploads (assignment check)', () => {
  const item = (tutorId) => ({
    subjectId: 's1',
    category: 'Notes',
    fileName: 'notes.pdf',
    fileUrl: 'https://example.com/notes.pdf',
    storagePath: 'subjects/s1/content/notes.pdf',
    isArchived: false,
    uploadedByTutorId: tutorId,
  });

  it('an active tutor assigned to the subject can upload', async () => {
    await assertSucceeds(setDoc(doc(as('tutor1'), 'content_items/c1'), item('tutor1')));
  });

  it('an active tutor NOT assigned to the subject cannot', async () => {
    await assertFails(setDoc(doc(as('tutor3'), 'content_items/c2'), item('tutor3')));
  });

  it('a suspended tutor cannot, even if still assigned', async () => {
    await assertFails(setDoc(doc(as('tutor2'), 'content_items/c3'), item('tutor2')));
  });

  it('a tutor cannot upload on behalf of another tutor', async () => {
    await assertFails(setDoc(doc(as('tutor1'), 'content_items/c4'), item('tutor3')));
  });

  it('a signed-out user cannot upload', async () => {
    await assertFails(setDoc(doc(anon(), 'content_items/c5'), item('tutor1')));
  });

  it('a record cannot point outside its own subject folder', async () => {
    for (const [id, storagePath] of [
      ['c6', 'subjects/other/content/notes.pdf'],
      ['c7', 'x/notes.pdf'],
    ]) {
      await assertFails(setDoc(doc(as('tutor1'), `content_items/${id}`),
        { ...item('tutor1'), storagePath }));
    }
  });
});

describe('content categories (the tutor\'s own label)', () => {
  const file = (category) => ({
    subjectId: 's1',
    fileName: 'notes.pdf',
    fileUrl: 'https://example.com/notes.pdf',
    storagePath: 'subjects/s1/content/notes.pdf',
    isArchived: false,
    uploadedByTutorId: 'tutor1',
    ...(category === undefined ? {} : { category }),
  });

  it('an assigned tutor may use any category of 2 to 60 characters', async () => {
    const db = as('tutor1');
    await assertSucceeds(setDoc(doc(db, 'content_items/cat1'), file('Handouts')));
    await assertSucceeds(setDoc(doc(db, 'content_items/cat2'), file('Week 3 clinical checklist')));
    await assertSucceeds(setDoc(doc(db, 'content_items/cat3'), file('x'.repeat(60))));
  });

  it('a missing, non-text, too short or too long category is refused', async () => {
    const db = as('tutor1');
    await assertFails(setDoc(doc(db, 'content_items/cat4'), file()));
    await assertFails(setDoc(doc(db, 'content_items/cat5'), file(7)));
    await assertFails(setDoc(doc(db, 'content_items/cat6'), file('A')));
    await assertFails(setDoc(doc(db, 'content_items/cat7'), file('x'.repeat(61))));
  });

  it('there is no shared category list any more', async () => {
    await assertFails(setDoc(doc(as('registrar1'), 'content_types/new1'), { name: 'Syllabus' }));
    await assertFails(setDoc(doc(as('tutor1'), 'content_types/new2'), { name: 'Syllabus' }));
  });

  it('a tutor can relabel their own file with a valid category', async () => {
    const ref = doc(as('tutor1'), 'content_items/existing1');
    await assertSucceeds(updateDoc(ref, { category: 'Past Papers' }));
    await assertSucceeds(updateDoc(ref, { category: 'x'.repeat(60) }));
  });

  it('a relabel with a too short, too long or non-text category is refused', async () => {
    const ref = doc(as('tutor1'), 'content_items/existing1');
    await assertFails(updateDoc(ref, { category: 'A' }));
    await assertFails(updateDoc(ref, { category: 'x'.repeat(61) }));
    await assertFails(updateDoc(ref, { category: 9 }));
  });

  it('a relabel cannot carry any other change', async () => {
    const ref = doc(as('tutor1'), 'content_items/existing1');
    await assertFails(updateDoc(ref, { category: 'Handouts', fileName: 'x.pdf' }));
  });

  it('another tutor, a suspended tutor or a stranger cannot relabel the file', async () => {
    for (const db of [as('tutor2'), as('tutor3'), anon()]) {
      await assertFails(updateDoc(doc(db, 'content_items/existing1'), { category: 'Handouts' }));
    }
  });
});

describe('subjects and content items need a sign-in', () => {
  it('a signed-out visitor cannot read subjects or content items', async () => {
    await assertFails(getDoc(doc(anon(), 'subjects/s1')));
    await assertFails(getDocs(collection(anon(), 'subjects')));
    await assertFails(getDocs(collection(anon(), 'content_items')));
  });

  it('staff and active tutors can', async () => {
    for (const uid of ['registrar1', 'principal1', 'bursar1', 'tutor1']) {
      await assertSucceeds(getDoc(doc(as(uid), 'subjects/s1')));
      await assertSucceeds(getDocs(collection(as(uid), 'subjects')));
      await assertSucceeds(getDocs(collection(as(uid), 'content_items')));
    }
  });

  it('but cannot write any of them', async () => {
    await assertFails(setDoc(doc(anon(), 'subjects/new'), subject));
    await assertFails(updateDoc(doc(anon(), 'subjects/s1'), { name: 'Hacked' }));
    await assertFails(deleteDoc(doc(anon(), 'subjects/s1')));
    await assertFails(updateDoc(doc(anon(), 'content_items/existing1'), { isArchived: true }));
    await assertFails(deleteDoc(doc(anon(), 'content_items/existing1')));
  });

  it('everything else stays closed to signed-out users', async () => {
    await assertFails(getDoc(doc(anon(), 'tutor_assignments/tutor1_s1')));
    await assertFails(getDocs(collection(anon(), 'tutors')));
    await assertFails(getDocs(collection(anon(), 'staff')));
    await assertFails(getDoc(doc(anon(), 'admins/legacy')));
  });
});

describe('public space (public_posts)', () => {
  const published = (db) =>
    query(collection(db, 'public_posts'), where('status', '==', 'published'));

  it('anyone can read published posts, signed in or not', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'public_posts/pub1')));
    await assertSucceeds(getDocs(published(anon())));
    await assertSucceeds(getDocs(published(as('tutor3'))));
  });

  it('the public cannot read pending posts or list without the published filter', async () => {
    await assertFails(getDoc(doc(anon(), 'public_posts/pend1')));
    await assertFails(getDocs(collection(anon(), 'public_posts')));
    await assertFails(getDoc(doc(as('tutor3'), 'public_posts/pend1')));
  });

  it('the author and moderators can read a pending post', async () => {
    await assertSucceeds(getDoc(doc(as('tutor1'), 'public_posts/pend1')));
    await assertSucceeds(getDoc(doc(as('principal1'), 'public_posts/pend1')));
    await assertSucceeds(getDoc(doc(as('registrar1'), 'public_posts/pend1')));
    await assertFails(getDoc(doc(as('bursar1'), 'public_posts/pend1')));
  });

  it('principal, registrar and bursar publish directly as themselves', async () => {
    await assertSucceeds(setDoc(doc(as('principal1'), 'public_posts/n1'), newPost('principal1', 'Principal', 'principal', 'published')));
    await assertSucceeds(setDoc(doc(as('registrar1'), 'public_posts/n2'), newPost('registrar1', 'Registrar', 'registrar', 'published')));
    await assertSucceeds(setDoc(doc(as('bursar1'), 'public_posts/n3'), newPost('bursar1', 'Bursar', 'bursar', 'published')));
  });

  it('staff cannot spoof their name, role or author, or post as pending', async () => {
    await assertFails(setDoc(doc(as('bursar1'), 'public_posts/s1'), newPost('bursar1', 'The Principal', 'bursar', 'published')));
    await assertFails(setDoc(doc(as('bursar1'), 'public_posts/s2'), newPost('bursar1', 'Bursar', 'principal', 'published')));
    await assertFails(setDoc(doc(as('bursar1'), 'public_posts/s3'), newPost('principal1', 'Bursar', 'bursar', 'published')));
    await assertFails(setDoc(doc(as('bursar1'), 'public_posts/s4'), newPost('bursar1', 'Bursar', 'bursar', 'pending')));
  });

  it('an active tutor posts live under their own name, never as pending', async () => {
    await assertSucceeds(setDoc(doc(as('tutor1'), 'public_posts/t1'), newPost('tutor1', 'T', 'tutor', 'published')));
    await assertFails(setDoc(doc(as('tutor1'), 'public_posts/t2'), newPost('tutor1', 'T', 'tutor', 'pending')));
    await assertFails(setDoc(doc(as('tutor1'), 'public_posts/t3'), newPost('tutor1', 'Someone else', 'tutor', 'published')));
  });

  it('suspended tutors, strangers and signed-out users cannot post', async () => {
    await assertFails(setDoc(doc(as('tutor2'), 'public_posts/x1'), newPost('tutor2', 'S', 'tutor', 'published')));
    await assertFails(setDoc(doc(as('attacker'), 'public_posts/x2'), newPost('attacker', 'A', 'tutor', 'published')));
    await assertFails(setDoc(doc(anon(), 'public_posts/x3'), newPost('tutor1', 'T', 'tutor', 'published')));
    await assertFails(setDoc(doc(as('regasst2'), 'public_posts/x4'), newPost('regasst2', 'RegAsstOff', 'staffMember', 'published')));
  });

  it('posts must be well-formed', async () => {
    const db = as('principal1');
    const ok = (extra) => newPost('principal1', 'Principal', 'principal', 'published', extra);
    await assertFails(setDoc(doc(db, 'public_posts/b1'), ok({ title: 'Hi' })));
    await assertFails(setDoc(doc(db, 'public_posts/b2'), ok({ category: 'spam' })));
    await assertFails(setDoc(doc(db, 'public_posts/b3'), ok({ body: '' })));
    await assertFails(setDoc(doc(db, 'public_posts/b4'), ok({ extra: 1 })));
    await assertFails(setDoc(doc(db, 'public_posts/b5'), ok({ createdAt: new Date(0) })));
    await assertFails(setDoc(doc(db, 'public_posts/b6'), ok({ mediaUrl: 'http://example.com/a.mp4' })));
    await assertSucceeds(setDoc(doc(db, 'public_posts/b7'), ok({ mediaUrl: 'https://example.com/a.mp4' })));
    await assertFails(setDoc(doc(db, 'public_posts/b8'), ok({ imageUrl: 'https://example.com/a.jpg' })));
    await assertFails(setDoc(doc(db, 'public_posts/b9'), ok({ attachments: [] })));
    await assertFails(setDoc(doc(db, 'public_posts/b10'), ok({ attachments: Array(11).fill('a.jpg') })));
  });

  it('events need a date and gallery posts need an image', async () => {
    const db = as('principal1');
    const ok = (extra) => newPost('principal1', 'Principal', 'principal', 'published', extra);
    await assertFails(setDoc(doc(db, 'public_posts/e1'), ok({ category: 'event' })));
    await assertSucceeds(setDoc(doc(db, 'public_posts/e2'), ok({ category: 'event', eventDate: Timestamp.fromDate(new Date('2027-03-01')) })));
    await assertFails(setDoc(doc(db, 'public_posts/g1'), ok({ category: 'gallery' })));
    await assertSucceeds(setDoc(doc(db, 'public_posts/g2'), ok({ category: 'gallery', attachments: ['1_p.jpg'] })));
  });

  it('principal and deputy approve or archive; the registrar and everyone else cannot', async () => {
    const stamp = (uid, status) => ({ status, reviewedBy: uid, reviewedAt: serverTimestamp() });
    await assertSucceeds(updateDoc(doc(as('principal1'), 'public_posts/pend1'), stamp('principal1', 'published')));
    await assertSucceeds(updateDoc(doc(as('deputy1'), 'public_posts/pub1'), stamp('deputy1', 'archived')));
    await assertFails(updateDoc(doc(as('registrar1'), 'public_posts/pend1'), stamp('registrar1', 'published')));
    await assertFails(updateDoc(doc(as('bursar1'), 'public_posts/pend1'), stamp('bursar1', 'published')));
    await assertFails(updateDoc(doc(as('tutor3'), 'public_posts/pend1'), stamp('tutor3', 'published')));
    await assertFails(updateDoc(doc(as('tutor1'), 'public_posts/pend1'), stamp('tutor1', 'published')));
  });

  it('an author can withdraw their own post but not publish it or edit it', async () => {
    await assertSucceeds(updateDoc(doc(as('tutor1'), 'public_posts/pend1'), { status: 'archived' }));
    await assertFails(updateDoc(doc(as('tutor1'), 'public_posts/pend1'), { status: 'published' }));
    await assertFails(updateDoc(doc(as('tutor1'), 'public_posts/pub1'), { title: 'Edited' }));
    await assertFails(updateDoc(doc(as('tutor3'), 'public_posts/pub1'), { status: 'archived' }));
  });

  it('nobody erases a post: it is hidden, never deleted', async () => {
    for (const uid of ['registrar1', 'principal1', 'deputy1', 'tutor1']) {
      await assertFails(deleteDoc(doc(as(uid), 'public_posts/pub1')));
    }
    await assertFails(deleteDoc(doc(anon(), 'public_posts/pend1')));
  });
});

describe('student fees', () => {
  const id = 'PN12345_Y1S1';
  const feePath = `student_fees/${id}`;
  const as = (uid) => env.authenticatedContext(uid).firestore();
  const stamp = (uid) => ({ updatedBy: uid, updatedAt: serverTimestamp() });
  const record = (extra = {}) => ({
    paymentNumber: 'PN12345', studentNumber: 'JAN26/U028/MCK/001', name: 'Mary Achieng',
    programType: 'certificateNursing', year: 1, semester: 1,
    tuition: 1000, paid: 0, ...stamp('bursar1'), ...extra,
  });
  const open = (extra = {}, owner = 'JAN26/U028/MCK/001') => {
    const db = as('bursar1');
    const batch = writeBatch(db);
    batch.set(doc(db, 'fee_numbers/PN12345'), { studentNumber: owner, ...stamp('bursar1') });
    batch.set(doc(db, feePath), record(extra));
    return batch.commit();
  };
  const pay = (amount, paid, { pid = 'p1', method = 'bank' } = {}) => {
    const db = as('bursar1');
    const batch = writeBatch(db);
    batch.set(doc(db, `${feePath}/payments/${pid}`), {
      amount, method, reference: 'R1', recordedBy: 'bursar1', createdAt: serverTimestamp(),
    });
    batch.update(doc(db, feePath), { paid, lastPaymentId: pid, ...stamp('bursar1') });
    return batch.commit();
  };

  it('the bursar can open a record', async () => {
    await assertSucceeds(open());
  });
  it('rejects a wrong id, money already paid, or extra fields', async () => {
    await assertFails(open({ paymentNumber: 'OTHER1' }));
    await assertFails(open({ paid: 5 }));
    await assertFails(open({ note: 'x' }));
    await assertFails(open({}, 'JAN26/U028/MCK/002'));
    await assertFails(setDoc(doc(as('bursar1'), feePath), record()));
  });
  it('only the bursar writes; only bursar and principal level read', async () => {
    await assertSucceeds(open());
    for (const uid of ['principal1', 'deputy1', 'registrar1', 'tutor1']) {
      await assertFails(updateDoc(doc(as(uid), feePath), { tuition: 1, ...stamp(uid) }));
    }
    await assertSucceeds(getDoc(doc(as('principal1'), feePath)));
    await assertSucceeds(getDocs(collection(as('bursar1'), 'student_fees')));
    for (const uid of ['registrar1', 'askari1']) {
      await assertFails(getDocs(collection(as(uid), 'student_fees')));
    }
    await assertFails(getDocs(collection(as('tutor1'), 'student_fees')));
  });
  it('keeps fee data from anyone signed out', async () => {
    await assertSucceeds(open());
    await assertSucceeds(pay(400, 400));
    const db = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, feePath)));
    await assertFails(getDocs(collection(db, `${feePath}/payments`)));
    await assertFails(getDoc(doc(db, 'fee_numbers/PN12345')));
  });
  it('only the bursar records guardians; only the registrar side records bio', async () => {
    const names = (uid) => setDoc(doc(as(uid), 'fee_guardians/PN12345'),
      { names: ['John Okot'], ...stamp(uid) });
    const bio = (uid) => setDoc(doc(as(uid), 'student_bio/PN12345'),
      { dateOfBirth: '2006-03-14', district: 'Gulu', village: 'Pece',
        primarySchool: 'P', secondarySchool: 'S', ...stamp(uid) });
    await assertSucceeds(names('bursar1'));
    await assertFails(names('registrar1'));
    await assertSucceeds(bio('registrar1'));
    await assertFails(bio('bursar1'));
    const db = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, 'fee_guardians/PN12345')));
    await assertFails(getDoc(doc(db, 'student_bio/PN12345')));
    await assertFails(getDoc(doc(db, 'fee_attempts/PN12345_2026-01-01')));
  });
  it('lets the bursar change tuition for a whole class at once', async () => {
    const db = as('bursar1');
    const ids = Array.from({ length: 30 }, (_, i) => `CLS${100 + i}`);
    for (const code of ids) {
      const batch = writeBatch(db);
      batch.set(doc(db, `fee_numbers/${code}`), { studentNumber: '', ...stamp('bursar1') });
      batch.set(doc(db, `student_fees/${code}_Y1S1`),
        record({ paymentNumber: code, studentNumber: '' }));
      await assertSucceeds(batch.commit());
    }
    const bulk = writeBatch(db);
    for (const code of ids) {
      bulk.update(doc(db, `student_fees/${code}_Y1S1`),
        { tuition: 2000, ...stamp('bursar1') });
    }
    await assertSucceeds(bulk.commit());
  });
  it('lets only the registrar set, edit or delete the number format', async () => {
    const path = 'settings/studentNumber';
    const set = (uid, formats = ['##-@@@']) =>
      setDoc(doc(as(uid), path), { formats, ...stamp(uid) });
    for (const uid of ['principal1', 'bursar1']) await assertFails(set(uid));
    await assertFails(set('registrar1', []));
    await assertSucceeds(set('registrar1'));
    await assertSucceeds(set('registrar1', ['###', '@@@']));
    await assertSucceeds(getDoc(doc(as('tutor1'), path)));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), path)));
    await assertFails(deleteDoc(doc(as('bursar1'), path)));
    await assertSucceeds(deleteDoc(doc(as('registrar1'), path)));
  });
  it('accepts student numbers in any well-formed shape', async () => {
    await assertSucceeds(open({ studentNumber: '26-0042' }, '26-0042'));
  });
  it('never deletes', async () => {
    await assertSucceeds(open());
    await assertSucceeds(pay(400, 400));
    await assertFails(deleteDoc(doc(as('bursar1'), feePath)));
    await assertFails(deleteDoc(doc(as('bursar1'), `${feePath}/payments/p1`)));
  });
});

describe('timetables (Registrar builds, everyone reads published)', () => {
  const publishedQuery = (db) =>
    query(collection(db, 'timetables'), where('status', '==', 'published'));

  it('anyone can read a published timetable, signed in or not', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'timetables/tt_pub')));
    await assertSucceeds(getDocs(publishedQuery(anon())));
    await assertSucceeds(getDoc(doc(as('tutor1'), 'timetables/tt_pub')));
  });

  it('drafts are hidden from the public, tutors and the bursar', async () => {
    await assertFails(getDoc(doc(anon(), 'timetables/tt_draft')));
    await assertFails(getDocs(collection(anon(), 'timetables')));
    await assertFails(getDoc(doc(as('tutor1'), 'timetables/tt_draft')));
    await assertFails(getDoc(doc(as('bursar1'), 'timetables/tt_draft')));
  });

  it('the registrar, principal and deputy can read drafts', async () => {
    await assertSucceeds(getDoc(doc(as('registrar1'), 'timetables/tt_draft')));
    await assertSucceeds(getDoc(doc(as('principal1'), 'timetables/tt_draft')));
    await assertSucceeds(getDoc(doc(as('deputy1'), 'timetables/tt_draft')));
    await assertSucceeds(getDocs(collection(as('registrar1'), 'timetables')));
  });

  it('only the registrar can create a timetable', async () => {
    await assertSucceeds(setDoc(doc(as('registrar1'), 'timetables/new1'), newTimetable('registrar1')));
    await assertFails(setDoc(doc(as('principal1'), 'timetables/new2'), newTimetable('principal1')));
    await assertFails(setDoc(doc(as('deputy1'), 'timetables/new3'), newTimetable('deputy1')));
    await assertFails(setDoc(doc(as('bursar1'), 'timetables/new4'), newTimetable('bursar1')));
    await assertFails(setDoc(doc(as('tutor1'), 'timetables/new5'), newTimetable('tutor1')));
    await assertFails(setDoc(doc(as('registrar2'), 'timetables/new6'), newTimetable('registrar2')));
    await assertFails(setDoc(doc(anon(), 'timetables/new7'), newTimetable('registrar1')));
  });

  it('a timetable must be well-formed', async () => {
    const db = as('registrar1');
    const bad = (extra) => setDoc(doc(db, 'timetables/bad'), newTimetable('registrar1', extra));
    await assertFails(bad({ title: 'Hi' }));
    await assertFails(bad({ type: 'weird' }));
    await assertFails(bad({ audience: 'nobody' }));
    await assertFails(bad({ rows: 0 }));
    await assertFails(bad({ rows: 61 }));
    await assertFails(bad({ cols: 21, colWidths: new Array(21).fill(100) }));
    await assertFails(bad({ colWidths: [120] }));
    await assertFails(bad({ extra: 1 }));
    await assertFails(bad({ createdBy: 'someone-else' }));
    await assertFails(bad({ createdAt: new Date(0) }));
    await assertFails(bad({ footnotes: new Array(13).fill('x') }));
    await assertSucceeds(bad({ subtitle: 'Year 1', academicYear: '2026/27', programType: 'certificateNursing', year: 1, semester: 2 }));
  });

  it('the registrar can edit, publish and delete; nobody else can', async () => {
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'timetables/tt_draft'), ttEdit('registrar1')));
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'timetables/tt_draft'), ttEdit('registrar1', { status: 'published', publishedAt: serverTimestamp() })));
    await assertFails(updateDoc(doc(as('principal1'), 'timetables/tt_pub'), ttEdit('principal1')));
    await assertFails(updateDoc(doc(as('deputy1'), 'timetables/tt_pub'), ttEdit('deputy1')));
    await assertFails(updateDoc(doc(as('registrar2'), 'timetables/tt_pub'), ttEdit('registrar2')));
    await assertFails(updateDoc(doc(as('tutor1'), 'timetables/tt_pub'), ttEdit('tutor1')));
    await assertFails(updateDoc(doc(anon(), 'timetables/tt_pub'), ttEdit('registrar1')));
    await assertSucceeds(deleteDoc(doc(as('registrar1'), 'timetables/tt_draft')));
    await assertFails(deleteDoc(doc(as('principal1'), 'timetables/tt_pub')));
    await assertFails(deleteDoc(doc(anon(), 'timetables/tt_pub')));
  });

  it('edits cannot rewrite who created it or when, or spoof the editor', async () => {
    const db = as('registrar1');
    await assertFails(updateDoc(doc(db, 'timetables/tt_pub'), ttEdit('registrar1', { createdBy: 'principal1' })));
    await assertFails(updateDoc(doc(db, 'timetables/tt_pub'), ttEdit('principal1')));
    await assertFails(updateDoc(doc(db, 'timetables/tt_pub'), ttEdit('registrar1', { updatedAt: new Date(0) })));
    await assertFails(updateDoc(doc(db, 'timetables/tt_pub'), ttEdit('registrar1', { rows: 99 })));
  });
});

// ---------------------------------------------------------------------
// First-run Principal setup. The seed above models a school that already
// has its Principal (system/setup exists); these tests remove the marker
// to model a brand-new, empty school.
// ---------------------------------------------------------------------
describe('first-run Principal setup', () => {
  const principalRecord = (uid) => ({
    name: 'Grace Namuli',
    email: 'grace@example.com',
    role: 'principal',
    status: 'active',
    createdAt: serverTimestamp(),
    createdBy: uid,
  });
  const marker = (uid) => ({ principalUid: uid, createdAt: serverTimestamp() });

  const freshSchool = () =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(doc(ctx.firestore(), 'system/setup'));
    });

  const register = (uid, record = principalRecord(uid), mark = marker(uid)) => {
    const db = as(uid);
    const batch = writeBatch(db);
    batch.set(doc(db, 'system/setup'), mark);
    batch.set(doc(db, 'staff/' + uid), record);
    return batch.commit();
  };

  it('anyone can read the setup marker but nobody can list or list-read system', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'system/setup')));
    await assertFails(getDocs(collection(anon(), 'system')));
    await assertFails(getDoc(doc(anon(), 'system/other')));
  });

  it('nobody can register as the first Principal; a Director sets the school up', async () => {
    await freshSchool();
    await assertFails(register('newprincipal'));
    await assertFails(setDoc(doc(as('newprincipal'), 'staff/newprincipal'), principalRecord('newprincipal')));
  });

  it('the marker cannot be edited or deleted, even by the Principal', async () => {
    await assertFails(updateDoc(doc(as('principal1'), 'system/setup'), { principalUid: 'principal1' }));
    await assertFails(deleteDoc(doc(as('principal1'), 'system/setup')));
    await assertFails(setDoc(doc(as('principal1'), 'system/setup'), marker('principal1')));
  });

  it('tutors cannot register until the school has been set up', async () => {
    const tutorDoc = { name: 'New Tutor', email: 'nt@example.com', status: 'pending' };
    await freshSchool();
    await assertFails(setDoc(doc(as('newtutor'), 'tutors/newtutor'), tutorDoc));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'system/setup'), { principalUid: 'p', createdAt: new Date() });
    });
    await assertSucceeds(setDoc(doc(as('newtutor'), 'tutors/newtutor'), tutorDoc));
  });

  it('a tutor registers with a phone; a phone that is not a string of 15 characters or fewer is refused', async () => {
    const tutorDoc = { name: 'New Tutor', email: 'nt@example.com', status: 'pending' };
    await assertSucceeds(setDoc(doc(as('newtutor'), 'tutors/newtutor'), { ...tutorDoc, phone: '0700000000' }));
    await assertFails(setDoc(doc(as('newtutor2'), 'tutors/newtutor2'), { ...tutorDoc, phone: 700000000 }));
    await assertFails(setDoc(doc(as('newtutor3'), 'tutors/newtutor3'), { ...tutorDoc, phone: '0'.repeat(16) }));
  });
});

describe('staff details edit', () => {
  const details = (uid, fields) => ({
    ...fields,
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });

  it('the principal can edit a registrar\'s name', async () => {
    await assertSucceeds(updateDoc(doc(as('principal1'), 'staff/registrar1'), details('principal1', { name: 'New Name' })));
  });

  it('the deputy principal can edit a bursar\'s name', async () => {
    await assertSucceeds(updateDoc(doc(as('deputy1'), 'staff/bursar1'), details('deputy1', { name: 'Better Name' })));
  });

  it('a custom-position staff member\'s position title can be changed', async () => {
    await assertSucceeds(updateDoc(doc(as('principal1'), 'staff/askari1'), details('principal1', { name: 'Askari One', position: 'Gate Officer' })));
    await assertFails(updateDoc(doc(as('principal1'), 'staff/askari1'), details('principal1', { position: 'X' })));
  });

  it('a built-in role cannot be given a position title', async () => {
    await assertFails(updateDoc(doc(as('principal1'), 'staff/registrar1'), details('principal1', { name: 'Reg', position: 'Boss' })));
  });

  it('email, role and status cannot change in an edit', async () => {
    await assertFails(updateDoc(doc(as('principal1'), 'staff/registrar1'), details('principal1', { name: 'Reg', email: 'other@example.com' })));
    await assertFails(updateDoc(doc(as('principal1'), 'staff/registrar1'), details('principal1', { name: 'Reg', role: 'principal' })));
    await assertFails(updateDoc(doc(as('principal1'), 'staff/registrar1'), details('principal1', { name: 'Reg', status: 'suspended' })));
  });

  it('the name must be 2 to 100 characters', async () => {
    await assertFails(updateDoc(doc(as('principal1'), 'staff/registrar1'), details('principal1', { name: 'A' })));
    await assertFails(updateDoc(doc(as('principal1'), 'staff/registrar1'), details('principal1', { name: 'x'.repeat(101) })));
  });

  it('updatedBy must be the caller and updatedAt must be the server time', async () => {
    await assertFails(updateDoc(doc(as('principal1'), 'staff/registrar1'), { name: 'Reg', updatedAt: serverTimestamp(), updatedBy: 'someoneelse' }));
    await assertFails(updateDoc(doc(as('principal1'), 'staff/registrar1'), { name: 'Reg', updatedAt: new Date(), updatedBy: 'principal1' }));
  });

  it('anyone on the staff adds or corrects their own phone, and only that', async () => {
    const own = (uid, fields) => details(uid, fields);
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'staff/registrar1'), own('registrar1', { phone: '0700000001' })));
    await assertSucceeds(updateDoc(doc(as('principal1'), 'staff/principal1'), own('principal1', { phone: '0700000002' })));
    await assertSucceeds(updateDoc(doc(as('deputy1'), 'staff/deputy1'), own('deputy1', { phone: '0700000003' })));
    await assertSucceeds(updateDoc(doc(as('director1'), 'staff/director1'), own('director1', { phone: '0700000004' })));
    await assertSucceeds(updateDoc(doc(as('askari1'), 'staff/askari1'), own('askari1', { phone: '0700000005' })));
  });

  it('a phone edit changes nothing else and nobody edits another person\'s phone', async () => {
    // Own record: no other field may ride along.
    await assertFails(updateDoc(doc(as('registrar1'), 'staff/registrar1'), details('registrar1', { phone: '0700000001', name: 'Renamed' })));
    await assertFails(updateDoc(doc(as('registrar1'), 'staff/registrar1'), details('registrar1', { phone: '0700000001', role: 'principal' })));
    await assertFails(updateDoc(doc(as('registrar1'), 'staff/registrar1'), details('registrar1', { phone: '0700000001', status: 'active', email: 'x@example.com' })));
    // Someone else's record, even by the Principal.
    await assertFails(updateDoc(doc(as('principal1'), 'staff/registrar1'), details('principal1', { phone: '0700000001' })));
    await assertFails(updateDoc(doc(as('registrar1'), 'staff/bursar1'), details('registrar1', { phone: '0700000001' })));
    await assertFails(updateDoc(doc(as('tutor1'), 'staff/registrar1'), details('tutor1', { phone: '0700000001' })));
  });

  it('a phone must be a string of 5 to 15 characters, stamped by the caller and the server', async () => {
    await assertFails(updateDoc(doc(as('registrar1'), 'staff/registrar1'), details('registrar1', { phone: '123' })));
    await assertFails(updateDoc(doc(as('registrar1'), 'staff/registrar1'), details('registrar1', { phone: '0'.repeat(16) })));
    await assertFails(updateDoc(doc(as('registrar1'), 'staff/registrar1'), details('registrar1', { phone: 700000001 })));
    await assertFails(updateDoc(doc(as('registrar1'), 'staff/registrar1'), { phone: '0700000001', updatedAt: serverTimestamp(), updatedBy: 'someoneelse' }));
    await assertFails(updateDoc(doc(as('registrar1'), 'staff/registrar1'), { phone: '0700000001', updatedAt: new Date(), updatedBy: 'registrar1' }));
  });

  it('suspended staff cannot change their phone', async () => {
    await assertFails(updateDoc(doc(as('registrar2'), 'staff/registrar2'), details('registrar2', { phone: '0700000001' })));
  });

  it('nobody edits the principal\'s record, and nobody edits their own', async () => {
    await assertFails(updateDoc(doc(as('principal1'), 'staff/principal1'), details('principal1', { name: 'Me' })));
    await assertFails(updateDoc(doc(as('deputy1'), 'staff/principal1'), details('deputy1', { name: 'Hacked' })));
    await assertFails(updateDoc(doc(as('deputy1'), 'staff/deputy1'), details('deputy1', { name: 'Me' })));
  });

  it('only the principal can edit the deputy principal\'s record', async () => {
    await assertSucceeds(updateDoc(doc(as('principal1'), 'staff/deputy1'), details('principal1', { name: 'Deputy Renamed' })));
    await assertFails(updateDoc(doc(as('deputy1'), 'staff/deputy2'), details('deputy1', { name: 'Other Deputy' })));
  });

  it('registrars, bursars, tutors and strangers cannot edit staff', async () => {
    await assertFails(updateDoc(doc(as('registrar1'), 'staff/bursar1'), details('registrar1', { name: 'Nope' })));
    await assertFails(updateDoc(doc(as('bursar1'), 'staff/registrar1'), details('bursar1', { name: 'Nope' })));
    await assertFails(updateDoc(doc(as('tutor1'), 'staff/registrar1'), details('tutor1', { name: 'Nope' })));
    await assertFails(updateDoc(doc(anon(), 'staff/registrar1'), { name: 'Nope' }));
  });
});

describe('coursework and published results', () => {
  const stamp = (uid) => ({ updatedBy: uid, updatedAt: serverTimestamp() });
  const marks = { practical: 8, assignments: 4, tests: 4.5, clinical: 7, recordBook: 6 };
  const draft = (uid, extra = {}) => ({
    studentNumber: 'ABC/1', subjectId: 's1', subjectName: 'CN 111 Anatomy', programType: 'certificateNursing',
    year: 1, semester: 1, marks, published: false, pendingChanges: false, ...stamp(uid), ...extra,
  });
  const result = (uid, subjects) => ({ studentNumber: 'ABC/1', subjects, ...stamp(uid) });
  // What the app does: replace one course unit and keep the others.
  const setUnit = (db, id, value) =>
    setDoc(doc(db, 'student_results/ABC_1'), result('registrar1', { [id]: value }), {
      mergeFields: ['studentNumber', `subjects.${id}`, 'updatedBy', 'updatedAt'],
    });

  it('the registrar saves drafts, complete or not', async () => {
    await assertSucceeds(setDoc(doc(as('registrar1'), 'coursework/s1_ABC_1'), draft('registrar1')));
    await assertSucceeds(setDoc(doc(as('registrar1'), 'coursework/s1_ABC_1'), draft('registrar1', { marks: { tests: 3 } })));
    await assertSucceeds(getDocs(query(collection(as('registrar1'), 'coursework'), where('subjectId', '==', 's1'))));
    await assertSucceeds(getDoc(doc(as('principal1'), 'coursework/s1_ABC_1')));
    await assertSucceeds(getDoc(doc(as('deputy1'), 'coursework/s1_ABC_1')));
  });

  it('marks outside their weight are rejected', async () => {
    for (const bad of [{ tests: 6 }, { practical: 11 }, { clinical: -1 }, { recordBook: '5' }, { exam: 3 }]) {
      await assertFails(setDoc(doc(as('registrar1'), 'coursework/s1_ABC_1'), draft('registrar1', { marks: bad })));
    }
  });

  it('only the registrar writes coursework and results', async () => {
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'tutor1', 'registrar2']) {
      await assertFails(setDoc(doc(as(uid), 'coursework/s1_ABC_1'), draft(uid)));
      await assertFails(setDoc(doc(as(uid), 'student_results/ABC_1'), result(uid, {})));
    }
    await assertFails(setDoc(doc(anon(), 'student_results/ABC_1'), result('x', {})));
  });

  it('drafts are hidden from students, tutors and the bursar', async () => {
    await assertSucceeds(setDoc(doc(as('registrar1'), 'coursework/s1_ABC_1'), draft('registrar1')));
    await assertFails(getDoc(doc(anon(), 'coursework/s1_ABC_1')));
    await assertFails(getDoc(doc(as('tutor1'), 'coursework/s1_ABC_1')));
    await assertFails(getDoc(doc(as('bursar1'), 'coursework/s1_ABC_1')));
    await assertFails(getDocs(query(collection(anon(), 'coursework'), where('studentNumber', '==', 'ABC/1'))));
  });

  it('staff open results by key but nobody lists them', async () => {
    await assertSucceeds(getDoc(doc(as('registrar1'), 'student_results/NOTHING_YET')));
    await assertSucceeds(setUnit(as('registrar1'), 's1', { marks }));
    await assertSucceeds(getDoc(doc(as('registrar1'), 'student_results/ABC_1')));
    await assertFails(getDoc(doc(anon(), 'student_results/ABC_1')));
    await assertFails(getDocs(collection(anon(), 'student_results')));
    await assertFails(getDocs(collection(as('registrar1'), 'student_results')));
  });

  it('publishing and recalling one unit leaves the others', async () => {
    const db = as('registrar1');
    await assertSucceeds(setUnit(db, 's1', { marks }));
    await assertSucceeds(setUnit(db, 's2', { marks }));
    await assertSucceeds(setUnit(db, 's1', deleteField()));
    const saved = (await getDoc(doc(as('registrar1'), 'student_results/ABC_1'))).data();
    assert.deepStrictEqual(Object.keys(saved.subjects), ['s2']);
  });

  it('nothing can be deleted', async () => {
    await assertSucceeds(setDoc(doc(as('registrar1'), 'coursework/s1_ABC_1'), draft('registrar1')));
    await assertSucceeds(setUnit(as('registrar1'), 's1', { marks }));
    await assertFails(deleteDoc(doc(as('registrar1'), 'coursework/s1_ABC_1')));
    await assertFails(deleteDoc(doc(as('registrar1'), 'student_results/ABC_1')));
  });
});

describe('UHPAB results and the Bursar\'s permission', () => {
  const stamp = (uid) => ({ updatedBy: uid, updatedAt: serverTimestamp() });
  const results = (uid) => ({ studentNumber: 'ABC/1', units: {}, documents: {}, ...stamp(uid) });
  const clearance = (uid, allowed = true) => ({ studentNumber: 'ABC/1', allowed, ...stamp(uid) });

  it('the registrar writes results; principal level reads them', async () => {
    await assertSucceeds(setDoc(doc(as('registrar1'), 'uhpab_results/ABC_1'), results('registrar1')));
    await assertSucceeds(getDoc(doc(as('principal1'), 'uhpab_results/ABC_1')));
    await assertSucceeds(getDoc(doc(as('deputy1'), 'uhpab_results/ABC_1')));
    for (const uid of ['principal1', 'bursar1', 'tutor1', 'registrar2']) {
      await assertFails(setDoc(doc(as(uid), 'uhpab_results/ABC_1'), results(uid)));
    }
  });

  it('an assistant publishes a mark only while Auto-verify is on', async () => {
    const withList = (uid, list) => ({ ...results(uid), units: { anatomy: { mark: 60 } }, publishedUnits: list });
    const publish = (uid, subject) => setDoc(doc(as(uid), 'uhpab_results/ABC_1'),
      { ...stamp(uid), publishedUnits: arrayUnion(subject) }, { merge: true });
    await assertSucceeds(setDoc(doc(as('regasst1'), 'uhpab_results/ABC_1'), withList('regasst1', [])));
    await assertSucceeds(publish('regasst1', 'anatomy'));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'settings/autoVerify'), { registrar: false });
    });
    await assertFails(publish('regasst1', 'chem'));
    await assertSucceeds(publish('registrar1', 'chem'));
  });

  it('anyone who may write results can take a subject off publishedUnits, as a new draft does', async () => {
    await assertSucceeds(setDoc(doc(as('registrar1'), 'uhpab_results/ABC_1'),
      { ...results('registrar1'), units: { anatomy: { mark: 60 } }, publishedUnits: ['anatomy', 'chem'] }));
    await assertSucceeds(setDoc(doc(as('regasst1'), 'uhpab_results/ABC_1'),
      { ...stamp('regasst1'), publishedUnits: arrayRemove('anatomy') }, { merge: true }));
    const saved = (await getDoc(doc(as('registrar1'), 'uhpab_results/ABC_1'))).data();
    assert.deepStrictEqual(saved.publishedUnits, ['chem']);
    // Not a list of subjects: refused.
    await assertFails(setDoc(doc(as('registrar1'), 'uhpab_results/ABC_1'),
      { ...stamp('registrar1'), publishedUnits: 'anatomy' }, { merge: true }));
  });

  it('students, tutors and the bursar cannot read results, or get round the Worker', async () => {
    await assertSucceeds(setDoc(doc(as('registrar1'), 'uhpab_results/ABC_1'), results('registrar1')));
    for (const db of [anon(), as('tutor1'), as('bursar1')]) {
      await assertFails(getDoc(doc(db, 'uhpab_results/ABC_1')));
    }
  });

  it('only the bursar allows viewing', async () => {
    await assertSucceeds(setDoc(doc(as('bursar1'), 'result_clearance/ABC_1'), clearance('bursar1')));
    await assertSucceeds(setDoc(doc(as('bursar1'), 'result_clearance/ABC_1'), clearance('bursar1', false)));
    await assertSucceeds(getDocs(collection(as('bursar1'), 'result_clearance')));
    await assertSucceeds(getDoc(doc(as('registrar1'), 'result_clearance/ABC_1')));
    for (const uid of ['registrar1', 'principal1', 'deputy1', 'tutor1']) {
      await assertFails(setDoc(doc(as(uid), 'result_clearance/ABC_1'), clearance(uid)));
    }
    await assertFails(setDoc(doc(anon(), 'result_clearance/ABC_1'), clearance('x')));
    await assertFails(getDoc(doc(anon(), 'result_clearance/ABC_1')));
    await assertFails(deleteDoc(doc(as('bursar1'), 'result_clearance/ABC_1')));
  });
});

describe('disciplinary cases', () => {
  const stamp = (uid) => ({ updatedBy: uid, updatedAt: serverTimestamp() });
  const fields = { date: '2026-11-28', offence: 'Late', action: '', status: 'open' };
  const record = (uid, extra = {}) => ({ studentNumber: 'ABC/1', ...fields, visible: false, ...stamp(uid), ...extra });
  // What the app does: one batch that saves the case and shows or hides it.
  const save = (uid, visible, id = 'c1') => {
    const db = as(uid);
    const batch = writeBatch(db);
    batch.set(doc(db, `discipline_cases/${id}`), record(uid, { visible }));
    batch.set(
      doc(db, 'student_discipline/ABC_1'),
      { studentNumber: 'ABC/1', cases: { [id]: visible ? fields : deleteField() }, ...stamp(uid) },
      { mergeFields: ['studentNumber', `cases.${id}`, 'updatedBy', 'updatedAt'] },
    );
    return batch.commit();
  };
  const shown = async () =>
    Object.keys((await getDoc(doc(as('registrar1'), 'student_discipline/ABC_1'))).data().cases || {});

  it('the registrar records cases; the principal and deputy only read them', async () => {
    await assertSucceeds(save('registrar1', false));
    for (const uid of ['principal1', 'deputy1']) {
      await assertFails(save(uid, false, uid));
      await assertSucceeds(getDocs(query(collection(as(uid), 'discipline_cases'), where('studentNumber', '==', 'ABC/1'))));
    }
  });

  it('nobody else records or reads them', async () => {
    await assertSucceeds(save('registrar1', false));
    for (const uid of ['bursar1', 'tutor1', 'registrar2', 'deputy2', 'askari1']) {
      await assertFails(save(uid, true, 'c2'));
      await assertFails(getDoc(doc(as(uid), 'discipline_cases/c1')));
    }
    await assertFails(getDoc(doc(anon(), 'discipline_cases/c1')));
    await assertFails(setDoc(doc(anon(), 'student_discipline/ABC_1'), { studentNumber: 'ABC/1', cases: {}, ...stamp('x') }));
  });

  it('a student sees a case only while it is visible', async () => {
    await assertSucceeds(save('registrar1', true, 'c1'));
    await assertSucceeds(save('registrar1', false, 'c2'));
    assert.deepStrictEqual(await shown(), ['c1']);
    await assertSucceeds(save('registrar1', false, 'c1'));
    assert.deepStrictEqual(await shown(), []);
    await assertFails(getDocs(collection(anon(), 'student_discipline')));
  });

  it('rejects bad fields, moving a case and deleting', async () => {
    await assertSucceeds(save('registrar1', false));
    const write = (extra) => setDoc(doc(as('registrar1'), 'discipline_cases/c1'), record('registrar1', extra));
    for (const bad of [{ offence: '' }, { offence: 'x'.repeat(501) }, { status: 'gone' },
      { date: 'yesterday' }, { studentNumber: 'OTHER/2' }, { extra: 1 }]) {
      await assertFails(write(bad));
    }
    await assertFails(deleteDoc(doc(as('principal1'), 'discipline_cases/c1')));
    await assertFails(deleteDoc(doc(as('principal1'), 'student_discipline/ABC_1')));
  });
});

describe('clinical placements', () => {
  const record = (uid, placements) => ({ studentNumber: 'ABC/1', placements, updatedBy: uid, updatedAt: serverTimestamp() });
  const set = (uid, id, value) =>
    setDoc(doc(as(uid), 'student_placements/ABC_1'), record(uid, { [id]: value }), {
      mergeFields: ['studentNumber', `placements.${id}`, 'updatedBy', 'updatedAt'],
    });
  const place = { hospital: 'Mulago', activities: 'Rounds', experience: 'Triage', startDate: '2026-12-01', endDate: '2026-12-14' };

  it('the registrar adds and removes one placement at a time', async () => {
    await assertSucceeds(set('registrar1', 'p1', place));
    await assertSucceeds(set('registrar1', 'p2', place));
    await assertSucceeds(set('registrar1', 'p1', deleteField()));
    const saved = (await getDoc(doc(as('registrar1'), 'student_placements/ABC_1'))).data();
    assert.deepStrictEqual(Object.keys(saved.placements), ['p2']);
  });

  it('only the registrar writes', async () => {
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'tutor1', 'registrar2']) {
      await assertFails(set(uid, 'p1', place));
    }
    await assertFails(setDoc(doc(anon(), 'student_placements/ABC_1'), record('x', {})));
  });

  it('opened by key by staff, never listed or deleted', async () => {
    await assertSucceeds(set('registrar1', 'p1', place));
    await assertFails(getDoc(doc(anon(), 'student_placements/ABC_1')));
    await assertSucceeds(getDoc(doc(as('registrar1'), 'student_placements/ABC_1')));
    await assertSucceeds(getDoc(doc(as('principal1'), 'student_placements/ABC_1')));
    await assertFails(getDocs(collection(anon(), 'student_placements')));
    await assertFails(deleteDoc(doc(as('registrar1'), 'student_placements/ABC_1')));
  });
});

describe('attendance', () => {
  const record = (uid, units) => ({ studentNumber: 'ABC/1', units, updatedBy: uid, updatedAt: serverTimestamp() });
  const set = (uid, id, value) =>
    setDoc(doc(as(uid), 'student_attendance/ABC_1'), record(uid, { [id]: value }), {
      mergeFields: ['studentNumber', `units.${id}`, 'updatedBy', 'updatedAt'],
    });
  const unit = { subjectName: 'CN 111', year: 1, semester: 1, percent: 90 };
  // What the app asks for: everyone with a record in one course unit.
  const inUnit = (db, id) =>
    getDocs(query(collection(db, 'student_attendance'), where(`units.${id}.year`, '>', 0)));

  it('the registrar records and removes one course unit at a time', async () => {
    await assertSucceeds(set('registrar1', 's1', unit));
    await assertSucceeds(set('registrar1', 's2', unit));
    assert.strictEqual((await inUnit(as('registrar1'), 's1')).size, 1);
    await assertSucceeds(set('registrar1', 's1', deleteField()));
    assert.strictEqual((await inUnit(as('registrar1'), 's1')).size, 0);
    assert.strictEqual((await inUnit(as('principal1'), 's2')).size, 1);
  });

  it('only the registrar writes', async () => {
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'tutor1', 'registrar2']) {
      await assertFails(set(uid, 's1', unit));
    }
    await assertFails(setDoc(doc(anon(), 'student_attendance/ABC_1'), record('x', {})));
  });

  it('staff open it by key; only staff search; nothing is deleted', async () => {
    await assertSucceeds(set('registrar1', 's1', unit));
    await assertFails(getDoc(doc(anon(), 'student_attendance/ABC_1')));
    await assertSucceeds(getDoc(doc(as('registrar1'), 'student_attendance/ABC_1')));
    await assertFails(inUnit(anon(), 's1'));
    await assertFails(inUnit(as('tutor1'), 's1'));
    await assertFails(inUnit(as('bursar1'), 's1'));
    await assertFails(deleteDoc(doc(as('registrar1'), 'student_attendance/ABC_1')));
  });
});

describe('result slip and transcript template', () => {
  const template = (uid, extra = {}) => ({
    schoolName: 'School App', motto: '', address: '', contact: '', accreditation: '', slipTitle: 'Slip',
    transcriptTitle: 'Transcript', signatory1: 'Registrar', signatory2: 'Principal', footer: '',
    updatedBy: uid, updatedAt: serverTimestamp(), ...extra,
  });
  const path = 'settings/documents';

  it('the registrar edits it and the principal level reads it', async () => {
    await assertSucceeds(setDoc(doc(as('registrar1'), path), template('registrar1')));
    await assertSucceeds(getDoc(doc(as('principal1'), path)));
    await assertSucceeds(getDoc(doc(as('deputy1'), path)));
  });

  it('nobody else edits it, and strangers do not read it', async () => {
    for (const uid of ['principal1', 'bursar1', 'tutor1', 'registrar2']) {
      await assertFails(setDoc(doc(as(uid), path), template(uid)));
    }
    await assertFails(getDoc(doc(anon(), path)));
    await assertFails(getDoc(doc(as('tutor1'), path)));
  });

  it('rejects long, missing or extra fields and deletion', async () => {
    const write = (data) => setDoc(doc(as('registrar1'), path), data);
    await assertFails(write(template('registrar1', { footer: 'x'.repeat(201) })));
    await assertFails(write(template('registrar1', { address: 5 })));
    await assertFails(write(template('registrar1', { logo: 'x' })));
    const { footer, ...missing } = template('registrar1');
    await assertFails(write(missing));
    await assertSucceeds(write(template('registrar1')));
    await assertFails(deleteDoc(doc(as('registrar1'), path)));
  });
});

describe('saved class tuition', () => {
  const saved = (uid, extra = {}) => ({
    programType: 'certificateNursing', year: 1, semester: 2, tuition: 1500000,
    updatedBy: uid, updatedAt: serverTimestamp(), ...extra,
  });
  const path = 'class_tuition/certificateNursing_Y1S2';

  it('the bursar saves and edits it; the principal level reads it', async () => {
    await assertSucceeds(getDoc(doc(as('bursar1'), path)));
    await assertSucceeds(setDoc(doc(as('bursar1'), path), saved('bursar1')));
    await assertSucceeds(setDoc(doc(as('bursar1'), path), saved('bursar1', { tuition: 1600000 })));
    await assertSucceeds(getDoc(doc(as('principal1'), path)));
    await assertSucceeds(getDoc(doc(as('deputy1'), path)));
  });

  it('nobody else saves it, and strangers do not read it', async () => {
    for (const uid of ['principal1', 'deputy1', 'registrar1', 'tutor1']) {
      await assertFails(setDoc(doc(as(uid), path), saved(uid)));
    }
    for (const db of [anon(), as('registrar1'), as('tutor1')]) {
      await assertFails(getDoc(doc(db, path)));
    }
  });

  it('rejects bad amounts, a wrong id, extra fields and deletion', async () => {
    for (const bad of [{ tuition: 0 }, { tuition: '1' }, { tuition: 1000000001 },
      { year: 2 }, { programType: 'law' }, { note: 'x' }]) {
      await assertFails(setDoc(doc(as('bursar1'), path), saved('bursar1', bad)));
    }
    await assertSucceeds(setDoc(doc(as('bursar1'), path), saved('bursar1')));
    await assertFails(deleteDoc(doc(as('bursar1'), path)));
  });
});

describe('roles for custom-position staff', () => {
  const stamp = (uid) => ({ updatedBy: uid, updatedAt: serverTimestamp() });
  const give = (uid, target, roles) =>
    updateDoc(doc(as(uid), `staff/${target}`), { roles, ...stamp(uid) });

  it('the principal and deputy assign and revoke roles on custom staff', async () => {
    for (const uid of ['principal1', 'deputy1']) {
      await assertSucceeds(give(uid, 'askari1', ['registrarAssistant', 'publisher']));
      await assertSucceeds(give(uid, 'askari1', []));
    }
  });

  it('nobody else assigns roles, and nobody assigns their own', async () => {
    for (const uid of ['registrar1', 'bursar1', 'tutor1', 'regasst1', 'askari1']) {
      await assertFails(give(uid, 'askari1', ['publisher']));
    }
    await assertFails(setDoc(doc(anon(), 'staff/askari1'), { roles: ['publisher'] }, { merge: true }));
  });

  it('roles come only from the catalogue, at most three, no repeats', async () => {
    await assertFails(give('principal1', 'askari1', ['principal']));
    await assertFails(give('principal1', 'askari1', ['registrar']));
    await assertFails(give('principal1', 'askari1', ['deputyPrincipal']));
    await assertFails(give('principal1', 'askari1', ['publisher', 'publisher']));
    await assertFails(give('principal1', 'askari1', ['publisher', 'registrarAssistant', 'bursarAssistant', 'x']));
    await assertFails(give('principal1', 'askari1', 'publisher'));
    await assertFails(updateDoc(doc(as('principal1'), 'staff/askari1'), { roles: ['publisher'], status: 'suspended', ...stamp('principal1') }));
  });

  it('built-in accounts take no roles', async () => {
    for (const target of ['registrar1', 'bursar1', 'deputy1', 'principal1']) {
      await assertFails(give('principal1', target, ['publisher']));
    }
  });

  it('the Principal can no longer create a custom account by hand, with or without roles', async () => {
    const rec = { ...newStaff('principal1', 'staffMember'), position: 'Askari' };
    await assertFails(setDoc(doc(as('principal1'), 'staff/new1'), rec));
    await assertFails(setDoc(doc(as('principal1'), 'staff/new2'), { ...rec, roles: ['publisher'] }));
  });

  it('a custom member reads their own record, including roles', async () => {
    const snap = await assertSucceeds(getDoc(doc(as('regasst1'), 'staff/regasst1')));
    assert.deepStrictEqual(snap.data().roles, ['registrarAssistant']);
  });
});

describe('Registrar assistant (day-to-day work only)', () => {
  const unit = { subjectName: 'CN 111', year: 1, semester: 1, percent: 90 };
  const attendance = (uid) =>
    setDoc(doc(as(uid), 'student_attendance/ABC_1'),
      { studentNumber: 'ABC/1', units: { s1: unit }, updatedBy: uid, updatedAt: serverTimestamp() },
      { mergeFields: ['studentNumber', 'units.s1', 'updatedBy', 'updatedAt'] });

  it('records attendance and reads coursework', async () => {
    await assertSucceeds(attendance('regasst1'));
    await assertSucceeds(getDoc(doc(as('regasst1'), 'coursework/c1')));
  });

  it('cannot do the senior Registrar\'s work', async () => {
    const db = as('regasst1');
    await assertFails(getDoc(doc(db, 'settings/documents')));
    // Deleting a subject is no longer senior-only: an assistant may while
    // Auto-verify is on (Phase 5, last batch); it still cannot read Trash.
    await assertSucceeds(deleteDoc(doc(db, 'subjects/s1')));
    await assertFails(getDocs(collection(db, 'trash')));
  });

  it('has no Bursar powers and no staff management', async () => {
    const db = as('regasst1');
    await assertFails(getDoc(doc(db, 'fee_numbers/PN12345')));
    await assertFails(getDoc(doc(db, 'student_fees/x')));
    await assertFails(getDocs(collection(db, 'staff')));
  });

  it('a suspended assistant and a member without the role get nothing', async () => {
    await assertFails(attendance('regasst2'));
    await assertFails(attendance('askari1'));
    await assertFails(attendance('publisher1'));
  });

  it('losing the role takes effect at once', async () => {
    await assertSucceeds(attendance('regasst1'));
    await assertSucceeds(updateDoc(doc(as('principal1'), 'staff/regasst1'), { roles: [], updatedBy: 'principal1', updatedAt: serverTimestamp() }));
    await assertFails(attendance('regasst1'));
  });
});

describe('Bursar assistant (day-to-day work only)', () => {
  const stamp = (uid) => ({ updatedBy: uid, updatedAt: serverTimestamp() });

  it('reads fee records and saved tuition', async () => {
    const db = as('bursarasst1');
    await assertSucceeds(getDoc(doc(db, 'fee_numbers/PN12345')));
    await assertSucceeds(getDoc(doc(db, 'student_fees/x')));
    await assertSucceeds(getDoc(doc(db, 'class_tuition/certificateNursing_Y1S2')));
    await assertSucceeds(getDoc(doc(db, 'result_clearance/k1')));
  });

  it('cannot set the fee structure or clear results (senior only)', async () => {
    const db = as('bursarasst1');
    await assertFails(setDoc(doc(db, 'class_tuition/certificateNursing_Y1S2'), {
      programType: 'certificateNursing', year: 1, semester: 2, tuition: 1500000, ...stamp('bursarasst1'),
    }));
    await assertFails(setDoc(doc(db, 'result_clearance/k1'), { cleared: true, ...stamp('bursarasst1') }));
  });

  it('has no Registrar powers', async () => {
    const db = as('bursarasst1');
    await assertFails(setDoc(doc(db, 'timetables/x'), newTimetable('bursarasst1')));
    await assertFails(getDoc(doc(db, 'coursework/c1')));
    await assertFails(getDoc(doc(as('regasst1'), 'fee_numbers/PN12345')));
  });
});

describe('Publisher role', () => {
  it('posts announcements directly, under their real role and name', async () => {
    await assertSucceeds(setDoc(doc(as('publisher1'), 'public_posts/pr1'),
      newPost('publisher1', 'Publisher', 'staffMember', 'published')));
  });

  it('everyone on staff posts now, so the role changes nothing', async () => {
    await assertSucceeds(setDoc(doc(as('askari1'), 'public_posts/pr2'),
      newPost('askari1', 'Askari', 'staffMember', 'published')));
    await assertSucceeds(setDoc(doc(as('regasst1'), 'public_posts/pr3'),
      newPost('regasst1', 'RegAsst', 'staffMember', 'published')));
  });
});

describe('Phase A: ownership split', () => {
  const stamp = (uid) => ({ updatedBy: uid, updatedAt: serverTimestamp() });
  const newStudent = (extra = {}) => ({ studentNumber: 'N1', name: 'New', status: 'active', intake: 'JULY26', ...extra });

  it('the principal, deputy and registrar (or an assistant, see Phase 5) suspend tutors; nobody else does', async () => {
    await assertSucceeds(updateDoc(doc(as('principal1'), 'tutors/tutor1'), { status: 'suspended' }));
    await assertSucceeds(updateDoc(doc(as('deputy1'), 'tutors/tutor3'), { status: 'suspended' }));
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'tutors/tutor2'), { status: 'active' }));
    await assertFails(updateDoc(doc(as('bursar1'), 'tutors/tutor1'), { status: 'suspended' }));
    await assertFails(updateDoc(doc(as('bursarasst1'), 'tutors/tutor1'), { status: 'suspended' }));
    await assertFails(deleteDoc(doc(as('registrar1'), 'tutors/tutor1')));
  });

  it('a tutor can still end their own account, with the stamp', async () => {
    await assertSucceeds(updateDoc(doc(as('tutor1'), 'tutors/tutor1'), tutorSelfEnd('tutor1')));
  });

  it('only the registrar (or an assistant, see Phase 5) assigns tutors to subjects', async () => {
    const assignment = { tutorId: 'tutor3', subjectId: 's1' };
    await assertFails(setDoc(doc(as('principal1'), 'tutor_assignments/tutor3_s1'), assignment));
    await assertFails(setDoc(doc(as('deputy1'), 'tutor_assignments/tutor3_s1'), assignment));
    await assertFails(setDoc(doc(as('bursarasst1'), 'tutor_assignments/tutor3_s1'), assignment));
    await assertSucceeds(setDoc(doc(as('registrar1'), 'tutor_assignments/tutor3_s1'), assignment));
    await assertFails(deleteDoc(doc(as('principal1'), 'tutor_assignments/tutor1_s1')));
    await assertSucceeds(deleteDoc(doc(as('registrar1'), 'tutor_assignments/tutor1_s1')));
  });

  it('only the registrar side creates, edits and deletes subjects; others cannot delete', async () => {
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'askari1', 'tutor1']) {
      await assertFails(setDoc(doc(as(uid), 'subjects/x1'), subject));
      await assertFails(updateDoc(doc(as(uid), 'subjects/s1'), { name: 'Changed' }));
      await assertFails(deleteDoc(doc(as(uid), 'subjects/s1')));
    }
    await assertSucceeds(setDoc(doc(as('regasst1'), 'subjects/x2'), subject));
    await assertSucceeds(updateDoc(doc(as('regasst1'), 'subjects/s1'), { name: 'By assistant' }));
    await assertSucceeds(setDoc(doc(as('registrar1'), 'subjects/x1'), subject));
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'subjects/s1'), { name: 'Changed' }));
    await assertSucceeds(deleteDoc(doc(as('registrar1'), 'subjects/s1')));
    // The assistant deletes too (Phase 5, last batch).
    await assertSucceeds(deleteDoc(doc(as('regasst1'), 'subjects/x2')));
  });

  it('only the registrar (or an assistant, see Phase 5) admits students, with a valid status', async () => {
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'askari1']) {
      await assertFails(admitStudent(doc(as(uid), 'students/new1'), withPerson('new1', newStudent())));
    }
    await assertSucceeds(admitStudent(doc(as('registrar1'), 'students/new1'), withPerson('new1', newStudent())));
    await assertFails(admitStudent(doc(as('registrar1'), 'students/new2'), withPerson('new2', newStudent({ status: 'deleted' }))));
  });

  it('a transfer out needs the UHPAB letter reference; leave needs a reason and a count', async () => {
    const stu = (data) => updateDoc(doc(as('registrar1'), 'students/stu1'), data);
    await assertFails(stu({ status: 'transferredOut' }));
    await assertFails(stu({ status: 'transferredOut', transferLetter: '' }));
    await assertFails(stu({ status: 'transferredOut', transferLetter: 42 }));
    await assertSucceeds(stu({ status: 'transferredOut', transferLetter: 'UHPAB/TR/2027/014' }));
    await assertFails(stu({ status: 'onLeave' }));
    await assertFails(stu({ status: 'onLeave', leaveReason: 'Illness' }));
    await assertFails(stu({ status: 'onLeave', leaveSemesters: 1 }));
    await assertFails(stu({ status: 'onLeave', leaveReason: 'Illness', leaveSemesters: 0 }));
    await assertFails(stu({ status: 'onLeave', leaveReason: 'Illness', leaveSemesters: 1.5 }));
    await assertFails(stu({ status: 'onLeave', leaveReason: 'Illness', leaveSemesters: 9 }));
    await assertSucceeds(stu({ status: 'onLeave', leaveReason: 'Illness', leaveSemesters: 2 }));
    // Coming back clears the details.
    await assertSucceeds(stu({ status: 'active', leaveReason: deleteField(), leaveSemesters: deleteField() }));
  });

  it('only the registrar (or an assistant, see Phase 5 batch 4) can mark a student on leave or transferred out', async () => {
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'tutor1']) {
      await assertFails(updateDoc(doc(as(uid), 'students/stu1'),
        { status: 'onLeave', leaveReason: 'Illness', leaveSemesters: 1 }));
      await assertFails(updateDoc(doc(as(uid), 'students/stu1'),
        { status: 'transferredOut', transferLetter: 'UHPAB/TR/1' }));
    }
  });

  it('admission cannot start a student on leave or transferred out without details', async () => {
    await assertFails(admitStudent(doc(as('registrar1'), 'students/new3'), withPerson('new3', newStudent({ status: 'onLeave' }))));
    await assertFails(admitStudent(doc(as('registrar1'), 'students/new4'), withPerson('new4', newStudent({ status: 'transferredOut' }))));
  });

  it('the registrar sets every student status; nobody else can (but an assistant, see Phase 5 batch 4); nobody deletes', async () => {
    for (const status of ['suspended', 'courseTerminated', 'pushedBack', 'retake',
      'graduated', 'archived', 'completedCourse', 'active']) {
      await assertSucceeds(updateDoc(doc(as('registrar1'), 'students/stu1'), { status }));
    }
    await assertFails(updateDoc(doc(as('registrar1'), 'students/stu1'), { status: 'deleted' }));
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'tutor1']) {
      await assertFails(updateDoc(doc(as(uid), 'students/stu1'), { status: 'suspended' }));
    }
    await assertFails(deleteDoc(doc(as('registrar1'), 'students/stu1')));
    await assertFails(deleteDoc(doc(as('principal1'), 'students/stu1')));
  });

  it('a record with the old "terminated" status can still be edited', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await admitStudent(doc(ctx.firestore(), 'students/old1'), { studentNumber: 'O1', name: 'Old', status: 'terminated' });
    });
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'students/old1'), { name: 'Renamed' }));
    await assertFails(updateDoc(doc(as('registrar1'), 'students/stu1'), { status: 'terminated' }));
  });

  it('student personal info: registrar and bursar sides read, only the registrar writes', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'student_bio/PN12345'), {
        dateOfBirth: '2006-03-14', district: 'Gulu', village: 'Pece',
        primarySchool: 'P', secondarySchool: 'S', ...stamp('registrar1'),
      });
    });
    for (const uid of ['registrar1', 'regasst1', 'bursar1', 'bursarasst1', 'principal1', 'deputy1']) {
      await assertSucceeds(getDoc(doc(as(uid), 'student_bio/PN12345')));
    }
    for (const uid of ['askari1', 'tutor1', 'registrar2']) {
      await assertFails(getDoc(doc(as(uid), 'student_bio/PN12345')));
    }
    await assertFails(getDoc(doc(anon(), 'student_bio/PN12345')));
    const edit = (uid) => updateDoc(doc(as(uid), 'student_bio/PN12345'), { district: 'Kampala', ...stamp(uid) });
    await assertSucceeds(edit('registrar1'));
    await assertSucceeds(edit('regasst1'));
    for (const uid of ['principal1', 'deputy1', 'bursar1']) await assertFails(edit(uid));
  });

  it('only the registrar manages tutors\' content among staff; the principal only views', async () => {
    await assertFails(updateDoc(doc(as('principal1'), 'content_items/existing1'), { isArchived: true }));
    await assertFails(deleteDoc(doc(as('deputy1'), 'content_items/existing1')));
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'content_items/existing1'), { isArchived: true }));
  });

  it('the registrar side never sees tuition', async () => {
    await assertFails(getDoc(doc(as('registrar1'), 'student_fees/PN12345_Y1S1')));
    await assertFails(getDoc(doc(as('registrar1'), 'fee_guardians/PN12345')));
    await assertFails(getDoc(doc(as('regasst1'), 'student_fees/PN12345_Y1S1')));
    await assertFails(getDoc(doc(as('bursar1'), 'coursework/PN12345')));
  });
});

describe('Phase N: notices', () => {
  const newNotice = (from, to, kind, extra = {}) => ({
    toUid: to, kind, title: 'Case outcome', body: 'The case was verified.',
    fromUid: from, fromName: 'Sender', createdAt: serverTimestamp(), readAt: null, ...extra,
  });
  const seed = async (id = 'n1', to = 'tutor1') => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `notices/${id}`), {
        toUid: to, kind: 'discipline_outcome', title: 'T', body: 'B',
        fromUid: 'registrar1', fromName: 'Registrar', createdAt: new Date(), readAt: null,
      });
    });
  };

  it('each kind can be sent only by its owners', async () => {
    const send = (uid, kind, to = 'tutor1') =>
      setDoc(doc(as(uid), `notices/x_${uid}_${kind}`), newNotice(uid, to, kind));
    await assertSucceeds(send('registrar1', 'discipline_outcome'));
    await assertSucceeds(send('registrar1', 'verification_result', 'regasst1'));
    await assertSucceeds(send('bursar1', 'verification_result', 'bursarasst1'));
    await assertSucceeds(send('principal1', 'post_removed'));
    await assertSucceeds(send('deputy1', 'post_removed'));

    await assertFails(send('bursar1', 'discipline_outcome'));
    await assertFails(send('principal1', 'discipline_outcome'));
    await assertFails(send('registrar1', 'post_removed'));
    await assertFails(send('bursar1', 'post_removed'));
    await assertFails(send('regasst1', 'verification_result'));
    await assertFails(send('askari1', 'post_removed'));
    await assertFails(send('tutor1', 'discipline_outcome', 'tutor3'));
    await assertFails(send('registrar2', 'discipline_outcome'));
    // Only the Worker sends these, with the service account.
    await assertFails(send('registrar1', 'trash_reminder'));
    await assertFails(send('registrar1', 'trash_cleaned'));
    await assertFails(send('registrar1', 'direct_message'));
    await assertFails(setDoc(doc(anon(), 'notices/anon1'), newNotice('registrar1', 'tutor1', 'discipline_outcome')));
  });

  it('a notice must be well-formed and truthfully signed', async () => {
    const db = as('registrar1');
    const ok = (extra) => newNotice('registrar1', 'tutor1', 'discipline_outcome', extra);
    await assertSucceeds(setDoc(doc(db, 'notices/w1'), ok({})));
    await assertSucceeds(setDoc(doc(db, 'notices/w_sensitive'), ok({ sensitive: true })));
    await assertSucceeds(setDoc(doc(db, 'notices/w2'), ok({ ref: { type: 'discipline_case', id: 'c1' } })));
    await assertFails(setDoc(doc(db, 'notices/w3'), ok({ fromUid: 'principal1' })));
    await assertFails(setDoc(doc(db, 'notices/w4'), ok({ createdAt: new Date(0) })));
    await assertFails(setDoc(doc(db, 'notices/w5'), ok({ readAt: new Date() })));
    await assertFails(setDoc(doc(db, 'notices/w6'), ok({ title: '' })));
    await assertFails(setDoc(doc(db, 'notices/w7'), ok({ title: 'x'.repeat(101) })));
    await assertFails(setDoc(doc(db, 'notices/w8'), ok({ body: 'x'.repeat(1001) })));
    await assertFails(setDoc(doc(db, 'notices/w9'), ok({ extra: 1 })));
    await assertFails(setDoc(doc(db, 'notices/w10'), ok({ toUid: 'registrar1' })));
    await assertFails(setDoc(doc(db, 'notices/w11'), ok({ toUid: '' })));
    await assertFails(setDoc(doc(db, 'notices/w12'), ok({ ref: { type: 'a', id: 'b', more: 1 } })));
    await assertFails(setDoc(doc(db, 'notices/w_sensitive_invalid'), ok({ sensitive: 'yes' })));
  });

  it('only the recipient reads a notice', async () => {
    await seed();
    await assertSucceeds(getDoc(doc(as('tutor1'), 'notices/n1')));
    for (const uid of ['tutor3', 'registrar1', 'principal1', 'bursar1', 'askari1']) {
      await assertFails(getDoc(doc(as(uid), 'notices/n1')));
    }
    await assertFails(getDoc(doc(anon(), 'notices/n1')));
  });

  it('a person lists only their own notices', async () => {
    await seed('n1', 'tutor1');
    await seed('n2', 'tutor3');
    await assertSucceeds(getDocs(query(collection(as('tutor1'), 'notices'), where('toUid', '==', 'tutor1'))));
    await assertFails(getDocs(query(collection(as('tutor1'), 'notices'), where('toUid', '==', 'tutor3'))));
    await assertFails(getDocs(collection(as('tutor1'), 'notices')));
    await assertFails(getDocs(collection(as('registrar1'), 'notices')));
  });

  it('the recipient can mark a notice read, once, and change nothing else', async () => {
    await seed();
    const mark = (uid, extra = {}) =>
      updateDoc(doc(as(uid), 'notices/n1'), { readAt: serverTimestamp(), ...extra });
    await assertFails(mark('registrar1'));
    await assertFails(mark('tutor3'));
    await assertFails(mark('tutor1', { body: 'Edited' }));
    await assertFails(updateDoc(doc(as('tutor1'), 'notices/n1'), { body: 'Edited' }));
    await assertFails(updateDoc(doc(as('tutor1'), 'notices/n1'), { readAt: new Date(0) }));
    await assertSucceeds(mark('tutor1'));
    await assertFails(mark('tutor1'));
  });

  it('nobody can delete a notice', async () => {
    await seed();
    for (const uid of ['tutor1', 'registrar1', 'principal1']) {
      await assertFails(deleteDoc(doc(as(uid), 'notices/n1')));
    }
  });
});

describe('Phase D: assistant verification', () => {
  const stamp = (uid) => ({ updatedBy: uid, updatedAt: serverTimestamp() });
  const switches = async (data) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'settings/autoVerify'), data);
    });
  };
  const attendance = (uid) =>
    setDoc(doc(as(uid), 'student_attendance/ABC_1'),
      { studentNumber: 'ABC/1', units: {}, ...stamp(uid) });
  const guardians = (uid) =>
    setDoc(doc(as(uid), 'fee_guardians/PN12345'), { names: ['Parent'], ...stamp(uid) });

  const proposal = (uid, name, senior, extra = {}) => ({
    senior, type: 'attendance.save', target: 'student_attendance/ABC_1',
    summary: 'Attendance for ABC/1', payload: { percent: 90 },
    requestedBy: uid, requestedByName: name, status: 'pending', reason: '',
    createdAt: serverTimestamp(), decidedBy: null, decidedAt: null, ...extra,
  });
  const propose = (uid = 'regasst1', name = 'RegAsst', senior = 'registrar', id = 'p1', extra = {}) =>
    setDoc(doc(as(uid), `pending_actions/${id}`), proposal(uid, name, senior, extra));
  const decide = (uid, status, reason = '', extra = {}) =>
    updateDoc(doc(as(uid), 'pending_actions/p1'),
      { status, reason, decidedBy: uid, decidedAt: serverTimestamp(), ...extra });

  it('assistants write directly while Auto-verify is on or unset', async () => {
    await assertSucceeds(attendance('regasst1'));
    await assertSucceeds(guardians('bursarasst1'));
    await switches({ registrar: true });
    await assertSucceeds(attendance('regasst1'));
    await assertSucceeds(guardians('bursarasst1'));
  });

  it('switching Registrar Auto-verify off stops only Registrar assistants', async () => {
    await switches({ registrar: false });
    await assertFails(attendance('regasst1'));
    await assertSucceeds(attendance('registrar1'));
    await assertSucceeds(guardians('bursarasst1'));
    await assertSucceeds(getDoc(doc(as('regasst1'), 'coursework/c1')));
  });

  it('switching Bursar Auto-verify off stops only Bursar assistants', async () => {
    await switches({ bursar: false });
    await assertFails(guardians('bursarasst1'));
    await assertSucceeds(guardians('bursar1'));
    await assertSucceeds(attendance('regasst1'));
    await assertSucceeds(getDoc(doc(as('bursarasst1'), 'fee_numbers/PN12345')));
  });

  it('each senior changes only their own switch', async () => {
    const set = (uid, data) =>
      setDoc(doc(as(uid), 'settings/autoVerify'), { ...data, ...stamp(uid) }, { merge: true });
    await assertSucceeds(set('registrar1', { registrar: false }));
    await assertSucceeds(set('bursar1', { bursar: false }));
    await assertSucceeds(set('registrar1', { registrar: true }));
    await assertFails(set('registrar1', { bursar: true }));
    await assertFails(set('bursar1', { registrar: false }));
    await assertFails(set('registrar1', { registrar: 'no' }));
    for (const uid of ['regasst1', 'bursarasst1', 'principal1', 'tutor1', 'registrar2']) {
      await assertFails(set(uid, { registrar: false }));
    }
    await assertSucceeds(getDoc(doc(as('regasst1'), 'settings/autoVerify')));
    await assertFails(getDoc(doc(as('tutor1'), 'settings/autoVerify')));
    await assertFails(getDoc(doc(anon(), 'settings/autoVerify')));
  });

  it('a first write cannot set the other senior\'s switch', async () => {
    await assertFails(setDoc(doc(as('registrar1'), 'settings/autoVerify'),
      { registrar: false, bursar: false, ...stamp('registrar1') }));
  });

  it('only a matching assistant proposes, truthfully', async () => {
    await assertSucceeds(propose());
    await assertSucceeds(propose('bursarasst1', 'BursarAsst', 'bursar', 'p2'));
    await assertFails(propose('bursarasst1', 'BursarAsst', 'registrar', 'x1'));
    await assertFails(propose('regasst1', 'RegAsst', 'bursar', 'x2'));
    await assertFails(propose('askari1', 'Askari', 'registrar', 'x3'));
    await assertFails(propose('regasst2', 'RegAsstOff', 'registrar', 'x4'));
    await assertFails(propose('regasst1', 'Someone Else', 'registrar', 'x5'));
    await assertFails(propose('regasst1', 'RegAsst', 'registrar', 'x6', { requestedBy: 'registrar1' }));
    await assertFails(propose('regasst1', 'RegAsst', 'registrar', 'x7', { status: 'approved' }));
    await assertFails(propose('regasst1', 'RegAsst', 'registrar', 'x8', { extra: 1 }));
  });

  it('the senior approves once; nobody else decides', async () => {
    await propose();
    for (const uid of ['regasst1', 'bursar1', 'principal1', 'tutor1']) {
      await assertFails(decide(uid, 'approved'));
    }
    await assertSucceeds(decide('registrar1', 'approved'));
    await assertFails(decide('registrar1', 'rejected', 'Changed my mind'));
    await assertFails(deleteDoc(doc(as('registrar1'), 'pending_actions/p1')));
  });

  it('a rejection needs a reason and the payload cannot change', async () => {
    await propose();
    await assertFails(decide('registrar1', 'rejected'));
    await assertFails(decide('registrar1', 'approved', '', { payload: { percent: 1 } }));
    await assertFails(updateDoc(doc(as('regasst1'), 'pending_actions/p1'), { payload: { percent: 1 } }));
    await assertSucceeds(decide('registrar1', 'rejected', 'Wrong class'));
    await assertSucceeds(getDoc(doc(as('regasst1'), 'pending_actions/p1')));
  });

  it('people list only what concerns them', async () => {
    await propose();
    const all = (uid, ...filters) =>
      getDocs(query(collection(as(uid), 'pending_actions'), ...filters));
    await assertSucceeds(all('registrar1', where('senior', '==', 'registrar')));
    await assertSucceeds(all('regasst1', where('requestedBy', '==', 'regasst1')));
    await assertFails(all('bursar1', where('senior', '==', 'registrar')));
    await assertFails(all('bursarasst1', where('requestedBy', '==', 'regasst1')));
    await assertFails(all('regasst1'));
  });
});

describe('Phase C: Public Space edit, delete, removal and log', () => {
  const old = basePost('tutor1', 'T', 'tutor');
  const versionDoc = (uid, n, extra = {}) => ({
    title: old.title, body: old.body, category: old.category,
    version: n, savedAt: serverTimestamp(), savedBy: uid, ...extra,
  });
  // The owner's edit: save the text being replaced, then update the post.
  const edit = (uid, postId, fields, { n = 1, saved = {}, skipVersion = false } = {}) => {
    const db = as(uid);
    const batch = writeBatch(db);
    if (!skipVersion) batch.set(doc(db, `public_posts/${postId}/versions/${n}`), versionDoc(uid, n, saved));
    batch.update(doc(db, `public_posts/${postId}`),
      { title: 'New title', version: n + 1, editedAt: serverTimestamp(), ...fields });
    return batch.commit();
  };
  const remove = (uid, postId, extra = {}) => updateDoc(doc(as(uid), `public_posts/${postId}`), {
    status: 'removed', removedBy: uid, removedByName: 'Admin', removedAt: serverTimestamp(), ...extra,
  });
  const hide = (uid, postId) => updateDoc(doc(as(uid), `public_posts/${postId}`),
    { status: 'deleted', deletedAt: serverTimestamp() });

  it('the owner edits a post, and the old text is kept as version 1, then 2', async () => {
    await assertSucceeds(edit('tutor1', 'pub1', {}));
    await assertSucceeds(edit('tutor1', 'pub1', { title: 'Newer title' }, { n: 2, saved: { title: 'New title' } }));
  });

  it('an edit must save the old text in the same batch, and keep the count right', async () => {
    await assertFails(edit('tutor1', 'pub1', {}, { skipVersion: true }));
    await assertFails(edit('tutor1', 'pub1', { version: 5 }));
    await assertFails(edit('tutor1', 'pub1', {}, { saved: { title: 'Not the real old title' } }));
  });

  it('an edit must stay well-formed and change nothing but the text fields', async () => {
    await assertFails(edit('tutor1', 'pub1', { title: 'Hi' }));
    await assertFails(edit('tutor1', 'pub1', { category: 'spam' }));
    await assertFails(edit('tutor1', 'pub1', { category: 'event' }));
    await assertFails(edit('tutor1', 'pub1', { status: 'archived' }));
    await assertFails(edit('tutor1', 'pub1', { authorName: 'Someone else' }));
    await assertFails(edit('tutor1', 'pub1', { attachments: ['a.jpg'] }));
    await assertFails(edit('tutor1', 'pub1', { mediaUrl: 'http://example.com/a.mp4' }));
    await assertSucceeds(edit('tutor1', 'pub1', { mediaUrl: 'https://example.com/a.mp4' }));
  });

  it('only the owner edits; nobody else, not even an admin', async () => {
    for (const uid of ['tutor3', 'principal1', 'deputy1', 'registrar1', 'bursar1', 'askari1']) {
      await assertFails(edit(uid, 'pub1', {}));
    }
  });

  it('the old versions are read by the owner and the log readers only, and never changed', async () => {
    await assertSucceeds(edit('tutor1', 'pub1', {}));
    for (const uid of ['tutor1', 'principal1', 'deputy1', 'registrar1']) {
      await assertSucceeds(getDoc(doc(as(uid), 'public_posts/pub1/versions/1')));
    }
    for (const uid of ['bursar1', 'tutor3', 'askari1']) {
      await assertFails(getDoc(doc(as(uid), 'public_posts/pub1/versions/1')));
    }
    await assertFails(getDoc(doc(anon(), 'public_posts/pub1/versions/1')));
    await assertFails(updateDoc(doc(as('tutor1'), 'public_posts/pub1/versions/1'), { title: 'Rewritten' }));
    await assertFails(deleteDoc(doc(as('tutor1'), 'public_posts/pub1/versions/1')));
    await assertFails(deleteDoc(doc(as('principal1'), 'public_posts/pub1/versions/1')));
  });

  it('the owner deletes a post: it is hidden from the public but stays in the log', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'public_posts/pub1')));
    await assertSucceeds(hide('tutor1', 'pub1'));
    await assertFails(getDoc(doc(anon(), 'public_posts/pub1')));
    await assertFails(getDoc(doc(as('tutor3'), 'public_posts/pub1')));
    for (const uid of ['tutor1', 'principal1', 'deputy1', 'registrar1']) {
      await assertSucceeds(getDoc(doc(as(uid), 'public_posts/pub1')));
    }
    await assertFails(edit('tutor1', 'pub1', {}));
  });

  it('only the owner hides their own post', async () => {
    for (const uid of ['tutor3', 'registrar1', 'bursar1', 'askari1']) {
      await assertFails(hide(uid, 'pub1'));
    }
    await assertFails(updateDoc(doc(as('tutor2'), 'public_posts/pub1'), { status: 'deleted', deletedAt: serverTimestamp() }));
  });

  it('the principal or deputy removes any post without the owner\'s approval, and notifies them', async () => {
    const db = as('principal1');
    const batch = writeBatch(db);
    batch.update(doc(db, 'public_posts/pub1'), {
      status: 'removed', removedBy: 'principal1', removedByName: 'Admin',
      removedAt: serverTimestamp(), removedReason: 'Not suitable',
    });
    batch.set(doc(db, 'notices/rm1'), {
      toUid: 'tutor1', kind: 'post_removed', title: 'Your post was removed',
      body: 'An administrator removed your post.', fromUid: 'principal1',
      fromName: 'Admin', createdAt: serverTimestamp(), readAt: null,
      ref: { type: 'public_post', id: 'pub1' },
    });
    await assertSucceeds(batch.commit());
    await assertSucceeds(remove('deputy1', 'pend1'));
    await assertFails(getDoc(doc(anon(), 'public_posts/pub1')));
    await assertSucceeds(getDoc(doc(as('tutor1'), 'public_posts/pub1')));
    await assertSucceeds(getDoc(doc(as('registrar1'), 'public_posts/pub1')));
  });

  it('nobody else removes a post, a removal cannot be forged or repeated, and it cannot be undone by the owner', async () => {
    for (const uid of ['tutor1', 'tutor3', 'registrar1', 'bursar1', 'askari1', 'regasst1']) {
      await assertFails(remove(uid, 'pub1'));
    }
    await assertFails(remove('principal1', 'pub1', { removedBy: 'deputy1' }));
    await assertFails(remove('principal1', 'pub1', { removedAt: new Date(0) }));
    await assertFails(remove('principal1', 'pub1', { removedReason: 'x'.repeat(301) }));
    await assertSucceeds(remove('principal1', 'pub1'));
    await assertFails(remove('deputy1', 'pub1'));
    await assertFails(hide('tutor1', 'pub1'));
    await assertFails(updateDoc(doc(as('tutor1'), 'public_posts/pub1'), { status: 'archived' }));
  });

  it('the log: the registrar, principal and deputy list every post; others only published ones', async () => {
    for (const uid of ['registrar1', 'principal1', 'deputy1']) {
      await assertSucceeds(getDocs(collection(as(uid), 'public_posts')));
    }
    await assertFails(getDocs(collection(as('bursar1'), 'public_posts')));
    await assertFails(getDocs(collection(as('askari1'), 'public_posts')));
    await assertFails(getDocs(collection(anon(), 'public_posts')));
  });
});

// ---------------------------------------------------------------------------
// Terminate, archive and reinstate (staff and tutors), and a leaver's work
// ---------------------------------------------------------------------------

const seedTerminated = async () => {
  const ended = {
    status: 'terminated',
    terminatedAt: new Date(),
    terminatedBy: 'principal1',
    terminationReason: 'leftAndAbsent',
  };
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const staff = (name, role) => ({ name, email: `${name.toLowerCase()}@example.com`, role, ...ended });
    await setDoc(doc(db, 'staff/gone_bursar'), staff('GoneBursar', 'bursar'));
    await setDoc(doc(db, 'staff/gone_registrar'), staff('GoneRegistrar', 'registrar'));
    await setDoc(doc(db, 'staff/gone_deputy'), staff('GoneDeputy', 'deputyPrincipal'));
    await setDoc(doc(db, 'tutors/gone_tutor'), { name: 'Gone', email: 'gone@example.com', ...ended });
    // A leftover assignment of a tutor who has already left.
    await setDoc(doc(db, 'tutor_assignments/gone_tutor_s1'), { tutorId: 'gone_tutor', subjectId: 's1' });
  });
};
const staffReinstate = (uid) => reinstate(uid, { updatedAt: serverTimestamp(), updatedBy: uid });

describe('terminating staff', () => {
  it('only the Leading Director terminates registrar, bursar and custom staff, with a reason', async () => {
    await assertSucceeds(updateDoc(doc(as('director1'), 'staff/bursar1'), staffTerminate('director1', 'dismissed', { terminationNote: 'Gross misconduct' })));
    await assertSucceeds(updateDoc(doc(as('director1'), 'staff/askari1'), staffTerminate('director1', 'resigned')));
    await assertSucceeds(updateDoc(doc(as('director1'), 'staff/registrar2'), staffTerminate('director1', 'leftAndAbsent')));
  });

  it('the Principal, the Deputy and other Directors cannot terminate staff', async () => {
    await assertFails(updateDoc(doc(as('principal1'), 'staff/bursar1'), staffTerminate('principal1')));
    await assertFails(updateDoc(doc(as('deputy1'), 'staff/askari1'), staffTerminate('deputy1')));
    await assertFails(updateDoc(doc(as('director2'), 'staff/bursar1'), staffTerminate('director2')));
    await assertFails(updateDoc(doc(as('registrar1'), 'staff/regasst1'), staffTerminate('registrar1')));
  });

  it('a termination needs a valid reason, a true stamp and nothing extra', async () => {
    const db = as('director1');
    await assertFails(updateDoc(doc(db, 'staff/bursar1'), statusChange('director1', 'terminated')));
    await assertFails(updateDoc(doc(db, 'staff/bursar1'), staffTerminate('director1', 'because')));
    await assertFails(updateDoc(doc(db, 'staff/bursar1'), { ...staffTerminate('director1'), terminatedBy: 'deputy1' }));
    await assertFails(updateDoc(doc(db, 'staff/bursar1'), { ...staffTerminate('director1'), terminatedAt: new Date() }));
    await assertFails(updateDoc(doc(db, 'staff/bursar1'), staffTerminate('director1', 'other', { terminationNote: 'x'.repeat(501) })));
    await assertFails(updateDoc(doc(db, 'staff/bursar1'), staffTerminate('director1', 'other', { role: 'registrar' })));
  });

  it('nobody terminates the deputy on their own, the principal included; nobody terminates the principal or themselves', async () => {
    await assertFails(updateDoc(doc(as('principal1'), 'staff/deputy1'), staffTerminate('principal1')));
    await assertFails(updateDoc(doc(as('deputy1'), 'staff/deputy1'), staffTerminate('deputy1')));
    await assertFails(updateDoc(doc(as('deputy1'), 'staff/principal1'), staffTerminate('deputy1')));
    await assertFails(updateDoc(doc(as('principal1'), 'staff/principal1'), staffTerminate('principal1')));
  });

  it('registrars, bursars, custom staff and tutors cannot terminate anyone', async () => {
    for (const uid of ['registrar1', 'bursar1', 'askari1', 'regasst1', 'tutor1']) {
      await assertFails(updateDoc(doc(as(uid), 'staff/askari1'), staffTerminate(uid)));
    }
  });

  it('a terminated person cannot be moved straight to suspended', async () => {
    await seedTerminated();
    await assertFails(updateDoc(doc(as('principal1'), 'staff/gone_bursar'), statusChange('principal1', 'suspended')));
  });

  it('a terminated registrar loses every power at once, but can read their own record', async () => {
    await assertSucceeds(updateDoc(doc(as('director1'), 'staff/registrar1'), staffTerminate('director1')));
    await assertFails(setDoc(doc(as('registrar1'), 'subjects/late1'), subject));
    await assertSucceeds(getDoc(doc(as('registrar1'), 'staff/registrar1')));
  });
});

describe('who suspends whom', () => {
  it('any Director suspends and reactivates the Deputy, Registrar, Bursar and other staff', async () => {
    for (const by of ['director1', 'director2']) {
      const db = as(by);
      await assertSucceeds(updateDoc(doc(db, 'staff/deputy1'), statusChange(by, 'suspended')));
      await assertSucceeds(updateDoc(doc(db, 'staff/registrar1'), statusChange(by, 'suspended')));
      await assertSucceeds(updateDoc(doc(db, 'staff/bursar1'), statusChange(by, 'suspended')));
      await assertSucceeds(updateDoc(doc(db, 'staff/askari1'), statusChange(by, 'suspended')));
      await assertSucceeds(updateDoc(doc(db, 'staff/registrar2'), statusChange(by, 'active')));
    }
  });

  it('a suspended Director cannot suspend anyone', async () => {
    await assertFails(updateDoc(doc(as('director3'), 'staff/bursar1'), statusChange('director3', 'suspended')));
  });

  it('only the Leading Director suspends the Principal, and nobody else suspends a Director through this path', async () => {
    await assertFails(updateDoc(doc(as('director2'), 'staff/principal1'), statusChange('director2', 'suspended')));
    await assertSucceeds(updateDoc(doc(as('director1'), 'staff/principal1'), statusChange('director1', 'suspended')));
    await assertFails(updateDoc(doc(as('director2'), 'staff/director1'), statusChange('director2', 'suspended')));
  });

  it('the Principal suspends the Deputy, Registrar, Bursar and other staff', async () => {
    const db = as('principal1');
    await assertSucceeds(updateDoc(doc(db, 'staff/deputy1'), statusChange('principal1', 'suspended')));
    await assertSucceeds(updateDoc(doc(db, 'staff/registrar1'), statusChange('principal1', 'suspended')));
    await assertSucceeds(updateDoc(doc(db, 'staff/askari1'), statusChange('principal1', 'suspended')));
  });

  it('the Registrar suspends and reactivates his own assistants only', async () => {
    const db = as('registrar1');
    await assertSucceeds(updateDoc(doc(db, 'staff/regasst1'), statusChange('registrar1', 'suspended')));
    await assertSucceeds(updateDoc(doc(db, 'staff/regasst2'), statusChange('registrar1', 'active')));
    await assertFails(updateDoc(doc(db, 'staff/bursarasst1'), statusChange('registrar1', 'suspended')));
    await assertFails(updateDoc(doc(db, 'staff/askari1'), statusChange('registrar1', 'suspended')));
    await assertFails(updateDoc(doc(db, 'staff/bursar1'), statusChange('registrar1', 'suspended')));
    await assertFails(updateDoc(doc(db, 'staff/regasst1'), staffTerminate('registrar1')));
  });

  it('the Bursar suspends and reactivates his own assistants only', async () => {
    const db = as('bursar1');
    await assertSucceeds(updateDoc(doc(db, 'staff/bursarasst1'), statusChange('bursar1', 'suspended')));
    await assertFails(updateDoc(doc(db, 'staff/regasst1'), statusChange('bursar1', 'suspended')));
    await assertFails(updateDoc(doc(db, 'staff/registrar1'), statusChange('bursar1', 'suspended')));
  });

  it('an assistant cannot suspend anyone', async () => {
    await assertFails(updateDoc(doc(as('regasst1'), 'staff/askari1'), statusChange('regasst1', 'suspended')));
    await assertFails(updateDoc(doc(as('bursarasst1'), 'staff/bursarasst1'), statusChange('bursarasst1', 'suspended')));
  });

  it('the Registrar and Bursar list only their own assistants; Directors read all staff', async () => {
    await assertSucceeds(getDocs(query(collection(as('registrar1'), 'staff'), where('roles', 'array-contains', 'registrarAssistant'))));
    await assertSucceeds(getDocs(query(collection(as('bursar1'), 'staff'), where('roles', 'array-contains', 'bursarAssistant'))));
    await assertFails(getDocs(query(collection(as('registrar1'), 'staff'), where('roles', 'array-contains', 'bursarAssistant'))));
    await assertFails(getDocs(collection(as('registrar1'), 'staff')));
    await assertSucceeds(getDocs(collection(as('director2'), 'staff')));
    await assertSucceeds(getDoc(doc(as('director2'), 'staff/askari1')));
  });

  it('any Director suspends and reactivates a tutor', async () => {
    await assertSucceeds(updateDoc(doc(as('director2'), 'tutors/tutor1'), { status: 'suspended' }));
    await assertSucceeds(updateDoc(doc(as('director1'), 'tutors/tutor2'), { status: 'active' }));
  });
});

describe('reinstating and clearing staff', () => {
  beforeEach(seedTerminated);

  it('only the Leading Director reinstates a terminated person', async () => {
    await assertSucceeds(updateDoc(doc(as('director1'), 'staff/gone_bursar'), staffReinstate('director1')));
    await assertSucceeds(updateDoc(doc(as('director1'), 'staff/gone_registrar'), staffReinstate('director1')));
    await assertFails(updateDoc(doc(as('principal1'), 'staff/gone_bursar'), staffReinstate('principal1')));
    await assertFails(updateDoc(doc(as('deputy1'), 'staff/gone_registrar'), staffReinstate('deputy1')));
    await assertFails(updateDoc(doc(as('director2'), 'staff/gone_registrar'), staffReinstate('director2')));
  });

  it('a terminated deputy stays terminated: neither the deputy nor the principal reinstates them', async () => {
    await assertFails(updateDoc(doc(as('deputy1'), 'staff/gone_deputy'), staffReinstate('deputy1')));
    await assertFails(updateDoc(doc(as('principal1'), 'staff/gone_deputy'), staffReinstate('principal1')));
    await assertFails(updateDoc(doc(as('director1'), 'staff/gone_deputy'), staffReinstate('director1')));
  });

  it('nobody else reinstates, and an active person cannot be "reinstated"', async () => {
    for (const uid of ['registrar1', 'bursar1', 'askari1', 'tutor1']) {
      await assertFails(updateDoc(doc(as(uid), 'staff/gone_bursar'), staffReinstate(uid)));
    }
    await assertFails(updateDoc(doc(as('principal1'), 'staff/bursar1'), staffReinstate('principal1')));
  });

  it('only a terminated record can be cleared, and only by the principal or deputy', async () => {
    await assertSucceeds(deleteDoc(doc(as('principal1'), 'staff/gone_bursar')));
    await assertSucceeds(deleteDoc(doc(as('deputy1'), 'staff/gone_registrar')));
    await assertFails(deleteDoc(doc(as('registrar1'), 'staff/gone_bursar')));
    await assertFails(deleteDoc(doc(as('bursar1'), 'staff/gone_registrar')));
  });

  it('only the principal clears a terminated deputy; the principal record is never cleared', async () => {
    await assertFails(deleteDoc(doc(as('deputy1'), 'staff/gone_deputy')));
    await assertSucceeds(deleteDoc(doc(as('principal1'), 'staff/gone_deputy')));
    await assertFails(deleteDoc(doc(as('principal1'), 'staff/principal1')));
  });
});

describe('terminating, reinstating and clearing tutors', () => {
  it('the registrar suspends and reactivates a tutor but cannot terminate, reinstate or clear', async () => {
    await seedTerminated();
    const db = as('registrar1');
    await assertSucceeds(updateDoc(doc(db, 'tutors/tutor1'), { status: 'suspended' }));
    await assertSucceeds(updateDoc(doc(db, 'tutors/tutor2'), { status: 'active' }));
    await assertFails(updateDoc(doc(db, 'tutors/tutor3'), tutorTerminate('registrar1')));
    await assertFails(updateDoc(doc(db, 'tutors/tutor2'), tutorTerminate('registrar1')));
    await assertFails(updateDoc(doc(db, 'tutors/gone_tutor'), reinstate('registrar1')));
    await assertFails(deleteDoc(doc(db, 'tutors/gone_tutor')));
  });

  it('only the Leading Director terminates an active or suspended tutor, with a reason', async () => {
    await assertSucceeds(updateDoc(doc(as('director1'), 'tutors/tutor1'), tutorTerminate('director1', 'dismissed')));
    await assertSucceeds(updateDoc(doc(as('director1'), 'tutors/tutor2'), tutorTerminate('director1', 'leftAndAbsent', { terminationNote: 'Went home' })));
    await assertFails(updateDoc(doc(as('director1'), 'tutors/tutor3'), { status: 'terminated' }));
    await assertFails(updateDoc(doc(as('director1'), 'tutors/tutor3'), tutorTerminate('director1', 'nope')));
    await assertFails(updateDoc(doc(as('director1'), 'tutors/tutor3'), { ...tutorTerminate('director1'), name: 'Renamed' }));
  });

  it('the Principal, the Deputy and other Directors cannot terminate a tutor', async () => {
    await assertFails(updateDoc(doc(as('principal1'), 'tutors/tutor1'), tutorTerminate('principal1', 'dismissed')));
    await assertFails(updateDoc(doc(as('deputy1'), 'tutors/tutor2'), tutorTerminate('deputy1', 'dismissed')));
    await assertFails(updateDoc(doc(as('director2'), 'tutors/tutor3'), tutorTerminate('director2', 'dismissed')));
  });

  it('a tutor ends only their own account, as a resignation with the stamp', async () => {
    await assertSucceeds(updateDoc(doc(as('tutor1'), 'tutors/tutor1'), tutorSelfEnd('tutor1')));
    await assertFails(updateDoc(doc(as('tutor3'), 'tutors/tutor3'), { status: 'terminated' }));
    await assertFails(updateDoc(doc(as('tutor3'), 'tutors/tutor3'), tutorTerminate('tutor3', 'dismissed')));
    await assertFails(updateDoc(doc(as('tutor3'), 'tutors/tutor1'), tutorSelfEnd('tutor3')));
    await assertFails(updateDoc(doc(as('tutor2'), 'tutors/tutor2'), tutorSelfEnd('tutor2')));
  });

  it('only the Leading Director reinstates a terminated tutor; the tutor cannot do it themselves', async () => {
    await seedTerminated();
    await assertFails(updateDoc(doc(as('gone_tutor'), 'tutors/gone_tutor'), reinstate('gone_tutor')));
    await assertFails(updateDoc(doc(as('principal1'), 'tutors/gone_tutor'), reinstate('principal1')));
    await assertFails(updateDoc(doc(as('director2'), 'tutors/gone_tutor'), reinstate('director2')));
    await assertSucceeds(updateDoc(doc(as('director1'), 'tutors/gone_tutor'), reinstate('director1')));
    await assertFails(updateDoc(doc(as('director1'), 'tutors/tutor1'), reinstate('director1')));
  });

  it('only a terminated tutor can be cleared, and only by the principal or deputy', async () => {
    await seedTerminated();
    await assertFails(deleteDoc(doc(as('principal1'), 'tutors/tutor1')));
    await assertFails(deleteDoc(doc(as('gone_tutor'), 'tutors/gone_tutor')));
    await assertSucceeds(deleteDoc(doc(as('deputy1'), 'tutors/gone_tutor')));
  });

  it('a terminated tutor cannot upload even when an assignment is left over', async () => {
    await seedTerminated();
    const item = { subjectId: 's1', category: 'Notes', fileName: 'n.pdf', fileUrl: 'https://example.com/n.pdf', storagePath: 'subjects/s1/content/n.pdf', isArchived: false, uploadedByTutorId: 'gone_tutor' };
    await assertFails(setDoc(doc(as('gone_tutor'), 'content_items/late1'), item));
  });
});

describe('a leaving tutor\'s assignments', () => {
  it('the principal cannot end a tutor, so cannot remove their assignments that way', async () => {
    const db = as('principal1');
    const batch = writeBatch(db);
    batch.update(doc(db, 'tutors/tutor1'), tutorTerminate('principal1'));
    batch.delete(doc(db, 'tutor_assignments/tutor1_s1'));
    await assertFails(batch.commit());
  });

  it('the Leading Director clears the old assignments as a terminated tutor is reinstated', async () => {
    await seedTerminated();
    const db = as('director1');
    const batch = writeBatch(db);
    batch.update(doc(db, 'tutors/gone_tutor'), reinstate('director1'));
    batch.delete(doc(db, 'tutor_assignments/gone_tutor_s1'));
    await assertSucceeds(batch.commit());
    await assertFails(deleteDoc(doc(as('director1'), 'tutor_assignments/tutor2_s1')));
  });

  it('the principal cannot remove the assignments of a tutor who stays', async () => {
    await assertFails(deleteDoc(doc(as('principal1'), 'tutor_assignments/tutor1_s1')));
    await assertFails(deleteDoc(doc(as('deputy1'), 'tutor_assignments/tutor2_s1')));
  });

  it('the principal clears leftover assignments of a tutor who already left', async () => {
    await seedTerminated();
    await assertSucceeds(deleteDoc(doc(as('principal1'), 'tutor_assignments/gone_tutor_s1')));
  });

  it('the registrar and an assistant can remove any assignment; others cannot', async () => {
    await assertSucceeds(deleteDoc(doc(as('registrar1'), 'tutor_assignments/tutor1_s1')));
    await assertFails(deleteDoc(doc(as('bursar1'), 'tutor_assignments/tutor2_s1')));
    await assertSucceeds(deleteDoc(doc(as('regasst1'), 'tutor_assignments/tutor2_s1')));
  });
});

describe('a leaver\'s work (files held by the school, then handed over)', () => {
  const hold = (tutorId, extra = {}) => ({
    heldBySchool: true,
    formerTutorId: tutorId,
    formerTutorName: 'T',
    heldAt: serverTimestamp(),
    ...extra,
  });
  const handOver = (uid, toTutor, extra = {}) => ({
    uploadedByTutorId: toTutor,
    heldBySchool: false,
    handedOverAt: serverTimestamp(),
    handedOverBy: uid,
    ...extra,
  });
  const heldFile = async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'content_items/existing1'), {
        heldBySchool: true, formerTutorId: 'tutor1', formerTutorName: 'T', heldAt: new Date(),
      });
      await setDoc(doc(ctx.firestore(), 'tutor_assignments/tutor3_s1'), { tutorId: 'tutor3', subjectId: 's1' });
    });
  };

  it('the principal and deputy can mark a tutor\'s file as held, and nothing else', async () => {
    const file = (uid) => doc(as(uid), 'content_items/existing1');
    await assertFails(updateDoc(file('principal1'), { isArchived: true }));
    await assertFails(updateDoc(file('principal1'), hold('tutor1', { fileName: 'x.pdf' })));
    await assertFails(updateDoc(file('principal1'), hold('tutor3')));
    await assertFails(updateDoc(file('principal1'), hold('tutor1', { heldAt: new Date() })));
    await assertFails(updateDoc(file('principal1'), { uploadedByTutorId: 'tutor3' }));
    await assertSucceeds(updateDoc(file('principal1'), hold('tutor1')));
    // A file can be held only once, so release it before the deputy's turn.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'content_items/existing1'), { heldBySchool: false });
    });
    await assertSucceeds(updateDoc(file('deputy1'), hold('tutor1')));
  });

  it('a leaving tutor can hand only their own files to the school', async () => {
    await assertSucceeds(updateDoc(doc(as('tutor1'), 'content_items/existing1'), hold('tutor1')));
  });

  it('other tutors, the bursar and strangers cannot hold a tutor\'s file', async () => {
    for (const uid of ['tutor3', 'tutor2', 'bursar1', 'askari1']) {
      await assertFails(updateDoc(doc(as(uid), 'content_items/existing1'), hold('tutor1')));
    }
    await assertFails(updateDoc(doc(anon(), 'content_items/existing1'), hold('tutor1')));
  });

  it('once held, the old tutor can no longer change, archive or delete the file', async () => {
    await heldFile();
    await assertFails(updateDoc(doc(as('tutor1'), 'content_items/existing1'), { isArchived: true }));
    await assertFails(updateDoc(doc(as('tutor1'), 'content_items/existing1'), { heldBySchool: false }));
    await assertFails(deleteDoc(doc(as('tutor1'), 'content_items/existing1')));
    await assertFails(updateDoc(doc(as('principal1'), 'content_items/existing1'), hold('tutor1')));
  });

  it('a signed-in tutor can still read a held file, a signed-out visitor cannot', async () => {
    await heldFile();
    await assertSucceeds(getDoc(doc(as('tutor1'), 'content_items/existing1')));
    await assertFails(getDoc(doc(anon(), 'content_items/existing1')));
  });

  it('the registrar hands a held file to an active tutor assigned to its subject', async () => {
    await heldFile();
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'content_items/existing1'), handOver('registrar1', 'tutor3')));
  });

  it('an assistant hands a held file over while the Registrar\'s Auto-verify is on, not when it is off', async () => {
    await heldFile();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'settings/autoVerify'), { registrar: false });
    });
    await assertFails(updateDoc(doc(as('regasst1'), 'content_items/existing1'), handOver('regasst1', 'tutor3')));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'settings/autoVerify'), { registrar: true });
    });
    await assertSucceeds(updateDoc(doc(as('regasst1'), 'content_items/existing1'), handOver('regasst1', 'tutor3')));
  });

  it('a handover must go to an active tutor assigned to that subject, and only from held', async () => {
    await heldFile();
    await assertFails(updateDoc(doc(as('registrar1'), 'content_items/existing1'), handOver('registrar1', 'tutor2')));
    await assertFails(updateDoc(doc(as('registrar1'), 'content_items/existing1'), handOver('registrar1', 'someone-else')));
    await assertFails(updateDoc(doc(as('registrar1'), 'content_items/existing1'), handOver('registrar1', 'tutor3', { fileName: 'x.pdf' })));
    await assertFails(updateDoc(doc(as('registrar1'), 'content_items/existing1'), handOver('registrar1', 'tutor3', { handedOverBy: 'principal1' })));
  });

  it('an ordinary file that is not held cannot be reassigned', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'tutor_assignments/tutor3_s1'), { tutorId: 'tutor3', subjectId: 's1' });
    });
    await assertFails(updateDoc(doc(as('registrar1'), 'content_items/existing1'), handOver('registrar1', 'tutor3')));
  });

  it('only the registrar (or an assistant, see Phase 5) hands work over, not the principal, deputy or others', async () => {
    await heldFile();
    for (const uid of ['principal1', 'deputy1', 'bursarasst1', 'bursar1', 'tutor3']) {
      await assertFails(updateDoc(doc(as(uid), 'content_items/existing1'), handOver(uid, 'tutor3')));
    }
  });

  it('after a handover the new tutor owns the file and the old one does not', async () => {
    await heldFile();
    await updateDoc(doc(as('registrar1'), 'content_items/existing1'), handOver('registrar1', 'tutor3'));
    await assertSucceeds(updateDoc(doc(as('tutor3'), 'content_items/existing1'), { isArchived: true }));
    await assertFails(updateDoc(doc(as('tutor1'), 'content_items/existing1'), { isArchived: false }));
    await assertFails(deleteDoc(doc(as('tutor1'), 'content_items/existing1')));
  });

  it('a tutor can archive and re-describe their own file but cannot give it away', async () => {
    await assertSucceeds(updateDoc(doc(as('tutor1'), 'content_items/existing1'), { isArchived: true }));
    await assertSucceeds(updateDoc(doc(as('tutor1'), 'content_items/existing1'), { description: 'Week 1' }));
    await assertFails(updateDoc(doc(as('tutor1'), 'content_items/existing1'), { uploadedByTutorId: 'tutor3' }));
    await assertFails(updateDoc(doc(as('tutor1'), 'content_items/existing1'), { fileName: 'other.pdf' }));
  });
});

describe('Subject topics: tutors share a subject by topic', () => {
  const topics = ['Anatomy', 'Physiology'];
  const subjectTopics = (list) => env.withSecurityRulesDisabled((ctx) =>
    updateDoc(doc(ctx.firestore(), 'subjects/s1'), { topics: list }));
  const assign = (tutorId, list) => env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), `tutor_assignments/${tutorId}_s1`),
      { tutorId, subjectId: 's1', ...(list ? { topics: list } : {}) }));
  const upload = (uid, id, extra = {}) => setDoc(doc(as(uid), `content_items/${id}`), {
    subjectId: 's1', category: 'Notes', fileName: 'n.pdf',
    fileUrl: 'https://example.com/n.pdf', storagePath: 'subjects/s1/content/n.pdf',
    isArchived: false, uploadedByTutorId: uid, ...extra,
  });

  it('only the registrar side gives a subject its topics', async () => {
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'subjects/s1'), { topics }));
    await assertSucceeds(updateDoc(doc(as('regasst1'), 'subjects/s1'), { topics: ['Anatomy'] }));
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'askari1', 'tutor1']) {
      await assertFails(updateDoc(doc(as(uid), 'subjects/s1'), { topics }));
    }
    await assertFails(updateDoc(doc(as('registrar1'), 'subjects/s1'), { topics: 'Anatomy' }));
    await assertFails(updateDoc(doc(as('registrar1'), 'subjects/s1'), { topics: Array(51).fill('T') }));
  });

  it('a tutor is given the whole subject or topics from its list', async () => {
    await subjectTopics(topics);
    const db = as('registrar1');
    const set = (id, fields) => setDoc(doc(db, `tutor_assignments/${id}_s1`),
      { tutorId: id, subjectId: 's1', ...fields });
    await assertSucceeds(set('tutor3', { topics: ['Anatomy'] }));
    await assertSucceeds(set('tutor1', { topics: ['Anatomy', 'Physiology'] }));
    await assertSucceeds(set('tutor1', { topics: [] }));
    await assertSucceeds(set('tutor1', {}));
    await assertFails(set('tutor3', { topics: ['Biology'] }));
    await assertFails(set('tutor3', { topics: 'Anatomy' }));
    await assertFails(setDoc(doc(as('principal1'), 'tutor_assignments/tutor3_s1'),
      { tutorId: 'tutor3', subjectId: 's1', topics: ['Anatomy'] }));
  });

  it('a subject with no topics accepts no topic assignment', async () => {
    await assertFails(setDoc(doc(as('registrar1'), 'tutor_assignments/tutor3_s1'),
      { tutorId: 'tutor3', subjectId: 's1', topics: ['Anatomy'] }));
    await assertSucceeds(setDoc(doc(as('registrar1'), 'tutor_assignments/tutor3_s1'),
      { tutorId: 'tutor3', subjectId: 's1' }));
  });

  it('a tutor given the whole subject uploads with any listed topic, or none', async () => {
    await subjectTopics(topics);
    await assertSucceeds(upload('tutor1', 'w1'));
    await assertSucceeds(upload('tutor1', 'w2', { topic: 'Anatomy' }));
    await assertFails(upload('tutor1', 'w3', { topic: 'Biology' }));
    await assertFails(upload('tutor1', 'w4', { topic: 7 }));
  });

  it('two tutors share a subject: each uploads only into their own topics', async () => {
    await subjectTopics(topics);
    await assign('tutor1', ['Physiology']);
    await assign('tutor3', ['Anatomy']);
    await assertSucceeds(upload('tutor1', 'p1', { topic: 'Physiology' }));
    await assertFails(upload('tutor1', 'p2', { topic: 'Anatomy' }));
    await assertFails(upload('tutor1', 'p3'));
    await assertSucceeds(upload('tutor3', 'a1', { topic: 'Anatomy' }));
    await assertFails(upload('tutor3', 'a2', { topic: 'Physiology' }));
    await assertFails(upload('tutor3', 'a3'));
  });

  it('a tutor covering two topics may use either; the registrar uploads under any listed topic', async () => {
    await subjectTopics(topics);
    await assign('tutor1', ['Anatomy', 'Physiology']);
    await assertSucceeds(upload('tutor1', 'b1', { topic: 'Anatomy' }));
    await assertSucceeds(upload('tutor1', 'b2', { topic: 'Physiology' }));
    await assertSucceeds(upload('registrar1', 'b3', { topic: 'Anatomy' }));
    await assertFails(upload('registrar1', 'b4', { topic: 'Biology' }));
  });

  it('a tutor cannot move a file to another topic', async () => {
    await subjectTopics(topics);
    await assign('tutor1', ['Anatomy', 'Physiology']);
    await assertSucceeds(upload('tutor1', 'm1', { topic: 'Anatomy' }));
    await assertFails(updateDoc(doc(as('tutor1'), 'content_items/m1'), { topic: 'Physiology' }));
    await assertSucceeds(updateDoc(doc(as('tutor1'), 'content_items/m1'), { description: 'Week 1' }));
  });
});


describe('Teaching progress: tutors mark topics 0 to 100', () => {
  const topics = ['Anatomy', 'Bones / Joints'];
  const divide = () => env.withSecurityRulesDisabled((ctx) =>
    updateDoc(doc(ctx.firestore(), 'subjects/s1'), { topics }));
  const assign = (tutorId, list) => env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), `tutor_assignments/${tutorId}_s1`),
      { tutorId, subjectId: 's1', topics: list }));
  const mark = (uid, id, percent, extra = {}) =>
    setDoc(doc(as(uid), `topic_progress/${id}`), {
      subjectId: 's1', percent, updatedBy: uid,
      updatedAt: serverTimestamp(), ...extra,
    });

  it('an assigned tutor marks an undivided subject and can change it', async () => {
    await assertSucceeds(mark('tutor1', 's1', 40));
    await assertSucceeds(mark('tutor1', 's1', 100));
    await assertSucceeds(mark('tutor1', 's1', 0));
  });

  it('only 0 to 100 as a whole number', async () => {
    for (const bad of [-1, 101, 50.5, '50']) {
      await assertFails(mark('tutor1', 's1', bad));
    }
  });

  it('others cannot mark progress', async () => {
    for (const uid of ['tutor2', 'tutor3', 'registrar1', 'principal1', 'askari1']) {
      await assertFails(mark(uid, 's1', 10));
    }
    await assertFails(mark('tutor1', 's1', 10, { updatedBy: 'tutor3' }));
    await assertFails(mark('tutor1', 's1', 10, { note: 'x' }));
    await assertFails(mark('tutor1', 'other', 10));
  });

  it('a tutor marks only the topics they cover', async () => {
    await divide();
    await assign('tutor1', ['Anatomy']);
    await assign('tutor3', ['Bones / Joints']);
    await assertSucceeds(mark('tutor1', 's1__Anatomy', 30, { topic: 'Anatomy' }));
    await assertSucceeds(mark('tutor3', 's1__Bones %2F Joints', 60, { topic: 'Bones / Joints' }));
    await assertFails(mark('tutor3', 's1__Anatomy', 90, { topic: 'Anatomy' }));
    await assertFails(mark('tutor1', 's1', 90));
  });

  it('the record must match a listed topic', async () => {
    await divide();
    await assertFails(mark('tutor1', 's1', 10));
    await assertFails(mark('tutor1', 's1__Biology', 10, { topic: 'Biology' }));
    await assertFails(mark('tutor1', 's1__wrong', 10, { topic: 'Anatomy' }));
  });

  it('staff and tutors read progress, signed-out visitors do not, nobody deletes it', async () => {
    await assertSucceeds(mark('tutor1', 's1', 20));
    await assertSucceeds(getDoc(doc(as('tutor1'), 'topic_progress/s1')));
    await assertSucceeds(getDoc(doc(as('registrar1'), 'topic_progress/s1')));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'topic_progress/s1')));
    await assertFails(deleteDoc(doc(as('tutor1'), 'topic_progress/s1')));
  });
});

describe('Discipline inbox: reports wait for the registrar', () => {
  const report = (uid, name, role, extra = {}) => ({
    studentNumber: 'ABC/1', studentName: 'Stu', date: '2026-12-01', offence: 'Late', action: '',
    reportedBy: uid, reportedByName: name, reportedByRole: role,
    createdAt: serverTimestamp(), state: 'pending', outcome: '',
    decidedBy: null, decidedAt: null, ...extra,
  });
  const send = (uid, name, role, extra = {}, id = 'r1') =>
    setDoc(doc(as(uid), `discipline_reports/${id}`), report(uid, name, role, extra));
  const byTutor = () => send('tutor1', 'T', 'tutor');
  const decide = (uid, state, extra = {}) => ({
    state, outcome: 'Noted', decidedBy: uid, decidedAt: serverTimestamp(), ...extra,
  });
  const verify = (uid) => {
    const db = as(uid);
    const batch = writeBatch(db);
    batch.update(doc(db, 'discipline_reports/r1'), decide(uid, 'verified'));
    batch.set(doc(db, 'discipline_cases/r1'), {
      studentNumber: 'ABC/1', date: '2026-12-01', offence: 'Late', action: '', status: 'open',
      visible: true, updatedBy: uid, updatedAt: serverTimestamp(),
    });
    return batch.commit();
  };

  it('staff and tutors report under their own name and role', async () => {
    await assertSucceeds(byTutor());
    await assertSucceeds(send('askari1', 'Askari', 'staffMember', {}, 'r2'));
    await assertSucceeds(send('principal1', 'Principal', 'principal', {}, 'r3'));
    await assertSucceeds(send('bursar1', 'Bursar', 'bursar', {}, 'r4'));
  });

  it('refuses false identities, suspended accounts and self-verified reports', async () => {
    await assertFails(send('tutor1', 'Someone', 'tutor'));
    await assertFails(send('tutor1', 'T', 'principal'));
    await assertFails(send('askari1', 'Askari', 'registrar'));
    await assertFails(send('tutor2', 'S', 'tutor'));
    await assertFails(send('registrar2', 'Suspended', 'registrar'));
    await assertFails(send('tutor1', 'T', 'tutor', { state: 'verified' }));
    await assertFails(send('tutor1', 'T', 'tutor', { reportedBy: 'tutor3' }));
    await assertFails(send('tutor1', 'T', 'tutor', { offence: '' }));
    await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), 'discipline_reports/x'),
      report('x', 'X', 'tutor')));
  });

  it('the Principal and the Deputy read and list all reports, but cannot change or delete them', async () => {
    await assertSucceeds(byTutor());
    for (const uid of ['principal1', 'deputy1']) {
      await assertSucceeds(getDoc(doc(as(uid), 'discipline_reports/r1')));
      await assertSucceeds(getDocs(query(collection(as(uid), 'discipline_reports'), where('state', '==', 'pending'))));
      await assertSucceeds(getDocs(collection(as(uid), 'discipline_reports')));
      await assertFails(updateDoc(doc(as(uid), 'discipline_reports/r1'), decide(uid, 'verified')));
      await assertFails(deleteDoc(doc(as(uid), 'discipline_reports/r1')));
    }
    await assertFails(getDocs(collection(as('director1'), 'discipline_reports')));
    await assertFails(getDocs(collection(as('bursar1'), 'discipline_reports')));
  });

  it('the registrar, the Principal level and the reporter read a report; nobody edits their own', async () => {
    await assertSucceeds(byTutor());
    await assertSucceeds(getDoc(doc(as('registrar1'), 'discipline_reports/r1')));
    await assertSucceeds(getDocs(query(collection(as('tutor1'), 'discipline_reports'),
      where('reportedBy', '==', 'tutor1'))));
    // A Registrar assistant reads the inbox too (Phase 5, batch 4).
    await assertSucceeds(getDoc(doc(as('regasst1'), 'discipline_reports/r1')));
    for (const uid of ['tutor3', 'askari1', 'bursarasst1', 'bursar1', 'director1']) {
      await assertFails(getDoc(doc(as(uid), 'discipline_reports/r1')));
    }
    await assertFails(updateDoc(doc(as('tutor1'), 'discipline_reports/r1'), { offence: 'Other' }));
    await assertFails(deleteDoc(doc(as('registrar1'), 'discipline_reports/r1')));
  });

  it('a pending report creates no case; verifying creates it, once', async () => {
    await assertSucceeds(byTutor());
    await assertFails(updateDoc(doc(as('registrar1'), 'discipline_reports/r1'),
      decide('registrar1', 'verified')));
    await assertSucceeds(verify('registrar1'));
    await assertSucceeds(getDoc(doc(as('principal1'), 'discipline_cases/r1')));
    await assertFails(updateDoc(doc(as('registrar1'), 'discipline_reports/r1'),
      decide('registrar1', 'ignored')));
  });

  it('only the registrar ignores (an assistant may verify, see Phase 5 batch 4), and a message is required', async () => {
    await assertSucceeds(byTutor());
    for (const uid of ['principal1', 'regasst1', 'tutor1']) {
      await assertFails(updateDoc(doc(as(uid), 'discipline_reports/r1'), decide(uid, 'ignored')));
    }
    await assertFails(updateDoc(doc(as('registrar1'), 'discipline_reports/r1'),
      decide('registrar1', 'ignored', { outcome: '' })));
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'discipline_reports/r1'),
      decide('registrar1', 'ignored')));
  });
});

describe('Phase T: Trash and the semester date', () => {
  const stamp = (uid) => ({ deletedBy: uid, deletedAt: serverTimestamp() });
  const item = (uid, kind, originalPath, snapshot, extra = {}) => ({
    kind, label: 'Item', originalPath, snapshot, ...stamp(uid), ...extra,
  });
  // Moves [path] to Trash in one batch, as the app does.
  const trash = (uid, kind, path, snapshot, { id, extra, keep } = {}) => {
    const db = as(uid);
    const batch = writeBatch(db);
    const ref = id ? doc(db, `trash/${id}`) : doc(collection(db, 'trash'));
    batch.set(ref, item(uid, kind, path, snapshot, extra));
    if (!keep) batch.delete(doc(db, path));
    return batch.commit();
  };
  const trashedId = 'item1';
  const restore = (uid, path, data, id = trashedId) => {
    const db = as(uid);
    const batch = writeBatch(db);
    batch.set(doc(db, path), data);
    batch.delete(doc(db, `trash/${id}`));
    return batch.commit();
  };

  it('the registrar trashes a subject, assignment and timetable', async () => {
    await assertSucceeds(trash('registrar1', 'subject', 'subjects/s1', subject));
    await assertSucceeds(trash('registrar1', 'tutor_assignment', 'tutor_assignments/tutor1_s1',
      { tutorId: 'tutor1', subjectId: 's1' }));
    await assertSucceeds(trash('registrar1', 'timetable', 'timetables/tt_draft', { title: 'x' }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      assert.equal((await getDoc(doc(ctx.firestore(), 'subjects/s1'))).exists(), false);
    });
  });

  it('nobody else trashes anything (an assistant may, see the last batch below)', async () => {
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'askari1', 'tutor1']) {
      await assertFails(trash(uid, 'subject', 'subjects/s1', subject));
    }
    await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), 'trash/x'),
      item('registrar1', 'subject', 'subjects/s1', subject)));
  });

  it('an item that leaves the original in place is refused', async () => {
    await assertFails(trash('registrar1', 'subject', 'subjects/s1', subject, { keep: true }));
  });

  it('students and other collections cannot be trashed', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await admitStudent(doc(ctx.firestore(), 'students/st1'), { studentNumber: 'ABC/1', status: 'active' });
    });
    await assertFails(trash('registrar1', 'student', 'students/st1', { studentNumber: 'ABC/1' }));
    await assertFails(trash('registrar1', 'subject', 'students/st1', { studentNumber: 'ABC/1' }));
    await assertFails(trash('registrar1', 'subject', 'staff/registrar1', { name: 'R' }));
    await assertFails(trash('registrar1', 'subject', 'subjects/s1/x/y', subject));
    await assertFails(deleteDoc(doc(as('registrar1'), 'students/st1')));
  });

  it('refuses a false stamp, a wrong path for the kind and extra fields', async () => {
    await assertFails(trash('registrar1', 'subject', 'subjects/s1', subject,
      { extra: { deletedBy: 'principal1' } }));
    await assertFails(trash('registrar1', 'subject', 'subjects/s1', subject,
      { extra: { deletedAt: new Date() } }));
    await assertFails(trash('registrar1', 'timetable', 'subjects/s1', subject));
    await assertFails(trash('registrar1', 'subject', 'subjects/s1', subject,
      { extra: { note: 'extra' } }));
    await assertFails(trash('registrar1', 'subject', 'subjects/s1', 'not a map'));
    await assertFails(trash('registrar1', 'subject', 'subjects/s1', subject,
      { extra: { label: '' } }));
  });

  it('only the registrar reads Trash; nobody edits an item', async () => {
    await assertSucceeds(trash('registrar1', 'subject', 'subjects/s1', subject, { id: trashedId }));
    await assertSucceeds(getDoc(doc(as('registrar1'), `trash/${trashedId}`)));
    await assertSucceeds(getDocs(collection(as('registrar1'), 'trash')));
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'regasst1', 'tutor1']) {
      await assertFails(getDoc(doc(as(uid), `trash/${trashedId}`)));
      await assertFails(getDocs(collection(as(uid), 'trash')));
    }
    await assertFails(updateDoc(doc(as('registrar1'), `trash/${trashedId}`), { label: 'New' }));
  });

  it('restore recreates the original exactly and removes the item', async () => {
    await assertSucceeds(trash('registrar1', 'subject', 'subjects/s1', subject, { id: trashedId }));
    await assertSucceeds(restore('registrar1', 'subjects/s1', subject));
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      assert.deepEqual((await getDoc(doc(db, 'subjects/s1'))).data(), subject);
      assert.equal((await getDoc(doc(db, `trash/${trashedId}`))).exists(), false);
    });
  });

  it('a timetable restores with fresh stamps', async () => {
    await assertSucceeds(trash('registrar1', 'timetable', 'timetables/tt_draft',
      { title: 'x' }, { id: trashedId }));
    const data = {
      ...ttBase('registrar1'), status: 'draft', createdBy: 'registrar1',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: 'registrar1',
    };
    await assertFails(restore('principal1', 'timetables/tt_draft', data));
    await assertSucceeds(restore('registrar1', 'timetables/tt_draft', data));
  });

  it('only the registrar empties Trash', async () => {
    await assertSucceeds(trash('registrar1', 'subject', 'subjects/s1', subject, { id: trashedId }));
    for (const uid of ['principal1', 'deputy1', 'regasst1', 'tutor1']) {
      await assertFails(deleteDoc(doc(as(uid), `trash/${trashedId}`)));
    }
    await assertSucceeds(deleteDoc(doc(as('registrar1'), `trash/${trashedId}`)));
  });

  describe('an ignored discipline report', () => {
    const when = Timestamp.fromDate(new Date('2026-12-01T08:00:00Z'));
    const stored = {
      studentNumber: 'ABC/1', studentName: 'Stu', date: '2026-12-01', offence: 'Late', action: '',
      reportedBy: 'tutor1', reportedByName: 'T', reportedByRole: 'tutor',
      createdAt: when, state: 'pending', outcome: '', decidedBy: null, decidedAt: null,
    };
    const ignored = { ...stored, state: 'ignored', outcome: 'Noted', decidedBy: 'registrar1', decidedAt: when };
    const seed = (data = stored, id = 'r1') => env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `discipline_reports/${id}`), data);
    });
    const moveToTrash = (uid, data, { id = 'discipline_report_r1', path = 'discipline_reports/r1' } = {}) =>
      trash(uid, 'discipline_report', path, data, { id });

    it('goes to Trash in one batch, by the registrar or an assistant', async () => {
      await seed();
      await assertFails(moveToTrash('principal1', ignored));
      await assertFails(moveToTrash('tutor1', ignored));
      await assertSucceeds(moveToTrash('registrar1', ignored));
      await env.withSecurityRulesDisabled(async (ctx) => {
        assert.equal((await getDoc(doc(ctx.firestore(), 'discipline_reports/r1'))).exists(), false);
      });
    });

    it('needs its own item: a fixed id for the report and no stray deletes', async () => {
      await seed();
      await assertFails(moveToTrash('registrar1', ignored, { id: 'other' }));
      await assertFails(deleteDoc(doc(as('registrar1'), 'discipline_reports/r1')));
      await assertFails(deleteDoc(doc(as('tutor1'), 'discipline_reports/r1')));
    });

    it('a verified report is never trashed', async () => {
      await seed({ ...stored, state: 'verified', outcome: 'Noted', decidedBy: 'registrar1', decidedAt: when });
      await assertFails(moveToTrash('registrar1', ignored));
    });

    it('restores to the inbox undecided, and only from its own item', async () => {
      await seed();
      await assertSucceeds(moveToTrash('registrar1', ignored));
      const back = { ...stored };
      await assertFails(restore('tutor1', 'discipline_reports/r1', back, 'discipline_report_r1'));
      await assertFails(restore('registrar1', 'discipline_reports/r1', ignored, 'discipline_report_r1'));
      await assertFails(restore('registrar1', 'discipline_reports/r1',
        { ...back, offence: 'Changed' }, 'discipline_report_r1'));
      await assertFails(restore('registrar1', 'discipline_reports/r2', back, 'discipline_report_r1'));
      await assertSucceeds(restore('registrar1', 'discipline_reports/r1', back, 'discipline_report_r1'));
      await assertSucceeds(getDoc(doc(as('tutor1'), 'discipline_reports/r1')));
    });

    it('cannot be recreated without a Trash item', async () => {
      await assertFails(setDoc(doc(as('registrar1'), 'discipline_reports/r9'), stored));
    });
  });

  describe('the semester end date', () => {
    const set = (uid, data) => setDoc(doc(as(uid), 'settings/semester'), data);
    const edit = (uid, extra = {}) => ({
      endsOn: '2026-12-20', updatedBy: uid, updatedAt: serverTimestamp(), ...extra,
    });

    it('is read and set only by the registrar side', async () => {
      await assertSucceeds(set('registrar1', edit('registrar1')));
      await assertSucceeds(getDoc(doc(as('registrar1'), 'settings/semester')));
      await assertSucceeds(set('regasst1', edit('regasst1')));
      await assertSucceeds(getDoc(doc(as('regasst1'), 'settings/semester')));
      for (const uid of ['principal1', 'deputy1', 'bursar1', 'tutor1']) {
        await assertFails(set(uid, edit(uid)));
        await assertFails(getDoc(doc(as(uid), 'settings/semester')));
      }
    });

    it('takes a YYYY-MM-DD date and nothing else from the app', async () => {
      await assertFails(set('registrar1', edit('registrar1', { endsOn: '20 Dec' })));
      await assertFails(set('registrar1', edit('registrar1', { endsOn: 20261220 })));
      await assertFails(set('registrar1', edit('registrar1', { cleanedFor: '2026-12-20' })));
      await assertFails(set('registrar1', edit('registrar1', { reminderFor: '2026-12-20' })));
      await assertFails(set('registrar1', edit('principal1')));
    });

    it('can be changed, but its markers are the Worker\'s alone', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'settings/semester'), {
          endsOn: '2026-12-20', reminderFor: '2026-12-20', updatedBy: 'registrar1', updatedAt: new Date(),
        });
      });
      await assertSucceeds(updateDoc(doc(as('registrar1'), 'settings/semester'),
        { endsOn: '2027-05-30', updatedBy: 'registrar1', updatedAt: serverTimestamp() }));
      await assertFails(updateDoc(doc(as('registrar1'), 'settings/semester'),
        { reminderFor: null, updatedBy: 'registrar1', updatedAt: serverTimestamp() }));
      await assertFails(deleteDoc(doc(as('registrar1'), 'settings/semester')));
    });
  });

  describe('the semester calendar', () => {
    const set = (uid, data) => setDoc(doc(as(uid), 'settings/semester'), data);
    const stamped = (uid, extra) => ({ updatedBy: uid, updatedAt: serverTimestamp(), ...extra });
    const seedWorkerMarks = () => env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'settings/semester'), {
        startsOn: '2026-08-03', endsOn: '2026-12-18', studentsRolledFor: '2026-08-03',
        cleanedFor: '2026-12-18', updatedBy: 'registrar1', updatedAt: new Date(),
      });
    });

    it('is set by the registrar side alone: not the principal', async () => {
      const dates = { startsOn: '2026-08-03', endsOn: '2026-12-18',
        nextStartsOn: '2027-01-11', nextEndsOn: '2027-05-28' };
      await assertSucceeds(set('registrar1', stamped('registrar1', dates)));
      await assertSucceeds(set('regasst1', stamped('regasst1', dates)));
      for (const uid of ['principal1', 'deputy1', 'bursar1', 'askari1', 'tutor1']) {
        await assertFails(set(uid, stamped(uid, dates)));
        await assertFails(updateDoc(doc(as(uid), 'settings/semester'),
          stamped(uid, { nextStartsOn: '2027-01-12' })));
      }
    });

    it('takes any one of the four dates, each as YYYY-MM-DD', async () => {
      await assertSucceeds(set('registrar1', stamped('registrar1', { nextStartsOn: '2027-01-11' })));
      await assertSucceeds(updateDoc(doc(as('registrar1'), 'settings/semester'),
        stamped('registrar1', { nextEndsOn: '2027-05-28' })));
      for (const field of ['startsOn', 'endsOn', 'nextStartsOn', 'nextEndsOn']) {
        await assertFails(updateDoc(doc(as('registrar1'), 'settings/semester'),
          stamped('registrar1', { [field]: '11 Jan 2027' })));
        await assertFails(updateDoc(doc(as('registrar1'), 'settings/semester'),
          stamped('registrar1', { [field]: 20270111 })));
      }
    });

    it('is not created empty', async () => {
      await assertFails(set('registrar1', stamped('registrar1', {})));
    });

    it('keeps the Worker\'s markers out of the app\'s hands', async () => {
      await seedWorkerMarks();
      for (const field of ['studentsRolledFor', 'cleanedFor', 'reminderFor']) {
        await assertFails(updateDoc(doc(as('registrar1'), 'settings/semester'),
          stamped('registrar1', { [field]: null })));
      }
      await assertSucceeds(updateDoc(doc(as('registrar1'), 'settings/semester'),
        stamped('registrar1', { nextStartsOn: '2027-01-11' })));
    });

    it('can still be edited after the Worker has cleared a date', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'settings/semester'), {
          startsOn: '2027-01-11', endsOn: null, nextStartsOn: null, nextEndsOn: null,
          studentsRolledFor: '2027-01-11', updatedBy: 'registrar1', updatedAt: new Date(),
        });
      });
      await assertSucceeds(updateDoc(doc(as('registrar1'), 'settings/semester'),
        stamped('registrar1', { endsOn: '2027-05-28' })));
    });
  });
});

describe('Phase 2: intakes, admission and sets', () => {
  const stamp = (uid) => ({ updatedBy: uid, updatedAt: serverTimestamp() });
  const newIntake = (extra = {}) => ({
    label: 'JAN27', admissionOpen: true, uhpabVerified: false, sets: {},
    createdBy: 'registrar1', createdAt: serverTimestamp(), ...extra,
  });
  const admit = (extra = {}) => ({
    studentNumber: 'ADM-JULY26-DNE-024', name: 'New', status: 'active',
    intake: 'JULY26', setNumber: 15, ...extra,
  });

  it('only the Registrar (or an assistant, see below) opens an intake, and its ID is its label', async () => {
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'askari1']) {
      await assertFails(setDoc(doc(as(uid), 'intakes/JAN27'), newIntake()));
    }
    await assertSucceeds(setDoc(doc(as('registrar1'), 'intakes/JAN27'), newIntake()));
    await assertFails(setDoc(doc(as('registrar1'), 'intakes/OTHER'), newIntake()));
    await assertFails(setDoc(doc(as('registrar1'), 'intakes/jan27'), newIntake({ label: 'jan27' })));
    await assertFails(setDoc(doc(as('registrar1'), 'intakes/JAN28'),
      newIntake({ label: 'JAN28', admissionOpen: false })));
    await assertFails(setDoc(doc(as('registrar1'), 'intakes/JAN29'),
      newIntake({ label: 'JAN29', uhpabVerified: true })));
  });

  it('the Registrar and assistants read intakes; others do not', async () => {
    for (const uid of ['registrar1', 'regasst1']) {
      await assertSucceeds(getDoc(doc(as(uid), 'intakes/JULY26')));
    }
    for (const uid of ['principal1', 'bursar1', 'askari1', 'tutor1']) {
      await assertFails(getDoc(doc(as(uid), 'intakes/JULY26')));
    }
  });

  it('the Registrar closes and reopens admission; the rest of the staff do not', async () => {
    const r = as('registrar1');
    await assertSucceeds(updateDoc(doc(r, 'intakes/JULY26'), { admissionOpen: false, ...stamp('registrar1') }));
    await assertSucceeds(updateDoc(doc(r, 'intakes/JAN26'), { admissionOpen: true, ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(as('principal1'), 'intakes/JULY26'), { admissionOpen: false, ...stamp('principal1') }));
    await assertFails(updateDoc(doc(r, 'intakes/JULY26'), { label: 'RENAMED', ...stamp('registrar1') }));
    await assertFails(deleteDoc(doc(r, 'intakes/JULY26')));
  });

  it('a verified intake stays closed; verifying closes it', async () => {
    const r = as('registrar1');
    await assertFails(updateDoc(doc(r, 'intakes/JULY25'), { admissionOpen: true, ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, 'intakes/JULY25'), { uhpabVerified: false, ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, 'intakes/JULY26'), { uhpabVerified: true, ...stamp('registrar1') }));
    await assertSucceeds(updateDoc(doc(r, 'intakes/JULY26'),
      { uhpabVerified: true, admissionOpen: false, ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, 'intakes/JULY26'), { admissionOpen: true, ...stamp('registrar1') }));
  });

  it('the Registrar types the set per series; numbers only, in range', async () => {
    const r = as('registrar1');
    await assertSucceeds(updateDoc(doc(r, 'intakes/JULY26'),
      { sets: { certificate: 15, diplomaDirect: 7, diplomaExtension: 3 }, ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, 'intakes/JULY26'), { sets: { certificate: 'x' }, ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, 'intakes/JULY26'), { sets: { certificate: 0 }, ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, 'intakes/JULY26'), { sets: { other: 1 }, ...stamp('registrar1') }));
  });

  it('admission needs an open intake that exists', async () => {
    const r = as('registrar1');
    await assertSucceeds(admitStudent(doc(r, 'students/a1'), withPerson('a1', admit())));
    await assertFails(admitStudent(doc(r, 'students/a2'), withPerson('a2', admit({ intake: 'JAN26' }))));
    await assertFails(admitStudent(doc(r, 'students/a3'), withPerson('a3', admit({ intake: 'JULY25' }))));
    await assertFails(admitStudent(doc(r, 'students/a4'), withPerson('a4', admit({ intake: 'NOPE26' }))));
    const noIntake = admit();
    delete noIntake.intake;
    await assertFails(admitStudent(doc(r, 'students/a5'), noIntake));
  });

  it('closing an intake stops further admission to it', async () => {
    const r = as('registrar1');
    await assertSucceeds(admitStudent(doc(r, 'students/b1'), withPerson('b1', admit())));
    await updateDoc(doc(r, 'intakes/JULY26'), { admissionOpen: false, ...stamp('registrar1') });
    await assertFails(admitStudent(doc(r, 'students/b2'), withPerson('b2', admit({ studentNumber: 'ADM-JULY26-DNE-025' }))));
    await updateDoc(doc(r, 'intakes/JULY26'), { admissionOpen: true, ...stamp('registrar1') });
    await assertSucceeds(admitStudent(doc(r, 'students/b2'), withPerson('b2', admit({ studentNumber: 'ADM-JULY26-DNE-025' }))));
  });

  it('the set and the UHPAB NSIN are validated', async () => {
    const r = as('registrar1');
    await assertSucceeds(admitStudent(doc(r, 'students/c1'), withPerson('c1', admit({ setNumber: 15.5 }))));
    await assertFails(admitStudent(doc(r, 'students/c2'), withPerson('c2', admit({ setNumber: 'fifteen' }))));
    await assertFails(admitStudent(doc(r, 'students/c3'), withPerson('c3', admit({ setNumber: 0 }))));
    await assertFails(admitStudent(doc(r, 'students/c4'), withPerson('c4', admit({ uhpabNsin: 7 }))));
    await assertSucceeds(updateDoc(doc(r, 'students/stu1'), { uhpabNsin: 'N2026/0012' }));
  });

  it('the secretary types the set and NSIN only; others cannot', async () => {
    await assertSucceeds(updateDoc(doc(as('regasst1'), 'students/stu1'), { setNumber: 16 }));
    await assertSucceeds(updateDoc(doc(as('regasst1'), 'students/stu1'), { uhpabNsin: 'N2026/0012' }));
    await assertFails(updateDoc(doc(as('regasst1'), 'students/stu1'), { setNumber: 'x' }));
    await assertFails(updateDoc(doc(as('regasst1'), 'students/stu1'), { name: 'Other' }));
    await assertFails(updateDoc(doc(as('regasst1'), 'students/stu1'), { setNumber: 17, status: 'suspended', name: 'Other' }));
    await assertFails(updateDoc(doc(as('regasst2'), 'students/stu1'), { setNumber: 16 }));
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'askari1', 'tutor1']) {
      await assertFails(updateDoc(doc(as(uid), 'students/stu1'), { setNumber: 16 }));
    }
  });
});

describe('Phase 3: UHPAB sittings and registration', () => {
  const key = 'ADM-JULY26-DNE-024';
  const person = 'pers1';
  const semesterKey = '2026-07-06';
  const sittingPath = (id) => `uhpab_attempts/${person}/sittings/${id}`;
  const regPath = (semester = semesterKey) => `uhpab_registration/${key}/semesters/${semester}`;
  const stamp = (uid) => ({ updatedBy: uid, updatedAt: serverTimestamp() });
  const sitting = (extra = {}, uid = 'registrar1') => ({
    personId: person, studentNumber: key, subjectId: 'anatomy', subjectName: 'Anatomy',
    year: 1, semester: 1, sitting: 1, sittingYear: 1, sittingSemester: 1,
    outcome: 'fail', mark: 45, attempt: 1, ...stamp(uid), ...extra,
  });
  const missed = (extra = {}) => {
    const { mark, attempt, ...rest } = sitting({ outcome: 'missed' });
    return { ...rest, ...extra };
  };
  const registration = (extra = {}, uid = 'registrar1') => ({
    studentNumber: key, semesterKey, sittingYear: 2, sittingSemester: 1,
    papers: { anatomy: { subjectName: 'Anatomy', year: 1, semester: 1, retake: true } },
    ...stamp(uid), ...extra,
  });

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `students/${person}`), { personId: person, studentNumber: key, name: 'Stu', status: 'active' });
      await setDoc(doc(db, sittingPath('anatomy_1')), {
        personId: person, studentNumber: key, subjectId: 'anatomy', subjectName: 'Anatomy',
        year: 1, semester: 1, sitting: 1, sittingYear: 1, sittingSemester: 1,
        outcome: 'fail', mark: 45, attempt: 1, updatedBy: 'registrar1', updatedAt: new Date(),
      });
      await setDoc(doc(db, sittingPath('physio_1')), {
        personId: person, studentNumber: key, subjectId: 'physio', subjectName: 'Physiology',
        year: 1, semester: 1, sitting: 1, sittingYear: 1, sittingSemester: 1,
        outcome: 'missed', updatedBy: 'registrar1', updatedAt: new Date(),
      });
      await setDoc(doc(db, regPath()), {
        studentNumber: key, semesterKey, sittingYear: 1, sittingSemester: 1, papers: {},
        updatedBy: 'registrar1', updatedAt: new Date(),
      });
    });
  });

  it('the Registrar records a fail, a pass and a missed paper', async () => {
    const r = as('registrar1');
    await assertSucceeds(setDoc(doc(r, sittingPath('anatomy_2')),
      sitting({ sitting: 2, attempt: 2, outcome: 'pass', mark: 62 })));
    await assertSucceeds(setDoc(doc(r, sittingPath('nursing_3')),
      sitting({ subjectId: 'nursing', subjectName: 'Nursing', sitting: 3, attempt: 1 })));
    await assertSucceeds(setDoc(doc(r, sittingPath('chem_1')),
      missed({ subjectId: 'chem', subjectName: 'Chemistry' })));
    // Subject IDs may hold underscores.
    await assertSucceeds(setDoc(doc(r, sittingPath('nursing_y1_s1_anatomy_1')),
      sitting({ subjectId: 'nursing_y1_s1_anatomy' })));
  });

  it('nobody but the Registrar writes the ledger', async () => {
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'regasst2', 'askari1', 'tutor1', 'registrar2']) {
      await assertFails(setDoc(doc(as(uid), sittingPath('anatomy_2')),
        sitting({ sitting: 2, attempt: 2 }, uid)));
    }
    await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), sittingPath('anatomy_2')),
      sitting({ sitting: 2, attempt: 2 })));
  });

  it('the outcome must agree with the mark and the attempt', async () => {
    const r = as('registrar1');
    await assertFails(setDoc(doc(r, sittingPath('a_2')),
      sitting({ subjectId: 'a', sitting: 2, outcome: 'pass', mark: 49.5 })));
    await assertFails(setDoc(doc(r, sittingPath('a_2')),
      sitting({ subjectId: 'a', sitting: 2, outcome: 'fail', mark: 50 })));
    await assertSucceeds(setDoc(doc(r, sittingPath('a_2')),
      sitting({ subjectId: 'a', sitting: 2, outcome: 'pass', mark: 50 })));
    await assertFails(setDoc(doc(r, sittingPath('b_1')),
      sitting({ subjectId: 'b', mark: 101 })));
    await assertFails(setDoc(doc(r, sittingPath('b_1')),
      sitting({ subjectId: 'b', mark: -1 })));
    await assertFails(setDoc(doc(r, sittingPath('b_1')),
      sitting({ subjectId: 'b', attempt: 0 })));
    await assertFails(setDoc(doc(r, sittingPath('b_1')),
      sitting({ subjectId: 'b', attempt: 1.5 })));
    await assertFails(setDoc(doc(r, sittingPath('b_1')),
      sitting({ subjectId: 'b', outcome: 'maybe' })));
  });

  it('a pass or fail needs a mark and an attempt; a missed paper has neither', async () => {
    const r = as('registrar1');
    const { mark, ...noMark } = sitting({ subjectId: 'c' });
    const { attempt, ...noAttempt } = sitting({ subjectId: 'c' });
    await assertFails(setDoc(doc(r, sittingPath('c_1')), noMark));
    await assertFails(setDoc(doc(r, sittingPath('c_1')), noAttempt));
    await assertFails(setDoc(doc(r, sittingPath('c_1')), missed({ subjectId: 'c', mark: 40 })));
    await assertFails(setDoc(doc(r, sittingPath('c_1')), missed({ subjectId: 'c', attempt: 1 })));
    await assertSucceeds(setDoc(doc(r, sittingPath('c_1')), missed({ subjectId: 'c' })));
  });

  it('the ID is the subject and the sitting; the fields are checked', async () => {
    const r = as('registrar1');
    await assertFails(setDoc(doc(r, sittingPath('anatomy_9')), sitting({ sitting: 2 })));
    await assertFails(setDoc(doc(r, sittingPath('other_2')), sitting({ sitting: 2 })));
    await assertFails(setDoc(doc(r, sittingPath('anatomy_0')), sitting({ sitting: 0 })));
    await assertFails(setDoc(doc(r, sittingPath('anatomy_2')),
      sitting({ sitting: 2, extra: 'x' })));
    await assertFails(setDoc(doc(r, sittingPath('anatomy_2')),
      sitting({ sitting: 2, year: '1' })));
    await assertFails(setDoc(doc(r, sittingPath('anatomy_2')),
      sitting({ sitting: 2, sittingSemester: 0 })));
    await assertFails(setDoc(doc(r, sittingPath('anatomy_2')),
      sitting({ sitting: 2, studentNumber: 7 })));
    await assertFails(setDoc(doc(r, sittingPath('anatomy_2')),
      sitting({ sitting: 2, updatedBy: 'someoneelse' })));
    await assertFails(setDoc(doc(r, sittingPath('anatomy_2')),
      sitting({ sitting: 2, updatedAt: new Date() })));
  });

  it('the ledger and the draft mark are saved together', async () => {
    const r = as('registrar1');
    const batch = writeBatch(r);
    batch.set(doc(r, sittingPath('anatomy_2')),
      sitting({ sitting: 2, attempt: 2, outcome: 'pass', mark: 62 }));
    batch.set(doc(r, `uhpab_results/${key}`), {
      studentNumber: key,
      units: { anatomy: { subjectName: 'Anatomy', year: 1, semester: 1, mark: 62, published: false } },
      ...stamp('registrar1'),
    }, { mergeFields: ['studentNumber', new FieldPath('units', 'anatomy'), 'updatedBy', 'updatedAt'] });
    await assertSucceeds(batch.commit());
  });

  it('the Registrar, assistants and Principal read the ledger; others do not', async () => {
    for (const uid of ['registrar1', 'regasst1', 'principal1', 'deputy1']) {
      await assertSucceeds(getDoc(doc(as(uid), sittingPath('anatomy_1'))));
      await assertSucceeds(getDocs(collection(as(uid), `uhpab_attempts/${person}/sittings`)));
    }
    for (const uid of ['bursar1', 'askari1', 'tutor1', 'regasst2']) {
      await assertFails(getDoc(doc(as(uid), sittingPath('anatomy_1'))));
    }
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), sittingPath('anatomy_1'))));
  });

  it('the Registrar corrects a mark; the paper and the attempt stay', async () => {
    const r = as('registrar1');
    await assertSucceeds(updateDoc(doc(r, sittingPath('anatomy_1')),
      { outcome: 'pass', mark: 52, ...stamp('registrar1') }));
    await assertSucceeds(updateDoc(doc(r, sittingPath('anatomy_1')),
      { outcome: 'fail', mark: 31, ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, sittingPath('anatomy_1')),
      { outcome: 'pass', mark: 40, ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, sittingPath('anatomy_1')),
      { attempt: 2, ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, sittingPath('anatomy_1')),
      { subjectId: 'physio', ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, sittingPath('anatomy_1')),
      { sitting: 2, ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, sittingPath('anatomy_1')),
      { outcome: 'missed', ...stamp('registrar1') }));
  });

  it('a missed entry cannot be turned into a result; only the Registrar or an auto-verified assistant corrects', async () => {
    await assertFails(updateDoc(doc(as('registrar1'), sittingPath('physio_1')),
      { outcome: 'fail', mark: 20, attempt: 1, ...stamp('registrar1') }));
    for (const uid of ['principal1', 'bursar1', 'askari1']) {
      await assertFails(updateDoc(doc(as(uid), sittingPath('anatomy_1')),
        { mark: 48, ...stamp(uid) }));
    }
  });

  it('nobody deletes a sitting', async () => {
    for (const uid of ['registrar1', 'principal1', 'regasst1']) {
      await assertFails(deleteDoc(doc(as(uid), sittingPath('anatomy_1'))));
    }
  });

  it('the Registrar saves a registration, whole and well formed', async () => {
    const path = regPath();
    await assertSucceeds(setDoc(doc(as('registrar1'), path), registration()));
    await assertSucceeds(setDoc(doc(as('registrar1'), path), registration({ papers: {} })));
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'regasst2', 'askari1', 'tutor1']) {
      await assertFails(setDoc(doc(as(uid), path), registration({}, uid)));
    }
    await assertFails(setDoc(doc(as('registrar1'), path), registration({ papers: [] })));
    await assertFails(setDoc(doc(as('registrar1'), path), registration({ sittingYear: '2' })));
    await assertFails(setDoc(doc(as('registrar1'), path), registration({ sittingSemester: 0 })));
    await assertFails(setDoc(doc(as('registrar1'), path), registration({ extra: 1 })));
    await assertFails(setDoc(doc(as('registrar1'), path), registration({ updatedBy: 'x' })));
  });

  const autoVerify = async (data) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'settings/autoVerify'), data);
    });
  };

  it('an assistant saves a registration only while Auto-verify is on', async () => {
    const path = regPath();
    // No switch stored means on.
    await assertSucceeds(setDoc(doc(as('regasst1'), path), registration({}, 'regasst1')));
    await autoVerify({ registrar: false });
    await assertFails(setDoc(doc(as('regasst1'), path), registration({}, 'regasst1')));
    // The Registrar is not held back, and the Bursar's switch is not theirs.
    await assertSucceeds(setDoc(doc(as('registrar1'), path), registration()));
    await autoVerify({ registrar: true, bursar: false });
    await assertSucceeds(setDoc(doc(as('regasst1'), path), registration({}, 'regasst1')));
  });

  it('an assistant records a sitting only while Auto-verify is on', async () => {
    const entry = (n) => sitting({ sitting: n, attempt: n }, 'regasst1');
    await assertSucceeds(setDoc(doc(as('regasst1'), sittingPath('anatomy_2')), entry(2)));
    await autoVerify({ registrar: false });
    await assertFails(setDoc(doc(as('regasst1'), sittingPath('anatomy_3')), entry(3)));
    await assertFails(updateDoc(doc(as('regasst1'), sittingPath('anatomy_1')),
      { mark: 48, ...stamp('regasst1') }));
    await assertSucceeds(setDoc(doc(as('registrar1'), sittingPath('anatomy_3')),
      sitting({ sitting: 3, attempt: 3 })));
  });

  it('an assistant records a publish only while Auto-verify is on', async () => {
    const record = {
      semesterKey: '2026-07-06', verified: true, headline: 'x', students: 1, pushbacks: 0,
      terminations: 0, completed: 0, retakeStudents: 0, retakePapers: 0, missedPapers: 0,
      publishedBy: 'regasst1', publishedAt: serverTimestamp(),
    };
    await autoVerify({ registrar: false });
    await assertFails(setDoc(doc(as('regasst1'), 'uhpab_publishes/p-off'), record));
    await autoVerify({ registrar: true });
    await assertSucceeds(setDoc(doc(as('regasst1'), 'uhpab_publishes/p-on'), record));
    await assertFails(updateDoc(doc(as('regasst1'), 'uhpab_publishes/p-on'), { students: 2 }));
  });

  it('the queue accepts a proposal of each new kind from an assistant', async () => {
    for (const type of ['uhpab.sittingSave', 'uhpab.sittingCorrect', 'uhpab.registrationSave']) {
      await assertSucceeds(setDoc(doc(as('regasst1'), `pending_actions/${type.replace('.', '-')}`), {
        senior: 'registrar', type, target: 'uhpab_attempts', summary: 'UHPAB sitting: Anatomy',
        payload: { personId: 'pers1', studentNumber: key, attempt: { subjectId: 'anatomy' } },
        requestedBy: 'regasst1', requestedByName: 'RegAsst',
        status: 'pending', reason: '', createdAt: serverTimestamp(),
        decidedBy: null, decidedAt: null,
      }));
    }
  });

  it('the Registrar, assistants and Principal read a registration; none is deleted', async () => {
    const path = regPath();
    for (const uid of ['registrar1', 'regasst1', 'principal1', 'deputy1']) {
      await assertSucceeds(getDoc(doc(as(uid), path)));
    }
    for (const uid of ['bursar1', 'askari1', 'tutor1']) {
      await assertFails(getDoc(doc(as(uid), path)));
    }
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), path)));
    await assertFails(deleteDoc(doc(as('registrar1'), path)));
  });

  it('an entry belongs to the person whose ledger it is in, and the person must exist', async () => {
    const r = as('registrar1');
    await assertFails(setDoc(doc(r, sittingPath('anatomy_2')),
      sitting({ sitting: 2, attempt: 2, personId: 'someoneelse' })));
    const { personId, ...noPerson } = sitting({ sitting: 2, attempt: 2 });
    await assertFails(setDoc(doc(r, sittingPath('anatomy_2')), noPerson));
    await assertFails(setDoc(doc(r, 'uhpab_attempts/ghost/sittings/anatomy_1'),
      sitting({ personId: 'ghost' })));
  });

  it('a registration names its semester, and each semester is kept', async () => {
    const r = as('registrar1');
    await assertSucceeds(setDoc(doc(r, regPath('2027-01-11')),
      registration({ semesterKey: '2027-01-11' })));
    // The earlier semester is still there.
    await assertSucceeds(getDoc(doc(r, regPath())));
    await assertFails(setDoc(doc(r, regPath('2027-01-11')), registration()));
    await assertFails(setDoc(doc(r, regPath('january')), registration({ semesterKey: 'january' })));
    const { semesterKey: _drop, ...noKey } = registration();
    await assertFails(setDoc(doc(r, regPath()), noKey));
  });
});

describe('Phase 3b: the person link', () => {
  const r = () => as('registrar1');
  const admit = (extra = {}) => ({
    studentNumber: 'ADM-JULY26-DNE-024', name: 'New', status: 'active',
    intake: 'JULY26', ...extra,
  });

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'intakes/JULY26'), { label: 'JULY26', admissionOpen: true, uhpabVerified: false, sets: {} });
      await setDoc(doc(db, 'students/p1'), { personId: 'p1', studentNumber: 'ADM-JULY25-DNE-001', name: 'Old', status: 'archived', intake: 'JULY26' });
      await setDoc(doc(db, 'students/p2'), { personId: 'p1', studentNumber: 'ADM-JAN26-DNE-005', name: 'Old', status: 'active', intake: 'JULY26' });
    });
  });

  it('a new person\'s ID is the ID of their first record', async () => {
    await assertSucceeds(admitStudent(doc(r(), 'students/n1'), admit({ personId: 'n1' })));
    await assertFails(admitStudent(doc(r(), 'students/n2'), admit({ personId: 'n1x' })));
    await assertFails(admitStudent(doc(r(), 'students/n3'), admit()));
    await assertFails(admitStudent(doc(r(), 'students/n4'), admit({ personId: 7 })));
  });

  it('a returning person gets a new record under the same ID', async () => {
    await assertSucceeds(admitStudent(doc(r(), 'students/n5'), admit({ personId: 'p1' })));
  });

  it('a link must point at a person\'s first record', async () => {
    // Nobody has this ID.
    await assertFails(admitStudent(doc(r(), 'students/n6'), admit({ personId: 'nobody' })));
    // p2 is a later record of person p1, not the first one.
    await assertFails(admitStudent(doc(r(), 'students/n7'), admit({ personId: 'p2' })));
  });

  it('only the Registrar (or an assistant, see below) admits, and the person never changes', async () => {
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'tutor1']) {
      await assertFails(admitStudent(doc(as(uid), 'students/n8'), admit({ personId: 'n8' })));
    }
    await assertFails(updateDoc(doc(r(), 'students/p2'), { personId: 'p2' }));
    await assertFails(updateDoc(doc(as('regasst1'), 'students/p2'), { personId: 'p2' }));
    await assertSucceeds(updateDoc(doc(r(), 'students/p2'), { name: 'Renamed' }));
  });
});

describe('Phase 4: publishing results', () => {
  const key = 'ADM-JULY26-DNE-024';
  const person = 'pers1';
  const semesterKey = '2026-07-06';
  const sittingPath = (id) => `uhpab_attempts/${person}/sittings/${id}`;
  const stamp = (uid) => ({ updatedBy: uid, updatedAt: serverTimestamp() });
  const entry = (extra = {}, uid = 'registrar1') => ({
    personId: person, studentNumber: key, subjectId: 'anatomy', subjectName: 'Anatomy',
    year: 1, semester: 1, sitting: 1, sittingYear: 1, sittingSemester: 1,
    outcome: 'fail', mark: 45, attempt: 1, ...stamp(uid), ...extra,
  });
  const seeded = (extra = {}) => ({
    personId: person, studentNumber: key, subjectId: 'anatomy', subjectName: 'Anatomy',
    year: 1, semester: 1, sitting: 1, sittingYear: 1, sittingSemester: 1,
    outcome: 'fail', mark: 45, attempt: 1, updatedBy: 'registrar1', updatedAt: new Date(), ...extra,
  });
  const logEntry = (extra = {}, uid = 'registrar1') => ({
    kind: 'pushback', personId: person, studentNumber: key, studentName: 'Stu',
    semesterKey, reason: '3 papers failed or missed in the semester.',
    createdBy: uid, createdAt: serverTimestamp(), ...extra,
  });
  const publishRecord = (extra = {}, uid = 'registrar1') => ({
    semesterKey, verified: true, headline: '1 pushback, 3 retakes', students: 12,
    pushbacks: 1, terminations: 0, completed: 0, retakeStudents: 0,
    retakePapers: 3, missedPapers: 2, publishedBy: uid, publishedAt: serverTimestamp(), ...extra,
  });
  const switches = async (data) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'settings/autoVerify'), data);
    });
  };

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `students/${person}`), { personId: person, studentNumber: key, name: 'Stu', status: 'active' });
      await setDoc(doc(db, sittingPath('anatomy_1')), seeded());
      await setDoc(doc(db, sittingPath('physio_1')), seeded({ subjectId: 'physio', subjectName: 'Physiology', outcome: 'pass', mark: 70, published: true }));
    });
  });

  it('only the Registrar side publishes an entry, once, and never takes it back', async () => {
    const publish = (uid, id = 'anatomy_1') =>
      updateDoc(doc(as(uid), sittingPath(id)), { published: true, ...stamp(uid) });
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'askari1', 'tutor1']) {
      await assertFails(publish(uid));
    }
    await assertFails(updateDoc(doc(as('registrar2'), sittingPath('anatomy_1')),
      { published: true, ...stamp('registrar2') }));
    await assertSucceeds(publish('registrar1'));
    // Not twice, and not back.
    await assertFails(publish('registrar1'));
    await assertFails(updateDoc(doc(as('registrar1'), sittingPath('physio_1')),
      { published: false, ...stamp('registrar1') }));
  });

  it('an assistant publishes an entry only while Auto-verify is on', async () => {
    const publish = () => updateDoc(doc(as('regasst1'), sittingPath('anatomy_1')),
      { published: true, ...stamp('regasst1') });
    await switches({ registrar: false });
    await assertFails(publish());
    await switches({ registrar: true });
    await assertSucceeds(publish());
  });

  it('publishing changes nothing else about the entry', async () => {
    const r = as('registrar1');
    await assertFails(updateDoc(doc(r, sittingPath('anatomy_1')),
      { published: true, mark: 80, outcome: 'pass', ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, sittingPath('anatomy_1')),
      { published: true, attempt: 2, ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, sittingPath('anatomy_1')),
      { published: 'yes', ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, sittingPath('anatomy_1')),
      { published: true, updatedBy: 'x', updatedAt: serverTimestamp() }));
  });

  it('a missed paper is created already published, by the Registrar only', async () => {
    const { mark, attempt, ...base } = entry({ subjectId: 'chem', subjectName: 'Chemistry', outcome: 'missed' });
    await assertSucceeds(setDoc(doc(as('registrar1'), sittingPath('chem_1')), { ...base, published: true }));
    await assertFails(setDoc(doc(as('regasst1'), sittingPath('chem_1')),
      { ...base, published: true, updatedBy: 'regasst1' }));
    // An assistant may still create an unpublished entry (Auto-verify on).
    await assertSucceeds(setDoc(doc(as('regasst1'), sittingPath('bio_1')),
      entry({ subjectId: 'bio', subjectName: 'Biology' }, 'regasst1')));
    await assertSucceeds(setDoc(doc(as('regasst1'), sittingPath('zoo_1')),
      entry({ subjectId: 'zoo', subjectName: 'Zoology', published: false }, 'regasst1')));
  });

  it('an entry is never created corrected', async () => {
    await assertFails(setDoc(doc(as('registrar1'), sittingPath('chem_1')),
      entry({ subjectId: 'chem', corrected: true })));
    await assertFails(setDoc(doc(as('registrar1'), sittingPath('chem_1')),
      entry({ subjectId: 'chem', published: 'yes' })));
  });

  it('correcting a published mark must say so, and the flag stays', async () => {
    const r = as('registrar1');
    // Unpublished: as before, with no flag.
    await assertSucceeds(updateDoc(doc(r, sittingPath('anatomy_1')),
      { outcome: 'pass', mark: 55, ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, sittingPath('anatomy_1')),
      { mark: 60, corrected: true, ...stamp('registrar1') }));
    // Published: flagged, or refused.
    await assertFails(updateDoc(doc(r, sittingPath('physio_1')),
      { mark: 75, ...stamp('registrar1') }));
    await assertFails(updateDoc(doc(r, sittingPath('physio_1')),
      { mark: 75, corrected: false, ...stamp('registrar1') }));
    await assertSucceeds(updateDoc(doc(r, sittingPath('physio_1')),
      { mark: 75, corrected: true, ...stamp('registrar1') }));
    // Once flagged it stays flagged.
    await assertFails(updateDoc(doc(r, sittingPath('physio_1')),
      { mark: 76, corrected: false, ...stamp('registrar1') }));
    // Leaving the flag alone keeps it; the flag cannot be cleared.
    await assertSucceeds(updateDoc(doc(r, sittingPath('physio_1')),
      { mark: 76, ...stamp('registrar1') }));
    await assertSucceeds(updateDoc(doc(r, sittingPath('physio_1')),
      { mark: 77, corrected: true, ...stamp('registrar1') }));
    // A correction cannot also publish.
    await assertFails(updateDoc(doc(r, sittingPath('anatomy_1')),
      { mark: 52, published: true, ...stamp('registrar1') }));
  });

  it('an assistant corrects an unpublished mark but must flag a published one', async () => {
    await assertSucceeds(updateDoc(doc(as('regasst1'), sittingPath('anatomy_1')),
      { mark: 48, ...stamp('regasst1') }));
    await assertFails(updateDoc(doc(as('regasst1'), sittingPath('physio_1')),
      { mark: 71, ...stamp('regasst1') }));
    await assertSucceeds(updateDoc(doc(as('regasst1'), sittingPath('physio_1')),
      { mark: 71, corrected: true, ...stamp('regasst1') }));
  });

  it('the Registrar side writes the log; nobody edits or deletes it', async () => {
    await assertSucceeds(setDoc(doc(as('registrar1'), 'lifecycle_log/l1'), logEntry()));
    for (const kind of ['missed', 'pushback', 'termination', 'completed', 'retake']) {
      await assertSucceeds(setDoc(doc(as('registrar1'), `lifecycle_log/k-${kind}`), logEntry({ kind })));
    }
    await assertSucceeds(setDoc(doc(as('regasst1'), 'lifecycle_log/a1'), logEntry({}, 'regasst1')));
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'askari1', 'tutor1', 'registrar2']) {
      await assertFails(setDoc(doc(as(uid), 'lifecycle_log/l2'), logEntry({}, uid)));
    }
    await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), 'lifecycle_log/l2'), logEntry()));
    await assertFails(updateDoc(doc(as('registrar1'), 'lifecycle_log/l1'), { reason: 'changed' }));
    await assertFails(deleteDoc(doc(as('registrar1'), 'lifecycle_log/l1')));
  });

  it('a log entry is well formed and signed by its writer', async () => {
    const r = as('registrar1');
    await assertFails(setDoc(doc(r, 'lifecycle_log/l3'), logEntry({ kind: 'expelled' })));
    await assertFails(setDoc(doc(r, 'lifecycle_log/l3'), logEntry({ reason: '' })));
    await assertFails(setDoc(doc(r, 'lifecycle_log/l3'), logEntry({ reason: 'x'.repeat(501) })));
    await assertFails(setDoc(doc(r, 'lifecycle_log/l3'), logEntry({ semesterKey: 'July' })));
    await assertFails(setDoc(doc(r, 'lifecycle_log/l3'), logEntry({ studentNumber: 'ab' })));
    await assertFails(setDoc(doc(r, 'lifecycle_log/l3'), logEntry({ extra: 1 })));
    await assertFails(setDoc(doc(r, 'lifecycle_log/l3'), logEntry({ createdBy: 'someoneelse' })));
    await assertFails(setDoc(doc(r, 'lifecycle_log/l3'), logEntry({ createdAt: new Date() })));
    const { reason, ...noReason } = logEntry();
    await assertFails(setDoc(doc(r, 'lifecycle_log/l3'), noReason));
  });

  it('the Registrar, assistants and Principal read the log; others do not', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'lifecycle_log/l1'), { kind: 'pushback', semesterKey });
    });
    for (const uid of ['registrar1', 'regasst1', 'principal1', 'deputy1']) {
      await assertSucceeds(getDoc(doc(as(uid), 'lifecycle_log/l1')));
    }
    for (const uid of ['bursar1', 'askari1', 'tutor1', 'regasst2']) {
      await assertFails(getDoc(doc(as(uid), 'lifecycle_log/l1')));
    }
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'lifecycle_log/l1')));
  });

  it('the Registrar side records a publish, once, with the marks verified', async () => {
    await assertSucceeds(setDoc(doc(as('registrar1'), 'uhpab_publishes/p1'), publishRecord()));
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'askari1', 'tutor1']) {
      await assertFails(setDoc(doc(as(uid), 'uhpab_publishes/p2'), publishRecord({}, uid)));
    }
    const r = as('registrar1');
    await assertFails(setDoc(doc(r, 'uhpab_publishes/p2'), publishRecord({ verified: false })));
    await assertFails(setDoc(doc(r, 'uhpab_publishes/p2'), publishRecord({ semesterKey: 'July' })));
    await assertFails(setDoc(doc(r, 'uhpab_publishes/p2'), publishRecord({ pushbacks: -1 })));
    await assertFails(setDoc(doc(r, 'uhpab_publishes/p2'), publishRecord({ students: '12' })));
    await assertFails(setDoc(doc(r, 'uhpab_publishes/p2'), publishRecord({ headline: '' })));
    await assertFails(setDoc(doc(r, 'uhpab_publishes/p2'), publishRecord({ publishedBy: 'x' })));
    await assertFails(setDoc(doc(r, 'uhpab_publishes/p2'), publishRecord({ publishedAt: new Date() })));
    await assertFails(setDoc(doc(r, 'uhpab_publishes/p2'), publishRecord({ extra: 1 })));
    await assertFails(updateDoc(doc(r, 'uhpab_publishes/p1'), { students: 99 }));
    await assertFails(deleteDoc(doc(r, 'uhpab_publishes/p1')));
    for (const uid of ['registrar1', 'regasst1', 'principal1']) {
      await assertSucceeds(getDoc(doc(as(uid), 'uhpab_publishes/p1')));
    }
    await assertFails(getDoc(doc(as('tutor1'), 'uhpab_publishes/p1')));
  });

  it('one student is published and changed in a single batch', async () => {
    const r = as('registrar1');
    const batch = writeBatch(r);
    // The missed paper, the published entry, the draft mark made visible, the
    // status change and its log.
    const { mark, attempt, ...missed } = entry({ subjectId: 'chem', subjectName: 'Chemistry', outcome: 'missed' });
    batch.set(doc(r, sittingPath('chem_1')), { ...missed, published: true });
    batch.update(doc(r, sittingPath('anatomy_1')), { published: true, ...stamp('registrar1') });
    batch.set(doc(r, `uhpab_results/${key}`), {
      studentNumber: key,
      units: { anatomy: { published: true } },
      publishedUnits: arrayUnion('anatomy'),
      ...stamp('registrar1'),
    }, { mergeFields: ['studentNumber', new FieldPath('units', 'anatomy', 'published'), 'publishedUnits', 'updatedBy', 'updatedAt'] });
    batch.update(doc(r, `students/${person}`), { status: 'pushedBack' });
    batch.set(doc(r, 'lifecycle_log/b1'), logEntry());
    batch.set(doc(r, 'lifecycle_log/b2'), logEntry({ kind: 'missed', reason: 'Chemistry has no result.' }));
    await assertSucceeds(batch.commit());
  });

  it('an assistant does the status change and its log only while Auto-verify is on', async () => {
    const a = as('regasst1');
    const change = () => {
      const batch = writeBatch(a);
      batch.update(doc(a, `students/${person}`), { status: 'pushedBack' });
      batch.set(doc(a, 'lifecycle_log/b1'), logEntry({}, 'regasst1'));
      return batch.commit();
    };
    await switches({ registrar: false });
    await assertFails(change());
    await switches({ registrar: true });
    // A status change on its own is allowed (see Phase 5, batch 4), but not
    // with anything else changed beside it.
    await assertFails(updateDoc(doc(a, `students/${person}`), { status: 'suspended', name: 'Other' }));
    await assertSucceeds(change());
  });
});

describe('Phase 5: re-entry and the movement history', () => {
  const r = () => as('registrar1');
  const person = 'pers1';
  const movePath = (id) => `student_movements/${person}/events/${id}`;
  const move = (extra = {}, uid = 'registrar1') => ({
    kind: 'pushback', personId: person, studentName: 'Stu',
    fromNumber: 'ADM-JULY26-CN-009', toNumber: 'ADM-JAN27-CN-004',
    fromSet: 15, toSet: 15.5, toYear: 1, toSemester: 1,
    reason: '3 papers failed or missed in the semester.',
    createdBy: uid, createdAt: serverTimestamp(), ...extra,
  });
  const reentry = (extra = {}) => ({
    personId: person, reentryOf: person, studentNumber: 'ADM-JAN27-CN-004',
    name: 'Stu', status: 'active', intake: 'JAN27', setNumber: 15.5,
    programType: 'certificateNursing', year: 1, semester: 1, ...extra,
  });

  const OLD_NUMBER = 'ADM-JULY26-CN-009';
  const NEW_NUMBER = 'ADM-JAN27-CN-004';
  const closing = (extra = {}) => ({ status: 'archived', movedTo: NEW_NUMBER, ...extra });
  // A re-entry is one batch: the new record, and the old one closed.
  const reenterBatch = async (db, newId, newDoc, close = closing(), oldId = person, extraWrites = () => {}) => {
    const batch = writeBatch(db);
    batch.set(doc(db, `students/${newId}`), newDoc);
    if (typeof newDoc.studentNumber === 'string') {
      batch.set(doc(db, `student_numbers/${numberKey(newDoc.studentNumber)}`),
        { studentNumber: newDoc.studentNumber, studentId: newId });
    }
    // The closed record names the new one, unless a test says otherwise.
    if (close) batch.update(doc(db, `students/${oldId}`), { movedToId: newId, ...close });
    extraWrites(batch, db);
    return batch.commit();
  };

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      // The new intake is closed: a re-entry may still join it.
      await setDoc(doc(db, 'intakes/JAN27'), { label: 'JAN27', admissionOpen: false, uhpabVerified: true, sets: { certificate: 16 } });
      await setDoc(doc(db, `students/${person}`), { personId: person, studentNumber: OLD_NUMBER, name: 'Stu', programType: 'certificateNursing', status: 'pushedBack', intake: 'JULY26', setNumber: 15 });
      await setDoc(doc(db, 'students/other'), { personId: 'other', studentNumber: 'ADM-JULY26-CN-010', name: 'Other', programType: 'certificateNursing', status: 'active', intake: 'JULY26' });
      await setDoc(doc(db, 'students/legacy'), { studentNumber: 'ADM-JULY25-CN-001', name: 'Legacy', programType: 'certificateNursing', status: 'onLeave', leaveReason: 'Illness', leaveSemesters: 1, intake: 'JULY25' });
    });
  });

  it('only the Registrar (or an assistant, see below) re-enters a held student, into an existing intake', async () => {
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'tutor1']) {
      await assertFails(reenterBatch(as(uid), 'n1', reentry()));
    }
    await assertFails(reenterBatch(r(), 'n2', reentry({ intake: 'NOPE' })));
    await assertSucceeds(reenterBatch(r(), 'n1', reentry()));
  });

  it('the new record must point at a held record of the same person', async () => {
    // Someone else's record, an active record, a missing record, no link.
    await assertFails(reenterBatch(r(), 'n3', reentry({ reentryOf: 'other' })));
    await assertFails(reenterBatch(r(), 'n4', reentry({ personId: 'other', reentryOf: person })));
    await assertFails(reenterBatch(r(), 'n5', reentry({ reentryOf: 'gone' })));
    await assertFails(reenterBatch(r(), 'n6', reentry({ reentryOf: 7 })));
    // It starts active.
    await assertFails(reenterBatch(r(), 'n7', reentry({ status: 'retake' })));
  });

  it('a record from before person links re-enters too', async () => {
    await assertSucceeds(reenterBatch(r(), 'n8',
      reentry({ personId: 'legacy', reentryOf: 'legacy', name: 'Legacy', studentNumber: 'ADM-JAN27-CN-005' }),
      closing({ movedTo: 'ADM-JAN27-CN-005' }), 'legacy'));
  });

  it('an ordinary admission to a closed intake is still refused', async () => {
    const admit = { personId: 'n9', studentNumber: 'ADM-JAN27-CN-006', name: 'New', status: 'active', intake: 'JAN27' };
    await assertFails(admitStudent(doc(r(), 'students/n9'), admit));
  });

  it('the old record must be closed in the same batch, pointing at the new number', async () => {
    // Created alone, the old record would stay held.
    await assertFails(admitStudent(doc(r(), 'students/n1'), reentry()));
    await assertFails(reenterBatch(r(), 'n1', reentry(), null));
    // Closed to a different number, or to a different status.
    await assertFails(reenterBatch(r(), 'n1', reentry(), closing({ movedTo: 'ADM-JAN27-CN-099' })));
    await assertFails(reenterBatch(r(), 'n1', reentry(), closing({ status: 'suspended' })));
    await assertFails(reenterBatch(r(), 'n1', reentry(), { status: 'archived' }));
    // Closing the old record alone, even by an assistant, is refused.
    await assertFails(updateDoc(doc(as('regasst1'), `students/${person}`), closing()));
    await assertFails(updateDoc(doc(r(), `students/${person}`), { movedTo: 7 }));
    await assertSucceeds(reenterBatch(r(), 'n1', reentry()));
  });

  it('a held record is re-entered once only', async () => {
    await assertSucceeds(reenterBatch(r(), 'n1', reentry()));
    await assertFails(reenterBatch(r(), 'n2', reentry({ studentNumber: 'ADM-JAN27-CN-007' }),
      closing({ movedTo: 'ADM-JAN27-CN-007' })));
  });

  it('the name and programme must match and the number must be new', async () => {
    await assertFails(reenterBatch(r(), 'n1', reentry({ name: 'Someone Else' })));
    await assertFails(reenterBatch(r(), 'n1', reentry({ programType: 'certificateMidwifery' })));
    await assertFails(reenterBatch(r(), 'n1', reentry({ studentNumber: OLD_NUMBER }), closing({ movedTo: OLD_NUMBER })));
    await assertSucceeds(reenterBatch(r(), 'n1', reentry()));
  });

  it('a closed record is frozen', async () => {
    await assertSucceeds(reenterBatch(r(), 'n1', reentry()));
    const old = doc(r(), `students/${person}`);
    await assertFails(updateDoc(old, { status: 'pushedBack' }));
    await assertFails(updateDoc(old, { status: 'active' }));
    await assertFails(updateDoc(old, { movedTo: 'ADM-JAN27-CN-099' }));
    await assertFails(updateDoc(old, { setNumber: 16 }));
    await assertFails(updateDoc(doc(as('regasst1'), `students/${person}`), { setNumber: 16 }));
    await assertFails(updateDoc(doc(as('regasst1'), `students/${person}`), { uhpabNsin: 'N123456' }));
  });

  it('movedTo and reentryOf are set only by a re-entry', async () => {
    // An ordinary admission cannot carry either, even to an open intake.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'intakes/OPEN1'), { label: 'OPEN1', admissionOpen: true, uhpabVerified: true, sets: { certificate: 17 } });
    });
    const admit = { personId: 'a1', studentNumber: 'ADM-OPEN1-CN-001', name: 'New', status: 'active', intake: 'OPEN1' };
    await assertSucceeds(admitStudent(doc(r(), 'students/a1'), admit));
    await assertFails(admitStudent(doc(r(), 'students/a2'), { ...admit, personId: 'a2', studentNumber: 'ADM-OPEN1-CN-002', reentryOf: person }));
    await assertFails(admitStudent(doc(r(), 'students/a3'), { ...admit, personId: 'a3', studentNumber: 'ADM-OPEN1-CN-003', movedTo: 'ADM-OPEN1-CN-009' }));
    // A re-entry's new record has no movedTo of its own.
    await assertFails(reenterBatch(r(), 'n1', reentry({ movedTo: 'ADM-JAN27-CN-050' })));
    // Neither can be set or changed later on a record that is not being closed.
    await assertFails(updateDoc(doc(r(), 'students/other'), { movedTo: 'ADM-JAN27-CN-004' }));
    await assertFails(updateDoc(doc(r(), 'students/other'), { reentryOf: person }));
    await assertFails(updateDoc(doc(r(), `students/${person}`), { reentryOf: 'other' }));
    // Closing needs a held record: an active one is not closed this way.
    await assertFails(updateDoc(doc(r(), 'students/other'), closing()));
  });

  it('a record is never closed without the new record made with it', async () => {
    const old = doc(r(), `students/${person}`);
    // Closed on its own, pointing at a record that does not exist or is not its replacement.
    await assertFails(updateDoc(old, closing({ movedToId: 'n1' })));
    await assertFails(updateDoc(old, closing({ movedToId: 'other' })));
    // Closed with a new record that points at a different old record.
    await assertFails(reenterBatch(r(), 'n1', reentry({ reentryOf: 'legacy', personId: 'legacy' })));
    // The new record names the old one but the old one names another.
    await assertFails(reenterBatch(r(), 'n1', reentry(), closing({ movedToId: 'elsewhere' })));
    // Neither side can be written alone.
    await assertFails(reenterBatch(r(), 'n1', reentry(), null));
    // Nothing was written, so the student can still be re-entered.
    await assertSucceeds(reenterBatch(r(), 'n1', reentry()));
  });

  it('movedToId is set only by closing a record for a re-entry', async () => {
    await assertFails(updateDoc(doc(r(), 'students/other'), { movedToId: 'n1' }));
    await assertFails(updateDoc(doc(r(), `students/${person}`), { movedToId: 'n1' }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'intakes/OPEN1'), { label: 'OPEN1', admissionOpen: true, uhpabVerified: true, sets: { certificate: 17 } });
    });
    const admit = { personId: 'a9', studentNumber: 'ADM-OPEN1-CN-009', name: 'New', status: 'active', intake: 'OPEN1' };
    // The same admission is fine without the field and refused with it.
    await assertSucceeds(admitStudent(doc(r(), 'students/a8'), { ...admit, personId: 'a8', studentNumber: 'ADM-OPEN1-CN-008' }));
    await assertFails(admitStudent(doc(r(), 'students/a9'), { ...admit, movedToId: 'n1' }));
    await assertFails(reenterBatch(r(), 'n1', reentry({ movedToId: 'x' })));
  });

  it('the bio data goes to the new number in the re-entry batch', async () => {
    const bio = { dateOfBirth: '2001-03-27', district: 'Gulu', village: 'Layibi', primarySchool: 'Layibi P/S', secondarySchool: 'Gulu High', updatedBy: 'registrar1', updatedAt: serverTimestamp() };
    await assertSucceeds(reenterBatch(r(), 'n1', reentry(), closing(), person,
      (batch, db) => batch.set(doc(db, `student_bio/N_${NEW_NUMBER}`), bio)));
    const copied = (await getDoc(doc(r(), `student_bio/N_${NEW_NUMBER}`))).data();
    assert.strictEqual(copied.dateOfBirth, '2001-03-27');
  });

  it('a transfer out or a termination is written with its history line', async () => {
    const w = r();
    const leaving = (id, status, extra, entry) => {
      const batch = writeBatch(w);
      const pid = id === 'other' ? 'other' : person;
      batch.update(doc(w, `students/${id}`), { status, leaveReason: deleteField(), leaveSemesters: deleteField(), ...extra });
      batch.set(doc(w, `student_movements/${pid}/events/l-${id}`), {
        personId: pid, studentName: 'Stu', fromNumber: 'ADM-JULY26-CN-009',
        fromSet: 15, createdBy: 'registrar1', createdAt: serverTimestamp(), ...entry,
      });
      return batch;
    };
    // The letter reference is required, and is the reason on the line.
    await assertFails(leaving(person, 'transferredOut', {}, { kind: 'transferOut', reason: 'UHPAB letter' }).commit());
    await assertSucceeds(leaving(person, 'transferredOut', { transferLetter: 'U/12/2027' },
      { kind: 'transferOut', reason: 'UHPAB letter U/12/2027' }).commit());
    await assertSucceeds(leaving('other', 'courseTerminated', {},
      { kind: 'termination', reason: 'Terminated by the Registrar.', fromNumber: 'ADM-JULY26-CN-010' }).commit());
    // The secretary cannot change anything else beside a status.
    const secretary = as('regasst1');
    const a = writeBatch(secretary);
    a.update(doc(secretary, 'students/legacy'), { status: 'suspended', name: 'Renamed' });
    await assertFails(a.commit());
  });

  it('the movement history is written once by the Registrar (or an assistant) and read by staff', async () => {
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'tutor1', 'askari1']) {
      await assertFails(setDoc(doc(as(uid), movePath('m1')), move({}, uid)));
    }
    await assertSucceeds(setDoc(doc(r(), movePath('m1')), move()));
    await assertFails(updateDoc(doc(r(), movePath('m1')), { reason: 'Changed' }));
    await assertFails(deleteDoc(doc(r(), movePath('m1'))));
    for (const uid of ['registrar1', 'regasst1', 'principal1']) {
      await assertSucceeds(getDoc(doc(as(uid), movePath('m1'))));
    }
    for (const uid of ['bursar1', 'tutor1', 'askari1']) {
      await assertFails(getDoc(doc(as(uid), movePath('m1'))));
    }
  });

  it('a movement must be well formed', async () => {
    await assertFails(setDoc(doc(r(), movePath('m2')), move({ kind: 'promotion' })));
    await assertFails(setDoc(doc(r(), movePath('m3')), move({ personId: 'other' })));
    await assertFails(setDoc(doc(r(), movePath('m4')), move({ reason: '' })));
    await assertFails(setDoc(doc(r(), movePath('m5')), move({ toSet: 0 })));
    await assertFails(setDoc(doc(r(), movePath('m6')), move({ extra: 'x' })));
    await assertFails(setDoc(doc(r(), movePath('m7')), move({}, 'registrar2')));
    // A transfer out has no new number.
    const out = move({ kind: 'transferOut', reason: 'UHPAB letter U/12/2027' });
    for (const k of ['toNumber', 'fromSet', 'toSet', 'toYear', 'toSemester']) delete out[k];
    await assertSucceeds(setDoc(doc(r(), movePath('m8')), out));
  });
});

describe('Directors (the school owners)', () => {
  const directorRecord = (uid, extra = {}) => ({
    name: 'Mary Owner',
    email: 'mary@example.com',
    role: 'director',
    leading: true,
    status: 'active',
    createdAt: serverTimestamp(),
    createdBy: uid,
    ...extra,
  });
  const freshSchool = () =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(doc(ctx.firestore(), 'system/setup'));
    });
  const registerDirector = (uid, record = directorRecord(uid), mark = { directorUid: uid, createdAt: serverTimestamp() }) => {
    const db = as(uid);
    const batch = writeBatch(db);
    batch.set(doc(db, 'system/setup'), mark);
    batch.set(doc(db, 'staff/' + uid), record);
    return batch.commit();
  };
  const invite = (role, extra = {}) => ({
    name: 'Invited Person',
    email: 'invited@example.com',
    role,
    status: 'active',
    createdAt: serverTimestamp(),
    createdBy: 'director1',
    ...extra,
  });

  describe('first-run Director setup', () => {
    it('on a fresh school, a new user registers as Leading Director in one batch', async () => {
      await freshSchool();
      await assertSucceeds(registerDirector('newdirector'));
    });

    it('the marker alone, or the Director record alone, is refused', async () => {
      await freshSchool();
      await assertFails(setDoc(doc(as('nd'), 'system/setup'), { directorUid: 'nd', createdAt: serverTimestamp() }));
      await assertFails(setDoc(doc(as('nd'), 'staff/nd'), directorRecord('nd')));
    });

    it('the first Director must be the Leading Director, active, with clean fields', async () => {
      await freshSchool();
      await assertFails(registerDirector('u1', directorRecord('u1', { leading: false })));
      await assertFails(registerDirector('u2', directorRecord('u2', { status: 'suspended' })));
      await assertFails(registerDirector('u3', directorRecord('u3', { role: 'principal' })));
      await assertFails(registerDirector('u4', directorRecord('u4', { position: 'Boss' })));
      await assertFails(registerDirector('u5', directorRecord('u5', { createdBy: 'someoneelse' })));
    });

    it('cannot register for someone else, or name someone else in the marker', async () => {
      await freshSchool();
      const db = as('attacker');
      const batch = writeBatch(db);
      batch.set(doc(db, 'system/setup'), { directorUid: 'victim', createdAt: serverTimestamp() });
      batch.set(doc(db, 'staff/victim'), directorRecord('victim'));
      await assertFails(batch.commit());
      await assertFails(registerDirector('attacker', directorRecord('attacker'), { directorUid: 'other', createdAt: serverTimestamp() }));
    });

    it('a marker naming both a Principal and a Director is refused', async () => {
      await freshSchool();
      await assertFails(registerDirector('both', directorRecord('both'), { directorUid: 'both', principalUid: 'both', createdAt: serverTimestamp() }));
    });

    it('once the school is set up, nobody can register as a Director', async () => {
      await assertFails(registerDirector('latecomer'));
      await assertFails(setDoc(doc(as('latecomer'), 'staff/latecomer'), directorRecord('latecomer')));
    });
  });

  describe('who creates Directors and the Principal', () => {
    it('the Leading Director adds another Director (never leading)', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'director_roster/current'), { uids: ['director1', 'director2'] });
      });
      // Without joining the roster the record is refused.
      await assertFails(setDoc(doc(as('director1'), 'staff/newdirector'), invite('director', { leading: false })));
      const db = as('director1');
      const batch = writeBatch(db);
      batch.set(doc(db, 'staff/newdirector'), invite('director', { leading: false }));
      batch.update(doc(db, 'director_roster/current'), { uids: ['director1', 'director2', 'newdirector'] });
      await assertSucceeds(batch.commit());
    });

    it('the Leading Director cannot create a second Leading Director', async () => {
      await assertFails(setDoc(doc(as('director1'), 'staff/d9'), invite('director', { leading: true })));
      await assertFails(setDoc(doc(as('director1'), 'staff/d9'), invite('director')));
    });

    it('the Leading Director invites the Principal', async () => {
      await assertSucceeds(setDoc(doc(as('director1'), 'staff/newprincipal'), invite('principal')));
      await assertFails(setDoc(doc(as('director1'), 'staff/p9'), invite('principal', { leading: false })));
    });

    it('the Leading Director invites the Deputy, never leading; others cannot', async () => {
      await assertSucceeds(setDoc(doc(as('director1'), 'staff/newdeputy'), invite('deputyPrincipal')));
      await assertFails(setDoc(doc(as('director1'), 'staff/dep8'), invite('deputyPrincipal', { leading: false })));
      await assertFails(setDoc(doc(as('director2'), 'staff/dep9'), invite('deputyPrincipal', { createdBy: 'director2' })));
      await assertFails(setDoc(doc(as('principal1'), 'staff/dep9'), invite('deputyPrincipal', { createdBy: 'principal1' })));
      await assertFails(setDoc(doc(as('deputy1'), 'staff/dep9'), invite('deputyPrincipal', { createdBy: 'deputy1' })));
    });

    it('Directors can read the Deputy', async () => {
      await assertSucceeds(getDoc(doc(as('director2'), 'staff/deputy1')));
      await assertSucceeds(getDoc(doc(as('director1'), 'staff/deputy1')));
    });

    it('the Leading Director cannot create other roles or add stray fields', async () => {
      await assertFails(setDoc(doc(as('director1'), 'staff/r9'), invite('registrar')));
      await assertFails(setDoc(doc(as('director1'), 'staff/x9'), invite('director', { leading: false, extra: 1 })));
      await assertFails(setDoc(doc(as('director1'), 'staff/s9'), invite('director', { leading: false, status: 'suspended' })));
      await assertFails(setDoc(doc(as('director1'), 'staff/t9'), invite('director', { leading: false, createdBy: 'someoneelse' })));
    });

    it('another Director, the Principal, the Deputy and others cannot create a Director', async () => {
      const mk = (by) => invite('director', { leading: false, createdBy: by });
      await assertFails(setDoc(doc(as('director2'), 'staff/d9'), mk('director2')));
      await assertFails(setDoc(doc(as('director3'), 'staff/d9'), mk('director3')));
      await assertFails(setDoc(doc(as('principal1'), 'staff/d9'), mk('principal1')));
      await assertFails(setDoc(doc(as('deputy1'), 'staff/d9'), mk('deputy1')));
      await assertFails(setDoc(doc(as('registrar1'), 'staff/d9'), mk('registrar1')));
      await assertFails(setDoc(doc(as('tutor1'), 'staff/d9'), mk('tutor1')));
    });

    it('only the Leading Director invites a Principal; the Principal cannot create one', async () => {
      await assertFails(setDoc(doc(as('director2'), 'staff/p9'), invite('principal', { createdBy: 'director2' })));
      await assertFails(setDoc(doc(as('principal1'), 'staff/p9'), invite('principal', { createdBy: 'principal1' })));
    });

    it('a suspended Leading Director cannot create anyone', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'staff/director1'), { status: 'suspended' });
      });
      await assertFails(setDoc(doc(as('director1'), 'staff/d9'), invite('director', { leading: false })));
    });
  });

  describe('Directors are out of everyone else\'s reach', () => {
    const stamp = (by, extra) => ({ ...extra, updatedBy: by, updatedAt: serverTimestamp() });

    it('the Principal and the Deputy cannot suspend, terminate, edit or delete a Director', async () => {
      for (const who of ['principal1', 'deputy1']) {
        await assertFails(updateDoc(doc(as(who), 'staff/director2'), stamp(who, { status: 'suspended' })));
        await assertFails(updateDoc(doc(as(who), 'staff/director2'), stamp(who, { name: 'Renamed Director' })));
        await assertFails(deleteDoc(doc(as(who), 'staff/director3')));
      }
    });

    it('a Director cannot edit or delete another Director or the Principal', async () => {
      await assertFails(updateDoc(doc(as('director1'), 'staff/director2'), stamp('director1', { status: 'suspended' })));
      await assertFails(updateDoc(doc(as('director2'), 'staff/principal1'), stamp('director2', { status: 'suspended' })));
      await assertFails(updateDoc(doc(as('director2'), 'staff/director1'), stamp('director2', { leading: false })));
      await assertFails(deleteDoc(doc(as('director1'), 'staff/director3')));
    });

    it('nobody can make themselves Leading Director', async () => {
      await assertFails(updateDoc(doc(as('director2'), 'staff/director2'), stamp('director2', { leading: true })));
    });
  });

  describe('what a Director can read', () => {
    it('reads own record, other Directors and the Principal', async () => {
      await assertSucceeds(getDoc(doc(as('director2'), 'staff/director2')));
      await assertSucceeds(getDoc(doc(as('director2'), 'staff/director1')));
      await assertSucceeds(getDoc(doc(as('director2'), 'staff/principal1')));
    });

    it('lists the Directors and all other staff', async () => {
      await assertSucceeds(getDocs(query(collection(as('director2'), 'staff'), where('role', '==', 'director'))));
      await assertSucceeds(getDocs(collection(as('director2'), 'staff')));
      await assertSucceeds(getDocs(query(collection(as('director2'), 'staff'), where('role', '==', 'registrar'))));
    });

    it('reads the Deputy, the Registrar and other staff records', async () => {
      await assertSucceeds(getDoc(doc(as('director1'), 'staff/deputy1')));
      await assertSucceeds(getDoc(doc(as('director1'), 'staff/registrar1')));
    });

    it('a suspended Director reads only their own record', async () => {
      await assertSucceeds(getDoc(doc(as('director3'), 'staff/director3')));
      await assertFails(getDoc(doc(as('director3'), 'staff/director1')));
      await assertFails(getDocs(query(collection(as('director3'), 'staff'), where('role', '==', 'director'))));
    });

    it('the Principal and the Deputy still read and list all staff', async () => {
      await assertSucceeds(getDoc(doc(as('principal1'), 'staff/director1')));
      await assertSucceeds(getDocs(collection(as('principal1'), 'staff')));
      await assertSucceeds(getDocs(collection(as('deputy1'), 'staff')));
    });
  });

  describe('a Director is not day-to-day staff', () => {
    it('cannot post to the Public Space', async () => {
      await assertFails(setDoc(doc(as('director1'), 'public_posts/d1'), newPost('director1', 'Director1', 'director', 'published')));
      await assertFails(setDoc(doc(as('director1'), 'public_posts/d2'), newPost('director1', 'Director1', 'director', 'pending')));
    });

    it('cannot send a discipline report (the same report from the Principal works)', async () => {
      const report = (uid, name, role) => ({
        studentNumber: 'ABC/1', studentName: 'Stu', date: '2026-12-01', offence: 'Late', action: '',
        reportedBy: uid, reportedByName: name, reportedByRole: role,
        createdAt: serverTimestamp(), state: 'pending', outcome: '',
        decidedBy: null, decidedAt: null,
      });
      await assertSucceeds(setDoc(doc(as('principal1'), 'discipline_reports/ok1'), report('principal1', 'Principal', 'principal')));
      await assertFails(setDoc(doc(as('director1'), 'discipline_reports/d1'), report('director1', 'Director1', 'director')));
    });
  });
});

describe('school bio and Director profiles', () => {
  const code = (value, verified = false) => ({ label: 'Code', value, verified });
  const bio = (by, extra = {}) => ({
    name: 'Rakai Community School of Nursing',
    motto: 'We serve for better health',
    address: 'Rakai',
    phone: '0700000000',
    email: 'school@example.com',
    yearFounded: 2005,
    codes: { moes: code('ME/VOC/071', true), unmc: code(''), uhpab: code('U001') },
    updatedAt: serverTimestamp(),
    updatedBy: by,
    ...extra,
  });
  const profile = (extra = {}) => ({
    phone: '0700000000', address: 'Kampala', updatedAt: serverTimestamp(), ...extra,
  });

  it('the Leading Director writes the school bio and anyone can read it', async () => {
    await assertSucceeds(setDoc(doc(as('director1'), 'school/bio'), bio('director1')));
    await assertSucceeds(getDoc(doc(anon(), 'school/bio')));
  });

  it('nobody else can write the school bio', async () => {
    for (const who of ['director2', 'director3', 'principal1', 'registrar1', 'tutor1']) {
      await assertFails(setDoc(doc(as(who), 'school/bio'), bio(who)));
    }
    await assertFails(setDoc(doc(anon(), 'school/bio'), bio('anon')));
  });

  it('a bad bio is refused, including a blank code marked verified', async () => {
    const db = as('director1');
    const bad = [
      { codes: { moes: code('', true), unmc: code(''), uhpab: code('') } },
      { codes: { moes: code('a') } },
      { yearFounded: '2005' },
      { extra: 1 },
      { updatedBy: 'someoneelse' },
    ];
    for (const extra of bad) {
      await assertFails(setDoc(doc(db, 'school/bio'), bio('director1', extra)));
    }
  });

  it('a Director writes only their own profile; others cannot read it', async () => {
    await assertSucceeds(setDoc(doc(as('director2'), 'director_profiles/director2'), profile()));
    await assertSucceeds(getDoc(doc(as('director1'), 'director_profiles/director2')));
    await assertFails(setDoc(doc(as('director1'), 'director_profiles/director2'), profile()));
    await assertFails(setDoc(doc(as('principal1'), 'director_profiles/principal1'), profile()));
    await assertFails(getDoc(doc(as('principal1'), 'director_profiles/director2')));
    await assertFails(setDoc(doc(as('director2'), 'director_profiles/director2'), profile({ extra: 1 })));
  });

  it('a Director corrects their own name only, and can look up the Principal', async () => {
    const stamp = { updatedAt: serverTimestamp(), updatedBy: 'director2' };
    await assertSucceeds(updateDoc(doc(as('director2'), 'staff/director2'), { name: 'New Name', ...stamp }));
    await assertFails(updateDoc(doc(as('director2'), 'staff/director2'), { name: 'New Name', leading: true, ...stamp }));
    await assertSucceeds(getDocs(query(collection(as('director2'), 'staff'), where('role', '==', 'principal'))));
  });
});

describe('the Directors and the Principal', () => {
  const stamp = (by, extra) => ({ ...extra, updatedBy: by, updatedAt: serverTimestamp() });
  const proposal = (extra = {}) => ({
    principalUid: 'principal1',
    replacementName: 'New Principal',
    replacementEmail: 'next@example.com',
    reason: 'resigned',
    note: '',
    approvals: ['director1'],
    state: 'open',
    createdBy: 'director1',
    createdAt: serverTimestamp(),
    ...extra,
  });
  const path = 'principal_terminations/p1';
  const seed = (approvals) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'director_roster/current'), { uids: ['director1', 'director2'] });
      if (approvals) await setDoc(doc(db, path), proposal({ approvals, createdAt: new Date() }));
    });
  const execute = (by = 'director1', email = 'next@example.com') => {
    const db = as(by);
    const batch = writeBatch(db);
    batch.update(doc(db, 'staff/principal1'), stamp(by, {
      status: 'terminated', terminatedAt: serverTimestamp(), terminatedBy: by,
      terminationReason: 'resigned', terminationProposal: 'p1',
    }));
    batch.set(doc(db, 'staff/next1'), {
      name: 'New Principal', email, role: 'principal', status: 'active',
      createdAt: serverTimestamp(), createdBy: by,
    });
    batch.update(doc(db, path), { state: 'executed', closedAt: serverTimestamp(), newPrincipalUid: 'next1' });
    return batch.commit();
  };

  it('the Leading Director alone suspends and reinstates the Principal', async () => {
    await assertSucceeds(updateDoc(doc(as('director1'), 'staff/principal1'), stamp('director1', { status: 'suspended' })));
    await assertFails(updateDoc(doc(as('director2'), 'staff/principal1'), stamp('director2', { status: 'active' })));
    await assertSucceeds(updateDoc(doc(as('director1'), 'staff/principal1'), stamp('director1', { status: 'active' })));
  });

  it('only the Leading Director proposes, and cannot pre-fill approvals', async () => {
    await seed();
    await assertFails(setDoc(doc(as('director2'), path), proposal({ approvals: ['director2'], createdBy: 'director2' })));
    await assertFails(setDoc(doc(as('director1'), path), proposal({ approvals: ['director1', 'director2'] })));
    await assertFails(setDoc(doc(as('director1'), path), proposal({ replacementEmail: '' })));
    await assertSucceeds(setDoc(doc(as('director1'), path), proposal()));
  });

  it('a Director adds only their own approval', async () => {
    await seed(['director1']);
    await assertFails(updateDoc(doc(as('director1'), path), { approvals: ['director1', 'director2'] }));
    await assertFails(updateDoc(doc(as('director2'), path), { approvals: ['director1', 'director2'], replacementEmail: 'x@example.com' }));
    await assertSucceeds(updateDoc(doc(as('director2'), path), { approvals: ['director1', 'director2'] }));
  });

  it('termination needs every Director and the named replacement', async () => {
    await seed(['director1']);
    await assertFails(execute());
    await seed(['director1', 'director2']);
    await assertFails(execute('director1', 'other@example.com'));
    await assertFails(execute('director2'));
    await assertSucceeds(execute());
  });

  it('the Principal cannot be terminated without executing a proposal', async () => {
    await seed(['director1', 'director2']);
    await assertFails(updateDoc(doc(as('director1'), 'staff/principal1'), stamp('director1', {
      status: 'terminated', terminatedAt: serverTimestamp(), terminatedBy: 'director1',
      terminationReason: 'resigned', terminationProposal: 'p1',
    })));
  });

  it('the roster only grows, by real Directors', async () => {
    await seed();
    const roster = doc(as('director1'), 'director_roster/current');
    await assertFails(updateDoc(roster, { uids: ['director1'] }));
    await assertFails(updateDoc(roster, { uids: ['director1', 'director2', 'registrar1'] }));
    await assertSucceeds(updateDoc(roster, { uids: ['director1', 'director2', 'director3'] }));
  });
});

describe('deputy terminations (all Directors together)', () => {
  const stamp = (by, extra) => ({ ...extra, updatedBy: by, updatedAt: serverTimestamp() });
  const proposal = (extra = {}) => ({
    deputyUid: 'deputy1',
    reason: 'resigned',
    note: '',
    approvals: ['director1'],
    state: 'open',
    createdBy: 'director1',
    createdAt: serverTimestamp(),
    ...extra,
  });
  const path = 'deputy_terminations/d1';
  const seed = (approvals) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'director_roster/current'), { uids: ['director1', 'director2'] });
      if (approvals) await setDoc(doc(db, path), proposal({ approvals, createdAt: new Date() }));
    });
  const execute = (by = 'director1', reason = 'resigned') => {
    const db = as(by);
    const batch = writeBatch(db);
    batch.update(doc(db, 'staff/deputy1'), stamp(by, {
      status: 'terminated', terminatedAt: serverTimestamp(), terminatedBy: by,
      terminationReason: reason, terminationProposal: 'd1',
    }));
    batch.update(doc(db, path), { state: 'executed', closedAt: serverTimestamp() });
    return batch.commit();
  };

  it('only the Leading Director proposes, and cannot pre-fill approvals', async () => {
    await seed();
    await assertFails(setDoc(doc(as('director2'), path), proposal({ approvals: ['director2'], createdBy: 'director2' })));
    await assertFails(setDoc(doc(as('principal1'), path), proposal({ approvals: ['principal1'], createdBy: 'principal1' })));
    await assertFails(setDoc(doc(as('director1'), path), proposal({ approvals: ['director1', 'director2'] })));
    await assertFails(setDoc(doc(as('director1'), path), proposal({ deputyUid: 'principal1' })));
    await assertSucceeds(setDoc(doc(as('director1'), path), proposal()));
  });

  it('a Director adds only their own approval', async () => {
    await seed(['director1']);
    await assertFails(updateDoc(doc(as('director1'), path), { approvals: ['director1', 'director2'] }));
    await assertFails(updateDoc(doc(as('principal1'), path), { approvals: ['director1', 'principal1'] }));
    await assertSucceeds(updateDoc(doc(as('director2'), path), { approvals: ['director1', 'director2'] }));
  });

  it('termination needs every Director, and only the Leading Director completes it', async () => {
    await seed(['director1']);
    await assertFails(execute());
    await seed(['director1', 'director2']);
    await assertFails(execute('director2'));
    await assertFails(execute('director1', 'dismissed'));
    await assertSucceeds(execute());
  });

  it('the Deputy cannot be terminated without executing a proposal', async () => {
    await seed(['director1', 'director2']);
    const terminate = (by) => updateDoc(doc(as(by), 'staff/deputy1'), stamp(by, {
      status: 'terminated', terminatedAt: serverTimestamp(), terminatedBy: by,
      terminationReason: 'resigned', terminationProposal: 'd1',
    }));
    await assertFails(terminate('director1'));
    await assertFails(terminate('principal1'));
  });

  it('only Directors read proposals', async () => {
    await seed(['director1']);
    await assertSucceeds(getDoc(doc(as('director2'), path)));
    await assertFails(getDoc(doc(as('principal1'), path)));
    await assertFails(getDoc(doc(as('deputy1'), path)));
  });
});

describe('Director reports (released by the Principal, read by Directors)', () => {
  const people = {
    principal1: { name: 'Principal', role: 'principal' },
    deputy1: { name: 'Deputy', role: 'deputyPrincipal' },
    director1: { name: 'Director1', role: 'director' },
  };
  const stampOf = (uid, extra = {}) => ({
    uid, name: people[uid].name, role: people[uid].role, initials: 'AB', ...extra,
  });
  const prep = (uid = 'principal1') => stampOf(uid, { type: 'typed' });
  const mark = (uid = 'principal1') => stampOf(uid, { mark: 'verified' });
  const release = (extra = {}) => ({
    type: 'academic',
    period: '2026-S1',
    version: 1,
    supersedes: '',
    title: 'Academic report, 2026 semester 1',
    note: 'Pass rates are steady.',
    figures: { students: 120, passRate: 87 },
    releasedBy: 'principal1',
    releasedByName: 'Principal',
    releasedByRole: 'principal',
    releasedAt: serverTimestamp(),
    preparedBy: prep('principal1'),
    ...extra,
  });
  const id = 'academic_2026-S1_v1';
  const seed = () =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'directorReports', id), release({ releasedAt: new Date() }));
    });

  it('the Principal and the Deputy release a report', async () => {
    await assertSucceeds(setDoc(doc(as('principal1'), 'directorReports', id), release()));
    await assertSucceeds(setDoc(doc(as('deputy1'), 'directorReports', 'academic_2026-S2_v1'),
      release({ period: '2026-S2', releasedBy: 'deputy1', releasedByName: 'Deputy', releasedByRole: 'deputyPrincipal', preparedBy: prep('deputy1') })));
  });

  it('every release carries its preparer\'s own typed stamp', async () => {
    const ref = doc(as('principal1'), 'directorReports', id);
    const { preparedBy, ...without } = release();
    await assertFails(setDoc(ref, without));
    await assertFails(setDoc(ref, release({ preparedBy: prep('deputy1') })));
    await assertFails(setDoc(ref, release({ preparedBy: { ...prep('principal1'), name: 'Someone Else' } })));
    await assertFails(setDoc(ref, release({ preparedBy: { ...prep('principal1'), type: 'drawn' } })));
    await assertFails(setDoc(ref, release({ preparedBy: { ...prep('principal1'), initials: '' } })));
    await assertFails(setDoc(ref, release({ preparedBy: { ...prep('principal1'), initials: 'ABCDEFG' } })));
    await assertSucceeds(setDoc(ref, release()));
  });

  it('the Principal\'s approval of the Deputy\'s release carries his verification mark', async () => {
    const ref = doc(as('principal1'), 'directorReports', id);
    const approved = (extra = {}) => release({ preparedBy: prep('deputy1'), verifiedBy: mark('principal1'), ...extra });
    // Someone else's work without the mark, or a mark on his own work.
    await assertFails(setDoc(ref, release({ preparedBy: prep('deputy1') })));
    await assertFails(setDoc(ref, release({ verifiedBy: mark('principal1') })));
    // A mark by someone else, a wrong mark, or a preparer who is not the Deputy.
    await assertFails(setDoc(ref, approved({ verifiedBy: mark('deputy1') })));
    await assertFails(setDoc(ref, approved({ verifiedBy: { ...mark('principal1'), mark: 'approved' } })));
    await assertFails(setDoc(ref, approved({ preparedBy: prep('director1') })));
    await assertSucceeds(setDoc(ref, approved()));
  });

  it('the Deputy cannot verify a release, not even their own', async () => {
    const ref = doc(as('deputy1'), 'directorReports', id);
    const asDeputy = (extra = {}) => release({ releasedBy: 'deputy1', releasedByName: 'Deputy', releasedByRole: 'deputyPrincipal', ...extra });
    await assertFails(setDoc(ref, asDeputy({ preparedBy: prep('deputy1'), verifiedBy: mark('deputy1') })));
    await assertFails(setDoc(ref, asDeputy({ preparedBy: prep('principal1'), verifiedBy: mark('deputy1') })));
    await assertSucceeds(setDoc(ref, asDeputy({ preparedBy: prep('deputy1') })));
  });

  it('nobody else releases one, and a Director cannot write their own', async () => {
    for (const uid of ['director1', 'director2', 'registrar1', 'bursar1', 'askari1', 'deputy2', 'tutor1', 'stu1']) {
      await assertFails(setDoc(doc(as(uid), 'directorReports', id), release({ releasedBy: uid })));
    }
    await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), 'directorReports', id), release()));
  });

  it('the release names the sender truthfully and carries the server time', async () => {
    const ref = doc(as('principal1'), 'directorReports', id);
    await assertFails(setDoc(ref, release({ releasedBy: 'deputy1' })));
    await assertFails(setDoc(ref, release({ releasedByName: 'Someone Else' })));
    await assertFails(setDoc(ref, release({ releasedByRole: 'director' })));
    await assertFails(setDoc(ref, release({ releasedAt: new Date() })));
  });

  it('the id, type, period and fields must be well formed', async () => {
    const ref = doc(as('principal1'), 'directorReports', id);
    await assertFails(setDoc(ref, release({ type: 'gossip' })));
    await assertFails(setDoc(ref, release({ period: 'last term' })));
    await assertFails(setDoc(ref, release({ title: '' })));
    await assertFails(setDoc(ref, release({ figures: 'many' })));
    await assertFails(setDoc(ref, release({ extra: true })));
    await assertFails(setDoc(doc(as('principal1'), 'directorReports', 'whatever'), release()));
    await assertFails(setDoc(doc(as('principal1'), 'directorReports', 'academic_2026-S1_v2'), release()));
  });

  it('a released report is immutable; a change is the next version', async () => {
    await seed();
    const mine = doc(as('principal1'), 'directorReports', id);
    await assertFails(updateDoc(mine, { note: 'edited later' }));
    await assertFails(deleteDoc(mine));
    await assertFails(deleteDoc(doc(as('director1'), 'directorReports', id)));
    await assertFails(setDoc(mine, release()));
    const v2 = (extra) => release({ version: 2, supersedes: id, ...extra });
    await assertFails(setDoc(doc(as('principal1'), 'directorReports', 'academic_2026-S1_v2'), v2({ supersedes: '' })));
    await assertSucceeds(setDoc(doc(as('principal1'), 'directorReports', 'academic_2026-S1_v2'), v2()));
  });

  it('a version cannot skip ahead', async () => {
    await seed();
    await assertFails(setDoc(doc(as('principal1'), 'directorReports', 'academic_2026-S1_v3'),
      release({ version: 3, supersedes: id })));
  });

  it('Directors read the releases; others do not', async () => {
    await seed();
    await assertSucceeds(getDoc(doc(as('director1'), 'directorReports', id)));
    await assertSucceeds(getDoc(doc(as('director2'), 'directorReports', id)));
    await assertSucceeds(getDocs(collection(as('director1'), 'directorReports')));
    await assertFails(getDoc(doc(as('director3'), 'directorReports', id)));
    for (const uid of ['registrar1', 'bursar1', 'askari1', 'tutor1', 'stu1']) {
      await assertFails(getDoc(doc(as(uid), 'directorReports', id)));
    }
  });
});

describe('leadership of the Directors', () => {
  const stamp = (by, extra) => ({ ...extra, updatedBy: by, updatedAt: serverTimestamp() });
  const rosterPath = 'director_roster/current';
  const seed = (uids = ['director1', 'director2', 'director3']) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, rosterPath), { uids });
      await setDoc(doc(db, 'staff/director3'), {
        name: 'Director3', email: 'director3@example.com', role: 'director', status: 'active', leading: false,
      });
    });

  describe('handover', () => {
    const handover = (to = 'director2', by = 'director1') => {
      const db = as(by);
      const batch = writeBatch(db);
      batch.update(doc(db, `staff/${by}`), stamp(by, { leading: false, handedTo: to }));
      batch.update(doc(db, `staff/${to}`), stamp(by, { leading: true }));
      return batch.commit();
    };

    it('the Leading Director passes leading to another active Director', async () => {
      await seed();
      await assertSucceeds(handover());
      // The new leader can now do leader-only work; the old one cannot.
      await assertSucceeds(updateDoc(doc(as('director2'), 'staff/principal1'), stamp('director2', { status: 'suspended' })));
      await assertFails(updateDoc(doc(as('director1'), 'staff/principal1'), stamp('director1', { status: 'active' })));
    });

    it('there is never no leader or two leaders', async () => {
      await seed();
      await assertFails(updateDoc(doc(as('director1'), 'staff/director1'), stamp('director1', { leading: false, handedTo: 'director2' })));
      await assertFails(updateDoc(doc(as('director1'), 'staff/director2'), stamp('director1', { leading: true })));
      const db = as('director1');
      const both = writeBatch(db);
      both.update(doc(db, 'staff/director2'), stamp('director1', { leading: true }));
      both.update(doc(db, 'staff/director3'), stamp('director1', { leading: true }));
      await assertFails(both.commit());
    });

    it('the named Director is the one who takes over', async () => {
      await seed();
      const db = as('director1');
      const batch = writeBatch(db);
      batch.update(doc(db, 'staff/director1'), stamp('director1', { leading: false, handedTo: 'director2' }));
      batch.update(doc(db, 'staff/director3'), stamp('director1', { leading: true }));
      await assertFails(batch.commit());
    });

    it('only an active Director can take over', async () => {
      await seed();
      await assertFails(handover('principal1'));
      await assertFails(handover('registrar1'));
      await env.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'staff/director2'), { status: 'suspended' });
      });
      await assertFails(handover('director2'));
    });

    it('a Director who is not leading cannot hand anything over', async () => {
      await seed();
      await assertFails(handover('director3', 'director2'));
    });
  });

  describe('replacing a lost Leading Director', () => {
    const path = 'leader_replacements/r1';
    const proposal = (extra = {}) => ({
      leaderUid: 'director1',
      candidateUid: 'director2',
      note: 'Account lost',
      approvals: ['director2'],
      state: 'open',
      createdBy: 'director2',
      createdAt: serverTimestamp(),
      ...extra,
    });
    const seedProposal = async (approvals) => {
      await seed();
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), path), proposal({ approvals, createdAt: new Date() }));
      });
    };
    const execute = (by = 'director2', candidate = 'director2') => {
      const db = as(by);
      const batch = writeBatch(db);
      batch.update(doc(db, 'staff/director1'), stamp(by, { leading: false, replacementProposal: 'r1' }));
      batch.update(doc(db, `staff/${candidate}`), stamp(by, { leading: true, replacementProposal: 'r1' }));
      batch.update(doc(db, path), { state: 'executed', closedAt: serverTimestamp() });
      return batch.commit();
    };

    it('another Director proposes; the leader and outsiders cannot', async () => {
      await seed();
      await assertSucceeds(setDoc(doc(as('director2'), path), proposal()));
      await assertFails(setDoc(doc(as('director1'), 'leader_replacements/r2'), proposal({ createdBy: 'director1', approvals: ['director1'] })));
      await assertFails(setDoc(doc(as('principal1'), 'leader_replacements/r3'), proposal({ createdBy: 'principal1', approvals: ['principal1'] })));
    });

    it('a proposal must name an active non-leading Director and cannot pre-fill approvals', async () => {
      await seed();
      await assertFails(setDoc(doc(as('director2'), path), proposal({ candidateUid: 'director1' })));
      await assertFails(setDoc(doc(as('director2'), path), proposal({ candidateUid: 'principal1' })));
      await assertFails(setDoc(doc(as('director2'), path), proposal({ approvals: ['director2', 'director3'] })));
      await assertFails(setDoc(doc(as('director2'), path), proposal({ leaderUid: 'director3' })));
    });

    it('a Director adds only their own approval, and the old leader cannot approve', async () => {
      await seedProposal(['director2']);
      await assertFails(updateDoc(doc(as('director2'), path), { approvals: ['director2', 'director3'] }));
      await assertFails(updateDoc(doc(as('director1'), path), { approvals: ['director2', 'director1'] }));
      await assertSucceeds(updateDoc(doc(as('director3'), path), { approvals: ['director2', 'director3'] }));
    });

    it('it needs every Director except the old leader', async () => {
      await seedProposal(['director2']);
      await assertFails(execute());
      await seedProposal(['director2', 'director3']);
      await assertSucceeds(execute());
      await assertSucceeds(updateDoc(doc(as('director2'), 'staff/principal1'), stamp('director2', { status: 'suspended' })));
    });

    it('only the named candidate becomes the leader, and not by the old leader', async () => {
      await seedProposal(['director2', 'director3']);
      await assertFails(execute('director3', 'director3'));
      await assertFails(execute('director1'));
    });

    it('the leader record cannot be changed without an executed proposal', async () => {
      await seedProposal(['director2', 'director3']);
      await assertFails(updateDoc(doc(as('director2'), 'staff/director1'), stamp('director2', { leading: false, replacementProposal: 'r1' })));
      await assertFails(updateDoc(doc(as('director2'), 'staff/director2'), stamp('director2', { leading: true, replacementProposal: 'r1' })));
    });

    it('the old leader or the proposer can cancel; nobody else', async () => {
      await seedProposal(['director2']);
      await assertFails(updateDoc(doc(as('director3'), path), { state: 'cancelled', closedAt: serverTimestamp() }));
      await assertSucceeds(updateDoc(doc(as('director1'), path), { state: 'cancelled', closedAt: serverTimestamp() }));
      await assertFails(execute());
    });
  });

  describe('removing a Director', () => {
    const remove = (uid = 'director2', by = 'director1', rosterUids = ['director1', 'director3']) => {
      const db = as(by);
      const batch = writeBatch(db);
      batch.update(doc(db, `staff/${uid}`), stamp(by, {
        status: 'terminated', terminatedAt: serverTimestamp(), terminatedBy: by, terminationReason: 'resigned',
      }));
      batch.update(doc(db, rosterPath), { uids: rosterUids });
      return batch.commit();
    };

    it('the Leading Director removes a Director and they leave the roster', async () => {
      await seed();
      await assertSucceeds(remove());
      // A removed Director has no powers left.
      await assertFails(getDocs(query(collection(as('director2'), 'staff'), where('role', '==', 'principal'))));
    });

    it('the record and the roster change together', async () => {
      await seed();
      await assertFails(updateDoc(doc(as('director1'), 'staff/director2'), stamp('director1', {
        status: 'terminated', terminatedAt: serverTimestamp(), terminatedBy: 'director1', terminationReason: 'resigned',
      })));
      await assertFails(updateDoc(doc(as('director1'), rosterPath), { uids: ['director1', 'director3'] }));
      await assertFails(remove('director2', 'director1', ['director1', 'director2']));
    });

    it('nobody else removes a Director, and the leader cannot remove themselves', async () => {
      await seed();
      await assertFails(remove('director3', 'director2', ['director1', 'director2']));
      await assertFails(remove('director1', 'director1', ['director2', 'director3']));
      const p = as('principal1');
      await assertFails(updateDoc(doc(p, 'staff/director2'), stamp('principal1', {
        status: 'terminated', terminatedAt: serverTimestamp(), terminatedBy: 'principal1', terminationReason: 'resigned',
      })));
      await assertFails(deleteDoc(doc(p, 'staff/director2')));
    });

    it('one Director at a time, and the removed Director must be a Director', async () => {
      await seed();
      await assertFails(remove('director2', 'director1', ['director1']));
      await assertFails(remove('director2', 'director1', ['director3']));
    });

    it('a removed Director cannot be put back on the roster', async () => {
      await seed();
      await assertSucceeds(remove());
      await assertFails(updateDoc(doc(as('director1'), rosterPath), { uids: ['director1', 'director3', 'director2'] }));
    });

    const reinstate = (by = 'director1', extra = {}, rosterUids = ['director1', 'director3', 'director2']) => {
      const db = as(by);
      const batch = writeBatch(db);
      batch.update(doc(db, 'staff/director2'), stamp(by, {
        status: 'active', reinstatedAt: serverTimestamp(), reinstatedBy: by,
        terminatedAt: deleteField(), terminatedBy: deleteField(), terminationReason: deleteField(),
        ...extra,
      }));
      if (rosterUids) batch.update(doc(db, rosterPath), { uids: rosterUids });
      return batch.commit();
    };

    it('the Leading Director brings a removed Director back', async () => {
      await seed();
      await assertSucceeds(remove());
      await assertSucceeds(reinstate());
      await assertSucceeds(getDocs(query(collection(as('director2'), 'staff'), where('role', '==', 'principal'))));
    });

    it('only the leader brings them back, onto the roster and not leading', async () => {
      await seed();
      await assertSucceeds(remove());
      await assertFails(reinstate('director3'));
      await assertFails(reinstate('principal1'));
      await assertFails(reinstate('director2'));
      await assertFails(reinstate('director1', {}, null));
      await assertFails(reinstate('director1', { leading: true }));
    });

    it('a removed Director no longer counts for approvals', async () => {
      await seed();
      await assertSucceeds(remove());
      const db = as('director1');
      await assertSucceeds(setDoc(doc(db, 'principal_terminations/p1'), {
        principalUid: 'principal1', replacementName: 'New Principal', replacementEmail: 'next@example.com',
        reason: 'resigned', note: '', approvals: ['director1'], state: 'open',
        createdBy: 'director1', createdAt: serverTimestamp(),
      }));
      await assertSucceeds(updateDoc(doc(as('director3'), 'principal_terminations/p1'), { approvals: ['director1', 'director3'] }));
      const batch = writeBatch(db);
      batch.update(doc(db, 'staff/principal1'), stamp('director1', {
        status: 'terminated', terminatedAt: serverTimestamp(), terminatedBy: 'director1',
        terminationReason: 'resigned', terminationProposal: 'p1',
      }));
      batch.set(doc(db, 'staff/next1'), {
        name: 'New Principal', email: 'next@example.com', role: 'principal', status: 'active',
        createdAt: serverTimestamp(), createdBy: 'director1',
      });
      batch.update(doc(db, 'principal_terminations/p1'), { state: 'executed', closedAt: serverTimestamp(), newPrincipalUid: 'next1' });
      await assertSucceeds(batch.commit());
    });
  });
});

describe('tutor approval', () => {
  const pendingPost = (uid, name, role) => ({
    title: 'Hello there', body: 'Body', category: 'announcement',
    authorId: uid, authorName: name, authorRole: role,
    status: 'published', createdAt: serverTimestamp(),
  });

  it('a new tutor can register only as pending', async () => {
    const mk = (status) => ({ name: 'New Tutor', email: 'nt@example.com', status });
    await assertFails(setDoc(doc(as('newtutor'), 'tutors/newtutor'), mk('active')));
    await assertFails(setDoc(doc(as('newtutor'), 'tutors/newtutor'), mk('suspended')));
    await assertSucceeds(setDoc(doc(as('newtutor'), 'tutors/newtutor'), mk('pending')));
  });

  it('a pending tutor can do nothing: no posts, no uploads', async () => {
    const db = as('tutorP');
    await assertFails(setDoc(doc(db, 'public_posts/pp1'), pendingPost('tutorP', 'Pending', 'tutor')));
    await assertFails(setDoc(doc(db, 'content_items/pc1'), {
      subjectId: 's1', category: 'Notes', fileName: 'a.pdf',
      fileUrl: 'https://example.com/a.pdf', storagePath: 'x/a.pdf',
      isArchived: false, uploadedByTutorId: 'tutorP',
    }));
  });

  it('the Registrar cannot approve a tutor', async () => {
    await assertFails(updateDoc(doc(as('registrar1'), 'tutors/tutorP'), { status: 'active' }));
  });

  it('the Principal approves', async () => {
    await assertSucceeds(updateDoc(doc(as('principal1'), 'tutors/tutorP'), { status: 'active' }));
  });

  it('the Deputy Principal approves', async () => {
    await assertSucceeds(updateDoc(doc(as('deputy1'), 'tutors/tutorP'), { status: 'active' }));
  });

  it('the Bursar, an assistant, another tutor and the tutor themselves cannot approve', async () => {
    await assertFails(updateDoc(doc(as('bursar1'), 'tutors/tutorP'), { status: 'active' }));
    await assertFails(updateDoc(doc(as('regasst1'), 'tutors/tutorP'), { status: 'active' }));
    await assertFails(updateDoc(doc(as('tutor1'), 'tutors/tutorP'), { status: 'active' }));
    await assertFails(updateDoc(doc(as('tutorP'), 'tutors/tutorP'), { status: 'active' }));
    await assertFails(updateDoc(doc(as('registrar2'), 'tutors/tutorP'), { status: 'active' }));
  });

  it('approval changes only the status, and a pending tutor is not suspended or terminated', async () => {
    await assertFails(updateDoc(doc(as('registrar1'), 'tutors/tutorP'), { status: 'active', name: 'Renamed' }));
    await assertFails(updateDoc(doc(as('registrar1'), 'tutors/tutorP'), { status: 'suspended' }));
    await assertFails(updateDoc(doc(as('principal1'), 'tutors/tutorP'), { status: 'terminated' }));
  });

  it('an approved tutor can post under their name', async () => {
    await updateDoc(doc(as('principal1'), 'tutors/tutorP'), { status: 'active' });
    await assertSucceeds(setDoc(doc(as('tutorP'), 'public_posts/pp2'), pendingPost('tutorP', 'Pending', 'tutor')));
  });

  it('Principal level rejects a pending tutor by removing the record', async () => {
    await assertFails(deleteDoc(doc(as('bursar1'), 'tutors/tutorP')));
    await assertFails(deleteDoc(doc(as('regasst1'), 'tutors/tutorP')));
    await assertFails(deleteDoc(doc(as('tutor1'), 'tutors/tutorP')));
    await assertFails(deleteDoc(doc(as('tutorP'), 'tutors/tutorP')));
    await assertFails(deleteDoc(doc(as('registrar1'), 'tutors/tutorP')));
    await assertSucceeds(deleteDoc(doc(as('deputy1'), 'tutors/tutorP')));
  });

  it('the Principal can reject too, and an active tutor is not removable this way', async () => {
    await assertSucceeds(deleteDoc(doc(as('principal1'), 'tutors/tutorP')));
    await assertFails(deleteDoc(doc(as('registrar1'), 'tutors/tutor1')));
  });
});

describe('departed tutor audit and fresh start', () => {
  beforeEach(seedTerminated);

  const signOff = (extra = {}) => ({
    auditReviewedAt: serverTimestamp(),
    auditReviewedBy: 'registrar1',
    auditNote: 'Files checked',
    ...extra,
  });

  it('the Registrar signs off the audit of a terminated tutor', async () => {
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'tutors/gone_tutor'), signOff()));
  });

  it('the sign-off is the Registrar\'s (or an assistant\'s), for a terminated tutor only, with only its own fields', async () => {
    await assertFails(updateDoc(doc(as('principal1'), 'tutors/gone_tutor'), signOff({ auditReviewedBy: 'principal1' })));
    await assertFails(updateDoc(doc(as('bursar1'), 'tutors/gone_tutor'), signOff({ auditReviewedBy: 'bursar1' })));
    await assertFails(updateDoc(doc(as('registrar1'), 'tutors/tutor1'), signOff()));
    await assertFails(updateDoc(doc(as('registrar1'), 'tutors/gone_tutor'), signOff({ name: 'Renamed' })));
    await assertFails(updateDoc(doc(as('registrar1'), 'tutors/gone_tutor'), signOff({ auditReviewedBy: 'someone_else' })));
    await assertFails(updateDoc(doc(as('registrar1'), 'tutors/gone_tutor'), signOff({ auditNote: 'x'.repeat(501) })));
  });

  it('the sign-off does not let the Registrar reinstate or change the status', async () => {
    await assertFails(updateDoc(doc(as('registrar1'), 'tutors/gone_tutor'), signOff({ status: 'active' })));
  });

  it('reinstating clears the old assignments and any audit sign-off in the same batch', async () => {
    await updateDoc(doc(as('registrar1'), 'tutors/gone_tutor'), signOff());
    const db = as('director1');
    const batch = writeBatch(db);
    batch.update(doc(db, 'tutors/gone_tutor'), {
      ...reinstate('director1'),
      auditReviewedAt: deleteField(),
      auditReviewedBy: deleteField(),
      auditNote: deleteField(),
    });
    batch.delete(doc(db, 'tutor_assignments/gone_tutor_s1'));
    await assertSucceeds(batch.commit());
  });

  it('the Principal cannot delete the assignments of an active tutor', async () => {
    await assertFails(deleteDoc(doc(as('principal1'), 'tutor_assignments/tutor1_s1')));
  });

  it('while the tutor stays terminated the old assignments stay put for the Registrar', async () => {
    await assertFails(deleteDoc(doc(as('bursar1'), 'tutor_assignments/gone_tutor_s1')));
    await assertSucceeds(deleteDoc(doc(as('registrar1'), 'tutor_assignments/gone_tutor_s1')));
  });
});

describe('narrower tutor and assignment reads', () => {
  it('a tutor reads their own profile but not another tutor\'s', async () => {
    await assertSucceeds(getDoc(doc(as('tutor1'), 'tutors/tutor1')));
    await assertFails(getDoc(doc(as('tutor1'), 'tutors/tutor3')));
    await assertFails(getDocs(collection(as('tutor1'), 'tutors')));
  });

  it('active staff read every tutor profile', async () => {
    await assertSucceeds(getDocs(collection(as('registrar1'), 'tutors')));
    await assertSucceeds(getDocs(collection(as('principal1'), 'tutors')));
    await assertSucceeds(getDoc(doc(as('deputy1'), 'tutors/tutor1')));
  });

  it('a suspended staff member reads no tutor profiles', async () => {
    await assertFails(getDocs(collection(as('registrar2'), 'tutors')));
  });

  it('a tutor reads their own assignments, one by one or as a query', async () => {
    await assertSucceeds(getDoc(doc(as('tutor1'), 'tutor_assignments/tutor1_s1')));
    // Not assigned to this subject: the answer is "not found", not an error.
    const none = await assertSucceeds(getDoc(doc(as('tutor1'), 'tutor_assignments/tutor1_s9')));
    assert.strictEqual(none.exists(), false);
    await assertSucceeds(getDocs(query(collection(as('tutor1'), 'tutor_assignments'), where('tutorId', '==', 'tutor1'))));
  });

  it('a tutor cannot read another tutor\'s assignments or list them all', async () => {
    await assertFails(getDoc(doc(as('tutor3'), 'tutor_assignments/tutor1_s1')));
    await assertFails(getDocs(query(collection(as('tutor3'), 'tutor_assignments'), where('tutorId', '==', 'tutor1'))));
    await assertFails(getDocs(collection(as('tutor3'), 'tutor_assignments')));
  });

  it('staff list assignments by subject', async () => {
    await assertSucceeds(getDocs(query(collection(as('registrar1'), 'tutor_assignments'), where('subjectId', '==', 's1'))));
  });
});


describe('Student numbers: the public way in, and no duplicates', () => {
  const r = () => as('registrar1');
  const admit = (extra = {}) => ({
    studentNumber: 'ADM-JULY26-DNE-024', name: 'New', status: 'active',
    intake: 'JULY26', ...extra,
  });
  const entry = (extra = {}) => ({ studentNumber: 'ADM-JULY26-DNE-024', studentId: 'n1', ...extra });
  const KEY = numberKey('ADM-JULY26-DNE-024');

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'intakes/JULY26'), { label: 'JULY26', admissionOpen: true, uhpabVerified: false, sets: {} });
      await setDoc(doc(db, 'students/old1'), { personId: 'old1', studentNumber: 'ADM-JULY25-DNE-001', name: 'Old', status: 'active', intake: 'JULY26' });
      await setDoc(doc(db, `student_numbers/${numberKey('ADM-JULY25-DNE-001')}`), { studentNumber: 'ADM-JULY25-DNE-001', studentId: 'old1' });
    });
  });

  it('a student record is refused without its number reserved in the same batch', async () => {
    await assertFails(setDoc(doc(r(), 'students/n1'), withPerson('n1', admit())));
    await assertSucceeds(admitStudent(doc(r(), 'students/n1'), withPerson('n1', admit())));
  });

  it('a number already taken cannot be admitted again, and nothing is saved', async () => {
    await assertSucceeds(admitStudent(doc(r(), 'students/n1'), withPerson('n1', admit())));
    await assertFails(admitStudent(doc(r(), 'students/n2'), withPerson('n2', admit())));
    let saved = true;
    await env.withSecurityRulesDisabled(async (ctx) => {
      saved = (await getDoc(doc(ctx.firestore(), 'students/n2'))).exists();
    });
    assert.strictEqual(saved, false);
    // A number from before the index is taken too, once it has been backfilled.
    await assertFails(admitStudent(doc(r(), 'students/n3'),
      withPerson('n3', admit({ studentNumber: 'ADM-JULY25-DNE-001' }))));
  });

  it('a number with a slash reserves a safe key', async () => {
    await assertSucceeds(admitStudent(doc(r(), 'students/s1'),
      withPerson('s1', admit({ studentNumber: 'N2026/0012' }))));
    await assertSucceeds(getDoc(doc(r(), 'student_numbers/N2026_0012')));
  });

  it('the reservation must match its student, and cannot be made alone or by others', async () => {
    // Alone: no student record in the batch.
    await assertFails(setDoc(doc(r(), `student_numbers/${KEY}`), entry()));
    // Pointing at a record that has another number.
    const db = r();
    const wrong = writeBatch(db);
    wrong.set(doc(db, 'students/n1'), withPerson('n1', admit({ studentNumber: 'ADM-JULY26-DNE-030' })));
    wrong.set(doc(db, `student_numbers/${KEY}`), entry());
    await assertFails(wrong.commit());
    // Under a key that is not the number's.
    const odd = writeBatch(db);
    odd.set(doc(db, 'students/n1'), withPerson('n1', admit()));
    odd.set(doc(db, 'student_numbers/N_OTHER'), entry());
    await assertFails(odd.commit());
    // Extra fields.
    const extra = writeBatch(db);
    extra.set(doc(db, 'students/n1'), withPerson('n1', admit()));
    extra.set(doc(db, `student_numbers/${KEY}`), entry({ note: 'x' }));
    await assertFails(extra.commit());
    // Assistants may reserve a number while the Registrar's Auto-verify is on
    // (see Phase 5, students); nobody else may.
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'askari1', 'tutor1']) {
      const other = as(uid);
      const b = writeBatch(other);
      b.set(doc(other, 'students/n1'), withPerson('n1', admit()));
      b.set(doc(other, `student_numbers/${KEY}`), entry());
      await assertFails(b.commit());
    }
  });

  it('a reservation is never changed or deleted', async () => {
    const old = `student_numbers/${numberKey('ADM-JULY25-DNE-001')}`;
    await assertFails(updateDoc(doc(r(), old), { studentId: 'someone-else' }));
    await assertFails(deleteDoc(doc(r(), old)));
    await assertFails(setDoc(doc(r(), old), { studentNumber: 'ADM-JULY25-DNE-001', studentId: 'old1' }));
  });

  it('a student number never changes on its record', async () => {
    await assertFails(updateDoc(doc(r(), 'students/old1'), { studentNumber: 'ADM-JULY25-DNE-999' }));
    await assertSucceeds(updateDoc(doc(r(), 'students/old1'), { status: 'suspended' }));
  });

  it('staff can get a number and a student by ID, but only staff can list', async () => {
    const old = `student_numbers/${numberKey('ADM-JULY25-DNE-001')}`;
    const found = await assertSucceeds(getDoc(doc(r(), old)));
    assert.strictEqual(found.data().studentId, 'old1');
    await assertSucceeds(getDoc(doc(r(), 'students/old1')));
    // An unknown number is just empty, not an error.
    const none = await assertSucceeds(getDoc(doc(r(), 'student_numbers/N_NOPE')));
    assert.strictEqual(none.exists(), false);
    // Signed-out visitors and tutors read neither.
    for (const db of [anon(), as('tutor1')]) {
      await assertFails(getDoc(doc(db, old)));
      await assertFails(getDoc(doc(db, 'students/old1')));
    }

    for (const db of [anon(), as('tutor1')]) {
      await assertFails(getDocs(collection(db, 'students')));
      await assertFails(getDocs(collection(db, 'student_numbers')));
      await assertFails(getDocs(query(collection(db, 'students'), where('studentNumber', '==', 'ADM-JULY25-DNE-001'))));
    }
    for (const uid of ['registrar1', 'principal1', 'deputy1', 'bursar1', 'regasst1']) {
      await assertSucceeds(getDocs(collection(as(uid), 'students')));
      await assertSucceeds(getDocs(collection(as(uid), 'student_numbers')));
    }
  });
});

describe('staff applications', () => {
  const asUser = (uid, claims = {}) =>
    env.authenticatedContext(uid, { email: `${uid}@example.com`, ...claims }).firestore();
  const application = (uid, fields = {}) => ({
    name: 'Mary Matron',
    email: `${uid}@example.com`,
    phone: '0700000000',
    position: 'Matron',
    description: '',
    isOther: false,
    status: 'pending',
    verified: false,
    createdAt: serverTimestamp(),
    ...fields,
  });
  const appRef = (db, uid) => doc(db, `staff_applications/${uid}`);

  it('a new person can apply for themselves, as pending', async () => {
    await assertSucceeds(setDoc(appRef(asUser('applicant1'), 'applicant1'), application('applicant1')));
  });

  it('nobody can apply for someone else, or while signed out', async () => {
    await assertFails(setDoc(appRef(asUser('applicant1'), 'applicant2'), application('applicant2')));
    await assertFails(setDoc(appRef(anon(), 'applicant1'), application('applicant1')));
  });

  it('cannot apply before the school is set up', async () => {
    await env.clearFirestore();
    await assertFails(setDoc(appRef(asUser('applicant1'), 'applicant1'), application('applicant1')));
  });

  it('cannot apply as approved, verified or with extra fields', async () => {
    const db = asUser('applicant1');
    await assertFails(setDoc(appRef(db, 'applicant1'), application('applicant1', { status: 'active' })));
    await assertFails(setDoc(appRef(db, 'applicant1'), application('applicant1', { verified: true })));
    await assertFails(setDoc(appRef(db, 'applicant1'), application('applicant1', { role: 'principal' })));
    // A fixed past time, never "now": the rule needs createdAt to equal the
    // server's request.time, and a client clock reading taken a moment ago
    // can land on the very same millisecond and wrongly pass.
    await assertFails(setDoc(appRef(db, 'applicant1'), application('applicant1', { createdAt: new Date('2020-01-01T00:00:00Z') })));
  });

  it('cannot use a different email from the sign-in', async () => {
    await assertFails(setDoc(appRef(asUser('applicant1'), 'applicant1'),
      application('applicant1', { email: 'other@example.com' })));
  });

  it('cannot apply for a senior position', async () => {
    for (const position of ['Principal', 'deputy principal', ' Registrar ', 'BURSAR', 'Director']) {
      await assertFails(setDoc(appRef(asUser('applicant1'), 'applicant1'), application('applicant1', { position })));
    }
  });

  it('cannot apply when already staff or a tutor', async () => {
    await assertFails(setDoc(appRef(asUser('registrar1'), 'registrar1'), application('registrar1')));
    await assertFails(setDoc(appRef(asUser('tutor1'), 'tutor1'), application('tutor1')));
  });

  it('only the applicant and Principal level can read an application', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(appRef(ctx.firestore(), 'applicant1'), { ...application('applicant1'), createdAt: new Date() });
    });
    await assertSucceeds(getDoc(appRef(asUser('applicant1'), 'applicant1')));
    await assertSucceeds(getDoc(appRef(as('principal1'), 'applicant1')));
    await assertSucceeds(getDoc(appRef(as('deputy1'), 'applicant1')));
    await assertFails(getDoc(appRef(asUser('applicant2'), 'applicant1')));
    await assertFails(getDoc(appRef(as('registrar1'), 'applicant1')));
    await assertFails(getDoc(appRef(as('tutor1'), 'applicant1')));
    await assertSucceeds(getDocs(collection(as('principal1'), 'staff_applications')));
    await assertFails(getDocs(collection(as('registrar1'), 'staff_applications')));
  });

  it('the applicant can mark the email verified only when Firebase says it is', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(appRef(ctx.firestore(), 'applicant1'), { ...application('applicant1'), createdAt: new Date() });
    });
    await assertFails(updateDoc(appRef(asUser('applicant1'), 'applicant1'), { verified: true }));
    await assertFails(updateDoc(appRef(asUser('applicant1', { email_verified: true }), 'applicant1'),
      { verified: true, status: 'active' }));
    await assertFails(updateDoc(appRef(asUser('applicant2', { email_verified: true }), 'applicant1'), { verified: true }));
    await assertSucceeds(updateDoc(appRef(asUser('applicant1', { email_verified: true }), 'applicant1'), { verified: true }));
  });

  const seed = async (fields = {}) => env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(appRef(ctx.firestore(), 'applicant1'),
      { ...application('applicant1', { verified: true }), createdAt: new Date(), ...fields });
  });
  const staffRecord = (by, fields = {}) => ({
    name: 'Mary Matron',
    email: 'applicant1@example.com',
    role: 'staffMember',
    position: 'Matron',
    status: 'active',
    createdAt: serverTimestamp(),
    createdBy: by,
    ...fields,
  });
  const approve = (uid, fields) => {
    const db = as(uid);
    const batch = writeBatch(db);
    batch.set(doc(db, 'staff/applicant1'), staffRecord(uid, fields));
    batch.delete(appRef(db, 'applicant1'));
    return batch.commit();
  };

  it('the Principal and Deputy approve a verified application, with roles', async () => {
    await seed();
    await assertSucceeds(approve('principal1', { roles: ['bursarAssistant'] }));
    await seed();
    await env.withSecurityRulesDisabled(async (ctx) => deleteDoc(doc(ctx.firestore(), 'staff/applicant1')));
    await assertSucceeds(approve('deputy1'));
  });

  it('approval may carry the applicant\'s own phone, and no other', async () => {
    await seed();
    await assertSucceeds(approve('principal1', { phone: '0700000000' }));
    await seed();
    await env.withSecurityRulesDisabled(async (ctx) => deleteDoc(doc(ctx.firestore(), 'staff/applicant1')));
    await assertFails(approve('principal1', { phone: '0799999999' }));
  });

  it('the Registrar, the Bursar and the applicant cannot approve', async () => {
    await seed();
    for (const uid of ['registrar1', 'bursar1', 'tutor1']) {
      await assertFails(approve(uid));
    }
    const db = asUser('applicant1');
    await assertFails(setDoc(doc(db, 'staff/applicant1'), staffRecord('applicant1')));
  });

  it('approval needs a verified, waiting application', async () => {
    await seed({ verified: false });
    await assertFails(approve('principal1'));
    await seed({ status: 'rejected' });
    await assertFails(approve('principal1'));
    await env.withSecurityRulesDisabled(async (ctx) => deleteDoc(appRef(ctx.firestore(), 'applicant1')));
    await assertFails(approve('principal1'));
  });

  it('approval cannot change the name or email, or make a senior role', async () => {
    await seed();
    await assertFails(approve('principal1', { name: 'Someone Else' }));
    await assertFails(approve('principal1', { email: 'other@example.com' }));
    await assertFails(approve('principal1', { role: 'registrar' }));
    await assertFails(approve('principal1', { position: 'Principal' }));
    await assertFails(approve('principal1', { roles: ['principal'] }));
    await assertFails(approve('principal1', { roles: ['publisher', 'bursarAssistant', 'registrarAssistant', 'publisher'] }));
  });

  it('an application cannot be deleted without creating the staff record', async () => {
    await seed();
    await assertFails(deleteDoc(appRef(as('principal1'), 'applicant1')));
    await assertFails(deleteDoc(appRef(asUser('applicant1'), 'applicant1')));
  });

  const reject = (uid, fields = {}) => updateDoc(appRef(as(uid), 'applicant1'), {
    status: 'rejected', rejectionReason: 'Not a staff member', decidedBy: uid, decidedAt: serverTimestamp(), ...fields,
  });

  it('the Principal and Deputy reject with a reason; others cannot', async () => {
    await seed();
    await assertFails(reject('registrar1'));
    await assertFails(reject('principal1', { rejectionReason: '' }));
    await assertFails(reject('principal1', { decidedBy: 'deputy1' }));
    await assertSucceeds(reject('principal1'));
    await seed();
    await assertSucceeds(reject('deputy1'));
  });

  it('a rejected applicant can correct the details and apply again, nothing more', async () => {
    await seed({ status: 'rejected', rejectionReason: 'Wrong title' });
    const ref = appRef(asUser('applicant1'), 'applicant1');
    await assertFails(updateDoc(ref, { status: 'pending', verified: false }));
    await assertFails(updateDoc(ref, { status: 'pending', position: 'Principal' }));
    await assertFails(updateDoc(ref, { status: 'active' }));
    await assertFails(updateDoc(appRef(asUser('applicant2'), 'applicant1'), { status: 'pending' }));
    await assertSucceeds(updateDoc(ref, { status: 'pending', position: 'Cook', phone: '0711111111' }));
  });

  it('a waiting application cannot be edited by its applicant', async () => {
    await seed();
    await assertFails(updateDoc(appRef(asUser('applicant1'), 'applicant1'), { position: 'Cook' }));
  });
});

describe('signed documents (Plan 1, phase 5)', () => {
  const ref = (db, id = 'd1') => doc(db, 'signed_documents', id);
  const names = { registrar1: 'Registrar', regasst1: 'RegAsst', principal1: 'Principal', deputy1: 'Deputy' };
  // The caller's own stamp: a preparer's typed signature, or a boss's mark.
  const stampOf = (uid, extra = {}) => ({
    uid, name: names[uid] ?? 'Someone', position: 'Staff', initials: 'AB', at: serverTimestamp(), ...extra,
  });
  const prep = (uid = 'registrar1') => stampOf(uid, { type: 'typed' });
  const mark = (uid = 'registrar1') => stampOf(uid, { mark: 'verified' });
  const fresh = (uid = 'registrar1', extra = {}) => ({
    kind: 'result_slip', studentNumber: 'X', studentName: 'Student', title: 'Slip',
    content: '{}', status: 'draft', createdBy: uid, createdByName: names[uid] ?? 'Someone',
    signerUid: null, signerName: null, signatures: [], preparedBy: prep(uid), returnReason: null,
    releasedAt: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
  });
  const sig = (uid, name, position, signedAt = new Date()) => ({ uid, name, position, initials: 'AB', type: 'typed', signedAt });
  // New wording, as the app writes it: signatures and the mark cleared, the editor stamped.
  const edited = (extra = {}, uid = 'registrar1') => ({
    content: '{"a":1}', signatures: [], status: 'draft', returnReason: null,
    preparedBy: prep(uid), verifiedBy: null, updatedAt: serverTimestamp(), ...extra,
  });
  const old = (uid, name, position) => ({ uid, name, position, signedAt: new Date() });

  const seed = async (data, id = 'd1') => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'signed_documents', id), {
        kind: 'result_slip', studentNumber: 'X', studentName: 'Student', title: 'Slip',
        content: '{}', status: 'draft', createdBy: 'registrar1', createdByName: 'Registrar',
        signerUid: null, signerName: null, signatures: [], returnReason: null,
        releasedAt: null, createdAt: new Date(), updatedAt: new Date(), ...data,
      });
    });
  };
  const withSigner = { signerUid: 'principal1', signerName: 'Principal', status: 'awaiting_signature' };
  const reg = old('registrar1', 'Registrar', 'Academic Registrar');
  const pri = old('principal1', 'Principal', 'Principal');

  it('the registrar creates a draft; others cannot, nor a signed or released start', async () => {
    await assertSucceeds(setDoc(ref(as('registrar1')), fresh()));
    await assertSucceeds(setDoc(ref(as('regasst1'), 'd2'), fresh('regasst1')));
    for (const uid of ['principal1', 'bursar1', 'tutor1', 'registrar2']) {
      await assertFails(setDoc(ref(as(uid), 'd3'), fresh(uid)));
    }
    await assertFails(setDoc(ref(as('registrar1'), 'd4'), fresh('registrar1', { status: 'released' })));
    await assertFails(setDoc(ref(as('registrar1'), 'd5'), fresh('registrar1', { signatures: [old('registrar1', 'Registrar', 'R')] })));
    await assertFails(setDoc(ref(as('registrar1'), 'd6'), fresh('registrar1', { signerUid: 'principal1' })));
    await assertFails(setDoc(ref(as('registrar1'), 'd7'), fresh('registrar1', { kind: 'other' })));
  });

  it('the registrar signs once, as themselves, with their own name', async () => {
    await seed({});
    await assertFails(updateDoc(ref(as('registrar1')), { signatures: [sig('registrar1', 'Someone Else', 'Academic Registrar')], updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(as('registrar1')), { signatures: [sig('principal1', 'Principal', 'Principal')], updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref(as('registrar1')), { signatures: [sig('registrar1', 'Registrar', 'Academic Registrar')], updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(as('registrar1')), { signatures: [reg, sig('registrar1', 'Registrar', 'Academic Registrar')], updatedAt: serverTimestamp() }));
  });

  it('a signature cannot be back-dated or dated in the future', async () => {
    await seed({});
    const day = 24 * 60 * 60 * 1000;
    const at = (offset) => new Date(Date.now() + offset);
    await assertFails(updateDoc(ref(as('registrar1')), { signatures: [sig('registrar1', 'Registrar', 'Academic Registrar', at(-30 * day))], updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(as('registrar1')), { signatures: [sig('registrar1', 'Registrar', 'Academic Registrar', at(2 * day))], updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref(as('registrar1')), { signatures: [sig('registrar1', 'Registrar', 'Academic Registrar', at(-60 * 60 * 1000))], updatedAt: serverTimestamp() }));
  });

  it('an assistant, the principal and others cannot sign as the registrar', async () => {
    await seed({});
    await assertFails(updateDoc(ref(as('regasst1')), { signatures: [sig('regasst1', 'RegAsst', 'Deputy Registrar')], updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(as('principal1')), { signatures: [sig('principal1', 'Principal', 'Principal')], updatedAt: serverTimestamp() }));
  });

  it('registrar alone: sign, then release', async () => {
    await seed({ signatures: [] });
    await assertFails(updateDoc(ref(as('registrar1')), { status: 'released', releasedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
    await seed({ signatures: [reg] });
    await assertFails(updateDoc(ref(as('regasst1')), { status: 'released', releasedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref(as('registrar1')), { status: 'released', releasedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  });

  it('with a signer, no release until the signer has signed', async () => {
    await seed({ ...withSigner, signatures: [reg] });
    await assertFails(updateDoc(ref(as('registrar1')), { status: 'released', releasedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
    await seed({ ...withSigner, signatures: [reg, pri] });
    await assertSucceeds(updateDoc(ref(as('registrar1')), { status: 'released', releasedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  });

  it('the registrar adds the principal or the deputy, nobody else', async () => {
    await seed({});
    const set = (uid, name) => ({ signerUid: uid, signerName: name, status: 'awaiting_signature', returnReason: null, updatedAt: serverTimestamp() });
    await assertSucceeds(updateDoc(ref(as('registrar1')), set('principal1', 'Principal')));
    await assertSucceeds(updateDoc(ref(as('registrar1')), set('deputy1', 'Deputy')));
    await assertFails(updateDoc(ref(as('registrar1')), set('bursar1', 'Bursar')));
    await assertFails(updateDoc(ref(as('registrar1')), set('deputy2', 'Terminated')));
    await assertFails(updateDoc(ref(as('registrar1')), set('director1', 'Director1')));
    await assertFails(updateDoc(ref(as('registrar1')), set('principal1', 'Wrong Name')));
    await assertFails(updateDoc(ref(as('regasst1')), set('principal1', 'Principal')));
  });

  it('the signer can be changed or removed until they sign', async () => {
    await seed({ ...withSigner, signatures: [reg] });
    await assertSucceeds(updateDoc(ref(as('registrar1')), { signerUid: 'deputy1', signerName: 'Deputy', status: 'awaiting_signature', returnReason: null, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref(as('registrar1')), { signerUid: null, signerName: null, status: 'draft', returnReason: null, updatedAt: serverTimestamp() }));
    await seed({ ...withSigner, signatures: [reg, pri] });
    await assertFails(updateDoc(ref(as('registrar1')), { signerUid: null, signerName: null, status: 'draft', returnReason: null, updatedAt: serverTimestamp() }));
  });

  it('only the chosen signer signs, with their own name', async () => {
    await seed({ ...withSigner });
    await assertFails(updateDoc(ref(as('deputy1')), { signatures: [sig('deputy1', 'Deputy', 'Deputy Principal')], updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(as('principal1')), { signatures: [sig('principal1', 'Registrar', 'Principal')], updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref(as('principal1')), { signatures: [sig('principal1', 'Principal', 'Principal')], updatedAt: serverTimestamp() }));
  });

  it('the signer cannot sign a draft, a returned or a released document', async () => {
    for (const status of ['draft', 'returned', 'released']) {
      await seed({ ...withSigner, status });
      await assertFails(updateDoc(ref(as('principal1')), { signatures: [sig('principal1', 'Principal', 'Principal')], updatedAt: serverTimestamp() }));
    }
  });

  it('the signer returns it with a reason, and cannot return without one', async () => {
    await seed({ ...withSigner });
    await assertFails(updateDoc(ref(as('principal1')), { status: 'returned', returnReason: '', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(as('deputy1')), { status: 'returned', returnReason: 'No', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref(as('principal1')), { status: 'returned', returnReason: 'Wrong grade', updatedAt: serverTimestamp() }));
  });

  it('editing clears signatures; a document with a signer goes back to them', async () => {
    await seed({ signatures: [reg] });
    await assertFails(updateDoc(ref(as('registrar1')), { content: '{"a":1}', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(as('registrar1')), { content: '{"a":1}', signatures: [reg], status: 'draft', returnReason: null, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref(as('registrar1')), edited()));
    await seed({ ...withSigner, status: 'returned', returnReason: 'Fix', signatures: [reg] });
    await assertFails(updateDoc(ref(as('registrar1')), edited()));
    await assertSucceeds(updateDoc(ref(as('registrar1')), edited({ status: 'awaiting_signature' })));
  });

  it('a released document never changes and cannot be deleted', async () => {
    await seed({ status: 'released', signatures: [reg], releasedAt: new Date() });
    await assertFails(updateDoc(ref(as('registrar1')), edited()));
    await assertFails(updateDoc(ref(as('registrar1')), { title: 'Changed', updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(ref(as('registrar1'))));
  });

  it('an unreleased document can be deleted by the registrar only', async () => {
    await seed({});
    await assertFails(deleteDoc(ref(as('regasst1'))));
    await assertFails(deleteDoc(ref(as('principal1'))));
    await assertSucceeds(deleteDoc(ref(as('registrar1'))));
  });

  it('a signature needs initials and a typed type, and drawn ones are not accepted yet', async () => {
    await seed({});
    const sign = (s) => updateDoc(ref(as('registrar1')), { signatures: [s], updatedAt: serverTimestamp() });
    const good = sig('registrar1', 'Registrar', 'Academic Registrar');
    await assertFails(sign({ uid: good.uid, name: good.name, position: good.position, signedAt: good.signedAt }));
    await assertFails(sign({ ...good, type: 'drawn' }));
    await assertFails(sign({ ...good, type: 'scribble' }));
    await assertFails(sign({ ...good, initials: '' }));
    await assertFails(sign({ ...good, initials: 'ABCDEFG' }));
    await assertSucceeds(sign(good));
  });

  it('every new document carries its preparer\'s own typed stamp', async () => {
    const { preparedBy, ...without } = fresh();
    await assertFails(setDoc(ref(as('registrar1'), 'p1'), without));
    await assertFails(setDoc(ref(as('registrar1'), 'p2'), fresh('registrar1', { preparedBy: prep('regasst1') })));
    await assertFails(setDoc(ref(as('regasst1'), 'p3'), fresh('regasst1', { preparedBy: { ...prep('regasst1'), name: 'Someone Else' } })));
    await assertFails(setDoc(ref(as('regasst1'), 'p4'), fresh('regasst1', { preparedBy: { ...prep('regasst1'), type: 'drawn' } })));
    await assertFails(setDoc(ref(as('regasst1'), 'p5'), fresh('regasst1', { preparedBy: { ...prep('regasst1'), at: new Date() } })));
    await assertSucceeds(setDoc(ref(as('regasst1'), 'p6'), fresh('regasst1')));
  });

  it('the Registrar\'s signature on someone else\'s document carries the Registrar\'s verification mark', async () => {
    const signed = (extra = {}) => ({
      signatures: [sig('registrar1', 'Registrar', 'Academic Registrar')], updatedAt: serverTimestamp(), ...extra,
    });
    await seed({ preparedBy: { ...prep('regasst1'), at: new Date() } });
    await assertFails(updateDoc(ref(as('registrar1')), signed()));
    await assertFails(updateDoc(ref(as('registrar1')), signed({ verifiedBy: mark('regasst1') })));
    await assertFails(updateDoc(ref(as('registrar1')), signed({ verifiedBy: { ...mark('registrar1'), mark: 'approved' } })));
    await assertSucceeds(updateDoc(ref(as('registrar1')), signed({ verifiedBy: mark('registrar1') })));
  });

  it('the Registrar\'s own document, or one kept before stamps, takes no mark', async () => {
    const signed = (extra = {}) => ({
      signatures: [sig('registrar1', 'Registrar', 'Academic Registrar')], updatedAt: serverTimestamp(), ...extra,
    });
    await seed({ preparedBy: { ...prep('registrar1'), at: new Date() } });
    await assertFails(updateDoc(ref(as('registrar1')), signed({ verifiedBy: mark('registrar1') })));
    await assertSucceeds(updateDoc(ref(as('registrar1')), signed()));
    await seed({});
    await assertFails(updateDoc(ref(as('registrar1')), signed({ verifiedBy: mark('registrar1') })));
    await assertSucceeds(updateDoc(ref(as('registrar1')), signed()));
  });

  it('an assistant edits as the new preparer, which clears the signatures and the mark', async () => {
    await seed({ signatures: [reg], preparedBy: { ...prep('registrar1'), at: new Date() }, verifiedBy: { ...mark('registrar1'), at: new Date() } });
    await assertFails(updateDoc(ref(as('regasst1')), edited({}, 'registrar1')));
    await assertFails(updateDoc(ref(as('regasst1')), edited({ verifiedBy: mark('regasst1') }, 'regasst1')));
    await assertFails(updateDoc(ref(as('regasst1')), { content: '{"a":1}', signatures: [], status: 'draft', returnReason: null, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref(as('regasst1')), edited({}, 'regasst1')));
  });

  it('nobody signs, verifies or releases in the Registrar\'s place, whatever Auto-verify says', async () => {
    for (const registrar of [true, false]) {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'settings/autoVerify'), { registrar });
      });
      await seed({ preparedBy: { ...prep('regasst1'), at: new Date() } });
      await assertFails(updateDoc(ref(as('regasst1')), {
        signatures: [sig('regasst1', 'RegAsst', 'Deputy Registrar')],
        verifiedBy: mark('regasst1'), updatedAt: serverTimestamp(),
      }));
      await assertFails(updateDoc(ref(as('regasst1')), { verifiedBy: mark('regasst1'), updatedAt: serverTimestamp() }));
      await seed({ signatures: [reg] });
      await assertFails(updateDoc(ref(as('regasst1')), { status: 'released', releasedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
      await seed({ ...withSigner, signatures: [reg] });
      await assertFails(updateDoc(ref(as('principal1')), { status: 'released', releasedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
    }
  });

  it('who reads: registrar side, the chosen signer, and released ones for the principal level', async () => {
    await seed({ ...withSigner }, 'waiting');
    await seed({ status: 'released', signatures: [reg], releasedAt: new Date() }, 'done');
    await seed({}, 'plain');
    await assertSucceeds(getDoc(ref(as('registrar1'), 'waiting')));
    await assertSucceeds(getDoc(ref(as('regasst1'), 'plain')));
    await assertSucceeds(getDoc(ref(as('principal1'), 'waiting')));
    await assertFails(getDoc(ref(as('deputy1'), 'waiting')));
    await assertSucceeds(getDoc(ref(as('deputy1'), 'done')));
    await assertFails(getDoc(ref(as('principal1'), 'plain')));
    for (const uid of ['bursar1', 'tutor1', 'director1', 'registrar2']) {
      await assertFails(getDoc(ref(as(uid), 'done')));
    }
    await assertFails(getDoc(ref(anon(), 'done')));
  });

  it('the registrar lists only the active principal and deputy to pick a signer', async () => {
    const staff = collection(as('registrar1'), 'staff');
    await assertSucceeds(getDocs(query(staff, where('role', 'in', ['principal', 'deputyPrincipal']), where('status', '==', 'active'))));
    await assertFails(getDocs(query(staff, where('role', 'in', ['principal', 'deputyPrincipal']))));
    await assertFails(getDocs(staff));
    await assertFails(getDocs(query(collection(as('bursar1'), 'staff'), where('role', 'in', ['principal', 'deputyPrincipal']), where('status', '==', 'active'))));
  });

  it('the registrar sends a signature request; the signer sends a return notice', async () => {
    const notice = (from, to, kind) => ({
      toUid: to, kind, title: 'Document', body: 'Please look.', fromUid: from,
      fromName: 'X', createdAt: serverTimestamp(), readAt: null,
    });
    await assertSucceeds(setDoc(doc(as('registrar1'), 'notices', 'sd1'), notice('registrar1', 'principal1', 'signature_request')));
    await assertFails(setDoc(doc(as('regasst1'), 'notices', 'sd2'), notice('regasst1', 'principal1', 'signature_request')));
    await assertFails(setDoc(doc(as('tutor1'), 'notices', 'sd3'), notice('tutor1', 'principal1', 'signature_request')));
    await assertSucceeds(setDoc(doc(as('principal1'), 'notices', 'sd4'), notice('principal1', 'registrar1', 'document_returned')));
    await assertSucceeds(setDoc(doc(as('deputy1'), 'notices', 'sd5'), notice('deputy1', 'registrar1', 'document_returned')));
    await assertFails(setDoc(doc(as('registrar1'), 'notices', 'sd6'), notice('registrar1', 'principal1', 'document_returned')));
  });
});

describe('closing registration (Plan 2, phase 1)', () => {
  const asUser = (uid) =>
    env.authenticatedContext(uid, { email: `${uid}@example.com` }).firestore();
  const regRef = (db) => doc(db, 'system/registration');
  const sw = (uid, open = false, extra = {}) => ({
    open, changedBy: uid, changedAt: serverTimestamp(), ...extra,
  });
  const close = async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'system/registration'), {
        open: false, changedBy: 'principal1', changedAt: new Date(),
      });
    });
  };
  const tutor = { name: 'New Tutor', email: 'newtutor@example.com', status: 'pending' };
  const application = (uid) => ({
    name: 'Mary Matron', email: `${uid}@example.com`, phone: '0700000000',
    position: 'Matron', description: '', isOther: false, status: 'pending',
    verified: false, createdAt: serverTimestamp(),
  });

  it('only the principal or deputy close and reopen it', async () => {
    await assertSucceeds(setDoc(regRef(as('principal1')), sw('principal1')));
    await assertSucceeds(setDoc(regRef(as('deputy1')), sw('deputy1', true)));
    for (const uid of ['registrar1', 'bursar1', 'tutor1', 'director1', 'regasst1', 'deputy2']) {
      await assertFails(setDoc(regRef(as(uid)), sw(uid)));
    }
    await assertFails(setDoc(regRef(anon()), sw('principal1')));
  });

  it('the switch must be well formed, and cannot be deleted', async () => {
    const db = as('principal1');
    await assertFails(setDoc(regRef(db), sw('principal1', 'no')));
    await assertFails(setDoc(regRef(db), sw('deputy1')));
    await assertFails(setDoc(regRef(db), sw('principal1', false, { changedAt: new Date() })));
    await assertFails(setDoc(regRef(db), sw('principal1', false, { note: 'x' })));
    await assertSucceeds(setDoc(regRef(db), sw('principal1')));
    await assertFails(deleteDoc(regRef(db)));
  });

  it('anyone can read the switch, but nobody can list system', async () => {
    await close();
    await assertSucceeds(getDoc(regRef(anon())));
    await assertFails(getDocs(collection(anon(), 'system')));
  });

  it('open by default: tutors and staff can register', async () => {
    await assertSucceeds(setDoc(doc(asUser('newtutor'), 'tutors/newtutor'), tutor));
    await assertSucceeds(setDoc(doc(asUser('applicant1'), 'staff_applications/applicant1'), application('applicant1')));
  });

  it('closed: no new tutor and no new staff application', async () => {
    await close();
    await assertFails(setDoc(doc(asUser('newtutor'), 'tutors/newtutor'), tutor));
    await assertFails(setDoc(doc(asUser('applicant1'), 'staff_applications/applicant1'), application('applicant1')));
  });

  it('closed: the principal still adds the deputy, registrar and bursar', async () => {
    await close();
    await assertSucceeds(setDoc(doc(as('principal1'), 'staff/newreg'), newStaff('principal1', 'registrar')));
  });

  it('reopened: registration works again', async () => {
    await close();
    await assertSucceeds(setDoc(regRef(as('deputy1')), sw('deputy1', true)));
    await assertSucceeds(setDoc(doc(asUser('newtutor'), 'tutors/newtutor'), tutor));
  });
});

describe('the Principal\'s Auto-verify and the Deputy', () => {
  const turn = (by, on) => setDoc(doc(as(by), 'settings/autoVerify'),
    { principal: on, updatedBy: by, updatedAt: serverTimestamp() }, { merge: true });
  const suspend = (by) => updateDoc(doc(as(by), 'staff/bursar1'),
    { status: 'suspended', updatedBy: by, updatedAt: serverTimestamp() });
  const request = (by, senior = 'principal') => setDoc(doc(as(by), 'pending_actions/dep1'), {
    senior, type: 'staff.status', target: 'bursar1', summary: 'Suspend Bursar',
    payload: { staffId: 'bursar1', status: 'suspended' }, requestedBy: by,
    requestedByName: 'Deputy', status: 'pending', reason: '',
    createdAt: serverTimestamp(), decidedBy: null, decidedAt: null,
  });

  it('only the Principal sets the switch', async () => {
    await assertFails(turn('deputy1', false));
    await assertFails(turn('registrar1', false));
    await assertSucceeds(turn('principal1', false));
  });

  it('on by default: the Deputy writes directly', async () => {
    await assertSucceeds(suspend('deputy1'));
  });

  it('off: the Deputy cannot write, the Principal still can', async () => {
    await assertSucceeds(turn('principal1', false));
    await assertFails(suspend('deputy1'));
    await assertFails(updateDoc(doc(as('deputy1'), 'tutors/tutor1'), { status: 'suspended' }));
    await assertFails(setDoc(doc(as('deputy1'), 'system/registration'),
      { open: false, changedBy: 'deputy1', changedAt: serverTimestamp() }));
    await assertSucceeds(getDocs(collection(as('deputy1'), 'staff')));
    await assertSucceeds(suspend('principal1'));
  });
});


describe('Phase 5, students: the Registrar\'s assistants', () => {
  const stamp = (uid) => ({ updatedBy: uid, updatedAt: serverTimestamp() });
  const switches = async (data) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'settings/autoVerify'), data);
    });
  };
  const OLD_NUMBER = 'ADM-JULY26-CN-009';
  const NEW_NUMBER = 'ADM-JAN27-CN-004';
  const person = 'pers1';
  const newIntake = (label = 'JAN28') => ({
    label, admissionOpen: true, uhpabVerified: false, sets: {},
    createdBy: 'regasst1', createdAt: serverTimestamp(),
  });
  const admit = (extra = {}) => ({
    personId: 'a1', studentNumber: 'ADM-JULY26-DNE-024', name: 'New', status: 'active',
    intake: 'JULY26', setNumber: 15, ...extra,
  });
  const reentry = () => ({
    personId: person, reentryOf: person, studentNumber: NEW_NUMBER,
    name: 'Stu', status: 'active', intake: 'JAN27', setNumber: 15.5,
    programType: 'certificateNursing', year: 1, semester: 1,
  });
  const bio = (uid) => ({
    dateOfBirth: '2006-03-14', district: 'Gulu', village: 'Pece',
    primarySchool: 'P', secondarySchool: 'S', ...stamp(uid),
  });
  const movement = (uid) => ({
    kind: 'pushback', personId: person, studentName: 'Stu', fromNumber: OLD_NUMBER,
    toNumber: NEW_NUMBER, fromSet: 15, toSet: 15.5, toYear: 1, toSemester: 1,
    reason: 'Papers failed.', createdBy: uid, createdAt: serverTimestamp(),
  });
  // One batch, as the app does it.
  const reenter = (uid) => {
    const db = as(uid);
    const batch = writeBatch(db);
    batch.set(doc(db, 'students/n1'), reentry());
    batch.set(doc(db, `student_numbers/${numberKey(NEW_NUMBER)}`), { studentNumber: NEW_NUMBER, studentId: 'n1' });
    batch.set(doc(db, `student_bio/N_${NEW_NUMBER}`), bio(uid));
    batch.update(doc(db, `students/${person}`), { status: 'archived', movedTo: NEW_NUMBER, movedToId: 'n1' });
    batch.set(doc(db, `student_movements/${person}/events/m1`), movement(uid));
    return batch.commit();
  };
  const formats = (uid) => setDoc(doc(as(uid), 'settings/studentNumber'), { formats: ['##-@@@'], ...stamp(uid) });

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'intakes/JULY26'), { label: 'JULY26', admissionOpen: true, uhpabVerified: false, sets: {} });
      await setDoc(doc(db, 'intakes/JAN27'), { label: 'JAN27', admissionOpen: false, uhpabVerified: true, sets: { certificate: 16 } });
      await setDoc(doc(db, `students/${person}`), { personId: person, studentNumber: OLD_NUMBER, name: 'Stu', programType: 'certificateNursing', status: 'pushedBack', intake: 'JULY26', setNumber: 15 });
    });
  });

  it('an assistant opens an intake, closes admission, types the sets and verifies, while Auto-verify is on', async () => {
    const a = as('regasst1');
    await assertSucceeds(setDoc(doc(a, 'intakes/JAN28'), newIntake()));
    await assertSucceeds(updateDoc(doc(a, 'intakes/JAN28'), { admissionOpen: false, ...stamp('regasst1') }));
    await assertSucceeds(updateDoc(doc(a, 'intakes/JAN28'), { sets: { certificate: 17 }, ...stamp('regasst1') }));
    await assertSucceeds(updateDoc(doc(a, 'intakes/JULY26'), { uhpabVerified: true, admissionOpen: false, ...stamp('regasst1') }));
    // The intake rules still hold for an assistant.
    await assertFails(updateDoc(doc(a, 'intakes/JULY26'), { admissionOpen: true, ...stamp('regasst1') }));
    await assertFails(deleteDoc(doc(a, 'intakes/JAN28')));
  });

  it('an assistant admits a student while Auto-verify is on, to an open intake only', async () => {
    await assertSucceeds(admitStudent(doc(as('regasst1'), 'students/a1'), admit()));
    await assertFails(admitStudent(doc(as('regasst1'), 'students/a2'), admit({ personId: 'a2', studentNumber: 'ADM-JULY26-DNE-025', intake: 'JAN27' })));
  });

  it('an assistant re-enters a held student in one batch, and only that closes the old record', async () => {
    await assertSucceeds(reenter('regasst1'));
    const a = as('regasst1');
    await assertFails(updateDoc(doc(a, `students/${person}`), { status: 'active' }));
    await assertFails(updateDoc(doc(a, 'students/n1'), { name: 'Renamed' }));
  });

  it('an assistant sets the student number format but cannot delete it', async () => {
    await assertSucceeds(formats('regasst1'));
    await assertFails(deleteDoc(doc(as('regasst1'), 'settings/studentNumber')));
    await assertSucceeds(deleteDoc(doc(as('registrar1'), 'settings/studentNumber')));
  });

  it('an assistant may create and edit a student bio', async () => {
    await assertSucceeds(setDoc(doc(as('regasst1'), 'student_bio/PN12345'), bio('regasst1')));
    await assertSucceeds(updateDoc(doc(as('regasst1'), 'student_bio/PN12345'), { district: 'Kampala', ...stamp('regasst1') }));
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'student_bio/PN12345'), { district: 'Kampala', ...stamp('registrar1') }));
  });

  it('with the Registrar\'s Auto-verify off, none of these writes is allowed to an assistant', async () => {
    await switches({ registrar: false });
    const a = as('regasst1');
    await assertFails(setDoc(doc(a, 'intakes/JAN28'), newIntake()));
    await assertFails(updateDoc(doc(a, 'intakes/JULY26'), { admissionOpen: false, ...stamp('regasst1') }));
    await assertFails(updateDoc(doc(a, 'intakes/JULY26'), { sets: { certificate: 17 }, ...stamp('regasst1') }));
    await assertFails(admitStudent(doc(a, 'students/a1'), admit()));
    await assertFails(reenter('regasst1'));
    await assertFails(formats('regasst1'));
    await assertFails(setDoc(doc(a, 'student_bio/PN12345'), bio('regasst1')));
    await assertFails(setDoc(doc(a, `student_movements/${person}/events/m1`), movement('regasst1')));
    // The Registrar still can.
    await assertSucceeds(admitStudent(doc(as('registrar1'), 'students/a1'), admit()));
    await assertSucceeds(reenter('registrar1'));
  });

  it('nobody else gains these powers', async () => {
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'bursarasst1', 'askari1']) {
      await assertFails(setDoc(doc(as(uid), 'intakes/JAN28'), newIntake()));
      await assertFails(formats(uid));
      await assertFails(reenter(uid));
    }
  });
});


describe('Phase 5, batch 4: students\' status, bio data and the Discipline inbox for assistants', () => {
  const stamp = (uid) => ({ updatedBy: uid, updatedAt: serverTimestamp() });
  const switches = async (data) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'settings/autoVerify'), data);
    });
  };
  const rec = { personId: 'st4', studentNumber: 'ADM-JULY26-CN-044', name: 'Stu', programType: 'certificateNursing', status: 'active', intake: 'JULY26', setNumber: 15 };
  const leaving = (uid, status) => {
    const db = as(uid);
    const batch = writeBatch(db);
    batch.update(doc(db, 'students/st4'), { status });
    batch.set(doc(db, 'student_movements/st4/events/e1'), {
      kind: 'termination', personId: 'st4', studentName: 'Stu', fromNumber: rec.studentNumber,
      reason: 'Course terminated.', createdBy: uid, createdAt: serverTimestamp(),
    });
    return batch.commit();
  };
  const report = { studentNumber: 'ABC/1', studentName: 'Stu', date: '2026-12-01', offence: 'Late', action: '',
    reportedBy: 'tutor1', reportedByName: 'T', reportedByRole: 'tutor', createdAt: new Date(), state: 'pending',
    outcome: '', decidedBy: null, decidedAt: null };
  const verify = (uid, extra = {}) => {
    const db = as(uid);
    const batch = writeBatch(db);
    batch.update(doc(db, 'discipline_reports/r1'), { state: 'verified', outcome: 'Noted', decidedBy: uid, decidedAt: serverTimestamp() });
    batch.set(doc(db, 'discipline_cases/r1'), {
      studentNumber: 'ABC/1', date: '2026-12-01', offence: 'Late', action: '', status: 'open',
      visible: true, ...stamp(uid),
    });
    batch.set(doc(db, 'notices/n1'), {
      toUid: 'tutor1', kind: 'discipline_outcome', title: 'Your report was verified', body: 'Noted',
      fromUid: uid, fromName: 'RegAsst', createdAt: serverTimestamp(), readAt: null, ...extra,
    });
    return batch.commit();
  };

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'students/st4'), rec);
      await setDoc(doc(db, 'student_bio/PN4'), { dateOfBirth: '2006-03-14', district: 'Gulu', village: 'Pece', primarySchool: 'P', secondarySchool: 'S', updatedBy: 'registrar1', updatedAt: new Date() });
      await setDoc(doc(db, 'discipline_reports/r1'), report);
    });
  });

  it('an assistant sets a status, with the details it needs, while Auto-verify is on', async () => {
    const a = as('regasst1');
    await assertSucceeds(updateDoc(doc(a, 'students/st4'), { status: 'suspended' }));
    await assertSucceeds(updateDoc(doc(a, 'students/st4'), { status: 'onLeave', leaveReason: 'Illness', leaveSemesters: 1 }));
    await assertSucceeds(updateDoc(doc(a, 'students/st4'), { status: 'transferredOut', transferLetter: 'UHPAB/22', leaveReason: deleteField(), leaveSemesters: deleteField() }));
    await assertSucceeds(updateDoc(doc(a, 'students/st4'), { status: 'active', transferLetter: deleteField() }));
    // The details are still required, and nothing else may change with it.
    await assertFails(updateDoc(doc(a, 'students/st4'), { status: 'onLeave' }));
    await assertFails(updateDoc(doc(a, 'students/st4'), { status: 'transferredOut' }));
    await assertFails(updateDoc(doc(a, 'students/st4'), { status: 'nonsense' }));
    await assertFails(updateDoc(doc(a, 'students/st4'), { status: 'suspended', name: 'Other' }));
    await assertFails(updateDoc(doc(a, 'students/st4'), { status: 'suspended', setNumber: 16 }));
    await assertFails(updateDoc(doc(a, 'students/st4'), { name: 'Other' }));
  });

  it('a termination with its history line is one batch an assistant may write', async () => {
    await assertSucceeds(leaving('regasst1', 'courseTerminated'));
  });

  it('with the Registrar\'s Auto-verify off, an assistant sets no status and the Registrar still does', async () => {
    await switches({ registrar: false });
    await assertFails(updateDoc(doc(as('regasst1'), 'students/st4'), { status: 'suspended' }));
    await assertFails(leaving('regasst1', 'courseTerminated'));
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'students/st4'), { status: 'suspended' }));
  });

  it('nobody else sets a student\'s status', async () => {
    for (const uid of ['principal1', 'deputy1', 'bursar1', 'bursarasst1', 'askari1', 'director1']) {
      await assertFails(updateDoc(doc(as(uid), 'students/st4'), { status: 'suspended' }));
    }
  });

  it('an assistant edits a student\'s bio data only while Auto-verify is on', async () => {
    const a = as('regasst1');
    const edit = { dateOfBirth: '2006-03-14', district: 'Kampala', village: 'Pece', primarySchool: 'P', secondarySchool: 'S', ...stamp('regasst1') };
    await assertSucceeds(setDoc(doc(a, 'student_bio/PN4'), edit));
    await switches({ registrar: false });
    await assertFails(setDoc(doc(a, 'student_bio/PN4'), { ...edit, district: 'Mbale' }));
    for (const uid of ['principal1', 'bursar1', 'bursarasst1']) {
      await assertFails(setDoc(doc(as(uid), 'student_bio/PN4'), { ...edit, updatedBy: uid }));
    }
  });

  it('an assistant reads the inbox and verifies a report, with its case and notice, while Auto-verify is on', async () => {
    const a = as('regasst1');
    await assertSucceeds(getDocs(query(collection(a, 'discipline_reports'), where('state', '==', 'pending'))));
    await assertSucceeds(verify('regasst1'));
    await assertSucceeds(getDoc(doc(as('principal1'), 'discipline_cases/r1')));
  });

  it('an assistant cannot ignore a report, and verifies nothing while Auto-verify is off', async () => {
    const a = as('regasst1');
    await assertFails(updateDoc(doc(a, 'discipline_reports/r1'), { state: 'ignored', outcome: 'No', decidedBy: 'regasst1', decidedAt: serverTimestamp() }));
    await switches({ registrar: false });
    await assertFails(verify('regasst1'));
    await assertSucceeds(verify('registrar1', { fromName: 'Registrar' }));
  });

  it('a Bursar assistant gains none of this', async () => {
    await assertFails(getDoc(doc(as('bursarasst1'), 'discipline_reports/r1')));
    await assertFails(verify('bursarasst1'));
    await assertFails(updateDoc(doc(as('bursarasst1'), 'students/st4'), { status: 'suspended' }));
  });
});

describe('Phase 5, tutors: the Registrar\'s assistants', () => {
  const stamp = (uid) => ({ updatedBy: uid, updatedAt: serverTimestamp() });
  const switches = async (data) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'settings/autoVerify'), data);
    });
  };
  const signOff = (uid) => ({
    auditReviewedAt: serverTimestamp(),
    auditReviewedBy: uid,
    auditNote: 'Files checked',
  });

  beforeEach(seedTerminated);

  it('an assistant suspends, reactivates and assigns tutors and signs off an audit while Auto-verify is on', async () => {
    const a = as('regasst1');
    await assertSucceeds(updateDoc(doc(a, 'tutors/tutor1'), { status: 'suspended' }));
    await assertSucceeds(updateDoc(doc(a, 'tutors/tutor2'), { status: 'active' }));
    await assertSucceeds(setDoc(doc(a, 'tutor_assignments/tutor3_s1'), { tutorId: 'tutor3', subjectId: 's1' }));
    await assertSucceeds(updateDoc(doc(a, 'tutors/gone_tutor'), signOff('regasst1')));
  });

  it('with the Registrar\'s Auto-verify off, an assistant changes none of it directly', async () => {
    await switches({ registrar: false });
    const a = as('regasst1');
    await assertFails(updateDoc(doc(a, 'tutors/tutor1'), { status: 'suspended' }));
    await assertFails(setDoc(doc(a, 'tutor_assignments/tutor3_s1'), { tutorId: 'tutor3', subjectId: 's1' }));
    await assertFails(updateDoc(doc(a, 'tutors/gone_tutor'), signOff('regasst1')));
    // The Registrar himself is unaffected.
    await assertSucceeds(updateDoc(doc(as('registrar1'), 'tutors/tutor1'), { status: 'suspended' }));
  });

  it('an assistant still cannot terminate, reinstate, approve or clear a tutor (it can remove assignments)', async () => {
    const a = as('regasst1');
    await assertFails(updateDoc(doc(a, 'tutors/tutor1'), { status: 'terminated', terminatedAt: serverTimestamp(), terminatedBy: 'regasst1', terminationReason: 'dismissed' }));
    await assertFails(updateDoc(doc(a, 'tutors/gone_tutor'), { status: 'active', reinstatedAt: serverTimestamp(), reinstatedBy: 'regasst1' }));
    await assertFails(updateDoc(doc(a, 'tutors/tutorP'), { status: 'active' }));
    await assertFails(deleteDoc(doc(a, 'tutors/gone_tutor')));
    await assertSucceeds(deleteDoc(doc(a, 'tutor_assignments/tutor1_s1')));
  });

  it('a Bursar assistant gains none of this', async () => {
    const b = as('bursarasst1');
    await assertFails(updateDoc(doc(b, 'tutors/tutor1'), { status: 'suspended' }));
    await assertFails(setDoc(doc(b, 'tutor_assignments/tutor3_s1'), { tutorId: 'tutor3', subjectId: 's1' }));
    await assertFails(updateDoc(doc(b, 'tutors/gone_tutor'), signOff('bursarasst1')));
  });
});

describe('Phase 5 academics: Registrar assistants', () => {
  const turn = (on) => setDoc(doc(as('registrar1'), 'settings/autoVerify'),
    { registrar: on, updatedBy: 'registrar1', updatedAt: serverTimestamp() }, { merge: true });
  const subject = (id) => setDoc(doc(as('asst1'), `subjects/${id}`),
    { name: 'Anatomy', programType: 'certificateNursing', year: 1, semester: 1 });
  const calendar = () => setDoc(doc(as('asst1'), 'settings/semester'),
    { startsOn: '2027-01-11', updatedBy: 'asst1', updatedAt: serverTimestamp() });

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      await setDoc(doc(c.firestore(), 'staff/asst1'),
        { name: 'Asst', role: 'staffMember', status: 'active', roles: ['registrarAssistant'] });
    });
  });

  it('writes and deletes directly while Auto-verify is on', async () => {
    await assertSucceeds(subject('b3on'));
    await assertSucceeds(calendar());
    await assertSucceeds(deleteDoc(doc(as('asst1'), 'subjects/b3on')));
  });

  it('cannot write while Auto-verify is off', async () => {
    await assertSucceeds(turn(false));
    await assertFails(subject('b3off'));
    await assertFails(calendar());
    await assertSucceeds(getDoc(doc(as('asst1'), 'settings/semester')));
  });
});


describe('Phase 5, last batch: Trash moves and the Deputy\'s posts', () => {
  const stamp = (uid) => ({ deletedBy: uid, deletedAt: serverTimestamp() });
  const switches = async (data) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'settings/autoVerify'), data);
    });
  };
  // Moves [path] to Trash in one batch, as the app does.
  const trash = (uid, kind, path, snapshot) => {
    const db = as(uid);
    const batch = writeBatch(db);
    batch.set(doc(collection(db, 'trash')),
      { kind, label: 'Item', originalPath: path, snapshot, ...stamp(uid) });
    batch.delete(doc(db, path));
    return batch.commit();
  };
  const seed = async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'subjects/s1'), subject);
      await setDoc(doc(db, 'tutor_assignments/tutor1_s1'), { tutorId: 'tutor1', subjectId: 's1' });
      await setDoc(doc(db, 'timetables/tt_draft'), { ...ttBase('registrar1'), status: 'draft', createdBy: 'registrar1' });
    });
  };
  const things = [
    ['subject', 'subjects/s1', subject],
    ['tutor_assignment', 'tutor_assignments/tutor1_s1', { tutorId: 'tutor1', subjectId: 's1' }],
    ['timetable', 'timetables/tt_draft', { title: 'x' }],
  ];

  beforeEach(seed);

  it('an assistant moves a subject, an assignment and a timetable to Trash while Auto-verify is on', async () => {
    for (const [kind, path, snapshot] of things) {
      await assertSucceeds(trash('regasst1', kind, path, snapshot));
    }
  });

  it('with the Registrar\'s Auto-verify off, an assistant moves nothing; the Registrar still can', async () => {
    await switches({ registrar: false });
    for (const [kind, path, snapshot] of things) {
      await assertFails(trash('regasst1', kind, path, snapshot));
    }
    await assertSucceeds(trash('registrar1', 'subject', 'subjects/s1', subject));
  });

  it('an assistant still cannot read or empty Trash, and the Trash rules still hold for the move', async () => {
    await assertSucceeds(trash('regasst1', 'subject', 'subjects/s1', subject));
    await assertFails(getDocs(collection(as('regasst1'), 'trash')));
    // A move to the wrong path for its kind is refused, for an assistant too.
    await assertFails(trash('regasst1', 'timetable', 'tutor_assignments/tutor1_s1', { tutorId: 'tutor1' }));
  });

  describe('the Deputy\'s posts', () => {
    const post = (status) => setDoc(doc(as('deputy1'), `public_posts/dp-${status}`),
      newPost('deputy1', 'Deputy', 'deputyPrincipal', status));

    it('go live while the Principal\'s Auto-verify is on or unset, and cannot be saved pending', async () => {
      await assertSucceeds(post('published'));
      await assertFails(post('pending'));
      await switches({ principal: true });
      await assertSucceeds(setDoc(doc(as('deputy1'), 'public_posts/dp2'),
        newPost('deputy1', 'Deputy', 'deputyPrincipal', 'published')));
    });

    it('are saved pending while it is off, and the Principal then publishes them', async () => {
      await switches({ principal: false });
      await assertFails(post('published'));
      await assertSucceeds(post('pending'));
      const review = (uid) => updateDoc(doc(as(uid), 'public_posts/dp-pending'),
        { status: 'published', reviewedBy: uid, reviewedAt: serverTimestamp() });
      await assertFails(review('deputy1'));
      await assertSucceeds(review('principal1'));
    });

    it('do not change how anyone else posts', async () => {
      await switches({ principal: false });
      await assertSucceeds(setDoc(doc(as('principal1'), 'public_posts/pr1'),
        newPost('principal1', 'Principal', 'principal', 'published')));
      await assertSucceeds(setDoc(doc(as('registrar1'), 'public_posts/rg1'),
        newPost('registrar1', 'Registrar', 'registrar', 'published')));
      await assertFails(setDoc(doc(as('registrar1'), 'public_posts/rg2'),
        newPost('registrar1', 'Registrar', 'registrar', 'pending')));
    });
  });
});

describe('Phase 2, student accounts: links, owners, PINs and attempt counters', () => {
  const NUMBER_KEY = 'N_ADM-JULY26-DNE-024';

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'student_links/stu-acct-1'), {
        studentId: 's1', studentNumber: 'ADM-JULY26-DNE-024', studentKey: NUMBER_KEY, linkedAt: new Date(),
      });
      await setDoc(doc(db, `student_link_owners/${NUMBER_KEY}`), { uid: 'stu-acct-1', linkedAt: new Date() });
      await setDoc(doc(db, 'student_pins/stu-acct-1'), { hash: 'a'.repeat(64), setAt: new Date() });
      await setDoc(doc(db, 'claim_attempts/uid_stu-acct-1_1'), { failures: 2 });
    });
  });

  const link = (db, uid = 'stu-acct-1') => getDoc(doc(db, `student_links/${uid}`));
  const owner = (db) => getDoc(doc(db, `student_link_owners/${NUMBER_KEY}`));

  it('a student reads only their own link', async () => {
    await assertSucceeds(link(as('stu-acct-1')));
    await assertFails(link(as('stu-acct-2')));
    // Their own, missing link reads fine: that is how the app learns "not linked yet".
    const own = await assertSucceeds(link(as('stu-acct-2'), 'stu-acct-2'));
    assert.strictEqual(own.exists(), false);
  });

  it('nobody signed out reads a link or an owner', async () => {
    await assertFails(link(anon()));
    await assertFails(owner(anon()));
  });

  it('the Registrar, assistants and Principal level read links and owners', async () => {
    for (const uid of ['registrar1', 'regasst1', 'principal1', 'deputy1']) {
      await assertSucceeds(link(as(uid)));
      await assertSucceeds(owner(as(uid)));
      await assertSucceeds(getDocs(collection(as(uid), 'student_links')));
    }
  });

  it('other staff, tutors and students do not read owners or list links', async () => {
    for (const uid of ['bursar1', 'askari1', 'tutor1', 'stu-acct-1', 'regasst2']) {
      await assertFails(owner(as(uid)));
      await assertFails(getDocs(collection(as(uid), 'student_links')));
    }
    await assertFails(link(as('bursar1')));
    await assertFails(link(as('tutor1')));
  });

  it('no app can create, change or delete a link or an owner', async () => {
    for (const uid of ['stu-acct-1', 'stu-acct-2', 'registrar1', 'principal1', 'deputy1']) {
      const db = as(uid);
      await assertFails(setDoc(doc(db, `student_links/${uid}`), {
        studentId: 's1', studentNumber: 'ADM-JULY26-DNE-024', studentKey: NUMBER_KEY, linkedAt: new Date(),
      }));
      await assertFails(updateDoc(doc(db, 'student_links/stu-acct-1'), { studentKey: 'N_OTHER' }));
      await assertFails(deleteDoc(doc(db, 'student_links/stu-acct-1')));
      await assertFails(setDoc(doc(db, 'student_link_owners/N_NEW'), { uid }));
      await assertFails(updateDoc(doc(db, `student_link_owners/${NUMBER_KEY}`), { uid }));
      await assertFails(deleteDoc(doc(db, `student_link_owners/${NUMBER_KEY}`)));
    }
  });

  it('PIN hashes and attempt counters are closed to every app, even their owner', async () => {
    for (const uid of ['stu-acct-1', 'registrar1', 'principal1', 'deputy1', 'director1']) {
      const db = as(uid);
      await assertFails(getDoc(doc(db, 'student_pins/stu-acct-1')));
      await assertFails(setDoc(doc(db, 'student_pins/stu-acct-1'), { hash: 'b'.repeat(64) }));
      await assertFails(deleteDoc(doc(db, 'student_pins/stu-acct-1')));
      await assertFails(getDoc(doc(db, 'claim_attempts/uid_stu-acct-1_1')));
      await assertFails(setDoc(doc(db, 'claim_attempts/uid_stu-acct-1_1'), { failures: 0 }));
      await assertFails(deleteDoc(doc(db, 'claim_attempts/uid_stu-acct-1_1')));
    }
    await assertFails(getDoc(doc(anon(), 'student_pins/stu-acct-1')));
  });
});

describe('Phase 3.5, student reads need a link and a live PIN session', () => {
  const READ_PATHS = [
    'students/stu1',
    'student_numbers/ABC_1',
    'student_results/ABC_1',
    'student_discipline/ABC_1',
    'student_placements/ABC_1',
    'student_attendance/ABC_1',
  ];
  const OTHER_PATHS = READ_PATHS.map((p) => p.replace('stu1', 'stu2').replace('ABC_1', 'OTHER_2'));
  // Open to staff, tutors and any student with a live PIN session.
  const SHARED_PATHS = ['subjects/s1', 'content_items/existing1', 'topic_progress/s1', 'settings/studentNumber'];
  const future = () => Math.floor(Date.now() / 1000) + 3600;
  const past = () => Math.floor(Date.now() / 1000) - 60;

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'students/stu2'), { studentNumber: 'OTHER/2', name: 'Other', status: 'active' });
      await setDoc(doc(db, 'student_links/lk1'), {
        studentId: 'stu1', studentNumber: 'ABC/1', studentKey: 'ABC_1', linkedAt: new Date(),
      });
      await setDoc(doc(db, 'student_links/lk2'), {
        studentId: 'stu2', studentNumber: 'OTHER/2', studentKey: 'OTHER_2', linkedAt: new Date(),
      });
      for (const [n, id] of [['ABC_1', 'stu1'], ['OTHER_2', 'stu2']]) {
        await setDoc(doc(db, `student_numbers/${n}`), { studentNumber: n, studentId: id });
        await setDoc(doc(db, `student_results/${n}`), { studentNumber: n, subjects: {} });
        await setDoc(doc(db, `student_discipline/${n}`), { studentNumber: n, cases: {} });
        await setDoc(doc(db, `student_placements/${n}`), { studentNumber: n, placements: {} });
        await setDoc(doc(db, `student_attendance/${n}`), { studentNumber: n, units: {} });
      }
      await setDoc(doc(db, 'topic_progress/s1'), { subjectId: 's1', percent: 40 });
      await setDoc(doc(db, 'settings/studentNumber'), { formats: [{ pattern: 'N#' }] });
    });
  });

  const get = (db, p) => getDoc(doc(db, p));

  it('a linked student with a live PIN session reads their own records', async () => {
    for (const p of READ_PATHS) await assertSucceeds(get(student('lk1'), p));
  });

  it('and nobody else\u2019s', async () => {
    for (const p of OTHER_PATHS) await assertFails(get(student('lk1'), p));
    for (const p of READ_PATHS) await assertFails(get(student('lk2'), p));
  });

  it('a linked account without a PIN session reads nothing', async () => {
    for (const db of [student('lk1', null), student('lk1', 0), student('lk1', past()), student('lk1', 'soon')]) {
      for (const p of [...READ_PATHS, ...SHARED_PATHS]) await assertFails(get(db, p));
    }
  });

  it('a PIN session with no link reads nothing', async () => {
    for (const p of [...READ_PATHS, ...SHARED_PATHS]) await assertFails(get(student('no-link'), p));
  });

  it('a staff or tutor account with a PIN claim but no link gains nothing on student records', async () => {
    for (const uid of ['tutor1', 'director1']) {
      for (const p of READ_PATHS) await assertFails(get(student(uid), p));
    }
  });

  it('a signed-out visitor reads none of them', async () => {
    for (const p of [...READ_PATHS, ...SHARED_PATHS]) await assertFails(get(anon(), p));
  });

  it('subjects, files, progress and the number formats open to a live PIN session', async () => {
    for (const p of SHARED_PATHS) await assertSucceeds(get(student('lk1'), p));
    for (const p of SHARED_PATHS) await assertSucceeds(get(student('lk2'), p));
  });

  it('staff read every student record by key', async () => {
    for (const uid of ['registrar1', 'regasst1', 'principal1', 'deputy1', 'bursar1']) {
      for (const p of [...READ_PATHS, ...OTHER_PATHS, ...SHARED_PATHS]) {
        await assertSucceeds(get(as(uid), p));
      }
    }
  });

  it('active tutors read subjects, files, progress and formats but no student record', async () => {
    for (const p of SHARED_PATHS) await assertSucceeds(get(as('tutor1'), p));
    for (const p of READ_PATHS) await assertFails(get(as('tutor1'), p));
  });

  it('suspended tutors and Directors read neither', async () => {
    for (const uid of ['tutor2', 'director1', 'registrar2', 'regasst2']) {
      for (const p of [...READ_PATHS, ...SHARED_PATHS]) await assertFails(get(as(uid), p));
    }
  });

  it('a student lists nothing and writes nothing', async () => {
    const db = student('lk1');
    for (const c of ['students', 'student_numbers', 'student_results', 'student_attendance',
      'student_discipline', 'student_placements']) {
      await assertFails(getDocs(collection(db, c)));
    }
    await assertFails(updateDoc(doc(db, 'students/stu1'), { name: 'Changed' }));
    await assertFails(setDoc(doc(db, 'student_results/ABC_1'), { studentNumber: 'ABC/1', subjects: {}, updatedBy: 'lk1', updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(db, 'student_numbers/ABC_1')));
    await assertFails(updateDoc(doc(db, 'student_links/lk1'), { studentKey: 'OTHER_2' }));
    await assertFails(setDoc(doc(db, 'subjects/new'), subject));
    await assertFails(setDoc(doc(db, 'topic_progress/s1'), { subjectId: 's1', percent: 100 }));
  });

  it('unlinking ends access at once, even with a live PIN session', async () => {
    await assertSucceeds(get(student('lk1'), 'students/stu1'));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(doc(ctx.firestore(), 'student_links/lk1'));
    });
    await assertFails(get(student('lk1'), 'students/stu1'));
  });

  it('a student still reads their own link before the PIN is set', async () => {
    await assertSucceeds(get(student('lk1', null), 'student_links/lk1'));
    await assertFails(get(student('lk1', null), 'student_links/lk2'));
  });
});

describe('account type (staff or student)', () => {
  const apply = (uid) => setDoc(doc(env.authenticatedContext(uid, { email: `${uid}@example.com` }).firestore(), `tutors/${uid}`),
    { name: 'New Tutor', email: `${uid}@example.com`, status: 'pending' });

  it('only a recorded staff account can register as a tutor', async () => {
    await assertFails(apply('nokind'));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'account_kinds/astudent'), { kind: 'student' });
    });
    await assertFails(apply('astudent'));
    await assertSucceeds(apply('newtutor'));
  });

  it('no app reads or writes the type or device records', async () => {
    const db = as('principal1');
    await assertFails(getDoc(doc(db, 'account_kinds/newtutor')));
    await assertFails(setDoc(doc(db, 'account_kinds/principal1'), { kind: 'student' }));
    await assertFails(getDoc(doc(db, 'device_kinds/abc')));
    await assertFails(setDoc(doc(db, 'device_kinds/abc'), { kind: 'staff' }));
  });
});

describe('staff and tutor profiles', () => {
  const profile = (extra = {}) => ({ phone: '0700000000', updatedAt: serverTimestamp(), ...extra });
  const photo = (size = 10) => Bytes.fromUint8Array(new Uint8Array(size));
  const ref = (who, uid) => doc(as(who), `profiles/${uid}`);
  const seed = (uid) => env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), `profiles/${uid}`),
      { phone: '1', photo: photo(), updatedAt: new Date() });
  });

  it('everyone writes only their own, within the size cap', async () => {
    for (const uid of ['principal1', 'registrar1', 'bursar1', 'askari1', 'tutor1']) {
      await assertSucceeds(setDoc(ref(uid, uid), profile({ photo: photo() })));
    }
    await assertFails(setDoc(ref('registrar1', 'bursar1'), profile()));
    await assertFails(setDoc(ref('bursar1', 'bursar1'), profile({ photo: photo(204801) })));
    await assertFails(setDoc(ref('bursar1', 'bursar1'), profile({ role: 'x' })));
    await assertFails(setDoc(ref('tutor2', 'tutor2'), profile()));
    await assertFails(setDoc(ref('tutorP', 'tutorP'), profile()));
    await assertFails(setDoc(ref('stranger', 'stranger'), profile()));
  });

  it('each reader group sees only what it should', async () => {
    await seed('bursar1');
    await seed('tutor1');
    for (const who of ['bursar1', 'principal1', 'deputy1', 'director1']) {
      await assertSucceeds(getDoc(ref(who, 'bursar1')));
    }
    await assertSucceeds(getDoc(ref('registrar1', 'tutor1')));
    await assertFails(getDoc(ref('registrar1', 'bursar1')));
    await assertFails(getDoc(ref('askari1', 'tutor1')));
    await assertFails(getDoc(ref('tutor1', 'bursar1')));
    await assertFails(getDocs(collection(as('principal1'), 'profiles')));
  });

  it('nobody but the owner can remove or change a photo', async () => {
    await seed('tutor1');
    for (const uid of ['registrar1', 'principal1', 'deputy1', 'director1']) {
      await assertFails(updateDoc(ref(uid, 'tutor1'), { photo: deleteField(), updatedAt: serverTimestamp() }));
      await assertFails(updateDoc(ref(uid, 'tutor1'), { phone: '2', updatedAt: serverTimestamp() }));
      await assertFails(updateDoc(ref(uid, 'tutor1'), { photo: photo(), updatedAt: serverTimestamp() }));
    }
  });
});

describe('Phase 5, student photos', () => {
  const KEY = 'ABC_1';
  const photo = (size = 10) => Bytes.fromUint8Array(new Uint8Array(size));
  const own = (size) => ({ photo: photo(size), updatedAt: serverTimestamp() });
  const at = (db) => doc(db, `student_profiles/${KEY}`);
  const down = () => ({ photo: deleteField(), removed: true, updatedAt: serverTimestamp() });

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'student_links/lk1'), { studentId: 'stu1', studentNumber: 'ABC/1', studentKey: KEY, linkedAt: new Date() });
      await setDoc(doc(db, 'student_links/lk2'), { studentId: 'stu2', studentNumber: 'OTHER/2', studentKey: 'OTHER_2', linkedAt: new Date() });
    });
  });

  it('only the linked student, after the PIN, sets their own photo', async () => {
    await assertSucceeds(setDoc(at(student('lk1')), own()));
    for (const db of [student('lk2'), student('lk1', null), as('registrar1'), as('tutor1'), anon()]) {
      await assertFails(setDoc(at(db), own()));
    }
  });

  it('refuses a photo over 200 KB or an extra field', async () => {
    await assertFails(setDoc(at(student('lk1')), own(204801)));
    await assertFails(setDoc(at(student('lk1')), { ...own(), removed: false }));
    await assertSucceeds(setDoc(at(student('lk1')), own(204800)));
  });

  it('is read by the student, Registrar side and Principal level, nobody else', async () => {
    await assertSucceeds(setDoc(at(student('lk1')), own()));
    for (const db of [student('lk1'), as('registrar1'), as('regasst1'), as('principal1'), as('deputy1')]) {
      await assertSucceeds(getDoc(at(db)));
    }
    for (const db of [student('lk2'), as('tutor1'), as('bursar1'), as('director1'), as('askari1'), anon()]) {
      await assertFails(getDoc(at(db)));
    }
    await assertFails(getDocs(collection(as('registrar1'), 'student_profiles')));
  });

  it('cannot be taken down by anyone but the student', async () => {
    await assertSucceeds(setDoc(at(student('lk1')), own()));
    for (const uid of ['registrar1', 'regasst1', 'deputy1', 'principal1', 'director1', 'tutor1', 'bursar1']) {
      await assertFails(updateDoc(at(as(uid)), down()));
    }
    await assertSucceeds(setDoc(at(student('lk1')), { updatedAt: serverTimestamp() }));
  });

  it('the official photo is the Registrar\u2019s, with the same size cap', async () => {
    const bio = (uid, size) => setDoc(doc(as(uid), `student_bio/${KEY}`),
      { dateOfBirth: '2005-01-31', officialPhoto: photo(size), updatedBy: uid, updatedAt: serverTimestamp() }, { merge: true });
    await assertSucceeds(bio('registrar1', 10));
    await assertFails(bio('registrar1', 204801));
    await assertFails(bio('bursar1', 10));
    await assertFails(setDoc(doc(student('lk1'), `student_bio/${KEY}`), { officialPhoto: photo() }));
  });
});

describe('Phase 6, student questions', () => {
  const KEY = 'ABC_1';
  const question = (extra = {}) => ({
    studentKey: KEY, studentName: 'Student', subjectId: 's1', topic: '', itemId: 'existing1',
    itemName: 'a.pdf', text: 'Why?', createdAt: new Date(), status: 'open', removed: false, ...extra,
  });
  const at = (db, id = 'q1') => doc(db, `student_questions/${id}`);
  const answer = (uid, name, extra = {}) => ({
    answer: 'Because.', tutorId: uid, tutorName: name, answeredAt: serverTimestamp(), status: 'answered', ...extra,
  });
  const takeDown = (uid) => ({ removed: true, removedBy: uid, removedAt: serverTimestamp() });
  const list = (db, ...filters) => getDocs(query(collection(db, 'student_questions'), ...filters));
  const visible = where('removed', '==', false);

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'student_links/lk1'), { studentId: 'stu1', studentNumber: 'ABC/1', studentKey: KEY, linkedAt: new Date() });
      await setDoc(doc(db, 'student_links/lk2'), { studentId: 'stu2', studentNumber: 'OTHER/2', studentKey: 'OTHER_2', linkedAt: new Date() });
      await setDoc(at(db), question());
      await setDoc(at(db, 'gone'), question({ removed: true }));
    });
  });

  it('is read by the asker, the subject tutor, Registrar side and Principal level', async () => {
    for (const db of [student('lk1'), as('tutor1'), as('registrar1'), as('regasst1'), as('principal1'), as('deputy1')]) {
      await assertSucceeds(getDoc(at(db)));
    }
    for (const db of [student('lk2'), student('lk1', null), as('tutor3'), as('tutor2'), as('bursar1'), as('askari1'), anon()]) {
      await assertFails(getDoc(at(db)));
    }
  });

  it('hides a removed one from the student and tutors', async () => {
    for (const db of [student('lk1'), as('tutor1')]) await assertFails(getDoc(at(db, 'gone')));
    await assertSucceeds(getDoc(at(as('registrar1'), 'gone')));
  });

  it('can be listed with the filters the app uses', async () => {
    await assertSucceeds(list(student('lk1'), where('studentKey', '==', KEY), visible));
    await assertSucceeds(list(as('tutor1'), where('subjectId', '==', 's1'), visible));
    await assertSucceeds(list(as('registrar1')));
    await assertFails(list(student('lk2'), where('studentKey', '==', KEY), visible));
    await assertFails(list(as('tutor1'), where('subjectId', '==', 's1')));
    await assertFails(list(as('tutor3'), where('subjectId', '==', 's1'), visible));
  });

  it('a tutor with set topics sees only those', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'tutor_assignments/tutor1_s1'), { tutorId: 'tutor1', subjectId: 's1', topics: ['Bones'] });
    });
    await assertFails(getDoc(at(as('tutor1'))));
    await assertSucceeds(list(as('tutor1'), where('subjectId', '==', 's1'), visible, where('topic', 'in', ['Bones'])));
  });

  it('is answered once by an assigned tutor, who may then edit it', async () => {
    await assertFails(updateDoc(at(as('tutor3')), answer('tutor3', 'U')));
    await assertFails(updateDoc(at(as('tutor1')), answer('tutor1', 'Someone else')));
    await assertFails(updateDoc(at(as('tutor1')), answer('tutor1', 'T', { text: 'Changed' })));
    await assertFails(updateDoc(at(as('tutor1')), answer('tutor1', 'T', { answer: 'x'.repeat(2001) })));
    await assertFails(updateDoc(at(as('registrar1')), answer('registrar1', 'Registrar')));
    await assertSucceeds(updateDoc(at(as('tutor1')), answer('tutor1', 'T')));
    await assertSucceeds(updateDoc(at(as('tutor1')), answer('tutor1', 'T', { answer: 'Better.' })));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'tutor_assignments/tutor3_s1'), { tutorId: 'tutor3', subjectId: 's1' });
    });
    await assertFails(updateDoc(at(as('tutor3')), answer('tutor3', 'U')));
  });

  it('is removed by the Registrar or Principal level only, never created or deleted', async () => {
    for (const uid of ['tutor1', 'regasst1', 'bursar1']) await assertFails(updateDoc(at(as(uid)), takeDown(uid)));
    await assertSucceeds(updateDoc(at(as('deputy1')), takeDown('deputy1')));
    for (const db of [student('lk1'), as('registrar1'), as('principal1')]) {
      await assertFails(setDoc(at(db, 'new'), question()));
      await assertFails(deleteDoc(at(db)));
    }
  });
});
