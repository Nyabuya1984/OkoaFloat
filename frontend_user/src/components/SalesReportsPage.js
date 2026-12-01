import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import SalesRegistrationAnalytics, { RegistrationFollowUpTable } from './SalesRegistrationAnalytics';
import SalesFieldAgentAnalytics from './SalesFieldAgentAnalytics';
import SalesRecoveryFollowUps from './SalesRecoveryFollowUps';
import { SalesAppointmentSchedule, SalesReferralFollowUps } from './SalesReportActionSections';
import {
  appointmentDateOf,
  appointmentStatusOf,
  appointmentTimeOf,
  referralFollowUpStatusOf,
  reportHasReferral,
  reportValue,
} from './salesReportActionUtils';
import { getAuthToken, refreshAuthToken } from '../services/authStorage';
import { apiUrl } from '../services/apiConfig';
import './sales/sales.css';

const outcomeLabels = { existing: 'Existing', interested: 'Interested', not_interested: 'Not interested', appointment: 'Appointment', ready_to_register: 'Ready to register', registered: 'Registered', declined: 'Not interested', promised: 'Promised' };
const categoryLabels = { agent: 'M-Pesa Agent / Dealer', sub_agent: 'M-Pesa Sub-Agent', mpesa_agent_dealer: 'M-Pesa Agent / Dealer', mpesa_sub_agent: 'M-Pesa Sub-Agent' };
const emptyFilters = { search: '', from: '', to: '', employee_id: '', clientType: '', status: '', nextStep: '', category: '', registration: '' };
const emptyAnalyticsFilters = { from: '', to: '', category: '' };
const emptyReports = [];

const valueOf = reportValue;
const statusOf = (report) => valueOf(report, 'outcome') || report.client_record?.new?.status || (report.client_record?.clientType === 'existing' ? 'existing' : '');
const clientTypeOf = (report) => {
  const savedType = valueOf(report, 'new_client');
  if (savedType === true || savedType === 'true') return 'new';
  if (savedType === false || savedType === 'false') return 'existing';
  return report.client_record?.clientType || (statusOf(report) === 'existing' ? 'existing' : 'new');
};
const clientResponseOf = (report) => {
  if (clientTypeOf(report) === 'existing') return 'existing';
  const outcome = statusOf(report);
  if (valueOf(report, 'interest_status') === 'interested'
    || ['interested', 'appointment', 'ready_to_register'].includes(outcome)) return 'interested';
  if (['not_interested', 'declined'].includes(outcome)) return 'not_interested';
  return outcome;
};
const nextStepOf = (report) => valueOf(report, 'interest_next_step')
  || (['appointment', 'ready_to_register'].includes(statusOf(report)) ? statusOf(report) : '');
