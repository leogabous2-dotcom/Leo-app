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
- `GET /today?date=YYYY-MM-DD` returns `{ date, remindersDue, overdueReminders, tasksDue, overdueTasks, events, shifts, workAreaStaffing, absencesToday, checklists, handoverSummary, upcomingBirthdays, upcomingAnniversaries }` (Release 2). `remindersDue` = undone reminders on that Stockholm day; `overdueReminders` = undone reminders before it. An all-day task (`allDay: true`) is in `tasksDue` on its due date and becomes overdue the next day. `absencesToday` = absences covering that date (with `employeeName`). `checklists` = active checklists with active items and `completed` for that date. `handoverSummary` = B{ date, understaffedAreas, absences: [{ employeeName, kind }], openEscalations: [{ id, title, caseId, remindAt }], text }`; `text` is a Swedish plain-text summary for copy/paste. Open escalations = undone reminders with `tag = escalation` due on or before that day. In `workAreaStaffing`, each shift has `absent` (employee has an absence other than `late` that date) and absent employees are excluded from `assignedCount`. `workAreaStaffing`: one item per active (non-archived) work area, ordered by `sortOrder, name`: `{ id, name, color, minStaff, assignedCount, understaffed, shifts }`. `shifts` are that day's shifts in the area (`{ id, employeeId, employeeName, startsAt, endsAt }`, same day overlap as `shifts`), `assignedCount` = distinct employees among them, `understaffed = assignedCount < minStaff`.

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

## Release 2

### Birthdays & work anniversaries (Drop A)
- Employees gain `birthday` (`MM-DD`, e.g. `03-14`; `02-29` allowed) and `startDate` (`YYYY-MM-DD`, column `start_date`). Both optional and nullable on `POST /employees` and `PATCH /employees/:id`; `null` clears. Invalid values are 422. `startedOn` (the older field) is unchanged.
- `GET /today?date=` also returns `upcomingBirthdays`: `[{ employeeId, employeeName, birthday, date, daysUntil, isToday }]` and `upcomingAnniversaries`: `[{ employeeId, employeeName, startDate, date, years, daysUntil, isToday }]` for active employees whose next occurrence is 0-14 days from the requested date (year wrap Dec -> Jan handled). Anniversaries count only from 1 year onwards. Feb 29 falls on Feb 28 in non-leap years. Sorted by `daysUntil`, then name.

### Snabbsvar / response templates (Drop A)
- Item: `{ id, title, category, body, usageCount, lastUsedAt, sortOrder, createdAt, updatedAt }`.
- `GET /templates?category=&q=` returns `{ items, nextCursor: null }` ordered by `sortOrder`, title. `q` is a case-insensitive search in title, body and category.
- `POST /templates` `{ title, body, category?, sortOrder? }` (201; `category` defaults to `general`).
- `PATCH /templates/:id`, `DELETE /templates/:id` (204).
- `POST /templates/:id/use` increments `usageCount` and sets `lastUsedAt` (call when the template is copied).
- `POST /templates/seed` idempotently inserts 4 default Swedish Snabbsvar (`Hälsning`, `Vi återkommer`, `Eskalering`, `Avslut`) only if the owner has no templates; returns `{ seeded, items }`.

### Global search (Drop A)
- `GET /search?q=&limit=` (`limit` 1-50 per entity type, default 20). Case-insensitive substring match. Returns `{ query, totalCount, employees, tasks, reminders, notes, templates, workAreas, coachingSessions }`. Searched fields: employees name/roleTitle/email/phone, tasks title/description, reminders title/note/caseId, notes title/body, templates title/body/category, work areas name, coaching summary/strengths/actionItems/caseId/employee name. Empty `q` returns empty lists. `%` and `_` are matched literally.

### Calendar export .ics (Drop A)
- `GET /calendar/export.ics?include=&from=&to=` returns `text/calendar; charset=utf-8` (RFC 5545, CRLF line endings, folded at 75 octets, TEXT escaped), `Content-Disposition: attachment; filename="leo-app.ics"`.
- `include`: comma-separated `reminders` (default), `shifts`, `birthdays` (birthdays also include work anniversaries). Unknown value: 422.
- `from`/`to`: `YYYY-MM-DD` Stockholm dates, inclusive. They filter reminders by `remindAt`, shifts by overlap, and birthdays/anniversaries by occurrence. Without them all reminders/shifts are exported and birthdays cover the next 365 days from today.
- Reminders: timed UTC events (15 min) with a display alarm at start. Shifts: timed events in `TZID=Europe/Stockholm` (VTIMEZONE included). Birthdays/anniversaries: all-day events with an alarm the day before at 09:00; archived employees are skipped; UIDs are stable.

### Coaching & QA log (Drop B)
- Item: `{ id, employeeId, sessionDate, caseId, workAreaId, qaScore, summary, strengths, actionItems, createdAt, updatedAt }`. `qaScore` 0-100 integer or null.
- `GET /coaching?employeeId=&from=&to=` (dates on `sessionDate`), newest first, `{ items, nextCursor: null }`.
- `POST /coaching` `{ employeeId, sessionDate, summary, caseId?, workAreaId?, qaScore?, strengths?, actionItems? }` (201; 422 if the employee or work area is not yours).
- `GET|PATCH|DELETE /coaching/:id`. Deleting an employee deletes their sessions.

### KPI log (Drop B)
- Item: `{ id, entryDate, employeeId, workAreaId, csat, ahtSeconds, fcrPercent, volume, notes, createdAt, updatedAt }`. `employeeId` null = team-wide. Ranges: `csat`, `fcrPercent` 0-100; `ahtSeconds`, `volume` >= 0 integers.
- `GET /kpis?employeeId=&workAreaId=&from=&to=&scope=team|agent` ordered by `entryDate`. `scope=team` = entries without employee, `scope=agent` = entries with employee.
- `POST /kpis` `{ entryDate, employeeId?, workAreaId?, csat?, ahtSeconds?, fcrPercent?, volume?, notes? }` (201). `GET|PATCH|DELETE /kpis/:id` (`employeeId: null` makes an entry team-wide).
- `GET /kpis/summary?days=7&to=&employeeId=&workAreaId=&scope=` (`days` 1-366, default 7; `to` default today in Stockholm). Current window = `days` days ending on `to`; previous window = the `days` days before it. Returns `{ days, current: { from, to, count }, previous: { from, to, count }, csat, ahtSeconds, fcrPercent, volume, volumeTotal: { current, previous } }` where each metric is `{ current, previous, delta }` = average of non-null values (rounded to 2 decimals), `delta = current - previous` (null if either window lacks data).
- Team-wide entries carry `owner_id` so they stay scoped to the owner.

### Onboarding checklist / introduktion (Drop B)
- Item: `{ id, employeeId, title, category, dueDayOffset, completed, completedAt, sortOrder, createdAt, updatedAt }`.
- `GET /employees/:id/onboarding` returns `{ items, completedCount, totalCount, percentComplete }` (percent rounded; 0 when empty), ordered by `sortOrder`.
- `POST /employees/:id/onboarding` `{ title, category?, dueDayOffset?, sortOrder? }` (201).
- `POST /employees/:id/onboarding/seed` idempotently seeds the 9 default Swedish CS onboarding items only if the employee has none; returns `{ seeded, items, completedCount, totalCount, percentComplete }`.
- `PATCH /onboarding/:itemId` `{ title?, category?, dueDayOffset?, sortOrder?, completed? }` (`completed: true` stamps `completedAt`, `false` clears it). `DELETE /onboarding/:itemId` (204).
- Unknown or other owners' employees/items: 404.

## Drop 3A

Field names follow `design/spec.md` §D3.11.

### Skills & languages (Kompetensmatris)
- Employees gain `skillLevels: [{ workAreaId, level }]` and `languageLevels: [{ language, level }]`; `level` is `certified | training`. A work area without an entry = not trained. `workAreaIds` lists the same areas as `skillLevels`.
- `POST/PATCH /employees` accept `skillLevels?` (replaces links and levels; takes precedence over `workAreaIds`) and `languageLevels?` (replaces languages). Areas added through `workAreaIds` become `certified`; areas that stay linked keep their level. Existing Release 1 links are `certified`.
- `PUT /employees/:id/skills` `{ skillLevels?, languageLevels? }` replaces the given lists; returns the employee.
- `GET /skills/matrix?workAreaId=&certifiedOnly=&includeInactive=` returns `{ workAreas: [{ id, name, color }], languages: [..], employees: [{ id, name, active, skills: [{ workAreaId, level | null }], languages: [{ language, level }] }] }`. Active employees and non-archived areas by default.

### Coverage helper (Täckningshjälp)
- `GET /coverage/suggestions?workAreaId=&date=` (`date` default today in Stockholm; `workAreaId` required). Returns `{ date, workArea: { id, name, minStaff }, assignedCount, understaffed, absences: [{ employeeId, employeeName, kind }], availableToday, notScheduledToday }`.
- `availableToday` (Lediga och utbildade idag): active employees with a shift that day, not absent (except `late`), not already on the target area, and trained on it; certified first, then training, then by name.
- `notScheduledToday` (Kan området men jobbar inte idag): active employees certified on the area with no shift that day.
- Candidate: `{ employeeId, employeeName, phone, level, currentWorkAreaId, currentWorkAreaName, shiftStartsAt, shiftEndsAt }`. `absences` lists absent employees scheduled on the area or trained on it.

### Breaks (Rast- & lunchschema)
- Break: `{ id, employeeId, employeeName, date, kind, startsAt, endsAt, workAreaId, createdAt, updatedAt }`; `kind`: `break | lunch`; `startsAt`/`endsAt`: `HH:MM`, `endsAt > startsAt`.
- `GET /breaks?date=&from=&to=&employeeId=&workAreaId=` returns `{ items, nextCursor: null }` ordered by date, start.
- `POST /breaks` `{ employeeId, date, startsAt, endsAt, kind?, workAreaId? }` (201). Omitted `workAreaId` = area of the employee's first shift that day (null if none).
- `GET|PATCH|DELETE /breaks/:id`.
- `GET /today` adds `breaks` (that date) and `breakDips`: `[{ workAreaId, workAreaName, startsAt, endsAt, availableCount, minStaff }]`. A dip is a period where, for an area, employees whose shift covers the period minus those on a break (absent employees excluded; a break without area uses the employee's shift area) is below `minStaff`, and at least one of them is on break.

### Incidents (Driftstörningslogg)
- Incident: `{ id, title, startedAt, resolvedAt, workAreaIds, workaround, ticketId, active, durationMinutes, teamUpdateText, createdAt, updatedAt }`. `resolvedAt: null` = active. `teamUpdateText` = `Driftstörning: {title}. Start {HH:MM}. Påverkar: {areas}. Tillfällig lösning: {workaround}. Ärende #{ticketId}` (empty parts omitted).
- `GET /incidents?status=active|resolved|all&from=&to=&workAreaId=` newest start first.
- `POST /incidents` `{ title, startedAt?, resolvedAt?, workAreaIds?, workaround?, ticketId? }` (201; `startedAt` defaults to now).
- `GET|PATCH|DELETE /incidents/:id` (`PATCH` with `resolvedAt: null` reopens).
- `POST /incidents/:id/resolve` `{ resolvedAt? }` (Avsluta, default now; 422 if before start), `POST /incidents/:id/reopen` (Återöppna).
- `GET /today` adds `activeIncidents` (unresolved, newest start first). `handoverSummary.incidents` = active incidents plus incidents resolved on that date; the text gets a `Driftstörningar:` block (resolved ones end with `Avslutad HH:MM`), omitted when empty.
- `GET /search` adds `incidents` (title, workaround, ticketId).

