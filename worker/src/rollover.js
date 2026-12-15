// Daily server job (cron, see wrangler.toml). On the Registrar's "next semester
// starts on" date it moves every Active student up one semester, without
// waiting for exams. Everyone else is held where they are: pushed back, on
// leave, completed, transferred out, terminated, and students already in their
// track's last semester.
//
// Safe to run again at any time. Each student is stamped `rolledFor: <start
// date>` in the same write that moves them, so a run that stops half way
// carries on where it left off and never moves anyone twice. A run does at most
// MAX_PAGES pages (free plan: 50 subrequests a run); the next run continues.
//
// Touches only `students` (year, semester, rolledFor), its own notices and the
// markers on `settings/semester`.

import { documentsRoot } from './common.js';
import {
  createDocument,
  mergeDocument,
  query,
  read,
  updateDocuments,
} from './service_account.js';
import { isRealDate, schoolDay } from './trash.js';
import { nextSemester } from './tracks.js';

// The cron (wrangler.toml, second entry) that runs this job; index.js uses it
// to tell the two daily runs apart.
export const ROLLOVER_CRON = '10 3 * * *';

const DEFAULT_TOOLS = { read, query, createDocument, mergeDocument, updateDocuments };

// One commit takes at most 500 writes. Each page is one read and at most one
// commit, so 15 pages stay well inside the 50 subrequests of a run.
const PAGE = 500;
const MAX_PAGES = 15;

// Held reasons worth telling the Registrar about. Archived and graduated
// students are old records, not held ones.
const HELD_LABELS = {
  pushedBack: 'pushed back',
  onLeave: 'on leave',
  completedCourse: 'completed their course',
  transferredOut: 'transferred out',
  courseTerminated: 'terminated',
  terminated: 'terminated',
  retake: 'on retake',
  suspended: 'suspended',
  last: 'in their last semester',
};

const FIELDS = ['programType', 'year', 'semester', 'status', 'rolledFor'];

async function activeRegistrars(env, tools) {
  const rows = await tools.query(env, '', {
    from: [{ collectionId: 'staff' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'role' },
        op: 'EQUAL',
        value: { stringValue: 'registrar' },
      },
    },
  });
  return rows.filter((r) => r.status === 'active').map((r) => r.id);
}

// One notice per Registrar and key; a repeat is a no-op (id already used).
async function notify(env, tools, kind, key, title, body) {
  for (const uid of await activeRegistrars(env, tools)) {
    await tools.createDocument(env, 'notices', `${kind}_${key}_${uid}`, {
      toUid: uid,
      kind,
      title,
      body,
      fromUid: 'system',
      fromName: 'School App',
      createdAt: new Date(),
      readAt: null,
    });
  }
}

// Students after `afterId` (all of them when null), in id order.
function studentPage(env, afterId) {
  const q = {
    from: [{ collectionId: 'students' }],
    select: { fields: FIELDS.map((fieldPath) => ({ fieldPath })) },
    orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
    limit: PAGE,
  };
  if (afterId) {
    q.startAt = {
      values: [{
        referenceValue:
          `${documentsRoot(env)}/students/${afterId}`,
      }],
      before: false,
    };
  }
  return q;
}

/**
 * Moves students up for `start`. Returns the counts and whether every student
 * was seen. `moved` includes students moved by an earlier, interrupted run.
 */
async function moveStudents(env, tools, start) {
  const tally = { moved: 0, held: {} };
  const hold = (reason) => {
    if (Object.hasOwn(HELD_LABELS, reason)) {
      tally.held[reason] = (tally.held[reason] ?? 0) + 1;
    }
  };
  let afterId = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await tools.query(env, '', studentPage(env, afterId));
    const updates = [];
    for (const s of rows) {
      const status = s.status ?? 'active'; // a missing status means active
      if (status !== 'active') {
        hold(status);
        continue;
      }
      if (s.rolledFor === start) {
        tally.moved++; // done by an earlier run
        continue;
      }
      const next = nextSemester(s.programType, s.year, s.semester);
      if (next.held) {
        hold(next.held);
        continue;
      }
      updates.push({
        path: `students/${s.id}`,
        data: { year: next.year, semester: next.semester, rolledFor: start },
      });
    }
    await tools.updateDocuments(env, updates);
    tally.moved += updates.length;
    if (rows.length < PAGE) return { ...tally, done: true };
    afterId = rows[rows.length - 1].id;
  }
  return { ...tally, done: false };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function summary(tally, start, hasEnd) {
  const held = Object.entries(tally.held)
    .map(([reason, n]) => `${n} ${HELD_LABELS[reason]}`)
    .join(', ');
  return (
    `The semester starting ${start} has begun. ${plural(tally.moved, 'student')} ` +
    'moved up one semester.' +
    (held ? ` Held where they are: ${held}.` : '') +
    (hasEnd ? '' : " The semester's end date is not set; set it on the Semester calendar.")
  );
}

async function remindMissingDates(env, tools, today, endsOn) {
  await notify(
    env, tools, 'calendar_missing', today, "Set the next semester's dates",
    `The semester ended on ${endsOn}. Enter when the next one starts and ends on ` +
      'the Semester calendar, so students move up on time.',
  );
}

/**
 * Does today's work and says what it did: 'rolled' (students moved and the
 * calendar advanced), 'moved' (students moved, calendar waits for the Trash
 * clean), 'partial' (more students next run), 'promoted' (calendar advanced),
 * 'reminded' or 'none'.
 */
export async function runRolloverJob(env, tools = DEFAULT_TOOLS, now = new Date()) {
  const sem = await tools.read(env, 'settings/semester');
  if (!sem) return { action: 'none' };

  const today = schoolDay(now);
  const start = sem.nextStartsOn;
  const hasStart = isRealDate(start);
  const hasEnd = isRealDate(sem.nextEndsOn);

  if (!hasStart || today < start) {
    // Nothing to do yet; remind daily once the semester has ended and the next
    // dates are still missing.
    if (isRealDate(sem.endsOn) && today >= sem.endsOn && !(hasStart && hasEnd)) {
      await remindMissingDates(env, tools, today, sem.endsOn);
      return { action: 'reminded' };
    }
    return { action: 'none' };
  }

  let moved = null;
  if (sem.studentsRolledFor !== start) {
    const tally = await moveStudents(env, tools, start);
    if (!tally.done) return { action: 'partial', moved: tally.moved };
    await notify(
      env, tools, 'semester_rollover', start, 'Students moved up',
      summary(tally, start, hasEnd),
    );
    await tools.mergeDocument(env, 'settings/semester', { studentsRolledFor: start });
    moved = tally.moved;
  }

  // The Trash clean for the old end date runs on that date's `endsOn`; do not
  // replace it until that clean is done.
  const end = sem.endsOn;
  if (isRealDate(end) && today > end && sem.cleanedFor !== end) {
    return { action: 'moved', moved };
  }

  await tools.mergeDocument(env, 'settings/semester', {
    startsOn: start,
    endsOn: hasEnd ? sem.nextEndsOn : null,
    nextStartsOn: null,
    nextEndsOn: null,
  });
  return moved === null ? { action: 'promoted' } : { action: 'rolled', moved };
}
