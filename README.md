# Water Quality Backend (Phases 2-8)

## Setup
1. `npm install`
2. Copy `.env.example` to `.env`, fill in `MONGO_URI` and `JWT_SECRET`
3. `npm run seed` (sample wards, users, complaints)
4. `npm run dev` (server on port 5000)

Photos: with no Cloudinary keys in `.env`, photos are saved to `./uploads` and served at `/uploads/...`.
Add the three `CLOUDINARY_*` values to switch to Cloudinary (recommended for deployment, since free hosts wipe local files).

## Auth API (Phase 3)
| Method | Endpoint | Access | Body |
|---|---|---|---|
| POST | /api/auth/register | Public | name, phone, password, ward? |
| POST | /api/auth/login | Public | phone, password |
| GET | /api/auth/me | Logged in | - |
| POST | /api/auth/staff | Admin | name, phone, password, role, ward (required for officer) |

## Complaint API (Phase 4)
Send `Authorization: Bearer <token>` on all of these.

| Method | Endpoint | Who | What |
|---|---|---|---|
| POST | /api/complaints | Citizen | Submit. `multipart/form-data`: category, description, severity?, ward?, lat?, lng?, address?, photo? |
| GET | /api/complaints/my | Citizen | Own complaints (`?status=&page=&limit=`) |
| GET | /api/complaints/assigned | Technician | Tasks assigned to me |
| GET | /api/complaints | Officer / Admin | All, with filters `?ward=&status=&severity=&category=&from=&to=&page=&limit=` (officers are limited to their own ward) |
| GET | /api/complaints/:id | Owner / ward officer / assigned tech / admin | Complaint + timeline |
| PUT | /api/complaints/:id/assign | Officer / Admin | `{ technicianId, remark? }` (also re-assigns) |
| PUT | /api/complaints/:id/status | Officer / Admin / Technician | multipart: status, remark?, photo? (technician must attach photo for Resolved) |
| PUT | /api/complaints/:id/severity | Officer / Admin | `{ severity }` |
| PUT | /api/complaints/:id/reopen | Citizen (owner) | `{ remark }` (reason is required) |
| GET | /api/wards | Public | Ward list for dropdowns |
| GET | /api/users/technicians | Officer / Admin | Technician list for the assign dropdown |

Status flow: `Submitted -> Under Review -> Assigned -> In Progress -> Resolved -> Reopened -> (Under Review | Assigned)`

Responses: `{ success, ... }`. Errors: `{ success: false, message }`.

## Dashboard API (Phase 6, officer / admin)
Officers are always limited to their own ward. Admins see everything and may pass `?ward=`.

| Method | Endpoint | Who | What |
|---|---|---|---|
| GET | /api/reports/summary | Officer / Admin | Totals, open/resolved, overdue (open > 7 days), average hours to fix, reopen rate, counts by status / problem type / seriousness, last 30 days per day, and (admin only) per ward |
| GET | /api/reports/map | Officer / Admin | Lightweight points (lat, lng, status, severity...) for the map, max 500, plus how many complaints have no GPS |
| GET | /api/reports/export.csv | Officer / Admin | CSV download (max 5000 rows, Excel-safe: UTF-8 BOM, formula-injection protected) |
| GET | /api/admin/users | Admin | Users with `?role=&q=&page=&limit=` |
| PATCH | /api/admin/users/:id | Admin | `{ isActive?, ward?, name? }` (deactivated users are locked out immediately; you cannot deactivate yourself; roles cannot be changed here) |
| GET / POST | /api/admin/wards | Admin | List wards with officer in charge / create a ward |
| PUT | /api/admin/wards/:id | Admin | `{ name?, officerInCharge? }` (also moves that officer into the ward) |

`GET /api/complaints`, `/api/reports/map` and `/api/reports/export.csv` share one filter set:
`ward, status, severity, category, from, to, q (words or complaint id), open=1, olderThan=<days>`; the list also takes `sort=oldest`.
Settings: `APP_TZ` (default Asia/Kolkata, used for "per day" counts) and `OVERDUE_DAYS` (default 7).

## Technician API (Phase 7)
| Method | Endpoint | Who | What |
|---|---|---|---|
| GET | /api/complaints/assigned | Technician | My tasks. `?active=1` = work still to do (Assigned + In Progress); `?status=`; `?sort=priority` = Critical first, then High / Medium / Low, oldest first within each level; `?page=&limit=` |
| GET | /api/complaints/assigned/summary | Technician | Workload counts: `assigned` (to start), `inProgress`, `todo`, `resolved`, `reopened` (citizen says not fixed; waiting for the officer) |
| GET | /api/complaints/:id | Assigned technician | Task detail with the reporter's name and phone, location and history (404 once the task is given to someone else) |
| PUT | /api/complaints/:id/status | Assigned technician | `status` = `In Progress` or `Resolved` (multipart). Resolving needs a proof `photo`; remark is optional |

## Notifications API (Phase 8)
Every role can use these; each person only ever sees their own notifications.

| Method | Endpoint | What |
|---|---|---|
| GET | /api/notifications | My notifications, newest first (`?unread=1&page=&limit=`), with the unread total |
| GET | /api/notifications/unread-count | Just the number (the bell icon polls this) |
| PUT | /api/notifications/:id/read | Mark one as read |
| PUT | /api/notifications/read-all | Mark all as read |
| GET / PUT | /api/notifications/preferences | `{ smsEnabled: true / false }` |
| GET | /api/admin/notifications | Admin: SMS delivery log (`?status=sent/failed/pending/logged/disabled/skipped_limit&type=&page=`), counts for the last 7 days and the active provider |
| POST | /api/admin/notifications/:id/retry | Admin: send a failed (or stuck) SMS again |

Who is told what, how to set up Fast2SMS or Twilio, and the SMS templates to register in India:
see **docs/SMS_SETUP.md**. Search for a complaint by its SMS code, for example `?q=AB12CD` or `?q=%23ab12cd`.

## Quick try with curl
```bash
TOKEN=$(curl -s localhost:5000/api/auth/login -H "Content-Type: application/json" \
  -d '{"phone":"9000000004","password":"citizen123"}' | node -pe "JSON.parse(require('fs').readFileSync(0)).token")

curl -s localhost:5000/api/complaints -H "Authorization: Bearer $TOKEN" \
  -F category="Foul Smell" -F description="Tap water smells bad" \
  -F severity=High -F lat=12.97 -F lng=77.59 -F photo=@photo.jpg
```

## Seed logins
| Role | Phone | Password |
|---|---|---|
| Admin | 9000000001 | admin123 |
| Officer | 9000000002 | officer123 |
| Technician | 9000000003 | tech123 |
| Citizen | 9000000004 | citizen123 |

## Structure
- `models/` schemas, `services/` business rules (status flow, assign)
- `controllers/` request handlers, `routes/` URL mapping
- `middleware/` auth (protect, authorize), upload (multer), error handler
- `utils/` AppError, asyncHandler, token, uploadImage, query (shared staff filters)
