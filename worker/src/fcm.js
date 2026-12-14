import { HttpError } from './common.js';
import { serviceToken } from './service_account.js';

const MESSAGING_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

export async function sendPush(env, to, notice) {
  const target = typeof to === 'string' ? { token: to } : { topic: to.topic };
  const accessToken = await serviceToken(env, MESSAGING_SCOPE);
  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          ...target,
          notification: {
            title: notice.sensitive ? 'New sensitive message' : notice.title,
            body: notice.sensitive
              ? `You have a private message from ${notice.fromName}. Open School App to view it.`
              : notice.body,
          },
          // Never put message text in the data payload. The app fetches the
          // recipient-only Firestore notice after the user opens the alert.
          data: { noticeId: notice.id },
          // High priority so Android delivers promptly, even in Doze mode.
          // The channel is created by MainActivity.kt; keep the id in step.
          android: {
            priority: 'HIGH',
            notification: { channel_id: 'school_alerts' },
          },
        },
      }),
    },
  );
  if (response.ok) return { sent: true, invalid: false };

  const failure = await response.json().catch(() => ({}));
  const errorCodes = (failure.error?.details || [])
    .map((detail) => detail.errorCode)
    .filter(Boolean);
  const invalid = failure.error?.status === 'UNREGISTERED' ||
    errorCodes.includes('UNREGISTERED');
  if (!invalid && response.status >= 500) {
    throw new HttpError(503, 'Push service is temporarily unavailable.');
  }
  return { sent: false, invalid };
}