const responseLabels = {
  existing: 'Existing client',
  interested: 'Interested',
  not_interested: 'Not interested',
  registered: 'Registered',
};
const categoryOf = (report) => valueOf(report, 'customer_type') || report.client_record?.new?.category || report.client_record?.existing?.category || '';
const normalizeCategory = (value) => String(value || '').toLowerCase().includes('sub') ? 'sub_agent' : value ? 'agent' : '';
const registrationOf = (report) => valueOf(report, 'registration_status') || report.client_record?.new?.registrationStatus || (statusOf(report) === 'registered' ? 'COMPLETE' : '');
const referralOf = reportHasReferral;
const dateOf = (report) => valueOf(report, 'date_visited') || valueOf(report, 'created_at')?.slice(0, 10) || '';
const matchesReportFilters = (report, filters) => {
  const search = filters.search.trim().toLowerCase();
  const text = [
    valueOf(report, 'employee_name'), valueOf(report, 'agent_name'),
    valueOf(report, 'agent_number'), valueOf(report, 'store_number'),
    valueOf(report, 'business_location'), report.client_record?.new?.witness?.name,
    report.client_record?.new?.witness?.idNumber,
    report.client_record?.existing?.referralDetails?.contactNumber,
  ].join(' ').toLowerCase();
  const date = dateOf(report);
  return (!search || text.includes(search))
    && (!filters.from || date >= filters.from)
    && (!filters.to || date <= filters.to)
    && (!filters.employee_id || String(valueOf(report, 'employee_id')) === filters.employee_id)
    && (!filters.clientType || clientTypeOf(report) === filters.clientType)
    && (!filters.status || clientResponseOf(report) === filters.status)
    && (!filters.nextStep || nextStepOf(report) === filters.nextStep)
    && (!filters.category || normalizeCategory(categoryOf(report)) === filters.category)
    && (!filters.registration || registrationOf(report) === filters.registration);
};
const reportExportColumns = [
  ['Date', (report) => dateOf(report)],
  ['Sales & Marketing agent', (report) => valueOf(report, 'employee_name')],
  ['Client', (report) => valueOf(report, 'agent_name')],
  ['Client number', (report) => valueOf(report, 'agent_number') || valueOf(report, 'store_number')],
  ['Type', (report) => clientTypeOf(report) === 'existing' ? 'Existing' : 'New'],
  ['Status', (report) => responseLabels[clientResponseOf(report)] || outcomeLabels[statusOf(report)] || statusOf(report)],
  ['Next step', (report) => outcomeLabels[nextStepOf(report)] || nextStepOf(report)],
  ['Appointment date', (report) => appointmentDateOf(report)],
  ['Appointment time', (report) => appointmentTimeOf(report)],
  ['Appointment status', (report) => appointmentStatusOf(report)],
  ['Category', (report) => categoryLabels[categoryOf(report)] || ''],
  ['Location', (report) => valueOf(report, 'business_location')],
  ['GPS coordinates', (report) => {
    const location = gpsLocationOf(report);
    return location ? `${location.latitude}, ${location.longitude}` : '';
  }],
  ['Product feedback', (report) => valueOf(report, 'product_experience') || valueOf(report, 'notes')],
  ['Market insights', (report) => valueOf(report, 'market_insights')],
  ['Registration', (report) => registrationOf(report)],
  ['Referral', (report) => referralOf(report) ? 'Yes' : 'No'],
  ['Referral follow-up', (report) => {
    const status = referralFollowUpStatusOf(report);
    return status === 'none' ? '' : status === 'completed' ? 'Completed' : 'Open';
  }],
];
const safeExportValue = (value) => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return value;
  const text = String(value);
  return /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
};
const reportExportRows = (reports) => [
  reportExportColumns.map(([label]) => label),
  ...reports.map((report) => reportExportColumns.map(([, getValue]) => safeExportValue(getValue(report)))),
];
const gpsLocationOf = (report) => {
  const rawLatitude = valueOf(report, 'gps_latitude');
  const rawLongitude = valueOf(report, 'gps_longitude');
  if (rawLatitude === '' || rawLongitude === '') return null;
  const latitude = Number(rawLatitude);
  const longitude = Number(rawLongitude);
  if (
    !Number.isFinite(latitude)
    || !Number.isFinite(longitude)
    || latitude < -90
    || latitude > 90
    || longitude < -180
    || longitude > 180
    || (latitude === 0 && longitude === 0)
  ) return null;
  const rawAccuracy = valueOf(report, 'gps_accuracy_meters');
  const accuracy = rawAccuracy === '' ? null : Number(rawAccuracy);
  return {
    latitude,
    longitude,
    accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
  };
};

