# Hotfix 2.0 — Backend UGC Publishing and Chat Requests

This document summarizes the backend UGC safeguards and the Hotfix 2.0 changes
that restore normal publishing behavior and add recipient-approved chat
requests. It supplements the main [README](./README.md); it does not replace it.
Hotfix 2.0 was deployed from commit `f896927`; migration `0012` completed and
the deployment health check passed.

## Scope

These changes add backend support for user-generated-content safeguards and
account moderation. No Flutter or other frontend files were changed. New
clients should send the active Terms version; legacy password-registration
clients may omit the Terms field for compatibility.

## What changed

### Reports and administrator review

- Added reports for videos, comments, stories, story replies, profiles, and
  messages, with reason, optional description, status, timestamps, and reporter
  ownership.
- Added duplicate-open-report protection and a limit of 10 reports per
  reporter in a rolling 24-hour window. The count and insert are performed
  transactionally.
- Added authenticated user report submission and own-report status endpoints.
- Added administrator endpoints to filter/list reports, view details and
  reported content, update report status, inspect the review queue, approve or
  remove content, and query the moderation audit log.
- Added report email alerts to active administrators through the existing
  Resend integration. Email failure is logged and reported in the submission
  response; the report itself remains saved.

### Blocking and content access

- Added block, unblock, and blocked-user-list endpoints.
- Added database constraints/indexes against self-blocking and for block
  lookups.
- Blocks are enforced in backend feed, explore, profile, story, follow,
  comment, and chat/message queries and interactions, including direct resource
  access checks. Creating a block also removes follows in both directions.

### Moderation and account status

- Added `pending`, `approved`, and `removed` visibility states and an
  administrator review queue. Hotfix 2.0 restores normal publishing for
  profiles, comments, stories, story replies, and messages.
- New videos and photos publish immediately unless their title or description
  matches the lightweight suspicious-text screen; only those flagged posts
  are held for administrator review. The screen does not analyze image, video,
  or audio media and does not automatically ban users.
- Migration `0012_dazzling_zarek.sql` restores previously pending unflagged
  videos/photos, comments, stories, story replies, messages, profiles, and
  non-video moderation records. A video/photo remains pending only when it has
  a pending `flagged_text_review` record.
- New chats are message requests: the requester may send one introductory
  message, and the recipient must accept before either user can continue
  chatting. Existing chats default to accepted. Request inbox and accept/decline
  APIs are available, but the Flutter app needs corresponding request UI
  before this behavior is deployed to users.
- Added administrator actions to approve/remove content and warn, suspend,
  ban, or restore accounts. Moderation actions are recorded in an audit log.
- Added server-side account-status checks for password, Google, and OTP login
  and for authenticated/optional-auth requests. Expired suspensions can return
  to active status.
- Hardened S3 media URL resolution so missing AWS signing credentials do not
  turn ordinary profile reads into server errors; legacy HTTP media URLs are
  returned unchanged.

**Moderation limitation:** no external AI image, video, or text moderation
provider is configured. The screening helper is not a substitute for
comprehensive semantic or visual classification. Only text-flagged
video/photo posts are held by this hotfix; user reports remain available for
administrator review. The backend does not guarantee a 24-hour review time.

### Terms acceptance and authentication

- Added Terms acceptance records containing user, acceptance, version, and
  timestamp.
- Added `GET /auth/terms`, authenticated `GET /auth/terms/status`, and
  authenticated `POST /auth/terms/accept`.
- Password registration accepts a missing Terms field for compatibility with
  older clients; an explicit `false` is still rejected, and an omitted
  acceptance is not recorded as acceptance. First-time Google registration and
  OTP signup still require Terms acceptance; existing-user login remains
  available.
- Added rejection of banned/suspended accounts during login and protected
  access.

The backend's active Terms version defaults to `1.0` and can be set with
`TERMS_VERSION`; `TERMS_URL` is optional. During local testing, the backend
reported version `1.0` while the separate Flutter project used `2026-11`.
These values must be aligned. This backend change does not update the Flutter
project.

### Database and application configuration

- Extended the existing Drizzle schema with reports, user blocks, Terms
  acceptances, moderation records/actions, account status, and content
  moderation status.
- Added migrations:
  - `0009_crazy_the_fury.sql`
  - `0010_special_penance.sql`
  - `0011_empty_namora.sql`
  - `0012_dazzling_zarek.sql` (Hotfix 2.0: chat request fields and content
    visibility backfill)
