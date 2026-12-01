import React, { useCallback, useEffect, useState } from 'react';
import { apiUrl } from '../../services/apiConfig';
import { getAuthToken, refreshAuthToken } from '../../services/authStorage';

const RESPONSES = [
  ['new', 'New'],
  ['interested', 'Interested'],
  ['not_interested', 'Not Interested'],
  ['ready_to_register', 'Ready to Register'],
  ['appointment', 'Appointment'],
  ['registered', 'Registered'],
  ['unreachable', 'Unreachable'],
  ['wrong_number', 'Wrong Number'],
];
const OUTCOME_GROUPS = [
  ['POSITIVE_INTERESTED', 'Positive / Interested', [
    ['agreed_signed_up_immediately', 'Agreed / signed up immediately', 'interested'],
    ['requested_follow_up_visit', 'Requested follow-up visit / physical appointment / field agent visit', 'interested'],
    ['requested_whatsapp_brochures', 'Requested brochures / details via WhatsApp', 'interested'],
    ['promised_to_consult_partners', 'Promised to consult business partners', 'interested'],
    ['asked_time_to_think_callback', 'Asked for time to think and promised callback', 'interested'],
    ['already_onboarded_by_another_rep', 'Existing customer already onboarded by another representative', 'registered'],
  ]],
  ['REACHABILITY_ISSUES', 'Reachability Issues', [
    ['unreachable_phone_off', 'Unreachable (phone off / out of coverage)', 'unreachable'],
    ['no_answer_rang_out', 'No answer (rang out)', 'unreachable'],
    ['straight_to_voicemail', 'Straight to voicemail', 'unreachable'],
    ['busy_engaged', 'Busy / engaged on every attempt', 'unreachable'],
    ['network_call_drop', 'Network / call drop mid-pitch', 'unreachable'],
    ['invalid_disconnected_number', 'Invalid or disconnected number', 'wrong_number'],
    ['wrong_number_changed', 'Wrong number (changed number)', 'wrong_number'],
  ]],
  ['TIMING_AVAILABILITY', 'Timing & Availability', [
    ['callback_later_customer_queue', 'Callback later (attending long customer queue)', 'appointment'],
    ['callback_tomorrow_reconciliation', 'Callback tomorrow (end-of-day float reconciliation)', 'appointment'],
    ['callback_evening_serving_clients', 'Callback in evening (busy serving clients)', 'appointment'],
    ['on_leave_shop_temporarily_closed', 'On leave / shop temporarily closed', 'appointment'],
  ]],
  ['BUSINESS_QUALIFICATION_BARRIERS', 'Business & Qualification Barriers', [
    ['out_of_business_permanently_closed', 'Out of business / permanently closed', 'not_interested'],
    ['business_too_slow', 'Business too slow for new products', 'not_interested'],
    ['winding_down_operations', 'Winding down operations', 'not_interested'],
    ['cannot_afford_onboarding', 'Cannot afford onboarding fees / float requirements', 'not_interested'],
    ['lacks_licensing_documentation', 'Lacks required licensing / documentation', 'not_interested'],
  ]],
  ['COMPETITOR_POLICY_AUTHORITY', 'Competitor & Policy / Authority', [
    ['using_competitor_satisfied', 'Using competing service and satisfied', 'not_interested'],
    ['not_decision_maker', 'Not decision-maker (referred to shop owner)', 'interested'],
    ['attendant_forbidden_promotions', 'Attendant forbidden from taking promotional calls', 'not_interested'],
  ]],
  ['NEGATIVE_HOSTILE_REJECTION', 'Negative, Hostile & Rejection', [
    ['flatly_declined', 'Flatly declined (no reason)', 'not_interested'],
    ['hung_up', 'Hung up immediately / mid-sentence', 'not_interested'],
    ['furious_no_contact', 'Furious - told us not to contact again', 'not_interested'],
    ['requested_do_not_call', 'Requested Do-Not-Call list', 'not_interested'],
    ['skeptical_scam', 'Skeptical / accused us of a scam', 'not_interested'],
    ['complained_past_service', 'Complained about past bad customer service', 'not_interested'],
    ['hostile_demanded_source', 'Hostile - demanded source of contact', 'not_interested'],
    ['requested_official_email', 'Requested official email proposal first', 'interested'],
    ['language_barrier_swahili', 'Language barrier - requested callback in Swahili', 'appointment'],
  ]],
];
const OUTCOME_BY_VALUE = Object.fromEntries(OUTCOME_GROUPS.flatMap(([, , outcomes]) => (
  outcomes.map(([value, label, response]) => [value, { label, response }])
)));
const FOLLOW_UP_REQUIRED_OUTCOMES = new Set([
  'asked_time_to_think_callback',
  'callback_later_customer_queue',
  'callback_tomorrow_reconciliation',
  'callback_evening_serving_clients',
  'language_barrier_swahili',
]);
const REGISTRATION_DOCUMENTS = [
  ['director_id', 'Director ID copy'],
  ['business_permit', 'Business permit'],
  ['tax_certificate', 'Tax certificate'],
  ['till_store_number', 'Till / Store number verified'],
];
const LEAD_EDIT_FIELDS = [
  ['business_name', 'Business name', false, 160],
  ['head_office_location', 'Head office location', false, 240],
  ['business_location', 'Business location', false, 240],
  ['director_name', "Director's name", false, 160],
  ['phone_number', 'Phone number', true, 40],
  ['mpesa_agent_name', 'M-Pesa agent name', false, 160],
  ['mpesa_agent_number', 'M-Pesa agent number', false, 80],
  ['mpesa_store_number', 'M-Pesa store number', false, 80],
];
const EMPTY_DRAFT = {
  response: 'new',
  outcome_detail: '',
  reason_for_decline: '',
  appointment_datetime: '',
  next_followup_at: '',
  notes: '',
  registration_documents: {},
  reason_for_incompleteness: '',
};
const DEFAULT_SALES_SMS_TEMPLATE = "{{business_name}}, don't lose customers due to float shortage! "
  + "Okoa Float offers additional float from KSh 5,000 up to KSh 20 MILLION "
  + "at 0.2% daily. Dial *898# to register and keep your business running. "
  + "Contact {{representative_name}} on {{representative_phone}}.\n| Okoa Float";

async function request(path, options = {}, fallbackMessage = 'Unable to load telesales records.') {
  const send = () => fetch(apiUrl(path), {
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(getAuthToken() ? { Authorization: ['Bearer', getAuthToken()].join(' ') } : {}),
      ...(options.headers || {}),
    },
  });
  let response = await send();
  if (response.status === 401 && await refreshAuthToken()) response = await send();
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(
      payload.error?.message
        || payload.msg
        || payload.message
        || `${fallbackMessage} (${path}, HTTP ${response.status})`,
    );
    error.payload = payload;
    throw error;
  }
  return payload.data;
}

