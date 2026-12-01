# Sales & Marketing lead and telesales workflows

## M-Pesa agent directory and approvals

Sales & Marketing representatives can add agents with `POST /api/sales/leads`;
their entries remain `PENDING_APPROVAL` until a Team Leader, Department
Manager, General Manager, or System Administrator approves them from
`GET /api/sales/leads/approval-queue` and
`PATCH /api/sales/leads/<id>/approval`. Entries created by those managers are
approved automatically. Pending and rejected agents are excluded from the
active lead sheet and calling queues. Sales daily reports create a directory
entry when an agent number and contact phone are present and not already
registered; these entries use source `DAILY_REPORT_AUTO` and the same approval
rules.

An agent is eligible for calls and distribution only when approved,
`OPERATIONAL`, `NOT_REGISTERED`, not archived, and not marked Do-Not-Contact.
Registration status is only valid for operational agents; marking a business
`OUT_OF_BUSINESS` clears registration status. Management can edit identity and
status fields, and can archive records without removing call history.
General Managers and System Administrators can permanently delete a lead; the
lead row is removed, but call records retain their immutable `mpesa_agent_id`
audit reference and are not deleted.

## Lead upload and allocation

Sales & Marketing managers can upload CSV or Excel `.xlsx` prospect lists to
`POST /api/sales/leads/import`. Files contain 1–500 rows. Column headings are
case-insensitive; the template uses `Business Name`, `Head Office Location`,
`Director's Name`, `Phone Number`, `M-Pesa Agent Name`, `M-Pesa Agent Number`,
and `M-Pesa Store Number`. A
director/contact name or company name and a phone number are required. Invalid
rows reject the entire upload. Existing or within-file duplicates by agent
number or phone are skipped and reported. The frontend provides CSV and Excel
templates.

Managers can select eligible leads and assign them to one representative using
`POST /api/sales/leads/assignments/bulk`, or split selected leads evenly across
selected representatives in their permitted Sales scope using
`POST /api/sales/leads/distribute`.
Both actions preserve allocation audit events and require a reason when
reassigning allocated leads. Managers can also distribute all unassigned leads
or distribute new rows during upload. Manager scope is enforced on list,
upload, distribution, allocation, analytics, and exports; representatives only
see their assigned calling queue.

Managers can view each lead's details and call history, edit business/contact
fields with `PATCH /api/sales/leads/<id>/details`, and remove leads from the
active queue with `DELETE /api/sales/leads/<id>`. Delete archives the lead;
call history and audit records are retained. The lead table supports
column-level filters for business/director, phone, business/head-office
location, representative, call response, and registration state.

`GET /api/sales/leads` returns the scoped lead sheet, including call history,
registration status, and open follow-up counts. An employee sees their assigned
leads plus leads they contacted previously, so reassignment does not erase their
client context. Managers can export the current filtered lead sheet as CSV,
Excel, or PDF from `/api/sales/leads/export.csv`, `/export.xlsx`, or
`/export.pdf`. Employees can export their own audit-stamped call history, and
managers can export their permitted scope, from
`/api/sales/leads/call-history/export.csv?format=csv|xlsx|pdf`. Lead exports
begin with the seven template columns and include current allocation, call, and
registration status.

## Representative call sheet

Representatives use the daily call queue and tap-to-call links. The workspace
separates the active queue from contacted clients: once a call outcome reaches
the client, the lead moves to the Contacted Clients view, where its response is
color-coded and the full cross-agent call timeline remains available. Unreached
attempts stay in the active queue for retry. Each outcome is submitted as a
separate immutable call attempt to
`POST /api/sales/leads/<id>/calls`. Detailed dispositions are grouped into
Positive / Interested, Reachability Issues, Timing & Availability, Business &
Qualification Barriers, Competitor & Policy / Authority, and Negative, Hostile
& Rejection categories. The earlier eight responses remain supported for
compatibility. Call records include the M-Pesa agent ID, caller, timestamp,
category, disposition, notes, and scheduled follow-up time.

Before calling, the workspace shows the last contact time, previous
representative, latest outcome and notes, plus the full chronological attempt
history. Hard closures, registered agents, and Do-Not-Contact records are
excluded from future distributions. A decline reason is mandatory for the
legacy Not Interested response. Callback dates are validated and must be in
the future.

The backend stamps contact date, weekday, 24-hour `HH:MM:SS` contact time, and
authenticated representative identity. Unreachable attempts create a next-day retry task;
appointments create a due task; Wrong Number archives the lead from the active
queue while retaining its call history for manager exports.

Each call can update the lead's current response, but prior call attempts remain
available in its call history and exports. A manager can view the full call
timeline for leads in their permitted hierarchy; an employee can view timelines
for currently assigned and previously contacted leads. The legacy lead PATCH
endpoint is retained and translates previous status values to a structured call
log.

Employees can escalate a lead to a Team Leader, Department Manager, or General
Manager from its call-history row. The reason is required. The API routes the
task to the active manager assignment for the lead's department (or the active
General Manager), records an audit event, and creates in-app notifications.
Managers see the open item in their scoped follow-up list with the lead and its
call history; completing the follow-up closes the escalation task.

## Registration quality and reminders

A Registered call requires the representative to mark Director ID copy,
business permit, tax certificate, and Till/Store number verification.
Registration status is computed on the server:

