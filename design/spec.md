# Leo app — M1 design spec (wireframes + build spec)

Status: M1 revised after review · Designer · 16 dec 2026
Wireframes: [wireframes.html](wireframes.html) (17 phone frames, 390 × 844; add ?screen=<id> to show one, e.g. ?screen=add-shift) · PNGs: [png/](png/) · Overview: [overview.png](overview.png)
All names, amounts and shifts in the wireframes are **sample data** (marked SAMPLE).
**UI language: Swedish.** All UI copy is Swedish (see section 12, Copy / strings). Spec prose stays English for the team.

## 0. Decisions after review
- **Language:** Leo wants the whole app in Swedish. Tabs: **Idag · Team · Anteckningar · Ekonomi**. Categories: **Mat, Restaurang, Transport, Boende, Hälsa, Nöje, Övrigt** (expense) and **Lön** (income). Dates stay "ons 16 dec", amounts "1 250 kr".
- **Task time is optional.** Tasks with a time show "Kl 14:00"; date-only tasks use the backend's allDay flag and show no time (only "Idag" or the date if overdue). The task quick-add has an "Lägg till tid" toggle, off by default.
- **Shift presets:** one-tap presets in the Add shift sheet, backed by shift_templates. The table starts empty, so the sheet has an empty state "Inga passmallar än, lägg till en". Overnight presets (overnight flag) show "+1", e.g. "22:00–06:00 +1". "Hantera passmallar" entry at the top of Team › Personer and in the Add shift sheet.
- **Categories** can be renamed, added and archived from Ekonomi › Budgetar › "Redigera kategorier".
- **Dark mode ships in v1.** Dark token set in section 3; dark renders 16 and 17.
- **Fixes:** week-schedule shift chips are now 44 px tall; the + button on Ekonomi no longer overlaps the category chart (content ends above the button, plus bottom padding so scrolled content clears it).
- Defaults set by Project Lead until Leo says otherwise: no budget rollover, one account.

## 1. Product in one line
A mobile-first PWA that only Leo uses: a team-leader hub (tasks, schedule, team, notes) plus a private personal budget. Currency SEK, Swedish UI and formats (1 250 kr, ons 16 dec).

## 2. Navigation
- Bottom tab bar, fixed order: **Idag** (start) · **Team** · **Anteckningar** · **Ekonomi**.
- Stack screens push over the tab (back button top-left): Employee detail, Note editor, Budgetar, Transaktioner, Lägg till utgift, Hantera passmallar, Redigera kategorier.
- Team has a segmented control **Personer | Veckoschema**.
- Quick-add **+** button (FAB) bottom-right above the tab bar on Idag, Veckoschema, Anteckningar, Ekonomi and Transaktioner.
- Ekonomi is marked private ("🔒 Privat · bara du"). No team data appears in Ekonomi and no money data appears on Idag/Team/Anteckningar.
- Scroll areas have bottom padding ≥ 88 px so the last item can scroll clear of the +.

## 3. Design tokens

### Colour — light (grayscale + one accent)
| Token | Value | Use |
|---|---|---|
| bg | #F4F5F7 | App background |
| surface | #FFFFFF | Cards, sheets, tab bar |
| fill | #E8EAED | Search field, segmented track, badges, progress track |
| line | #D5D8DD | Card borders, dividers |
| text | #1A1D21 | Primary text (16.9:1 on white) |
| text-secondary | #565C66 | Secondary text (6.7:1 on white, 6.2:1 on bg) |
| accent | #1D4ED8 | Links, selected tab, focus ring (6.7:1 on white) |
| accent-fill | #1D4ED8 | Primary buttons, FAB, selected chips, checked checkbox; white label 6.7:1 |
| on-accent | #FFFFFF | Text/icon on accent-fill |
| accent-soft | #E6ECFB | Accent badges, selected preset (accent text on it 5.7:1) |
| control-border | #8A9099 | Unchecked checkbox, dashed outlines (3.2:1 on white, meets 3:1 for UI) |
| chart-neutral | #6B7280 / #B9BDC5 | Categories without limit, past months in trend |
| budget near limit | striped #1D4ED8 / #6E8BE8 | + text "Nära gränsen (86 %)" |
| budget over limit | #1A1D21 | + text "Över med 360 kr" |
| focus ring | 2 px #1D4ED8, 2 px offset | :focus-visible |

