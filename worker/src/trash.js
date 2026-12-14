// Daily server job (cron, see wrangler.toml). After the Registrar's "Semester
// ends on" date it deletes everything in `trash`; 3 days before, it reminds the
// Registrar. It touches only `trash`, its own notices and the two markers on
// `settings/semester`, never live data. Safe to run again at any time: each
// step is recorded for the end date it was done for.

import {
  createDocument,
  deleteDocuments,
  mergeDocument,
  query,
  read,
} from './service_account.js';

const DEFAULT_TOOLS = { read, query, createDocument, mergeDocument, deleteDocuments };

const REMINDER_DAYS = 3;
// One commit takes at most 500 writes. The free plan allows 50 subrequests a
// run, so a run clears at most 20 pages; the next run carries on.
const PAGE = 500;
const MAX_PAGES = 20;
const SCHOOL_UTC_OFFSET_HOURS = 3; // East Africa Time

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const isRealDate = (value) => {
  if (typeof value !== 'string') return false;
  const m = DATE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};

const toDay = (d) => d.toISOString().slice(0, 10);

/** Today's date at the school (YYYY-MM-DD). */
export const schoolDay = (now) =>
  toDay(new Date(now.getTime() + SCHOOL_UTC_OFFSET_HOURS * 3600 * 1000));

export function addDays(day, days) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return toDay(d);
}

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

// One notice per Registrar and end date; a repeat is a no-op (id already used).
async function notify(env, tools, kind, endsOn, title, body) {
  for (const uid of await activeRegistrars(env, tools)) {
    await tools.createDocument(env, 'notices', `${kind}_${endsOn}_${uid}`, {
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

// Deletes trash pages; returns how many were removed and whether it finished.
async function emptyTrash(env, tools) {
  let removed = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await tools.query(env, '', {
      from: [{ collectionId: 'trash' }],
      select: { fields: [{ fieldPath: '__name__' }] },
      limit: PAGE,
    });
    if (rows.length === 0) return { removed, done: true };
    await tools.deleteDocuments(env, rows.map((r) => `trash/${r.id}`));
    removed += rows.length;
  }
  return { removed, done: false };
}

/**
 * Does today's work and says what it did: 'cleaned', 'partial' (more to
 * delete next run), 'reminded' or 'none'.
 */
export async function runTrashJob(env, tools = DEFAULT_TOOLS, now = new Date()) {
  const semester = await tools.read(env, 'settings/semester');
  const endsOn = semester?.endsOn;
  if (typeof endsOn !== 'string' || !isRealDate(endsOn)) return { action: 'none' };

  const today = schoolDay(now);

  if (today > endsOn) {
    if (semester.cleanedFor === endsOn) return { action: 'none' };
    const { removed, done } = await emptyTrash(env, tools);
    if (!done) return { action: 'partial', removed };
    await notify(
      env, tools, 'trash_cleaned', endsOn, 'Trash was emptied',
      `The semester ended on ${endsOn}, so ${removed} item${removed === 1 ? '' : 's'} ` +
        'in Trash were deleted for good.',
    );
    await tools.mergeDocument(env, 'settings/semester', { cleanedFor: endsOn });
    return { action: 'cleaned', removed };
  }

  if (today >= addDays(endsOn, -REMINDER_DAYS) && semester.reminderFor !== endsOn) {
    await notify(
      env, tools, 'trash_reminder', endsOn, 'Trash will be emptied soon',
      `The semester ends on ${endsOn}. Everything in Trash is deleted for good the ` +
        'day after. Restore anything you still need before then.',
    );
    await tools.mergeDocument(env, 'settings/semester', { reminderFor: endsOn });
    return { action: 'reminded' };
  }

  return { action: 'none' };
}