- `COMPLETE` when every required item is verified.
- `INCOMPLETE` when an item is missing; a reason is mandatory.

Incomplete registrations automatically create a follow-up task assigned to the
representative. Representatives see due tasks in their calling workspace and
can complete them after follow-up.

## Analytics

`GET /api/sales/leads/analytics` reports call attempts, reached calls,
reachability rate, assigned/attempted/reached/interested/registered funnel
counts, complete/incomplete registrations, bottlenecks, category/disposition
breakdowns, agent status metrics, positive follow-ups, and a representative
performance matrix. Employees see their own period totals; managers see their
permitted team/org totals. Optional `from`, `to`, `location`, `outcome`, and
(manager-only) `employee_id` filters are supported; dates use ISO
`YYYY-MM-DD`. Export individual or consolidated reports using
`GET /api/sales/leads/analytics/export?format=xlsx|pdf`. The workspace supports
daily, weekly, monthly, and custom reporting ranges.

## Sample data

For local/testing environments with an active Sales & Marketing manager and
at least one approved representative, run:

```sh
cd backend
python seed_sales_demo.py
```

The seed inserts ten clearly marked `DEMO TELESALES SAMPLE` prospects, call
outcomes, an appointment, a retry, complete and incomplete registrations, and
follow-up tasks. It is idempotent and will not create duplicate sample leads.
Do not run it in production reporting environments unless the demo data is
intended to appear in reports.

## Field visit reports

Daily Sales reports retain the existing `field_visit` workflow and registration
analytics. Managers and permitted representatives can download CSV or Excel
templates and import/export report records from the Sales reports page. CSV and
`.xlsx` imports are limited to 500 records, validated as one batch, and rejected
without saving any rows if one row is invalid. The Excel template uses the same
column names as the CSV template. Managers must fill `employee_id` for each
field-agent row; individual Sales employees may leave it blank to assign rows to
themselves. The imported owner must be an active Sales employee inside the
importer's permitted hierarchy. Do not treat template/example rows as production
activity; only import verified employee figures.

## Registration performance ranking

Sales & Marketing managers can select a report period and rank representatives
by completed Agent / Dealer registrations, completed Sub-Agent registrations,
or total completed registrations. Category selectors switch each category
column between complete and incomplete counts; the table can be sorted in either
direction. `GET /api/sales/analytics/employee-performance` accepts optional
`from`, `to`, and `category` filters. Completed registrations use their
completion date for the selected period; incomplete registrations use their
visit date.

Each representative's report can be viewed with client/document status and
follow-up details, or exported as Excel/CSV. The Analysis & Performance
section includes team-level Excel and CSV exports; Excel workbooks include
summary metrics, registration details, and an interactive native PivotTable
with representative rows, Agent / Dealer and Sub-Agent plus complete/incomplete
columns, registration counts, and a performance-date filter. Individual Excel
exports use the same workbook layout and pivot for that representative.
`GET /api/sales/analytics/employee-performance/export.xlsx` and
`/export.csv` accept the same optional `from`, `to`, and `category` filters as
the performance report; add `employee_id` for a single representative.
Completed registrations use their completion date and incomplete registrations
their visit date for the selected period.

Archiving soft-archives that
representative's complete and incomplete registration records in the selected
period through `POST /api/sales/analytics/employee-performance/{employee_id}/archive`.
Archived records are excluded from active analytics and can be reviewed with
`GET /api/sales/analytics/registration-records?archived=true`; authorized
managers can restore an individual record with
`POST /api/sales/analytics/registration-records/{report_id}/restore`.

`GET /api/sales/analytics/field-agents` returns statistics for the authenticated
employee's permitted scope; `/team` is restricted to Sales & Marketing managers,
and `/org` to organization-level administrators/HR and general managers. The
response includes visits, registration starts, complete/incomplete counts,
agent/dealer and sub-agent splits, conversion/completion rates, and recovery
feedback. `/analytics/field-agents/export.csv` and `/export.xlsx` provide the
same scoped, date-filtered per-agent/category metrics. Optional `from` and `to`
filters use ISO `YYYY-MM-DD` dates. Incomplete visit registrations
create a seven-day recovery item in report data. The Sales page exposes the
missing requirement list and lets an authorized employee or manager submit
verified document checklist and witness details. The item stays open until the
server-side registration rules are satisfied; manager updates notify the report
owner and are audit logged. This recovery workflow does not change telesales
follow-up tasks.

Field-visit location sharing is an explicit, optional action in the field-agent
visit form. The browser requests GPS permission only after the agent selects
“Start field visit and opt in to location”; it sends updates only while the
page is visible and the active session is running. The agent can end sharing
manually, successful report submission ends the session, and page/session exit
attempts a keepalive stop. If that final request cannot reach the server, the
server expires the session after eight hours. `/api/agent/location` rejects
`tracking_mode=active_visit` updates without an authenticated agent's current
active-sharing session. The existing supervisor live-location endpoint and map
remain scoped by current team/department/org permissions and label active
opt-in visits. Location coordinates are not part of report exports or analytics.

The legacy scheduled tracking policy and ping API remain available for other
explicitly configured use cases, but the automatic agent tracker is no longer
mounted globally in the employee app. This prevents background/scheduled
collection from bypassing the field-visit opt-in flow. The active-visit session
uses the existing sharing row and has no report-ID association; it is started
from the visit form, not linked to a persisted registration record.
