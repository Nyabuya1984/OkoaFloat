import { getAuthToken, refreshAuthToken } from './authStorage';
import { apiUrl, readJsonResponse } from './apiConfig';

const request = async (path, options = {}) => {
  const send = () => fetch(apiUrl(`/api/internal-memos${path}`), {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {}),
      ...options.headers,
    },
  });
  let response = await send();
  if (response.status === 401 && await refreshAuthToken()) response = await send();
  const payload = await readJsonResponse(
    response,
    `The internal memo service returned an invalid response (HTTP ${response.status}).`,
  );
  if (!response.ok) {
    throw new Error(payload.error?.message || payload.message || 'Unable to complete the memo request.');
  }
  if (!payload || !Object.prototype.hasOwnProperty.call(payload, 'data')) {
    throw new Error(`The internal memo service returned an invalid response (HTTP ${response.status}).`);
  }
  return payload.data;
};

export const internalMemoApi = {
  getOptions: async () => {
    const options = await request('/options');
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('The internal memo service returned invalid recipient options.');
    }
    return options;
  },
  getMemos: async (box) => {
    const memos = await request(`?box=${encodeURIComponent(box)}`);
    if (!Array.isArray(memos)) {
      throw new Error(`The internal memo service returned an invalid ${box} list.`);
    }
    return memos;
  },
  sendMemo: (memo) => request('', {
    method: 'POST',
    body: JSON.stringify(memo),
  }),
  markRead: (memoId) => request(`/${memoId}/read`, { method: 'POST' }),
};
