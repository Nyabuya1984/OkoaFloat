import { locationMarkerState } from './locationMarkerState';

test.each([
  [{ is_live: true, location_permission_status: 'granted' }, 'online'],
  [{ is_live: false, location_permission_status: 'granted' }, 'offline'],
  [{ is_live: false, location_permission_status: 'denied' }, 'disabled'],
  [{ is_live: false, location_permission_status: 'disabled' }, 'disabled'],
  [{ activity_status: 'OFFLINE' }, 'offline'],
])('maps %o to the correct marker state', (person, expected) => {
  expect(locationMarkerState(person)).toBe(expected);
});
