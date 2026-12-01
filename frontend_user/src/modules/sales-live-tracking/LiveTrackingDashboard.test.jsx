import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import LiveTrackingDashboard from './LiveTrackingDashboard';

jest.mock('./TrackingMap', () => ({ followPositions, positions = [] }) => (
  <div
    data-testid="tracking-map"
    data-follow-positions={followPositions}
    data-position-count={positions.length}
  />
));

window.IS_REACT_ACT_ENVIRONMENT = true;

test('renders the live tracking dashboard when the tracking APIs return empty data', async () => {
  const api = {
    getSalesLiveTrackingSnapshot: jest.fn().mockResolvedValue({
      employees: [],
      events: [],
      territories: {
        type: 'FeatureCollection',
        features: [{
          type: 'Feature',
          id: 8,
          properties: { id: 8, name: 'Central Territory' },
          geometry: {
            type: 'Polygon',
            coordinates: [[[36, -1], [37, -1], [37, 0], [36, 0], [36, -1]]],
          },
        }],
      },
      metrics: {},
    }),
    getSalesLiveTrackingPlayback: jest.fn().mockResolvedValue({
      employees: [],
      events: [],
    }),
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<LiveTrackingDashboard api={api} />);
  });
  await act(async () => Promise.resolve());

  expect(container.textContent).toContain('Live Tracking');
  expect(container.textContent).toContain('Team overview');
  expect(container.querySelector('[data-testid="tracking-map"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="Shift start time"]').value).toBe('08:00');
  expect(container.querySelector('[aria-label="Shift end time"]').value).toBe('17:00');
  expect(container.querySelector('[aria-label="Playback speed multiplier"]').value).toBe('1');
  expect([...container.querySelectorAll('[aria-label="Playback time scale"] span')].map((mark) => (
    mark.textContent
  ))).toEqual([
    '8 AM',
    '9 AM',
    '10 AM',
    '11 AM',
    '12 PM',
    '1 PM',
    '2 PM',
    '3 PM',
    '4 PM',
    '5 PM',
  ]);
  expect([...container.querySelectorAll('.sl-filters option')].some((option) => (
    option.textContent === 'Central Territory'
  ))).toBe(true);
  expect(container.textContent).toContain('No Sales & Marketing tracking data is currently available.');

  await act(async () => {
    const dateInput = container.querySelector('input[type="date"]');
    dateInput.value = '2025-01-04';
    Simulate.change(dateInput);
    await Promise.resolve();
  });
  expect(api.getSalesLiveTrackingPlayback).toHaveBeenLastCalledWith(expect.objectContaining({
    date: '2025-01-04',
    page: 1,
  }));

  await act(async () => root.unmount());
  container.remove();
});

test('combines agent and sales locations on the same live map', async () => {
  const api = {
    getSalesLiveTrackingSnapshot: jest.fn().mockResolvedValue({
      employees: [{ id: 11, name: 'Sales rep', latitude: -1.3, longitude: 36.9 }],
      events: [],
      territories: [],
    }),
    getSalesLiveTrackingPlayback: jest.fn().mockResolvedValue({ employees: [], events: [] }),
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(
      <LiveTrackingDashboard
        api={api}
        additionalPositions={[{ user_id: 21, name: 'Field agent', latitude: -1.31, longitude: 36.91 }]}
      />,
    );
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(container.querySelector('[data-testid="tracking-map"]')
    .getAttribute('data-position-count')).toBe('2');

  await act(async () => root.unmount());
  container.remove();
});

test('accepts custom forward and reverse playback speeds and rejects zero', async () => {
  const api = {
    getSalesLiveTrackingSnapshot: jest.fn().mockResolvedValue({
      employees: [],
      events: [],
      territories: [],
    }),
    getSalesLiveTrackingPlayback: jest.fn().mockResolvedValue({ employees: [], events: [] }),
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<LiveTrackingDashboard api={api} />);
    await Promise.resolve();
    await Promise.resolve();
  });

  const speedInput = container.querySelector('[aria-label="Playback speed multiplier"]');
  await act(async () => {
    speedInput.value = '3.5';
    Simulate.change(speedInput);
  });
  expect(container.querySelector('[aria-label="Playback speed multiplier"]').value).toBe('3.5');

  await act(async () => {
    speedInput.value = '0';
    Simulate.change(speedInput);
  });
  expect(container.querySelector('[role="alert"]').textContent).toContain('non-zero speed');

  await act(async () => {
    speedInput.value = '-2.25';
    Simulate.change(speedInput);
  });
  expect(container.querySelector('[aria-label="Playback speed multiplier"]').value).toBe('-2.25');
  expect(container.querySelector('[role="alert"]')).toBeNull();

  await act(async () => root.unmount());
  container.remove();
});

test('selects a specific time within the selected day playback', async () => {
  const api = {
    getSalesLiveTrackingSnapshot: jest.fn().mockResolvedValue({
      employees: [],
      events: [],
      territories: [],
    }),
    getSalesLiveTrackingPlayback: jest.fn(async ({ date }) => ({
      reps: [{
        rep_id: 11,
        rep_name: 'Peter Hugo',
        breadcrumbs: [
          { lat: -1.3, lng: 36.9, timestamp: `${date}T05:00:00Z` },
          { lat: -1.31, lng: 36.91, timestamp: `${date}T14:00:00Z` },
        ],
      }],
    })),
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<LiveTrackingDashboard api={api} />);
    await Promise.resolve();
    await Promise.resolve();
  });

  const timeInput = container.querySelector('[aria-label="Location at time"]');
  expect(timeInput.disabled).toBe(false);
  await act(async () => {
    timeInput.value = '09:00';
    Simulate.change(timeInput);
  });

  expect(container.querySelector('[aria-label="Location at time"]').value).toBe('09:00');
  expect(container.querySelector('[data-testid="tracking-map"]').getAttribute('data-follow-positions')).toBe('true');

  await act(async () => root.unmount());
  container.remove();
});

test('shows each representative GPS location in the team overview', async () => {
  const api = {
    getSalesLiveTrackingSnapshot: jest.fn().mockResolvedValue({
      employees: [
        {
          id: 11,
          name: 'Peter Hugo',
          latitude: -1.30015,
          longitude: 36.92404,
          territory_name: null,
          status: 'MOVING',
        },
        {
          id: 12,
          name: 'Mary Wanjiku',
          latitude: -1.2864,
          longitude: 36.8172,
          territory_name: 'Central Nairobi',
          status: 'IDLE',
        },
      ],
      events: [],
      territories: [],
      metrics: {},
    }),
    getSalesLiveTrackingPlayback: jest.fn().mockResolvedValue({
      employees: [],
      events: [],
    }),
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<LiveTrackingDashboard api={api} />);
  });
  await act(async () => Promise.resolve());

  expect(container.textContent).toContain('Peter Hugo');
  expect(container.textContent).toContain('Area not configured · GPS: -1.300150, 36.924040');
  expect(container.textContent).toContain('Central Nairobi · GPS: -1.286400, 36.817200');

  await act(async () => root.unmount());
  container.remove();
});