### VIP follow-ups (VIP-bevakning)
- Reminders gain `vip: boolean` (default false) on responses; `POST/PATCH /reminders` accept `vip`; `GET /reminders?vip=true|false` filters. The next occurrence of a repeating reminder keeps `vip`. Completing keeps the flag.
- `GET /today` adds `vipReminders`: open VIP follow-ups regardless of due date, by `remindAt`. `handoverSummary.vipCases`: `[{ id, title, caseId, remindAt }]`, and the text gets a `VIP-ärenden:` block when non-empty.

## Drop 3B

### Kundtrender (contact trends)
- `ContactTrend { id, label, workAreaId, archived, sortOrder, createdAt, updatedAt }`. Counts live per ISO week in `ContactTrendCount { trendId, weekStart /* Monday */, count }`; a new week starts at 0 and earlier weeks are kept.
- `GET /contact-trends?weekStart=&includeArchived=` → `{ weekStart, previousWeekStart, isoWeek, isoYear, items: [{ ...ContactTrend, count, previousCount, delta }], total }`. `weekStart` may be any date in the week and is normalised to its Monday; default is the current ISO week (Europe/Stockholm). Sorted by `sortOrder`, then label. Archived trends are hidden unless `includeArchived=true`.
- `GET /contact-trends/top?weekStart=&limit=3` → `{ weekStart, items: [{ id, label, count }] }`, non-zero counts only.
- `POST /contact-trends { label, workAreaId?, sortOrder? }` → 201. `PATCH /contact-trends/:id { label?, workAreaId?, archived?, sortOrder? }`. `DELETE /contact-trends/:id` → 204, removes its counts.
- `POST /contact-trends/:id/increment { weekStart?, delta? }` → the week item. `delta` defaults to +1 (negative to correct); the count never goes below 0.
- `POST /contact-trends/reset-week { weekStart? }` (Nollställ veckan) → `{ weekStart, reset }`; sets that week's counts to 0, other weeks untouched.