export default function SalesReportsPage({
  reports: initialReports = emptyReports,
  canEdit = false,
  canViewEmployeePerformance = false,
  canAddClient = false,
  canManageAgentRecords = false,
  canApproveAppointments = false,
  isSystemAdmin = false,
}) {
  const [reports, setReports] = useState(initialReports);
  const [analyticsRefreshKey, setAnalyticsRefreshKey] = useState(0);
  const [tab, setTab] = useState(canViewEmployeePerformance ? 'analytics' : 'records');
  const [filters, setFilters] = useState(emptyFilters);
  const [analyticsFilters, setAnalyticsFilters] = useState(emptyAnalyticsFilters);
  const [selectedReportIds, setSelectedReportIds] = useState([]);
  const [showArchivedReports, setShowArchivedReports] = useState(false);
  const [archivedReports, setArchivedReports] = useState([]);
  const [archivedLoading, setArchivedLoading] = useState(false);
  const [archivedError, setArchivedError] = useState('');
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [actionFeedback, setActionFeedback] = useState('');
  const [actionError, setActionError] = useState('');
  const [viewingReport, setViewingReport] = useState(null);
  const [editingReport, setEditingReport] = useState(null);
  const [editSalesperson, setEditSalesperson] = useState('');
  const [editReportDate, setEditReportDate] = useState('');
  const [editFeedback, setEditFeedback] = useState('');
  const [recordFile, setRecordFile] = useState(null);
  const [recordFeedback, setRecordFeedback] = useState('');
  const [recordBusy, setRecordBusy] = useState(false);
  const showReportCorrections = canEdit && !canViewEmployeePerformance;

  useEffect(() => {
    setReports(initialReports);
    setSelectedReportIds([]);
    setAnalyticsRefreshKey((current) => current + 1);
  }, [initialReports]);
  const fieldOfficers = useMemo(() => [...new Map(reports.filter((report) => valueOf(report, 'employee_id')).map((report) => [String(valueOf(report, 'employee_id')), valueOf(report, 'employee_name') || `Officer ${valueOf(report, 'employee_id')}`])).entries()], [reports]);
  const filteredReports = useMemo(
    () => reports.filter((report) => matchesReportFilters(report, filters)),
    [filters, reports],
  );
  const filteredArchivedReports = useMemo(
    () => archivedReports.filter((report) => matchesReportFilters(report, filters)),
    [archivedReports, filters],
  );
  const displayedReports = showArchivedReports ? filteredArchivedReports : filteredReports;
  const selectedReports = displayedReports.filter((report) => selectedReportIds.includes(String(report.id)));
  const allVisibleSelected = displayedReports.length > 0
    && displayedReports.every((report) => selectedReportIds.includes(String(report.id)));

  const updateFilter = (name, value) => {
    setFilters((current) => ({
      ...current,
      [name]: value,
      ...(name === 'clientType' ? { status: '', nextStep: '', registration: '' } : {}),
      ...(name === 'status' && value !== 'interested' ? { nextStep: '' } : {}),
      ...((name === 'status' && ['existing', 'not_interested'].includes(value))
        || (name === 'nextStep' && value === 'appointment') ? { registration: '' } : {}),
    }));
    setSelectedReportIds([]);
  };
  const updateAnalyticsFilter = (name, value) => setAnalyticsFilters((current) => ({ ...current, [name]: value }));
  const clearFilters = () => {
    setFilters(emptyFilters);
    setSelectedReportIds([]);
  };
  const switchTab = (nextTab) => {
    setTab(nextTab);
    setSelectedReportIds([]);
    setViewingReport(null);
  };
  const updateReportInList = (updatedReport) => {
    setReports((current) => current.map((report) => report.id === updatedReport.id ? updatedReport : report));
    setAnalyticsRefreshKey((current) => current + 1);
  };
  const canManageSalesActions = canAddClient || canViewEmployeePerformance;
  const canArchiveReports = isSystemAdmin || canManageAgentRecords || canViewEmployeePerformance;
  const responseOptions = [
    ...(filters.clientType !== 'new' ? [{ value: 'existing', label: responseLabels.existing }] : []),
    ...(filters.clientType !== 'existing' ? [
      { value: 'interested', label: responseLabels.interested },
      { value: 'not_interested', label: responseLabels.not_interested },
      { value: 'registered', label: responseLabels.registered },
    ] : []),
  ];
  const showNextStepFilter = filters.clientType !== 'existing' && filters.status === 'interested';
  const showRegistrationFilter = filters.clientType !== 'existing'
    && (!filters.status || ['interested', 'registered'].includes(filters.status))
    && filters.nextStep !== 'appointment';
  const authorizedFetch = useCallback(async (url, options = {}) => {
    const send = () => fetch(apiUrl(url), {
      ...options,
      headers: {
        ...(options.body instanceof FormData ? {} : options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(getAuthToken() ? { Authorization: ['Bearer', getAuthToken()].join(' ') } : {}),
        ...(options.headers || {}),
      },
    });
    let response = await send();
    if (response.status === 401 && await refreshAuthToken()) response = await send();
    return response;
  }, []);
  useEffect(() => {
    if (!showArchivedReports || !canArchiveReports) return undefined;
    let active = true;
    setArchivedLoading(true);
    setArchivedError('');
    authorizedFetch('/api/sales/reports?archived=true')
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error?.message || 'Unable to load archived reports.');
        if (!Array.isArray(payload.data)) throw new Error('The archived reports response was invalid.');
        if (active) setArchivedReports(payload.data);
      })
      .catch((requestError) => active && setArchivedError(requestError.message))
      .finally(() => active && setArchivedLoading(false));
    return () => { active = false; };
  }, [authorizedFetch, canArchiveReports, showArchivedReports]);

  useEffect(() => {
    if (!viewingReport) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setViewingReport(null);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [viewingReport]);

  const exportReports = (rows, format) => {
    if (!rows.length) return;
    const matrix = reportExportRows(rows);
    const baseName = rows.length === 1
      ? `sales-report-${rows[0].id}`
      : `sales-reports-${rows.length}-selected`;
    if (format === 'xlsx') {
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(matrix), 'Visit records');
      XLSX.writeFile(workbook, `${baseName}.xlsx`);
      return;
    }
    if (format !== 'csv') return;
    const csv = matrix.map((row) => row.map((value) => (
      `"${String(value ?? '').replaceAll('"', '""')}"`
    )).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${baseName}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const archiveReports = async (rows) => {
    if (!canArchiveReports || !rows.length) return;
    const countLabel = rows.length === 1 ? 'this visit report' : `${rows.length} selected visit reports`;
    if (!window.confirm(`Archive ${countLabel}? You can restore archived reports later.`)) return;
    setArchiveBusy(true);
    setActionError('');
    setActionFeedback('');
    try {
      const reportIds = rows.map((report) => Number(report.id));
      const response = await authorizedFetch('/api/sales/reports/archive', {
        method: 'POST',
        body: JSON.stringify({ report_ids: reportIds }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error?.message || 'Unable to archive visit reports.');
      if (!Array.isArray(payload.data?.report_ids)) throw new Error('The archive response was invalid.');
      const archivedIds = new Set(payload.data.report_ids.map(String));
      if (
        archivedIds.size !== rows.length
        || rows.some((report) => !archivedIds.has(String(report.id)))
        || payload.data.archived_count !== rows.length
      ) throw new Error('The archive response did not match the selected reports.');
      const newlyArchived = rows.filter((report) => archivedIds.has(String(report.id)))
        .map((report) => ({ ...report, archived_at: new Date().toISOString() }));
      setReports((current) => current.filter((report) => !archivedIds.has(String(report.id))));
      setArchivedReports((current) => [
        ...newlyArchived,
        ...current.filter((report) => !archivedIds.has(String(report.id))),
      ]);
      setSelectedReportIds([]);
      setActionFeedback(`${payload.data.archived_count} visit report${payload.data.archived_count === 1 ? '' : 's'} archived.`);
      setAnalyticsRefreshKey((current) => current + 1);
    } catch (requestError) {
      setActionError(requestError.message || 'Unable to archive visit reports.');
    } finally {
      setArchiveBusy(false);
    }
  };

  const restoreReport = async (report) => {
    if (!canArchiveReports) return;
    setArchiveBusy(true);
    setActionError('');
    setActionFeedback('');
    try {
      const response = await authorizedFetch(`/api/sales/reports/${report.id}/restore`, { method: 'POST' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error?.message || 'Unable to restore the visit report.');
      if (Number(payload.data?.id) !== Number(report.id) || payload.data?.is_archived !== false) {
        throw new Error('The restore response was invalid.');
      }
      setArchivedReports((current) => current.filter((item) => String(item.id) !== String(report.id)));
      setReports((current) => [
        { ...report, archived_at: null, archived_by_id: null },
        ...current.filter((item) => String(item.id) !== String(report.id)),
      ]);
      setActionFeedback('Visit report restored.');
      setAnalyticsRefreshKey((current) => current + 1);
    } catch (requestError) {
      setActionError(requestError.message || 'Unable to restore the visit report.');
    } finally {
      setArchiveBusy(false);
    }
  };
  const downloadAgentRecords = async (template = false, format = 'csv') => {
    setRecordFeedback('');
    try {
      const exportFilters = new URLSearchParams(Object.entries({
        from: filters.from,
        to: filters.to,
        employee_id: filters.employee_id,
      }).filter(([, value]) => value));
      const exportPath = template
        ? `/api/sales/reports/template${format === 'xlsx' ? '.xlsx' : ''}`
        : `/api/sales/reports/export${format === 'xlsx' ? '.xlsx' : ''}${exportFilters.toString() ? `?${exportFilters}` : ''}`;
      const response = await authorizedFetch(exportPath);
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error?.message || 'Unable to download M-Pesa agent records.');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = template
        ? `sales-agent-records-template.${format}`
        : `mpesa-agent-records.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      setRecordFeedback(error.message || 'Unable to download M-Pesa agent records.');
    }
  };
  const importAgentRecords = async (event) => {
    event.preventDefault();
    if (!recordFile) return;
    setRecordBusy(true);
    setRecordFeedback('');
    const body = new FormData();
    body.append('file', recordFile);
    try {
      const response = await authorizedFetch('/api/sales/reports/import', { method: 'POST', body });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const rowErrors = payload.data?.errors || [];
        const detail = rowErrors.slice(0, 3).map((item) => `Row ${item.row}: ${item.message}`).join(' · ');
        throw new Error(detail || payload.error?.message || 'Unable to import agent records.');
      }
      setRecordFile(null);
      event.currentTarget.reset();
      setRecordFeedback(`${payload.data?.created || 0} agent records imported.`);
      const refresh = await authorizedFetch('/api/sales/reports');
      const refreshedPayload = await refresh.json().catch(() => ({}));
      if (!refresh.ok) throw new Error(refreshedPayload.error?.message || 'Imported records, but could not refresh the list.');
      setReports(refreshedPayload.data || []);
      setAnalyticsRefreshKey((current) => current + 1);
    } catch (error) {
      setRecordFeedback(error.message || 'Unable to import agent records.');
    } finally {
      setRecordBusy(false);
    }
  };
  const startEditing = (report) => { setEditingReport(report ? { ...report } : null); setEditSalesperson(report?.employee_name || ''); setEditReportDate(report ? dateOf(report) : ''); setEditFeedback(''); };
  const salespersonNames = [...new Set(reports.map((report) => valueOf(report, 'employee_name')).filter(Boolean))].sort();
  const reportDates = [...new Set(reports.map(dateOf).filter(Boolean))].sort().reverse();
  const searchEditReport = () => {
    const match = reports.find((report) => valueOf(report, 'employee_name') === editSalesperson && dateOf(report) === editReportDate);
    startEditing(match);
    if (!match) setEditFeedback('No report found for that salesperson and date.');
  };
  const updateEditing = (field, value) => setEditingReport((current) => ({ ...current, [field]: value }));
  const saveEditing = async (event) => {
    event.preventDefault();
    try {
      const response = await fetch(apiUrl(`/api/sales/reports/${editingReport.id}`), { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` }, body: JSON.stringify(editingReport) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error?.message || 'Unable to update sales report.');
      setReports((current) => current.map((report) => report.id === editingReport.id ? payload.data : report));
      setAnalyticsRefreshKey((current) => current + 1);
      setEditingReport(null);
      setEditFeedback('Sales report updated successfully.');
    } catch (error) { setEditFeedback(error.message); }
  };
  return <section className="sales-reports-page" id="sales-reports">
    <div className="sales-page-hero"><div><p className="leave-kicker">{canViewEmployeePerformance ? 'MANAGEMENT REPORTING' : 'FIELD OPERATIONS'}</p><h2>{canViewEmployeePerformance ? 'Sales & Marketing Performance' : 'Sales Reports'}</h2><p className="leave-muted">{canViewEmployeePerformance ? 'Review team performance, registration trends, and follow-up priorities.' : 'Search visits and understand your client pipeline.'}</p></div></div>
    {(canManageAgentRecords || canAddClient) && <details className="sales-report-data-tools">
      <summary>Import or export report data</summary>
      <section className="sales-agent-record-tools" aria-label="M-Pesa agent record import and export">
        <div><p className="leave-kicker">REPORT DATA</p><h3>Import and export visit records</h3><p className="leave-muted">Use the CSV or Excel template for field visit reports. Managers must supply each field agent's employee ID. Uploads are validated as a complete batch before any records are saved.</p></div>
        <div className="sales-agent-record-actions">
          <button type="button" className="leave-secondary-button" onClick={() => downloadAgentRecords(true)}>Download CSV template</button>
          <button type="button" className="leave-secondary-button" onClick={() => downloadAgentRecords(true, 'xlsx')}>Download Excel template</button>
          <button type="button" className="leave-secondary-button" onClick={() => downloadAgentRecords(false)}>Export report records</button>
          <button type="button" className="leave-secondary-button" onClick={() => downloadAgentRecords(false, 'xlsx')}>Export report records (Excel)</button>
          {canManageAgentRecords && <form onSubmit={importAgentRecords}>
            <label>Import report CSV or Excel<input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required onChange={(event) => setRecordFile(event.target.files?.[0] || null)} /></label>
            <button type="submit" className="leave-primary-button" disabled={!recordFile || recordBusy}>{recordBusy ? 'Importing…' : 'Import records'}</button>
          </form>}
        </div>
        {recordFeedback && <p className="sales-agent-record-feedback" role="status">{recordFeedback}</p>}
      </section>
    </details>}
    {showReportCorrections && <section className="sales-edit-panel" aria-label="Edit sales report"><div className="sales-edit-heading"><div><p className="leave-kicker">REPORT CORRECTIONS</p><h3>Correct an employee report</h3></div>{editFeedback && <span role="status">{editFeedback}</span>}</div><div className="sales-edit-selector-row"><label>Salesperson name<select value={editSalesperson} onChange={(event) => { setEditSalesperson(event.target.value); setEditingReport(null); }}><option value="">Choose salesperson</option>{salespersonNames.map((name) => <option key={name} value={name}>{name}</option>)}</select></label><label>Report date<select value={editReportDate} onChange={(event) => { setEditReportDate(event.target.value); setEditingReport(null); }}><option value="">Choose date</option>{reportDates.map((date) => <option key={date} value={date}>{date}</option>)}</select></label><button type="button" className="leave-primary-button sales-search-button" onClick={searchEditReport} disabled={!editSalesperson || !editReportDate}>Search</button></div>{editingReport && <form className="sales-edit-grid" onSubmit={saveEditing}><label>Agent Name<input value={editingReport.agent_name || ''} onChange={(event) => updateEditing('agent_name', event.target.value)} required /></label><label>Agent Number<input value={editingReport.agent_number || ''} onChange={(event) => updateEditing('agent_number', event.target.value)} /></label><label>Store Number<input value={editingReport.store_number || ''} onChange={(event) => updateEditing('store_number', event.target.value)} /></label><label>Business Location<input value={editingReport.business_location || ''} onChange={(event) => updateEditing('business_location', event.target.value)} /></label><label>Status<select value={editingReport.outcome || ''} onChange={(event) => updateEditing('outcome', event.target.value)}>{Object.entries(outcomeLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label className="sales-full-field">Notes<textarea value={editingReport.notes || ''} onChange={(event) => updateEditing('notes', event.target.value)} rows="3" /></label><div className="form-actions"><button type="button" className="leave-secondary-button" onClick={() => setEditingReport(null)}>Cancel</button><button type="submit" className="leave-primary-button">Save correction</button></div></form>}</section>}
    <div className="report-view-tabs sales-report-tabs">
      <button type="button" className={tab === 'records' ? 'is-active' : ''} onClick={() => switchTab('records')}>Records ({filteredReports.length})</button>
      <button type="button" className={tab === 'appointments' ? 'is-active' : ''} onClick={() => switchTab('appointments')}>Appointments</button>
      <button type="button" className={tab === 'referrals' ? 'is-active' : ''} onClick={() => switchTab('referrals')}>Referral follow-up</button>
      {canManageSalesActions && <button type="button" className={tab === 'reminders' ? 'is-active' : ''} onClick={() => switchTab('reminders')}>Document follow-up</button>}
      <button type="button" className={tab === 'analytics' ? 'is-active' : ''} onClick={() => switchTab('analytics')}>{canViewEmployeePerformance ? 'Registration & performance' : 'Analytics'}</button>
    </div>
    {tab === 'records' && <section className="sales-visit-list">
      <div className="leave-section-heading">
        <div><p className="leave-kicker">FILTERED RESULTS</p><h3>Client visit records</h3></div>
        <div className="sales-record-heading-actions">
          <span className="section-meta">{displayedReports.length} of {showArchivedReports ? archivedReports.length : reports.length}</span>
          {canArchiveReports && <button type="button" className="leave-secondary-button"
            aria-pressed={showArchivedReports}
            onClick={() => {
              setShowArchivedReports((current) => !current);
              setSelectedReportIds([]);
              setActionError('');
              setActionFeedback('');
            }}>
            {showArchivedReports ? 'View active reports' : 'View archived reports'}
          </button>}
        </div>
      </div>
      <div className="sales-report-table-filters" aria-label="Filter sales report records">
        <label>Search<input value={filters.search} onChange={(event) => updateFilter('search', event.target.value)} placeholder="Salesperson, client, store, location..." /></label>
        <label>From<input type="date" value={filters.from} onChange={(event) => updateFilter('from', event.target.value)} /></label>
        <label>To<input type="date" value={filters.to} onChange={(event) => updateFilter('to', event.target.value)} /></label>
        <label>Client type<select aria-label="Filter report client type" value={filters.clientType} onChange={(event) => updateFilter('clientType', event.target.value)}><option value="">All clients</option><option value="new">New client</option><option value="existing">Existing client</option></select></label>
        {filters.clientType !== 'existing' && <label>Client outcome<select aria-label="Filter report client outcome" value={filters.status} onChange={(event) => updateFilter('status', event.target.value)}><option value="">All outcomes</option>{responseOptions.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</select></label>}
        {showNextStepFilter && <label>Interested next step<select aria-label="Filter interested next step" value={filters.nextStep} onChange={(event) => updateFilter('nextStep', event.target.value)}><option value="">Appointment or ready to register</option><option value="appointment">Appointment</option><option value="ready_to_register">Ready to register</option></select></label>}
        {showRegistrationFilter && <label>Registration<select aria-label="Filter report registration status" value={filters.registration} onChange={(event) => updateFilter('registration', event.target.value)}><option value="">All registration states</option><option value="COMPLETE">Complete</option><option value="INCOMPLETE">Incomplete</option></select></label>}
        <label>Agent category<select aria-label="Filter report agent category" value={filters.category} onChange={(event) => updateFilter('category', event.target.value)}><option value="">All categories</option><option value="agent">Agent / Dealer</option><option value="sub_agent">Sub-Agent</option></select></label>
        {canViewEmployeePerformance && fieldOfficers.length > 1 && <label>Salesperson<select value={filters.employee_id} onChange={(event) => updateFilter('employee_id', event.target.value)}><option value="">All salespeople</option>{fieldOfficers.map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select></label>}
        <button type="button" className="leave-text-button" onClick={clearFilters}>Clear filters</button>
      </div>
      {actionError && <p className="sales-record-feedback is-error" role="alert">{actionError}</p>}
      {actionFeedback && <p className="sales-record-feedback" role="status">{actionFeedback}</p>}
      {archivedError && <p className="sales-record-feedback is-error" role="alert">{archivedError}</p>}
      {selectedReports.length > 0 && <div className="sales-record-bulk-actions" aria-label="Selected visit report actions">
        <strong>{selectedReports.length} selected</strong>
        <button type="button" className="leave-secondary-button" onClick={() => exportReports(selectedReports, 'xlsx')}>Export selected Excel</button>
        <button type="button" className="leave-secondary-button" onClick={() => exportReports(selectedReports, 'csv')}>Export selected CSV</button>
        {!showArchivedReports && canArchiveReports && <button type="button" className="leave-secondary-button is-danger"
          onClick={() => archiveReports(selectedReports)} disabled={archiveBusy}>
          {archiveBusy ? 'Archiving…' : 'Archive selected'}
        </button>}
      </div>}
      {archivedLoading
        ? <p className="sales-record-feedback" role="status">Loading archived visit reports…</p>
        : displayedReports.length === 0
        ? <div className="sales-empty-state"><strong>No reports match your filters.</strong><button type="button" className="leave-text-button" onClick={clearFilters}>Clear filters</button></div>
        : <div className="sales-visit-table-wrap"><table className="leave-table">
          <thead><tr>
            <th className="sales-record-select-column"><input type="checkbox" aria-label="Select all visible visit reports"
              checked={allVisibleSelected} disabled={archiveBusy}
              onChange={(event) => setSelectedReportIds(event.target.checked
                ? displayedReports.map((report) => String(report.id))
                : [])} /></th>
            <th>Date</th><th>Sales &amp; Marketing agent</th><th>Client</th><th>Type</th><th>Status</th><th>Appointment</th><th>Category</th><th>Location</th><th>GPS / Google Maps</th><th>Product feedback / market insights</th><th>Registration</th><th>Referral</th><th>Referral follow-up</th><th>Actions</th>
          </tr></thead>
          <tbody>{displayedReports.map((report) => {
            const location = gpsLocationOf(report);
            const appointmentStatus = appointmentStatusOf(report);
            const referralFollowUpStatus = referralFollowUpStatusOf(report);
            const clientResponse = clientResponseOf(report);
            const interestedNextStep = nextStepOf(report);
            return <tr key={report.id || `${valueOf(report, 'agent_name')}-${dateOf(report)}`}>
            <td className="sales-record-select-column"><input type="checkbox"
              aria-label={`Select ${valueOf(report, 'agent_name') || 'client'} visit report`}
              checked={selectedReportIds.includes(String(report.id))}
              disabled={archiveBusy}
              onChange={(event) => setSelectedReportIds((current) => event.target.checked
                ? [...new Set([...current, String(report.id)])]
                : current.filter((id) => id !== String(report.id)))} /></td>
            <td>{dateOf(report) || '-'}</td>
            <td><strong>{valueOf(report, 'employee_name') || `Employee ${valueOf(report, 'employee_id') || ''}`}</strong></td>
            <td><strong>{valueOf(report, 'agent_name') || '-'}</strong><small>{valueOf(report, 'agent_number') || valueOf(report, 'store_number') || ''}</small></td>
            <td>{clientTypeOf(report) === 'existing' ? 'Existing' : 'New'}</td>
            <td><span className="sales-outcome">{responseLabels[clientResponse] || outcomeLabels[statusOf(report)] || statusOf(report) || '-'}</span>{clientResponse === 'interested' && interestedNextStep && <small>Next step: {outcomeLabels[interestedNextStep] || interestedNextStep}</small>}</td>
            <td>{appointmentStatus === 'none' ? '-' : <><strong>{appointmentDateOf(report) || 'Needs scheduling'}</strong><small>{appointmentTimeOf(report)}{appointmentTimeOf(report) ? ' · ' : ''}{appointmentStatus}</small></>}</td>
            <td>{categoryLabels[categoryOf(report)] || '-'}</td>
            <td>{valueOf(report, 'business_location') || '-'}</td>
            <td>{location
              ? <><a href={`https://www.google.com/maps/search/?api=1&query=${location.latitude},${location.longitude}`} target="_blank" rel="noopener noreferrer">Open in Google Maps</a><small>{location.latitude.toFixed(6)}, {location.longitude.toFixed(6)}{location.accuracy !== null ? ` · ±${Math.round(location.accuracy)} m` : ''}</small></>
              : 'Not captured'}</td>
            <td><strong>{valueOf(report, 'product_experience') || valueOf(report, 'notes') || '-'}</strong>{valueOf(report, 'market_insights') && <small>Market insight: {valueOf(report, 'market_insights')}</small>}</td>
            <td>{registrationOf(report) || '-'}</td>
            <td>{referralOf(report) ? 'Yes' : 'No'}</td>
            <td>{referralFollowUpStatus === 'none' ? '-' : referralFollowUpStatus === 'completed' ? 'Completed' : 'Open'}</td>
            <td><div className="sales-record-row-actions">
              <button type="button" className="leave-secondary-button" onClick={() => setViewingReport(report)}>View</button>
              {canArchiveReports && (showArchivedReports
                ? <button type="button" className="leave-secondary-button"
                  onClick={() => restoreReport(report)} disabled={archiveBusy}>
                  {archiveBusy ? 'Restoring…' : 'Restore'}
                </button>
                : <button type="button" className="leave-secondary-button is-danger"
                  onClick={() => archiveReports([report])} disabled={archiveBusy}>
                  Archive
                </button>)}
            </div></td>
          </tr>;
          })}</tbody>
        </table></div>}
    </section>}
    {viewingReport && <div className="sales-report-view-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setViewingReport(null);
      }}>
      <section className="sales-report-view-dialog" role="dialog" aria-modal="true"
        aria-labelledby="sales-report-view-title" tabIndex={-1}>
        <header>
          <div><p className="leave-kicker">VISIT REPORT</p>
            <h3 id="sales-report-view-title">{valueOf(viewingReport, 'agent_name') || 'Client visit'}</h3>
          </div>
          <button type="button" className="leave-secondary-button" aria-label="Close visit report"
            autoFocus onClick={() => setViewingReport(null)}>Close</button>
        </header>
        <dl>{reportExportColumns.map(([label, getValue]) => (
          <div key={label}><dt>{label}</dt><dd>{getValue(viewingReport) || '-'}</dd></div>
        ))}</dl>
      </section>
    </div>}
    {tab === 'appointments' && <SalesAppointmentSchedule
      reports={reports}
      onUpdated={updateReportInList}
      canApproveAppointments={canApproveAppointments || isSystemAdmin}
    />}
    {tab === 'referrals' && <SalesReferralFollowUps reports={reports} onUpdated={updateReportInList} canManage={canManageSalesActions} />}
    {tab === 'reminders' && canManageSalesActions && <>
      {canViewEmployeePerformance && <RegistrationFollowUpTable refreshKey={analyticsRefreshKey} />}
      <SalesRecoveryFollowUps />
    </>}
    {tab === 'analytics' && <>
      <div className="sales-report-analytics-filters" aria-label="Filter registration analytics">
        <label>From<input type="date" value={analyticsFilters.from} onChange={(event) => updateAnalyticsFilter('from', event.target.value)} /></label>
        <label>To<input type="date" value={analyticsFilters.to} onChange={(event) => updateAnalyticsFilter('to', event.target.value)} /></label>
        <label>Agent category<select aria-label="Filter analytics by Agent category" value={analyticsFilters.category} onChange={(event) => updateAnalyticsFilter('category', event.target.value)}><option value="">All (Agent + Sub-Agent)</option><option value="agent">Agent / Dealer</option><option value="sub_agent">Sub-Agent</option></select></label>
        <button type="button" className="leave-text-button" onClick={() => setAnalyticsFilters(emptyAnalyticsFilters)}>Clear filters</button>
      </div>
      <SalesRegistrationAnalytics
        filters={analyticsFilters}
        refreshKey={analyticsRefreshKey}
        canViewEmployeePerformance={canViewEmployeePerformance}
      />
    </>}
    {tab === 'analytics' && (canAddClient || canViewEmployeePerformance) && <SalesFieldAgentAnalytics />}
  </section>;
}
