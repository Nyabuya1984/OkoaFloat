import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { organizationApi } from '../services/organizationApi';
import {
  AgentLocationTracker,
  ClientRegistrationPage,
  LiveLocationDashboard,
  LocationSharingAdminPanel,
} from './OrganizationPages';

window.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('../services/organizationApi', () => ({
  organizationApi: {
    getAgentLocationTrackingStatus: jest.fn(),
    updateAgentLocationPermissionStatus: jest.fn(),
    pingLocation: jest.fn(),
    registerClient: jest.fn(),
    getLiveLocations: jest.fn(),
    streamLiveLocations: jest.fn(),
    getLocationTrackingControl: jest.fn(),
    setLocationTrackingControl: jest.fn(),
    getAgentLocationTrail: jest.fn(),
  },
}));

jest.mock('react-leaflet', () => ({
  CircleMarker: () => null,
  MapContainer: ({ children, ...props }) => <div aria-label={props['aria-label']}>{children}</div>,
  Polyline: () => null,
  Popup: () => null,
  TileLayer: () => null,
  Tooltip: () => null,
  useMap: () => ({ fitBounds: jest.fn(), setView: jest.fn() }),
}));

const mountTracker = async (isFieldAgent, enabled = true) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<AgentLocationTracker isFieldAgent={isFieldAgent} enabled={enabled} />);
    await Promise.resolve();
  });
  await act(async () => { await Promise.resolve(); });
  return { container, root };
};

beforeEach(() => {
  window.sessionStorage.clear();
  organizationApi.getAgentLocationTrackingStatus.mockReset();
  organizationApi.updateAgentLocationPermissionStatus.mockReset().mockResolvedValue({});
  organizationApi.pingLocation.mockReset().mockResolvedValue({});
  organizationApi.registerClient.mockReset().mockResolvedValue({ name: 'Test Client' });
  organizationApi.getLiveLocations.mockReset().mockResolvedValue({
    agents: [],
    refreshed_at: '2026-10-27T08:00:00',
  });
  organizationApi.streamLiveLocations.mockReset().mockImplementation(
    () => new Promise(() => {}),
  );
  organizationApi.getLocationTrackingControl.mockReset().mockRejectedValue({ status: 403 });
  organizationApi.setLocationTrackingControl.mockReset();
  organizationApi.getAgentLocationTrail.mockReset();
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: jest.fn((success) => success({
        coords: { latitude: -1.2864, longitude: 36.8172, accuracy: 12 },
      })),
    },
  });
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: undefined,
  });

});

test('automatically sends a location when the system schedule is active', async () => {
  organizationApi.getAgentLocationTrackingStatus.mockResolvedValue({ enabled: true });
  const { container, root } = await mountTracker(true);

  expect(organizationApi.getAgentLocationTrackingStatus).toHaveBeenCalledTimes(1);
  expect(organizationApi.updateAgentLocationPermissionStatus).toHaveBeenCalledWith(
    'granted',
    expect.any(AbortSignal),
  );
  expect(organizationApi.pingLocation).toHaveBeenCalledWith({
    latitude: -1.2864,
    longitude: 36.8172,
    accuracy_meters: 12,
  }, expect.any(AbortSignal));
  expect(navigator.geolocation.getCurrentPosition).toHaveBeenCalledWith(
    expect.any(Function),
    expect.any(Function),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
  );
  expect(window.sessionStorage.getItem('okoa_location_tracking')).toBe('enabled');

  await act(async () => root.unmount());
  container.remove();
});

test('does not request or send locations for non-field agents', async () => {
  const { container, root } = await mountTracker(false);

  expect(organizationApi.getAgentLocationTrackingStatus).not.toHaveBeenCalled();
  expect(organizationApi.pingLocation).not.toHaveBeenCalled();

  await act(async () => root.unmount());
  container.remove();
});

test('does not request or send locations when the user turns sharing off', async () => {
  const { container, root } = await mountTracker(true, false);

  expect(organizationApi.getAgentLocationTrackingStatus).not.toHaveBeenCalled();
  expect(navigator.geolocation.getCurrentPosition).not.toHaveBeenCalled();
  expect(organizationApi.pingLocation).not.toHaveBeenCalled();
  expect(organizationApi.updateAgentLocationPermissionStatus).toHaveBeenCalledWith(
    'disabled',
    expect.any(AbortSignal),
  );
  expect(container.textContent).toContain('Live location sharing is off.');

  await act(async () => root.unmount());
  container.remove();
});

test('does not request GPS outside the system schedule', async () => {
  organizationApi.getAgentLocationTrackingStatus.mockResolvedValue({ enabled: false });
  const { container, root } = await mountTracker(true);

  expect(organizationApi.getAgentLocationTrackingStatus).toHaveBeenCalledTimes(1);
  expect(navigator.geolocation.getCurrentPosition).not.toHaveBeenCalled();
  expect(organizationApi.pingLocation).not.toHaveBeenCalled();

  await act(async () => root.unmount());
  container.remove();
});