### Colour — dark (v1)
| Token | Value | Use / contrast |
|---|---|---|
| bg | #0F1115 | App background |
| surface | #1A1D23 | Cards, sheets, tab bar |
| fill | #262A32 | Search field, segmented track, badges, progress track |
| line | #343A45 | Card borders, dividers (decorative) |
| text | #F2F3F5 | Primary text (15.2:1 on surface, 17.0:1 on bg) |
| text-secondary | #B4BAC4 | Secondary text (8.7:1 on surface, 7.4:1 on fill) |
| accent | #8AB4FF | Links, selected tab, selected preset border, focus ring (8.1:1 on surface) |
| accent-fill | #2563EB | Primary buttons, FAB, selected chips, checked checkbox (3.3:1 against surface; white label 5.2:1) |
| on-accent | #FFFFFF | Text/icon on accent-fill |
| accent-soft | #1E2A47 | Accent badges, selected preset; text #F2F3F5 |
| control-border | #7C8798 | Unchecked checkbox, dashed outlines (4.6:1 on surface) |
| chart-neutral | #8A93A3 / #4A5260 | Categories without limit, past months |
| budget near limit | striped #8AB4FF / #4F7FE0 | + text "Nära gränsen (86 %)" |
| budget over limit | #F2F3F5 | + text "Över med 360 kr" |
| focus ring | 2 px #8AB4FF, 2 px offset | :focus-visible |
| scrim | rgba(0,0,0,.6) | Behind sheets |

In CSS the dark set is body.dark { … } in wireframes.html; the app follows prefers-color-scheme with an optional manual override later.
Status without extra colours: **near limit (≥ 85%)** = striped fill + text; **over limit** = contrasting solid fill + text. Never rely on colour alone.
Priority without colour: left bar on task row — Hög = dark (light in dark mode) bar + "Hög" badge, Medel = grey bar, Låg = light bar. Overdue = "Försenad · tis 15 dec" badge.

### Type (system font stack: Inter / SF / Roboto)
| Style | Size / line | Weight |
|---|---|---|
| Display (amount) | 32–48 / 40–52 | 700 |
| Large title | 28 / 34 | 700 |
| Title | 22 / 28 | 700 |
| Sheet title | 20 / 26 | 700 |
| Nav title | 17 / 22 | 600 |
| Body | 16 / 22 | 400–500 |
| Secondary | 13–14 / 18 | 400 |
| Section label | 13 / 18, uppercase, +0.6 tracking | 600 |
| Tab label | 11 / 14 | 500 (700 selected) |
Amounts use tabular numbers.

### Spacing (4/8 grid)
4, 8, 12, 16, 24, 32. Screen side padding 16. Card inner padding 12–14. Gap between cards/sections 12. Gap between chips 8.

### Radii
8 small (badges) · 10–12 shift chips, inputs, buttons, segmented, presets · 16 cards · 20 sheet top corners · pill chips, FAB, avatars.

### Sizing
- Tap targets ≥ 44 × 44 everywhere, including week-schedule shift chips (44 px tall) and preset cards (56 px). Checkbox has a 44 px hit area around a 24 px circle; icon buttons 44; chips 44.
- FAB 56. Primary button 52 high. Input 48. List row min 60. Tab bar 83 (incl. 34 home-indicator safe area). Respect safe-area insets.

