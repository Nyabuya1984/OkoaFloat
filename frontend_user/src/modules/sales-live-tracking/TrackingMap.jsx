import React, { useEffect, useRef } from 'react';
import {
  CircleMarker,
  GeoJSON,
  MapContainer,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { locationMarkerState } from './locationMarkerState';
import './salesLiveTracking.css';

const coordinates = (item) => {
  const rawLatitude = item?.latitude ?? item?.lat;
  const rawLongitude = item?.longitude ?? item?.lng ?? item?.lon;
  if (
    rawLatitude === null || rawLatitude === undefined || rawLatitude === ''
    || rawLongitude === null || rawLongitude === undefined || rawLongitude === ''
  ) return null;
  const latitude = Number(rawLatitude);
  const longitude = Number(rawLongitude);
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    ? [latitude, longitude]
    : null;
};
const formatBusinessTime = (value) => new Intl.DateTimeFormat(undefined, {
  timeZone: 'Africa/Nairobi',
  dateStyle: 'medium',
  timeStyle: 'short',
}).format(new Date(value));

const territoryFeatures = (territories) => {
  if (!territories) return [];
  if (territories.type === 'FeatureCollection') return territories.features || [];
  if (territories.type === 'Feature') return [territories];
  return Array.isArray(territories) ? territories : [];
};

function FitMapBounds({ positions, events, territories }) {
  const map = useMap();
  const hasFitted = useRef(false);

  useEffect(() => {
    if (hasFitted.current) return;
    const bounds = [];
    positions.forEach((position) => {
      const point = coordinates(position);
      if (point) bounds.push(point);
    });
    events.forEach((event) => {
      const point = coordinates(event);
      if (point) bounds.push(point);
    });
    territoryFeatures(territories).forEach((feature) => {
      const territoryBounds = L.geoJSON(feature).getBounds();
      if (territoryBounds.isValid()) {
        bounds.push([territoryBounds.getSouth(), territoryBounds.getWest()]);
        bounds.push([territoryBounds.getNorth(), territoryBounds.getEast()]);
      }
    });
    if (bounds.length) {
      map.fitBounds(bounds, { padding: [32, 32], maxZoom: 15 });
      hasFitted.current = true;
    }
  }, [map, positions, events, territories]);

  return null;
}

function KeepPositionsVisible({ positions, enabled }) {
  const map = useMap();

  useEffect(() => {
    if (!enabled) return;
    const points = positions.map(coordinates).filter(Boolean);
    if (!points.length || points.every((point) => map.getBounds().contains(point))) return;
    map.fitBounds(points, { padding: [32, 32], maxZoom: 15 });
  }, [enabled, map, positions]);

  return null;
}

function InvalidateMapSize() {
  const map = useMap();

  useEffect(() => {
    const invalidate = () => map.invalidateSize({ pan: false });
    const container = map.getContainer();
    invalidate();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', invalidate);
      return () => window.removeEventListener('resize', invalidate);
    }

    const observer = new ResizeObserver(invalidate);
    observer.observe(container);
    return () => observer.disconnect();
  }, [map]);

  return null;
}

const statusColor = (status) => {
  const normalized = String(status || '').toLowerCase();
  if (normalized.includes('out of zone')) return '#dc2626';
  if (normalized.includes('offline') || normalized.includes('inactive')) return '#dc2626';
  if (normalized.includes('idle') || normalized.includes('break')) return '#f59e0b';
  if (normalized.includes('checked')) return '#2563eb';
  return '#16a34a';
};

