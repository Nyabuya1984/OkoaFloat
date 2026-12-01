import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import ManagementPanel from './ManagementPanel';
import TrackingMap from './TrackingMap';
import usePlaybackEngine, {
  getShiftTimeRange,
  isValidPlaybackSpeed,
} from './usePlaybackEngine';
import {
  normalizeLiveTrackingSnapshot,
  normalizePlaybackResponse,
} from './liveTrackingApiContract';
import salesLiveTrackingApi from './trackingApi';
import './salesLiveTracking.css';

const emptyFilters = { team: '', territory: '', status: '', name: '' };
const formatBusinessTime = (time) => new Intl.DateTimeFormat(undefined, {
  timeZone: 'Africa/Nairobi',
  dateStyle: 'medium',
  timeStyle: 'short',
}).format(new Date(time));
const formatTime = (time) => (time === null ? 'No breadcrumb data' : formatBusinessTime(time));
const formatTimeInput = (time) => (time === null
  ? ''
  : new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(time)));
const minutesOfDay = (time) => {
  const [hours, minutes] = time.split(':').map(Number);
  return (hours * 60) + minutes;
};
const formatScaleTime = (minutes) => {
  const hours = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const hourLabel = (hours % 12) || 12;
  const minuteLabel = minute ? `:${String(minute).padStart(2, '0')}` : '';
  return `${hourLabel}${minuteLabel} ${hours < 12 ? 'AM' : 'PM'}`;
};
const today = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
};

