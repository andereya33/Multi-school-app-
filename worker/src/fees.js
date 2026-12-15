// Fees via service account, only after the check. POST /fees {code} with a
// student's Bearer token, or {code, guardian, answers} for parents (two of
// ANSWER_FIELDS).

import { HttpError, documentsRoot } from './common.js';
import { firestore, read, query } from './service_account.js';
import { accountStudent } from './student_session.js';

export { read, query };

// Fee lookups per student per day, counting every lookup. Students and
// parents share the one quota. The day follows Kampala time (GMT+3).
export const DAILY_LOOKUPS = 5;
export const ANSWER_FIELDS = [
  'dateOfBirth', 'address', 'studentName', 'primarySchool', 'secondarySchool',
];

// Capitals, punctuation, extra spaces and word order do not matter.
const words = (text) =>
  String(text ?? '').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean).sort().join(' ');

const same = (given, stored) => words(stored) !== '' && words(given) === words(stored);

// The Kampala calendar day (GMT+3, no daylight saving) as YYYY-MM-DD.
export const kampalaDay = (now = Date.now()) =>
  new Date(now + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);

// Same id as StudentNumber.bioKey in the app.
const bioKey = (number) =>
  number.includes('/') ? number.replaceAll('/', '_') : `N_${number}`;

// Atomic count, so parallel lookups can't beat the limit. `key` is the
// student's key, or `code_<CODE>` when the payment code names no student.
async function count(env, key, by) {
  const name = `${documentsRoot(env)}/fee_attempts/${key}_${kampalaDay()}`;
  const result = await firestore(env, ':commit', {
    method: 'POST',
    body: JSON.stringify({
      writes: [{
        transform: {
          document: name,
          fieldTransforms: [{ fieldPath: 'lookups', increment: { integerValue: String(by) } }],
        },
      }],
    }),
  });
  return Number(result.writeResults[0].transformResults[0].integerValue);
}

// Takes one of the student's lookups for today. Every lookup counts, whether
// it matches or not, and none is given back.
async function spend(env, key) {
  if ((await count(env, key, 1)) > DAILY_LOOKUPS) {
    throw new HttpError(429,
      `The ${DAILY_LOOKUPS} fee checks for today have been used. Try again tomorrow or see the Bursar.`);
  }
}

// ---------------------------------------------------------------- Check

async function verify(env, body, records, code) {
  if (!records.length) return false;
  if (typeof body.studentNumber === 'string') {
    const studentNumber = body.studentNumber.trim().toUpperCase();
    return studentNumber !== '' && records.every((r) => r.studentNumber === '' || r.studentNumber === studentNumber) &&
      records.some((r) => r.studentNumber === studentNumber);
  }
  const guardians = (await read(env, `fee_guardians/${code}`))?.names || [];
  const studentNumber = records.find((r) => r.studentNumber)?.studentNumber;
  // The Registrar may have filed bio data under the student number or the payment code.
  const bio = {
    ...(await read(env, `student_bio/${code}`)),
    // Same id as StudentNumber.bioKey in the app.
    ...(studentNumber ? await read(env, `student_bio/${
      studentNumber.includes('/') ? studentNumber.replaceAll('/', '_') : `N_${studentNumber}`}`) : null),
  };
  const stored = {
    dateOfBirth: bio.dateOfBirth,
    address: bio.district && bio.village ? `${bio.district} ${bio.village}` : '',
    studentName: records[0].name,
    primarySchool: bio.primarySchool,
    secondarySchool: bio.secondarySchool,
  };
  // Evaluate everything before deciding.
  const results = [
    guardians.some((g) => same(body.guardian, g)),
    ...Object.entries(body.answers).map(([field, given]) => same(given, stored[field])),
  ];
  return results.every(Boolean);
}

export async function fees(request, env) {
  let body;
  try {
    const text = await request.text();
    if (text.length > 4000) throw new Error('too long');
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Invalid request.');
  }
  // A signed-in student: the number comes from the account's link, so a typed
  // number is ignored. Parents with no account send no token and keep the
  // guardian check below.
  const auth = request.headers.get('Authorization') || '';
  let key = null; // whose quota this lookup uses
  if (auth.startsWith('Bearer ')) {
    const { studentNumber, studentKey } =
      await accountStudent(env, auth.slice(7), 'You do not have access to these fees.');
    body = { ...body, studentNumber };
    key = studentKey;
  } else if (body && typeof body === 'object') {
    // No account: a typed student number is never trusted. Parents use the
    // guardian check below.
    body = { ...body };
    delete body.studentNumber;
  }
  const code = String(body?.code ?? '').replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z0-9]{4,10}$/.test(code)) throw new HttpError(400, 'Enter a valid payment code.');
  if (typeof body.studentNumber !== 'string') {
    const keys = Object.keys(body.answers || {});
    if (typeof body.guardian !== 'string' || keys.length !== 2 ||
        !keys.every((k) => ANSWER_FIELDS.includes(k))) {
      throw new HttpError(400, 'Enter the parent or guardian names and answer two questions.');
    }
  }

  // A student's lookup is counted before anything is read.
  if (key) await spend(env, key);
  const records = await query(env, '', {
    from: [{ collectionId: 'student_fees' }],
    where: { fieldFilter: {
      field: { fieldPath: 'paymentNumber' }, op: 'EQUAL', value: { stringValue: code },
    } },
  });
  // A parent's lookup is counted against the student the code belongs to; a
  // code that names no student is counted against the code itself.
  if (!key) {
    const number = records.find((r) => r.studentNumber)?.studentNumber;
    await spend(env, number ? bioKey(number) : `code_${code}`);
  }
  if (!(await verify(env, body, records, code))) {
    // Never say which part was wrong.
    throw new HttpError(403, 'Those details do not match our records.');
  }

  records.sort((a, b) => b.year - a.year || b.semester - a.semester);
  const out = [];
  for (const r of records) {
    const payments = await query(env, `/student_fees/${r.id}`, {
      from: [{ collectionId: 'payments' }],
      orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
    });
    out.push({
      paymentNumber: code, studentNumber: r.studentNumber, name: r.name, programType: r.programType,
      year: r.year, semester: r.semester, tuition: r.tuition, paid: r.paid,
      payments: payments.map((p) => ({
        amount: p.amount, method: p.method, reference: p.reference, createdAt: p.createdAt,
      })),
    });
  }
  return Response.json({ records: out }, { headers: { 'Cache-Control': 'no-store' } });
}
