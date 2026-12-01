const DISABLED_PERMISSION_STATES = new Set(['denied', 'prompt', 'unavailable', 'disabled']);

export const locationMarkerState = (person) => {
  if (DISABLED_PERMISSION_STATES.has(person.location_permission_status)) return 'disabled';
  if (person.is_live === true) return 'online';
  if (person.is_live === false) return 'offline';
  const status = String(person.status || person.activity_status || '').toLowerCase();
  return status.includes('offline') || status.includes('inactive') ? 'offline' : 'online';
};
