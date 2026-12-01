import { getAuthToken, refreshAuthToken } from './authStorage';
import { apiUrl, readJsonResponse } from './apiConfig';

const API_BASE = '/api/mfloat';
let refreshPromise = null;

const request = async (path, options = {}) => {
  const send = () => fetch(apiUrl(`${API_BASE}${path}`), {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {}),
      ...(options.headers || {}),
    },
  });
  let response = await send();
  if (response.status === 401) {
    try {
      if (!refreshPromise) {
        refreshPromise = refreshAuthToken().finally(() => { refreshPromise = null; });
      }
      if (await refreshPromise) response = await send();
    } catch {
      refreshPromise = null;
    }
  }
  const payload = await readJsonResponse(response, 'The M-Float service returned an unexpected response.');
  if (!response.ok) {
    throw new Error(payload.error?.message || payload.message || 'Unable to complete the M-Float request.');
  }
  return payload;
};

const queryString = (filters = {}) => {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== '' && value !== null && value !== undefined) params.set(key, value);
  });
  const query = params.toString();
  return query ? `?${query}` : '';
};

export const getMFloatAccess = () => request('/me');
export const getMFloatAgents = (filters) => request(`/agents${queryString(filters)}`);
export const createMFloatProspect = (prospect) => request('/prospects', {
  method: 'POST',
  body: JSON.stringify(prospect),
});
export const importMFloatAgents = (rows) => request('/agents/import', {
  method: 'POST',
  body: JSON.stringify({ rows }),
});
export const updateMFloatAgent = (agentId, updates) => request(`/agents/${agentId}`, {
  method: 'PATCH',
  body: JSON.stringify(updates),
});
export const deleteMFloatAgent = (agentId) => request(`/agents/${agentId}`, {
  method: 'DELETE',
});
export const bulkDeleteMFloatAgents = (agentIds) => request('/agents/bulk-delete', {
  method: 'POST',
  body: JSON.stringify({ agent_ids: agentIds }),
});
export const updateMFloatPipelineStage = (agentId, pipelineStage, reason) => request(`/agents/${agentId}/stage`, {
  method: 'POST',
  body: JSON.stringify({ pipeline_stage: pipelineStage, reason }),
});
export const updateMFloatContactPolicy = (agentId, contactPolicy, reason, renewedConsent = false) => request(`/agents/${agentId}/contact-policy`, {
  method: 'POST',
  body: JSON.stringify({ contact_policy: contactPolicy, reason, renewed_consent: renewedConsent }),
});
export const getMFloatAssignees = () => request('/supervisor/assignees');
export const getMFloatAgentAssignments = (agentId) => request(`/agents/${agentId}/assignments`);
export const assignMFloatAgent = (agentId, userId) => request(`/agents/${agentId}/assignments`, {
  method: 'POST',
  body: JSON.stringify({ user_id: userId }),
});
export const endMFloatAgentAssignment = (agentId, assignmentId) => request(`/agents/${agentId}/assignments/${assignmentId}`, {
  method: 'DELETE',
});
export const getMFloatInteractions = (filters) => request(`/interactions${queryString(filters)}`);
export const getMFloatFollowUps = (filters) => request(`/follow-ups${queryString(filters)}`);
export const updateMFloatFollowUp = (followUpId, status) => request(`/follow-ups/${followUpId}`, {
  method: 'PATCH',
  body: JSON.stringify({ status }),
});
export const createMFloatInteraction = (interaction) => request('/interactions', {
  method: 'POST',
  body: JSON.stringify(interaction),
});
export const getMFloatFieldVisits = (filters) => request(`/field-visits${queryString(filters)}`);
export const createMFloatFieldVisit = (visit) => request('/field-visits', {
  method: 'POST',
  body: JSON.stringify(visit),
});
export const getMFloatPaymentInstructions = () => request('/payment-instructions');
export const getMFloatMetrics = (filters) => request(`/supervisor/metrics${queryString(filters)}`);
export const getMFloatRoleUsers = () => request('/admin/users');
export const updateMFloatUserRoles = (userId, roles) => request(`/admin/users/${userId}/roles`, {
  method: 'PUT',
  body: JSON.stringify({ roles }),
});

