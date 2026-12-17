# API contract v1 (REST, JSON)

Base: `/api/v1`. Auth: email + password login sets an httpOnly, Secure, SameSite=Lax session cookie (`sid`) holding a random 32-byte token; the server stores only its SHA-256 in `sessions`. All routes except `/auth/login`, `/auth/logout` and `/openapi.json` need a valid session (`GET /auth/me` included). Every query is scoped to the logged-in owner.

Conventions:
- IDs are UUIDs. Timestamps are ISO 8601 UTC. Dates are `YYYY-MM-DD`.
- Tags: notes and reminders share `tag`: `general | escalation | callback | one_on_one | coaching | feedback | absence | handover` (default `general`).
- Lists support `?limit=&cursor=` and return `{ items, nextCursor }`.
- Errors: `{ error: { code, message, fields? } }` with 400/401/404/409/422.
- PATCH is partial update. DELETE returns 204.

## Auth
- `POST /auth/login` `{ email, password }` returns `{ user }`. Creates a new server-side session; if the request carries an existing session cookie, that session is revoked (token rotation).
- `POST /auth/logout` revokes the current session on the server and clears the cookie (204). A copied cookie stops working.
- `POST /auth/logout-all` revokes all of the user's sessions on every device and clears the cookie (204).
- `GET /auth/me` returns `{ user }`
- Session lifetime: sliding expiry of 30 days after last activity, with an absolute cap of 90 days after login. Revoked or expired sessions get 401. Expired/revoked sessions are cleaned up lazily on login and by `npm run sessions:cleanup`.