## 4. Components
| Component | Spec |
|---|---|
| **Tab bar** | 4 items, icon + label (Idag, Team, Anteckningar, Ekonomi). Selected = accent icon + bold accent label + aria-current. Tapping the active tab scrolls to top. |
| **FAB / quick-add** | 56 px accent circle with +. Idag/Anteckningar: opens Quick-add sheet. Ekonomi/Transaktioner: opens "Lägg till utgift" directly. Veckoschema: opens "Lägg till pass" sheet. |
| **Bottom sheet** | Slides up over a scrim, drag handle, title + "Stäng". Dismiss by swipe down, scrim tap, Stäng or Esc. Focus trapped; returns focus to FAB. |
| **Task row** | Checkbox · priority bar · title · meta line (time "Kl 14:00" if set, "Idag" for all-day today, overdue badge, "Hög" badge, assignee avatar + name or "Jag"). Tap checkbox = done (strike-through, moves to bottom, undo toast 5 s). Tap row = edit sheet. Swipe left = delete (with undo). |
| **Time toggle** | Row "Lägg till tid" with switch (off by default, "Av = heldag"). On reveals a time chip (default next full hour) that opens the time picker. |
| **Shift chip** | Idag: card with accent/grey bar, name, time, "nu" if ongoing. Week: 44 px tall chip "Employee A 07–15", today's tinted accent-soft; overnight shows "+1". Tap = edit shift. |
| **Preset card** | 56 px min, name + times ("Exempel natt · 22:00–06:00 +1"). Selected = accent border + accent-soft fill + aria-pressed. Tapping fills Börjar/Slutar. Dashed "+ Ny passmall" saves the current times as a preset. |
| **Toggle** | 52 × 32 switch, 44 px hit area, role="switch". |
| **Budget progress bar** | 8 px track, label row "spent / limit", status text below when ≥ 85% or over. Width capped at 100%. role="progressbar" with aria-valuetext "3 420 kr av 4 000 kr, nära gränsen". |
| **Transaction row** | Category initial tile · name/note · category + **source badge** (Manuell / CSV / Bank) · amount (− expense, + income). Tap = edit. Swipe left = delete (undo). |
| **Employee card / row** | Initials avatar · name · role · today's shift or next shift · "N öppna" badge · chevron. |
| **Note card** | Title + date · 2-line preview · optional link badge (employee = accent-soft, task = grey). Pinned notes first. |
| **Segmented control** | 2–3 segments in fill track. Used for Uppgift/Utgift/Anteckning, Personer/Veckoschema, Idag/Alla, Utgift/Inkomst. Whole control 46 px tall; each segment is full height with ≥ 44 px hit area. |
| **Chips** | 44 px pill; selected = accent fill + white text + aria-pressed. |
| **Empty state** | Icon in grey circle, title, one-sentence explanation, primary action, optional secondary text action. |

## 5. Screens

### 01 Idag (start) — png/01-today.png · dark: png/16-today-dark.png
- Header: "Idag", "ons 16 dec · 5 öppna uppgifter", calendar icon.
- **På jobb idag · 3**: horizontal scroll of shift chips (name, time, "nu"), "Vecka ›" → Team › Veckoschema.
- **Uppgifter** with segmented Idag | Alla. Order: overdue first, then priority (Hög→Låg), then time; done tasks at bottom. Timed tasks show "Kl 12:00"; all-day tasks show "Idag".
- FAB → Lägg till (Uppgift preselected).
- Empty (12): "Inget planerat idag" + Lägg till uppgift / Lägg till ett pass.

### 02 Quick-add sheet — png/02-quick-add.png
- Segmented **Uppgift | Utgift | Anteckning**, default by origin tab (Idag → Uppgift, Anteckningar → Anteckning, Ekonomi → skips sheet and opens Lägg till utgift).
- Uppgift: title (autofocus), Förfaller chips Idag / Imorgon / Välj datum…, **Lägg till tid** toggle (off = all-day), Prioritet Låg / Medel (default) / Hög, Tilldela (default "Jag (inte tilldelad)"), "Lägg till uppgift".
- Utgift: compact Lägg till utgift (amount keypad, category chips, optional note, save).
- Anteckning: text area (first line becomes title), optional link to employee or task, save.

### 03 Team list — png/03-team.png
- Header "Team", "6 anställda", + (lägg till anställd).
- Segmented Personer | Veckoschema.
- **Hantera passmallar** row directly under the segmented control.
- Search employees. Groups **Jobbar idag** and **Ledig idag** (next shift or leave). Rows = employee rows with "N öppna".

### 04 Employee detail — png/04-employee-detail.png
- Back to Team, ⋯ (Redigera anställd, Arkivera).
- Avatar, name, role. Action row: Ring · E-post · Anteckning (new note pre-linked).
- **Pass denna vecka** (+ Lägg till pass, employee prefilled).
- **Tilldelade uppgifter · N öppna** (+ Tilldela, assignee prefilled).
- **Anteckningar · N** (Visa alla → Anteckningar filtered).

