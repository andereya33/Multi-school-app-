// What the owner records for a school in the platform database. Pure, so it
// can be tested without Firebase.

import { isSchoolDatabase, isSchoolId } from '../../worker/src/school.js';

// UHPAB's own number for the school, as typed: spaces and letter case do not
// matter. Slashes and dashes are allowed (they are part of some numbers).
export function normalizeUhpab(value) {
  return String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');
}

// The key of the unique-number index: letters and digits only, so '028',
// 'U-028' and 'u 028' (after normalising) can never be registered twice as
// different schools. A Firestore document id cannot contain a slash.
export function uhpabKey(value) {
  return normalizeUhpab(value).replace(/[^A-Z0-9]/g, '');
}

export const databaseIdFor = (schoolId) => `school-${schoolId}`;

export function validateNewSchool({ id, name, uhpab }) {
  const problems = [];
  if (!isSchoolId(id)) {
    problems.push('id: use 2 to 41 lowercase letters, digits or hyphens, starting with a letter or digit.');
  }
  const cleanName = String(name ?? '').trim();
  if (cleanName.length < 3 || cleanName.length > 120) {
    problems.push('name: 3 to 120 characters.');
  }
  const normalized = normalizeUhpab(uhpab);
  if (!/^[A-Z0-9/-]{3,40}$/.test(normalized) || uhpabKey(uhpab).length < 3) {
    problems.push('uhpab: the school number UHPAB gave, 3 to 40 letters, digits, / or -.');
  }
  if (isSchoolId(id) && !isSchoolDatabase(databaseIdFor(id))) {
    problems.push('id: too long to make a database name.');
  }
  return { ok: problems.length === 0, problems, name: cleanName, uhpab: normalized };
}

// Public: anyone can read it. Name, database and status only.
export const publicRecord = ({ name, database, status }) => ({ name, database, status });

// Private: only the owner and the Worker can read it.
export const privateRecord = ({ uhpab, createdAt }) => ({
  uhpabNumber: uhpab,
  uhpabKey: uhpabKey(uhpab),
  createdAt,
});
