export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// The Firestore database this request or job works in. school.js sets
// FIRESTORE_DATABASE from the platform record of the chosen school; it is never
// read from a request. Without it (the legacy single-school setup) the default
// database is used.
export const databaseId = (env) => env.FIRESTORE_DATABASE || '(default)';

export const documentsRoot = (env) =>
  `projects/${env.FIREBASE_PROJECT_ID}/databases/${databaseId(env)}/documents`;

export const firestoreBase = (env) =>
  `https://firestore.googleapis.com/v1/${documentsRoot(env)}`;