### 05 Weekly schedule — png/05-weekly-schedule.png
- Team › Veckoschema. "Vecka 51 · 14–20 dec", ‹ › week navigation, "Denna vecka".
- One row per day (mån–sön), today in accent circle, 44 px shift chips wrap horizontally.
- Tap chip → edit/delete shift. FAB or empty day → Lägg till pass sheet.
- Week starts Monday.

### 06 Notes list — png/06-notes.png
- Search, filter chips Alla / Team / Uppgifter / Okopplade. Fästa, then Senaste. FAB → ny anteckning.

### 07 Note editor — png/07-note-editor.png
- Back, ⋯ (Fäst, Ta bort), Klar. Title, body. "Kopplad till": at most one link, employee or task. Autosave, "Sparad · 09:41".

### 08 Ekonomi overview — png/08-money.png · dark: png/17-money-dark.png
- "Ekonomi", "🔒 Privat · bara du", month switcher ‹ dec 2026 ›.
- Summary card: **Kvar att spendera**, progress, spent / budget, income, days left, mini 6-month trend (J A S O N D).
- **Budgetar**: categories closest to / over limit, "Hantera ›".
- **Utgifter per kategori**: horizontal bars; grey = no limit. "Transaktioner ›".
- FAB sits in clear space below the chart card and does not overlap it.
- Empty (13): "Inga utgifter registrerade än" + Lägg till utgift / Ställ in budgetar.

### 09 Lägg till utgift — png/09-add-transaction.png
- Cancel "Avbryt", title "Lägg till utgift". Utgift | Inkomst (Inkomst shows Lön as category).
- Amount first, in-app keypad (decimal comma), date defaults to today.
- Category chips in usage order: Mat, Restaurang, Transport, Boende, Hälsa, Nöje, Övrigt. Helper: remaining budget after this expense.
- Anteckning (valfritt). "Spara utgift".

### 10 Budgetar — png/10-budgets.png
- Nav: "Budgetar · dec", **"Redigera kategorier"** (top right).
- Total monthly budget card. Kategorier med gräns (progress + status), Ingen gräns satt ("Sätt gräns").
- Bottom row **"Redigera kategorier"** → category list: rename, add (expense or income), archive. Archived categories keep their history.

### 11 Transaktioner — png/11-transactions.png
- Search, month chip, category filter.
- Import placeholder: dashed card "Importera från CSV eller bank · Senare". Disabled in v1.
- Grouped by day. Source badge on every row (Manuell now).

### 14 Lägg till pass sheet — png/14-add-shift.png
- Opened from + on Veckoschema, an empty day, or "+ Lägg till pass" on employee detail.
- Anställd chips, Dag picker, **Passmall** cards (one tap fills Börjar/Slutar) + "+ Ny passmall", "Hantera passmallar" link, Börjar / Slutar fields, Upprepa varje vecka toggle, "Lägg till pass".
- Overnight preset shows "+1"; if Slutar ≤ Börjar the shift is treated as overnight and ends the next day.

### 15 Lägg till pass — no presets — png/15-add-shift-empty.png
- shift_templates starts empty. Preset area: dashed box "Inga passmallar än, lägg till en" + "Ett tryck fyller i start och slut" + "+ Lägg till passmall".
- Custom Börjar/Slutar still work; "Spara som passmall" toggle saves the entered times as a new preset.

### Hantera passmallar (Team › Hantera passmallar)
- List of presets (name, times, "+1" if overnight), + to add, tap to edit, swipe to delete. Empty: "Inga passmallar än, lägg till en". Not drawn as a separate frame.

## 6. States
| State | Behaviour |
|---|---|
| Loading | Skeleton blocks in card shapes, shown after 300 ms. |
| Empty | Idag (12), Ekonomi (13), Team "Inga anställda än", Anteckningar "Inga anteckningar än", Transaktioner "Inga transaktioner i dec", presets "Inga passmallar än, lägg till en", search "Inga träffar för ‘…’". |
| Error (load) | Inline card "Kunde inte ladda. Kontrollera anslutningen." + Försök igen. Keep cached data if available. |
| Error (save) | Sheet stays open with input intact; inline message; Försök igen. |
| Validation | Inline under the field, e.g. "Ange ett belopp", "Sluttid måste skilja sig från starttid". |
| Offline | Banner "Offline – ändringar synkas senare". |
| Undo | Toast with "Ångra" for done/delete, 5 s. |

