import {
  getChronologicalBreadcrumbs,
  getShiftTimeRange,
  interpolateBreadcrumbs,
} from './usePlaybackEngine';
import {
  normalizeLiveTrackingSnapshot,
  normalizePlaybackResponse,
} from './liveTrackingApiContract';

describe('sales live tracking playback helpers', () => {
  test('sorts valid breadcrumbs chronologically and ignores invalid points', () => {
    const result = getChronologicalBreadcrumbs([{
      breadcrumbs: [
        { latitude: 2, longitude: 2, timestamp: '2025-01-02T00:00:00Z' },
        { latitude: 1, longitude: 1, timestamp: '2025-01-01T00:00:00Z' },
        { latitude: 'bad', longitude: 3, timestamp: '2025-01-03T00:00:00Z' },
        { latitude: null, longitude: null, timestamp: '2025-01-04T00:00:00Z' },
      ],
    }]);
    expect(result.map((point) => point.latitude)).toEqual([1, 2]);
  });

  test('linearly interpolates position between chronological breadcrumbs', () => {
    const result = interpolateBreadcrumbs([
      { latitude: -1, longitude: 0, timestamp: 1000 },
      { latitude: 1, longitude: 4, timestamp: 3000 },
    ], 2000);
    expect(result.latitude).toBe(0);
    expect(result.longitude).toBe(2);
  });

  test('returns no position before the first breadcrumb', () => {
    expect(interpolateBreadcrumbs([
      { latitude: 1, longitude: 2, timestamp: 1000 },
    ], 500)).toBeNull();
  });

  test('converts configured shift hours from Nairobi time to UTC', () => {
    expect(getShiftTimeRange('2025-01-02', '08:00', '18:00')).toEqual({
      min: Date.parse('2025-01-02T05:00:00Z'),
      max: Date.parse('2025-01-02T15:00:00Z'),
    });
    expect(getShiftTimeRange('2025-01-02', '18:00', '08:00')).toBeNull();
    expect(getShiftTimeRange('2025-02-31', '08:00', '18:00')).toBeNull();
  });

  test('normalizes the live endpoint fields and aggregate KPI values', () => {
    const snapshot = normalizeLiveTrackingSnapshot({
      data: {
        reps: [{
          rep_id: 17,
          rep_name: 'A. Rep',
          team_name: 'North',
          zone_name: 'Zone 1',
          lat: -1.2,
          lng: 36.8,
          timestamp: '2025-01-01T10:00:00Z',
          activity_status: 'active',
          is_live: true,
        }],
        total_reps: 4,
        active_reps: 3,
        total_client_visits: 8,
        total_registrations: 2,
      },
    });
    expect(snapshot.employees[0]).toMatchObject({
      id: 17,
      name: 'A. Rep',
      team: 'North',
      territory: 'Zone 1',
      status: 'active',
      breadcrumbs: [{ latitude: -1.2, longitude: 36.8 }],
    });
    expect(snapshot.metrics).toEqual({
      total_reps: 4,
      active_reps: 3,
      total_client_visits: 8,
      total_registrations: 2,
    });
  });

  test('normalizes playback breadcrumbs and client events', () => {
    const playback = normalizePlaybackResponse({
      reps: [{
        rep_id: 9,
        rep_name: 'Rep',
        zone_name: 'South',
        events: [{ timestamp: '2025-01-01T10:00:00Z', lat: 1, lng: 2, event_type: 'visit', client: 'Shop' }],
        breadcrumbs: [{ lat: 1, lng: 2, timestamp: '2025-01-01T10:00:00Z' }],
      }],
    });
    expect(playback.employees[0].breadcrumbs[0]).toMatchObject({ latitude: 1, longitude: 2 });
    expect(playback.events[0]).toMatchObject({
      client_name: 'Shop',
      type: 'visit',
      territory: 'South',
    });
  });
});