export const getMFloatCustomers = (filters) => request(`/crm/customers${queryString(filters)}`);
export const getMFloatCustomerIds = (filters) => request(`/crm/customers/ids${queryString(filters)}`);
export const createMFloatCustomer = (payload) => request('/crm/customers', {
  method: 'POST',
  body: JSON.stringify(payload),
});
export const importMFloatCustomers = (rows) => request('/crm/customers/import', {
  method: 'POST',
  body: JSON.stringify({ rows }),
});
export const getMFloatCustomer = (customerId) => request(`/crm/customers/${customerId}`);
export const updateMFloatCustomer = (customerId, updates) => request(`/crm/customers/${customerId}`, {
  method: 'PATCH',
  body: JSON.stringify(updates),
});
export const deleteMFloatCustomer = (customerId) => request(`/crm/customers/${customerId}`, {
  method: 'DELETE',
});
export const bulkUpdateMFloatCustomers = (payload) => request('/crm/customers/bulk', {
  method: 'POST',
  body: JSON.stringify(payload),
});
export const getMFloatSegments = () => request('/crm/segments');
export const createMFloatSegment = (payload) => request('/crm/segments', {
  method: 'POST',
  body: JSON.stringify(payload),
});
export const importMFloatSegments = (rows) => request('/crm/segments/import', {
  method: 'POST',
  body: JSON.stringify({ rows }),
});
export const updateMFloatSegment = (segmentId, payload) => request(`/crm/segments/${segmentId}`, {
  method: 'PATCH',
  body: JSON.stringify(payload),
});
export const deleteMFloatSegment = (segmentId) => request(`/crm/segments/${segmentId}`, {
  method: 'DELETE',
});
export const getMFloatSegmentRecipients = (segmentId) => request(`/crm/segments/${segmentId}/recipients`);
export const getMFloatTemplates = () => request('/crm/templates');
export const createMFloatTemplate = (payload) => request('/crm/templates', {
  method: 'POST',
  body: JSON.stringify(payload),
});
export const importMFloatTemplates = (rows) => request('/crm/templates/import', {
  method: 'POST',
  body: JSON.stringify({ rows }),
});
export const updateMFloatTemplate = (templateId, payload) => request(`/crm/templates/${templateId}`, {
  method: 'PATCH',
  body: JSON.stringify(payload),
});
export const deleteMFloatTemplate = (templateId) => request(`/crm/templates/${templateId}`, {
  method: 'DELETE',
});
export const getMFloatCampaigns = (filters) => request(`/crm/campaigns${queryString(filters)}`);
export const createMFloatCampaign = (payload) => request('/crm/campaigns', {
  method: 'POST',
  body: JSON.stringify(payload),
});
export const importMFloatCampaigns = (rows) => request('/crm/campaigns/import', {
  method: 'POST',
  body: JSON.stringify({ rows }),
});
export const getMFloatCampaign = (campaignId) => request(`/crm/campaigns/${campaignId}`);
export const previewMFloatCampaign = (campaignId, payload) => request(`/crm/campaigns/${campaignId}/preview`, {
  method: 'POST',
  body: JSON.stringify(payload),
});
export const confirmMFloatCampaign = (campaignId, payload) => request(`/crm/campaigns/${campaignId}/confirm`, {
  method: 'POST',
  body: JSON.stringify(payload),
});
export const pauseMFloatCampaign = (campaignId) => request(`/crm/campaigns/${campaignId}/pause`, {
  method: 'POST',
});
export const cancelMFloatCampaign = (campaignId, reason) => request(`/crm/campaigns/${campaignId}/cancel`, {
  method: 'POST',
  body: JSON.stringify({ reason }),
});
export const getMFloatCampaignDeliveries = (campaignId, filters) => request(`/crm/campaigns/${campaignId}/deliveries${queryString(filters)}`);