## 7. Key flows
1. **Add task** — Idag → + (1) → type title → Lägg till uppgift (2). Defaults: Idag, all-day, Medel, Jag.
2. **Task with time** — in the task sheet turn on "Lägg till tid" → pick time.
3. **Assign task** — task sheet → Tilldela → pick employee. Or employee detail → + Tilldela.
4. **Add shift** — Veckoschema → + (1) → pick employee → tap preset (2) → Lägg till pass (3). Without presets: enter Börjar/Slutar.
5. **Log expense in ≤ 3 taps** — Ekonomi → + (1) → type amount → Spara utgift (2); changing category adds one tap.
6. **Set budget limit** — Ekonomi → Hantera › → tap category → amount → Spara.
7. **Edit categories** — Ekonomi → Budgetar → Redigera kategorier → rename / add / archive.

## 8. Data each screen needs
| Screen | Reads | Writes |
|---|---|---|
| Idag | tasks due today or overdue (id, title, dueAt, allDay, priority, done, assigneeEmployeeId → name); shifts today (employee, start, end) | task.done |
| Quick-add | employees; categories; last used category | create task (dueAt = YYYY-MM-DD when allDay, otherwise timestamp) / transaction / note |
| Team list | employees, today's or next shift, open assigned task count, shift templates count | create employee |
| Employee detail | employee, shifts this week, assigned tasks, linked notes | create shift/task/note |
| Veckoschema | shifts in week | create/update/delete shift |
| Lägg till pass | employees, shift templates (id, name, startTime, endTime, overnight) | create shift; create template |
| Hantera passmallar | shift templates | create/update/delete template |
| Anteckningar | notes with link names | — |
| Note editor | note | create/update/delete |
| Ekonomi overview | month summary, budgets with spent, spend by category, 6-month totals | — |
| Lägg till utgift | categories by type and usage, remaining budget | create transaction (source=manual) |
| Budgetar | categories with limit and spent | upsert/delete monthly budget |
| Redigera kategorier | categories (name, type, archived) | create/rename/archive category |
| Transaktioner | transactions grouped by date incl. source | update/delete |

Agreements: amounts integer öre (amountMinor); transaction source manual | csv | bank; note links employeeId/taskId at most one; allDay tasks send dueAt as YYYY-MM-DD.

## 9. Accessibility
- WCAG 2.2 AA in both light and dark mode (contrast values in section 3).
- Tap targets ≥ 44 × 44.
- Status never by colour alone.
- <html lang="sv">. Semantic nav, buttons, dialogs, switches (role="switch", aria-checked), progressbar; chart values printed as text.
- Visible focus ring (2 px accent, 2 px offset); sheets trap focus and close on Esc.
- 200% text without clipping; prefers-reduced-motion respected.
- Screen reader labels: "Markera ‘Skicka veckoschemat till teamet’ som klar", "Lägg till utgift", overnight preset read as "22:00 till 06:00 nästa dag".

## 10. Later (not in v1)
- **Employee logins**: role field on users exists; employees would see only their own shifts/tasks.
- **CSV / bank import**: activate Import on Transaktioner; imported rows get "CSV" / "Bank" badge; "Saknar kategori" filter.
- Possible later: push reminders, recurring transactions, manual theme switch.

## 11. Open questions for Leo
1. Regular shift times to prefill as presets? (Presets start empty; Leo can add them in the app.)
2. Category list okay as Mat, Restaurang, Transport, Boende, Hälsa, Nöje, Övrigt + Lön?

## 12. Copy / strings (sv-SE)
Placeholders in {braces}. Dates "ons 16 dec", amounts "1 250 kr".