test('reports when a field agent has denied browser location access', async () => {
  organizationApi.getAgentLocationTrackingStatus.mockResolvedValue({ enabled: false });
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: {
      query: jest.fn().mockResolvedValue({ state: 'denied' }),
    },
  });
  const { container, root } = await mountTracker(true);

  expect(organizationApi.updateAgentLocationPermissionStatus).toHaveBeenCalledWith(
    'denied',
    expect.any(AbortSignal),
  );
  expect(navigator.geolocation.getCurrentPosition).not.toHaveBeenCalled();

  await act(async () => root.unmount());
  container.remove();
});

test('shows enabled and disabled field agent tracking status for managers', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => root.render(
    <LocationSharingAdminPanel
      agents={[
        {
          user_id: 1,
          name: 'Enabled Agent',
          department: 'Sales & Marketing',
          sharing_enabled: true,
          sharing_status: 'stale',
        },
        {
          user_id: 2,
          name: 'Disabled Agent',
          department: 'Sales & Marketing',
          sharing_enabled: false,
          sharing_status: 'off',
          scheduled_enabled: false,
        },
      ]}
      updatedAt="2026-11-23T08:00:00"
    />,
  ));

  expect(container.textContent).toContain('1 enabled · 1 disabled.');
  expect(container.textContent).toContain('Enabled · awaiting location');
  expect(container.textContent).toContain('Disabled · outside schedule');
  expect(organizationApi.getLiveLocations).not.toHaveBeenCalled();

  await act(async () => root.unmount());
  container.remove();
});

test('refreshes live positions if the authenticated stream stops sending updates', async () => {
  jest.useFakeTimers();
  organizationApi.getLiveLocations.mockResolvedValue({
    agents: [],
    refreshed_at: '2026-10-27T08:00:00',
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<LiveLocationDashboard />);
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(organizationApi.getLiveLocations).toHaveBeenCalledTimes(1);

  await act(async () => {
    jest.advanceTimersByTime(30000);
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(organizationApi.getLiveLocations).toHaveBeenCalledTimes(2);

  await act(async () => root.unmount());
  container.remove();
  jest.useRealTimers();
});

test('combined agent controls expand to the available page width', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<LiveLocationDashboard hideMap />);
    await Promise.resolve();
    await Promise.resolve();
  });

  const controls = container.querySelector('[aria-label="Agent movement history"]').parentElement;
  expect(controls.style.maxWidth).toBe('none');
  expect(controls.style.width).toBe('100%');

  await act(async () => root.unmount());
  container.remove();
});

test('marks agent-opted active visits on the supervisor location view', async () => {
  organizationApi.getLiveLocations.mockResolvedValue({
    agents: [{
      user_id: 21,
      name: 'Field Agent',
      department: 'Sales & Marketing',
      active_visit: true,
      sharing_status: 'on',
      is_live: true,
      latitude: -1.2864,
      longitude: 36.8172,
      recorded_at: new Date().toISOString(),
      trail: [],
    }],
    refreshed_at: new Date().toISOString(),
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<LiveLocationDashboard />);
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(container.textContent).toContain('Active field visit · sharing now');
  expect(organizationApi.getLiveLocations).toHaveBeenCalledTimes(1);

  await act(async () => root.unmount());
  container.remove();
});

test('opens a separate history map with independent playback controls for each representative', async () => {
  const firstPointTime = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const secondPointTime = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  const trail = [
    { latitude: -1.2864, longitude: 36.8172, recorded_at: firstPointTime },
    { latitude: -1.2764, longitude: 36.8272, recorded_at: secondPointTime },
  ];
  organizationApi.getLiveLocations.mockResolvedValue({
    agents: [
      {
        user_id: 11,
        name: 'Agent One',
        department: 'Sales & Marketing',
        latitude: -1.2864,
        longitude: 36.8172,
        trail,
      },
      {
        user_id: 12,
        name: 'Agent Two',
        department: 'Sales & Marketing',
        latitude: -1.2864,
        longitude: 36.8172,
        trail,
      },
    ],
    refreshed_at: new Date().toISOString(),
  });
  organizationApi.getAgentLocationTrail.mockResolvedValue({ trail });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<LiveLocationDashboard />);
    await Promise.resolve();
    await Promise.resolve();
  });

  const openButtons = [...container.querySelectorAll('button')]
    .filter((button) => button.textContent === 'Open history map');
  expect(openButtons).toHaveLength(2);
  await act(async () => {
    Simulate.click(openButtons[0]);
    await Promise.resolve();
  });
  await act(async () => {
    Simulate.click(openButtons[1]);
    await Promise.resolve();
  });

  const firstHistory = container.querySelector('#agent-location-history-11');
  const secondHistory = container.querySelector('#agent-location-history-12');
  expect(firstHistory.getAttribute('aria-label')).toBe('Agent One movement history');
  expect(secondHistory.getAttribute('aria-label')).toBe('Agent Two movement history');
  expect(organizationApi.getAgentLocationTrail).toHaveBeenCalledTimes(2);
  expect(container.querySelector('a[href*="maps.google.com"]')).toBeNull();
  expect(container.querySelector('[aria-label="Agent One travel trail"]')).toBeNull();
  expect(firstHistory.querySelector('[aria-label="Agent One historical location playback"]')).not.toBeNull();
  expect(secondHistory.querySelector('[aria-label="Agent Two historical location playback"]')).not.toBeNull();

  const firstPlayButton = firstHistory.querySelector('[aria-label="Play Agent One location playback"]');
  const secondPlayButton = secondHistory.querySelector('[aria-label="Play Agent Two location playback"]');
  await act(async () => Simulate.click(firstPlayButton));
  expect(firstHistory.querySelector('[aria-label="Pause Agent One location playback"]')).not.toBeNull();
  expect(secondPlayButton).not.toBeNull();
  expect(secondHistory.querySelector('[aria-label="Pause Agent Two location playback"]')).toBeNull();

  const firstSpeed = firstHistory.querySelector('[aria-label="Playback speed for Agent One"]');
  const secondSpeed = secondHistory.querySelector('[aria-label="Playback speed for Agent Two"]');
  await act(async () => Simulate.change(firstSpeed, { target: { value: '5' } }));
  expect(firstSpeed.value).toBe('5');
  expect(secondSpeed.value).toBe('1');

  await act(async () => root.unmount());
  container.remove();
});