export default function LiveTrackingDashboard({
  api = salesLiveTrackingApi,
  pollingInterval = 30000,
  additionalPositions = [],
  embedded = false,
}) {
  const [snapshot, setSnapshot] = useState({ employees: [], events: [], territories: [] });
  const [playback, setPlayback] = useState({ employees: [], events: [] });
  const [playbackDate, setPlaybackDate] = useState(today);
  const [shiftStart, setShiftStart] = useState('08:00');
  const [shiftEnd, setShiftEnd] = useState('17:00');
  const [speedInput, setSpeedInput] = useState('1');
  const [speedError, setSpeedError] = useState('');
  const [filters, setFilters] = useState(emptyFilters);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState(null);
  const selectedZoneId = useMemo(() => {
    const features = snapshot.territories?.type === 'FeatureCollection'
      ? snapshot.territories.features || []
      : Array.isArray(snapshot.territories) ? snapshot.territories : [];
    const selected = features.find((feature) => (
      (feature.properties?.name || feature.name) === filters.territory
    ));
    return selected?.id || selected?.properties?.id || '';
  }, [filters.territory, snapshot.territories]);

  const loadSnapshot = useCallback(async (signal) => {
    if (typeof api?.getSalesLiveTrackingSnapshot !== 'function') {
      throw new Error('Live tracking is unavailable: the parent API must provide getSalesLiveTrackingSnapshot().');
    }
    const response = await api.getSalesLiveTrackingSnapshot({ signal });
    const nextSnapshot = normalizeLiveTrackingSnapshot(response);
    setSnapshot(nextSnapshot);
    setLastUpdated(Date.now());
    setError('');
  }, [api]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    loadSnapshot(controller.signal)
      .catch((loadError) => {
        if (loadError.name !== 'AbortError') setError(loadError.message || 'Unable to load live tracking data.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    const interval = window.setInterval(() => {
      loadSnapshot(controller.signal).catch((loadError) => {
        if (loadError.name !== 'AbortError') setError(loadError.message || 'Unable to refresh live tracking data.');
      });
    }, pollingInterval);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [loadSnapshot, pollingInterval]);

  useEffect(() => {
    if (typeof api?.getSalesLiveTrackingPlayback !== 'function') return undefined;
    const controller = new AbortController();
    setPlayback({ employees: [], events: [] });
    api.getSalesLiveTrackingPlayback({
      date: playbackDate,
      page: 1,
      perPage: 2000,
      zoneId: selectedZoneId,
      signal: controller.signal,
    }).then((response) => {
      if (!controller.signal.aborted) setPlayback(normalizePlaybackResponse(response));
    }).catch((playbackError) => {
      if (!controller.signal.aborted) {
        setError(playbackError.message || 'Unable to load tracking playback.');
      }
    });
    return () => controller.abort();
  }, [api, playbackDate, selectedZoneId]);

  useEffect(() => {
    if (typeof api?.subscribeSalesLiveTracking !== 'function') return undefined;
    const controller = new AbortController();
    let active = true;
    Promise.resolve(api.subscribeSalesLiveTracking((update) => {
      try {
        setSnapshot(normalizeLiveTrackingSnapshot(update));
        setLastUpdated(Date.now());
        setError('');
      } catch (subscriptionError) {
        setError(subscriptionError.message || 'The live tracking update was invalid.');
      }
    }, { signal: controller.signal })).catch((subscriptionError) => {
      if (active && subscriptionError.name !== 'AbortError') {
        setError(subscriptionError.message || 'The live tracking connection failed.');
      }
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [api]);

  const shiftRange = useMemo(
    () => getShiftTimeRange(playbackDate, shiftStart, shiftEnd),
    [playbackDate, shiftStart, shiftEnd],
  );
  const playbackEngine = usePlaybackEngine(playback.employees, shiftRange);
  const playbackTimeScale = useMemo(() => {
    if (!shiftRange) return [];
    const start = minutesOfDay(shiftStart);
    const end = minutesOfDay(shiftEnd);
    const marks = [];
    for (let minute = start; minute < end; minute += 60) marks.push(minute);
    marks.push(end);
    return marks.map(formatScaleTime);
  }, [shiftEnd, shiftRange, shiftStart]);
  const pausePlayback = playbackEngine.pause;
  const previousDate = useRef(playbackDate);
  useEffect(() => {
    if (previousDate.current !== playbackDate) {
      pausePlayback();
      previousDate.current = playbackDate;
    }
  }, [playbackDate, pausePlayback]);
  const displayedPositions = playbackEngine.isLive
    ? snapshot.employees
    : playbackEngine.positions;
  const filteredEmployees = useMemo(() => displayedPositions.filter((person) => {
    const name = (person.name || person.full_name || '').toLowerCase();
    return (!filters.name || name.includes(filters.name.toLowerCase()))
      && (!filters.team || (person.team || person.team_name) === filters.team)
      && (!filters.territory || (person.territory || person.territory_name) === filters.territory)
      && (!filters.status || (person.status || person.activity_status) === filters.status);
  }), [displayedPositions, filters]);
  const visiblePositions = filteredEmployees;
  const visibleEvents = (playbackEngine.isLive ? snapshot.events : playback.events).filter((event) => {
    if (!playbackEngine.isLive && shiftRange) {
      const timestamp = Date.parse(event.timestamp || event.recorded_at || '');
      if (!Number.isFinite(timestamp) || timestamp < shiftRange.min || timestamp > shiftRange.max) {
        return false;
      }
    }
    if (!filters.territory) return true;
    return (event.territory || event.territory_name) === filters.territory;
  });
  const registrationTicks = useMemo(() => {
    if (playbackEngine.minTime === null || playbackEngine.maxTime === null) return [];
    const duration = playbackEngine.maxTime - playbackEngine.minTime;
    if (duration <= 0) return [];
    return playback.events.flatMap((event, index) => {
      const timestamp = Date.parse(event.timestamp || event.recorded_at || '');
      if (!Number.isFinite(timestamp) || timestamp < playbackEngine.minTime || timestamp > playbackEngine.maxTime) {
        return [];
      }
      return [{
        id: event.id || `${timestamp}-${index}`,
        position: ((timestamp - playbackEngine.minTime) / duration) * 100,
        label: event.client_name || event.type || 'Registration',
      }];
    });
  }, [playback.events, playbackEngine.maxTime, playbackEngine.minTime]);
  const handleRefresh = () => {
    setLoading(true);
    loadSnapshot().catch((loadError) => setError(loadError.message || 'Unable to refresh live tracking data.'))
      .finally(() => setLoading(false));
  };
  const handlePlaybackTimeChange = (event) => {
    if (!shiftRange) return;
    const selectedMinutes = minutesOfDay(event.target.value);
    const startMinutes = minutesOfDay(shiftStart);
    const duration = shiftRange.max - shiftRange.min;
    if (!Number.isFinite(selectedMinutes) || duration <= 0) return;
    const progress = ((selectedMinutes - startMinutes) * 60000 * 1000) / duration;
    playbackEngine.scrub(Math.max(0, Math.min(1000, progress)));
  };
  const handlePlaybackSpeedChange = (event) => {
    const value = event.target.value;
    const speed = Number(value);
    setSpeedInput(value);
    if (!value.trim() || !isValidPlaybackSpeed(speed)) {
      setSpeedError('Enter a non-zero speed. Negative values play in reverse.');
      return;
    }
    playbackEngine.setSpeed(speed);
    setSpeedError('');
  };
  const handlePlaybackSpeedBlur = () => {
    if (!speedInput.trim() || !isValidPlaybackSpeed(Number(speedInput))) {
      setSpeedInput(String(playbackEngine.speed));
      setSpeedError('');
    }
  };
  const RootElement = embedded ? 'section' : 'main';
  return (
    <RootElement className="sl sales-live-tracking">
      <header className="sl-page-header">
        <div>
          <p className="sl-eyebrow">FIELD OPERATIONS</p>
          <h1>Live Tracking</h1>
          <p>Monitor agent locations, field activity, client visits, and territory coverage together.</p>
        </div>
        <button className="sl-button sl-refresh" type="button" onClick={handleRefresh} disabled={loading}>
          <RefreshCw size={16} className={loading ? 'sl-spin' : ''} />
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </header>

      {error && (
        <div className="sl-error" role="alert">
          <AlertCircle size={18} />
          <span>{error}</span>
          <button type="button" onClick={handleRefresh}>Retry</button>
        </div>
      )}

      <div className="sl-dashboard-grid">
        <section className="sl-map-section" aria-label="Live tracking map and playback">
          <div className="sl-map-topline">
            <div>
              <strong>{playbackEngine.isLive ? 'Live view' : 'Playback view'}</strong>
              <span>{lastUpdated ? `Updated ${new Date(lastUpdated).toLocaleTimeString()}` : 'Waiting for tracking data'}</span>
            </div>
            <span className={`sl-live-indicator ${playbackEngine.isLive ? 'is-live' : ''}`}>
              <i />{playbackEngine.isLive ? 'LIVE' : 'HISTORY'}
            </span>
          </div>
          <TrackingMap
            positions={[...visiblePositions, ...additionalPositions]}
            events={visibleEvents}
            territories={snapshot.territories}
            followPositions={!playbackEngine.isLive}
          />
          <div className="sl-playback">
            <div className="sl-playback-actions">
              {playbackEngine.isPlaying
                ? <button className="sl-button" type="button" onClick={playbackEngine.pause}>Pause</button>
                : <button className="sl-button" type="button" onClick={playbackEngine.play}>Play</button>}
              <button
                className={`sl-button ${playbackEngine.isLive ? 'is-selected' : ''}`}
                type="button"
                onClick={playbackEngine.goLive}
              >
                Go live
              </button>
              <label className="sl-date-control">
                Date
                <input type="date" value={playbackDate} onChange={(event) => setPlaybackDate(event.target.value)} />
              </label>
              <label className="sl-shift-control">
                Shift
                <input type="time" value={shiftStart} onChange={(event) => setShiftStart(event.target.value)} aria-label="Shift start time" />
                <span>to</span>
                <input type="time" value={shiftEnd} onChange={(event) => setShiftEnd(event.target.value)} aria-label="Shift end time" />
              </label>
              <label className="sl-date-control">
                At
                <input
                  type="time"
                  value={formatTimeInput(playbackEngine.playhead)}
                  min={shiftStart}
                  max={shiftEnd}
                  onChange={handlePlaybackTimeChange}
                  aria-label="Location at time"
                  disabled={!shiftRange || playbackEngine.minTime === null || playbackEngine.maxTime === null}
                />
              </label>
              <label className="sl-speed-control">
                Speed
                <input
                  type="number"
                  step="any"
                  value={speedInput}
                  onChange={handlePlaybackSpeedChange}
                  onBlur={handlePlaybackSpeedBlur}
                  aria-label="Playback speed multiplier"
                  aria-invalid={Boolean(speedError)}
                  aria-describedby={speedError ? 'playback-speed-error' : undefined}
                />
                <span>×</span>
              </label>
            </div>
            {!shiftRange && (
              <p className="sl-shift-error" role="alert">Shift end must be later than shift start.</p>
            )}
            {speedError && (
              <p className="sl-speed-error" id="playback-speed-error" role="alert">{speedError}</p>
            )}
            <div className="sl-timeline">
              <span>{formatTime(playbackEngine.minTime)}</span>
              <div className="sl-timeline-slider">
                <input
                  aria-label="Tracking playback timeline"
                  type="range"
                  min="0"
                  max="1000"
                  step="1"
                  value={playbackEngine.progress}
                  onChange={(event) => playbackEngine.scrub(event.target.value)}
                  disabled={playbackEngine.minTime === null || playbackEngine.maxTime === null}
                />
                <div className="sl-timeline-ticks" aria-label="Client registration events">
                  {registrationTicks.map((tick) => (
                    <span
                      key={tick.id}
                      title={tick.label}
                      style={{ left: `${tick.position}%` }}
                    />
                  ))}
                </div>
                <div className="sl-timeline-time-scale" aria-label="Playback time scale">
                  {playbackTimeScale.map((time, index) => (
                    <span
                      key={`${time}-${index}`}
                      style={{ left: `${(index / (playbackTimeScale.length - 1)) * 100}%` }}
                    >
                      {time}
                    </span>
                  ))}
                </div>
              </div>
              <span>{formatTime(playbackEngine.maxTime)}</span>
            </div>
            <div className="sl-playhead-label">Viewing: {formatTime(playbackEngine.playhead)}</div>
          </div>
        </section>
        <ManagementPanel
          employees={snapshot.employees}
          territories={snapshot.territories}
          metrics={snapshot.metrics}
          filters={filters}
          onFiltersChange={setFilters}
        />
      </div>
      {!loading && !error && !snapshot.employees.length && !additionalPositions.length && (
        <p className="sl-no-data">No Sales &amp; Marketing tracking data is currently available.</p>
      )}
    </RootElement>
  );
}