function downloadCsv(filename, contents) {
  downloadBlob(filename, new Blob([contents], { type: 'text/csv;charset=utf-8;' }));
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function responseLabel(response) {
  if (response === 'new_or_existing') return 'New';
  return RESPONSES.find(([value]) => value === response)?.[1] || response || 'No call logged';
}

function dateToIso(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function isLeadEligible(lead) {
  const registrationStatus = lead.registration_status
    || (lead.registration?.status === 'COMPLETE' ? 'REGISTERED' : 'NOT_REGISTERED');
  return (lead.approval_status || 'APPROVED') === 'APPROVED'
    && (lead.operational_status || 'OPERATIONAL') === 'OPERATIONAL'
    && registrationStatus === 'NOT_REGISTERED'
    && !lead.is_archived
    && !lead.is_do_not_contact;
}

export default function SalesLeadWorkspace({ canManage = false }) {
  const [leads, setLeads] = useState([]);
  const [assignees, setAssignees] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [followUps, setFollowUps] = useState([]);
  const [approvalQueue, setApprovalQueue] = useState([]);
  const [capabilities, setCapabilities] = useState({});
  const [selectedRepIds, setSelectedRepIds] = useState([]);
  const [agentDraft, setAgentDraft] = useState({
    business_name: '',
    agent_name: '',
    agent_number: '',
    store_number: '',
    head_office_location: '',
    directors_name: '',
    phone_number: '',
  });
  const [drafts, setDrafts] = useState({});
  const [file, setFile] = useState(null);
  const [uploadError, setUploadError] = useState('');
  const [distributeOnUpload, setDistributeOnUpload] = useState(false);
  const [templateFormat, setTemplateFormat] = useState('xlsx');
  const [selectedLeadIds, setSelectedLeadIds] = useState([]);
  const [smsComposerOpen, setSmsComposerOpen] = useState(false);
  const [smsRecipientIds, setSmsRecipientIds] = useState([]);
  const [smsMessage, setSmsMessage] = useState(DEFAULT_SALES_SMS_TEMPLATE);
  const [smsScheduledAt, setSmsScheduledAt] = useState('');
  const [smsSubmitting, setSmsSubmitting] = useState(false);
  const [smsError, setSmsError] = useState('');
  const [smsFeedback, setSmsFeedback] = useState('');
  const [smsCampaigns, setSmsCampaigns] = useState([]);
  const [smsDeliveries, setSmsDeliveries] = useState([]);
  const [activeSmsCampaignId, setActiveSmsCampaignId] = useState(null);
  const [assignmentRepId, setAssignmentRepId] = useState('');
  const [assignmentReason, setAssignmentReason] = useState('');
  const [columnFilters, setColumnFilters] = useState({
    business: '',
    location: '',
    phone: '',
    response: '',
    representative: '',
    registration: '',
  });
  const [editingLead, setEditingLead] = useState(null);
  const [editDraft, setEditDraft] = useState(null);
  const [viewingLead, setViewingLead] = useState(null);
  const [queueView, setQueueView] = useState('active');
  const [escalationDrafts, setEscalationDrafts] = useState({});
  const [filters, setFilters] = useState({
    from: '', to: '', employee_id: '', status: '', location: '', outcome: '',
  });
  const [periodPreset, setPeriodPreset] = useState('all');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [uploadFeedback, setUploadFeedback] = useState('');
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    try {
      const reportQuery = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
      const reportSuffix = reportQuery.toString() ? `?${reportQuery}` : '';
      const queueQuery = new URLSearchParams();
      ['from', 'to', 'status', 'location', 'outcome'].forEach((key) => {
        if (filters[key]) queueQuery.set(key, filters[key]);
      });
      if (canManage && filters.employee_id) {
        queueQuery.set('employee_id', filters.employee_id);
      }
      const queueSuffix = queueQuery.toString() ? `?${queueQuery}` : '';
      const [leadRows, staff, summary, tasks, permissions, pending] = await Promise.all([
        request(`/api/sales/leads${queueSuffix}`),
        canManage ? request('/api/sales/leads/assignees') : Promise.resolve([]),
        request(`/api/sales/leads/analytics${reportSuffix}`),
        request('/api/sales/leads/follow-ups'),
        request('/api/sales/leads/capabilities'),
        canManage ? request('/api/sales/leads/approval-queue') : Promise.resolve([]),
      ]);
      setLeads(Array.isArray(leadRows) ? leadRows : []);
      setSelectedLeadIds((current) => current.filter(
        (id) => (leadRows || []).some((lead) => lead.id === id),
      ));
      setAssignees(Array.isArray(staff) ? staff : []);
      setAnalytics(summary);
      setFollowUps(Array.isArray(tasks) ? tasks : []);
      setCapabilities(permissions || {});
      setApprovalQueue(Array.isArray(pending) ? pending : []);
      setDrafts(Object.fromEntries((leadRows || []).map((lead) => [lead.id, {
        ...EMPTY_DRAFT,
        response: RESPONSES.some(([value]) => value === lead.status) ? lead.status : 'new',
        outcome_detail: lead.call_logs?.[0]?.outcome_detail || '',
        reason_for_decline: lead.outcome_reason || '',
        notes: '',
        registration_documents: lead.registration?.documents || {},
        reason_for_incompleteness: lead.registration?.reason_for_incompleteness || '',
      }])));
      setLoadError('');
      if (canManage) {
        setSmsCampaigns([]);
        setSmsError('');
      } else {
        try {
          const campaigns = await request('/api/sales/leads/sms/campaigns');
          setSmsCampaigns(Array.isArray(campaigns) ? campaigns : []);
          setSmsError('');
        } catch (error) {
          setSmsError(error.message);
        }
      }
    } catch (error) {
      setLoadError(error.message);
    }
  }, [canManage, filters]);

  useEffect(() => { load(); }, [load]);

  const openSmsComposer = (recipients) => {
    const eligible = recipients.filter((lead) => lead.can_send_sms);
    if (!eligible.length) {
      setSmsError('Select leads currently assigned to you and eligible for telesales.');
      return;
    }
    setSmsRecipientIds(eligible.map((lead) => lead.id));
    setSmsMessage(DEFAULT_SALES_SMS_TEMPLATE);
    setSmsScheduledAt('');
    setSmsError('');
    setSmsFeedback('');
    setSmsComposerOpen(true);
  };

  const viewSmsDeliveries = async (campaignId) => {
    setActiveSmsCampaignId(campaignId);
    setSmsError('');
    try {
      const deliveries = await request(
        `/api/sales/leads/sms/campaigns/${campaignId}/deliveries`,
      );
      setSmsDeliveries(Array.isArray(deliveries) ? deliveries : []);
    } catch (error) {
      setSmsError(error.message);
    }
  };

  const refreshSmsCampaigns = async () => {
    setSmsError('');
    try {
      const campaigns = await request('/api/sales/leads/sms/campaigns');
      setSmsCampaigns(Array.isArray(campaigns) ? campaigns : []);
      if (activeSmsCampaignId) await viewSmsDeliveries(activeSmsCampaignId);
    } catch (error) {
      setSmsError(error.message);
    }
  };

  const submitSmsCampaign = async (event) => {
    event.preventDefault();
    setSmsSubmitting(true);
    setSmsError('');
    setSmsFeedback('');
    try {
      const campaign = await request('/api/sales/leads/sms/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          lead_ids: smsRecipientIds,
          message_template: smsMessage,
          scheduled_at: smsScheduledAt || null,
        }),
      });
      setSmsComposerOpen(false);
      setSelectedLeadIds([]);
      setSmsFeedback(
        campaign.status === 'SCHEDULED'
          ? `SMS scheduled for ${new Date(campaign.scheduled_at).toLocaleString()}.`
          : `SMS queued for ${campaign.recipient_count} recipients.`,
      );
      await load();
      await viewSmsDeliveries(campaign.id);
    } catch (error) {
      setSmsError(error.message);
    } finally {
      setSmsSubmitting(false);
    }
  };

  const smsInFlight = smsCampaigns.some(
    (campaign) => ['QUEUED', 'PROCESSING'].includes(campaign.status),
  );
  useEffect(() => {
    if (!capabilities.can_send_sms || !smsInFlight) return undefined;
    const timer = window.setInterval(async () => {
      try {
        const campaigns = await request('/api/sales/leads/sms/campaigns');
        setSmsCampaigns(Array.isArray(campaigns) ? campaigns : []);
        if (activeSmsCampaignId) {
          const deliveries = await request(
            `/api/sales/leads/sms/campaigns/${activeSmsCampaignId}/deliveries`,
          );
          setSmsDeliveries(Array.isArray(deliveries) ? deliveries : []);
        }
      } catch (error) {
        setSmsError(error.message);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [capabilities.can_send_sms, smsInFlight, activeSmsCampaignId]);

  const uploadLeads = async (event) => {
    event.preventDefault();
    if (!file) return;
    const form = event.currentTarget;
    setBusy(true);
    setFeedback('');
    setUploadFeedback('');
    setUploadError('');
    const body = new FormData();
    body.append('file', file);
    body.append('distribute_evenly', String(distributeOnUpload));
    try {
      const result = await request(
        '/api/sales/leads/import',
        { method: 'POST', body },
        'Unable to upload the lead list.',
      );
      setFile(null);
      form.reset();
      const duplicates = result.duplicates?.length || 0;
      setUploadFeedback(`${result.created} leads uploaded; ${result.assigned || 0} distributed${duplicates ? `; ${duplicates} duplicates skipped` : ''}.`);
      await load();
    } catch (error) {
      const rowErrors = (error.payload?.data?.errors || [])
        .map((item) => `Row ${item.row}: ${item.message}`);
      setUploadError(`Unable to upload: ${[error.message, ...rowErrors].join(' — ')}`);
    } finally {
      setBusy(false);
    }
  };

  const createAgent = async (event) => {
    event.preventDefault();
    setBusy(true);
    setFeedback('');
    try {
      const result = await request('/api/sales/leads', {
        method: 'POST',
        body: JSON.stringify(agentDraft),
      });
      setFeedback(
        result.approval_status === 'PENDING_APPROVAL'
          ? 'Agent submitted for management approval.'
          : 'Agent added to the approved telesales list.',
      );
      setAgentDraft({
        business_name: '',
        agent_name: '',
        agent_number: '',
        store_number: '',
        head_office_location: '',
        directors_name: '',
        phone_number: '',
      });
      await load();
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  };

  const downloadLeadTemplate = async () => {
    if (templateFormat === 'csv') {
      downloadCsv(
        'okoa-telesales-lead-template.csv',
        'Business Name,Head Office Location,Director\'s Name,Phone Number,M-Pesa Agent Name,M-Pesa Agent Number,M-Pesa Store Number\n',
      );
      return;
    }
    await downloadExcelTemplate();
  };

  const downloadExcelTemplate = async () => {
    setBusy(true);
    setFeedback('');
    try {
      const send = () => fetch(apiUrl('/api/sales/leads/template.xlsx'), {
        headers: getAuthToken() ? { Authorization: ['Bearer', getAuthToken()].join(' ') } : {},
      });
      let response = await send();
      if (response.status === 401 && await refreshAuthToken()) response = await send();
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error?.message || 'Unable to download the Excel template.');
      }
      downloadBlob('okoa-telesales-agent-template.xlsx', await response.blob());
    } catch (error) {
      setFeedback(error.message || 'Unable to download the Excel template.');
    } finally {
      setBusy(false);
    }
  };

  const exportCallHistory = async (format = 'csv') => {
    setBusy(true);
    setFeedback('');
    try {
      const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
      if (format === 'xlsx') query.set('format', 'xlsx');
      const send = () => fetch(apiUrl(`/api/sales/leads/call-history/export.csv${query.toString() ? `?${query}` : ''}`), {
        headers: getAuthToken() ? { Authorization: ['Bearer', getAuthToken()].join(' ') } : {},
      });
      let response = await send();
      if (response.status === 401 && await refreshAuthToken()) response = await send();
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error?.message || 'Unable to export call history.');
      }
      if (format === 'csv') {
        downloadCsv('okoa-telesales-call-history.csv', await response.text());
      } else {
        downloadBlob(`okoa-telesales-call-history.${format}`, await response.blob());
      }
      setFeedback(`Filtered call history exported as ${format.toUpperCase()} with contact audit stamps.`);
    } catch (error) {
      setFeedback(error.message || 'Unable to export call history.');
    } finally {
      setBusy(false);
    }
  };

  const exportLeadSheet = async (format = 'csv') => {
    setBusy(true);
    setFeedback('');
    try {
      const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
      const send = () => fetch(apiUrl(`/api/sales/leads/export.${format}${query.toString() ? `?${query}` : ''}`), {
        headers: getAuthToken() ? { Authorization: ['Bearer', getAuthToken()].join(' ') } : {},
      });
      let response = await send();
      if (response.status === 401 && await refreshAuthToken()) response = await send();
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error?.message || 'Unable to export the lead sheet.');
      }
      if (format === 'csv') {
        downloadCsv('okoa-telesales-lead-sheet.csv', await response.text());
      } else {
        downloadBlob(`okoa-telesales-lead-sheet.${format}`, await response.blob());
      }
      setFeedback('Filtered lead sheet exported with current statuses and notes.');
    } catch (error) {
      setFeedback(error.message || 'Unable to export the lead sheet.');
    } finally {
      setBusy(false);
    }
  };

  const exportAnalytics = async (format) => {
    setBusy(true);
    setFeedback('');
    try {
      const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
      query.set('format', format);
      const send = () => fetch(apiUrl(`/api/sales/leads/analytics/export?${query}`), {
        headers: getAuthToken() ? { Authorization: ['Bearer', getAuthToken()].join(' ') } : {},
      });
      let response = await send();
      if (response.status === 401 && await refreshAuthToken()) response = await send();
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error?.message || 'Unable to export telesales performance.');
      }
      downloadBlob(`okoa-telesales-performance.${format}`, await response.blob());
      setFeedback(`Telesales performance exported as ${format.toUpperCase()}.`);
    } catch (error) {
      setFeedback(error.message || 'Unable to export telesales performance.');
    } finally {
      setBusy(false);
    }
  };

  const distributeLeads = async () => {
    setBusy(true);
    try {
      const result = await request('/api/sales/leads/distribute', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setFeedback(`${result.assigned} unassigned leads distributed across ${result.representatives || 0} representatives.`);
      await load();
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  };

  const shareSelectedLeads = async (distributeEvenly = false) => {
    if (!selectedLeadIds.length || (!distributeEvenly && !assignmentRepId)) return;
    setBusy(true);
    setFeedback('');
    try {
      const result = await request(
        distributeEvenly ? '/api/sales/leads/distribute' : '/api/sales/leads/assignments/bulk',
        {
          method: 'POST',
          body: JSON.stringify({
            lead_ids: selectedLeadIds,
            ...(distributeEvenly
              ? (selectedRepIds.length ? { employee_ids: selectedRepIds.map(Number) } : {})
              : { employee_id: Number(assignmentRepId) }),
            reason: assignmentReason.trim() || undefined,
          }),
        },
      );
      setFeedback(distributeEvenly
        ? `${result.assigned} selected leads split across ${result.representatives || 0} representatives.`
        : `${result.assigned} selected leads assigned to ${assignees.find((person) => person.id === Number(assignmentRepId))?.full_name || 'the representative'}.`);
      setSelectedLeadIds([]);
      setSelectedRepIds([]);
      setAssignmentRepId('');
      setAssignmentReason('');
      await load();
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleLeadSelection = (leadId, checked) => setSelectedLeadIds((current) => (
    checked ? [...new Set([...current, leadId])] : current.filter((id) => id !== leadId)
  ));

  const selectedLeadRows = leads.filter((lead) => selectedLeadIds.includes(lead.id));
  const selectedLeadNeedsReason = selectedLeadRows.some((lead) => lead.assigned_to_id);

  const updateDraft = (leadId, field, value) => setDrafts((current) => ({
    ...current,
    [leadId]: { ...current[leadId], [field]: value },
  }));

  const updateOutcome = (leadId, value) => {
    const outcome = OUTCOME_BY_VALUE[value];
    setDrafts((current) => ({
      ...current,
      [leadId]: {
        ...current[leadId],
        outcome_detail: outcome ? value : '',
        response: outcome?.response || value,
        appointment_datetime: '',
        next_followup_at: '',
      },
    }));
  };

  const updateDocument = (leadId, document, checked) => setDrafts((current) => ({
    ...current,
    [leadId]: {
      ...current[leadId],
      registration_documents: {
        ...current[leadId].registration_documents,
        [document]: checked,
      },
    },
  }));

  const saveOutcome = async (lead) => {
    setBusy(true);
    setFeedback('');
    try {
      const draft = drafts[lead.id] || EMPTY_DRAFT;
      const payload = {
        response: draft.response,
        ...(draft.outcome_detail ? { outcome_detail: draft.outcome_detail } : {}),
        notes: draft.notes,
        ...(draft.next_followup_at
          ? { next_followup_at: new Date(draft.next_followup_at).toISOString() }
          : {}),
      };
      if (draft.response === 'not_interested' && !draft.outcome_detail) {
        payload.reason_for_decline = draft.reason_for_decline;
      }
      if (draft.response === 'appointment' && !draft.outcome_detail) {
        payload.appointment_datetime = draft.appointment_datetime
          ? new Date(draft.appointment_datetime).toISOString()
          : '';
      }
      if (draft.response === 'registered' && draft.outcome_detail !== 'already_onboarded_by_another_rep') {
        payload.registration_documents = draft.registration_documents || {};
        payload.reason_for_incompleteness = draft.reason_for_incompleteness;
      }
      await request(`/api/sales/leads/${lead.id}/calls`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setFeedback(`Call outcome saved for ${lead.lead_name}.`);
      await load();
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  };

  const completeFollowUp = async (task) => {
    setBusy(true);
    try {
      await request(`/api/sales/leads/follow-ups/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_completed: true }),
      });
      setFeedback('Follow-up marked complete.');
      await load();
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  };

  const escalateLead = async (lead) => {
    const draft = escalationDrafts[lead.id] || { level: 'team_leader', reason: '' };
    setBusy(true);
    setFeedback('');
    try {
      await request(`/api/sales/leads/${lead.id}/escalations`, {
        method: 'POST',
        body: JSON.stringify(draft),
      });
      setEscalationDrafts((current) => ({
        ...current,
        [lead.id]: { ...draft, reason: '' },
      }));
      setFeedback(`Escalation sent for ${lead.lead_name}.`);
      await load();
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  };

  const openLeadEditor = (lead) => {
    setEditingLead(lead);
    setEditDraft(Object.fromEntries([
      ...LEAD_EDIT_FIELDS.map(([key]) => [
        key,
        lead[key] || (key === 'business_name' ? lead.company_name : '') || '',
      ]),
      ['operational_status', lead.operational_status || 'OPERATIONAL'],
      ['registration_status', lead.registration_status || 'NOT_REGISTERED'],
    ]));
  };

  const saveLeadDetails = async (event) => {
    event.preventDefault();
    if (!editingLead || !editDraft) return;
    setBusy(true);
    setFeedback('');
    try {
      await request(`/api/sales/leads/${editingLead.id}/details`, {
        method: 'PATCH',
        body: JSON.stringify(editDraft),
      });
      setEditingLead(null);
      setEditDraft(null);
      setFeedback('Lead details updated.');
      await load();
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  };

  const reviewApproval = async (lead, decision) => {
    setBusy(true);
    setFeedback('');
    try {
      await request(`/api/sales/leads/${lead.id}/approval`, {
        method: 'PATCH',
        body: JSON.stringify({ decision }),
      });
      setFeedback(`Agent ${decision === 'approve' ? 'approved' : 'rejected'}.`);
      await load();
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  };

  const deleteLead = async (lead) => {
    if (!window.confirm(
      `Archive ${lead.company_name || lead.business_name || lead.lead_name}? The lead and all interaction history will be retained.`,
    )) return;
    setBusy(true);
    setFeedback('');
    try {
      await request(`/api/sales/leads/${lead.id}`, { method: 'DELETE' });
      setSelectedLeadIds((current) => current.filter((id) => id !== lead.id));
      setFeedback('Lead archived. Its interaction history was retained.');
      await load();
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  };

  const archiveSelectedLeads = async () => {
    if (!selectedLeadIds.length || !window.confirm(
      `Archive ${selectedLeadIds.length} selected leads? Their interaction history will be retained.`,
    )) return;
    setBusy(true);
    setFeedback('');
    try {
      const result = await request('/api/sales/leads/archive/bulk', {
        method: 'POST',
        body: JSON.stringify({ lead_ids: selectedLeadIds }),
      });
      setSelectedLeadIds([]);
      setFeedback(`${result.archived} selected leads archived. Their interaction history was retained.`);
      await load();
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  };

  const permanentlyDeleteSelectedLeads = async () => {
    if (!selectedLeadIds.length || !window.confirm(
      `Permanently delete ${selectedLeadIds.length} selected leads? This cannot be undone. Call and SMS delivery history will remain as audit records; registrations and follow-ups for these leads will be deleted.`,
    )) return;
    setBusy(true);
    setFeedback('');
    try {
      const result = await request('/api/sales/leads/permanent/bulk', {
        method: 'DELETE',
        body: JSON.stringify({ lead_ids: selectedLeadIds }),
      });
      setSelectedLeadIds([]);
      setFeedback(
        `${result.deleted} selected leads permanently deleted. Call and SMS delivery history was preserved.`,
      );
      await load();
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  };

  const clearFilters = () => {
    setPeriodPreset('all');
    setFilters({ from: '', to: '', employee_id: '', status: '', location: '', outcome: '' });
  };
  const updateFilter = (key, value) => setFilters((current) => ({ ...current, [key]: value }));
  const selectPeriod = (period) => {
    setPeriodPreset(period);
    if (period === 'custom') return;
    if (period === 'all') {
      setFilters((current) => ({ ...current, from: '', to: '' }));
      return;
    }
    const today = new Date();
    const to = dateToIso(today);
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (period === 'weekly') {
      const daysSinceMonday = (start.getDay() + 6) % 7;
      start.setDate(start.getDate() - daysSinceMonday);
    } else if (period === 'monthly') {
      start.setDate(1);
    }
    setFilters((current) => ({ ...current, from: dateToIso(start), to }));
  };
  const updateDateFilter = (key, value) => {
    setPeriodPreset('custom');
    updateFilter(key, value);
  };
  const updateColumnFilter = (key, value) => setColumnFilters((current) => ({
    ...current,
    [key]: value,
  }));
  const matches = (value, filter) => !filter
    || String(value || '').toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase());
  const filteredLeads = leads.filter((lead) => {
    const response = responseLabel(lead.status);
    const registration = lead.registration_status || 'NOT_REGISTERED';
    return matches(
      `${lead.company_name || lead.business_name || lead.lead_name} ${lead.director_name || ''}`,
      columnFilters.business,
    )
      && matches(
        `${lead.business_location || lead.location || ''} ${lead.head_office_location || ''}`,
        columnFilters.location,
      )
      && matches(lead.phone_number, columnFilters.phone)
      && (!columnFilters.response || response === columnFilters.response)
      && (!columnFilters.representative
        || (columnFilters.representative === 'unassigned'
          ? !lead.assigned_to_id
          : String(lead.assigned_to_id) === columnFilters.representative))
      && (!columnFilters.registration || registration === columnFilters.registration);
  });
  const activeQueue = filteredLeads.filter((lead) => (
    isLeadEligible(lead) && !(lead.call_logs || []).some((call) => call.reached)
  ));
  const contactedClients = filteredLeads.filter((lead) => (lead.call_logs || []).some((call) => call.reached));
  const pendingApprovals = approvalQueue;
  const visibleLeads = queueView === 'active' ? activeQueue : contactedClients;
  const selectableLeads = filteredLeads.filter((lead) => (
    canManage ? !lead.is_archived : lead.can_send_sms
  ));
  const selectedLeadRowsEligible = selectedLeadRows.every(isLeadEligible);
  const clearColumnFilters = () => setColumnFilters({
    business: '',
    location: '',
    phone: '',
    response: '',
    representative: '',
    registration: '',
  });

  return <section className="sales-lead-workspace" aria-label="Sales lead operations">
    <div className="sales-lead-heading">
      <div><p className="leave-kicker">TELESALES CALL SHEET</p><h3>{canManage ? 'Lead upload, distribution &amp; call performance' : 'Your daily calling queue'}</h3></div>
      <button type="button" className="leave-secondary-button" disabled={busy} onClick={load}>Refresh</button>
    </div>
    {feedback && <p className="sales-lead-feedback" role="status">{feedback}</p>}
    {loadError && <p className="sales-lead-error" role="alert">{loadError} <button type="button" onClick={load}>Retry</button></p>}
    {uploadFeedback && <p className="sales-lead-upload-success" role="status">{uploadFeedback}</p>}
    {uploadError && <p className="sales-lead-error" role="alert">{uploadError}</p>}
    <form className="sales-lead-create-agent" onSubmit={createAgent} aria-label="Add M-Pesa agent">
      <div><p className="leave-kicker">M-PESA AGENT / DEALER</p><h4>Add an agent or dealer</h4></div>
      <div className="sales-lead-create-grid">
        <label>Business name<input required value={agentDraft.business_name} onChange={(event) => setAgentDraft((draft) => ({ ...draft, business_name: event.target.value }))} /></label>
        <label>Agent name<input required value={agentDraft.agent_name} onChange={(event) => setAgentDraft((draft) => ({ ...draft, agent_name: event.target.value }))} /></label>
        <label>Agent number<input required value={agentDraft.agent_number} onChange={(event) => setAgentDraft((draft) => ({ ...draft, agent_number: event.target.value }))} /></label>
        <label>Store number<input value={agentDraft.store_number} onChange={(event) => setAgentDraft((draft) => ({ ...draft, store_number: event.target.value }))} /></label>
        <label>Head office location<input value={agentDraft.head_office_location} onChange={(event) => setAgentDraft((draft) => ({ ...draft, head_office_location: event.target.value }))} /></label>
        <label>Director's name<input value={agentDraft.directors_name} onChange={(event) => setAgentDraft((draft) => ({ ...draft, directors_name: event.target.value }))} /></label>
        <label>Phone number<input required type="tel" value={agentDraft.phone_number} onChange={(event) => setAgentDraft((draft) => ({ ...draft, phone_number: event.target.value }))} /></label>
      </div>
      <button type="submit" className="leave-primary-button" disabled={busy}>Add agent</button>
    </form>
    {canManage && <div className="sales-lead-manager-tools">
      <form className="sales-lead-upload-form" onSubmit={uploadLeads}>
        <label>Upload prospect list (CSV or Excel .xlsx)
          <input
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => {
              setFile(event.target.files?.[0] || null);
              setUploadError('');
            }}
            required
          />
        </label>
        <small>Use the template columns for Business Name, Head Office Location, Director&apos;s Name, Phone Number, M-Pesa Agent Name, M-Pesa Agent Number, and M-Pesa Store Number. Add at least one data row below the headings. A director or business name and phone number are required.</small>
        <label className="sales-lead-checkbox"><input type="checkbox" checked={distributeOnUpload} onChange={(event) => setDistributeOnUpload(event.target.checked)} /> Distribute uploaded leads evenly across my Sales group</label>
        <div className="sales-lead-template-actions">
          <label>Template format
            <select
              aria-label="Template format"
              value={templateFormat}
              onChange={(event) => setTemplateFormat(event.target.value)}
            >
              <option value="xlsx">Excel (.xlsx)</option>
              <option value="csv">CSV</option>
            </select>
          </label>
          <button type="button" className="leave-secondary-button" disabled={busy} onClick={downloadLeadTemplate}>Download template</button>
        </div>
        <button type="submit" className="leave-primary-button" disabled={busy || !file}>Upload leads</button>
      </form>
      <div className="sales-lead-manager-actions">
        <button type="button" className="leave-secondary-button" disabled={busy} onClick={distributeLeads}>Distribute unassigned leads evenly</button>
        <button type="button" className="leave-secondary-button" disabled={busy} onClick={exportLeadSheet}>Export filtered lead sheet CSV</button>
        <button type="button" className="leave-secondary-button" disabled={busy} onClick={() => exportLeadSheet('xlsx')}>Export filtered lead sheet Excel</button>
        <button type="button" className="leave-secondary-button" disabled={busy} onClick={() => exportLeadSheet('pdf')}>Export filtered lead sheet PDF</button>
        <button type="button" className="leave-secondary-button" disabled={busy} onClick={() => exportAnalytics('xlsx')}>Export management report Excel</button>
        <button type="button" className="leave-secondary-button" disabled={busy} onClick={() => exportAnalytics('pdf')}>Export management report PDF</button>
      </div>
    </div>}
    {!canManage && <div className="sales-lead-manager-actions sales-lead-agent-exports" aria-label="Export individual telesales report">
      <button type="button" className="leave-secondary-button" disabled={busy} onClick={() => exportAnalytics('xlsx')}>Export my telesales report Excel</button>
      <button type="button" className="leave-secondary-button" disabled={busy} onClick={() => exportAnalytics('pdf')}>Export my telesales report PDF</button>
    </div>}
    <div className="sales-lead-manager-actions sales-lead-agent-exports" aria-label="Export telesales reports">
      <button type="button" className="leave-secondary-button" disabled={busy} onClick={() => exportCallHistory('csv')}>Export call history CSV</button>
      <button type="button" className="leave-secondary-button" disabled={busy} onClick={() => exportCallHistory('xlsx')}>Export call history Excel</button>
      <button type="button" className="leave-secondary-button" disabled={busy} onClick={() => exportCallHistory('pdf')}>Export call history PDF</button>
    </div>
    {capabilities.can_send_sms && <div className="sales-lead-sms-toolbar" aria-label="Send SMS to selected leads">
      <div>
        <strong>Message assigned leads</strong>
        <span>{selectedLeadIds.length} selected</span>
      </div>
      <small>Messages include your name and contact number. Leads are rechecked before delivery.</small>
      <button
        type="button"
        className="leave-primary-button"
        disabled={smsSubmitting || !selectedLeadIds.length}
        onClick={() => openSmsComposer(leads.filter((lead) => selectedLeadIds.includes(lead.id)))}
      >Send Message to selected</button>
      <button
        type="button"
        className="leave-text-button"
        disabled={!selectedLeadIds.length}
        onClick={() => setSelectedLeadIds([])}
      >Clear selection</button>
      {smsFeedback && <p role="status">{smsFeedback}</p>}
      {smsError && <p role="alert">{smsError}</p>}
    </div>}
    {analytics && <section className="sales-lead-analytics" aria-label="Telesales performance analytics">
      <div className="sales-lead-kpis" aria-label="Telesales metrics">
        <div><strong>{analytics.assigned_count || analytics.total || 0}</strong><span>Assigned agents</span></div>
        <div><strong>{analytics.call_attempts || 0}</strong><span>Calls attempted</span></div>
        <div><strong>{analytics.completion_percentage || 0}%</strong><span>Completion</span></div>
        <div><strong>{analytics.reached_calls || 0}</strong><span>Contacts reached</span></div>
        <div><strong>{analytics.reachability_rate || 0}%</strong><span>Reachability</span></div>
        <div><strong>{analytics.registration_counts?.COMPLETE || 0}</strong><span>Complete registrations</span></div>
        <div><strong>{analytics.registration_counts?.INCOMPLETE || 0}</strong><span>Incomplete registrations</span></div>
      </div>
      <div className="sales-lead-funnel" aria-label="Telesales conversion funnel">
        <h4>Conversion funnel</h4>
        {Object.entries(analytics.funnel || {}).map(([key, count]) => <div key={key}><span>{key.replaceAll('_', ' ')}</span><strong>{count}</strong></div>)}
      </div>
      <div className="sales-lead-status-summary" aria-label="Lead response counts">
        {Object.entries(analytics.statuses || {}).map(([status, count]) => <div key={status} className={`sales-lead-status-tag is-${status}`}><strong>{count}</strong><span>{responseLabel(status)}</span></div>)}
      </div>
      {Object.keys(analytics.outcome_categories || {}).length > 0 && <div className="sales-lead-outcome-breakdown">
        <h4>Disposition breakdown</h4>
        {Object.entries(analytics.outcome_categories).map(([category, count]) => <span key={category}>{category.replaceAll('_', ' ')}: <strong>{count}</strong></span>)}
      </div>}
      {canManage && <div className="sales-lead-rep-comparison" aria-label="Cold-calling representative comparison">
        <h4>Representative performance</h4>
        {(analytics.employees || []).length ? <div className="sales-lead-rep-list">
          {analytics.employees.map((employee) => <div key={employee.employee_id}>
            <strong>{employee.employee_name}</strong>
            <span>{employee.call_attempts} attempts · {employee.reached_calls} reached · {employee.reachability_rate}% reachability</span>
            <small>{employee.complete_registrations || 0} complete · {employee.incomplete_registrations || 0} incomplete registrations</small>
          </div>)}
        </div> : <p className="sales-lead-empty">No calls match the selected reporting period.</p>}
      </div>}
      <div className="sales-lead-bottlenecks">
        <h4>Incomplete registration bottlenecks</h4>
        {(analytics.incomplete_bottlenecks || []).length
          ? analytics.incomplete_bottlenecks.map((item) => <p key={item.reason}><strong>{item.count}</strong> {item.reason}</p>)
          : <p>No open registration document bottlenecks.</p>}
      </div>
    </section>}
    <div className="sales-lead-filters" aria-label="Cold-calling lead filters">
      <label>Reporting period<select value={periodPreset} onChange={(event) => selectPeriod(event.target.value)}>
        <option value="all">All dates</option>
        <option value="daily">Daily</option>
        <option value="weekly">Weekly</option>
        <option value="monthly">Monthly</option>
        <option value="custom">Custom range</option>
      </select></label>
      {(periodPreset === 'all' || periodPreset === 'custom') && <>
        <label>From<input type="date" value={filters.from} onChange={(event) => updateDateFilter('from', event.target.value)} /></label>
        <label>To<input type="date" value={filters.to} onChange={(event) => updateDateFilter('to', event.target.value)} /></label>
      </>}
      {canManage && <label>Representative<select value={filters.employee_id} onChange={(event) => updateFilter('employee_id', event.target.value)}>
        <option value="">All representatives</option>{assignees.map((staff) => <option key={staff.id} value={staff.id}>{staff.full_name}</option>)}
      </select></label>}
      <label>Response<select value={filters.status} onChange={(event) => updateFilter('status', event.target.value)}>
        <option value="">All responses</option>{RESPONSES.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
      <label>Location<input value={filters.location} onChange={(event) => updateFilter('location', event.target.value)} placeholder="Any business location" /></label>
      <label>Disposition<select value={filters.outcome} onChange={(event) => updateFilter('outcome', event.target.value)}>
        <option value="">All dispositions</option>
        {OUTCOME_GROUPS.map(([category, categoryLabel, outcomes]) => <optgroup key={category} label={categoryLabel}>
          {outcomes.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </optgroup>)}
      </select></label>
      <button type="button" className="leave-text-button" onClick={clearFilters}>Clear filters</button>
    </div>
    {followUps.length > 0 && <section className="sales-lead-follow-ups" aria-label="Follow-up tasks">
      <h4>Priority follow-ups</h4>
      {followUps.map((task) => <article key={task.id}>
        <div><strong>{task.lead_name}</strong><a href={`tel:${task.phone_number}`}>{task.phone_number}</a></div>
        <span>{(task.task_type || 'follow-up').replaceAll('_', ' ')} · Due {task.due_at ? new Date(task.due_at).toLocaleString() : 'date not set'}</span>
        {task.notes && <small>{task.notes}</small>}
        <button type="button" disabled={busy} className="leave-secondary-button" onClick={() => completeFollowUp(task)}>Complete task</button>
      </article>)}
    </section>}
    {analytics?.positive_follow_up_list?.length > 0 && <section className="sales-lead-follow-ups sales-lead-positive-follow-ups" aria-label="Positive follow-up list">
      <h4>Positive Follow-Up List</h4>
      {analytics.positive_follow_up_list.map((item, index) => <article key={`${item.lead_id}-${item.contact_datetime}-${index}`}>
        <div><strong>{item.business_name || item.agent_name}</strong><a href={`tel:${item.phone_number}`}>{item.phone_number}</a></div>
        <span>{OUTCOME_BY_VALUE[item.outcome_detail]?.label || item.outcome_detail} · {item.assigned_rep_name || item.contacted_by_name || 'Unassigned'}</span>
        {item.next_followup_at && <small>Scheduled: {new Date(item.next_followup_at).toLocaleString()}</small>}
        {item.notes && <small>{item.notes}</small>}
      </article>)}
    </section>}
    {canManage && <div className="sales-lead-allocation" aria-label="Share selected leads">
      <div className="sales-lead-allocation-heading">
        <strong>Share selected leads</strong>
        <span>{selectedLeadIds.length} selected</span>
      </div>
      <label>Assign selected leads to
        <select
          value={assignmentRepId}
          disabled={!selectedLeadIds.length}
          onChange={(event) => setAssignmentRepId(event.target.value)}
        >
          <option value="">Select a representative</option>
          {assignees.map((staff) => <option key={staff.id} value={staff.id}>{staff.full_name}</option>)}
        </select>
      </label>
      <label>Even distribution across
        <select
          multiple
          value={selectedRepIds}
          disabled={!selectedLeadIds.length}
          onChange={(event) => setSelectedRepIds(
            [...event.target.selectedOptions].map((option) => option.value),
          )}
        >
          {assignees.map((staff) => <option key={staff.id} value={staff.id}>{staff.full_name}</option>)}
        </select>
      </label>
      {selectedLeadNeedsReason
        ? <label>Reason for reassignment (optional)
          <input
            maxLength="255"
            value={assignmentReason}
            onChange={(event) => setAssignmentReason(event.target.value)}
          />
        </label>
        :         <small>Select eligible leads below, then assign to one representative or split them across the selected representatives.</small>}
      <button
        type="button"
        className="leave-primary-button"
        disabled={busy || !selectedLeadIds.length || !selectedLeadRowsEligible || !assignmentRepId}
        onClick={() => shareSelectedLeads(false)}
      >Assign selected</button>
      <button
        type="button"
        className="leave-secondary-button"
        disabled={busy || !selectedLeadIds.length || !selectedLeadRowsEligible}
        onClick={() => shareSelectedLeads(true)}
      >Split selected evenly</button>
      {capabilities.can_archive && <button
        type="button"
        className="leave-secondary-button"
        disabled={busy || !selectedLeadIds.length}
        onClick={archiveSelectedLeads}
      >Archive selected</button>}
      {capabilities.can_permanently_delete && <button
        type="button"
        className="sales-lead-delete-button"
        disabled={busy || !selectedLeadIds.length}
        onClick={permanentlyDeleteSelectedLeads}
      >Permanently delete selected</button>}
      <button
        type="button"
        className="leave-text-button"
        disabled={!selectedLeadIds.length}
        onClick={() => setSelectedLeadIds([])}
      >Clear selection</button>
    </div>}
    {viewingLead && <div className="sales-lead-modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) setViewingLead(null);
    }}>
      <section className="sales-lead-modal" role="dialog" aria-modal="true" aria-labelledby="sales-lead-view-title">
        <div className="sales-lead-modal-heading">
          <div><p className="leave-kicker">LEAD DETAILS</p><h4 id="sales-lead-view-title">{viewingLead.company_name || viewingLead.business_name || viewingLead.lead_name}</h4></div>
          <button type="button" className="leave-text-button" onClick={() => setViewingLead(null)}>Close</button>
        </div>
        <dl className="sales-lead-detail-grid">
          {LEAD_EDIT_FIELDS.map(([key, label]) => <div key={key}>
            <dt>{label}</dt><dd>{viewingLead[key] || (key === 'business_name' ? viewingLead.company_name : '') || '—'}</dd>
          </div>)}
          <div><dt>Assigned representative</dt><dd>{viewingLead.assignee_name || 'Unassigned'}</dd></div>
          <div><dt>Latest response</dt><dd>{responseLabel(viewingLead.status)}</dd></div>
          <div><dt>Approval</dt><dd>{viewingLead.approval_status || 'APPROVED'}</dd></div>
          <div><dt>Operational status</dt><dd>{viewingLead.operational_status || 'OPERATIONAL'}</dd></div>
          <div><dt>Registration</dt><dd>{viewingLead.registration_status || 'NOT_REGISTERED'}</dd></div>
        </dl>
        <h5>Call history ({viewingLead.call_logs?.length || 0})</h5>
        <div className="sales-lead-modal-history">
          {(viewingLead.call_logs || []).length ? viewingLead.call_logs.map((call) => <article key={call.id}>
            <strong>{responseLabel(call.response)}</strong>
            <span>{call.contact_day}, {call.contact_date} at {call.contact_time} · {call.contacted_by_name || 'Unknown representative'}</span>
            {call.notes && <p>{call.notes}</p>}
            {call.reason_for_decline && <small>Decline reason: {call.reason_for_decline}</small>}
          </article>) : <p>No calls have been logged.</p>}
        </div>
      </section>
    </div>}
    {editingLead && editDraft && <div className="sales-lead-modal-backdrop" role="presentation">
      <form className="sales-lead-modal" role="dialog" aria-modal="true" aria-labelledby="sales-lead-edit-title" onSubmit={saveLeadDetails}>
        <div className="sales-lead-modal-heading">
          <div><p className="leave-kicker">EDIT LEAD</p><h4 id="sales-lead-edit-title">{editingLead.company_name || editingLead.lead_name}</h4></div>
          <button type="button" className="leave-text-button" onClick={() => setEditingLead(null)}>Cancel</button>
        </div>
        <div className="sales-lead-edit-grid">
          {LEAD_EDIT_FIELDS.map(([key, label, required, maxLength]) => <label key={key}>
            {label}
            <input
              aria-label={label}
              required={Boolean(required)}
              maxLength={maxLength}
              value={editDraft[key] || ''}
              onChange={(event) => setEditDraft((current) => ({ ...current, [key]: event.target.value }))}
            />
          </label>)}
          <label>Operational status
            <select
              aria-label="Operational status"
              value={editDraft.operational_status}
              onChange={(event) => setEditDraft((current) => ({
                ...current,
                operational_status: event.target.value,
                registration_status: event.target.value === 'OUT_OF_BUSINESS'
                  ? null
                  : (current.registration_status || 'NOT_REGISTERED'),
              }))}
            >
              <option value="OPERATIONAL">Operational</option>
              <option value="OUT_OF_BUSINESS">Out of business</option>
            </select>
          </label>
          <label>Registration status
            <select
              aria-label="Registration status"
              value={editDraft.registration_status}
              disabled={editDraft.operational_status === 'OUT_OF_BUSINESS'}
              onChange={(event) => setEditDraft((current) => ({
                ...current,
                registration_status: event.target.value,
              }))}
            >
              <option value="NOT_REGISTERED">Not registered</option>
              <option value="REGISTERED">Registered</option>
            </select>
          </label>
        </div>
        <div className="sales-lead-modal-actions">
          <button type="button" className="leave-secondary-button" onClick={() => setEditingLead(null)}>Cancel</button>
          <button type="submit" className="leave-primary-button" disabled={busy}>Save changes</button>
        </div>
      </form>
    </div>}
    <div className="sales-lead-queue-tabs" role="tablist" aria-label="Telesales client queues">
      <button
        type="button"
        role="tab"
        aria-selected={queueView === 'active'}
        className={queueView === 'active' ? 'is-selected' : ''}
        onClick={() => setQueueView('active')}
      >Active call queue <span>{activeQueue.length}</span></button>
      <button
        type="button"
        role="tab"
        aria-selected={queueView === 'contacted'}
        className={queueView === 'contacted' ? 'is-selected' : ''}
        onClick={() => setQueueView('contacted')}
      >Contacted clients <span>{contactedClients.length}</span></button>
      {canManage && <button
        type="button"
        role="tab"
        aria-selected={queueView === 'pending'}
        className={queueView === 'pending' ? 'is-selected' : ''}
        onClick={() => setQueueView('pending')}
      >Approval queue <span>{pendingApprovals.length}</span></button>}
    </div>
    <h4 className="sales-lead-queue-title">{queueView === 'active'
      ? 'Active call queue'
      : queueView === 'pending' ? 'Pending agent approvals' : 'Contacted clients · shared history'}</h4>
    {queueView === 'pending' && <section className="sales-lead-approval-queue" aria-label="Pending agent approvals">
      {pendingApprovals.length ? pendingApprovals.map((lead) => <article key={lead.id}>
        <div>
          <strong>{lead.company_name || lead.business_name || lead.lead_name}</strong>
          <span>{lead.mpesa_agent_name || lead.lead_name} · Agent {lead.mpesa_agent_number || '—'} · Store {lead.mpesa_store_number || '—'}</span>
          <span>{lead.phone_number} · {lead.head_office_location || lead.business_location || 'Location not set'}</span>
          <small>Submitted by {lead.creator_name || `User ${lead.created_by_id}`} · {lead.created_at ? new Date(lead.created_at).toLocaleString() : ''}</small>
        </div>
        <div className="sales-lead-row-actions">
          <button type="button" className="leave-secondary-button" onClick={() => openLeadEditor(lead)}>Edit</button>
          <button type="button" className="leave-primary-button" disabled={busy} onClick={() => reviewApproval(lead, 'approve')}>Approve</button>
          <button type="button" className="sales-lead-delete-button" disabled={busy} onClick={() => reviewApproval(lead, 'reject')}>Reject</button>
        </div>
      </article>) : <p className="sales-lead-empty">There are no pending agent submissions.</p>}
    </section>}
    {queueView !== 'pending' && <div className="sales-lead-table-wrap">
      <table className={`sales-lead-table${canManage || capabilities.can_send_sms ? ' is-manager' : ''}`}>
        <colgroup>
          {(canManage || capabilities.can_send_sms) && <col className="sales-lead-col-select" />}
          <col className="sales-lead-col-business" />
          <col className="sales-lead-col-contact" />
          <col className="sales-lead-col-mpesa" />
          <col className="sales-lead-col-rep" />
          <col className="sales-lead-col-response" />
          <col className="sales-lead-col-actions" />
        </colgroup>
        <thead><tr>
          {(canManage || capabilities.can_send_sms) && <th className="sales-lead-select-header"><label className="sales-lead-selection-control">
            <input
              className="sales-lead-select-checkbox"
              aria-label={canManage ? 'Select all visible leads' : 'Select all leads available for SMS'}
              type="checkbox"
              checked={selectableLeads.length > 0 && selectableLeads.every((lead) => selectedLeadIds.includes(lead.id))}
              onChange={(event) => setSelectedLeadIds((current) => event.target.checked
                ? [...new Set([...current, ...selectableLeads.map((lead) => lead.id)])]
                : current.filter((id) => !selectableLeads.some((lead) => lead.id === id)))}
            />
          </label></th>}
          <th>Business / director</th><th>Contact</th><th>Agent / location</th><th>Representative</th><th>Response / registration</th><th>Actions</th>
        </tr>
        <tr className="sales-lead-filter-row">
          {(canManage || capabilities.can_send_sms) && <th aria-label="Selection filter" />}
          <th><input aria-label="Filter business" placeholder="Business or director" value={columnFilters.business} onChange={(event) => updateColumnFilter('business', event.target.value)} /></th>
          <th><input aria-label="Filter phone" placeholder="Phone" value={columnFilters.phone} onChange={(event) => updateColumnFilter('phone', event.target.value)} /></th>
          <th><input aria-label="Filter location" placeholder="Business / head office" value={columnFilters.location} onChange={(event) => updateColumnFilter('location', event.target.value)} /></th>
          <th><select aria-label="Filter representative" value={columnFilters.representative} onChange={(event) => updateColumnFilter('representative', event.target.value)}>
            <option value="">All representatives</option><option value="unassigned">Unassigned</option>
            {assignees.map((staff) => <option value={staff.id} key={staff.id}>{staff.full_name}</option>)}
          </select></th>
          <th><div className="sales-lead-header-filters">
            <select aria-label="Filter response" value={columnFilters.response} onChange={(event) => updateColumnFilter('response', event.target.value)}>
              <option value="">All responses</option>{RESPONSES.map(([value, label]) => <option value={label} key={value}>{label}</option>)}
            </select>
            <select aria-label="Filter registration" value={columnFilters.registration} onChange={(event) => updateColumnFilter('registration', event.target.value)}>
              <option value="">All registration states</option><option>REGISTERED</option><option>NOT_REGISTERED</option>
            </select>
          </div></th>
          <th><button type="button" className="leave-text-button" onClick={clearColumnFilters}>Clear</button></th>
        </tr>
        </thead>
        <tbody>{visibleLeads.map((lead) => {
          const draft = drafts[lead.id] || EMPTY_DRAFT;
          const documents = draft.registration_documents || {};
          const completedDocuments = REGISTRATION_DOCUMENTS.filter(([key]) => documents[key]).length;
          const calls = [...(lead.call_logs || [])].sort((a, b) => (a.contact_datetime || '').localeCompare(b.contact_datetime || ''));
          const latestCall = calls[calls.length - 1];
          return <tr key={lead.id}>
            {(canManage || capabilities.can_send_sms) && <td><label className="sales-lead-selection-control">
              <input
                type="checkbox"
                aria-label={`Select ${lead.lead_name}`}
                disabled={canManage ? lead.is_archived : !lead.can_send_sms}
                checked={selectedLeadIds.includes(lead.id)}
                onChange={(event) => toggleLeadSelection(lead.id, event.target.checked)}
              />
            </label></td>}
            <td><strong>{lead.company_name || lead.business_name || lead.lead_name}</strong><small>{lead.director_name || lead.lead_name}</small></td>
            <td><a className="sales-lead-call-link" href={`tel:${lead.phone_number}`}>{lead.phone_number}</a></td>
            <td>
              <strong>{lead.mpesa_agent_name || '—'}</strong>
              <small>{lead.mpesa_agent_number || '—'} · {lead.mpesa_store_number || '—'}</small>
              <small>{lead.business_location || lead.location || lead.head_office_location || '—'}</small>
            </td>
            <td>{lead.assignee_name || 'Unassigned'}</td>
            <td>
              <span className={`sales-lead-response-tag is-${lead.status || 'new'}`}>
                {responseLabel(lead.status)}
              </span>
              <small>Operational: {lead.operational_status || 'OPERATIONAL'} · Registration: {lead.registration_status || 'NOT_REGISTERED'}</small>
              {lead.open_escalation_count > 0 && <span className="sales-lead-response-tag is-escalated">Escalated · {lead.open_escalation_count}</span>}
              {latestCall ? <aside className="sales-lead-pre-call-history" aria-label={`Pre-call history for ${lead.lead_name}`}>
                <strong>Last contacted: {new Date(latestCall.contact_datetime || `${latestCall.contact_date}T${latestCall.contact_time}`).toLocaleString()}</strong>
                <span>By {latestCall.contacted_by_name || 'Unknown representative'}</span>
                <span>Response: {OUTCOME_BY_VALUE[latestCall.outcome_detail]?.label || responseLabel(latestCall.response)}</span>
                {latestCall.notes && <small>{latestCall.notes}</small>}
                <details>
                  <summary>Full chronological history ({calls.length} attempts)</summary>
                  {calls.map((call) => <div key={call.id}>
                    <strong>{OUTCOME_BY_VALUE[call.outcome_detail]?.label || responseLabel(call.response)}</strong>
                    <span>{call.contact_datetime ? new Date(call.contact_datetime).toLocaleString() : `${call.contact_date} ${call.contact_time}`} · {call.contacted_by_name || 'Unknown representative'}</span>
                    {call.notes && <small>{call.notes}</small>}
                  </div>)}
                </details>
              </aside> : <p className="sales-lead-pre-call-history is-empty">No previous calls have been logged.</p>}
              <label>Call disposition<select aria-label={`Outcome for ${lead.lead_name}`} value={draft.outcome_detail || draft.response} onChange={(event) => updateOutcome(lead.id, event.target.value)}>
                {RESPONSES.map(([value, label]) => <option value={value} key={value}>{label} (legacy)</option>)}
                {OUTCOME_GROUPS.map(([category, categoryLabel, outcomes]) => <optgroup key={category} label={categoryLabel}>
                  {outcomes.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                </optgroup>)}
              </select></label>
              {(draft.response === 'appointment' || draft.outcome_detail === 'requested_follow_up_visit' || FOLLOW_UP_REQUIRED_OUTCOMES.has(draft.outcome_detail)) && <label>Next follow-up date and time
                <input
                  type="datetime-local"
                  required={draft.response === 'appointment' || FOLLOW_UP_REQUIRED_OUTCOMES.has(draft.outcome_detail)}
                  value={draft.outcome_detail ? draft.next_followup_at : draft.appointment_datetime}
                  onChange={(event) => updateDraft(
                    lead.id,
                    draft.outcome_detail ? 'next_followup_at' : 'appointment_datetime',
                    event.target.value,
                  )}
                />
              </label>}
              {draft.response === 'not_interested' && !draft.outcome_detail && <label>Reason for decline
                <input required value={draft.reason_for_decline} onChange={(event) => updateDraft(lead.id, 'reason_for_decline', event.target.value)} />
              </label>}
              {draft.response === 'registered' && draft.outcome_detail !== 'already_onboarded_by_another_rep' && <details className="sales-registration-documents">
                <summary>Registration documents ({completedDocuments}/{REGISTRATION_DOCUMENTS.length})</summary>
                {REGISTRATION_DOCUMENTS.map(([key, label]) => <label className="sales-lead-checkbox" key={key}>
                  <input type="checkbox" checked={Boolean(documents[key])} onChange={(event) => updateDocument(lead.id, key, event.target.checked)} /> {label}
                </label>)}
                {REGISTRATION_DOCUMENTS.some(([key]) => !documents[key]) && <label>Reason registration is incomplete
                  <textarea required rows="1" value={draft.reason_for_incompleteness} onChange={(event) => updateDraft(lead.id, 'reason_for_incompleteness', event.target.value)} />
                </label>}
              </details>}
              <label>Call notes<textarea rows="1" value={draft.notes} onChange={(event) => updateDraft(lead.id, 'notes', event.target.value)} /></label>
              {lead.registration && <small className={lead.registration.status === 'COMPLETE' ? 'is-complete' : 'is-incomplete'}>
                Registration {lead.registration.status}{lead.registration.reason_for_incompleteness ? `: ${lead.registration.reason_for_incompleteness}` : ''}
              </small>}
              <details className="sales-lead-call-history">
                <summary>Call history ({calls.length})</summary>
                {calls.length ? calls.map((call) => <div key={call.id}>
                  <strong className={`sales-lead-response-tag is-${call.response}`}>{responseLabel(call.response)}</strong>
                  <small>{call.contact_date} ({call.contact_day}) · {call.contact_time} · {call.contacted_by_name}</small>
                  {call.notes && <small>{call.notes}</small>}
                  {call.reason_for_decline && <small>Decline reason: {call.reason_for_decline}</small>}
                  {call.appointment_datetime && <small>Appointment: {new Date(call.appointment_datetime).toLocaleString()}</small>}
                </div>) : <p>No calls have been logged.</p>}
              </details>
              <details className="sales-lead-escalation">
                <summary>Escalate to management</summary>
                <label>Route to
                  <select
                    aria-label={`Escalation level for ${lead.lead_name}`}
                    value={(escalationDrafts[lead.id] || {}).level || 'team_leader'}
                    onChange={(event) => setEscalationDrafts((current) => ({
                      ...current,
                      [lead.id]: {
                        ...(current[lead.id] || { level: 'team_leader', reason: '' }),
                        level: event.target.value,
                      },
                    }))}
                  >
                    <option value="team_leader">Team Leader</option>
                    <option value="department_manager">Department Manager</option>
                    <option value="general_manager">General Manager</option>
                  </select>
                </label>
                <label>Reason and client context
                  <textarea
                    required
                    maxLength="2000"
                    aria-label={`Escalation reason for ${lead.lead_name}`}
                    value={(escalationDrafts[lead.id] || {}).reason || ''}
                    onChange={(event) => setEscalationDrafts((current) => ({
                      ...current,
                      [lead.id]: {
                        ...(current[lead.id] || { level: 'team_leader', reason: '' }),
                        reason: event.target.value,
                      },
                    }))}
                  />
                </label>
                <button
                  type="button"
                  className="leave-secondary-button sales-lead-escalate-button"
                  disabled={busy || !(escalationDrafts[lead.id] || {}).reason?.trim()}
                  onClick={() => escalateLead(lead)}
                >Send escalation</button>
              </details>
            </td>
            <td>
              <div className="sales-lead-row-actions">
                <button
                  type="button"
                  className="leave-primary-button sales-lead-save-call"
                  aria-label={`Save call for ${lead.lead_name}`}
                  disabled={busy || !isLeadEligible(lead)}
                  onClick={() => saveOutcome(lead)}
                >
                  Save call
                </button>
                {capabilities.can_send_sms && <button
                  type="button"
                  className="leave-secondary-button sales-lead-send-sms"
                  aria-label={`Send Message to ${lead.lead_name}`}
                  disabled={smsSubmitting || !lead.can_send_sms}
                  onClick={() => openSmsComposer([lead])}
                >Send Message</button>}
                {canManage && <>
                  <button type="button" className="leave-secondary-button" aria-label={`View ${lead.lead_name}`} onClick={() => setViewingLead(lead)}>View</button>
                  <button type="button" className="leave-secondary-button" aria-label={`Edit ${lead.lead_name}`} onClick={() => openLeadEditor(lead)}>Edit</button>
                  <button type="button" className="sales-lead-delete-button" aria-label={`Archive ${lead.lead_name}`} disabled={busy} onClick={() => deleteLead(lead)}>Archive</button>
                </>}
              </div>
            </td>
          </tr>;
        })}</tbody>
      </table>
      {!visibleLeads.length && !loadError && <p className="sales-lead-empty">{filteredLeads.length
        ? queueView === 'active'
          ? 'All assigned leads have been contacted. Check Contacted clients for their shared history.'
          : 'No contacted clients match the table filters.'
        : leads.length
          ? 'No leads match the table filters.'
          : canManage ? 'No leads uploaded yet. Upload or distribute a lead list to start telesales.' : 'No leads are assigned to your calling queue yet. Contact your manager to get leads assigned.'}</p>}
    </div>}
    {capabilities.can_send_sms && <section className="sales-lead-sms-history" aria-label="My SMS campaigns">
      <div className="sales-lead-sms-heading">
        <div><p className="leave-kicker">SMS DELIVERY</p><h4>My SMS campaigns</h4></div>
        <button type="button" className="leave-secondary-button" onClick={refreshSmsCampaigns}>Refresh statuses</button>
      </div>
      {smsCampaigns.length ? <div className="sales-lead-sms-campaigns">
        {smsCampaigns.map((campaign) => <article key={campaign.id}>
          <div>
            <strong>{campaign.name}</strong>
            <span>{campaign.status} · {campaign.recipient_count} recipients · {campaign.sent_count} sent · {campaign.failed_count} failed</span>
            {campaign.scheduled_at && <small>Scheduled: {new Date(campaign.scheduled_at).toLocaleString()}</small>}
          </div>
          <button type="button" className="leave-secondary-button" onClick={() => viewSmsDeliveries(campaign.id)}>Delivery details</button>
        </article>)}
      </div> : <p className="sales-lead-empty">No SMS campaigns yet.</p>}
      {smsError && !smsComposerOpen && <p role="alert">{smsError}</p>}
      {activeSmsCampaignId && <div className="sales-lead-sms-deliveries">
        <h5>Recipient delivery outcomes</h5>
        {smsDeliveries.length ? smsDeliveries.map((delivery) => <article key={delivery.id}>
          <div><strong>{delivery.business_name}</strong><span>{delivery.recipient_name} · {delivery.phone_number}</span></div>
          <strong className={`sales-lead-sms-status is-${delivery.status.toLowerCase()}`}>{delivery.status}</strong>
          <small>{delivery.error_message || delivery.provider_reference || (delivery.sent_at ? `Sent ${new Date(delivery.sent_at).toLocaleString()}` : 'Waiting for delivery')}</small>
        </article>) : <p>Delivery records are being prepared.</p>}
      </div>}
    </section>}
    {smsComposerOpen && <div className="sales-lead-modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !smsSubmitting) setSmsComposerOpen(false);
    }}>
      <form className="sales-lead-modal sales-lead-sms-composer" role="dialog" aria-modal="true" aria-labelledby="sales-lead-sms-title" onSubmit={submitSmsCampaign}>
        <div className="sales-lead-modal-heading">
          <div><p className="leave-kicker">SALES &amp; MARKETING SMS</p><h4 id="sales-lead-sms-title">Send message to {smsRecipientIds.length} assigned {smsRecipientIds.length === 1 ? 'lead' : 'leads'}</h4></div>
          <button type="button" className="leave-text-button" disabled={smsSubmitting} onClick={() => setSmsComposerOpen(false)}>Close</button>
        </div>
        <p>Business name, your name and contact number are inserted for each recipient.</p>
        <label>Message
          <textarea
            required
            maxLength="3000"
            rows="7"
            value={smsMessage}
            onChange={(event) => setSmsMessage(event.target.value)}
          />
        </label>
        <small>Personalization fields: <code>{'{{business_name}}'}</code>, <code>{'{{representative_name}}'}</code>, <code>{'{{representative_phone}}'}</code>.</small>
        <label>Schedule delivery (optional)
          <input
            type="datetime-local"
            value={smsScheduledAt}
            onChange={(event) => setSmsScheduledAt(event.target.value)}
          />
        </label>
        {smsError && <p role="alert">{smsError}</p>}
        <div className="sales-lead-modal-actions">
          <button type="button" className="leave-secondary-button" disabled={smsSubmitting} onClick={() => setSmsComposerOpen(false)}>Cancel</button>
          <button type="submit" className="leave-primary-button" disabled={smsSubmitting || !smsMessage.trim()}>
            {smsSubmitting ? 'Saving…' : smsScheduledAt ? 'Schedule SMS' : 'Send SMS now'}
          </button>
        </div>
      </form>
    </div>}
  </section>;
}