test('loads all scoped agent trails and provides forward and reverse map playback', async () => {
  const firstPointTime = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const secondPointTime = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  organizationApi.getLiveLocations.mockResolvedValue({
    agents: [
      { user_id: 11, name: 'Agent One', department: 'Sales & Marketing', trail: [] },
      { user_id: 12, name: 'Agent Two', department: 'Sales & Marketing', trail: [] },
    ],
    refreshed_at: new Date().toISOString(),
  });
  organizationApi.getAgentLocationTrail.mockImplementation((userId) => Promise.resolve({
    trail: [
      {
        latitude: -1.2864 + userId / 1000,
        longitude: 36.8172,
        recorded_at: firstPointTime,
        is_simulated: false,
      },
      {
        latitude: -1.2864 + userId / 500,
        longitude: 36.8272,
        recorded_at: secondPointTime,
        is_simulated: false,
      },
    ],
  }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<LiveLocationDashboard />);
    await Promise.resolve();
    await Promise.resolve();
  });
  await act(async () => {
    [...container.querySelectorAll('button')]
      .find((button) => button.textContent === 'Load all agent locations')
      .click();
    await Promise.resolve();
    await Promise.resolve();
  });
  await act(async () => {
    Simulate.change(container.querySelector('#all-agent-location-scrubber'), {
      target: { value: String(Date.now() - 15 * 60 * 1000) },
    });
  });

  expect(organizationApi.getAgentLocationTrail).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain('2 of 2 agents have a location at this time');
  const reverseButton = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Play reverse');
  const forwardButton = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Play forward');
  expect(reverseButton).toBeTruthy();
  expect(forwardButton).toBeTruthy();

  await act(async () => reverseButton.click());
  expect(reverseButton.getAttribute('aria-pressed')).toBe('true');
  await act(async () => forwardButton.click());
  expect(forwardButton.getAttribute('aria-pressed')).toBe('true');

  await act(async () => root.unmount());
  container.remove();
});

test('client registration route uses the sequential sales report workflow', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<ClientRegistrationPage />);
  });

  expect(container.textContent).toContain('Sales report');
  expect([...container.querySelectorAll('button')].some((button) => button.textContent === 'Add New Client')).toBe(true);

  await act(async () => Simulate.click([...container.querySelectorAll('button')].find((button) => button.textContent === 'Add New Client')));
  await act(async () => Simulate.click([...container.querySelectorAll('.sales-choice-buttons button')].find((button) => button.textContent === 'Existing Client')));
  await act(async () => Simulate.click([...container.querySelectorAll('.sales-choice-buttons button')].find((button) => button.textContent === 'YES')));

  expect(container.textContent).toContain('Daily client report');
  expect(container.textContent).toContain('Existing client interaction');
  expect(container.textContent).toContain('Referral Name');
  expect(container.querySelector('input[name="name"]')).toBeNull();
  expect(organizationApi.registerClient).not.toHaveBeenCalled();

  await act(async () => root.unmount());
  container.remove();
});
