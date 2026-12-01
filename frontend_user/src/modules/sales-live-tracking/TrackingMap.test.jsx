import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { __mockMap } from 'react-leaflet';
import TrackingMap from './TrackingMap';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('react-leaflet', () => {
  const ReactModule = require('react');
  let container;
  const map = {
    fitBounds: jest.fn(),
    getBounds: () => ({ contains: () => false }),
    getContainer: () => container,
    getZoom: () => 2,
    invalidateSize: jest.fn(),
    on: jest.fn(),
    off: jest.fn(),
    project: () => ({ x: 0, y: 0 }),
  };
  const passthrough = ({ children }) => ReactModule.createElement(ReactModule.Fragment, null, children);
  const circleMarker = ({ center, pathOptions, children }) => ReactModule.createElement(
    'div',
    {
      'data-testid': 'rep-marker',
      'data-center': JSON.stringify(center),
      'data-color': pathOptions?.fillColor,
    },
    children,
  );
  const tooltip = ({ children, sticky }) => ReactModule.createElement(
    'div',
    { 'data-testid': 'rep-tooltip', 'data-sticky': String(Boolean(sticky)) },
    children,
  );

  return {
    __esModule: true,
    __mockMap: map,
    CircleMarker: circleMarker,
    GeoJSON: passthrough,
    MapContainer: ({ children }) => ReactModule.createElement(
      'div',
      { ref: (element) => { container = element; } },
      children,
    ),
    Marker: passthrough,
    Polyline: passthrough,
    Popup: ({ children }) => ReactModule.createElement(
      'div',
      { 'data-testid': 'marker-popup' },
      children,
    ),
    TileLayer: () => null,
    Tooltip: tooltip,
    useMap: () => map,
  };
});

const originalResizeObserver = global.ResizeObserver;
let resizeObserver;

beforeEach(() => {
  __mockMap.invalidateSize.mockClear();
  global.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.observe = jest.fn();
      this.disconnect = jest.fn();
      resizeObserver = this;
    }
  };
});

afterEach(() => {
  global.ResizeObserver = originalResizeObserver;
  document.body.innerHTML = '';
});

test('invalidates Leaflet size on mount and when its container resizes', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => root.render(<TrackingMap />));

  expect(__mockMap.invalidateSize).toHaveBeenCalledTimes(1);
  expect(resizeObserver.observe).toHaveBeenCalledWith(__mockMap.getContainer());

  await act(async () => resizeObserver.callback());
  expect(__mockMap.invalidateSize).toHaveBeenCalledTimes(2);

  await act(async () => root.unmount());
  expect(resizeObserver.disconnect).toHaveBeenCalled();
});

test('renders individual green and red dots with representative details on hover', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => root.render(
    <TrackingMap positions={[
      {
        id: 11,
        name: 'Peter Hugo',
        team_name: 'North Team',
        latitude: -1.3,
        longitude: 36.9,
        is_live: true,
        location_permission_status: 'granted',
        status: 'MOVING',
        speed: 1,
        battery: 90,
        last_ping_at: '2025-01-02T10:00:00Z',
      },
      {
        id: 12,
        name: 'Mary Wanjiku',
        team_name: 'North Team',
        latitude: -1.31,
        longitude: 36.91,
        is_live: false,
        location_permission_status: 'denied',
        status: 'OFFLINE',
        last_ping_at: '2025-01-02T09:00:00Z',
      },
    ]}
    />,
  ));

  const markers = [...container.querySelectorAll('[data-testid="rep-marker"]')];
  expect(markers.map((marker) => marker.getAttribute('data-color'))).toEqual(['#16a34a', '#dc2626']);
  const tooltips = [...container.querySelectorAll('[data-testid="rep-tooltip"]')];
  expect(tooltips).toHaveLength(2);
  expect(tooltips.every((tooltipElement) => tooltipElement.getAttribute('data-sticky') === 'true')).toBe(true);
  expect(tooltips[0].textContent).toContain('Peter Hugo');
  expect(tooltips[0].textContent).toContain('Speed: 3.6 km/h');
  expect(tooltips[1].textContent).toContain('Mary Wanjiku');
  expect(tooltips[1].textContent).toContain('Location: Live location off');
  expect(container.querySelector('[data-testid="marker-popup"]')).toBeNull();

  await act(async () => root.unmount());
});