| Key | Swedish |
|---|---|
| tab.today | Idag |
| tab.team | Team |
| tab.notes | Anteckningar |
| tab.money | Ekonomi |
| nav.main | Huvudmeny |
| common.close | Stäng |
| common.cancel | Avbryt |
| common.save | Spara |
| common.done | Klar |
| common.edit | Redigera |
| common.delete | Ta bort |
| common.undo | Ångra |
| common.retry | Försök igen |
| common.seeAll | Visa alla |
| common.more | Mer |
| common.search | Sök |
| common.all | Alla |
| common.later | Senare |
| common.me | Jag |
| today.title | Idag |
| today.openTasks | {n} öppna uppgifter |
| today.onShift | På jobb idag · {n} |
| today.weekLink | Vecka › |
| today.now | nu |
| today.tasks | Uppgifter |
| today.segment.today | Idag |
| today.segment.all | Alla |
| today.calendar | Kalender |
| today.empty.title | Inget planerat idag |
| today.empty.body | Lägg till en uppgift eller planera veckans pass. Allt som ska göras idag visas här. |
| today.empty.addTask | Lägg till uppgift |
| today.empty.addShift | Lägg till ett pass |
| task.dueTime | Kl {time} |
| task.dueToday | Idag |
| task.overdue | Försenad · {date} |
| task.doneAt | Klar {time} |
| task.doneOn | Klar {date} |
| task.priority.low | Låg |
| task.priority.medium | Medel |
| task.priority.high | Hög |
| task.markDone | Markera ‘{title}’ som klar |
| task.delete | Ta bort uppgift |
| quickAdd.title | Lägg till |
| quickAdd.tab.task | Uppgift |
| quickAdd.tab.expense | Utgift |
| quickAdd.tab.note | Anteckning |
| quickAdd.open | Lägg till |
| task.field.title | Uppgift |
| task.field.due | Förfaller |
| task.due.today | Idag |
| task.due.tomorrow | Imorgon |
| task.due.pickDate | Välj datum… |
| task.field.addTime | Lägg till tid |
| task.field.addTimeHint | Av = heldag |
| task.field.priority | Prioritet |
| task.field.assignTo | Tilldela |
| task.assign.me | Jag (inte tilldelad) |
| task.add | Lägg till uppgift |
| team.title | Team |
| team.count | {n} anställda |
| team.addEmployee | Lägg till anställd |
| team.segment.people | Personer |
| team.segment.week | Veckoschema |
| team.managePresets | Hantera passmallar |
| team.managePresetsHint | Passmallar för schemaläggning med ett tryck |
| team.search | Sök anställda |
| team.workingToday | Jobbar idag · {n} |
| team.offToday | Ledig idag · {n} |
| team.todayShift | Idag {start}–{end} |
| team.nextShift | Nästa: {date} {time} |
| team.openTasks | {n} öppna |
| team.empty.title | Inga anställda än |
| team.empty.action | Lägg till anställd |
| employee.edit | Redigera anställd |
| employee.archive | Arkivera |
| employee.call | Ring |
| employee.email | E-post |
| employee.note | Anteckning |
| employee.shiftsThisWeek | Pass denna vecka |
| employee.addShift | + Lägg till pass |
| employee.today | Idag |
| employee.assignedTasks | Tilldelade uppgifter · {n} öppna |
| employee.assign | + Tilldela |
| employee.notes | Anteckningar · {n} |
| week.title | Vecka {n} · {range} |
| week.thisWeek | Denna vecka |
| week.previous | Föregående vecka |
| week.next | Nästa vecka |
| week.emptyDay | Inga pass · tryck på + för att lägga till |
| week.addShift | Lägg till pass |
| shift.add.title | Lägg till pass |
| shift.edit.title | Redigera pass |
| shift.field.employee | Anställd |
| shift.field.day | Dag |
| shift.field.preset | Passmall |
| shift.preset.new | + Ny passmall |
| shift.preset.newHint | Spara dessa tider |
| shift.preset.empty.title | Inga passmallar än, lägg till en |
| shift.preset.empty.body | Ett tryck fyller i start och slut |
| shift.preset.add | + Lägg till passmall |
| shift.field.start | Börjar |
| shift.field.end | Slutar |
| shift.startPlaceholder | Starttid |
| shift.endPlaceholder | Sluttid |
| shift.saveAsPreset | Spara som passmall |
| shift.repeatWeekly | Upprepa varje vecka |
| shift.overnight | +1 |
| shift.add | Lägg till pass |
| shift.delete | Ta bort pass |
| presets.title | Hantera passmallar |
| presets.add | Lägg till passmall |
| presets.name | Namn |
| notes.title | Anteckningar |
| notes.count | {n} anteckningar |
| notes.search | Sök anteckningar |
| notes.filter.all | Alla |
| notes.filter.team | Team |
| notes.filter.tasks | Uppgifter |
| notes.filter.unlinked | Okopplade |
| notes.pinned | Fästa |
| notes.recent | Senaste |
| notes.today | Idag |
| notes.linkedTask | Uppgift · {title} |
| notes.new | Ny anteckning |
| notes.empty.title | Inga anteckningar än |
| notes.empty.action | Ny anteckning |
| note.pin | Fäst |
| note.unpin | Ta bort fästning |
| note.delete | Ta bort anteckning |
| note.linkedTo | Kopplad till |
| note.linkHint | En anställd eller en uppgift |
| note.linkTask | + Koppla uppgift |
| note.linkEmployee | + Koppla anställd |
| note.saved | Sparad · {time} |
| money.title | Ekonomi |
| money.private | Privat · bara du |
| money.leftToSpend | Kvar att spendera i {month} |
| money.trend | Utgifter · senaste 6 månaderna |
| money.spent | Spenderat {amount} |
| money.budget | Budget {amount} |
| money.income | Inkomst {amount} |
| money.daysLeft | {n} dagar kvar |
| money.budgets | Budgetar |
| money.manage | Hantera › |
| money.byCategory | Utgifter per kategori |
| money.transactionsLink | Transaktioner › |
| money.addExpense | Lägg till utgift |
| money.empty.title | Inga utgifter registrerade än |
| money.empty.body | Registrera din första utgift med några tryck, eller sätt månadsgränser för dina kategorier. |
| money.empty.setupBudgets | Ställ in budgetar |
| budget.nearLimit | Nära gränsen ({pct} %) |
| budget.over | Över med {amount} |
| budget.progressA11y | {spent} av {limit}, {status} |
| tx.title | Lägg till utgift |
| tx.title.income | Lägg till inkomst |
| tx.type.expense | Utgift |
| tx.type.income | Inkomst |
| tx.changeDate | tryck för att ändra datum |
| tx.category | Kategori |
| tx.remainingAfter | {category}: {amount} kvar av {limit} efter detta |
| tx.note | Anteckning (valfritt) |
| tx.deleteDigit | Radera |
| tx.saveExpense | Spara utgift |
| tx.saveIncome | Spara inkomst |
| budgets.title | Budgetar · {month} |
| budgets.editCategories | Redigera kategorier |
| budgets.total | Total månadsbudget |
| budgets.spent | {amount} spenderat |
| budgets.withLimit | Kategorier med gräns |
| budgets.noLimit | Ingen gräns satt |
| budgets.spentThisMonth | {amount} spenderat denna månad |
| budgets.setLimit | Sätt gräns |
| budgets.limit.title | Månadsgräns · {category} |
| budgets.limit.future | Gäller även kommande månader |
| budgets.limit.remove | Ta bort gräns |
| categories.title | Kategorier |
| categories.hint | Byt namn, lägg till eller arkivera kategorier |
| categories.add | Lägg till kategori |
| categories.rename | Byt namn |
| categories.archive | Arkivera |
| categories.expense | Utgifter |
| categories.income | Inkomst |
| category.seed.groceries | Mat |
| category.seed.eatingOut | Restaurang |
| category.seed.transport | Transport |
| category.seed.housing | Boende |
| category.seed.health | Hälsa |
| category.seed.fun | Nöje |
| category.seed.other | Övrigt |
| category.seed.salary | Lön |
| transactions.title | Transaktioner |
| transactions.search | Sök transaktioner |
| transactions.allCategories | Alla kategorier |
| transactions.import.title | Importera från CSV eller bank |
| transactions.import.body | Importerade rader får märket CSV eller Bank |
| transactions.import.laterToast | Import kommer senare |
| transactions.source.manual | Manuell |
| transactions.source.csv | CSV |
| transactions.source.bank | Bank |
| transactions.empty | Inga transaktioner i {month} |
| state.loadError | Kunde inte ladda. Kontrollera anslutningen. |
| state.saveError | Kunde inte spara. Försök igen. |
| state.offline | Offline – ändringar synkas senare |
| state.noResults | Inga träffar för ‘{query}’ |
| validation.amountRequired | Ange ett belopp |
| validation.titleRequired | Skriv en titel |
| validation.shiftTimes | Sluttid måste skilja sig från starttid |
| validation.employeeRequired | Välj en anställd |
