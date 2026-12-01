import { apiUrl } from './apiConfig';
import { getAuthToken, refreshAuthToken } from './authStorage';

export const customerCareRequest = async (path, options = {}) => {
  const send = () => fetch(apiUrl(path), {
    ...options,
    headers: {
      Authorization: `Bearer ${getAuthToken()}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });

  let response = await send();
  if (response.status === 401 && await refreshAuthToken()) response = await send();
  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await response.json().catch(() => null) : null;
  if (!payload) {
    throw new Error(`Customer Care returned an unexpected response (HTTP ${response.status}). Check that the backend is running and its migrations are current.`);
  }
  if (!response.ok) {
    throw new Error(payload.error?.message || payload.error || payload.message || 'Unable to complete the request.');
  }
  return payload;
};
