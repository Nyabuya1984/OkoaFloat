# Sales & Marketing Live Tracking

This module uses the host application's Flask, SQLAlchemy, MySQL, JWT, React 18,
and React Leaflet stack. It deliberately keeps team size and territory geometry
data-driven. Coordinates are stored as WGS-84 latitude/longitude and timestamps
as UTC; playback dates are interpreted in `Africa/Nairobi`.

## Module layout

```text
modules/sales-live-tracking/
  README.md
backend/app/
  models/sales_tracking.py                 # telemetry, territory, and visit events
  telemetry/sales_live_tracking.py         # adapter, access scope, and HTTP API
backend/migrations_okoa/versions/
  0056_sales_live_tracking.py
frontend_user/src/modules/sales-live-tracking/
  LiveTrackingDashboard.jsx                  # integrated page and controls
  TrackingMap.jsx                            # auto-fit, territories, routes, clusters
  ManagementPanel.jsx                        # filters, KPIs, alerts, team comparison
  usePlaybackEngine.js                       # interpolation and playback state machine
  trackingApi.js                             # authenticated host API adapter
  liveTrackingApiContract.js                 # response normalization/contract
  usePlaybackEngine.test.js
```

The backend's `OkoaHostAdapter` maps sales representatives to active
`users` plus `department_assignment_history` rows where
`organizational_role = field_agent`; the host's `manager_id` maps a team leader
to direct reports. Only approved, active Sales & Marketing assignments appear
in the module. Client event details adapt the existing `clients` records.
Territories are module-owned GeoJSON Polygon/MultiPolygon records and may be
assigned to a department and, optionally, one team leader. Existing location
collection schedules remain authoritative for ping consent and hours.

## API

All routes require the host JWT. Manager endpoints apply team-leader,
department-manager, general-manager, or system-administrator scope server-side.

* `POST /api/tracking/ping` accepts the authenticated rep's `rep_id`, `lat`,
  `lng`, ISO-8601 `timestamp`, optional `speed` (m/s), `battery` (0-100),
  `activity_status`, `client_id`, `zone_id`, and a small JSON
  `registration_event`.
* `GET /api/tracking/live?team_id=<leader-user-id>` returns `reps` (also
  available under the compatibility key `agents`), current activity,
  connectivity, last ping, and daily activity counters.
* `GET /api/tracking/playback?date=YYYY-MM-DD&page=1&per_page=2000` returns
  chronological per-rep `breadcrumbs` and registration/check-in `events`.
  Optional filters: `team_id`, `zone_id`, `tolerance_meters`.
* `GET /api/tracking/who-was-where?lat=...&lng=...&radius=...&date=...` returns
  paged visits with arrival, departure, and dwell seconds.
* `GET /api/tracking/territories` returns both territory records and a GeoJSON
  FeatureCollection. `POST` to the same route creates a territory from a
  GeoJSON boundary for an authorized Sales & Marketing manager.

Run the host's `flask db upgrade` after deployment to create the telemetry,
event, territory tables, and query indexes. Existing `/api/agent/location`
updates from Sales & Marketing reps are also written into the telemetry store
as `IDLE` pings, so currently deployed clients continue feeding the module.
Schedule `flask cleanup-sales-tracking` alongside the existing location
cleanup command to enforce the configured 30-day telemetry retention.

The playback timeline defaults to 08:00–18:00 Africa/Nairobi shift hours; the
start and end controls are configurable per viewing session. Playback dates and
the selected shift are converted to UTC before interpolation. The timeline marks
recorded client events, and map markers cluster at lower zoom levels. Clicking a
route zooms to that representative's recorded path.
