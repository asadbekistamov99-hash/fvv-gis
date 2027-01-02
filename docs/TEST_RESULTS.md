# Verification results

## Administrator sign-in from the ordinary page, 2026-12-30

- API suite: **99 passed**; web app: **40 passed**; type check, lint and production build clean.
- Browser, phone size: an administrator created with a chosen password signed in with login and password, connected an authenticator, reached the panel, changed the password there and was refused with the old one. No session was left on the device.

## Registering hydrants in the field, 2026-12-28

- Web app: type check and lint clean, **39 tests passed**, production build succeeded. The API code did not change.
- Browser, phone size, as an employee: no way on without a place; GPS improving from 24 m to 4 m; a tap on the map; swapped coordinates refused; status and measurement date required; address and new passport fields saved; a repeated entry at the same place pointed to the registered one; its place corrected; the hydrant found by the nearest-hydrant search.
- Fixed on the way: the map did not move to a GPS position that arrived late.
- Registry, inspection, file, route, offline and administrator scenarios were repeated and passed. When many ran at once some sign-ins were refused by the limit of 15 a minute from one address; they passed when run apart.
- Not checked: satellite pictures (blocked in the test environment) and GPS of a real phone.

## Nearest hydrant, 2026-12-28

- API suite: **98 passed**. Web app: type check and lint clean, **37 tests passed**, production build succeeded.
- Browser, desktop and phone size, with real OpenStreetMap roads and made-up hydrants: the hydrant 374 m away by road was put before one that is 324 m away in a straight line but 1.61 km by road; a closer faulty hydrant was named but not offered; the route was drawn. Also checked: road service unreachable, no working hydrant, and starting from an emergency report.
- Not checked: satellite tiles (blocked in the test environment) and real hydrant data.

## Google and password sign-in instead of SMS — 2026-12-28 UTC

- Migration **0004** was applied to a database with data, reverted and applied again; `alembic check` found no pending changes. API suite: **97 passed**. Web app: type check and lint clean, **34 tests passed**, production build succeeded.
- Google ID tokens were signed with a local key: wrong audience, issuer, expiry and signature were refused; Google's signature check itself ran unchanged.
- Browser checks against a development server: a citizen signed in through a stand-in for Google's button and sent reports; Google unreachable and a bad token were explained; an employee applied, was approved, received a new password from the administrator and changed it; an administrator signed in with an authenticator. The registry, report, fieldwork and map checks below were repeated.
- Google's real script loaded under the production Content-Security-Policy without violations. A sign-in with a real Google account was **not** checked: it needs the operator's client ID.
- The Android app compiled (debug, Gradle 9.3.1). Its Google dialog was not run on a phone. Since January 2027 it opens the live site instead of bundled files; that signed release build was not run on a phone either.

## Backend restoration — 2026-12-28 UTC

The FastAPI/PostGIS backend was restored from Git history. The Flutter app and the old admin panel were not; sections below that mention them are historical.

- API suite: **70 passed** on Python 3.12 with PostgreSQL 17/PostGIS 3.5 (Docker), and again on Python 3.13 with PostgreSQL 16. `alembic check` found no pending schema changes.
- Operations scripts: **5 passed**. Web app: type check and lint clean, **13 tests passed**.
- `api` and `gateway` images built; `db`, `redis`, `api` and `gateway` ran together with Compose.
- HTTP checks: a wrong OTP was rejected; an administrator received no token before MFA; `/infrastructure` returned 401 without a token, 403 to a citizen and 30 objects to an employee; `/admin/users` returned 403 to both.
- Not exercised: Eskiz SMS, Firebase, S3, ClamAV, Martin, OSRM, backup/restore, production TLS.
- Web sign-in, roles, profile and employee applications use this API; checked in a browser against a development server.

## Inspections, object files and routes on the backend — 2026-12-28 UTC

- API suite: **74 passed**. Web app: type check and lint clean, **30 tests passed**, production build succeeded.
- Browser checks against a development server: an object and its file created offline were uploaded in order, once, although the first answer was lost; an inspection written offline was recorded once; a refused one stayed in the form; a supervisor approved and withdrew an employee's route, and the employee was notified, navigated offline and saw the withdrawal; old local inspections and files were sent; copies left the device on sign-out. The report and registry checks below were repeated.
- Routes were calculated by the public OSRM server routing.openstreetmap.de. The Compose `osrm` service and ClamAV were not exercised.

## Citizen reports and notifications on the backend — 2026-12-28 UTC

- Migration **0003** adds the staff answer and the time of writing to reports; `alembic check` found no pending changes. API suite: **72 passed**. Web app: type check and lint clean, **27 tests passed**, production build succeeded.
- Browser checks against a development server: a citizen's report with a photo reached the admin panel; the answer and a notification reached the citizen; an emergency pin written offline was registered once although the first answer was lost; an interrupted photo upload resumed; a refused report stayed in the form; a guest was sent to sign in; an old local report was sent under its author; personal data left the device on sign-out. The registry checks below were repeated.
- A photo download was checked after marking the file clean by hand in the test database. ClamAV, push messages and SMS were not exercised.

## Web registry on the backend — 2026-12-28 UTC

- API suite: **71 passed** (PostgreSQL 16). Web app: type check and lint clean, **23 tests passed**, production build succeeded.
- Browser checks against a development server: create, edit, return with a reason, correct and publish; an author cannot approve their own object; offline create and edit sent once; an answer lost in transit did not create a duplicate; version conflict kept or discarded; a duplicate code corrected in the form; review from the admin panel; offline copy after a reload, hidden once the operational grant expires and removed on sign-out; old local objects sent to the server.
- No deployed server or Android build was checked.

