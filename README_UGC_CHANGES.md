# Backend UGC Safeguards — Changes Since `4422c37`

This document summarizes the uncommitted backend changes relative to the
repository's previous commit, `4422c37` (`applications count`). It supplements
the main [README](./README.md); it does not replace it.

## Scope

These changes add backend support for user-generated-content safeguards and
account moderation. No Flutter or other frontend files were changed. The
separate Flutter project must send the active Terms version when registering.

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

- Added `pending`, `approved`, and `removed` visibility states and a manual
  administrator review queue for new posts, comments, stories, story replies,
  messages, and relevant profile changes/registrations.
- Added a lightweight text-screening helper to flag suspicious spam/scam
  patterns for prioritized manual review. It does not automatically ban users
  based on a keyword match.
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
comprehensive semantic or visual classification. New UGC remains hidden until
an administrator reviews it. The backend does not guarantee a 24-hour review
time.

### Terms acceptance and authentication

- Added Terms acceptance records containing user, acceptance, version, and
  timestamp.
- Added `GET /auth/terms`, authenticated `GET /auth/terms/status`, and
  authenticated `POST /auth/terms/accept`.
- Required Terms acceptance for password registration, first-time Google
  registration, and OTP signup; existing-user login remains available.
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
- Ran `npm run migrate` successfully against the database configured by the
  local `.env`. This does not confirm that a separate production/EC2 database
  has been migrated.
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
New account requests must include `termsAccepted: true` and should submit the
version returned by this endpoint. OTP signup uses `terms_accepted` and
`terms_version`.

## Verification performed

- NestJS build passed.
- The full backend Jest suite passed during implementation; rerun it against
  the final worktree before merging/deployment.
- Local signup returned `201 Created` using the active Terms version; the
  temporary test account was deleted afterward.
- Local `GET /auth/terms` returned version `1.0`.
- Migration command completed successfully against the locally configured
  database.

## Deployment and configuration checklist

1. Run CI tests and build before deploying.
2. Ensure the deployment database's `DATABASE_URL` is correct and run
   `npm run migrate` there before restarting the service.
3. Configure `TERMS_VERSION` and `TERMS_URL` to match the published legal
   Terms and the version submitted by clients.
4. Configure Resend and active admin email addresses for report notifications.
5. Configure AWS credentials or an EC2 instance role for S3.
6. Configure a valid Firebase service-account file/credentials for Google
   login and FCM. Never commit `.env`, service-account JSON, private keys, or
   other credentials.
7. Establish a staffed review process; manual review is required and no
   24-hour handling guarantee is implemented.
8. Test the deployment database, email delivery, media access, and admin
   review workflow in the target environment.

No claim of Apple compliance is made by this change summary. Operational
readiness, legal Terms publication, client version alignment, and any required
automated media moderation remain deployment/product responsibilities.