### Team-puls (team pulses)
- `TeamPulse { id, date, mood: "calm" | "normal" | "busy" /* Lugnt | Normalt | Hektiskt */, note, updatedAt }`, one per date.
- `GET /team-pulses?from=&to=` → `{ items }`, by date. `GET /team-pulses/:date` → the pulse or `null`.
- `PUT /team-pulses/:date { mood, note? }` upserts; an omitted `note` keeps the stored note, `note: null` clears it. `DELETE /team-pulses/:date` → 204, idempotent.

### Eskaleringskontakter (escalation contacts)
- `EscalationContact { id, name, area /* e.g. "Teknik" | "Faktura" | "Logistik" | "Akut" | custom */, contact, notes, sortOrder, createdAt, updatedAt }`. No seed.
- `GET /escalation-contacts?q=&area=` (area is a case-insensitive exact match; `q` searches name, area, contact and notes), sorted by `sortOrder`, then name. `POST`, `GET/PATCH/DELETE /escalation-contacts/:id`.

### Snabbfångst (quick captures)
- `QuickCapture { id, text, createdAt, status: "inbox" | "converted" | "dismissed", convertedTo: { type: "reminder" | "task" | "note", id } | null }`.
- `GET /quick-captures?status=inbox|converted|dismissed|all` (default `inbox`), newest first. `POST /quick-captures { text }` → 201. `GET /quick-captures/:id`. `PATCH /quick-captures/:id { text?, status?: "inbox" | "dismissed" }`. `DELETE /quick-captures/:id`.
- `POST /quick-captures/:id/dismiss` (Avfärda) and `POST /quick-captures/:id/restore` (Ångra, back to inbox). Both return 422 for a converted capture.
- `POST /quick-captures/:id/convert { type, id?, remindAt?, employeeId?, dueAt? }` → `{ capture, created }`. With `id`, links an existing item the client created (422 if not found for this owner). Without `id`, the server creates it from the text: a follow-up at `remindAt` (default tomorrow 09:00 Stockholm), a task with optional `dueAt`, or a note. `created` is the new item, or `null` when linking. Converting an already converted capture → 422.

