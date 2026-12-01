/**
 * Contract for the API object passed to LiveTrackingDashboard. The local adapter
 * implements the three GET endpoints documented here; a parent may override it:
 *   getSalesLiveTrackingSnapshot({ signal }) -> Promise<LiveSnapshot>
 *   getSalesLiveTrackingPlayback({ date, page, perPage, signal }) -> Promise<Playback>
 *   getWhoWasWhere(params, { signal }) -> Promise<Visits> (for visit/report views)
 *   subscribeSalesLiveTracking(onUpdate, { signal }) -> Promise<void> | void (optional)
 *
 * GET /api/tracking/live data: { reps: [{ rep_id, rep_name, team_id, team_name,
 * zone_id, zone_name, lat, lng, timestamp, speed, battery, activity_status,
 * is_live, location_permission_status }], total_reps, active_reps,
 * total_client_visits, total_registrations }.
 * GET /api/tracking/territories data: { territories: [{ id, name, geometry }],
 * features: FeatureCollection }.
 * GET /api/tracking/playback data: { date, timezone, reps: [{ rep_id, rep_name,
 * team_id, team_name, breadcrumbs: [{ lat, lng, timestamp, speed, battery,
 * activity_status, zone_id, client_id }], events: [{ timestamp, lat, lng,
 * event_type, client, details }] }], pagination }.
 * GET /api/tracking/who-was-where accepts caller-supplied query params; the backend
 * controls the visit response shape. A wrapped { data: ... } or unwrapped response
 * is accepted. The local adapter uses existing authStorage token/refresh behavior.
 */
export const LIVE_TRACKING_RESPONSE_CONTRACT = Object.freeze({
  live: 'GET /api/tracking/live -> data { reps[], total_reps, active_reps, total_client_visits, total_registrations }',
  territories: 'GET /api/tracking/territories -> data { territories[], features: FeatureCollection }',
  playback: 'GET /api/tracking/playback?date=YYYY-MM-DD&page=1&per_page=2000 -> data { date, timezone, reps[], pagination }',
  whoWasWhere: 'GET /api/tracking/who-was-where with caller-supplied query parameters',
  methods: 'getSalesLiveTrackingSnapshot({signal}); getSalesLiveTrackingPlayback({date,page,perPage,signal}); getWhoWasWhere(params,{signal})',
});

const coordinateValue = (value) => (
  value === null || value === undefined || value === '' ? Number.NaN : Number(value)
);

export const normalizeLiveTrackingSnapshot = (response) => {
  const snapshot = response?.data ?? response;
  if (!snapshot || typeof snapshot !== 'object') {
    throw new Error('The live tracking service returned an empty or invalid response.');
  }
  const employees = Array.isArray(snapshot.employees)
    ? snapshot.employees
    : (Array.isArray(snapshot.reps) ? snapshot.reps : []);
  return {
    employees: employees.map((rep) => {
      const latitude = coordinateValue(rep.latitude ?? rep.lat);
      const longitude = coordinateValue(rep.longitude ?? rep.lng);
      const breadcrumb = {
        latitude,
        longitude,
        timestamp: rep.timestamp,
        speed: rep.speed,
        battery: rep.battery,
        activity_status: rep.activity_status,
        zone_id: rep.zone_id,
      };
      return {
        ...rep,
        id: rep.id ?? rep.rep_id,
        name: rep.name || rep.rep_name,
        team: rep.team || rep.team_name,
        team_id: rep.team_id,
        territory: rep.territory || rep.zone_name
          || rep.breadcrumbs?.find((point) => point.zone_name)?.zone_name,
        territory_id: rep.territory_id ?? rep.zone_id,
        status: rep.status || rep.activity_status || (rep.is_live ? 'Active' : 'Offline'),
        is_live: rep.is_live,
        visit_count: rep.visit_count || 0,
        breadcrumbs: rep.breadcrumbs || (
          Number.isFinite(latitude) && Number.isFinite(longitude) && rep.timestamp
            ? [breadcrumb]
            : []
        ),
      };
    }),
    events: Array.isArray(snapshot.events) ? snapshot.events.map((event) => ({
      ...event,
      latitude: event.latitude ?? event.lat,
      longitude: event.longitude ?? event.lng,
      territory: event.territory || event.territory_name,
    })) : [],
    territories: snapshot.territories || snapshot.features || [],
    metrics: {
      total_reps: snapshot.total_reps,
      active_reps: snapshot.active_reps,
      total_client_visits: snapshot.total_client_visits,
      total_registrations: snapshot.total_registrations,
    },
  };
};

export const normalizePlaybackResponse = (response) => {
  const playback = response?.data ?? response;
  if (!playback || typeof playback !== 'object') {
    throw new Error('The playback service returned an empty or invalid response.');
  }
  const reps = playback.reps || [];
  return {
    date: playback.date,
    timezone: playback.timezone,
    pagination: playback.pagination,
    employees: reps.map((rep) => ({
      ...rep,
      id: rep.id ?? rep.rep_id,
      name: rep.name || rep.rep_name,
      team: rep.team || rep.team_name,
      territory: rep.territory || rep.zone_name,
      breadcrumbs: (rep.breadcrumbs || []).map((point) => ({
        ...point,
        latitude: point.latitude ?? point.lat,
        longitude: point.longitude ?? point.lng,
      })),
    })),
    events: reps.flatMap((rep) => (rep.events || []).map((event, index) => ({
      ...event,
      id: event.id || `${rep.rep_id || rep.id || 'rep'}-${event.timestamp || index}`,
      client_name: event.client_name || event.client?.name || event.client || 'Client visit',
      type: event.type || event.event_type,
      latitude: event.latitude ?? event.lat,
      longitude: event.longitude ?? event.lng,
      rep_id: rep.rep_id || rep.id,
      territory: event.territory || event.territory_name || rep.zone_name,
      territory_id: event.territory_id || rep.zone_id,
    }))),
  };
};
