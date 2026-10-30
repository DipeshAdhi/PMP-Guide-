# PM Ready · Project Tool

A working project management tool, separate from the learning side of PM Ready. Its job is to **run real projects**: create a project, choose how it will be run, then assign, plan, and track the work.

Projects are saved in the browser (`localStorage`), or in MongoDB with accounts and sharing when the site runs on the PM Ready server (see [Accounts and the server](#accounts-and-the-server)). Export/import (JSON) moves a project between browsers.

## Flow

1. **Projects** (`index.html`): list of your projects, import, and **＋ New project**.
2. **New project wizard**
   1. Name, description, start date
   2. Template: Blank, Mobile app launch, School management system, Website redesign, Conference or event
   3. Methodology: **one** (Predictive, Scrum, Kanban, XP, DSDM) or **hybrid** (preset or custom mix)
   4. Team: names and roles
3. **Project** (`project.html?id=…`): the screens depend on the methodology.

## How the methodology changes the tool

Every method is reduced to five area choices. Hybrids pick each area separately.

| Area | Options | Turns on |
|---|---|---|
| Planning | Up-front plan · Rolling backlog | WBS tree, schedule, and milestones · ranked backlog |
| Delivery | Phases · Iterations · Continuous flow | — · sprint/timebox planning, burndown, velocity · WIP limits |
| Prioritisation | Fixed scope · Ordered backlog · MoSCoW | — · rank ▲▼ · M/S/C/W with 60% Must check |
| Change | Change requests · Reprioritise | Change request log with approval · (backlog only) |
| Tracking | Schedule · Burndown · Flow | Gantt + critical path · burndown · cycle time and throughput |

Switching methodology in **Settings** keeps all data; only screens and rules change.

## Extra tools (any methodology)

Settings → **Tools** (and "Add more tools" in the wizard) lets a project manager switch on any tool, whatever the methodology. Tools the methodology includes are locked on; the rest can be added or removed, and hiding a tool keeps its data.

| Tool | What it adds |
|---|---|
| 🌳 WBS | Deliverables with WBS codes, a tree view (Backlog / WBS toggle on agile projects), and RACI |
| 🔁 Sprints / iterations | Sprint planning (several sprints ahead), goal, burndown, velocity |
| 🗓️ Timeline | Sprints, milestones, and deliverables/epics on the calendar |
| 📊 Gantt & critical path | Durations, dependencies, forecast finish, critical path |
| 🏁 Milestones | Target dates, reached when linked work is done |
| 📝 Change requests | Propose, assess, approve or reject changes |
| 🎯 MoSCoW | Must/Should/Could/Won't with the 60% Must check |
| 🚦 WIP limit | Cap on items in progress |

Switching a tool on fills in what it needs (e.g. Gantt gives items a duration; Sprints gives them a point estimate).

## Gantt chart (Jira-style)

A simple issue list on the left and bars on the right:

- **List:** ▸ expand/collapse · issue key (e.g. `APP-12`) · summary · status · assignee · start · due · ✓ done tick. Parents show subtask progress ("2/3"); deliverables/epics show a progress bar and their date span.
- **Bars:** drag to move, drag either end to change start/due, click an empty row to schedule an item, click a bar to open it.
- **Dependencies:** drag the ● at a bar's end onto another bar ("that item waits for this one"). Arrows turn red when a date breaks a dependency; **Fix** moves later items so every dependency holds. Click an arrow to remove it.
- **Subtasks:** ＋ on a row adds a subtask beneath it; "＋ Create" rows add items to any deliverable/epic.
- **Layouts:** ☰ List (table only, full width) · ☰▦ List + chart · ▦ Chart (key + summary + bars).
- **Resizable columns:** drag a column header's edge (Key, Summary, Status, Assignee, Start, Due) or use ← → on it; double-click resets. The handle on the table's right edge widens the whole table. Widths and layout are remembered in the browser. Wider date columns show the year.
- Days / Weeks / Months zoom, Today, search, person filter, optional critical-path outline. On phones the table keeps every column and scrolls sideways.

Dates the user sets take priority. Items without dates are placed automatically from the project start and their dependencies.

## Work items, board, WBS, team

- **Item editor (Jira-style):** title and description on the left with **subtasks** (tick off, add with Enter), **dependencies** (search to add "waits for" items as chips; loop-making items are left out; "blocks" lists what waits for this item) and **milestone chips**. Details on the right: status, assignee, type, parent, start/due, estimate, priority, sprint.
- **Board quick filters:** search, people (click avatars, multi-select), deliverable/epic, type (incl. subtasks), priority (MoSCoW), due (overdue / next 7 days / no date), with "Showing X of Y" and Clear filters. Cards show due dates (red when overdue).
- **WBS list and WBS chart:** the Work view switches between the list and an org-chart style tree (project → deliverables → work packages → subtasks), coloured by status.
- **Team:** name, role, and **email** per person. **Invite** is a placeholder that records "Invite pending" until accounts exist. Template teams get example.com addresses to replace.

## Pre-planning (SRS)

Every project has a **Pre-planning (SRS)** page (after Overview), following the IEEE 830 outline:

1. **Introduction:** purpose, scope, definitions, references, overview
2. **General description:** product perspective, functions, users, constraints, assumptions
3. **Specific requirements:** functional (FR-1…: description, inputs, processing, outputs, acceptance criteria, priority, source), non-functional (NFR-1…: category, fit criterion), external interfaces

**Part B: Project requirements** (the standard keeps these out of the SRS itself, so the document shows them as a separate part): B1 cost (lines, categories, contingency, total), B2 delivery schedule, B3 reporting procedures, B4 organisation chart (roles, people, "reports to"; can start from the team), B5 development method (from the methodology), B6 quality assurance, B7 verification & validation criteria per requirement, B8 acceptance procedures and criteria.

- **📄 SRS document:** Print / Save as PDF, Word (.doc), or web page, with a traceability table and sign-off block.
- **Create work from requirements:** each FR/NFR becomes a work item under "Requirements (SRS)" (FR = story, NFR = task) with matching priority; its acceptance criteria and V&V criteria become the task's checklist; the requirement links to the task (traceability).
- **Create milestones** from the delivery schedule; changing a date moves the milestone.

## Several assignees (RACI) and @mentions

- In the task editor, **People (RACI)**: click a person to cycle R → A → C → I. Everyone marked **R** is an assignee: shown as stacked avatars, matched by the board's person filter, counted in workload, and sent due-date reminders. The main assignee is always R. More than one A shows a warning.
- **@mentions** in comments: type `@` to pick someone on the project (team members with an email and people with access). They get an email; the name shows as a tag. Each comment has **✓ Resolve** / Reopen; resolved comments fold away ("Show N resolved").
- **🔔** in the top bar: your unresolved mentions in this project, with Open and Resolve. Cards show **@ n** when you're mentioned and 💬 open/total comments.

## Priorities, reminders, and task details

- **Priority** on every task: ⇈ Highest · ↑ High · = Medium · ↓ Low · ⇊ Lowest (separate from MoSCoW). Shown on cards and lists; the board filters by priority and sorts by board order, priority, or due date. The Overview lists the **top priorities** and what is **due soon or overdue** (your own tasks highlighted).
- **Email reminders** (server mode, Settings → Email reminders): assignees of tasks and subtasks with a due date get an email before the due date (on the day, or 1, 2, 3 or 7 days before), on the day, and once when overdue. Owners and managers get reminders for milestones and the project's **target completion date** (Settings). Each reminder is sent once per due date; example.com addresses are skipped.
- **Checklist** inside every task (separate from subtasks), shown as ☑ 2/5 on cards.
- **Links** and **file attachments** (server mode, up to 10 MB each, 200 MB per project; drag and drop works) on every task.
- **Resources** tool (Settings → Tools): one page with project resources (documents, drives, designs, by category) and every link and file attached to tasks.
- **Task risk**: rate a task's likelihood × impact in the editor, or link a risk to it. The task is also flagged automatically when it is overdue, waiting on late work, due within 2 days and not started, or unassigned and due within a week. Cards show ⚠ At risk / High risk; Risks has a **Risky tasks** list and a heat map of risks or tasks.
- **Comments** on every task and a **Project discussion** on the Overview. The assignee gets an email when someone else comments. New access role **Commenter**: sees and downloads everything and can comment, but changes nothing.
- **Team settings** (owner and managers): a list of team roles with colours (pick from it or type a new one), capacity in hours per week per person, and **"Only the owner and managers can change the team"** (on by default; the server enforces it).
- Links in emails open the task directly (`project.html?id=…&item=…`).

## Calendar (Google Calendar-style)

Every project has a **Calendar** (Month and Week views, Today / ‹ ›):

- **Events of any kind:** meeting, reminder, deadline, or other; all-day (optionally multi-day) or timed; repeat every weekday, week, or month; attendees from the team; location or meeting link; linked work item; notes.
- **Project layers** (toggle like "My calendars"): work-item due dates (or start → due spans), milestones, sprints.
- Click a day (month) or a time slot (week) to create an event; click anything to open it. A "Coming up" list shows the next two weeks.
- **Export .ics** (RFC 5545) for Google Calendar, Outlook, or Apple Calendar, including repeat rules and attendee emails.
- Template projects start with a kickoff meeting and a weekly status meeting.

## Downloads (Gantt chart, WBS, milestones)

The Gantt chart, the WBS (Work → WBS list or chart) and Milestones each have a **⬇ Download** menu with the same three formats:

| | PNG image | PDF | CSV spreadsheet |
|---|---|---|---|
| **Gantt chart** | Table, bars by status, dependency arrows (red when broken), milestones, today line, legend | The same chart on one page | Every item: key, WBS code, type, deliverable/epic, parent, status, assignee and email, dates, working days, dependencies, milestones (plus estimate, priority, sprint when used) |
| **WBS** | Org-chart tree: project → deliverables → work packages → subtasks, coloured by status, with codes and % done | The same chart on one page | WBS code, level, key, name, type, status, assignee, start, due, progress |
| **Milestones** | Milestone chart: one row per milestone with target ◆, forecast ◆, slip line, linked-work progress, today line | The same chart on one page | Target, forecast, days late, status, items done/total, linked items |

- Images are drawn on a canvas at 2× resolution.
- PDFs are written directly by `js/export.js` (one page, 842 pt wide, height follows the chart, the chart embedded as JPEG): no library, no print dialog.
- CSVs are UTF-8 with a BOM so Excel opens them correctly.

The **Milestones** view also shows the milestone chart on screen above the list.

## Sprints on the timeline

The **Timeline** view lays out every sprint (done, active, planned) on the calendar, with milestones and a bar for each deliverable/epic spanning the sprints that hold its work ("+N unplanned" shows what isn't in a sprint yet). **Plan 3 sprints ahead** creates consecutive sprints; each can be planned in advance, but they start in order.

## Code layout

```
index.html          Projects list + new-project wizard
project.html        Project app shell (sidebar, top bar, item editor)
css/app.css         App styles
js/store.js         Storage adapter for this browser (localStorage)
js/cloud.js         Server mode: sign-in check, API storage adapter, access list, user menu
js/schedule.js      Working-day dates + critical path method
js/methods.js       Methodologies, hybrid presets, features(), method picker UI
js/templates.js     Prebuilt templates + createProject()
js/ui.js            Small UI helpers (escape, toast, avatars, download)
js/app.js           Core: load/save, routing, event delegation, item editor
js/views-work.js    Overview, Work (WBS/backlog), Board
js/views-plan.js    Iterations, Schedule, Milestones, Team, Changes, Risks, Settings
js/views-timeline.js Timeline (sprints, milestones, deliverables on the calendar)
js/views-gantt.js   Gantt chart: Jira-style list + draggable bars, dependencies, subtasks, PNG/CSV/PDF export
js/views-calendar.js Calendar: month/week, events, project layers, .ics export
js/export.js        Shared export helpers: canvas drawing, PNG, one-page PDF writer, CSV, ⬇ Download menu
js/views-exports.js Milestone chart data + WBS and milestone PNG/PDF/CSV downloads
```

Plain HTML/CSS/JS, no build step. Scripts are classic (not ES modules) so pages also open from the file system.

## Data model (for the backend design)

One document per project:

```js
Project {
  id, version, name, description, startDate /* YYYY-MM-DD */, template,
  method: { mode: 'single', key } | { mode: 'hybrid', preset, caps: { planning, delivery, prioritisation, change, tracking } },
  settings: { iterationDays, wipLimit, tools: { wbs, iterations, timeline, schedule, milestones, changes, moscow, wip } /* extra tools */ },
  members:    [{ id, name, role, email, invite /* 'pending' until accounts exist */ }],
  key, nextNumber,                     /* issue keys: KEY-1, KEY-2, ... */
  items:      [{ id, kind: 'group' | 'item', number, title, description, type,
                 parentId /* group, or another item = subtask */, order, rank, startDate, dueDate,
                 status: 'backlog'|'todo'|'doing'|'review'|'done', assigneeId,
                 estimate /* points */, duration /* working days */, deps: [itemId], moscow,
                 iterationId, startedAt, doneAt, createdAt, raci /* groups: { memberId: 'R'|'A'|'C'|'I' } */ }],
  milestones: [{ id, name, targetDate, itemIds: [itemId] }],
  iterations: [{ id, name, goal, start, end, status: 'planned'|'active'|'closed', committed, velocity, closedAt }],
  changes:    [{ id, title, reason, scope, schedule, cost /* 0–3 */, requestedBy, status: 'proposed'|'approved'|'rejected', decisionNote, decidedAt, itemId, createdAt }],
  risks:      [{ id, title, probability, impact /* 1–5 */, ownerId, response, status: 'open'|'closed', createdAt }],
  events:     [{ id, title, kind: 'meeting'|'reminder'|'deadline'|'other', allDay, date, endDate, start, end /* HH:MM */,
                 repeat: 'none'|'weekdays'|'weekly'|'monthly', attendees: [memberId], itemId, location, description, createdAt }],
  activity:   [{ at, text }],
  createdAt, updatedAt
}
```

## Accounts and the server

The Project Tool runs in two modes, chosen automatically:

| | Browser only | With the PM Ready server ([backend/](../backend/README.md)) |
|---|---|---|
| When | GitHub Pages, opening the files directly | Opened through the server, e.g. http://localhost:4000 |
| Sign-in | None | Required (one account for the course and projects) |
| Projects saved in | This browser (`localStorage`) | MongoDB, shared with the people you add |
| Team → access | "Invite" placeholder | **Who can open this project**: add by email as Manager, Member or Viewer; people without an account get access when they register |
| Company projects | – | Wizard step 1 "Belongs to": me or one of my companies |

All reads and writes go through `PMT.store` (`list / get / save / remove`, all Promise-based). [js/cloud.js](js/cloud.js) swaps in an API adapter with the same methods when the server is found, so no screen talks to the server directly. In server mode:

- Saves are version-checked: if someone saved in between, the save is refused and a banner asks to reload (nobody's work is silently overwritten).
- Every 20 seconds an open project checks for teammates' saves and refreshes.
- Viewers get a "View only" banner; any change they try is undone (the server refuses it too).
- Projects saved only in this browser can be uploaded to the account from the projects page. Projects from another address (e.g. GitHub Pages) move with Settings → Export and Import.

The plan for the next steps (email invitations, password reset by email, 2FA, finer roles) is in [docs/auth-and-backend-plan.md](docs/auth-and-backend-plan.md).
