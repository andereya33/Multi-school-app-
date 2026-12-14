// Student questions about a tutor's file.
//
//   POST /questions              {itemId, text}  a student with a PIN session
//   GET  /questions/{id}/photo   a tutor who may answer that question
//
// Only this Worker creates a question: the names, subject and topic come from
// the records, never from the app.

import { HttpError } from './common.js';
import { jsonBody } from './device_common.js';
import { kampalaDay } from './fees.js';
import { STUDYING, studentLink, studentSession } from './student_session.js';

export const DAILY_QUESTIONS = 5;
const MAX_TEXT = 500;
const ID = /^[A-Za-z0-9_-]{1,128}$/;

async function caller(request, env, tools) {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) throw new HttpError(401, 'Sign in to continue.');
  return tools.verifyIdTokenClaims(header.slice(7), env.FIREBASE_PROJECT_ID);
}

const covers = (assignment, topic) => {
  const topics = assignment?.topics || [];
  return topics.length === 0 || topics.includes(topic);
};

export async function askQuestion(request, env, tools) {
  const claims = await caller(request, env, tools);
  const link = await studentLink(env, claims.sub, tools.read);
  if (!link) throw new HttpError(403, 'Only students can ask questions.');
  const { student, studentKey } = await studentSession(env, claims, link, tools.read);
  if (!STUDYING.includes(student.status)) throw new HttpError(403, 'You do not have access.');

  const body = await jsonBody(request);
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text || text.length > MAX_TEXT) {
    throw new HttpError(400, `Write a question of up to ${MAX_TEXT} characters.`);
  }
  const gone = new HttpError(404, 'That file is not available.');
  if (typeof body.itemId !== 'string' || !ID.test(body.itemId)) throw gone;
  const item = await tools.read(env, `content_items/${body.itemId}`);
  if (!item || item.isArchived === true) throw gone;
  const subject = await tools.read(env, `subjects/${item.subjectId}`);
  if (!subject?.programType || subject.programType !== student.programType) throw gone;

  const day = kampalaDay();
  const used = await tools.increment(
    env, `claim_attempts/question_${studentKey}_${day}`, 'failures', 1);
  if (used > DAILY_QUESTIONS) {
    throw new HttpError(429,
      `You have asked ${DAILY_QUESTIONS} questions today. Try again tomorrow.`);
  }

  const id = crypto.randomUUID();
  const topic = item.topic || '';
  await tools.createDocument(env, 'student_questions', id, {
    studentKey,
    studentName: student.name || 'Student',
    subjectId: item.subjectId,
    topic,
    itemId: body.itemId,
    itemName: item.fileName || 'File',
    text,
    createdAt: new Date(),
    status: 'open',
    removed: false,
  });
  // The question is saved; a failed alert must not lose it.
  try {
    await alertTutors(env, tools, id, item.subjectId, topic, subject.name);
  } catch (error) {
    console.error('Question alert failed', error.message);
  }
  return Response.json({ id });
}

// A notice and a push to every tutor who may answer. Neither names the
// student or repeats the question.
async function alertTutors(env, tools, questionId, subjectId, topic, subjectName) {
  const assignments = await tools.query(env, '', {
    from: [{ collectionId: 'tutor_assignments' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'subjectId' }, op: 'EQUAL', value: { stringValue: subjectId },
      },
    },
    limit: 10,
  });
  const title = 'New student question';
  const body = `A student asked a question in ${subjectName || 'your subject'}.`;
  for (const assignment of assignments) {
    const uid = assignment.tutorId;
    if (!covers(assignment, topic)) continue;
    if ((await tools.read(env, `tutors/${uid}`))?.status !== 'active') continue;
    const noticeId = `question_${questionId}_${uid}`;
    await tools.createDocument(env, 'notices', noticeId, {
      toUid: uid,
      kind: 'student_question',
      title,
      body,
      sensitive: false,
      fromName: 'School App',
      ref: { type: 'student_question', id: questionId },
      createdAt: new Date(),
      readAt: null,
    });
    const devices = await tools.query(env, `/notification_devices/${uid}`, {
      from: [{ collectionId: 'tokens' }],
    });
    for (const device of devices) {
      if (typeof device.token !== 'string') continue;
      const result = await tools.sendPush(env, device.token, {
        id: noticeId, title, body, sensitive: false, fromName: 'School App',
      });
      if (result.invalid) {
        await tools.deleteDocument(env, `notification_devices/${uid}/tokens/${device.id}`);
      }
    }
  }
}

// The asker's own daily photo, only through a question this tutor may answer.
// Never the official photo.
export async function questionPhoto(request, env, tools, id) {
  const { sub } = await caller(request, env, tools);
  const denied = new HttpError(403, 'You do not have access.');
  if (!ID.test(id)) throw denied;
  const question = await tools.read(env, `student_questions/${id}`);
  if (!question || question.removed === true) throw denied;
  if ((await tools.read(env, `tutors/${sub}`))?.status !== 'active') throw denied;
  const assignment = await tools.read(env, `tutor_assignments/${sub}_${question.subjectId}`);
  if (!assignment || !covers(assignment, question.topic)) throw denied;
  const photo = (await tools.read(env, `student_profiles/${question.studentKey}`))?.photo;
  if (!photo) throw new HttpError(404, 'No photo.');
  return new Response(photo, {
    headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' },
  });
}