## Today (aggregate for the start screen)
- `GET /today?date=YYYY-MM-DD` returns `{ date, remindersDue, overdueReminders, tasksDue, overdueTasks, events, shifts, workAreaStaffing, absencesToday, checklists, handoverSummary }`. `remindersDue` = undone reminders on that Stockholm day; `overdueReminders` = undone reminders before it. An all-day task (`allDay: true`) is in `tasksDue` on its due date and becomes overdue the next day. `absencesToday` = absences covering that date (with `employeeName`). `checklists` = active checklists with active items and `completed` for that date. `handoverSummary` = B{ date, understaffedAreas, absences: [{ employeeName, kind }], openEscalations: [{ id, title, caseId, remindAt }], text }`; `text` is a Swedish plain-text summary for copy/paste. Open escalations = undone reminders with `tag = escalation` due on or before that day. In `workAreaStaffing`, each shift has `absent` (employee has an absence other than `late` that date) and absent employees are excluded from `assignedCount`. `workAreaStaffing`: one item per active (non-archived) work area, ordered by `sortOrder, name`: `{ id, name, color, minStaff, assignedCount, understaffed, shifts }`. `shifts` are that day's shifts in the area (`{ id, employeeId, employeeName, startsAt, endsAt }`, same day overlap as `shifts`), `assignedCount` = distinct employees among them, `understaffed = assignedCount < minStaff`.

## Tasks
- `GET /tasks?status=&assigneeId=&dueFrom=&dueTo=` (`assigneeId=me` = Leo's own)
- `POST /tasks` `{ title, description?, priority?, dueAt?, allDay?, assigneeId? }`. The time is optional: with `allDay: true`, `dueAt` is a date `YYYY-MM-DD` and is stored as Europe/Stockholm midnight of that day; otherwise `dueAt` is a timestamp. Responses include `allDay`.
- `GET|PATCH|DELETE /tasks/:id` (setting `status: "done"` stamps `completedAt`)

## Events (Leo's schedule)
- `GET /events?from=&to=`
- `POST /events` `{ title, startsAt, endsAt?, location?, description? }`
- `PATCH|DELETE /events/:id`

## Team
- `GET /employees?active=true`
- `POST /employees` `{ name, roleTitle?, phone?, email?, startedOn?, workAreaIds?, lastOneOnOneOn?, oneOnOneIntervalDays? }` (422 if a work area is not yours). Employee responses include `workAreaIds`, `lastOneOnOneOn`, `oneOnOneIntervalDays` (default 14), and computed `daysSinceLastOneOnOne` (null if never) and `oneOnOneOverdue` (true if never or `>= (oneOnOneIntervalDays ?? 14)`). `POST`/`PATCH` accept `lastOneOnOneOn?` and `oneOnOneIntervalDays?`.
- `GET|PATCH /employees/:id` (`GET` includes upcoming shifts, open tasks, latest notes and `upcomingReminders` = undone reminders for that employee, by `remindAt`, plus `workAreas` = `[{ id, name, color }]`, plus `recentAbsences` = latest 10 absences, newest first). `PATCH` accepts `workAreaIds` (replaces the list; `[]` clears)
- `DELETE /employees/:id` sets `active = false` (soft archive, same as `POST /employees/:id/archive`)
- `POST /employees/:id/archive`, `POST /employees/:id/restore` (no hard delete, history is kept)
- `GET /shifts?from=&to=&employeeId=&workAreaId=`
- `POST /shifts` `{ employeeId, startsAt, endsAt, location?, note?, workAreaId? }` (workAreaId must be yours, else 422; responses include `workAreaId`) (409 if it overlaps that employee's shift)
- `PATCH|DELETE /shifts/:id`
- `GET|POST /shift-templates`, `PATCH|DELETE /shift-templates/:id`: reusable shift presets. Body `{ name, startTime, endTime, location?, workAreaId? }`; responses include `workAreaId`, times `HH:MM` or `HH:MM:SS`; an `endTime` earlier than or equal to `startTime` means the shift runs past midnight (response has `overnight: true`). `GET` returns `{ items, nextCursor: null }` ordered by start time. None are seeded.

## Work areas (Arbetsområden)
- `GET /work-areas?includeArchived=false` returns `{ items, nextCursor: null }` ordered by `sortOrder, name`. Item: `{ id, name, color, minStaff, sortOrder, archived, createdAt }`.
- `POST /work-areas` `{ name, color?, minStaff?, sortOrder? }` (201; 409 `work_area_name_taken` if the owner already has that name). Defaults: `minStaff` 1, `sortOrder` 0.
- `PATCH /work-areas/:id` `{ name?, color?, minStaff?, sortOrder?, archived? }` (409 on duplicate name)
- `DELETE /work-areas/:id` (204): hard-deletes the area unless any shift or shift template uses it, in which case it is archived (`archived = true`) instead. Employee links are removed on hard delete.
- Seed: if the owner has no work areas at all, seeds `Telefon`, `Chatt`, `Mejl`, `Back office` (`minStaff` 1, `sortOrder` 1..4).

## Notes
- `GET /notes?employeeId=&taskId=&q=&pinned=&tag=`
- `POST /notes` `{ body, title?, employeeId?, taskId?, pinned?, tag? }`. Creating a note with `tag = one_on_one` and an `employeeId` sets that employee's `lastOneOnOneOn` to today (Stockholm) if newer or unset.
- `PATCH|DELETE /notes/:id`

## Reminders / follow-ups (Påminnelser, Uppföljningar)
- `GET /reminders?done=&employeeId=&tag=&caseId=&q=&from=&to=` (ordered by `remindAt` ascending; `q` searches title, note and caseId)
- `POST /reminders` `{ title, note?, remindAt, employeeId?, repeat?, tag?, caseId? }` (201). `repeat`: `none | daily | weekly | biweekly | monthly` (default `none`). Responses include `caseId`.
- `POST /reminders/:id/snooze` `{ until }` or `{ preset: "1h" | "tomorrow_9" | "next_week" }` (exactly one). `1h` = now + 1 hour; `tomorrow_9` = next calendar day 09:00 Stockholm; `next_week` = today + 7 days 09:00 Stockholm. Sets `remindAt`, `done = false`, `completedAt = null`.
- `GET|PATCH|DELETE /reminders/:id` (setting `done: true` stamps `completedAt`, `done: false` clears it). When `done` goes from false to true on a repeating reminder, the next occurrence is created (`remindAt` +1 day / +7 days / +14 days / +1 calendar month, clamped to month end, same Stockholm wall-clock time; copies title, note, tag, employeeId, caseId, repeat; `done: false`). `PATCH` returns the reminder plus `nextReminder` (null if none was created). Completing a reminder with `tag = one_on_one` and an `employeeId` sets that employee's `lastOneOnOneOn` to today if newer or unset.

## Absences (Frånvaro)
- `GET /absences?employeeId=&from=&to=` (dates; matches absences overlapping `[from, to]`; items include `employeeName`)
- `POST /absences` `{ employeeId, kind, startsOn, endsOn, note? }` (201). `kind`: `sick | vab | vacation | leave | late | other`. `endsOn >= startsOn`.
- `PATCH|DELETE /absences/:id`

## Daily checklists (Dagliga checklistor)
- `GET /checklists?date=YYYY-MM-DD&includeArchived=false` returns `{ items, nextCursor: null }`; each checklist has its active `items`, each with `completed` for `date` (default today in Stockholm).
- `POST /checklists` `{ name, sortOrder?, items?: [{ label, sortOrder? }] }` (201; 409 `checklist_name_taken` on duplicate name)
- `PATCH /checklists/:id` `{ name?, sortOrder?, archived? }`
- `DELETE /checklists/:id` (204): archived instead if any item has completions.
- `POST /checklists/:id/items` `{ label, sortOrder? }` (201)
- `PATCH /checklist-items/:id` `{ label?, sortOrder?, active? }`, `DELETE /checklist-items/:id` (204)
- `PUT /checklists/completions` `{ itemId, date, completed }` idempotent; returns `{ itemId, date, completed }`. Completions are per date, so checklists reset daily.
- Seed: if the owner has no checklists, seeds `Morgonmöte` and `Skiftöverlämning` with three Swedish items each.

## Notes for review
- Single owner now. `users.role` + `employees.user_id` allow employee logins later.
- Budgeting was removed: no categories, transactions, budgets or summary. The seed creates Leo's owner user and, if the owner has no work areas, the four default work areas, and the default checklists Morgonmöte and Skiftöverlämning if the owner has none.
- Stack: Node + TypeScript (Fastify), Postgres, Drizzle migrations, Zod validation shared as an OpenAPI spec for Frontend.