Only executed checks are recorded as successful. Source files, deployment configuration, and expected artifact paths do not prove a running integration or a successful Android build.

## Backend — 2026-11-09 UTC

- Environment: Python 3.12.14; native PostgreSQL 17.11/PostGIS 3.5 in this workspace.
- `uv run --env-file ../../.env alembic current`: migration **0001 (head)**.
- `uv run --env-file ../../.env alembic check`: **no new upgrade operations detected**.
- `uv run --env-file ../../.env python -m pytest -q` from `services/api`: **65 passed, 1 warning in 17.32 seconds**.
- The warning is an upstream Starlette/httpx test-client deprecation. It did not fail a test.
- API launched on port 8000 using sanitized `.env.application` configuration, separate application/public database logins, and disabled access logs.
- Actual HTTP checks: `/health/ready` returned `ready`; public GIS returned the separately published synthetic feature; `/tiles/style.json` returned MapLibre style version 8.
- OpenAPI was exported from the application to [openapi.json](openapi.json).

The full PostgreSQL/API suite exercises:

1. Three employees create thirty records, independently reviewed and published, visible to appropriately scoped colleagues.
2. Citizen and pending-employee restrictions across passports, spatial queries, public tiles, attachments, and search.
3. Same-assignment RBAC/ABAC checks, explicit public publication, direct public database-role isolation, and append-only audit protection.
4. OTP registration, expiry, administrator MFA, challenge replay, rotating refresh-token reuse detection, and device logout.
5. Invalid WGS84 geometry, pipeline connectivity, nullable technical measurements, dated pressure observations, and kPa/bar/atm conversion.
6. Concurrent-edit conflicts, payload-bound idempotent synchronization, policy-epoch reset, and revoked-session replay.
7. Pending inspection/attachment visibility and registry filters that use only the reader's visible revision.
8. Upload quarantine and report ownership.
9. Approved retention policy enforcement, legal holds, failed-commit safety, retryable file deletion, and deletion-journal replay after restore.
10. Allowlisted pre-registration organization names, protected administrator grants, out-of-scope assignment replacement denial, recipient-only private notifications, and restricted public-notification review queues.
11. Immediate removal of consumed registration challenges and cleanup of expired authentication challenges without deleting active challenges.

## Other application checks

- Administration panel: the earlier recorded run completed **8 tests** and a production build. Browser workflow and visual checks need a fresh recorded result before final acceptance.
- Flutter: dependency resolution and generated models exist. Analyzer/widget-test completion and APK/AAB generation have not yet been confirmed in this report.
- Operational scripts: the ops agent recorded **5 passing tests** for restore validation and Compose credential boundaries; use final consolidated results when available.

## External integrations and release status

- No live Eskiz SMS or Firebase push message was sent by these tests.
- No official dispatch service, production dataset, production hosting, real employee affiliation, or live citizen-service operation was exercised.
- S3, ClamAV, OSRM, signed release artifacts, restore exercises against operator backups, and production security/governance acceptance require their own execution evidence.
- An APK or AAB must not be reported as generated until the build succeeds and the artifact is verified to exist.

## Current continuation run — 2026-11-10 UTC

- Backend revalidation: **65 passed**; PostGIS migration and Redis readiness passed.
- Admin panel revalidation: **8 tests passed**; TypeScript/Vite production build passed.
- Operations scripts: **5 passed**.
- Flutter SDK source pinned at `3.47.8` was prepared under the workspace toolchain directory, but its Dart SDK bootstrap was blocked by the managed network policy (`storage.googleapis.com` returned HTTP 403). The environment configuration service also failed to save the required allowlist update. Therefore Flutter dependency resolution, code generation, analyzer, mobile tests, and Android APK/AAB builds remain **unrun**.
- No APK artifact exists from this run. Do not claim an APK until the Dart SDK download is allowed and the full Flutter/Gradle sequence completes.
- Once network access is available, the reproducible mobile sequence is: `flutter pub get --enforce-lockfile`; `dart run build_runner build --delete-conflicting-outputs`; `flutter analyze`; `flutter test`; `flutter build apk --debug --dart-define=API_BASE_URL=http://10.0.2.2:8000/api/v1`. For release, run the same checks followed by `flutter build apk --release` and `flutter build appbundle --release` with an approved HTTPS `/api/v1` URL and signing secrets supplied only through the protected environment.

## Full-stack run — 2026-12-28 UTC

- API suite **77 passed**; web unit tests **33 passed**; ESLint, TypeScript and the production build clean.
- `scripts/deploy` started the production composition (PostGIS, Redis, API, worker, maintenance, SeaweedFS, ClamAV, Caddy) from an empty server and again as an update. The run used a local certificate, a stand-in for the Eskiz SMS API and test boundaries of the regions.
- Through the browser over HTTPS on that stack: administrator sign-in with SMS code and authenticator, employee application and approval, a new object with a photo, the ClamAV verdict from the worker, the download, and road directions. No Content-Security-Policy violation was reported.
- An encrypted backup of the database, the private files and the deletion journal was made and opened with its key. A restore was not repeated.
- OSRM 26.10 binaries prepared and served a synthetic road grid. `scripts/fetch-routing.py` itself was not run to the end: Geofabrik and the container image's file host were unreachable from the test machine.
- In the browser with the development server: offline area download, pause, resume, deletion and opening the application and the map without a network; transit, cycling and relief layers; publishing to and archiving from the citizens' map; report triage by a regional supervisor.
- Still not exercised: real Eskiz SMS, Firebase push, a public domain certificate, the Martin tile server, the Android build.
