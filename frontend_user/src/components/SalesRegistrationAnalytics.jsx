import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { apiUrl } from '../services/apiConfig';
import { getAuthToken, refreshAuthToken } from '../services/authStorage';
import MFloatTableTools from './MFloatTableTools';
import './MFloatModule.css';
import './SalesRegistrationAnalytics.css';

const endpoint = '/api/sales/analytics/registrations';
const detailEndpoint = '/api/sales/analytics/registration-records';
const performanceEndpoint = '/api/sales/analytics/employee-performance';
const categoryLabels = { agent: 'M-Pesa Agent / Dealer', sub_agent: 'M-Pesa Sub-Agent' };
const emptyDetailFilters = {};
const documentLabels = {
  business_permit: 'Business permit',
  individual_kra_pin: 'Individual KRA PIN',
  six_months_commission: 'Six months commission statement',
  subagent_agent_contract: 'Contract between Sub-Agent and Agent',
  owner_national_id: 'National ID of the owner',
  sign_contract: 'Signed contract',
  certificate_of_incorporation: 'Certificate of incorporation / registration',
  company_kra_pin: 'Company / applicable owner KRA PIN',
  owners_directors_national_ids: 'National IDs of owners / directors',
  cr12_directors: 'CR12 for directors',
};
const reminderContactFooter = 'Send documents to infor@okoafloat.com. For more info,visit:www.okoafloat.com. Customer care: +254 703 777 555';
const legacyReminderContactFooter = 'Send documents to infor@okoafloat.com. More info: https://www.okoafloat.com/. Customer care (24/7): +254 703 777 555 | info@okoafloat.com.';
const withReminderContactFooter = (message) => {
  const normalizedMessage = message.replace(legacyReminderContactFooter, '').trimEnd();
  return normalizedMessage.includes(reminderContactFooter)
    ? normalizedMessage
    : `${normalizedMessage}\n\n${reminderContactFooter}`;
};
const defaultReminderTemplate = withReminderContactFooter('Hello {agent_name}, this is a reminder from Okoa Float. Your {agent_category} registration is incomplete. Please submit the remaining document(s): {missing_documents}. Thank you.');
const estimateSmsSegments = (message) => (
  message.length <= 160 ? 1 : Math.ceil(message.length / 153)
);
const personalizeReminderMessage = (record, template) => {
  const missingDocuments = (record.missing_requirements || []).map((item) => {
    const key = typeof item === 'string' ? item : item.key;
    return documentLabels[key] || String(key || '').replaceAll('_', ' ');
  }).join(', ');
  return withReminderContactFooter(template)
    .replaceAll('{agent_name}', record.business_owner_name || record.agent_name || 'there')
    .replaceAll('{agent_category}', (record.category_label || categoryLabel(record.customer_type) || 'M-Pesa agent').toLowerCase())
    .replaceAll('{missing_documents}', missingDocuments);
};
const registrationFollowUpColumns = [
  { label: 'Agent / Sub-Agent', value: (row) => row.business_owner_name || row.agent_name },
  { label: 'Customer type', value: (row) => categoryLabel(row.customer_type) },
  { label: 'Agent number', value: (row) => row.agent_number },
  { label: 'Store number', value: (row) => row.store_number },
  { label: 'Registered by', value: (row) => row.employee_name },
  { label: 'Registration date', value: (row) => row.registration_date },
  { label: 'Documents submitted', value: (row) => (row.documents || []).filter((item) => item.submitted).map((item) => item.label || documentLabels[item.key] || item.key).join(', ') },
  { label: 'Documents missing', value: (row) => (row.missing_requirements || []).map((item) => { const key = typeof item === 'string' ? item : item.key; return documentLabels[key] || String(key || '').replaceAll('_', ' '); }).join(', ') },
  { label: 'Status', value: (row) => registrationStatusLabel(row.registration_status) },
];
const percentage = (value) => `${Number(value || 0).toFixed(1)}%`;
const selectedCategory = (value) => value === 'sub_agent' ? 'sub_agent' : value === 'agent' ? 'agent' : '';
const categoryLabel = (value) => categoryLabels[value] || value;
const registrationStatusLabel = (value) => ({
  COMPLETE: 'Complete registration',
  INCOMPLETE: 'Incomplete registration',
  NOT_STARTED: 'Registration not started',
}[String(value || '').toUpperCase()] || 'Registration status not recorded');
const documentLabel = (item) => {
  const key = typeof item === 'string' ? item : item?.key;
  return documentLabels[key] || String(key || '').replaceAll('_', ' ');
};

function queryString(values) {
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  });
  return params.toString();
}