### Idag and search
- `GET /today` adds `inboxCount` (quick captures in the inbox) and `teamPulseToday` (the pulse for the requested date, or `null`).
- `GET /search` adds `contactTrends` (label), `escalationContacts` (name, area, contact, notes) and `quickCaptures` (text, any status); all three count toward `totalCount`.

### Veckorapport (weekly report)
- `GET /reports/weekly?weekStart=&date=` → ISO week Monday–Sunday in Europe/Stockholm. Either parameter may be any date in the week; default is the current week. Invalid date → 422.
- Response: `{ weekStart, weekEnd, isoWeek, isoYear, absences: { total, byKind }, escalations: { opened, open }, followUps: { completed, open, overdue }, oneOnOnes: { completed, waiting: [{ employeeId, employeeName }] }, coachingSessions, kpis: { csat, fcrPercent, ahtSeconds: { current, previous, delta } }, incidents: [{ id, title, startedAt, resolvedAt, durationMinutes }], contactTrends: [{ id, label, count }], teamPulse: { calm, normal, busy }, summaryText }`.
- Definitions: absences = absences overlapping the week. Escalations opened = follow-ups tagged `escalation` created in the week; open = open `escalation` follow-ups created before the end of the week. Follow-ups: completed = completed in the week; open = still open and created before the end of the week; overdue = open and due before the end of the week. 1:1 completed = completed `one_on_one` follow-ups + `one_on_one` notes in the week; waiting = active employees overdue for a 1:1 at the end of the week. KPI values are averages of the week's entries, compared with the previous week. Incidents = incidents overlapping the week; duration runs to `resolvedAt` or now. Customer trends = top 3 by count. Team pulse = number of days per mood.
- `summaryText` is the Swedish, ready-to-copy report from the design spec; sections with no data are omitted:
  ```
  Veckorapport v. 51 (14 dec–20 dec)
  Frånvaro: 3 tillfällen (Sjuk 2, VAB 1)
  Eskaleringar: 4 öppnade, 2 öppna
  Uppföljningar: 11 klara, 3 öppna, 1 försenad
  1:1: 3 genomförda, Anna väntar på 1:1
  KPI: CSAT 91 % (↑2), FCR 78 % (↓1), AHT 6:12
  Driftstörningar: 1 (Inloggning nere, 2 h 25 min)
  Kundtrender: Leveransförsening 14, Inloggningsfel 9
  Team-puls: Lugnt 1 · Normalt 2 · Hektiskt 2
  ```

## Notes for review
- Single owner now. `users.role` + `employees.user_id` allow employee logins later.
- Budgeting was removed: no categories, transactions, budgets or summary. The seed creates Leo's owner user and, if the owner has no work areas, the four default work areas, and the default checklists Morgonmöte and Skiftöverlämning if the owner has none.
- Stack: Node + TypeScript (Fastify), Postgres, Drizzle migrations, Zod validation shared as an OpenAPI spec for Frontend.
