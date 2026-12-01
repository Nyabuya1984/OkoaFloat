import { useCallback, useEffect, useMemo, useState } from 'react';

export const PLAYBACK_SPEEDS = [-2, -1, 1, 2, 5, 10];
export const isValidPlaybackSpeed = (speed) => Number.isFinite(speed) && speed !== 0;
const BUSINESS_TIMEZONE_OFFSET_MINUTES = 180;

const timestampOf = (point) => {
  const value = point?.timestamp ?? point?.recorded_at ?? point?.created_at;
  const timestamp = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
};

const coordinatesOf = (point) => {
  const rawLatitude = point?.latitude ?? point?.lat;
  const rawLongitude = point?.longitude ?? point?.lng ?? point?.lon;
  return {
    latitude: rawLatitude === null || rawLatitude === undefined || rawLatitude === ''
      ? Number.NaN : Number(rawLatitude),
    longitude: rawLongitude === null || rawLongitude === undefined || rawLongitude === ''
      ? Number.NaN : Number(rawLongitude),
  };
};

export const getShiftTimeRange = (date, start, end) => {
  const dateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || '');
  const startParts = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(start || '');
  const endParts = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(end || '');
  if (!dateParts || !startParts || !endParts) return null;
  const startMinutes = Number(startParts[1]) * 60 + Number(startParts[2]);
  const endMinutes = Number(endParts[1]) * 60 + Number(endParts[2]);
  if (endMinutes <= startMinutes) return null;

  const [, year, month, day] = dateParts;
  const calendarDate = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    calendarDate.getUTCFullYear() !== Number(year)
    || calendarDate.getUTCMonth() !== Number(month) - 1
    || calendarDate.getUTCDate() !== Number(day)
  ) return null;
  const toTimestamp = (hours, minutes) => Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hours),
    Number(minutes) - BUSINESS_TIMEZONE_OFFSET_MINUTES,
  );
  return {
    min: toTimestamp(startParts[1], startParts[2]),
    max: toTimestamp(endParts[1], endParts[2]),
  };
};

export const getChronologicalBreadcrumbs = (employees = []) => employees
  .flatMap((employee) => (employee.breadcrumbs || employee.trail || []).map((point) => ({
    ...point,
    timestamp: timestampOf(point),
  })))
  .filter((point) => (
    point.timestamp !== null
    && Number.isFinite(coordinatesOf(point).latitude)
    && Number.isFinite(coordinatesOf(point).longitude)
  ))
  .sort((a, b) => a.timestamp - b.timestamp);

const interpolateSortedBreadcrumbs = (points, timestamp) => {
  if (!points.length || timestamp < points[0].timestamp) return null;
  if (timestamp >= points[points.length - 1].timestamp) return points[points.length - 1];

  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].timestamp < timestamp) low = middle + 1;
    else high = middle;
  }
  const nextIndex = low;
  if (nextIndex <= 0) return points[0];
  const previous = points[nextIndex - 1];
  const next = points[nextIndex];
  if (next.timestamp === previous.timestamp) return next;

  const ratio = (timestamp - previous.timestamp) / (next.timestamp - previous.timestamp);
  const from = coordinatesOf(previous);
  const to = coordinatesOf(next);
  return {
    ...previous,
    latitude: from.latitude + ((to.latitude - from.latitude) * ratio),
    longitude: from.longitude + ((to.longitude - from.longitude) * ratio),
    timestamp,
  };
};

export const interpolateBreadcrumbs = (breadcrumbs, timestamp) => {
  if (!breadcrumbs?.length || !Number.isFinite(timestamp)) return null;
  const points = [...breadcrumbs]
    .map((point) => ({ ...point, timestamp: timestampOf(point) }))
    .filter((point) => point.timestamp !== null)
    .sort((a, b) => a.timestamp - b.timestamp);
  return interpolateSortedBreadcrumbs(points, timestamp);
};

