import React, { useCallback, useEffect, useState } from 'react';
import MFloatTableTools, { filterMFloatRows } from './MFloatTableTools';
import {
  assignMFloatAgent,
  createMFloatFieldVisit,
  createMFloatInteraction,
  createMFloatProspect,
  endMFloatAgentAssignment,
  getMFloatAgentAssignments,
  getMFloatAssignees,
  getMFloatAgents,
  getMFloatFieldVisits,
  getMFloatInteractions,
  getMFloatFollowUps,
  updateMFloatFollowUp,
  getMFloatMetrics,
  getMFloatPaymentInstructions,
  getMFloatRoleUsers,
  updateMFloatContactPolicy,
  updateMFloatAgent,
  deleteMFloatAgent,
  bulkDeleteMFloatAgents,
  updateMFloatPipelineStage,
  updateMFloatUserRoles,
  getMFloatCustomers,
  getMFloatCustomerIds,
  createMFloatCustomer,
  getMFloatCustomer,
  updateMFloatCustomer,
  deleteMFloatCustomer,
  getMFloatSegments,
  createMFloatSegment,
  deleteMFloatSegment,
  getMFloatTemplates,
  createMFloatTemplate,
  deleteMFloatTemplate,
  getMFloatCampaigns,
  createMFloatCampaign,
  previewMFloatCampaign,
  confirmMFloatCampaign,
  pauseMFloatCampaign,
  cancelMFloatCampaign,
  getMFloatCampaignDeliveries,
  importMFloatAgents,
  importMFloatCustomers,
  importMFloatSegments,
  importMFloatTemplates,
  importMFloatCampaigns,
} from '../services/mfloatApi';
import './MFloatModule.css';

const PIPELINE_STAGES = [
  'Uncontacted', 'In Engagement', 'Interested', 'Active', 'Inactive',
];
const STAGE_TRANSITIONS = {
  Uncontacted: ['In Engagement', 'Inactive'],
  'In Engagement': ['Interested', 'Inactive'],
  Interested: ['In Engagement', 'Inactive'],
  Active: ['Inactive'],
  Inactive: ['In Engagement'],
};
const M_FLOAT_ROLES = [
  ['desk_agent', 'Desk / Customer Care'],
  ['field_agent', 'Field Sales'],
  ['supervisor', 'Supervisor'],
];

const formatDate = (value) => (value ? new Date(value).toLocaleString() : 'Not contacted');
const AGENT_COLUMNS = [
  { label: 'Agent number', value: (row) => row.agent_number },
  { label: 'Store number', value: (row) => row.store_number },
  { label: 'Business', value: (row) => row.business_name },
  { label: 'Location', value: (row) => row.business_location },
  { label: 'Source', value: (row) => row.source_department },
  { label: 'Customer type', value: (row) => row.customer_type },
  { label: 'Phone', value: (row) => row.client_phone || row.owner_phone },
  { label: 'Operator phone', value: (row) => row.operator_phone },
  { label: 'Owner', value: (row) => row.owner_name },
  { label: 'Operator', value: (row) => row.operator_name },
  { label: 'Last contacted', value: (row) => row.last_contacted_at },
  { label: 'Latest response', value: (row) => row.last_response },
  { label: 'Next follow-up', value: (row) => row.next_follow_up_at },
  { label: 'Pipeline', value: (row) => row.pipeline_stage },
];
const CUSTOMER_COLUMNS = [
  { label: 'Customer ID', value: (row) => row.customer_id },
  { label: 'Customer', value: (row) => row.full_name },
  { label: 'Business', value: (row) => row.business_name },
  { label: 'Phone', value: (row) => row.phone_number },
  { label: 'Alternative phone', value: (row) => row.alternative_phone },
  { label: 'Email', value: (row) => row.email },
  { label: 'Category', value: (row) => row.customer_category },
  { label: 'Location', value: (row) => row.location },
  { label: 'Status', value: (row) => row.customer_status },
  { label: 'Messaging consent', value: (row) => row.messaging_consent ? 'Consented' : 'No consent' },
  { label: 'Tags', value: (row) => row.tags },
  { label: 'Last communication', value: (row) => row.last_communication_at },
];
const FOLLOW_UP_COLUMNS = [
  { label: 'Due', value: (row) => row.due_at },
  { label: 'Type', value: (row) => row.follow_up_type },
  { label: 'Agent', value: (row) => row.agent_number },
  { label: 'Store', value: (row) => row.store_number },
  { label: 'Representative', value: (row) => row.representative_name },
  { label: 'Status', value: (row) => row.status },
];
const INTERACTION_COLUMNS = [
  { label: 'Agent', value: (row) => row.agent_number },
  { label: 'Store', value: (row) => row.store_number },
  { label: 'Direction', value: (row) => row.interaction_type },
  { label: 'Channel', value: (row) => row.channel },
  { label: 'Representative', value: (row) => row.staff_name },
  { label: 'Response', value: (row) => row.outreach_response },
  { label: 'Category', value: (row) => row.customer_care_category },
  { label: 'Inquiry', value: (row) => row.inquiry },
  { label: 'Objection', value: (row) => row.objection },
  { label: 'Resolution', value: (row) => row.resolution },
  { label: 'Created at', value: (row) => row.created_at },
  { label: 'Next follow-up', value: (row) => row.next_follow_up_at },
];
const FIELD_VISIT_COLUMNS = [
  { label: 'Agent', value: (row) => row.agent_number },
  { label: 'Store', value: (row) => row.store_number },
  { label: 'Representative', value: (row) => row.field_agent_name },
  { label: 'Location', value: (row) => row.location || row.target_outlet },
  { label: 'Visited at', value: (row) => row.visited_at },
  { label: 'Pledge status', value: (row) => row.pledge_status },
  { label: 'Estimated amount', value: (row) => row.estimated_amount },
  { label: 'Notes', value: (row) => row.notes },
];
const SEGMENT_COLUMNS = [
  { label: 'Name', value: (row) => row.name },
  { label: 'Description', value: (row) => row.description },
  { label: 'Rules', value: (row) => row.rules },
  { label: 'Eligible recipients', value: (row) => row.recipient_count },
  { label: 'Updated at', value: (row) => row.updated_at },
];
const TEMPLATE_COLUMNS = [
  { label: 'Name', value: (row) => row.name },
  { label: 'Channel', value: (row) => row.channel },
  { label: 'Message', value: (row) => row.body },
  { label: 'Updated at', value: (row) => row.updated_at },
];
const CAMPAIGN_COLUMNS = [
  { label: 'Name', value: (row) => row.name },
  { label: 'Status', value: (row) => row.status },
  { label: 'Channel', value: (row) => row.channel },
  { label: 'Recipients', value: (row) => row.recipient_count },
  { label: 'Sent', value: (row) => row.sent_count },
  { label: 'Failed', value: (row) => row.failed_count },
  { label: 'Scheduled at', value: (row) => row.scheduled_at },
  { label: 'Message', value: (row) => row.message_template },
];
const DELIVERY_COLUMNS = [
  { label: 'Phone', value: (row) => row.phone_number },
  { label: 'Status', value: (row) => row.status },
  { label: 'Error', value: (row) => row.error_message },
  { label: 'Provider reference', value: (row) => row.provider_reference },
  { label: 'Queued at', value: (row) => row.queued_at },
];
const ROLE_COLUMNS = [
  { label: 'Staff member', value: (row) => row.name },
  { label: 'Email', value: (row) => row.email },
  { label: 'M-Float roles', value: (row) => row.roles },
];

const getAllMFloatPages = async (loadPage, filters = {}) => {
  const rows = [];
  let page = 1;
  let pages = 1;
  do {
    const response = await loadPage({ ...filters, page, per_page: 100 });
    rows.push(...(response.data || []));
    const pagination = response.pagination || {};
    pages = pagination.pages || Math.ceil((pagination.total || rows.length) / (pagination.per_page || 100)) || 1;
    page += 1;
  } while (page <= pages);
  return rows;
};