async function request(url, { method = 'GET', body } = {}) {
  const send = () => fetch(apiUrl(url), {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  let response = await send();
  if (response.status === 401 && await refreshAuthToken()) response = await send();
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error?.message || payload.error || 'Unable to load registration analytics.');
  return payload.data;
}

function downloadRegistrationRows(rows, employeeName, format) {
  const columns = [
    ['Representative', (row) => row.employee_name],
    ['Client', (row) => row.business_owner_name || row.agent_name],
    ['Customer type', (row) => categoryLabel(row.customer_type)],
    ['Agent number', (row) => row.agent_number],
    ['Store number', (row) => row.store_number],
    ['Location', (row) => row.business_location],
    ['Visit date', (row) => row.date_visited],
    ['Registration date', (row) => row.registration_date],
    ['Completion date', (row) => row.completion_date],
    ['Status', (row) => registrationStatusLabel(row.registration_status)],
    ['Documents submitted', (row) => (row.documents || []).filter((document) => document.submitted).map((document) => document.label).join(', ')],
    ['Documents missing', (row) => (row.missing_requirements || []).map(documentLabel).join(', ')],
    ['Follow-up done', (row) => row.follow_up_done ? 'Yes' : 'No'],
    ['Follow-up date', (row) => row.follow_up_at],
    ['Follow-up details', (row) => row.follow_up_details],
    ['Notes', (row) => row.notes],
  ];
  const spreadsheetValue = (value) => {
    if (value === null || value === undefined) return '';
    const text = String(value);
    return /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  };
  const sheet = XLSX.utils.aoa_to_sheet([
    columns.map(([label]) => label),
    ...rows.map((row) => columns.map(([, value]) => spreadsheetValue(value(row)))),
  ]);
  if (format === 'xlsx') {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Registrations');
    XLSX.writeFile(workbook, `${employeeName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-registrations.xlsx`);
    return;
  }
  const csv = XLSX.utils.sheet_to_csv(sheet);
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${employeeName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-registrations.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function Table({ children, className = '' }) {
  return <div className={`registration-analytics-table-wrap ${className}`}>
    <table className="registration-analytics-table">{children}</table>
  </div>;
}

function Paginator({ page, pages, onChange }) {
  if (pages < 2) return null;
  return <nav className="registration-analytics-pagination" aria-label="Analytics table pages">
    <button type="button" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</button>
    <span>Page {page} of {pages}</span>
    <button type="button" disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</button>
  </nav>;
}

function ClientDetailModal({ selection, baseFilters, onClose, onRestored, canSendReminders = false }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState({ rows: [], page: 1, per_page: 25, total_rows: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reminderState, setReminderState] = useState({});
  const [reminderDrafts, setReminderDrafts] = useState({});
  const [restoreState, setRestoreState] = useState({});
  const detailFilters = selection.filters || emptyDetailFilters;
  const mergedFilters = useMemo(() => {
    const defaults = selection.completionDateBasis ? {} : baseFilters;
    const merged = { ...defaults, ...detailFilters };
    if (!selection.completionDateBasis && baseFilters.from && detailFilters.from) {
      merged.from = baseFilters.from > detailFilters.from ? baseFilters.from : detailFilters.from;
    }
    if (!selection.completionDateBasis && baseFilters.to && detailFilters.to) {
      merged.to = baseFilters.to < detailFilters.to ? baseFilters.to : detailFilters.to;
    }
    return merged;
  }, [baseFilters, detailFilters, selection.completionDateBasis]);
  const query = useMemo(() => queryString({
    ...mergedFilters,
    search: search || baseFilters.search,
    page,
    per_page: 25,
  }), [baseFilters.search, mergedFilters, page, search]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    request(`${detailEndpoint}?${query}`)
      .then((data) => active && setResult(data || { rows: [], page: 1, per_page: 25, total_rows: 0 }))
      .catch((requestError) => active && setError(requestError.message))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [query]);

  useEffect(() => {
    const closeOnEscape = (event) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  const pages = Math.max(1, Math.ceil(result.total_rows / result.per_page));
  const activeFilters = Object.entries(mergedFilters)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key.replaceAll('_', ' ')}: ${categoryLabels[value] || value}`);

  return <div className="registration-detail-backdrop" onMouseDown={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}>
    <section className="registration-detail-modal" role="dialog" aria-modal="true" aria-labelledby="registration-detail-title">
      <header className="registration-detail-header">
        <div><p className="leave-kicker">REGISTRATION RECORDS</p><h2 id="registration-detail-title">{selection.title}</h2><p>{loading ? 'Loading records…' : `${result.total_rows} matching records`}</p></div>
        <button type="button" className="registration-detail-close" onClick={onClose} aria-label="Close client records">Close</button>
      </header>
      {selection.calculation && <div className="registration-detail-calculation">
        <strong>Calculation</strong>
        <span>{selection.calculation}</span>
        {selection.numerator !== undefined && <span>Numerator: {selection.numerator} · Denominator: {selection.denominator}</span>}
      </div>}
      <div className="registration-detail-filters">
        <label>Search matching clients<input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Name, number, location, or officer" /></label>
        {activeFilters.length > 0 && <p><strong>Active filters:</strong> {activeFilters.join(' · ')}</p>}
      </div>
      {error && <div role="alert" className="registration-analytics-error">{error}</div>}
      {loading ? <div className="registration-analytics-state" role="status">Loading client records…</div>
        : result.rows.length === 0 ? <div className="registration-analytics-state">No client records match this selection.</div>
          : <div className="registration-detail-records">
            {result.rows.map((record) => <article className="registration-detail-record" key={record.id}>
              <header><div><h3>{record.client_name || record.agent_name || 'Client'}</h3><span>{record.category_label || categoryLabel(record.customer_type) || record.customer_type}</span></div><span className={`registration-status-chip is-${String(record.registration_status || 'not_started').toLowerCase()}`}>{record.registration_status === 'COMPLETE' ? 'Complete' : record.registration_status === 'INCOMPLETE' ? 'Incomplete' : 'Not started'}</span></header>
              <dl>
                <div><dt>Agent number</dt><dd>{record.agent_number || 'Not recorded'}</dd></div>
                <div><dt>Store number</dt><dd>{record.store_number || 'Not recorded'}</dd></div>
                <div><dt>Business location</dt><dd>{record.business_location || 'Not recorded'}</dd></div>
                <div><dt>Registered by</dt><dd>{record.employee_name || 'Not recorded'}</dd></div>
                <div><dt>Visit date</dt><dd>{record.date_visited || 'Not recorded'}</dd></div>
                <div><dt>Registration date</dt><dd>{record.registration_date || 'Not recorded'}</dd></div>
                <div><dt>Completion date</dt><dd>{record.completion_date || 'Not recorded'}</dd></div>
                <div><dt>Follow-up</dt><dd>{record.follow_up_done ? 'Done' : 'Not recorded'}</dd></div>
                <div><dt>Follow-up date</dt><dd>{record.follow_up_at || 'Not recorded'}</dd></div>
                {record.follow_up_details && <div><dt>Follow-up details</dt><dd>{record.follow_up_details}</dd></div>}
                {record.is_archived && <div><dt>Archived</dt><dd>{record.archived_at || 'Archived'}</dd></div>}
                {record.witness_name && <div><dt>Contract witness</dt><dd>{record.witness_name}</dd></div>}
                {record.witness_id_number && <div><dt>Witness ID</dt><dd>{record.witness_id_number}</dd></div>}
                {record.witness_phone && <div><dt>Witness phone</dt><dd>{record.witness_phone}</dd></div>}
                {record.notes && <div className="registration-detail-notes"><dt>Remarks</dt><dd>{record.notes}</dd></div>}
              </dl>
              {record.documents?.length > 0 && <div className="registration-detail-documents"><strong>Required documents</strong><ul>
                {record.documents.map((document) => <li key={document.key} className={document.submitted ? 'is-submitted' : 'is-pending'}>
                  <span>{document.label || documentLabels[document.key] || document.key}</span><b>{document.submitted ? 'Submitted' : document.applicable === false ? 'Not applicable' : 'Pending'}</b>
                </li>)}
              </ul></div>}
              {record.missing_requirements?.length > 0 && <p className="registration-detail-missing"><strong>Outstanding requirements:</strong> {record.missing_requirements.map((item) => documentLabels[item] || String(item).replaceAll('_', ' ')).join(', ')}</p>}
              {record.is_archived && <div className="registration-reminder-actions">
                <button
                  type="button"
                  className="registration-detail-close"
                  disabled={restoreState[record.id]?.restoring}
                  onClick={async () => {
                    setRestoreState((current) => ({ ...current, [record.id]: { restoring: true } }));
                    try {
                      await request(`/api/sales/analytics/registration-records/${record.id}/restore`, { method: 'POST' });
                      setResult((current) => ({
                        ...current,
                        rows: current.rows.filter((item) => item.id !== record.id),
                        total_rows: Math.max(0, current.total_rows - 1),
                      }));
                      onRestored?.();
                    } catch (restoreError) {
                      setRestoreState((current) => ({
                        ...current,
                        [record.id]: { error: restoreError.message || 'Unable to restore registration.' },
                      }));
                    }
                  }}
                >{restoreState[record.id]?.restoring ? 'Restoring…' : 'Restore registration'}</button>
                {restoreState[record.id]?.error && <span role="alert">{restoreState[record.id].error}</span>}
              </div>}
              {canSendReminders && record.registration_status === 'INCOMPLETE' && record.missing_requirements?.length > 0 && (
                <div className="registration-reminder-actions">
                  {record.has_contact_phone ? <>
                    {!reminderDrafts[record.id] && <button
                      type="button"
                      className="registration-reminder-button"
                      onClick={() => setReminderDrafts((current) => ({
                        ...current,
                        [record.id]: withReminderContactFooter(`Hello ${record.business_owner_name || record.agent_name || 'there'}, this is a reminder from Okoa Float. Your ${(record.category_label || categoryLabel(record.customer_type) || 'M-Pesa agent').toLowerCase()} registration is incomplete. Please submit the remaining document(s): ${record.missing_requirements.map((item) => documentLabels[item] || String(item).replaceAll('_', ' ')).join(', ')}. Thank you.`),
                      }))}
                    >Send message</button>}
                    {reminderDrafts[record.id] !== undefined && <div className="registration-reminder-composer">
                      <div><strong>SMS reminder</strong><span>To the client’s registered phone number</span></div>
                      <label>Message<textarea
                        maxLength={500}
                        value={reminderDrafts[record.id]}
                        onChange={(event) => setReminderDrafts((current) => ({
                          ...current,
                          [record.id]: event.target.value,
                        }))}
                      /></label>
                      <div className="registration-reminder-composer-actions">
                        <button type="button" className="registration-detail-close" onClick={() => setReminderDrafts((current) => {
                          const next = { ...current };
                          delete next[record.id];
                          return next;
                        })}>Cancel</button>
                        <button
                          type="button"
                          className="registration-reminder-button"
                          disabled={reminderState[record.id]?.sending || !reminderDrafts[record.id].trim()}
                          onClick={async () => {
                      const recordId = record.id;
                      setReminderState((current) => ({
                        ...current,
                        [recordId]: { sending: true, message: '' },
                      }));
                      try {
                        const send = () => fetch(apiUrl(`/api/sales/analytics/registration-records/${recordId}/reminder`), {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            ...(getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {}),
                          },
                          body: JSON.stringify({ message: reminderDrafts[recordId] }),
                        });
                        let response = await send();
                        if (response.status === 401 && await refreshAuthToken()) response = await send();
                        const payload = await response.json().catch(() => ({}));
                        if (!response.ok) throw new Error(payload.error?.message || 'Unable to send reminder.');
                        setReminderState((current) => ({
                          ...current,
                          [recordId]: {
                            sending: false,
                            message: payload.data?.sms_sent
                              ? 'SMS reminder sent.'
                              : payload.data?.sms_detail || 'SMS delivery failed.',
                            type: payload.data?.sms_sent ? 'success' : 'error',
                          },
                        }));
                      } catch (requestError) {
                        setReminderState((current) => ({
                          ...current,
                          [recordId]: { sending: false, message: requestError.message, type: 'error' },
                        }));
                      }
                    }}
                        >
                          {reminderState[record.id]?.sending ? 'Sending…' : 'Send SMS'}
                        </button>
                      </div>
                    </div>}
                  </> : <p className="registration-reminder-unavailable">No client phone number is recorded, so an SMS reminder cannot be sent.</p>}
                  {reminderState[record.id]?.message && (
                    <span
                      className={`registration-reminder-delivery-feedback is-${reminderState[record.id].type || 'success'}`}
                      role={reminderState[record.id].type === 'error' ? 'alert' : 'status'}
                    >
                      {reminderState[record.id].message}
                    </span>
                  )}
                </div>
              )}
            </article>)}
          </div>}
      {!loading && result.total_rows > 0 && <Paginator page={page} pages={pages} onChange={setPage} />}
    </section>
  </div>;
}

export function RegistrationFollowUpTable({ filters = emptyDetailFilters, refreshKey = 0 }) {
  const [records, setRecords] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('incomplete');
  const [columnFilters, setColumnFilters] = useState({
    agent: '',
    category: '',
    employee: '',
    registrationFrom: '',
    registrationTo: '',
    submitted: '',
    missing: '',
  });
  const [employeeSuggestionsOpen, setEmployeeSuggestionsOpen] = useState(false);
  const [activeEmployeeSuggestion, setActiveEmployeeSuggestion] = useState(0);
  const [expandedId, setExpandedId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editDraft, setEditDraft] = useState({});
  const [actionBusyId, setActionBusyId] = useState(null);
  const [messageTemplate, setMessageTemplate] = useState(defaultReminderTemplate);
  const [savedTemplates, setSavedTemplates] = useState([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [templateName, setTemplateName] = useState('Incomplete registration reminder');
  const [messageEditing, setMessageEditing] = useState(false);
  const [showMessagePreview, setShowMessagePreview] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [showComposer, setShowComposer] = useState(false);
  const [progress, setProgress] = useState('');
  const [confirmSend, setConfirmSend] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setTemplatesLoading(true);
    request('/api/sales/analytics/registration-reminder-templates')
      .then((templates) => {
        if (active) setSavedTemplates(Array.isArray(templates) ? templates : []);
      })
      .catch((requestError) => {
        if (active) setFeedback({ type: 'error', text: requestError.message || 'Unable to load saved reminder templates.' });
      })
      .finally(() => active && setTemplatesLoading(false));
    return () => { active = false; };
  }, []);

  const queryFilters = useMemo(() => ({
    from: filters.from,
    to: filters.to,
    category: selectedCategory(filters.category),
    employee_id: filters.employee_id,
    location: filters.location,
    search: filters.search,
    day: filters.day,
    month: filters.month,
    year: filters.year,
    metric: statusFilter === 'all' ? 'visited' : statusFilter,
  }), [filters, statusFilter]);
  const filterQuery = useMemo(() => queryString(queryFilters), [queryFilters]);
  const employeeSuggestions = useMemo(() => {
    const query = columnFilters.employee.trim().toLocaleLowerCase();
    if (!query) return [];
    return [...new Set(records.map((record) => String(record.employee_name || '').trim()).filter(Boolean))]
      .filter((name) => name.toLocaleLowerCase().includes(query))
      .sort((first, second) => {
        const firstStartsWithQuery = first.toLocaleLowerCase().startsWith(query);
        const secondStartsWithQuery = second.toLocaleLowerCase().startsWith(query);
        return Number(secondStartsWithQuery) - Number(firstStartsWithQuery) || first.localeCompare(second);
      })
      .slice(0, 8);
  }, [records, columnFilters.employee]);

  const clearFilteredSelection = () => {
    setSelectedIds([]);
    setShowComposer(false);
    setConfirmSend(false);
    setFeedback(null);
  };
  const updateColumnFilter = (key, value) => {
    setColumnFilters((current) => ({ ...current, [key]: value }));
    clearFilteredSelection();
  };
  const updateStatusFilter = (value) => {
    setStatusFilter(value);
    setEmployeeSuggestionsOpen(false);
    clearFilteredSelection();
  };
  const chooseEmployeeSuggestion = (name) => {
    updateColumnFilter('employee', name);
    setEmployeeSuggestionsOpen(false);
    setActiveEmployeeSuggestion(0);
  };
  const handleEmployeeFilterKeyDown = (event) => {
    if (event.key === 'Escape') {
      setEmployeeSuggestionsOpen(false);
      return;
    }
    if (!employeeSuggestions.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setEmployeeSuggestionsOpen(true);
      setActiveEmployeeSuggestion((current) => Math.min(current + 1, employeeSuggestions.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setEmployeeSuggestionsOpen(true);
      setActiveEmployeeSuggestion((current) => Math.max(current - 1, 0));
    } else if (event.key === 'Enter' && employeeSuggestionsOpen) {
      event.preventDefault();
      chooseEmployeeSuggestion(employeeSuggestions[activeEmployeeSuggestion] || employeeSuggestions[0]);
    }
  };

  useEffect(() => {
    let active = true;
    const loadRecords = async () => {
      setLoading(true);
      setError('');
      setSelectedIds([]);
      setShowComposer(false);
      setExpandedId(null);
      setEditingId(null);
      try {
        const allRecords = [];
        let totalRows = Infinity;
        for (let page = 1; allRecords.length < totalRows; page += 1) {
          const query = queryString({
            ...queryFilters,
            page,
            per_page: 100,
          });
          const data = await request(`${detailEndpoint}?${query}`);
          const pageRows = Array.isArray(data?.rows) ? data.rows : [];
          allRecords.push(...pageRows);
          totalRows = Number(data?.total_rows) || 0;
          if (!pageRows.length) break;
        }
        if (active) setRecords(allRecords);
      } catch (requestError) {
        if (active) setError(requestError.message || 'Unable to load registration records.');
      } finally {
        if (active) setLoading(false);
      }
    };
    loadRecords();
    return () => { active = false; };
  }, [filterQuery, queryFilters, refreshKey]);

  const filteredRecords = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase();
    const agentFilter = columnFilters.agent.trim().toLocaleLowerCase();
    const employeeFilter = columnFilters.employee.trim().toLocaleLowerCase();
    const submittedFilter = columnFilters.submitted.trim().toLocaleLowerCase();
    const missingFilter = columnFilters.missing.trim().toLocaleLowerCase();
    return records.filter((record) => {
      const submitted = (record.documents || [])
        .filter((document) => document.submitted)
        .map((document) => document.label || documentLabels[document.key] || document.key)
        .join(' ');
      const missing = (record.missing_requirements || []).map(documentLabel).join(' ');
      const registrationDate = String(record.registration_date || '').slice(0, 10);
      const searchableValues = [
        record.agent_name,
        record.business_owner_name,
        record.agent_number,
        record.store_number,
        record.business_location,
        record.employee_name,
        categoryLabel(record.customer_type),
        record.registration_date,
        registrationStatusLabel(record.registration_status),
        submitted,
        missing,
      ].map((value) => String(value || '').toLocaleLowerCase());

      return (!normalizedSearch || searchableValues.some((value) => value.includes(normalizedSearch)))
        && (!agentFilter || [
          record.agent_name,
          record.business_owner_name,
          record.agent_number,
          record.store_number,
        ].some((value) => String(value || '').toLocaleLowerCase().includes(agentFilter)))
        && (!columnFilters.category || record.customer_type === columnFilters.category)
        && (!employeeFilter || String(record.employee_name || '').toLocaleLowerCase().includes(employeeFilter))
        && (!columnFilters.registrationFrom || (
          registrationDate && registrationDate >= columnFilters.registrationFrom
        ))
        && (!columnFilters.registrationTo || (
          registrationDate && registrationDate <= columnFilters.registrationTo
        ))
        && (!submittedFilter || submitted.toLocaleLowerCase().includes(submittedFilter))
        && (!missingFilter || missing.toLocaleLowerCase().includes(missingFilter));
    });
  }, [records, search, columnFilters]);
  const smsEligibleRecords = filteredRecords.filter((record) => (
    record.registration_status === 'INCOMPLETE'
    && record.has_contact_phone
    && record.missing_requirements?.length > 0
  ));
  const allVisibleSelected = smsEligibleRecords.length > 0
    && smsEligibleRecords.every((record) => selectedIds.includes(record.id));
  const selectedRecords = filteredRecords.filter((record) => selectedIds.includes(record.id));
  const personalizedMessages = useMemo(() => selectedRecords.map((record) => ({
    record,
    message: personalizeReminderMessage(record, messageTemplate),
  })), [messageTemplate, selectedRecords]);
  const totalEstimatedSegments = personalizedMessages.reduce(
    (total, item) => total + estimateSmsSegments(item.message),
    0,
  );

  const updateRegistration = async (record) => {
    setActionBusyId(record.id);
    setFeedback(null);
    try {
      const send = () => fetch(apiUrl(`/api/sales/reports/${record.id}`), {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {}),
        },
        body: JSON.stringify(editDraft),
      });
      let response = await send();
      if (response.status === 401 && await refreshAuthToken()) response = await send();
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error?.message || 'Unable to update registration.');
      setRecords((current) => current.map((item) => item.id === record.id
        ? { ...item, ...editDraft, has_contact_phone: Boolean(editDraft.contact_phone) }
        : item));
      setEditingId(null);
      setExpandedId(null);
      setFeedback({ type: 'success', text: `${record.agent_name || 'Registration'} updated.` });
    } catch (requestError) {
      setFeedback({ type: 'error', text: requestError.message || 'Unable to update registration.' });
    } finally {
      setActionBusyId(null);
    }
  };

  const deleteRegistration = async (record) => {
    if (!window.confirm(`Delete the registration record for ${record.agent_name || 'this client'}? This cannot be undone.`)) return;
    setActionBusyId(record.id);
    setFeedback(null);
    try {
      const send = () => fetch(apiUrl(`/api/sales/reports/${record.id}`), {
        method: 'DELETE',
        headers: getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {},
      });
      let response = await send();
      if (response.status === 401 && await refreshAuthToken()) response = await send();
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error?.message || 'Unable to delete registration.');
      setRecords((current) => current.filter((item) => item.id !== record.id));
      setSelectedIds((current) => current.filter((id) => id !== record.id));
      setExpandedId(null);
      setEditingId(null);
      setFeedback({ type: 'success', text: `${record.agent_name || 'Registration'} deleted.` });
    } catch (requestError) {
      setFeedback({ type: 'error', text: requestError.message || 'Unable to delete registration.' });
    } finally {
      setActionBusyId(null);
    }
  };

  const toggleRegistrationDetails = (recordId) => {
    setExpandedId((current) => current === recordId ? null : recordId);
    setEditingId(null);
    setFeedback(null);
  };

  const startEditingRegistration = (record) => {
    if (editingId === record.id) {
      setEditingId(null);
      setExpandedId(null);
      return;
    }
    setExpandedId(record.id);
    setEditingId(record.id);
    setEditDraft({
      agent_name: record.agent_name || '',
      agent_number: record.agent_number || '',
      store_number: record.store_number || '',
      business_owner_name: record.business_owner_name || '',
      contact_phone: record.contact_phone || '',
      business_location: record.business_location || '',
      registration_date: record.registration_date || '',
    });
    setFeedback(null);
  };

  const sendMessageToRecord = (record) => {
    if (
      record.registration_status !== 'INCOMPLETE'
      || !record.has_contact_phone
      || !record.missing_requirements?.length
    ) return;
    setSelectedIds([record.id]);
    setShowComposer(true);
    setConfirmSend(false);
    setFeedback(null);
  };

  const toggleAllVisible = (checked) => {
    setConfirmSend(false);
    setSelectedIds((current) => {
      const visibleIds = new Set(smsEligibleRecords.map((record) => record.id));
      const remaining = current.filter((id) => !visibleIds.has(id));
      return checked ? [...remaining, ...visibleIds] : remaining;
    });
  };

  const startNewMessage = () => {
    setSelectedTemplateId('');
    setTemplateName('');
    setMessageTemplate(defaultReminderTemplate);
    setMessageEditing(true);
    setShowMessagePreview(false);
    setConfirmSend(false);
    setFeedback(null);
  };

  const selectSavedTemplate = (templateId) => {
    const template = savedTemplates.find((item) => item.id === templateId);
    setSelectedTemplateId(template?.id || '');
    setTemplateName(template?.name || '');
    setMessageTemplate(withReminderContactFooter(template?.body || defaultReminderTemplate));
    setMessageEditing(true);
    setFeedback(null);
  };

  const saveNewTemplate = async () => {
    const name = templateName.trim();
    const body = withReminderContactFooter(messageTemplate.trim());
    if (!name || !body.trim()) {
      setFeedback({ type: 'error', text: 'Enter a template name and message before saving.' });
      return;
    }
    if (body.length > 500) {
      setFeedback({ type: 'error', text: 'The template including customer support details must not exceed 500 characters.' });
      return;
    }
    if (!body.includes('{missing_documents}')) {
      setFeedback({ type: 'error', text: 'Keep {missing_documents} in the message so each reminder lists the documents still needed.' });
      return;
    }
    setSavingTemplate(true);
    try {
      const template = await request('/api/sales/analytics/registration-reminder-templates', {
        method: 'POST',
        body: { name, body },
      });
      setSavedTemplates((current) => [template, ...current]);
      setSelectedTemplateId(template.id);
      setMessageTemplate(template.body);
      setFeedback({ type: 'success', text: 'Message template saved to your account.' });
    } catch (requestError) {
      setFeedback({ type: 'error', text: requestError.message || 'Unable to save reminder template.' });
    } finally {
      setSavingTemplate(false);
    }
  };

  const saveTemplateChanges = async () => {
    if (!selectedTemplateId) return;
    const name = templateName.trim();
    const body = withReminderContactFooter(messageTemplate.trim());
    if (!name || !body.trim()) {
      setFeedback({ type: 'error', text: 'Enter a template name and message before saving changes.' });
      return;
    }
    if (body.length > 500) {
      setFeedback({ type: 'error', text: 'The template including customer support details must not exceed 500 characters.' });
      return;
    }
    if (!body.includes('{missing_documents}')) {
      setFeedback({ type: 'error', text: 'Keep {missing_documents} in the message so each reminder lists the documents still needed.' });
      return;
    }
    setSavingTemplate(true);
    try {
      const template = await request(
        `/api/sales/analytics/registration-reminder-templates/${selectedTemplateId}`,
        { method: 'PATCH', body: { name, body } },
      );
      setSavedTemplates((current) => current.map((item) => item.id === template.id ? template : item));
      setMessageTemplate(template.body);
      setFeedback({ type: 'success', text: 'Message template changes saved to your account.' });
    } catch (requestError) {
      setFeedback({ type: 'error', text: requestError.message || 'Unable to save reminder template changes.' });
    } finally {
      setSavingTemplate(false);
    }
  };

  const deleteSavedTemplate = async () => {
    if (!selectedTemplateId) return;
    const template = savedTemplates.find((item) => item.id === selectedTemplateId);
    if (!window.confirm(`Delete the saved template "${template?.name || 'this template'}"?`)) return;
    setSavingTemplate(true);
    try {
      await request(`/api/sales/analytics/registration-reminder-templates/${selectedTemplateId}`, { method: 'DELETE' });
      setSavedTemplates((current) => current.filter((item) => item.id !== selectedTemplateId));
      startNewMessage();
      setFeedback({ type: 'success', text: 'Saved template deleted from your account.' });
    } catch (requestError) {
      setFeedback({ type: 'error', text: requestError.message || 'Unable to delete saved template.' });
    } finally {
      setSavingTemplate(false);
    }
  };

  const reviewSelectedReminders = () => {
    if (!selectedRecords.length || sending) return;
    if (!messageTemplate.includes('{missing_documents}')) {
      setFeedback({ type: 'error', text: 'Keep {missing_documents} in the message so each reminder lists the documents still needed.' });
      return;
    }

    const oversizedMessage = personalizedMessages.find(({ message }) => message.length > 500);
    if (oversizedMessage) {
      setFeedback({ type: 'error', text: `The personalized message for ${oversizedMessage.record.agent_name || 'a selected client'} exceeds 500 characters.` });
      return;
    }
    setConfirmSend(true);
    setFeedback(null);
  };

  const sendSelectedReminders = async () => {
    if (!selectedRecords.length || sending) return;
    setSending(true);
    setConfirmSend(false);
    setFeedback(null);
    const outcomes = [];
    for (let index = 0; index < personalizedMessages.length; index += 1) {
      const { record, message } = personalizedMessages[index];
      setProgress(`Sending ${index + 1} of ${personalizedMessages.length}…`);
      try {
        const send = () => fetch(apiUrl(`${detailEndpoint}/${record.id}/reminder`), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {}),
          },
          body: JSON.stringify({ message }),
        });
        let response = await send();
        if (response.status === 401 && await refreshAuthToken()) response = await send();
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error?.message || 'Unable to send reminder.');
        const smsSent = Boolean(payload.data?.sms_sent);
        outcomes.push({
          record,
          smsSent,
          error: smsSent ? null : payload.data?.sms_detail || 'SMS delivery failed.',
        });
      } catch (requestError) {
        outcomes.push({ record, error: requestError.message || 'Unable to send reminder.' });
      }
    }

    const failedIds = outcomes.filter((outcome) => outcome.error).map(({ record }) => record.id);
    const deliveredCount = outcomes.filter((outcome) => outcome.smsSent).length;
    const summary = [
      `${deliveredCount} SMS sent`,
      failedIds.length ? `${failedIds.length} failed delivery` : '',
    ].filter(Boolean).join(' · ');
    setSelectedIds(failedIds);
    setShowComposer(failedIds.length > 0);
    setFeedback({
      type: failedIds.length ? 'error' : 'success',
      text: summary || 'No reminders were sent.',
      failures: outcomes.filter((outcome) => outcome.error),
    });
    setProgress('');
    setSending(false);
  };

  const recordCountLabel = statusFilter === 'incomplete'
    ? `${records.length} incomplete`
    : `${records.length} ${records.length === 1 ? 'record' : 'records'}`;
  return <section className="sales-registration-analytics registration-follow-up" aria-label="Registration document follow-up">
    <header className="registration-follow-up-heading">
      <div>
        <p className="leave-kicker">DOCUMENT FOLLOW-UP</p>
        <h2>{statusFilter === 'incomplete' ? 'Incomplete Agent & Sub-Agent registrations' : 'Agent & Sub-Agent registration records'}</h2>
        <p>Filter registration details by status, representative, date, and document progress. SMS reminders are available for incomplete registrations.</p>
      </div>
      <strong>{recordCountLabel}</strong>
    </header>
    <MFloatTableTools
      tableName="Registration follow-up"
      rows={filteredRecords}
      columns={registrationFollowUpColumns}
      searchValue={search}
      onSearch={(value) => {
        setSearch(value);
        clearFilteredSelection();
      }}
      onError={(exportError) => setFeedback({ type: 'error', text: exportError.message || 'Unable to export registrations.' })}
      extraActions={<>
        <button type="button" className="registration-detail-close" onClick={() => toggleAllVisible(!allVisibleSelected)} disabled={!smsEligibleRecords.length || sending}>
          {allVisibleSelected ? 'Deselect visible' : 'Select eligible'}
        </button>
        <span className="registration-follow-up-selected-count">{selectedIds.length} selected</span>
        <button type="button" className="registration-reminder-button" onClick={() => {
          setShowComposer(true);
          setConfirmSend(false);
          setFeedback(null);
        }} disabled={!selectedIds.length || sending}>Send message</button>
        {selectedIds.length > 0 && <button type="button" className="registration-detail-close" onClick={() => {
          setSelectedIds([]);
          setShowComposer(false);
          setConfirmSend(false);
        }} disabled={sending}>Clear selection</button>}
      </>}
    />
    <div className="registration-follow-up-filters" aria-label="Registration column filters">
      <label>Agent / Sub-Agent
        <input type="search" value={columnFilters.agent} onChange={(event) => updateColumnFilter('agent', event.target.value)} placeholder="Name, agent number, or store" />
      </label>
      <label>Customer type
        <select value={columnFilters.category} onChange={(event) => updateColumnFilter('category', event.target.value)}>
          <option value="">All types</option>
          <option value="agent">Agent</option>
          <option value="sub_agent">Sub-Agent</option>
        </select>
      </label>
      <div className="registration-follow-up-autocomplete">
        <label htmlFor="registration-follow-up-registered-by">Registered by</label>
        <input
          id="registration-follow-up-registered-by"
          type="search"
          value={columnFilters.employee}
          onChange={(event) => {
            updateColumnFilter('employee', event.target.value);
            setEmployeeSuggestionsOpen(true);
            setActiveEmployeeSuggestion(0);
          }}
          onFocus={() => setEmployeeSuggestionsOpen(true)}
          onBlur={() => setEmployeeSuggestionsOpen(false)}
          onKeyDown={handleEmployeeFilterKeyDown}
          placeholder="Representative name"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={employeeSuggestionsOpen && employeeSuggestions.length > 0}
          aria-controls="registration-follow-up-employee-suggestions"
          aria-activedescendant={employeeSuggestionsOpen && employeeSuggestions.length
            ? `registration-follow-up-employee-${activeEmployeeSuggestion}`
            : undefined}
        />
        {employeeSuggestionsOpen && employeeSuggestions.length > 0 && (
          <ul id="registration-follow-up-employee-suggestions" className="registration-follow-up-suggestions" role="listbox">
            {employeeSuggestions.map((name, index) => (
              <li
                key={name}
                id={`registration-follow-up-employee-${index}`}
                role="option"
                aria-selected={index === activeEmployeeSuggestion}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveEmployeeSuggestion(index)}
                onClick={() => chooseEmployeeSuggestion(name)}
              >
                {name}
              </li>
            ))}
          </ul>
        )}
      </div>
      <label>Registration date from
        <input type="date" value={columnFilters.registrationFrom} onChange={(event) => updateColumnFilter('registrationFrom', event.target.value)} />
      </label>
      <label>Registration date to
        <input type="date" value={columnFilters.registrationTo} onChange={(event) => updateColumnFilter('registrationTo', event.target.value)} />
      </label>
      <label>Documents submitted
        <input type="search" value={columnFilters.submitted} onChange={(event) => updateColumnFilter('submitted', event.target.value)} placeholder="Search submitted documents" />
      </label>
      <label>Documents missing
        <input type="search" value={columnFilters.missing} onChange={(event) => updateColumnFilter('missing', event.target.value)} placeholder="Search missing documents" />
      </label>
      <label>Status
        <select value={statusFilter} onChange={(event) => updateStatusFilter(event.target.value)}>
          <option value="all">All statuses</option>
          <option value="incomplete">Incomplete</option>
          <option value="complete">Complete</option>
          <option value="not_started">Not started</option>
        </select>
      </label>
      <span className="registration-follow-up-result-count">Showing {filteredRecords.length} of {records.length} registrations</span>
      <button type="button" className="registration-detail-close" onClick={() => {
        setColumnFilters({
          agent: '',
          category: '',
          employee: '',
          registrationFrom: '',
          registrationTo: '',
          submitted: '',
          missing: '',
        });
        setSearch('');
        updateStatusFilter('incomplete');
      }}>Clear filters</button>
    </div>
    {showComposer && <div className="registration-bulk-reminder-composer">
      <div className="registration-reminder-composer-heading">
        <div><strong>Compose document reminder</strong>
          <span>Personalized SMS to {selectedRecords.length} selected client{selectedRecords.length === 1 ? '' : 's'}.</span>
        </div>
        <button type="button" className="registration-detail-close" onClick={() => { setShowComposer(false); setConfirmSend(false); }} disabled={sending}>Close</button>
      </div>
      <div className="registration-reminder-campaign-summary">
        <div><strong>{selectedRecords.length}</strong><span>Recipients</span></div>
        <div><strong>{totalEstimatedSegments}</strong><span>Estimated SMS segments</span></div>
        <div><strong>{personalizedMessages.filter(({ message }) => message.length > 500).length}</strong><span>Over message limit</span></div>
      </div>
      <div className="registration-reminder-template-controls">
        <label>Load saved template
          <select value={selectedTemplateId} onChange={(event) => selectSavedTemplate(event.target.value)} disabled={sending || savingTemplate || templatesLoading}>
            <option value="">Current message (unsaved)</option>
            {savedTemplates.map((template) => <option value={template.id} key={template.id}>{template.name}</option>)}
          </select>
        </label>
        <button type="button" className="registration-detail-close" onClick={startNewMessage} disabled={sending || savingTemplate}>Create new message</button>
      </div>
      <label className="registration-reminder-template-name">Template name
        <input maxLength={120} value={templateName} onChange={(event) => setTemplateName(event.target.value)} placeholder="e.g. Missing registration documents" disabled={sending || savingTemplate} />
      </label>
      <label className="registration-reminder-message-label">Message
        <textarea maxLength={500} value={messageTemplate} onChange={(event) => setMessageTemplate(event.target.value)} disabled={!messageEditing || sending || savingTemplate} />
      </label>
      <div className="registration-reminder-message-hint">
        <span>Placeholders: {'{agent_name}'}, {'{agent_category}'}, {'{missing_documents}'}. Support details are included automatically.</span>
        <span>{messageTemplate.length}/500 template characters · {totalEstimatedSegments} estimated segments</span>
      </div>
      <div className="registration-reminder-template-actions">
        <button type="button" className="registration-detail-close" onClick={() => setMessageEditing((current) => !current)} disabled={sending || savingTemplate}>
          {messageEditing ? 'Done editing' : 'Edit message'}
        </button>
        <button type="button" className="registration-detail-close" onClick={saveNewTemplate} disabled={sending || savingTemplate}>{savingTemplate ? 'Saving…' : 'Save as new template'}</button>
        <button type="button" className="registration-detail-close" onClick={saveTemplateChanges} disabled={sending || savingTemplate || !selectedTemplateId}>Save changes</button>
        <button type="button" className="registration-detail-close is-danger" onClick={deleteSavedTemplate} disabled={sending || savingTemplate || !selectedTemplateId}>Delete template</button>
        <button type="button" className="registration-detail-close" onClick={() => setShowMessagePreview((current) => !current)} disabled={!selectedRecords.length || savingTemplate}>
          {showMessagePreview ? 'Hide preview' : 'Preview messages'}
        </button>
        <button type="button" className="registration-reminder-button" onClick={reviewSelectedReminders} disabled={sending || !selectedIds.length || personalizedMessages.some(({ message }) => message.length > 500)}>
          Review and send
        </button>
      </div>
      {confirmSend && <div className="registration-reminder-send-confirmation" role="group" aria-label="Confirm SMS reminder campaign">
        <div><strong>Ready to send {selectedRecords.length} SMS reminders</strong>
          <span>Estimated total: {totalEstimatedSegments} SMS segments. Messages will be sent now to the selected clients.</span>
        </div>
        <div>
          <button type="button" className="registration-detail-close" onClick={() => setConfirmSend(false)} disabled={sending}>Keep editing</button>
          <button type="button" className="registration-reminder-button" onClick={sendSelectedReminders} disabled={sending || !selectedRecords.length}>
            {sending ? progress || 'Sending…' : `Confirm and send to ${selectedRecords.length}`}
          </button>
        </div>
      </div>}
      {showMessagePreview && <div className="registration-reminder-campaign-preview">
        <div><strong>Personalized message preview</strong><span>Showing up to 5 recipients · {totalEstimatedSegments} estimated SMS segments total.</span></div>
        {personalizedMessages.slice(0, 5).map(({ record, message }) => <article key={record.id}>
          <div><strong>{record.business_owner_name || record.agent_name || 'Client'}</strong><span>{message.length} characters · {estimateSmsSegments(message)} SMS segment{estimateSmsSegments(message) === 1 ? '' : 's'}</span></div>
          <p>{message}</p>
        </article>)}
        {personalizedMessages.length > 5 && <small>{personalizedMessages.length - 5} more personalized messages will be sent.</small>}
      </div>}
      <p className="registration-reminder-storage-note">Saved templates belong to your account and are available across devices.</p>
    </div>}
    {error && <div className="registration-analytics-error" role="alert">{error}</div>}
    {feedback && <div className={`registration-follow-up-feedback is-${feedback.type}`} role={feedback.type === 'error' ? 'alert' : 'status'}>
      <span>{feedback.text}</span>
      {feedback.failures?.map(({ record, error: failure }) => (
        <span key={record.id}>{record.business_owner_name || record.agent_name || 'Client'}: {failure}</span>
      ))}
    </div>}
    {loading ? <div className="registration-analytics-state" role="status">Loading registrations…</div>
      : error ? null
        : records.length === 0 ? <div className="registration-analytics-state">No registration records are available for this status.</div>
          : <div className="registration-analytics-table-wrap registration-follow-up-table-wrap">
            <table className="registration-analytics-table registration-follow-up-table">
              <thead><tr>
                <th><input type="checkbox" aria-label="Select all eligible incomplete registrations" checked={allVisibleSelected} disabled={!smsEligibleRecords.length || sending} onChange={(event) => toggleAllVisible(event.target.checked)} /></th>
                <th>Agent / Sub-Agent</th><th>Registered by</th><th>Registration date</th>
                <th>Documents submitted</th><th>Documents missing</th><th>Status</th><th>SMS eligibility</th><th>Actions</th>
              </tr></thead>
              <tbody>{filteredRecords.map((record) => {
                const submitted = (record.documents || []).filter((document) => document.submitted);
                const missing = (record.missing_requirements || []).map((item) => {
                  const key = typeof item === 'string' ? item : item.key;
                  return documentLabels[key] || String(key || '').replaceAll('_', ' ');
                });
                const eligible = Boolean(
                  record.registration_status === 'INCOMPLETE'
                  && record.has_contact_phone
                  && missing.length,
                );
                const status = registrationStatusLabel(record.registration_status);
                return <React.Fragment key={record.id}>
                  <tr>
                    <td data-label="Select"><input
                      type="checkbox"
                      aria-label={`Select ${record.agent_name || record.business_owner_name || 'client'}`}
                      checked={selectedIds.includes(record.id)}
                      disabled={!eligible}
                      title={eligible ? '' : 'A client phone number is required to send an SMS reminder.'}
                      onChange={(event) => {
                        setConfirmSend(false);
                        setSelectedIds((current) => event.target.checked
                          ? [...current, record.id]
                          : current.filter((id) => id !== record.id));
                      }}
                    /></td>
                    <td data-label="Agent / Sub-Agent"><strong>{record.business_owner_name || record.agent_name || 'Client'}</strong>
                      {record.agent_name && record.business_owner_name && record.business_owner_name !== record.agent_name && <small>Business: {record.agent_name}</small>}
                      <small>{categoryLabel(record.customer_type)} · Agent {record.agent_number || '—'} · Store {record.store_number || '—'}</small></td>
                    <td data-label="Registered by">{record.employee_name || 'Not recorded'}</td>
                    <td data-label="Registration date">{record.registration_date || 'Not recorded'}</td>
                    <td data-label="Documents submitted"><span className="registration-follow-up-document-summary" title={submitted.map((document) => document.label || documentLabels[document.key] || document.key).join(', ')}>
                      {submitted.length ? submitted.map((document) => document.label || documentLabels[document.key] || document.key).join(', ') : 'None recorded'}
                    </span></td>
                    <td data-label="Documents missing"><span className="registration-follow-up-document-summary" title={missing.join(', ')}>
                      {missing.length ? missing.join(', ') : 'None'}
                    </span></td>
                    <td data-label="Status"><span className={`registration-follow-up-status is-${String(record.registration_status || '').toLowerCase()}`}>{status}</span></td>
                    <td data-label="SMS eligibility"><span className={`registration-follow-up-phone ${eligible ? 'is-ready' : 'is-unavailable'}`}>{eligible ? 'SMS ready' : 'Reminder unavailable'}</span></td>
                    <td data-label="Actions"><div className="registration-follow-up-actions">
                      <button type="button" onClick={() => toggleRegistrationDetails(record.id)} disabled={actionBusyId === record.id}>
                        {expandedId === record.id && editingId !== record.id ? 'Hide' : 'View'}
                      </button>
                      <button type="button" onClick={() => sendMessageToRecord(record)} disabled={!eligible || sending} title={eligible ? 'Send a personalized reminder' : 'A client phone number is required to send a reminder.'}>Send message</button>
                      <button type="button" onClick={() => startEditingRegistration(record)} disabled={actionBusyId === record.id}>
                        {editingId === record.id ? 'Cancel edit' : 'Edit'}
                      </button>
                      <button type="button" className="is-danger" onClick={() => deleteRegistration(record)} disabled={actionBusyId === record.id}>
                        {actionBusyId === record.id ? 'Working…' : 'Delete'}
                      </button>
                    </div></td>
                  </tr>
                  {expandedId === record.id && <tr className="registration-follow-up-expanded-row">
                    <td colSpan={9}>
                      {editingId === record.id
                        ? <form className="registration-follow-up-edit-form" onSubmit={(event) => { event.preventDefault(); updateRegistration(record); }}>
                          <h3>Edit registration details</h3>
                          <div className="registration-follow-up-edit-grid">
                            {[
                              ['agent_name', 'Agent / Sub-Agent name', 'text'],
                              ['business_owner_name', 'Business owner name', 'text'],
                              ['agent_number', 'Agent number', 'text'],
                              ['store_number', 'Store number', 'text'],
                              ['contact_phone', 'Client phone number', 'tel'],
                              ['business_location', 'Business location', 'text'],
                              ['registration_date', 'Registration date', 'date'],
                            ].map(([field, label, type]) => <label key={field}>{label}
                              <input type={type} value={editDraft[field] || ''} onChange={(event) => setEditDraft((current) => ({ ...current, [field]: event.target.value }))} />
                            </label>)}
                          </div>
                          <div className="registration-follow-up-edit-actions">
                            <button type="button" className="registration-detail-close" onClick={() => { setEditingId(null); setExpandedId(null); }}>Cancel</button>
                            <button type="submit" className="registration-reminder-button" disabled={actionBusyId === record.id}>{actionBusyId === record.id ? 'Saving…' : 'Save changes'}</button>
                          </div>
                        </form>
                        : <div className="registration-follow-up-details">
                          <div>
                            <h3>Registration details</h3>
                            <dl>
                              <div><dt>Business owner</dt><dd>{record.business_owner_name || 'Not recorded'}</dd></div>
                              <div><dt>Client phone</dt><dd>{record.contact_phone || 'Not recorded'}</dd></div>
                              <div><dt>Business location</dt><dd>{record.business_location || 'Not recorded'}</dd></div>
                              <div><dt>Agent number</dt><dd>{record.agent_number || 'Not recorded'}</dd></div>
                              <div><dt>Store number</dt><dd>{record.store_number || 'Not recorded'}</dd></div>
                              <div><dt>Registered by</dt><dd>{record.employee_name || 'Not recorded'}</dd></div>
                              <div><dt>Visited on</dt><dd>{record.date_visited || 'Not recorded'}</dd></div>
                              <div><dt>Registration date</dt><dd>{record.registration_date || 'Not recorded'}</dd></div>
                              <div><dt>Witness</dt><dd>{record.witness_name || 'Not recorded'}</dd></div>
                              <div><dt>Notes</dt><dd>{record.notes || 'None'}</dd></div>
                              <div><dt>Registration status</dt><dd>{status}</dd></div>
                            </dl>
                          </div>
                          <div>
                            <h3>Document checklist</h3>
                            <ul>{[...submitted.map((document) => ({ ...document, isSubmitted: true })), ...missing.map((label) => ({ label, isSubmitted: false }))].map((document, index) => <li key={`${document.key || document.label}-${index}`}>
                              <span className={document.isSubmitted ? 'is-submitted' : 'is-missing'}>{document.isSubmitted ? 'Submitted' : 'Missing'}</span>
                              {document.label || documentLabels[document.key] || document.key}
                            </li>)}</ul>
                          </div>
                        </div>}
                    </td>
                  </tr>}
                </React.Fragment>;
              })}</tbody>
            </table>
            {!filteredRecords.length && <div className="registration-analytics-state">No registrations match the selected filters.</div>}
          </div>}
  </section>;
}

export default function SalesRegistrationAnalytics({
  filters = {},
  refreshKey = 0,
  canViewEmployeePerformance = false,
  showRepresentativeFilter = false,
  initialSelection = null,
}) {
  const [analytics, setAnalytics] = useState(null);
  const [employeePerformance, setEmployeePerformance] = useState(null);
  const [loading, setLoading] = useState(true);
  const [performanceLoading, setPerformanceLoading] = useState(false);
  const [performanceExporting, setPerformanceExporting] = useState('');
  const [error, setError] = useState('');
  const [performanceError, setPerformanceError] = useState('');
  const [performanceSearch, setPerformanceSearch] = useState('');
  const [performanceEmployeeFilter, setPerformanceEmployeeFilter] = useState('');
  const [performanceFrom, setPerformanceFrom] = useState(filters.from || '');
  const [performanceTo, setPerformanceTo] = useState(filters.to || '');
  const [performanceSort, setPerformanceSort] = useState({ key: 'agent', direction: 'desc' });
  const [includePivotTable, setIncludePivotTable] = useState(true);
  const [categoryStatus, setCategoryStatus] = useState({ agent: 'complete', sub_agent: 'complete' });
  const [archivingEmployeeId, setArchivingEmployeeId] = useState(null);
  const [archiveError, setArchiveError] = useState('');
  const [archiveFeedback, setArchiveFeedback] = useState('');
  const [localRefreshKey, setLocalRefreshKey] = useState(0);
  const [selection, setSelection] = useState(initialSelection);

  const baseFilters = useMemo(() => ({
    from: filters.from,
    to: filters.to,
    category: selectedCategory(filters.category),
    outcome: filters.status,
    registration: filters.registration,
    client_type: filters.clientType,
    referral: filters.referral,
    appointment: filters.appointment,
    search: filters.search,
    day: filters.day,
    month: filters.month,
    year: filters.year,
    location: filters.location,
    employee_id: performanceEmployeeFilter || filters.employee_id,
  }), [filters, performanceEmployeeFilter]);
  const aggregateQuery = useMemo(() => queryString(baseFilters), [baseFilters]);
  const performanceQuery = useMemo(() => queryString({
    from: performanceFrom,
    to: performanceTo,
    category: selectedCategory(filters.category),
  }), [filters.category, performanceFrom, performanceTo]);

  useEffect(() => {
    setPerformanceFrom(filters.from || '');
    setPerformanceTo(filters.to || '');
  }, [filters.from, filters.to]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    request(`${endpoint}?${aggregateQuery}`)
      .then((data) => active && setAnalytics(data))
      .catch((requestError) => active && setError(requestError.message))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [aggregateQuery, localRefreshKey, refreshKey]);

  useEffect(() => {
    if (!canViewEmployeePerformance) {
      setEmployeePerformance(null);
      setPerformanceError('');
      return undefined;
    }
    let active = true;
    setPerformanceLoading(true);
    setPerformanceError('');
    request(`${performanceEndpoint}?${performanceQuery}`)
      .then((data) => active && setEmployeePerformance(data))
      .catch((requestError) => active && setPerformanceError(requestError.message))
      .finally(() => active && setPerformanceLoading(false));
    return () => { active = false; };
  }, [canViewEmployeePerformance, localRefreshKey, performanceQuery, refreshKey]);

  useEffect(() => {
    if (!selection) return undefined;
    const prior = document.activeElement;
    document.querySelector('.registration-detail-close')?.focus();
    return () => prior?.focus?.();
  }, [selection]);

  const openDetails = (title, filterValues = {}, calculation = '', numerator, denominator) => setSelection({
    title,
    filters: filterValues,
    calculation,
    numerator,
    denominator,
  });
  const openMetric = (title, metric, filtersForMetric = {}) => openDetails(title, { metric, ...filtersForMetric });

  const periodSummary = analytics?.daily?.totals || {};
  const employeeRows = (employeePerformance?.rows || []).filter((row) => (
    (!(performanceEmployeeFilter || filters.employee_id)
      || String(row.employee_id) === (performanceEmployeeFilter || String(filters.employee_id)))
    && (!performanceSearch
      || row.employee_name.toLowerCase().includes(performanceSearch.trim().toLowerCase()))
  ));
  const employeeMetric = (row, key) => {
    if (key === 'agent') {
      return Number(row[categoryStatus.agent === 'complete' ? 'agent_complete' : 'agent_incomplete'] || 0);
    }
    if (key === 'sub_agent') {
      return Number(row[categoryStatus.sub_agent === 'complete' ? 'sub_agent_complete' : 'sub_agent_incomplete'] || 0);
    }
    if (key === 'employee_name') return row.employee_name;
    if (key === 'performance') {
      return row.performance === 'above_average' ? 2 : row.performance === 'at_average' ? 1 : 0;
    }
    return Number(row[key] || 0);
  };
  const sortedEmployeeRows = [...employeeRows].sort((first, second) => {
    const firstValue = employeeMetric(first, performanceSort.key);
    const secondValue = employeeMetric(second, performanceSort.key);
    const primary = typeof firstValue === 'number' && typeof secondValue === 'number'
      ? firstValue - secondValue
      : String(firstValue).localeCompare(String(secondValue), undefined, { sensitivity: 'base' });
    if (primary) return performanceSort.direction === 'asc' ? primary : -primary;
    const tieBreakers = ['agent_complete', 'sub_agent_complete', 'complete'];
    for (const key of tieBreakers) {
      const difference = Number(second[key] || 0) - Number(first[key] || 0);
      if (difference) return difference;
    }
    return first.employee_name.localeCompare(second.employee_name, undefined, { sensitivity: 'base' })
      || Number(first.employee_id) - Number(second.employee_id);
  });
  let employeeDisplayRank = 0;
  let previousEmployeeRankKey;
  const rankedEmployeeRows = sortedEmployeeRows.map((row, index) => {
    const rankKey = performanceSort.key === 'agent'
      ? [employeeMetric(row, 'agent'), row.sub_agent_complete, row.complete]
      : performanceSort.key === 'sub_agent'
        ? [employeeMetric(row, 'sub_agent'), row.agent_complete, row.complete]
        : performanceSort.key === 'complete'
          ? [row.complete, row.agent_complete, row.sub_agent_complete]
          : [employeeMetric(row, performanceSort.key)];
    const rankToken = JSON.stringify(rankKey);
    if (index === 0 || rankToken !== previousEmployeeRankKey) employeeDisplayRank = index + 1;
    previousEmployeeRankKey = rankToken;
    return { ...row, displayRank: employeeDisplayRank };
  });
  const sortPerformance = (key) => setPerformanceSort((current) => ({
    key,
    direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc',
  }));
  const loadEmployeeReport = async (employeeId, category) => {
    const rows = [];
    for (let page = 1; ; page += 1) {
      const data = await request(`${detailEndpoint}?${queryString({
        metric: 'visited',
        employee_id: employeeId,
        category,
        from: performanceFrom,
        to: performanceTo,
        page,
        per_page: 100,
      })}`);
      rows.push(...(data?.rows || []));
      if (rows.length >= Number(data?.total_rows || 0) || !(data?.rows || []).length) break;
    }
    return rows;
  };
  const downloadPerformanceExport = async (format, employeeId) => {
    const exportEmployeeId = employeeId || performanceEmployeeFilter || undefined;
    const query = queryString({
      from: performanceFrom,
      to: performanceTo,
      category: selectedCategory(filters.category),
      employee_id: exportEmployeeId,
      include_pivot_table: format === 'xlsx' ? includePivotTable : undefined,
    });
    const url = `${performanceEndpoint}/export.${format}${query ? `?${query}` : ''}`;
    const send = () => fetch(apiUrl(url), {
      headers: getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {},
    });
    let response = await send();
    if (response.status === 401 && await refreshAuthToken()) response = await send();
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error?.message || `Unable to export ${format.toUpperCase()} performance report.`);
    }
    const objectUrl = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    const representative = exportEmployeeId
      ? employeePerformance?.rows?.find((row) => row.employee_id === Number(exportEmployeeId))?.employee_name
      : 'team';
    link.href = objectUrl;
    const fileName = String(representative || 'sales-registration-performance')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-');
    link.download = `${fileName}-${exportEmployeeId ? 'registrations' : 'registration-performance'}.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
  };
  const exportEmployeeReport = async (row, format) => {
    if (format === 'xlsx') {
      setPerformanceExporting(`employee-${row.employee_id}`);
      setArchiveError('');
      try {
        await downloadPerformanceExport(format, row.employee_id);
      } catch (exportError) {
        setArchiveError(exportError.message || 'Unable to export this representative report.');
      } finally {
        setPerformanceExporting('');
      }
      return;
    }
    try {
      const rows = await loadEmployeeReport(row.employee_id, selectedCategory(filters.category));
      downloadRegistrationRows(rows, row.employee_name || 'sales-representative', format);
    } catch (exportError) {
      setArchiveError(exportError.message || 'Unable to export this representative report.');
    }
  };
  const exportTeamPerformanceReport = async (format) => {
    setPerformanceExporting(`team-${format}`);
    setArchiveError('');
    try {
      await downloadPerformanceExport(format);
    } catch (exportError) {
      setArchiveError(exportError.message || 'Unable to export the team performance report.');
    } finally {
      setPerformanceExporting('');
    }
  };
  const archiveEmployeeReport = async (row) => {
    const period = performanceFrom || performanceTo
      ? ` for ${performanceFrom || 'any date'} through ${performanceTo || 'any date'}`
      : '';
    if (!window.confirm(`Archive ${row.employee_name}'s complete and incomplete registration records${period}? You can restore them later from archived registrations.`)) return;
    setArchivingEmployeeId(row.employee_id);
    setArchiveError('');
    setArchiveFeedback('');
    try {
      const data = await request(
        `/api/sales/analytics/employee-performance/${row.employee_id}/archive?${queryString({
          from: performanceFrom,
          to: performanceTo,
          category: selectedCategory(filters.category),
        })}`,
        { method: 'POST' },
      );
      setArchiveFeedback(`${data.archived_count} registration${data.archived_count === 1 ? '' : 's'} archived for ${row.employee_name}.`);
      setLocalRefreshKey((current) => current + 1);
    } catch (requestError) {
      setArchiveError(requestError.message || 'Unable to archive this representative report.');
    } finally {
      setArchivingEmployeeId(null);
    }
  };
  if (loading && !analytics) return <div className="registration-analytics-state" role="status">Loading registration analytics…</div>;
  if (error && !analytics) return <div className="registration-analytics-error" role="alert">{error}</div>;
  if (!analytics) return null;

  return <section className="sales-registration-analytics" aria-label="M-Pesa registration analytics">
    {error && <div className="registration-analytics-error" role="alert">{error}</div>}
    <div className="registration-analytics-summary">
      {[
        { label: 'Clients visited', value: periodSummary.visited, metric: 'visited', detail: 'Eligible client visits in this period' },
        { label: 'Complete registrations', value: periodSummary.complete, metric: 'complete', detail: 'All required items submitted' },
        { label: 'Incomplete registrations', value: periodSummary.incomplete, metric: 'incomplete', detail: 'Registration requirements outstanding' },
        { label: 'Registration completion', value: percentage(periodSummary.completion_rate), metric: 'complete', detail: `${periodSummary.total_registrations || 0} complete or incomplete registrations` },
      ].map((item) => <button type="button" className="registration-analytics-summary-card" key={item.label}
        onClick={() => openMetric(item.label, item.metric)}>
        <span>{item.label}</span><strong>{item.value ?? 0}</strong><small>{item.detail}</small>
      </button>)}
    </div>
    <p className="registration-analytics-intro">Choose a date range and Agent category above. Table header filters narrow each table independently; summary cards show totals for the selected period and category.</p>

    {canViewEmployeePerformance && <section className="registration-analytics-section employee-performance-section">
      <header>
        <div>
          <p className="leave-kicker">ANALYSIS &amp; PERFORMANCE</p>
          <h3>Registrations by sales representative</h3>
          <p>Compare complete and incomplete Agent / Dealer and Sub-Agent registrations by representative. Select a date range and choose whether Excel exports include a native PivotTable.</p>
        </div>
        <div className="employee-performance-period">
          <label className="registration-analytics-period">From
            <input type="date" aria-label="Performance report period from" value={performanceFrom}
              max={performanceTo || undefined} onChange={(event) => setPerformanceFrom(event.target.value)} />
          </label>
          <label className="registration-analytics-period">To
            <input type="date" aria-label="Performance report period to" value={performanceTo}
              min={performanceFrom || undefined} onChange={(event) => setPerformanceTo(event.target.value)} />
          </label>
        </div>
        <label className="registration-analytics-period">Search employees
          <input aria-label="Search performance employees" value={performanceSearch}
            onChange={(event) => setPerformanceSearch(event.target.value)} placeholder="Employee name" />
        </label>
        {showRepresentativeFilter && <label className="registration-analytics-period">Filter representative
          <select aria-label="Filter performance by representative"
            value={performanceEmployeeFilter}
            onChange={(event) => setPerformanceEmployeeFilter(event.target.value)}>
            <option value="">All representatives</option>
            {(employeePerformance?.rows || []).map((row) => <option key={row.employee_id} value={row.employee_id}>{row.employee_name}</option>)}
          </select>
        </label>}
      </header>
      <div className="employee-performance-summary">
        <span><strong>{employeePerformance?.total_complete ?? 0}</strong> completed</span>
        <span><strong>{employeePerformance?.agent_complete ?? 0}</strong> Agent / Dealer</span>
        <span><strong>{employeePerformance?.sub_agent_complete ?? 0}</strong> Sub-Agent</span>
        <span><strong>{employeePerformance?.team_average ?? 0}</strong> peer average</span>
        <button type="button" className="registration-detail-close"
          disabled={Boolean(performanceExporting)}
          onClick={() => exportTeamPerformanceReport('xlsx')}>
          {performanceExporting === 'team-xlsx' ? 'Preparing Excel…' : 'Export team Excel'}
        </button>
        <button type="button" className="registration-detail-close"
          aria-pressed={includePivotTable}
          aria-label={`PivotTable inclusion ${includePivotTable ? 'on' : 'off'}`}
          disabled={Boolean(performanceExporting)}
          onClick={() => setIncludePivotTable((current) => !current)}>
          PivotTable: {includePivotTable ? 'On' : 'Off'}
        </button>
        <button type="button" className="registration-detail-close"
          disabled={Boolean(performanceExporting)}
          onClick={() => exportTeamPerformanceReport('csv')}>
          {performanceExporting === 'team-csv' ? 'Preparing CSV…' : 'Export team CSV'}
        </button>
        <button type="button" className="registration-detail-close" onClick={() => setSelection({
          title: 'Archived registration reports',
          filters: { metric: 'visited', archived: 'true' },
        })}>View archived registrations</button>
      </div>
      <div className="registration-reminder-callout">
        <div><strong>Incomplete registration follow-up</strong><span>Review submitted and missing documents, see who registered each client, and compose an SMS reminder.</span></div>
        <button type="button" className="registration-reminder-button" onClick={() => setSelection({
          title: 'Incomplete registrations · document reminders',
          filters: {
            metric: 'incomplete',
            category: selectedCategory(filters.category),
          },
        })}>Review incomplete registrations &amp; send reminders</button>
      </div>
      {performanceError && <div className="registration-analytics-error" role="alert">{performanceError}</div>}
      {archiveError && <div className="registration-analytics-error" role="alert">{archiveError}</div>}
      {archiveFeedback && <div className="registration-follow-up-feedback is-success" role="status">{archiveFeedback}</div>}
      {performanceLoading ? <div className="registration-analytics-state" role="status">Loading employee performance…</div>
        : sortedEmployeeRows.length === 0 ? <div className="registration-analytics-state">
          {employeePerformance?.employee_count ? 'No employees match this search.' : 'No Sales & Marketing employees are in this reporting scope.'}
        </div> : <Table className="employee-performance-table">
          <thead><tr>
            <th><button type="button" onClick={() => sortPerformance('agent')}>Rank {performanceSort.key === 'agent' ? (performanceSort.direction === 'asc' ? '↑' : '↓') : ''}</button></th>
            <th><button type="button" onClick={() => sortPerformance('employee_name')}>Sales representative {performanceSort.key === 'employee_name' ? (performanceSort.direction === 'asc' ? '↑' : '↓') : ''}</button></th>
            <th>
              <button type="button" onClick={() => sortPerformance('agent')}>Agent / Dealer complete {performanceSort.key === 'agent' ? (performanceSort.direction === 'asc' ? '↑' : '↓') : ''}</button>
              <select aria-label="Agent / Dealer registration status"
                value={categoryStatus.agent}
                onChange={(event) => setCategoryStatus((current) => ({ ...current, agent: event.target.value }))}>
                <option value="complete">Complete registration</option>
                <option value="incomplete">Incomplete registration</option>
              </select>
            </th>
            <th>
              <button type="button" onClick={() => sortPerformance('sub_agent')}>Sub-Agent complete {performanceSort.key === 'sub_agent' ? (performanceSort.direction === 'asc' ? '↑' : '↓') : ''}</button>
              <select aria-label="Sub-Agent registration status"
                value={categoryStatus.sub_agent}
                onChange={(event) => setCategoryStatus((current) => ({ ...current, sub_agent: event.target.value }))}>
                <option value="complete">Complete registration</option>
                <option value="incomplete">Incomplete registration</option>
              </select>
            </th>
            <th><button type="button" onClick={() => sortPerformance('complete')}>Total complete registrations {performanceSort.key === 'complete' ? (performanceSort.direction === 'asc' ? '↑' : '↓') : ''}</button></th>
            <th><button type="button" onClick={() => sortPerformance('incomplete')}>Total incomplete registrations {performanceSort.key === 'incomplete' ? (performanceSort.direction === 'asc' ? '↑' : '↓') : ''}</button></th>
            <th><button type="button" onClick={() => sortPerformance('complete')}>Peer comparison</button></th>
            <th><button type="button" onClick={() => sortPerformance('performance')}>Performance {performanceSort.key === 'performance' ? (performanceSort.direction === 'asc' ? '↑' : '↓') : ''}</button></th>
            <th>Action</th>
          </tr></thead>
          <tbody>{rankedEmployeeRows.map((row) => {
            const status = row.performance === 'above_average'
              ? 'Above peer average'
              : row.performance === 'needs_support' ? 'Needs support' : 'At peer average';
            return <tr key={row.employee_id} className={`employee-performance-row is-${row.performance}`}>
              <td><span className="employee-performance-rank">#{row.displayRank}</span></td>
              <th>{row.employee_name}</th>
              <td>{employeeMetric(row, 'agent')}</td>
              <td>{employeeMetric(row, 'sub_agent')}</td>
              <td>{row.complete}</td>
              <td>{row.incomplete ?? 0}</td>
              <td>{row.complete} of {employeePerformance?.team_average ?? 0} average</td>
              <td><span className={`employee-performance-badge is-${row.performance}`}>{status}</span></td>
              <td><div className="employee-performance-actions">
                <button type="button" className="registration-detail-close" onClick={() => setSelection({
                  title: `${row.employee_name} · registration report`,
                  filters: {
                    metric: 'visited',
                    employee_id: row.employee_id,
                    category: selectedCategory(filters.category),
                    from: performanceFrom,
                    to: performanceTo,
                  },
                })}>View</button>
                <button type="button" className="registration-detail-close is-danger"
                  disabled={archivingEmployeeId === row.employee_id}
                  onClick={() => archiveEmployeeReport(row)}>
                  {archivingEmployeeId === row.employee_id ? 'Archiving…' : 'Archive'}
                </button>
                <select aria-label={`Export ${row.employee_name} report`} value=""
                  disabled={Boolean(performanceExporting)}
                  onChange={(event) => {
                    const format = event.target.value;
                    if (format) exportEmployeeReport(row, format);
                    event.target.value = '';
                  }}>
                  <option value="">Export</option>
                  <option value="xlsx" disabled={Boolean(performanceExporting)}>Microsoft Excel (.xlsx)</option>
                  <option value="csv">CSV</option>
                </select>
              </div></td>
            </tr>;
          })}</tbody>
        </Table>}
      <p className="registration-analytics-table-hint">Sorting is available in both directions. Equal values are ordered by the remaining registration counts, then representative name. Archived registrations are excluded from active totals and can be restored from the archive view.</p>
    </section>}

    {selection && <ClientDetailModal
      key={JSON.stringify([selection.title, selection.filters])}
      selection={selection}
      baseFilters={baseFilters}
      canSendReminders={canViewEmployeePerformance}
      onRestored={() => setLocalRefreshKey((current) => current + 1)}
      onClose={() => setSelection(null)}
    />}
  </section>;
}