const getPlaybackData = (employees, timeRange) => {
  const filteredEmployees = employees.map((employee) => ({
    ...employee,
    breadcrumbs: (employee.breadcrumbs || employee.trail || []).filter((point) => {
      if (!timeRange) return true;
      const timestamp = timestampOf(point);
      return timestamp !== null && timestamp >= timeRange.min && timestamp <= timeRange.max;
    }).map((point) => ({ ...point, timestamp: timestampOf(point) }))
      .filter((point) => point.timestamp !== null)
      .sort((a, b) => a.timestamp - b.timestamp),
  }));
  const timestamps = getChronologicalBreadcrumbs(filteredEmployees).map((point) => point.timestamp);
  if (!timestamps.length) {
    return { employees: filteredEmployees, bounds: { min: null, max: null } };
  }
  return {
    employees: filteredEmployees,
    bounds: timeRange || { min: timestamps[0], max: timestamps[timestamps.length - 1] },
  };
};

export default function usePlaybackEngine(employees = [], timeRange = null) {
  const playbackData = useMemo(
    () => getPlaybackData(employees, timeRange),
    [employees, timeRange],
  );
  const bounds = playbackData.bounds;
  const [playhead, setPlayhead] = useState(bounds.max);
  const [isLive, setIsLive] = useState(true);
  const [isPlaying, setIsPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);

  useEffect(() => {
    if (isLive && bounds.max !== null) setPlayhead(bounds.max);
    if (bounds.min === null) setPlayhead(null);
    else if (!isLive) {
      setPlayhead((current) => (
        current === null ? bounds.min : Math.max(bounds.min, Math.min(bounds.max, current))
      ));
    }
  }, [bounds.min, bounds.max, isLive]);

  useEffect(() => {
    if (!isPlaying || bounds.min === null || bounds.max === null) return undefined;
    const timer = window.setInterval(() => {
      setPlayhead((current) => {
        const start = current ?? (speed < 0 ? bounds.max : bounds.min);
        const next = Math.max(bounds.min, Math.min(bounds.max, start + (250 * speed)));
        if (next === bounds.min || next === bounds.max) {
          setIsPlaying(false);
          setIsLive(next === bounds.max);
        }
        return next;
      });
    }, 250);
    return () => window.clearInterval(timer);
  }, [bounds.min, bounds.max, isPlaying, speed]);

  const pause = useCallback(() => {
    setIsPlaying(false);
    setIsLive(false);
  }, []);
  const play = useCallback(() => {
    if (bounds.min === null) return;
    setIsLive(false);
    if (speed > 0 && playhead >= bounds.max) setPlayhead(bounds.min);
    if (speed < 0 && playhead <= bounds.min) setPlayhead(bounds.max);
    setIsPlaying(true);
  }, [bounds.min, bounds.max, playhead, speed]);
  const goLive = useCallback(() => {
    setIsLive(true);
    setIsPlaying(true);
    if (bounds.max !== null) setPlayhead(bounds.max);
  }, [bounds.max]);
  const scrub = useCallback((value) => {
    if (bounds.min === null || bounds.max === null) return;
    setIsLive(false);
    setIsPlaying(false);
    setPlayhead(bounds.min + ((bounds.max - bounds.min) * Number(value)) / 1000);
  }, [bounds.min, bounds.max]);
  const changeSpeed = useCallback((value) => {
    const nextSpeed = Number(value);
    if (isValidPlaybackSpeed(nextSpeed)) setSpeed(nextSpeed);
  }, []);

  const positions = useMemo(() => {
    if (playhead === null) return [];
    return playbackData.employees.map((employee) => {
      const position = interpolateSortedBreadcrumbs(
        employee.breadcrumbs || employee.trail || [],
        playhead,
      );
      return position ? { ...employee, ...position } : null;
    }).filter(Boolean);
  }, [playbackData.employees, playhead]);

  const progress = bounds.min === null || bounds.max === null || bounds.min === bounds.max
    ? 100
    : ((playhead - bounds.min) / (bounds.max - bounds.min)) * 1000;

  return {
    positions,
    playhead,
    minTime: bounds.min,
    maxTime: bounds.max,
    progress: Number.isFinite(progress) ? progress : 0,
    isLive,
    isPlaying,
    speed,
    play,
    pause,
    goLive,
    scrub,
    setSpeed: changeSpeed,
  };
}