export default function MFloatModule({ currentUser }) {
  const roles = currentUser?.mfloat_roles || [];
  const isAdmin = ['system_admin', 'super_admin'].includes(String(currentUser?.role || '').toLowerCase())
    || currentUser?.is_superuser === true;
  const isSupervisor = isAdmin || roles.includes('supervisor');
  const canDesk = isAdmin || roles.includes('desk_agent');
  const canField = isAdmin || roles.includes('field_agent');
  const hasMFloatAccess = isAdmin || roles.length > 0;
  const [activeTab, setActiveTab] = useState(() => (
    canDesk || isSupervisor ? 'customers' : 'directory'
  ));
  const [agents, setAgents] = useState([]);
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [agentViewerId, setAgentViewerId] = useState(null);
  const [filters, setFilters] = useState({ q: '', location: '', okoa_status: '', pipeline_stage: '', contact_policy: '', last_contacted_from: '' });
  const [interactions, setInteractions] = useState([]);
  const [followUps, setFollowUps] = useState([]);
  const [visits, setVisits] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [paymentInstructions, setPaymentInstructions] = useState(null);
  const [roleUsers, setRoleUsers] = useState([]);
  const [roleEdits, setRoleEdits] = useState({});
  const [assignees, setAssignees] = useState([]);
  const [agentAssignments, setAgentAssignments] = useState([]);
  const [assignmentTarget, setAssignmentTarget] = useState('');
  const [stageTarget, setStageTarget] = useState('');
  const [stageReason, setStageReason] = useState('');
  const [contactReason, setContactReason] = useState('');
  const [renewedConsent, setRenewedConsent] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const [interactionForm, setInteractionForm] = useState({ agent_id: '', interaction_type: 'outbound', channel: 'Phone', outreach_response: '', customer_care_category: '', promised_date: '', promised_time: '', promised_amount: '', callback_date: '', callback_time: '', inquiry: '', objection: '', resolution: '', next_follow_up_at: '' });
  const [prospectForm, setProspectForm] = useState({ agent_number: '', store_number: '', customer_type: 'M-Pesa Agent', business_name: '', business_location: '', owner_name: '', owner_phone: '', operator_name: '', operator_phone: '' });
  const [visitForm, setVisitForm] = useState({ agent_id: '', visited_at: new Date().toISOString().slice(0, 16), location: '', inquiry: '', objection: '', resolution: '', notes: '', pledge_status: 'none', estimated_amount: '', target_outlet: '', follow_up_status: 'pending', next_follow_up_at: '' });
  const [crmCustomers, setCrmCustomers] = useState([]);
  const [crmPagination, setCrmPagination] = useState({ page: 1, pages: 1, total: 0, per_page: 25 });
  const [crmFilters, setCrmFilters] = useState({ q: '', customer_status: '', customer_category: '', location: '', messaging_consent: '', sort: 'id', direction: 'desc', page: 1, per_page: 25 });
  const [tableSearch, setTableSearch] = useState({});
  const [selectedCustomerIds, setSelectedCustomerIds] = useState([]);
  const [crmSegments, setCrmSegments] = useState([]);
  const [crmTemplates, setCrmTemplates] = useState([]);
  const [crmCampaigns, setCrmCampaigns] = useState([]);
  const [segmentForm, setSegmentForm] = useState({ name: '', description: '', customer_status: 'Active', customer_category: '', location: '', messaging_consent: 'true', pipeline_stage: '', tags: '' });
  const [templateForm, setTemplateForm] = useState({ name: '', body: '' });
  const [campaignForm, setCampaignForm] = useState({ name: '', message_template: '', channel: 'SMS', segment_id: '', recipient_ids: '', scheduled_at: '' });
  const [campaignPreview, setCampaignPreview] = useState(null);
  const [campaignDeliveries, setCampaignDeliveries] = useState([]);
  const [deliveryCampaignId, setDeliveryCampaignId] = useState(null);
  const [campaignChoice, setCampaignChoice] = useState('__new');
  const [customerProfile, setCustomerProfile] = useState(null);
  const [customerEditor, setCustomerEditor] = useState(null);
  const [customerCreator, setCustomerCreator] = useState(null);
  const [selectedAgentIds, setSelectedAgentIds] = useState([]);
  const [selectAllFiltered, setSelectAllFiltered] = useState(false);

  const filteredAgents = filterMFloatRows(agents, tableSearch.agents);
  const filteredCustomers = filterMFloatRows(crmCustomers, tableSearch.customers);
  const filteredFollowUps = filterMFloatRows(followUps, tableSearch.followUps);
  const filteredInteractions = filterMFloatRows(interactions, tableSearch.interactions);
  const filteredVisits = filterMFloatRows(visits, tableSearch.visits);
  const filteredSegments = filterMFloatRows(crmSegments, tableSearch.segments);
  const filteredTemplates = filterMFloatRows(crmTemplates, tableSearch.templates);
  const filteredCampaigns = filterMFloatRows(crmCampaigns, tableSearch.campaigns);
  const filteredDeliveries = filterMFloatRows(campaignDeliveries, tableSearch.deliveries);
  const filteredRoleUsers = filterMFloatRows(roleUsers, tableSearch.roles);
  const selectedAgent = agents.find((agent) => String(agent.id) === String(selectedAgentId));
  const agentViewer = agents.find((agent) => String(agent.id) === String(agentViewerId));

  const loadAgents = useCallback(async (activeFilters) => {
    setLoading(true);
    try {
      const response = await getMFloatAgents({ ...activeFilters, per_page: 100 });
      const rows = response.data || [];
      setAgents(rows);
      setSelectedAgentId((current) => rows.some((agent) => String(agent.id) === String(current))
        ? current
        : String(rows[0]?.id || ''));
      setMessage(null);
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadActivity = useCallback(async () => {
    const requests = [];
    if (canDesk || isSupervisor) requests.push(getAllMFloatPages(getMFloatInteractions));
    if (canField || isSupervisor) requests.push(getAllMFloatPages(getMFloatFieldVisits));
    const results = await Promise.allSettled(requests);
    let resultIndex = 0;
    if (canDesk || isSupervisor) {
      const result = results[resultIndex++];
      if (result.status === 'fulfilled') setInteractions(result.value);
    }
    if (canField || isSupervisor) {
      const result = results[resultIndex];
      if (result.status === 'fulfilled') setVisits(result.value);
    }
  }, [canDesk, canField, isSupervisor]);

  const loadFollowUps = useCallback(async () => {
    try {
      const response = await getMFloatFollowUps({ status: 'Pending' });
      setFollowUps(response.data || []);
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  }, []);

  const loadMetrics = useCallback(async () => {
    try {
      const response = await getMFloatMetrics();
      setMetrics(response.data);
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  }, []);

  const loadRoleUsers = useCallback(async () => {
    try {
      const response = await getMFloatRoleUsers();
      const rows = response.data || [];
      setRoleUsers(rows);
      setRoleEdits(Object.fromEntries(rows.map((row) => [row.id, row.roles || []])));
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  }, []);

  const loadAssignees = useCallback(async () => {
    try {
      const response = await getMFloatAssignees();
      setAssignees(response.data || []);
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  }, []);

  const loadAgentAssignments = useCallback(async (agentId) => {
    if (!agentId || !isSupervisor) return;
    try {
      const response = await getMFloatAgentAssignments(agentId);
      setAgentAssignments(response.data || []);
    } catch (error) {
      setAgentAssignments([]);
      setMessage({ type: 'error', text: error.message });
    }
  }, [isSupervisor]);

  useEffect(() => {
    if (!hasMFloatAccess) {
      setLoading(false);
      setMessage({ type: 'error', text: 'M-Float CRM access is not assigned to this account. Ask a system administrator to assign a desk, field, or supervisor role.' });
      return;
    }
    loadAgents({});
    getMFloatPaymentInstructions()
      .then((response) => setPaymentInstructions(response.data))
      .catch((error) => setMessage({ type: 'error', text: error.message }));
    loadActivity();
    loadFollowUps();
    if (isSupervisor) {
      loadMetrics();
      loadAssignees();
    }
    if (isAdmin) loadRoleUsers();
  }, [hasMFloatAccess, isAdmin, isSupervisor, loadActivity, loadAgents, loadMetrics, loadRoleUsers, loadAssignees, loadFollowUps]);

  useEffect(() => {
    if (!hasMFloatAccess) return;
    Promise.all([
      getMFloatCustomers({}),
      getMFloatSegments(),
      getMFloatTemplates(),
      getAllMFloatPages(getMFloatCampaigns),
    ]).then(([customers, segments, templates, campaigns]) => {
      setCrmCustomers(customers.data || []);
      setCrmPagination(customers.pagination || { page: 1, pages: 1, total: 0, per_page: 25 });
      setCrmSegments(segments.data || []);
      setCrmTemplates(templates.data || []);
      setCrmCampaigns(campaigns);
    }).catch((error) => setMessage({ type: 'error', text: error.message }));
  }, [hasMFloatAccess]);

  useEffect(() => {
    setStageTarget('');
    setStageReason('');
    setContactReason('');
    setRenewedConsent(false);
    setAssignmentTarget('');
    setAgentAssignments([]);
    loadAgentAssignments(selectedAgentId);
  }, [loadAgentAssignments, selectedAgentId]);

  const applyFilters = async (event) => {
    event.preventDefault();
    await loadAgents(filters);
  };

  const updateAgent = async (event) => {
    event.preventDefault();
    if (!selectedAgent) return;
    const updates = {};
    if (!selectedAgent.operator_name && selectedAgent.operator_name_edit) {
      updates.operator_name = selectedAgent.operator_name_edit;
    }
    if (!selectedAgent.operator_phone && selectedAgent.operator_phone_edit) {
      updates.operator_phone = selectedAgent.operator_phone_edit;
    }
    if (selectedAgent.business_name_edit !== undefined) updates.business_name = selectedAgent.business_name_edit;
    if (selectedAgent.business_location_edit !== undefined) updates.business_location = selectedAgent.business_location_edit;
    if (selectedAgent.owner_name_edit !== undefined) updates.owner_name = selectedAgent.owner_name_edit;
    if (selectedAgent.owner_phone_edit !== undefined) updates.owner_phone = selectedAgent.owner_phone_edit;
    if (Object.keys(updates).length === 0) {
      setMessage({ type: 'success', text: 'No profile changes to save.' });
      return;
    }
    setSaving(true);
    try {
      await updateMFloatAgent(selectedAgent.id, updates);
      await loadAgents(filters);
      setMessage({ type: 'success', text: 'Agent profile updated.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const savePipelineStage = async (event) => {
    event.preventDefault();
    if (!selectedAgent || !stageTarget || stageTarget === selectedAgent.pipeline_stage) return;
    setSaving(true);
    try {
      await updateMFloatPipelineStage(selectedAgent.id, stageTarget, stageReason);
      setStageTarget('');
      setStageReason('');
      await Promise.all([loadAgents(filters), loadMetrics()]);
      setMessage({ type: 'success', text: 'Agent pipeline stage updated.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const saveContactPolicy = async (policy) => {
    if (!selectedAgent) return;
    setSaving(true);
    try {
      await updateMFloatContactPolicy(selectedAgent.id, policy, contactReason, renewedConsent);
      setContactReason('');
      setRenewedConsent(false);
      await loadAgents(filters);
      setMessage({ type: 'success', text: policy === 'Do Not Contact' ? 'Contact preference recorded.' : 'Outreach consent restored.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const assignSelectedAgent = async (event) => {
    event.preventDefault();
    if (!selectedAgent || !assignmentTarget) return;
    setSaving(true);
    try {
      await assignMFloatAgent(selectedAgent.id, Number(assignmentTarget));
      setAssignmentTarget('');
      await loadAgentAssignments(selectedAgent.id);
      setMessage({ type: 'success', text: 'Agent assigned to the representative queue.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const removeAgentAssignment = async (assignmentId) => {
    if (!selectedAgent) return;
    setSaving(true);
    try {
      await endMFloatAgentAssignment(selectedAgent.id, assignmentId);
      await Promise.all([loadAgentAssignments(selectedAgent.id), loadAgents(filters)]);
      setMessage({ type: 'success', text: 'Agent removed from the representative queue.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const submitProspect = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const response = await createMFloatProspect(prospectForm);
      await loadAgents(filters);
      setSelectedAgentId(String(response.data.id));
      setProspectForm((current) => ({ ...current, agent_number: '', store_number: '', business_name: '', business_location: '', owner_name: '', owner_phone: '', operator_name: '', operator_phone: '' }));
      setMessage({ type: 'success', text: response.data.existing ? 'Existing M-Float client linked to the representative.' : 'New M-Float client prospect added.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const submitInteraction = async (event) => {
    event.preventDefault();
    const agentId = interactionForm.agent_id || selectedAgent?.id;
    if (!agentId) {
      setMessage({ type: 'error', text: 'Select an assigned agent or client before logging the interaction.' });
      return;
    }
    setSaving(true);
    try {
      await createMFloatInteraction({
        ...interactionForm,
        agent_id: Number(agentId),
        next_follow_up_at: interactionForm.next_follow_up_at || null,
      });
      setInteractionForm({ agent_id: '', interaction_type: 'outbound', channel: 'Phone', outreach_response: '', customer_care_category: '', promised_date: '', promised_time: '', promised_amount: '', callback_date: '', callback_time: '', inquiry: '', objection: '', resolution: '', next_follow_up_at: '' });
      await Promise.all([loadActivity(), loadAgents(filters), loadFollowUps()]);
      setMessage({ type: 'success', text: 'Interaction logged.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const completeFollowUp = async (followUpId) => {
    setSaving(true);
    try {
      await updateMFloatFollowUp(followUpId, 'Completed');
      await loadFollowUps();
      setMessage({ type: 'success', text: 'Follow-up marked complete.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const submitVisit = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await createMFloatFieldVisit({
        ...visitForm,
        agent_id: Number(visitForm.agent_id),
        visited_at: visitForm.visited_at || null,
        next_follow_up_at: visitForm.next_follow_up_at || null,
        estimated_amount: visitForm.estimated_amount || null,
      });
      setVisitForm((current) => ({
        ...current,
        inquiry: '', objection: '', resolution: '', notes: '', pledge_status: 'none',
        estimated_amount: '', target_outlet: '', next_follow_up_at: '',
      }));
      await Promise.all([loadActivity(), loadAgents(filters)]);
      if (isSupervisor) await loadMetrics();
      setMessage({ type: 'success', text: 'Field visit recorded.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const saveRoles = async (userId) => {
    setSaving(true);
    try {
      await updateMFloatUserRoles(userId, roleEdits[userId] || []);
      setMessage({ type: 'success', text: 'M-Float access updated.' });
      await loadRoleUsers();
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const reloadCrmCustomers = async (filters = crmFilters) => {
    try {
      const response = await getMFloatCustomers(filters);
      setCrmCustomers(response.data || []);
      setCrmPagination(response.pagination || { page: 1, pages: 1, total: 0, per_page: 25 });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const toggleSelectAllFiltered = async (checked) => {
    setSelectAllFiltered(checked);
    if (!checked) {
      setSelectedCustomerIds([]);
      return;
    }
    try {
      const response = await getMFloatCustomerIds({
        q: crmFilters.q,
        customer_status: crmFilters.customer_status,
        customer_category: crmFilters.customer_category,
        location: crmFilters.location,
        messaging_consent: crmFilters.messaging_consent,
      });
      setSelectedCustomerIds(response.data || []);
    } catch (error) {
      setSelectAllFiltered(false);
      setMessage({ type: 'error', text: error.message });
    }
  };

  const openCustomerCreator = () => {
    setCustomerCreator({
      full_name: '',
      phone_number: '',
      alternative_phone: '',
      email: '',
      customer_category: '',
      customer_status: 'Active',
      messaging_consent: true,
      business_location: '',
      tags: '',
    });
  };

  const saveNewCustomer = async (event) => {
    event.preventDefault();
    if (!customerCreator) return;
    setSaving(true);
    try {
      await createMFloatCustomer({
        ...customerCreator,
        tags: customerCreator.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
      });
      setCustomerCreator(null);
      await reloadCrmCustomers();
      setMessage({ type: 'success', text: 'New customer added.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const bulkDeleteCustomers = async () => {
    if (selectedCustomerIds.length === 0) {
      setMessage({ type: 'error', text: 'Select at least one customer.' });
      return;
    }
    if (!window.confirm(`Delete ${selectedCustomerIds.length} selected customer${selectedCustomerIds.length === 1 ? '' : 's'}? They will be removed from future messaging.`)) return;
    setSaving(true);
    try {
      await Promise.all(selectedCustomerIds.map((customerId) => deleteMFloatCustomer(customerId)));
      setSelectedCustomerIds([]);
      setSelectAllFiltered(false);
      await reloadCrmCustomers();
      setMessage({ type: 'success', text: 'Selected customers deleted.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const sendMessageToCustomers = (customerIds) => {
    if (!customerIds.length) return;
    setCampaignChoice('__new');
    setCampaignForm((current) => ({
      ...current,
      name: '',
      segment_id: '',
      recipient_ids: customerIds.join(', '),
      scheduled_at: '',
    }));
    setCampaignPreview(null);
    setActiveTab('campaigns');
  };

  const viewCustomer = async (customerId) => {
    try {
      const response = await getMFloatCustomer(customerId);
      setCustomerProfile(response.data);
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const openCustomerEditor = (customer) => {
    setCustomerProfile(null);
    setCustomerEditor({
      id: customer.id,
      full_name: customer.full_name,
      alternative_phone: customer.alternative_phone || '',
      email: customer.email || '',
      customer_category: customer.customer_category || '',
      customer_status: customer.customer_status || 'Active',
      messaging_consent: Boolean(customer.messaging_consent),
      business_location: customer.location || '',
      tags: (customer.tags || []).join(', '),
    });
  };

  const deleteCustomer = async (customerId) => {
    if (!window.confirm('Delete this customer record? The record will be deactivated and removed from future messaging.')) return;
    try {
      await deleteMFloatCustomer(customerId);
      setCustomerProfile(null);
      await reloadCrmCustomers();
      setMessage({ type: 'success', text: 'Customer deleted.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const saveCustomerEditor = async (event) => {
    event.preventDefault();
    if (!customerEditor) return;
    try {
      await updateMFloatCustomer(customerEditor.id, {
        owner_name: customerEditor.full_name,
        alternative_phone: customerEditor.alternative_phone,
        email: customerEditor.email,
        customer_category: customerEditor.customer_category,
        customer_status: customerEditor.customer_status,
        messaging_consent: customerEditor.messaging_consent,
        business_location: customerEditor.business_location,
        tags: customerEditor.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
      });
      setCustomerEditor(null);
      await reloadCrmCustomers();
      setMessage({ type: 'success', text: 'Customer details updated.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const saveSegment = async (event) => {
    event.preventDefault();
    try {
      const rules = {
        customer_status: segmentForm.customer_status,
        customer_category: segmentForm.customer_category || null,
        location: segmentForm.location || null,
        messaging_consent: segmentForm.messaging_consent === 'true',
        pipeline_stage: segmentForm.pipeline_stage || null,
        tags: segmentForm.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
      };
      await createMFloatSegment({
        name: segmentForm.name,
        description: segmentForm.description,
        rules,
      });
      setSegmentForm({ name: '', description: '', customer_status: 'Active', customer_category: '', location: '', messaging_consent: 'true', pipeline_stage: '', tags: '' });
      setCrmSegments((await getMFloatSegments()).data || []);
      setMessage({ type: 'success', text: 'Customer segment saved.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const saveTemplate = async (event) => {
    event.preventDefault();
    try {
      await createMFloatTemplate(templateForm);
      setTemplateForm({ name: '', body: '' });
      setCrmTemplates((await getMFloatTemplates()).data || []);
      setMessage({ type: 'success', text: 'Message template saved.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const previewCampaign = async (event) => {
    event?.preventDefault();
    try {
      const campaign = await createMFloatCampaign({
        name: campaignForm.name || 'Draft campaign',
        channel: campaignForm.channel,
        message_template: campaignForm.message_template,
        segment_id: campaignForm.segment_id ? Number(campaignForm.segment_id) : null,
        recipient_ids: campaignForm.recipient_ids
          ? campaignForm.recipient_ids.split(',').map((id) => id.trim()).filter(Boolean)
          : [],
      });
      const preview = await previewMFloatCampaign(campaign.data.id, {
        recipient_ids: campaignForm.recipient_ids
          ? campaignForm.recipient_ids.split(',').map((id) => id.trim()).filter(Boolean)
          : [],
      });
      setCampaignPreview({ campaignId: campaign.data.id, ...preview.data });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const confirmCampaign = async () => {
    if (!campaignPreview?.campaignId) return;
    try {
      await confirmMFloatCampaign(campaignPreview.campaignId, {
        recipient_ids: campaignForm.recipient_ids
          ? campaignForm.recipient_ids.split(',').map((id) => id.trim()).filter(Boolean)
          : [],
        scheduled_at: campaignForm.scheduled_at || null,
      });
      setCampaignPreview(null);
      setCampaignForm({ name: '', message_template: '', channel: 'SMS', segment_id: '', recipient_ids: '', scheduled_at: '' });
      setCampaignChoice('__new');
      setSelectedCustomerIds([]);
      setSelectAllFiltered(false);
      setCrmCampaigns(await getAllMFloatPages(getMFloatCampaigns));
      setMessage({ type: 'success', text: 'Campaign confirmed and queued.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const pauseCampaign = async (campaignId) => {
    try {
      await pauseMFloatCampaign(campaignId);
      setCrmCampaigns(await getAllMFloatPages(getMFloatCampaigns));
      setMessage({ type: 'success', text: 'Campaign paused.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const cancelCampaign = async (campaignId) => {
    try {
      await cancelMFloatCampaign(campaignId, 'Cancelled from M-Float CRM');
      setCrmCampaigns(await getAllMFloatPages(getMFloatCampaigns));
      setMessage({ type: 'success', text: 'Campaign cancelled.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const loadCampaignDeliveries = async (campaignId) => {
    try {
      const rows = await getAllMFloatPages(
        (filters) => getMFloatCampaignDeliveries(campaignId, filters),
      );
      setDeliveryCampaignId(campaignId);
      setCampaignDeliveries(rows);
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const reportImport = (label, response) => {
    const result = response.data || {};
    const details = (result.errors || []).slice(0, 3)
      .map((item) => `Row ${item.row}: ${item.message}`).join(' ');
    setMessage({
      type: result.errors?.length ? 'error' : 'success',
      text: `${label}: ${result.imported || 0} imported, ${result.skipped || 0} duplicates skipped, ${result.errors?.length || 0} rows need attention.${result.note ? ` ${result.note}` : ''}${details ? ` ${details}` : ''}`,
    });
  };

  const importAgentRows = async (rows) => {
    const response = await importMFloatAgents(rows);
    await loadAgents(filters);
    reportImport('Agent import complete', response);
  };

  const importCustomerRows = async (rows) => {
    const response = await importMFloatCustomers(rows);
    setSelectedCustomerIds([]);
    setSelectAllFiltered(false);
    await reloadCrmCustomers({ ...crmFilters, page: 1 });
    reportImport('Customer import complete', response);
  };

  const importSegmentRows = async (rows) => {
    const response = await importMFloatSegments(rows);
    setCrmSegments((await getMFloatSegments()).data || []);
    reportImport('Saved segment import complete', response);
  };

  const importTemplateRows = async (rows) => {
    const response = await importMFloatTemplates(rows);
    setCrmTemplates((await getMFloatTemplates()).data || []);
    reportImport('Message template import complete', response);
  };

  const importCampaignRows = async (rows) => {
    const response = await importMFloatCampaigns(rows);
    setCrmCampaigns(await getAllMFloatPages(getMFloatCampaigns));
    reportImport('Campaign import complete', response);
  };

  const handleTableError = (error) => {
    setMessage({ type: 'error', text: error.message || 'Unable to process the spreadsheet.' });
  };

  const deleteAgentRecord = async (agentId) => {
    if (!window.confirm('Delete this agent record? It will be removed from M-Float messaging and outreach.')) return;
    setSaving(true);
    try {
      await deleteMFloatAgent(agentId);
      setSelectedAgentIds((current) => current.filter((id) => id !== agentId));
      await loadAgents(filters);
      if (String(selectedAgentId) === String(agentId)) setSelectedAgentId('');
      setMessage({ type: 'success', text: 'Agent record deleted.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const bulkDeleteAgentRecords = async () => {
    if (selectedAgentIds.length === 0) {
      setMessage({ type: 'error', text: 'Select at least one agent.' });
      return;
    }
    if (!window.confirm(`Delete ${selectedAgentIds.length} selected agent record${selectedAgentIds.length === 1 ? '' : 's'}?`)) return;
    setSaving(true);
    try {
      await bulkDeleteMFloatAgents(selectedAgentIds);
      setSelectedAgentIds([]);
      await loadAgents(filters);
      setMessage({ type: 'success', text: 'Selected agent records deleted.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const copyPaymentInstructions = async () => {
    if (!paymentInstructions) return;
    const text = [
      paymentInstructions.audience_question,
      paymentInstructions.purchase_instruction,
      `Outlet: ${paymentInstructions.outlet_network}`,
      `Account name: ${paymentInstructions.account_name}`,
      `Account number: ${paymentInstructions.account_number}`,
      `Narration 1: ${paymentInstructions.narration_1}`,
      `Narration 2: ${paymentInstructions.narration_2}`,
      `Narration: ${paymentInstructions.narration_template}`,
      `Contact: ${paymentInstructions.contact_phone}`,
      `Email: ${paymentInstructions.contact_email}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setMessage({ type: 'success', text: 'Payment instructions copied.' });
    } catch {
      setMessage({ type: 'error', text: 'Clipboard access is unavailable in this browser.' });
    }
  };

  const updateSelectedAgent = (field, value) => {
    setAgents((current) => current.map((agent) => (
      agent.id === selectedAgent?.id ? { ...agent, [field]: value } : agent
    )));
  };

  const toggleRole = (userId, role) => {
    setRoleEdits((current) => {
      const selected = current[userId] || [];
      return {
        ...current,
        [userId]: selected.includes(role)
          ? selected.filter((item) => item !== role)
          : [...selected, role],
      };
    });
  };

  const tabs = [
    ['directory', 'Agent directory', true],
    ['customers', 'Customer CRM', canDesk || isSupervisor],
    ['segments', 'Segments', canDesk || isSupervisor],
    ['templates', 'Message templates', canDesk || isSupervisor],
    ['campaigns', 'Bulk campaigns', canDesk || isSupervisor],
    ['interactions', 'Call & support queue', canDesk || isSupervisor],
    ['field-visits', 'Field visits', canField || isSupervisor],
    ['supervisor', 'Team performance', isSupervisor],
    ['access', 'M-Float access', isAdmin],
  ].filter(([, , visible]) => visible);

  if (!hasMFloatAccess) {
    return (
      <main className="leave-main dashboard-page mfloat-module" aria-labelledby="mfloat-title">
        <header className="leave-header">
          <div>
            <p className="leave-kicker">M-FLOAT CRM</p>
            <h1 id="mfloat-title">Agent outreach</h1>
            <p className="leave-muted">Customer care and sales support for M-Pesa agents and sub-agents.</p>
          </div>
        </header>
        <div className="leave-alert error" role="alert">
          M-Float CRM access is not assigned to this account. Ask a system administrator to assign a desk, field, or supervisor role.
        </div>
      </main>
    );
  }

  return (
    <main className="leave-main dashboard-page mfloat-module" aria-labelledby="mfloat-title">
      <header className="leave-header mfloat-header">
        <div>
          <p className="leave-kicker">M-FLOAT CRM</p>
          <h1 id="mfloat-title">Agent outreach</h1>
          <p className="leave-muted">Support and grow M-Pesa agent relationships.</p>
        </div>
        <img className="mfloat-header-logo" src="/M-Float_Logo.png" alt="M-Float" />
      </header>

      {message && <div className={`leave-alert ${message.type}`} role="status">{message.text}</div>}

      <nav className="mfloat-tabs" aria-label="M-Float workspace">
        {tabs.map(([key, label]) => (
          <button
            className={activeTab === key ? 'is-active' : ''}
            key={key}
            onClick={() => setActiveTab(key)}
            type="button"
          >{label}</button>
        ))}
      </nav>

      {activeTab === 'directory' && (
        <>
          {paymentInstructions && <section className="mfloat-customer-guidance" aria-labelledby="mfloat-guidance-title">
            <div className="mfloat-guidance-copy">
              <p className="leave-kicker">CUSTOMER GUIDANCE</p>
              <h2 id="mfloat-guidance-title">{paymentInstructions.audience_question}</h2>
              <p>{paymentInstructions.purchase_instruction}</p>
              <div className="mfloat-payment-details">
                <strong>{paymentInstructions.outlet_network}</strong>
                <span>Account name: {paymentInstructions.account_name}</span>
                <span>Account number: {paymentInstructions.account_number}</span>
                <span>Narration 1: {paymentInstructions.narration_1}</span>
                <span>Narration 2: {paymentInstructions.narration_2}</span>
                <small>Or combine as {paymentInstructions.narration_template}</small>
              </div>
              <button type="button" className="leave-secondary-button" onClick={copyPaymentInstructions}>Copy purchase instructions</button>
            </div>
            <div className="mfloat-guidance-support">
              <h3>Why choose M-Float?</h3>
              <ul>{paymentInstructions.benefits.map((benefit) => <li key={benefit}>{benefit}</li>)}</ul>
              <strong>{paymentInstructions.tagline}</strong>
              <a href={`tel:${paymentInstructions.contact_phone}`}>Call {paymentInstructions.contact_phone}</a>
              <a href={`mailto:${paymentInstructions.contact_email}`}>{paymentInstructions.contact_email}</a>
            </div>
          </section>}
          <section className="leave-section">
            <div className="leave-section-heading"><div><p className="leave-kicker">AGENT DIRECTORY</p><h2>Agents</h2></div><button type="button" className="leave-primary-button" onClick={() => setActiveTab('field-visits')}>+ Add agent</button></div>
            {selectedAgentIds.length > 0 && (
              <div className="mfloat-bulk-actions">
                <strong>{selectedAgentIds.length} selected</strong>
                <button type="button" className="leave-secondary-button mfloat-danger-button" onClick={bulkDeleteAgentRecords} disabled={saving}>Delete</button>
              </div>
            )}
            <form className="mfloat-filters" onSubmit={applyFilters}>
              <label>Search agents<input value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Agent, store, business or contact" /></label>
              <label>Location<input value={filters.location} onChange={(event) => setFilters({ ...filters, location: event.target.value })} placeholder="Town or territory" /></label>
              <label>Okoa Float status<select value={filters.okoa_status} onChange={(event) => setFilters({ ...filters, okoa_status: event.target.value })}><option value="">All statuses</option>{['Registered', 'Not registered', 'Unknown'].map((status) => <option key={status}>{status}</option>)}</select></label>
              <label>Pipeline stage<select value={filters.pipeline_stage} onChange={(event) => setFilters({ ...filters, pipeline_stage: event.target.value })}><option value="">All stages</option>{PIPELINE_STAGES.map((stage) => <option key={stage}>{stage}</option>)}</select></label>
              <label>Contact policy<select value={filters.contact_policy} onChange={(event) => setFilters({ ...filters, contact_policy: event.target.value })}><option value="">All contacts</option><option>Allowed</option><option>Do Not Contact</option></select></label>
              <label>Contacted since<input type="date" value={filters.last_contacted_from} onChange={(event) => setFilters({ ...filters, last_contacted_from: event.target.value })} /></label>
              <button className="leave-primary-button" type="submit" disabled={loading}>Search</button>
            </form>
            <MFloatTableTools
              tableName="Agents"
              rows={agents}
              columns={AGENT_COLUMNS}
              searchValue={tableSearch.agents || ''}
              onSearch={(value) => setTableSearch((current) => ({ ...current, agents: value }))}
              getExportRows={() => getAllMFloatPages(getMFloatAgents, filters)}
              importConfig={(canField || isSupervisor) ? {
                templateColumns: [
                  { label: 'agent_number', key: 'agent_number' },
                  { label: 'store_number', key: 'store_number' },
                  { label: 'customer_type', key: 'customer_type' },
                  { label: 'business_name', key: 'business_name' },
                  { label: 'business_location', key: 'business_location' },
                  { label: 'owner_name', key: 'owner_name' },
                  { label: 'owner_phone', key: 'owner_phone' },
                  { label: 'operator_name', key: 'operator_name' },
                  { label: 'operator_phone', key: 'operator_phone' },
                ],
                templateRow: {
                  agent_number: '',
                  store_number: '',
                  customer_type: 'M-Pesa Agent',
                  business_name: '',
                  business_location: '',
                  owner_name: '',
                  owner_phone: '',
                  operator_name: '',
                  operator_phone: '',
                },
              } : null}
              onImportRows={importAgentRows}
              onError={handleTableError}
            />
            {loading ? <p className="leave-empty">Loading agents…</p> : filteredAgents.length === 0 ? <p className="leave-empty">No agents match these filters.</p> : (
              <div className="leave-table-wrap">
                <table className="leave-table mfloat-agent-table">
                  <thead><tr><th><input type="checkbox" aria-label="Select all visible agents" checked={filteredAgents.length > 0 && filteredAgents.every((agent) => selectedAgentIds.includes(agent.id))} onChange={(event) => setSelectedAgentIds((current) => event.target.checked ? [...new Set([...current, ...filteredAgents.map((agent) => agent.id)])] : current.filter((id) => !filteredAgents.some((agent) => agent.id === id)))} /></th><th>Agent name</th><th>Agent number</th><th>Store number</th><th>Owner’s name</th><th>Contact</th><th>Business location</th><th>Actions</th></tr></thead>
                  <tbody>{filteredAgents.map((agent) => (
                    <tr className={String(agent.id) === String(selectedAgentId) ? 'mfloat-selected-row' : ''} key={agent.id}>
                      <td><input type="checkbox" checked={selectedAgentIds.includes(agent.id)} onChange={(event) => setSelectedAgentIds((current) => event.target.checked ? [...current, agent.id] : current.filter((id) => id !== agent.id))} /></td>
                      <td><button className="mfloat-agent-select" type="button" onClick={() => setAgentViewerId(agent.id)}>{agent.owner_name || agent.business_name || 'Not recorded'}</button></td>
                      <td>{agent.agent_number}</td>
                      <td>{agent.store_number}</td>
                      <td>{agent.owner_name || 'Not recorded'}</td>
                      <td>{agent.client_phone || agent.owner_phone || agent.operator_phone || 'Not recorded'}</td>
                      <td>{agent.business_location || 'Not recorded'}</td>
                      <td><div className="mfloat-row-actions">
                        <button type="button" className="mfloat-action-button" onClick={() => setAgentViewerId(agent.id)}>View</button>
                        <button type="button" className="mfloat-action-button" onClick={() => {
                          setSelectedAgentId(String(agent.id));
                          setAgentViewerId(null);
                          setTimeout(() => document.querySelector('.mfloat-detail-grid')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
                        }}>Edit</button>
                        <button type="button" className="mfloat-action-button" onClick={() => deleteAgentRecord(agent.id)}>Delete</button>
                      </div></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          {selectedAgent && (
            <div className="mfloat-detail-grid">
              <section className="leave-section">
                <div className="leave-section-heading"><div><p className="leave-kicker">AGENT PROFILE</p><h2>{selectedAgent.business_name || selectedAgent.agent_number}</h2><p className="leave-muted">Agent {selectedAgent.agent_number} · Store {selectedAgent.store_number}</p></div></div>
                <form className="mfloat-profile-form" onSubmit={updateAgent}>
                  <label>Business name<input value={selectedAgent.business_name_edit ?? selectedAgent.business_name ?? ''} disabled={!canField && !isSupervisor} onChange={(event) => updateSelectedAgent('business_name_edit', event.target.value)} placeholder="Not recorded" /></label>
                  <label>Business location<input value={selectedAgent.business_location_edit ?? selectedAgent.business_location ?? ''} disabled={!canField && !isSupervisor} onChange={(event) => updateSelectedAgent('business_location_edit', event.target.value)} placeholder="Not recorded" /></label>
                  <label>Owner name<input value={selectedAgent.owner_name_edit ?? selectedAgent.owner_name ?? ''} disabled={!canField && !isSupervisor} onChange={(event) => updateSelectedAgent('owner_name_edit', event.target.value)} placeholder="Not recorded" /></label>
                  <label>Owner phone<input value={selectedAgent.owner_phone_edit ?? selectedAgent.owner_phone ?? ''} disabled={!canField && !isSupervisor} onChange={(event) => updateSelectedAgent('owner_phone_edit', event.target.value)} placeholder="Not recorded" /></label>
                  <label>Operator name<input value={selectedAgent.operator_name_edit ?? selectedAgent.operator_name ?? ''} disabled={!canField && !isSupervisor} onChange={(event) => updateSelectedAgent('operator_name_edit', event.target.value)} placeholder="Not recorded" /></label>
                  <label>Operator phone<input value={selectedAgent.operator_phone_edit ?? selectedAgent.operator_phone ?? ''} disabled={!canField && !isSupervisor} onChange={(event) => updateSelectedAgent('operator_phone_edit', event.target.value)} placeholder="Not recorded" /></label>
                  <div className="mfloat-readonly-status"><span>Okoa Float registration</span><strong>{selectedAgent.okoa_status}</strong><small>Registration status is supplied by the core agent system.</small></div>
                  <div className="mfloat-readonly-status"><span>Outreach stage</span><strong>{selectedAgent.pipeline_stage}</strong><small>A pledge does not confirm registration or purchase.</small></div>
                  <button className="leave-primary-button" disabled={saving || (!canField && !isSupervisor)} type="submit">Save profile</button>
                </form>
                <form className="mfloat-form mfloat-state-form" onSubmit={saveContactPolicy}>
                  <h3>Contact preference</h3>
                  <p>Current setting: <strong>{selectedAgent.contact_policy}</strong></p>
                  <label>Reason<input value={contactReason} onChange={(event) => setContactReason(event.target.value)} required /></label>
                  {selectedAgent.contact_policy === 'Do Not Contact' ? (
                    isSupervisor && <>
                      <label className="mfloat-inline-check"><input type="checkbox" checked={renewedConsent} onChange={(event) => setRenewedConsent(event.target.checked)} /> Agent has explicitly renewed consent</label>
                      <button className="leave-secondary-button" type="button" disabled={saving || !renewedConsent} onClick={() => saveContactPolicy('Allowed')}>Restore outreach</button>
                    </>
                  ) : <button className="leave-secondary-button" type="button" disabled={saving || !contactReason.trim()} onClick={() => saveContactPolicy('Do Not Contact')}>Record do not contact</button>}
                </form>
                {isSupervisor && <form className="mfloat-form mfloat-state-form" onSubmit={savePipelineStage}>
                  <h3>Pipeline stage</h3>
                  <label>Stage<select value={stageTarget || selectedAgent.pipeline_stage} onChange={(event) => setStageTarget(event.target.value)}>{[selectedAgent.pipeline_stage, ...(STAGE_TRANSITIONS[selectedAgent.pipeline_stage] || [])].filter((stage, index, stages) => stages.indexOf(stage) === index).map((stage) => <option key={stage}>{stage}</option>)}</select></label>
                  <label>Reason<input value={stageReason} onChange={(event) => setStageReason(event.target.value)} required={stageTarget === 'Inactive'} /></label>
                  <button className="leave-secondary-button" type="submit" disabled={saving || !stageTarget || stageTarget === selectedAgent.pipeline_stage}>Save stage</button>
                </form>}
              </section>

              {(canDesk || isSupervisor) && <section className="leave-section">
                <div className="leave-section-heading"><div><p className="leave-kicker">DESK OUTREACH</p><h2>Log interaction</h2></div></div>
                <form className="mfloat-form" onSubmit={submitInteraction}>
                  <div className="mfloat-form-row"><label>Direction<select value={interactionForm.interaction_type} onChange={(event) => setInteractionForm({ ...interactionForm, interaction_type: event.target.value })}><option value="outbound">Outbound</option><option value="inbound">Inbound</option></select></label><label>Channel<select value={interactionForm.channel} onChange={(event) => setInteractionForm({ ...interactionForm, channel: event.target.value })}><option>Phone</option><option>WhatsApp</option></select></label></div>
                  <label>Telesales response<select value={interactionForm.outreach_response} onChange={(event) => setInteractionForm({ ...interactionForm, outreach_response: event.target.value })}><option value="">Select response</option><option value="new">New / Existing</option><option value="interested">Interested</option><option value="not_interested">Not interested</option><option value="promised">Will purchase later</option><option value="appointment">Appointment</option><option value="unreachable">Unreachable</option><option value="wrong_number">Wrong number</option></select></label>
                  <label>Customer Care category<select value={interactionForm.customer_care_category} onChange={(event) => setInteractionForm({ ...interactionForm, customer_care_category: event.target.value })}><option value="">Select category</option><option value="general_inquiries">General inquiries</option><option value="product_information">Product information</option><option value="how_to_purchase_mfloat">How to purchase M-Float</option></select></label>
                  <label>Inquiry<textarea value={interactionForm.inquiry} onChange={(event) => setInteractionForm({ ...interactionForm, inquiry: event.target.value })} /></label>
                  <label>Objection<textarea value={interactionForm.objection} onChange={(event) => setInteractionForm({ ...interactionForm, objection: event.target.value })} /></label>
                  <label>Resolution provided<textarea value={interactionForm.resolution} onChange={(event) => setInteractionForm({ ...interactionForm, resolution: event.target.value })} /></label>
                  <label>Next follow-up<input type="datetime-local" value={interactionForm.next_follow_up_at} onChange={(event) => setInteractionForm({ ...interactionForm, next_follow_up_at: event.target.value })} /></label>
                  <button className="leave-primary-button" type="submit" disabled={saving}>Save interaction</button>
                </form>
              </section>}
              {isSupervisor && <section className="leave-section">
                <div className="leave-section-heading"><div><p className="leave-kicker">QUEUE OWNERSHIP</p><h2>Assigned representatives</h2></div></div>
                <form className="mfloat-form" onSubmit={assignSelectedAgent}>
                  <label>Representative<select value={assignmentTarget} onChange={(event) => setAssignmentTarget(event.target.value)} required><option value="">Choose a desk or field representative</option>{assignees.map((assignee) => <option key={assignee.id} value={assignee.id}>{assignee.name}</option>)}</select></label>
                  <button className="leave-secondary-button" type="submit" disabled={saving || !assignmentTarget}>Assign to queue</button>
                </form>
                {agentAssignments.length === 0 ? <p className="leave-empty">No representatives assigned.</p> : <ul className="mfloat-assignment-list">{agentAssignments.map((assignment) => <li key={assignment.id}><span>{assignment.name}</span><button className="leave-secondary-button" type="button" disabled={saving} onClick={() => removeAgentAssignment(assignment.id)}>Remove</button></li>)}</ul>}
              </section>}
            </div>
          )}
        </>
      )}

      {activeTab === 'customers' && (
        <section className="leave-section mfloat-crm-section">
          <div className="leave-section-heading"><div><p className="leave-kicker">CUSTOMER DATABASE</p><h2>Customers</h2></div><div className="mfloat-crm-heading-actions"><span className="section-meta">{crmPagination.total} customers</span><button type="button" className="leave-primary-button" onClick={openCustomerCreator}>+ Add customer</button></div></div>
          <form className="mfloat-crm-toolbar" onSubmit={(event) => { event.preventDefault(); setSelectAllFiltered(false); setSelectedCustomerIds([]); reloadCrmCustomers({ ...crmFilters, page: 1 }); }}>
            <label>Search<input value={crmFilters.q} onChange={(event) => setCrmFilters({ ...crmFilters, q: event.target.value })} placeholder="Name, phone, email or customer ID" /></label>
            <label>Status<select value={crmFilters.customer_status} onChange={(event) => setCrmFilters({ ...crmFilters, customer_status: event.target.value })}><option value="">All statuses</option><option>Active</option><option>Inactive</option></select></label>
            <label>Consent<select value={crmFilters.messaging_consent} onChange={(event) => setCrmFilters({ ...crmFilters, messaging_consent: event.target.value })}><option value="">All consent</option><option value="true">Consented</option><option value="false">No consent</option></select></label>
            <label>Location<input value={crmFilters.location} onChange={(event) => setCrmFilters({ ...crmFilters, location: event.target.value })} /></label>
            <button className="leave-primary-button" type="submit">Search</button>
          </form>
          <MFloatTableTools
            tableName="Customers"
            rows={crmCustomers}
            columns={CUSTOMER_COLUMNS}
            searchValue={tableSearch.customers || ''}
            onSearch={(value) => setTableSearch((current) => ({ ...current, customers: value }))}
            getExportRows={() => getAllMFloatPages(getMFloatCustomers, crmFilters)}
            importConfig={{
              templateColumns: [
                { label: 'full_name', key: 'full_name' },
                { label: 'phone_number', key: 'phone_number' },
                { label: 'alternative_phone', key: 'alternative_phone' },
                { label: 'email', key: 'email' },
                { label: 'customer_category', key: 'customer_category' },
                { label: 'business_location', key: 'business_location' },
                { label: 'customer_status', key: 'customer_status' },
                { label: 'messaging_consent', key: 'messaging_consent' },
                { label: 'tags', key: 'tags' },
              ],
              templateRow: {
                full_name: '',
                phone_number: '',
                alternative_phone: '',
                email: '',
                customer_category: '',
                business_location: '',
                customer_status: 'Active',
                messaging_consent: 'true',
                tags: '',
              },
            }}
            onImportRows={importCustomerRows}
            onError={handleTableError}
            extraActions={(
              <button
                type="button"
                className="leave-primary-button"
                onClick={() => sendMessageToCustomers(selectedCustomerIds)}
                disabled={!selectedCustomerIds.length || saving}
              >
                Send message
              </button>
            )}
          />
          {selectedCustomerIds.length > 0 && (
            <div className="mfloat-bulk-actions">
              <strong>{selectedCustomerIds.length} selected</strong>
              <button type="button" className="leave-secondary-button mfloat-danger-button" onClick={bulkDeleteCustomers} disabled={saving}>Delete</button>
            </div>
          )}
          <div className="leave-table-wrap mfloat-crm-table-wrap">
            <table className="leave-table mfloat-crm-table">
              <thead><tr><th><input type="checkbox" aria-label="Select all customers across every filtered page" checked={selectAllFiltered} onChange={(event) => toggleSelectAllFiltered(event.target.checked)} /></th><th>Customer ID</th><th>Customer</th><th>Contact</th><th>Business location</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>{filteredCustomers.map((customer) => (
                <tr key={customer.id}>
                  <td><input type="checkbox" checked={selectedCustomerIds.includes(customer.id)} onChange={(event) => {
                    setSelectAllFiltered(false);
                    setSelectedCustomerIds((current) => event.target.checked
                      ? [...current, customer.id]
                      : current.filter((id) => id !== customer.id));
                  }} /></td>
                  <td>{customer.customer_id}</td>
                  <td><strong>{customer.full_name}</strong><small>{customer.business_name || customer.customer_category || 'M-Pesa customer'}</small></td>
                  <td>{customer.phone_number || 'Not recorded'}</td>
                  <td>{customer.location || 'Not recorded'}</td>
                  <td><span className="mfloat-status">{customer.customer_status}</span></td>
                  <td>
                    <div className="mfloat-row-actions">
                      <button type="button" className="mfloat-action-button" onClick={() => viewCustomer(customer.id)}>View</button>
                      <button type="button" className="mfloat-action-button" onClick={() => sendMessageToCustomers([customer.id])} disabled={saving}>Send message</button>
                      <button type="button" className="mfloat-action-button" onClick={() => openCustomerEditor(customer)}>Edit</button>
                      <button type="button" className="mfloat-action-button" onClick={() => deleteCustomer(customer.id)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {filteredCustomers.length === 0 && <p className="leave-empty">No customers match these filters.</p>}
          <div className="mfloat-pagination">
            <button type="button" className="leave-secondary-button" disabled={crmPagination.page <= 1} onClick={() => reloadCrmCustomers({ ...crmFilters, page: crmPagination.page - 1 })}>Previous</button>
            <span>Page {crmPagination.page} of {crmPagination.pages || 1}</span>
            <button type="button" className="leave-secondary-button" disabled={crmPagination.page >= crmPagination.pages} onClick={() => reloadCrmCustomers({ ...crmFilters, page: crmPagination.page + 1 })}>Next</button>
          </div>
        </section>
      )}

      {activeTab === 'segments' && (
        <div className="mfloat-crm-grid">
          <section className="leave-section"><div className="leave-section-heading"><div><p className="leave-kicker">AUDIENCE BUILDER</p><h2>New segment</h2></div></div>
            <form className="mfloat-form" onSubmit={saveSegment}>
              <label>Segment name<input value={segmentForm.name} onChange={(event) => setSegmentForm({ ...segmentForm, name: event.target.value })} required /></label>
              <label>Description<input value={segmentForm.description} onChange={(event) => setSegmentForm({ ...segmentForm, description: event.target.value })} /></label>
              <div className="mfloat-form-row"><label>Status<select value={segmentForm.customer_status} onChange={(event) => setSegmentForm({ ...segmentForm, customer_status: event.target.value })}><option>Active</option><option>Inactive</option></select></label><label>Messaging consent<select value={segmentForm.messaging_consent} onChange={(event) => setSegmentForm({ ...segmentForm, messaging_consent: event.target.value })}><option value="true">Consented</option><option value="false">No consent</option></select></label></div>
              <div className="mfloat-form-row"><label>Category<input value={segmentForm.customer_category} onChange={(event) => setSegmentForm({ ...segmentForm, customer_category: event.target.value })} /></label><label>Location<input value={segmentForm.location} onChange={(event) => setSegmentForm({ ...segmentForm, location: event.target.value })} /></label></div>
              <label>Pipeline stage<select value={segmentForm.pipeline_stage} onChange={(event) => setSegmentForm({ ...segmentForm, pipeline_stage: event.target.value })}><option value="">Any stage</option>{PIPELINE_STAGES.map((stage) => <option key={stage}>{stage}</option>)}</select></label>
              <label>Tags (comma separated)<input value={segmentForm.tags} onChange={(event) => setSegmentForm({ ...segmentForm, tags: event.target.value })} /></label>
              <button className="leave-primary-button" type="submit">Save segment</button>
            </form>
          </section>
          <section className="leave-section"><div className="leave-section-heading"><div><p className="leave-kicker">SAVED SEGMENTS</p><h2>Reusable audiences</h2></div></div>
            <MFloatTableTools
              tableName="Saved segments"
              rows={crmSegments}
              columns={SEGMENT_COLUMNS}
              searchValue={tableSearch.segments || ''}
              onSearch={(value) => setTableSearch((current) => ({ ...current, segments: value }))}
              onImportRows={importSegmentRows}
              onError={handleTableError}
              importConfig={{
                templateColumns: [
                  { label: 'name', key: 'name' },
                  { label: 'description', key: 'description' },
                  { label: 'customer_status', key: 'customer_status' },
                  { label: 'customer_category', key: 'customer_category' },
                  { label: 'location', key: 'location' },
                  { label: 'pipeline_stage', key: 'pipeline_stage' },
                  { label: 'messaging_consent', key: 'messaging_consent' },
                  { label: 'tags', key: 'tags' },
                ],
                templateRow: {
                  name: '',
                  description: '',
                  customer_status: 'Active',
                  customer_category: '',
                  location: '',
                  pipeline_stage: '',
                  messaging_consent: 'true',
                  tags: '',
                },
              }}
            />
            {filteredSegments.length === 0 ? <p className="leave-empty">{crmSegments.length ? 'No saved segments match this filter.' : 'No saved segments.'}</p> : <div className="mfloat-card-list">{filteredSegments.map((segment) => <article key={segment.id}><div><strong>{segment.name}</strong><span>{segment.recipient_count} eligible recipients</span></div><button type="button" className="leave-secondary-button" onClick={async () => { await deleteMFloatSegment(segment.id); setCrmSegments((await getMFloatSegments()).data || []); }}>Delete</button></article>)}</div>}
          </section>
        </div>
      )}

      {activeTab === 'templates' && (
        <div className="mfloat-crm-grid">
          <section className="leave-section"><div className="leave-section-heading"><div><p className="leave-kicker">SMS TEMPLATE</p><h2>New message template</h2></div></div>
            <form className="mfloat-form" onSubmit={saveTemplate}>
              <label>Template name<input value={templateForm.name} onChange={(event) => setTemplateForm({ ...templateForm, name: event.target.value })} required /></label>
              <label>Message<textarea value={templateForm.body} onChange={(event) => setTemplateForm({ ...templateForm, body: event.target.value })} required /></label>
              <small className="leave-helper">Placeholders: {'{{customer_name}}'}, {'{{customer_id}}'}, {'{{customer_phone}}'}</small>
              <button className="leave-primary-button" type="submit">Save template</button>
            </form>
          </section>
          <section className="leave-section"><div className="leave-section-heading"><div><p className="leave-kicker">REUSABLE TEMPLATES</p><h2>Saved templates</h2></div></div>
            <MFloatTableTools
              tableName="Saved templates"
              rows={crmTemplates}
              columns={TEMPLATE_COLUMNS}
              searchValue={tableSearch.templates || ''}
              onSearch={(value) => setTableSearch((current) => ({ ...current, templates: value }))}
              onImportRows={importTemplateRows}
              onError={handleTableError}
              importConfig={{
                templateColumns: [
                  { label: 'name', key: 'name' },
                  { label: 'channel', key: 'channel' },
                  { label: 'body', key: 'body' },
                ],
                templateRow: { name: '', channel: 'SMS', body: '' },
              }}
            />
            {filteredTemplates.length === 0 ? <p className="leave-empty">{crmTemplates.length ? 'No templates match this filter.' : 'No templates saved.'}</p> : <div className="mfloat-card-list">{filteredTemplates.map((template) => <article key={template.id}><div><strong>{template.name}</strong><p>{template.body}</p></div><button type="button" className="leave-secondary-button" onClick={async () => { await deleteMFloatTemplate(template.id); setCrmTemplates((await getMFloatTemplates()).data || []); }}>Delete</button></article>)}</div>}
          </section>
        </div>
      )}

      {activeTab === 'campaigns' && (
        <div className="mfloat-crm-grid mfloat-campaign-layout">
          <section className="leave-section"><div className="leave-section-heading"><div><p className="leave-kicker">BULK MESSAGING</p><h2>Create campaign</h2></div></div>
            <form className="mfloat-form" onSubmit={previewCampaign}>
              <label>Campaign name
                <select
                  value={campaignChoice}
                  onChange={(event) => {
                    const value = event.target.value;
                    setCampaignChoice(value);
                    if (value === '__new') {
                      setCampaignForm((current) => ({ ...current, name: '' }));
                      return;
                    }
                    const selected = crmCampaigns.find((campaign) => String(campaign.id) === value);
                    if (selected) {
                      setCampaignForm((current) => ({
                        ...current,
                        name: selected.name,
                        message_template: selected.message_template || current.message_template,
                        channel: selected.channel || 'SMS',
                        segment_id: selected.segment_id ? String(selected.segment_id) : '',
                      }));
                    }
                  }}
                >
                  <option value="__new">Create new campaign</option>
                  {crmCampaigns.map((campaign) => (
                    <option value={campaign.id} key={campaign.id}>{campaign.name}</option>
                  ))}
                </select>
              </label>
              {campaignChoice === '__new' && (
                <label>New campaign name<input value={campaignForm.name} onChange={(event) => setCampaignForm({ ...campaignForm, name: event.target.value })} required /></label>
              )}
              <label>Channel<select value={campaignForm.channel} onChange={(event) => setCampaignForm({ ...campaignForm, channel: event.target.value })}><option>SMS</option></select></label>
              <label>Saved template<select value="" onChange={(event) => setCampaignForm({ ...campaignForm, message_template: crmTemplates.find((template) => String(template.id) === event.target.value)?.body || campaignForm.message_template })}><option value="">Choose template</option>{crmTemplates.map((template) => <option value={template.id} key={template.id}>{template.name}</option>)}</select></label>
              <label>Message<textarea value={campaignForm.message_template} onChange={(event) => setCampaignForm({ ...campaignForm, message_template: event.target.value })} required /></label>
              <label>Saved segment (saved customer filters)<select value={campaignForm.segment_id} onChange={(event) => setCampaignForm({ ...campaignForm, segment_id: event.target.value, recipient_ids: '' })}><option value="">No saved segment</option>{crmSegments.map((segment) => <option value={segment.id} key={segment.id}>{segment.name}</option>)}</select></label>
              <small className="leave-helper">A saved segment stores reusable filters such as customer status, location, consent, category, tags, or pipeline stage. Selecting one replaces the specific customer IDs.</small>
              <label>Specific customer IDs<input value={campaignForm.recipient_ids} onChange={(event) => setCampaignForm({ ...campaignForm, recipient_ids: event.target.value, segment_id: '' })} placeholder="Comma-separated internal customer IDs" /></label>
              <label>Schedule delivery<input type="datetime-local" value={campaignForm.scheduled_at} onChange={(event) => setCampaignForm({ ...campaignForm, scheduled_at: event.target.value })} /></label>
              <button className="leave-primary-button" type="submit">Preview and select recipients</button>
            </form>
            {campaignPreview && <div className="mfloat-campaign-preview"><h3>Recipient preview</h3><strong>{campaignPreview.recipient_count} recipients · {campaignPreview.estimated_sms_segments} SMS segments</strong>{campaignPreview.previews.map((preview) => <p key={preview.customer_id}><b>{preview.name}</b>: {preview.message}</p>)}<button type="button" className="leave-primary-button" onClick={confirmCampaign}>{campaignForm.scheduled_at ? 'Schedule campaign' : 'Send now'}</button></div>}
          </section>
          <section className="leave-section"><div className="leave-section-heading"><div><p className="leave-kicker">CAMPAIGN STATUS</p><h2>Campaigns</h2></div></div>
            <MFloatTableTools
              tableName="Campaigns"
              rows={crmCampaigns}
              columns={CAMPAIGN_COLUMNS}
              searchValue={tableSearch.campaigns || ''}
              onSearch={(value) => setTableSearch((current) => ({ ...current, campaigns: value }))}
              getExportRows={() => getAllMFloatPages(getMFloatCampaigns)}
              onImportRows={importCampaignRows}
              onError={handleTableError}
              importConfig={{
                templateColumns: [
                  { label: 'name', key: 'name' },
                  { label: 'channel', key: 'channel' },
                  { label: 'message_template', key: 'message_template' },
                  { label: 'segment_id', key: 'segment_id' },
                ],
                templateRow: { name: '', channel: 'SMS', message_template: '', segment_id: '' },
              }}
            />
            {filteredCampaigns.length === 0 ? <p className="leave-empty">{crmCampaigns.length ? 'No campaigns match this filter.' : 'No campaigns created.'}</p> : <div className="mfloat-card-list">{filteredCampaigns.map((campaign) => <article key={campaign.id}><div><strong>{campaign.name}</strong><span>{campaign.status} · {campaign.recipient_count} recipients · {campaign.sent_count} sent · {campaign.failed_count} failed</span></div><div className="mfloat-campaign-actions">{['SCHEDULED', 'QUEUED', 'PROCESSING'].includes(campaign.status) && <button type="button" className="leave-secondary-button" onClick={() => pauseCampaign(campaign.id)}>Pause</button>} {!['COMPLETED', 'FAILED', 'PARTIALLY_COMPLETED', 'CANCELLED'].includes(campaign.status) && <button type="button" className="leave-secondary-button" onClick={() => cancelCampaign(campaign.id)}>Cancel</button>}<button type="button" className="leave-secondary-button" onClick={() => loadCampaignDeliveries(campaign.id)}>Deliveries</button></div></article>)}</div>}
            {campaignDeliveries.length > 0 && <>
              <div className="leave-section-heading mfloat-history-heading"><div><p className="leave-kicker">DELIVERY REPORT</p><h3>Campaign deliveries</h3></div></div>
              <MFloatTableTools
                tableName="Campaign deliveries"
                rows={campaignDeliveries}
                columns={DELIVERY_COLUMNS}
                searchValue={tableSearch.deliveries || ''}
                onSearch={(value) => setTableSearch((current) => ({ ...current, deliveries: value }))}
                getExportRows={() => deliveryCampaignId
                  ? getAllMFloatPages((filters) => getMFloatCampaignDeliveries(deliveryCampaignId, filters))
                  : Promise.resolve(campaignDeliveries)}
                onError={handleTableError}
              />
              <div className="mfloat-delivery-list">{filteredDeliveries.map((delivery) => <div key={delivery.id}><strong>{delivery.phone_number}</strong><span>{delivery.status}</span><small>{delivery.error_message || delivery.provider_reference || 'No provider detail'}</small></div>)}</div>
            </>}
          </section>
        </div>
      )}

      {activeTab === 'interactions' && <section className="leave-section">
        <div className="leave-section-heading"><div><p className="leave-kicker">CALL &amp; SUPPORT QUEUE</p><h2>Log call or support interaction</h2></div><span className="section-meta">{interactions.length} records</span></div>
        <form className="mfloat-form mfloat-queue-form" onSubmit={submitInteraction}>
          <div className="mfloat-form-row">
            <label>Agent / Store<select value={interactionForm.agent_id} onChange={(event) => setInteractionForm({ ...interactionForm, agent_id: event.target.value })} required><option value="">Select assigned agent</option>{agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.agent_number} · Store {agent.store_number} · {agent.business_name || 'Business not recorded'}</option>)}</select></label>
            <label>Direction<select value={interactionForm.interaction_type} onChange={(event) => setInteractionForm({ ...interactionForm, interaction_type: event.target.value })}><option value="outbound">Outbound</option><option value="inbound">Inbound</option></select></label>
          </div>
          <div className="mfloat-form-row">
            <label>Channel<select value={interactionForm.channel} onChange={(event) => setInteractionForm({ ...interactionForm, channel: event.target.value })}><option>Phone</option><option>WhatsApp</option></select></label>
            <label>Telesales response<select value={interactionForm.outreach_response} onChange={(event) => setInteractionForm({ ...interactionForm, outreach_response: event.target.value })}><option value="">Select response</option><option value="new">New / Existing</option><option value="interested">Interested</option><option value="not_interested">Not interested</option><option value="promised">Will purchase later</option><option value="appointment">Appointment</option><option value="unreachable">Unreachable</option><option value="wrong_number">Wrong number</option></select></label>
          </div>
          <label>Customer Care category<select value={interactionForm.customer_care_category} onChange={(event) => setInteractionForm({ ...interactionForm, customer_care_category: event.target.value })}><option value="">Select category</option><option value="general_inquiries">General inquiries</option><option value="product_information">Product information</option><option value="how_to_purchase_mfloat">How to purchase M-Float</option></select></label>
          {interactionForm.outreach_response === 'promised' && <div className="mfloat-form-row"><label>Purchase promise date<input type="date" required value={interactionForm.promised_date} onChange={(event) => setInteractionForm({ ...interactionForm, promised_date: event.target.value })} /></label><label>Purchase promise time<input type="time" required value={interactionForm.promised_time} onChange={(event) => setInteractionForm({ ...interactionForm, promised_time: event.target.value })} /></label><label>Promised float amount<input type="number" min="0" step="0.01" value={interactionForm.promised_amount} onChange={(event) => setInteractionForm({ ...interactionForm, promised_amount: event.target.value })} /></label></div>}
          {interactionForm.outreach_response === 'appointment' && <div className="mfloat-form-row"><label>Callback date<input type="date" required value={interactionForm.callback_date} onChange={(event) => setInteractionForm({ ...interactionForm, callback_date: event.target.value })} /></label><label>Callback time<input type="time" required value={interactionForm.callback_time} onChange={(event) => setInteractionForm({ ...interactionForm, callback_time: event.target.value })} /></label></div>}
          <label>Inquiry<textarea value={interactionForm.inquiry} onChange={(event) => setInteractionForm({ ...interactionForm, inquiry: event.target.value })} /></label>
          <div className="mfloat-form-row">
            <label>Objection<textarea value={interactionForm.objection} onChange={(event) => setInteractionForm({ ...interactionForm, objection: event.target.value })} /></label>
            <label>Resolution provided<textarea value={interactionForm.resolution} onChange={(event) => setInteractionForm({ ...interactionForm, resolution: event.target.value })} /></label>
          </div>
          <label>Next follow-up<input type="datetime-local" value={interactionForm.next_follow_up_at} onChange={(event) => setInteractionForm({ ...interactionForm, next_follow_up_at: event.target.value })} /></label>
          <button className="leave-primary-button" type="submit" disabled={saving || !interactionForm.agent_id}>Save interaction</button>
        </form>
        <div className="leave-section-heading mfloat-history-heading"><div><p className="leave-kicker">SCHEDULED FOLLOW-UPS</p><h2>Follow-up queue</h2></div></div>
        <MFloatTableTools
          tableName="Follow-ups"
          rows={followUps}
          columns={FOLLOW_UP_COLUMNS}
          searchValue={tableSearch.followUps || ''}
          onSearch={(value) => setTableSearch((current) => ({ ...current, followUps: value }))}
          getExportRows={async () => (await getMFloatFollowUps({ status: 'Pending' })).data || []}
          onError={handleTableError}
        />
        {filteredFollowUps.length === 0 ? <p className="leave-empty">{followUps.length ? 'No follow-ups match this filter.' : 'No pending follow-ups.'}</p> : <div className="sales-visit-table-wrap"><table className="leave-table"><thead><tr><th>Due</th><th>Type</th><th>Agent / Store</th><th>Representative</th><th>Status</th><th>Action</th></tr></thead><tbody>{filteredFollowUps.map((item) => <tr key={item.id}><td>{formatDate(item.due_at)}</td><td>{item.follow_up_type}</td><td>{item.agent_number} · Store {item.store_number}</td><td>{item.representative_name}</td><td>{item.status}</td><td><button type="button" className="leave-text-button" disabled={saving} onClick={() => completeFollowUp(item.id)}>Mark complete</button></td></tr>)}</tbody></table></div>}
        <div className="leave-section-heading mfloat-history-heading"><div><p className="leave-kicker">RECENT ACTIVITY</p><h2>Recent interactions</h2></div></div>
        <MFloatTableTools
          tableName="Interactions"
          rows={interactions}
          columns={INTERACTION_COLUMNS}
          searchValue={tableSearch.interactions || ''}
          onSearch={(value) => setTableSearch((current) => ({ ...current, interactions: value }))}
          getExportRows={() => getAllMFloatPages(getMFloatInteractions)}
          onError={handleTableError}
        />
        {filteredInteractions.length === 0 ? <p className="leave-empty">{interactions.length ? 'No interactions match this filter.' : 'No interactions recorded yet.'}</p> : <div className="mfloat-activity-list">{filteredInteractions.map((interaction) => <article className="mfloat-activity-item" key={interaction.id}><div><strong>{interaction.agent_number} · Store {interaction.store_number}</strong><span>{interaction.interaction_type} · {interaction.channel} · {interaction.staff_name}</span></div><time>{formatDate(interaction.created_at)}</time><p><strong>Response:</strong> {interaction.outreach_response ? interaction.outreach_response.replaceAll('_', ' ') : 'Not recorded'}</p>{interaction.customer_care_category && <p><strong>Care category:</strong> {interaction.customer_care_category.replaceAll('_', ' ')}</p>}<p>{interaction.inquiry || interaction.objection || 'No inquiry or objection recorded.'}</p>{interaction.resolution && <p><strong>Resolution:</strong> {interaction.resolution}</p>}{interaction.promised_date && <small>Purchase promise: {interaction.promised_date} {interaction.promised_time || ''}{interaction.promised_amount ? ` · KES ${interaction.promised_amount}` : ''}</small>}{interaction.callback_date && <small>Callback: {interaction.callback_date} {interaction.callback_time || ''}</small>}{interaction.next_follow_up_at && <small>Follow up: {formatDate(interaction.next_follow_up_at)}</small>}</article>)}</div>}
      </section>}

      {activeTab === 'field-visits' && <div className="mfloat-detail-grid">
        {canField && <section className="leave-section">
          <div className="leave-section-heading"><div><p className="leave-kicker">NEW OR EXISTING CLIENT</p><h2>Add M-Float client</h2></div></div>
          <form className="mfloat-form" onSubmit={submitProspect}>
            <div className="mfloat-form-row"><label>Agent Number<input value={prospectForm.agent_number} onChange={(event) => setProspectForm({ ...prospectForm, agent_number: event.target.value })} required /></label><label>Store Number<input value={prospectForm.store_number} onChange={(event) => setProspectForm({ ...prospectForm, store_number: event.target.value })} required /></label></div>
            <label>Customer type<select value={prospectForm.customer_type} onChange={(event) => setProspectForm({ ...prospectForm, customer_type: event.target.value })}><option>M-Pesa Agent</option><option>M-Pesa Sub-Agent</option></select></label>
            <label>Business name<input value={prospectForm.business_name} onChange={(event) => setProspectForm({ ...prospectForm, business_name: event.target.value })} /></label>
            <label>Business location<input value={prospectForm.business_location} onChange={(event) => setProspectForm({ ...prospectForm, business_location: event.target.value })} /></label>
            <div className="mfloat-form-row"><label>Owner name<input value={prospectForm.owner_name} onChange={(event) => setProspectForm({ ...prospectForm, owner_name: event.target.value })} /></label><label>Owner phone<input value={prospectForm.owner_phone} onChange={(event) => setProspectForm({ ...prospectForm, owner_phone: event.target.value })} /></label></div>
            <div className="mfloat-form-row"><label>Operator name<input value={prospectForm.operator_name} onChange={(event) => setProspectForm({ ...prospectForm, operator_name: event.target.value })} /></label><label>Operator phone<input value={prospectForm.operator_phone} onChange={(event) => setProspectForm({ ...prospectForm, operator_phone: event.target.value })} /></label></div>
            <button className="leave-primary-button" type="submit" disabled={saving}>Add client</button>
          </form>
        </section>}
        <section className="leave-section">
          <div className="leave-section-heading"><div><p className="leave-kicker">FIELD SALES</p><h2>Record shop visit</h2></div></div>
          <form className="mfloat-form" onSubmit={submitVisit}>
            <label>Agent / Store<select value={visitForm.agent_id} onChange={(event) => setVisitForm({ ...visitForm, agent_id: event.target.value })} required><option value="">Select agent</option>{agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.agent_number} · Store {agent.store_number} · {agent.business_name || 'Business not recorded'}</option>)}</select></label>
            <div className="mfloat-form-row"><label>Visit date and time<input type="datetime-local" value={visitForm.visited_at} onChange={(event) => setVisitForm({ ...visitForm, visited_at: event.target.value })} required /></label><label>Shop / territory<input value={visitForm.location} onChange={(event) => setVisitForm({ ...visitForm, location: event.target.value })} /></label></div>
            <label>Questions raised<textarea value={visitForm.inquiry} onChange={(event) => setVisitForm({ ...visitForm, inquiry: event.target.value })} /></label>
            <label>Objections<textarea value={visitForm.objection} onChange={(event) => setVisitForm({ ...visitForm, objection: event.target.value })} /></label>
            <label>Answers / resolution<textarea value={visitForm.resolution} onChange={(event) => setVisitForm({ ...visitForm, resolution: event.target.value })} /></label>
            <label>Visit notes<textarea value={visitForm.notes} onChange={(event) => setVisitForm({ ...visitForm, notes: event.target.value })} /></label>
            <div className="mfloat-form-row"><label>Purchase commitment<select value={visitForm.pledge_status} onChange={(event) => setVisitForm({ ...visitForm, pledge_status: event.target.value })}><option value="none">No pledge</option><option value="pledged">Ready to buy now</option><option value="pledged_later">Willing to buy later</option><option value="declined">Unwilling / not interested</option>{isSupervisor && <option value="self_reported_converted">Self-reported conversion</option>}</select></label><label>Estimated amount<input type="number" min="0" step="0.01" value={visitForm.estimated_amount} onChange={(event) => setVisitForm({ ...visitForm, estimated_amount: event.target.value })} /></label></div>
            <label>Target Co-Op Kwa Jirani outlet<input value={visitForm.target_outlet} onChange={(event) => setVisitForm({ ...visitForm, target_outlet: event.target.value })} /></label>
            <div className="mfloat-form-row"><label>Follow-up status<select value={visitForm.follow_up_status} onChange={(event) => setVisitForm({ ...visitForm, follow_up_status: event.target.value })}><option value="pending">Pending</option><option value="scheduled">Scheduled</option><option value="completed">Completed</option><option value="not_required">Not required</option></select></label><label>Follow-up date<input type="datetime-local" value={visitForm.next_follow_up_at} onChange={(event) => setVisitForm({ ...visitForm, next_follow_up_at: event.target.value })} /></label></div>
            <button className="leave-primary-button" type="submit" disabled={saving || !visitForm.agent_id}>Save visit</button>
          </form>
        </section>
        <section className="leave-section">
          <div className="leave-section-heading"><div><p className="leave-kicker">VISIT HISTORY</p><h2>Recent field activity</h2></div></div>
          <MFloatTableTools
            tableName="Field visits"
            rows={visits}
            columns={FIELD_VISIT_COLUMNS}
            searchValue={tableSearch.visits || ''}
            onSearch={(value) => setTableSearch((current) => ({ ...current, visits: value }))}
            getExportRows={() => getAllMFloatPages(getMFloatFieldVisits)}
            onError={handleTableError}
          />
          {filteredVisits.length === 0 ? <p className="leave-empty">{visits.length ? 'No visits match this filter.' : 'No visits recorded yet.'}</p> : <div className="mfloat-activity-list">{filteredVisits.map((visit) => <article className="mfloat-activity-item" key={visit.id}><div><strong>{visit.agent_number} · Store {visit.store_number}</strong><span>{visit.field_agent_name} · {visit.location || visit.target_outlet || 'Location not recorded'}</span></div><time>{formatDate(visit.visited_at)}</time><p>{visit.interaction.resolution || visit.interaction.inquiry || visit.notes || 'Visit recorded.'}</p><small>{visit.pledge_status.replaceAll('_', ' ')}{visit.estimated_amount ? ` · Estimated ${visit.estimated_amount}` : ''}</small></article>)}</div>}
        </section>
      </div>}

      {activeTab === 'supervisor' && <section className="leave-section">
        <div className="leave-section-heading"><div><p className="leave-kicker">TEAM PERFORMANCE</p><h2>Outreach funnel</h2></div></div>
        {!metrics ? <p className="leave-empty">Loading team performance…</p> : <>
          <div className="mfloat-kpi-grid"><div><span>Interactions</span><strong>{metrics.interactions}</strong></div><div><span>Field visits</span><strong>{metrics.field_visits}</strong></div><div><span>Pledges</span><strong>{metrics.pledges}</strong></div><div><span>Self-reported conversions</span><strong>{metrics.self_reported_conversions}</strong></div></div>
          <div className="mfloat-funnel-list">{Object.entries(metrics.outreach_status_counts || {}).map(([status, count]) => <div key={status}><span>{status}</span><strong>{count}</strong></div>)}</div>
          <p className="leave-helper">Conversions are self-reported in this CRM. Purchase confirmation remains with the external system.</p>
        </>}
      </section>}

      {customerCreator && (
        <div className="mfloat-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCustomerCreator(null); }}>
          <section className="mfloat-customer-modal" role="dialog" aria-modal="true" aria-labelledby="mfloat-customer-create-title">
            <div className="mfloat-modal-heading">
              <div><p className="leave-kicker">NEW CUSTOMER</p><h2 id="mfloat-customer-create-title">Add customer</h2></div>
              <button type="button" className="mfloat-modal-close" onClick={() => setCustomerCreator(null)} aria-label="Close customer form">×</button>
            </div>
            <form className="mfloat-form mfloat-customer-edit-form" onSubmit={saveNewCustomer}>
              <label>Customer name<input value={customerCreator.full_name} onChange={(event) => setCustomerCreator({ ...customerCreator, full_name: event.target.value })} required /></label>
              <div className="mfloat-form-row">
                <label>Phone number<input type="tel" value={customerCreator.phone_number} onChange={(event) => setCustomerCreator({ ...customerCreator, phone_number: event.target.value })} placeholder="0712 345 678" required /></label>
                <label>Alternative phone<input type="tel" value={customerCreator.alternative_phone} onChange={(event) => setCustomerCreator({ ...customerCreator, alternative_phone: event.target.value })} /></label>
              </div>
              <div className="mfloat-form-row">
                <label>Email<input type="email" value={customerCreator.email} onChange={(event) => setCustomerCreator({ ...customerCreator, email: event.target.value })} /></label>
                <label>Category<input value={customerCreator.customer_category} onChange={(event) => setCustomerCreator({ ...customerCreator, customer_category: event.target.value })} placeholder="M-Pesa Agent or Sub-Agent" /></label>
              </div>
              <label>Location<input value={customerCreator.business_location} onChange={(event) => setCustomerCreator({ ...customerCreator, business_location: event.target.value })} /></label>
              <div className="mfloat-form-row">
                <label>Status<select value={customerCreator.customer_status} onChange={(event) => setCustomerCreator({ ...customerCreator, customer_status: event.target.value })}><option>Active</option><option>Inactive</option></select></label>
                <label>Messaging consent<select value={customerCreator.messaging_consent ? 'true' : 'false'} onChange={(event) => setCustomerCreator({ ...customerCreator, messaging_consent: event.target.value === 'true' })}><option value="true">Consented</option><option value="false">No consent</option></select></label>
              </div>
              <label>Tags (comma separated)<input value={customerCreator.tags} onChange={(event) => setCustomerCreator({ ...customerCreator, tags: event.target.value })} /></label>
              <div className="mfloat-modal-actions">
                <button type="button" className="leave-secondary-button" onClick={() => setCustomerCreator(null)}>Cancel</button>
                <button type="submit" className="leave-primary-button" disabled={saving}>Add customer</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {activeTab === 'access' && isAdmin && <section className="leave-section">
        <div className="leave-section-heading"><div><p className="leave-kicker">ACCESS CONTROL</p><h2>M-Float staff roles</h2></div></div>
        <MFloatTableTools
          tableName="Staff roles"
          rows={roleUsers}
          columns={ROLE_COLUMNS}
          searchValue={tableSearch.roles || ''}
          onSearch={(value) => setTableSearch((current) => ({ ...current, roles: value }))}
          onError={handleTableError}
        />
        <div className="leave-table-wrap"><table className="leave-table"><thead><tr><th>Staff member</th><th>Desk / Customer Care</th><th>Field Sales</th><th>Supervisor</th><th /></tr></thead><tbody>
          {filteredRoleUsers.map((roleUser) => <tr key={roleUser.id}><td>{roleUser.name}<small>{roleUser.email}</small></td>{M_FLOAT_ROLES.map(([role, label]) => <td key={role}><label className="mfloat-role-check"><input type="checkbox" aria-label={`${label} for ${roleUser.name}`} checked={(roleEdits[roleUser.id] || []).includes(role)} onChange={() => toggleRole(roleUser.id, role)} /></label></td>)}<td><button className="leave-secondary-button" type="button" disabled={saving} onClick={() => saveRoles(roleUser.id)}>Save</button></td></tr>)}
        </tbody></table></div>
      </section>}

      {agentViewer && (
        <div className="mfloat-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setAgentViewerId(null); }}>
          <section className="mfloat-customer-modal" role="dialog" aria-modal="true" aria-labelledby="mfloat-agent-profile-title">
            <div className="mfloat-modal-heading">
              <div><p className="leave-kicker">AGENT PROFILE</p><h2 id="mfloat-agent-profile-title">{agentViewer.owner_name || agentViewer.business_name || agentViewer.agent_number}</h2></div>
              <button type="button" className="mfloat-modal-close" onClick={() => setAgentViewerId(null)} aria-label="Close agent profile">×</button>
            </div>
            <div className="mfloat-profile-details">
              <div><span>Agent name</span><strong>{agentViewer.owner_name || agentViewer.operator_name || agentViewer.business_name || 'Not recorded'}</strong></div>
              <div><span>Agent number</span><strong>{agentViewer.agent_number}</strong></div>
              <div><span>Store number</span><strong>{agentViewer.store_number}</strong></div>
              <div><span>Owner’s name</span><strong>{agentViewer.owner_name || 'Not recorded'}</strong></div>
              <div><span>Owner contact</span><strong>{agentViewer.owner_phone || 'Not recorded'}</strong></div>
              <div><span>Operator contact</span><strong>{agentViewer.operator_phone || 'Not recorded'}</strong></div>
              <div><span>Business</span><strong>{agentViewer.business_name || 'Not recorded'}</strong></div>
              <div><span>Business location</span><strong>{agentViewer.business_location || 'Not recorded'}</strong></div>
              <div><span>Customer type</span><strong>{agentViewer.customer_type || 'M-Pesa client'}</strong></div>
              <div><span>Source</span><strong>{agentViewer.source_department || 'M-Float Field'}</strong></div>
              <div><span>Okoa Float status</span><strong>{agentViewer.okoa_status}</strong></div>
              <div><span>Pipeline</span><strong>{agentViewer.pipeline_stage}</strong></div>
              <div><span>Last contacted</span><strong>{formatDate(agentViewer.last_contacted_at)}</strong></div>
              <div><span>Latest response</span><strong>{agentViewer.last_response ? agentViewer.last_response.replaceAll('_', ' ') : 'No response yet'}</strong></div>
              <div><span>Next follow-up</span><strong>{agentViewer.next_follow_up_at ? formatDate(agentViewer.next_follow_up_at) : 'Not scheduled'}</strong></div>
            </div>
            <div className="mfloat-modal-actions">
              <button type="button" className="leave-secondary-button" onClick={() => {
                setSelectedAgentId(String(agentViewer.id));
                setAgentViewerId(null);
                setTimeout(() => document.querySelector('.mfloat-detail-grid')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
              }}>Edit</button>
              <button type="button" className="leave-secondary-button mfloat-danger-button" onClick={() => deleteAgentRecord(agentViewer.id)}>Delete</button>
            </div>
            <div className="mfloat-profile-history">
              <h3>Response history</h3>
              {interactions.filter((item) => String(item.agent_id) === String(agentViewer.id)).length === 0
                ? <p className="leave-empty">No responses or contact history.</p>
                : interactions.filter((item) => String(item.agent_id) === String(agentViewer.id)).map((item) => (
                  <article key={item.id}>
                    <strong>{item.channel} · {item.interaction_type}</strong>
                    <span>{formatDate(item.created_at)}</span>
                    <p>{item.outreach_response ? `Response: ${item.outreach_response.replaceAll('_', ' ')}` : 'Response not recorded'}{item.inquiry ? `\nInquiry: ${item.inquiry}` : ''}{item.resolution ? `\nResolution: ${item.resolution}` : ''}</p>
                  </article>
                ))}
            </div>
          </section>
        </div>
      )}

      {customerProfile && (
        <div className="mfloat-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCustomerProfile(null); }}>
          <section className="mfloat-customer-modal" role="dialog" aria-modal="true" aria-labelledby="mfloat-customer-profile-title">
            <div className="mfloat-modal-heading">
              <div><p className="leave-kicker">CUSTOMER PROFILE</p><h2 id="mfloat-customer-profile-title">{customerProfile.full_name}</h2></div>
              <button type="button" className="mfloat-modal-close" onClick={() => setCustomerProfile(null)} aria-label="Close customer profile">×</button>
            </div>
            <div className="mfloat-profile-details">
              <div><span>Customer ID</span><strong>{customerProfile.customer_id}</strong></div>
              <div><span>Phone</span><strong>{customerProfile.phone_number || 'Not recorded'}</strong></div>
              <div><span>Email</span><strong>{customerProfile.email || 'Not recorded'}</strong></div>
              <div><span>Location</span><strong>{customerProfile.location || 'Not recorded'}</strong></div>
              <div><span>Status</span><strong>{customerProfile.customer_status}</strong></div>
              <div><span>Messaging consent</span><strong>{customerProfile.messaging_consent ? 'Consented' : 'No consent'}</strong></div>
            </div>
            <div className="mfloat-modal-actions">
              <button type="button" className="leave-secondary-button" onClick={() => openCustomerEditor(customerProfile)}>Edit customer</button>
              <button type="button" className="leave-secondary-button" onClick={() => deleteCustomer(customerProfile.id)}>Delete</button>
            </div>
            <div className="mfloat-profile-history">
              <h3>Communication history</h3>
              {(customerProfile.communication_history || []).length === 0
                ? <p className="leave-empty">No communication history.</p>
                : customerProfile.communication_history.map((item) => (
                  <article key={item.id}>
                    <strong>{item.channel} · {item.interaction_type}</strong>
                    <span>{formatDate(item.created_at)}</span>
                    <p>{item.resolution || item.inquiry || item.response || 'No details recorded.'}</p>
                  </article>
                ))}
            </div>
          </section>
        </div>
      )}

      {customerEditor && (
        <div className="mfloat-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCustomerEditor(null); }}>
          <section className="mfloat-customer-modal" role="dialog" aria-modal="true" aria-labelledby="mfloat-customer-edit-title">
            <div className="mfloat-modal-heading">
              <div><p className="leave-kicker">EDIT CUSTOMER</p><h2 id="mfloat-customer-edit-title">{customerEditor.full_name}</h2></div>
              <button type="button" className="mfloat-modal-close" onClick={() => setCustomerEditor(null)} aria-label="Close customer editor">×</button>
            </div>
            <form className="mfloat-form mfloat-customer-edit-form" onSubmit={saveCustomerEditor}>
              <label>Customer name<input value={customerEditor.full_name} onChange={(event) => setCustomerEditor({ ...customerEditor, full_name: event.target.value })} required /></label>
              <div className="mfloat-form-row">
                <label>Alternative phone<input value={customerEditor.alternative_phone} onChange={(event) => setCustomerEditor({ ...customerEditor, alternative_phone: event.target.value })} /></label>
                <label>Email<input type="email" value={customerEditor.email} onChange={(event) => setCustomerEditor({ ...customerEditor, email: event.target.value })} /></label>
              </div>
              <div className="mfloat-form-row">
                <label>Category<input value={customerEditor.customer_category} onChange={(event) => setCustomerEditor({ ...customerEditor, customer_category: event.target.value })} /></label>
                <label>Location<input value={customerEditor.business_location} onChange={(event) => setCustomerEditor({ ...customerEditor, business_location: event.target.value })} /></label>
              </div>
              <div className="mfloat-form-row">
                <label>Status<select value={customerEditor.customer_status} onChange={(event) => setCustomerEditor({ ...customerEditor, customer_status: event.target.value })}><option>Active</option><option>Inactive</option></select></label>
                <label>Messaging consent<select value={customerEditor.messaging_consent ? 'true' : 'false'} onChange={(event) => setCustomerEditor({ ...customerEditor, messaging_consent: event.target.value === 'true' })}><option value="true">Consented</option><option value="false">No consent</option></select></label>
              </div>
              <label>Tags (comma separated)<input value={customerEditor.tags} onChange={(event) => setCustomerEditor({ ...customerEditor, tags: event.target.value })} /></label>
              <div className="mfloat-modal-actions">
                <button type="button" className="leave-secondary-button" onClick={() => setCustomerEditor(null)}>Cancel</button>
                <button type="submit" className="leave-primary-button" disabled={saving}>Save customer</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}