- Earlier migration work was run against the database configured by the local
  `.env`; that does not confirm a separate production/EC2 database is migrated.
  Hotfix migration `0012` was applied successfully by the Hotfix 2.0 deployment.
- CI now packages the successful build output and deploys that artifact to EC2,
  avoiding a second memory-intensive build on the server. EC2 still installs
  dependencies and runs database migrations before restart.
- Changed the example PostgreSQL connection string to use
  `sslmode=verify-full`.
- Added a shared email service and reused it for existing password-reset email
  delivery and administrator report alerts.

## API overview

All paths below are relative to the backend origin, e.g.
`http://localhost:3000`.

### User JWT required

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/reports` | Submit a content report |
| `GET` | `/reports/:id` | View your own report status |
| `POST` | `/users/:id/block` | Block an account |
| `DELETE` | `/users/:id/block` | Unblock an account |
| `GET` | `/users/blocked` | List accounts you blocked |
| `GET` | `/auth/terms/status` | Check current Terms acceptance |
| `POST` | `/auth/terms/accept` | Record acceptance of current Terms |
| `GET` | `/chats/requests` | List incoming chat requests |
| `POST` | `/chats/:id/accept` | Accept an incoming chat request |
| `POST` | `/chats/:id/decline` | Decline an incoming chat request |

Example report request:

```http
POST /reports
Authorization: Bearer <user-jwt>
Content-Type: application/json

{
  "targetType": "video",
  "targetId": "<target-uuid>",
  "reason": "spam",
  "description": "Repeated unsolicited promotion"
}
```

### Admin JWT required

Admin endpoints require a separate JWT issued by `POST /admin/login` and an
active administrator account with an authorized admin role. A regular user
JWT is not sufficient.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/admin/reports` | List/filter reports |
| `GET` | `/admin/reports/:id` | View report, reporter, owner, and content details |
| `PATCH` | `/admin/reports/:id/status` | Mark reviewing or dismiss a report |
| `GET` | `/admin/moderation/queue` | List pending content |
| `PATCH` | `/admin/moderation/content/:targetType/:targetId` | Approve or remove/restore content |
| `POST` | `/admin/users/:id/moderation` | Warn, suspend, ban, or restore an account |
| `GET` | `/admin/moderation/actions` | Inspect moderation audit entries |

### Public Terms information

`GET /auth/terms` returns the required flag, active version, and optional URL.
New clients should send `termsAccepted: true` and the version returned by this
endpoint. Legacy password signup may omit those fields; omission does not create
a Terms acceptance record. OTP signup uses `terms_accepted` and `terms_version`
and still requires acceptance.

## Verification performed

- Hotfix 2.0: NestJS build passed; all 176 backend Jest tests passed.
- `npx drizzle-kit check` passed and `git diff --check` passed.
- CI artifact packaging layout and deployment workflow syntax passed local
  validation; the updated GitHub Actions workflow completed successfully.
- Migration `0012` completed on the deployment database, PM2 restarted, and the
  deployment health check passed.
- Local signup returned `201 Created` using the active Terms version; the
  temporary test account was deleted afterward.
- Local `GET /auth/terms` returned version `1.0`.
- Earlier migrations were run against the locally configured database; this
  does not include Hotfix 2.0 migration `0012`.

## Deployment and configuration checklist

1. Run CI tests and build; deployment uses the build artifact produced by CI.
2. Ensure the deployment database's `DATABASE_URL` is correct and run
   `npm run migrate` there before restarting the service; confirm migration
   `0012` completes successfully.
3. Configure `TERMS_VERSION` and `TERMS_URL` to match the published legal
   Terms and the version submitted by clients.
4. Configure Resend and active admin email addresses for report notifications.
5. Configure AWS credentials or an EC2 instance role for S3.
6. Configure a valid Firebase service-account file/credentials for Google
   login and FCM. Never commit `.env`, service-account JSON, private keys, or
   other credentials.
7. Establish a staffed review process; manual review is required and no
   24-hour handling guarantee is implemented.
8. Ship the Flutter chat-request inbox and accept/decline UI before enabling
   new-chat request enforcement for users.
9. Test the deployment database, email delivery, media access, chat requests,
    and admin review workflow in the target environment.

No claim of Apple compliance is made by this change summary. Operational
readiness, legal Terms publication, client version alignment, and any required
automated media moderation remain deployment/product responsibilities.
