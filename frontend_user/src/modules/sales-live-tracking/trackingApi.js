import { apiUrl } from '../../services/apiConfig';
import { getAuthToken, refreshAuthToken } from '../../services/authStorage';

const errorMessage = (payload, fallback) => (
  payload?.error?.message || payload?.msg || payload?.message || fallback
);

const request = async (path, { signal } = {}) => {
  const send = () => fetch(apiUrl(path), {
    method: 'GET',
    headers: { Authorization: `Bearer ${getAuthToken()}` },
    signal,
  });
  let response = await send();
  if (response.status === 401 && await refreshAuthToken()) response = await send();
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(errorMessage(payload, 'The tracking service could not complete the request.'));
    error.code = payload.error?.code;
    error.status = response.status;
    throw error;
  }
  return payload.data ?? payload;
};

const queryString = (params = {}) => {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  });
  const serialized = query.toString();
  return serialized ? `?${serialized}` : '';
};

export const salesLiveTrackingApi = {
  async getSalesLiveTrackingSnapshot({ signal } = {}) {
    const [live, territoryResponse] = await Promise.all([
      request('/api/tracking/live', { signal }),
      request('/api/tracking/territories', { signal }),
    ]);
    return {
      ...live,
      territories: territoryResponse.features?.type === 'FeatureCollection'
        ? territoryResponse.features
        : {
          type: 'FeatureCollection',
          features: (territoryResponse.territories || []).map((territory) => ({
            type: 'Feature',
            id: territory.id,
            properties: { id: territory.id, name: territory.name },
            geometry: territory.geometry,
          })).filter((feature) => feature.geometry),
        },
    };
  },

  getSalesLiveTrackingPlayback({
    date,
    page = 1,
    perPage = 2000,
    zoneId,
    signal,
  } = {}) {
    return request(`/api/tracking/playback${queryString({
      date,
      page,
      per_page: perPage,
      zone_id: zoneId,
    })}`, { signal });
  },

  getWhoWasWhere(params = {}, { signal } = {}) {
    return request(`/api/tracking/who-was-where${queryString(params)}`, { signal });
  },
};

export default salesLiveTrackingApi;
