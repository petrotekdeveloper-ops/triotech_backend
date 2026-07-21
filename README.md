# User registration & approval (frontend integration)

Auth is JWT-only. Send `Authorization: Bearer <token>` on protected routes. Tokens expire in ~7 days.

## Roles

| Actor | Auth | JWT |
|-------|------|-----|
| Admin | Env `ADMIN_USERNAME` / `ADMIN_PASSWORD` | `{ role: "admin", sub: "admin" }` |
| Sales user | DB user, **phone** + password | `{ role: "user", sub: "<userId>", designation: "sales" }` |

Only **sales** users exist in the DB. There are no manager users.

Approval: `pending` | `approved` | `rejected` (default `pending` on self-register). **Admin only** approves users.

## User endpoints

### `POST /api/users/register`
```json
{ "name", "phone", "password", "email?", "dob?" }
```
Creates pending sales user. No JWT.

### `POST /api/users/login`
`{ "phone", "password" }`

| Case | Status | Code |
|------|--------|------|
| Unknown phone | 404 | `PHONE_NOT_REGISTERED` |
| Bad password | 401 | `INVALID_PASSWORD` |
| Pending | 403 | `PENDING_APPROVAL` |
| Rejected | 403 | `REJECTED` |
| Approved | 200 | JWT + user |

### `GET /api/users/me`
User JWT → current profile.

## Admin endpoints

- `POST /api/admin/login` — `{ username, password }`
- `GET /api/admin/me`
- `GET /api/admin/users` — all users, newest first
- `GET /api/admin/users/:id`
- `POST /api/admin/users` — create (default `approved`)
- `PUT /api/admin/users/:id` — update; quick approve: `{ "approvalStatus": "approved" }`
- `DELETE /api/admin/users/:id`

## Frontend flow

1. Sales signup → show “awaiting admin approval”
2. Admin lists users → `PUT` with `{ approvalStatus: "approved" }`
3. User logs in with phone + password

## Env

```
PORT=5000
MONGODB_URI=...
ADMIN_USERNAME=...
ADMIN_PASSWORD=...
JWT_SECRET=...
```

---

# Daily sales logs (frontend integration)

Sales users log **amount per calendar day** (UTC midnight). Multiple logs per day are allowed. Admin has read/oversight + monthly target management only.

## Sales user APIs — `/api/sales` (approved sales JWT)

### `GET /api/sales/summary?year=2026&month=7`
```json
{
  "year": 2026,
  "month": 7,
  "monthlyTargetAmount": 100000,
  "myTotalSales": 45000,
  "remaining": 55000
}
```
`remaining` is `null` when no target is set.

### `GET /api/sales/daily?year=2026&month=7`
Raw DB rows for the month (no zero-fill):
```json
{ "year": 2026, "month": 7, "dailySales": [ /* ... */ ] }
```

### `POST /api/sales/daily`
```json
{ "date": "2026-07-10", "amount": 5000, "note": "Morning collection" }
```
→ `201` with created log.

### `GET /api/sales/daily/:id` | `PUT` | `DELETE`
Owner only → `404` if not yours. Do **not** use `virtual-zero:*` IDs.

## Admin sales APIs — `/api/admin` (admin JWT)

### `GET /api/admin/sales-users`
All approved sales users who can submit logs.

### `GET /api/admin/users/:id/daily-sales?year=2026&month=7`
Per-user month detail with zero-fill for missing days:
```json
{
  "user": { "userId", "name", "phone", "email" },
  "year": 2026,
  "month": 7,
  "monthTotal": 45000,
  "monthlyTargetAmount": 100000,
  "hasTarget": true,
  "remaining": 55000,
  "dailySales": [ /* real + synthetic zero rows */ ]
}
```

### `GET /api/admin/sales-logs?year=2026&month=7`
Or `?date=2026-07-10`. Optional `salesUserId`, `limit`.

Returns `{ dailySales: [...] }` with zero-fill (from **2026-05-01** through today).

Synthetic missing-day row:
```json
{
  "_id": "virtual-zero:<userId>:2026-07-10",
  "salesUserId": "...",
  "saleDate": "2026-07-10T00:00:00.000Z",
  "amount": 0,
  "note": "No sales log entered",
  "isSystemGenerated": true,
  "createdAt": null,
  "updatedAt": null
}
```

### `GET /api/admin/sales-logs?year=2026&month=7&groupBy=user`
```json
{
  "year": 2026,
  "month": 7,
  "monthlyByUser": [
    {
      "salesUserId": "...",
      "salesUserName": "...",
      "salesUserPhone": "...",
      "totalAmount": 45000,
      "targetAmount": 100000,
      "logCount": 12
    }
  ]
}
```

### `GET /api/admin/sales-logs/summary?year=2026&month=7`
Or `?date=YYYY-MM-DD` for a single day.

### `PUT /api/admin/users/:id/monthly-target`
```json
{ "year": 2026, "month": 7, "targetAmount": 100000 }
```

### `DELETE /api/admin/users/:id/monthly-target?year=2026&month=7`

## Validation

| Field | Rule |
|-------|------|
| date | `YYYY-MM-DD` or ISO → stored as UTC midnight |
| amount | finite, ≥ 0 |
| note | optional, trimmed, max 2000 chars |

## Status codes

- `400` — validation / not a sales submitter
- `404` — log not found / not owner / target not found
- `201` — log created
