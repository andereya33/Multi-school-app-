import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sendStudentNotice, studentNotices } from '../src/student_notices.js';

const post = (body) => new Request('https://worker.example/x', {
  method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body),
});
const get = () => new Request('https://worker.example/x', {
  headers: { Authorization: 'Bearer t' },
});
const notice = {
  title: 'T', body: 'B', programmes: ['certificateNursing'], years: [2],
  requestId: 'abcdefghijklmnop',
};

function tools(role, rows = []) {
  const topics = [];
  return {
    topics,
    verifyIdTokenClaims: async () => ({ sub: 'u', pinUntil: Date.now() / 1000 + 60 }),
    read: async (_e, path) => ({
      'staff/u': role ? { status: 'active', role, name: 'N' } : null,
      'student_links/u': { studentId: 's', studentNumber: '1', studentKey: 'N_1' },
      'students/s': { programType: 'certificateNursing', year: 2 },
    })[path] ?? null,
    createDocument: async () => true,
    query: async () => rows,
    sendPush: async (_e, to) => { topics.push(to.topic); return { sent: true }; },
  };
}

describe('student notices', () => {
  it('pushes to the chosen group', async () => {
    const t = tools('principal');
    await sendStudentNotice(post(notice), {}, t);
    assert.deepEqual(t.topics, ['school_p_certificateNursing_y_2']);
  });

  it('refuses other staff', async () => {
    await assert.rejects(sendStudentNotice(post(notice), {}, tools('bursar')));
  });

  it('shows a student only their own groups', async () => {
    const t = tools(null, [
      { id: 'a', audience: ['all'] },
      { id: 'b', audience: ['y_1'] },
      { id: 'c', audience: ['p_certificateNursing_y_2'] },
    ]);
    const data = await (await studentNotices(get(), {}, t)).json();
    assert.deepEqual(data.notices.map((n) => n.id), ['a', 'c']);
  });
});
