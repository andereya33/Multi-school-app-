# Multi-school setup (phase 1: school context)

One Firebase project, one Firestore database per school, and a small `platform`
database that lists the schools. Only you, the app owner, add schools.

## What phase 1 does

- The **platform** database lists schools: `schools/{id}` holds `name`,
  `database` and `status` (public). A school's UHPAB number is in
  `schools/{id}/private/info` and in the unique index `uhpabNumbers/{key}`;
  neither can be read from the app.
- The **app** opens only the chosen school's database (`SchoolDb.firestore`)
  and sends the school id in the `X-School-Id` header on every Worker call.
- The **Worker** looks the school up in the platform database and works in that
  school's database. A database name sent by a request is never used. A
  suspended or unknown school is refused. Scheduled jobs run one school at a
  time.
- A build with no school (`SCHOOL_ID` empty) and a Worker with
  `REQUIRE_SCHOOL = "false"` keep using the legacy `(default)` database, so
  nothing changes until you turn this on.

Statuses: `provisioning` (being created, unusable), `awaiting_director`
(waiting for its director to open the school profile), `active`, `suspended`.

## One-time setup

1. Create the platform database, in the same location as your others:
   `firebase firestore:databases:create platform --location=<location> --project mult-school-app-1`
2. Deploy its rules: `firebase deploy --only firestore --project mult-school-app-1`
   (`firebase.json` now lists both the `(default)` and `platform` databases).
3. Make a service account key that can create and edit Firestore databases
   (for example the Cloud Datastore Owner role).

## Adding a verified school

```
export FIREBASE_PROJECT_ID=mult-school-app-1
export FIREBASE_SERVICE_ACCOUNT=/path/to/service-account.json
node tool/owner/add_school.mjs --id rcsn --name "School name" --uhpab <UHPAB number> --location <location>
```

Use `--dry-run` first to see what it would do. The same UHPAB number (however
it is typed) cannot be added twice. If a step fails, what was written is
undone.

Then deploy the school rules and indexes to the new `school-<id>` database. A
script that does this for every school comes in phase 2.

## Pointing a build at a school

`flutter build apk --dart-define=SCHOOL_ID=rcsn`. The app reads the school's
record from the platform database. If the school is unknown or suspended the
app shows a message and never falls back to another database. The Choose school
screen (phase 3) replaces this.

## Not isolated yet (phase 2)

- Sign-in is still one shared space; per-school sign-in comes in phase 2.
- Files in R2 are not yet in a folder per school, and push topics do not carry
  the school id. Do not put a second real school on this until phase 2 is done.
- The director's email and starting password are created in phase 2/3.

## Tests

- Worker: `cd worker && npm test` (includes a two-school test).
- Owner script: `node --test tool/owner/test/*.test.mjs`.
- Platform rules: with the Firestore emulator,
  `npm --prefix rules-tests run test:platform`.