function RepresentativeMarkers({ positions }) {
  return positions.map((person, index) => {
    const point = coordinates(person);
    if (!point) return null;
    const status = person.out_of_zone ? 'OUT OF ZONE' : person.status || person.activity_status || 'Offline';
    const speed = Number(person.speed);
    const markerState = locationMarkerState(person);
    const isOnline = markerState === 'online';
    const locationName = person.territory || person.territory_name || person.zone_name
      || 'Area not configured';
    const exactCoordinates = `${point[0].toFixed(6)}, ${point[1].toFixed(6)}`;
    const locationStatus = isOnline
      ? 'Sharing live'
      : markerState === 'disabled' ? 'Live location off' : 'Offline';
    return (
      <CircleMarker
        key={`${person.source || 'tracking'}-${person.id || person.user_id || person.rep_id || person.name}-${index}`}
        center={point}
        radius={8}
        pathOptions={{
          color: '#fff',
          weight: 2,
          fillColor: isOnline ? '#16a34a' : '#dc2626',
          fillOpacity: 1,
        }}
      >
        <Tooltip sticky className="sl-agent-tooltip">
          <strong>{person.name || person.full_name || person.rep_name || 'Team member'}</strong>
          <br />
          {person.team || person.team_name || person.department || 'Sales & Marketing'}
          <br />
          Area: {locationName}
          <br />
          GPS coordinates: {exactCoordinates}
          <br />
          Location: {locationStatus}
          <br />
          Activity: {status}
          <br />
          Speed: {Number.isFinite(speed) ? `${(speed * 3.6).toFixed(1)} km/h` : '—'}
          <br />
          Battery: {person.battery == null ? '—' : `${person.battery}%`}
          <br />
          Last ping: {person.last_ping_at || person.timestamp
            ? formatBusinessTime(person.last_ping_at || person.timestamp)
            : 'No ping'}
        </Tooltip>
      </CircleMarker>
    );
  });
}

function RepRoutes({ positions }) {
  const map = useMap();
  return positions.map((person) => {
    const route = (person.breadcrumbs || person.trail || [])
      .map(coordinates)
      .filter(Boolean);
    if (route.length < 2) return null;
    return (
      <Polyline
        key={`route-${person.id || person.rep_id}`}
        positions={route}
        pathOptions={{
          color: statusColor(person.out_of_zone ? 'out of zone' : person.status),
          opacity: 0.65,
          weight: 3,
        }}
        eventHandlers={{
          click: () => map.fitBounds(route, { padding: [32, 32], maxZoom: 16 }),
        }}
      />
    );
  });
}

export default function TrackingMap({
  positions = [],
  events = [],
  territories = [],
  height = '560px',
  followPositions = false,
}) {
  const features = territoryFeatures(territories);

  return (
    <div className="sl tracking-map" style={{ height }} aria-label="Live team tracking map">
      <div className="sl-map-legend" aria-label="Map status legend">
        <span><i className="is-online" />Online</span>
        <span><i className="is-offline" />Offline / sharing off</span>
      </div>
      <MapContainer center={[0, 0]} zoom={2} scrollWheelZoom className="sl-map">
        <InvalidateMapSize />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitMapBounds positions={positions} events={events} territories={territories} />
        <KeepPositionsVisible positions={positions} enabled={followPositions} />
        {features.map((feature, index) => (
          <GeoJSON
            key={feature.id || feature.properties?.id || `territory-${index}`}
            data={feature}
            style={() => ({
              color: feature.properties?.color || '#2563eb',
              fillColor: feature.properties?.color || '#2563eb',
              fillOpacity: 0.1,
              weight: 2,
            })}
          />
        ))}
        <RepRoutes positions={positions} />
        <RepresentativeMarkers positions={positions} />
        {events.map((event, index) => {
          const point = coordinates(event);
          if (!point) return null;
          return (
            <CircleMarker
              key={event.id || `client-event-${index}`}
              center={point}
              radius={6}
              pathOptions={{ color: '#fff', weight: 2, fillColor: '#7c3aed', fillOpacity: 1 }}
            >
              <Popup>
                <strong>{event.client_name || event.client?.name || 'Client visit'}</strong>
                <br />
                {event.type || event.event_type || 'Visit'}
                {event.timestamp ? <><br />{formatBusinessTime(event.timestamp)}</> : null}
              </Popup>
            </CircleMarker>
          );
        })}
      </MapContainer>
    </div>
  );
}
