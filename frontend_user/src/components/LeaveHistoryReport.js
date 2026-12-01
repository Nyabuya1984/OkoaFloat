import React, { useEffect, useState } from 'react';
import {
  archiveLeaveRequest,
  getLeaveHistoryReport,
  permanentlyDeleteLeaveRequest,
} from '../services/leaveApi';

const emptyFilters = { employee: '', from: '', to: '', status: '', leave_type_id: '' };

const formatDate = (value) => value
  ? new Date(`${value}T00:00:00`).toLocaleDateString()
  : '-';

export default function LeaveHistoryReport({ leaveTypes, canPermanentlyDelete }) {
  const [filters, setFilters] = useState(emptyFilters);
  const [archivedView, setArchivedView] = useState(false);
  const [page, setPage] = useState(1);
  const [refreshIndex, setRefreshIndex] = useState(0);
  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState({ pages: 0, total: 0 });
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    getLeaveHistoryReport({ ...filters, archived: archivedView, page, per_page: 50 })
      .then((response) => {
        if (!active) return;
        setRows(response.data || []);
        setPagination(response.pagination || { pages: 0, total: 0 });
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || 'Unable to load leave history.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [filters, archivedView, page, refreshIndex]);

  const selectedRequests = rows.filter((request) => selectedIds.includes(request.id));
  const allRowsSelected = rows.length > 0 && rows.every((request) => selectedIds.includes(request.id));

  const updateFilter = (key, value) => {
    setPage(1);
    setSelectedIds([]);
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const runAction = async (leaveRequest, action) => {
    const actionLabel = action === 'delete'
      ? 'permanently delete'
      : archivedView ? 'restore' : 'archive';
    const confirmation = action === 'delete'
      ? `Permanently delete ${leaveRequest.requester_name}'s leave request? This cannot be undone.`
      : `${actionLabel[0].toUpperCase()}${actionLabel.slice(1)} this leave request?`;
    if (!window.confirm(confirmation)) return;
    setBusyId(leaveRequest.id);
    setError('');
    setMessage('');
    try {
      if (action === 'delete') {
        await permanentlyDeleteLeaveRequest(leaveRequest.id);
      } else {
        await archiveLeaveRequest(leaveRequest.id, !archivedView);
      }
      setMessage(action === 'delete'
        ? 'Leave request permanently deleted.'
        : archivedView ? 'Leave request restored.' : 'Leave request archived.');
      setSelectedIds((current) => current.filter((id) => id !== leaveRequest.id));
      if (selectedRequest?.id === leaveRequest.id) setSelectedRequest(null);
      setRefreshIndex((current) => current + 1);
    } catch (requestError) {
      setError(requestError.message || 'Unable to update this leave record.');
    } finally {
      setBusyId(null);
    }
  };

  const runBulkAction = async (action) => {
    if (selectedRequests.length === 0) return;
    const actionLabel = action === 'delete'
      ? 'permanently delete'
      : archivedView ? 'restore' : 'archive';
    const confirmation = action === 'delete'
      ? `Permanently delete ${selectedRequests.length} selected leave ${selectedRequests.length === 1 ? 'request' : 'requests'}? This cannot be undone.`
      : `${actionLabel[0].toUpperCase()}${actionLabel.slice(1)} ${selectedRequests.length} selected leave ${selectedRequests.length === 1 ? 'request' : 'requests'}?`;
    if (!window.confirm(confirmation)) return;

    setBulkBusy(true);
    setError('');
    setMessage('');
    const completed = [];
    const failures = [];
    for (const leaveRequest of selectedRequests) {
      try {
        if (action === 'delete') {
          await permanentlyDeleteLeaveRequest(leaveRequest.id);
        } else {
          await archiveLeaveRequest(leaveRequest.id, !archivedView);
        }
        completed.push(leaveRequest);
      } catch (requestError) {
        failures.push({ leaveRequest, error: requestError });
      }
    }

    if (completed.length > 0) {
      const completedIds = new Set(completed.map((request) => request.id));
      setSelectedIds(failures.map(({ leaveRequest }) => leaveRequest.id));
      setMessage(`${completed.length} leave ${completed.length === 1 ? 'request' : 'requests'} ${action === 'delete' ? 'permanently deleted' : archivedView ? 'restored' : 'archived'}.`);
      if (selectedRequest && completedIds.has(selectedRequest.id)) setSelectedRequest(null);
      setRefreshIndex((current) => current + 1);
    } else {
      setSelectedIds(selectedRequests.map((request) => request.id));
    }
    if (failures.length > 0) {
      const firstError = failures[0].error?.message || 'Unable to update one or more leave records.';
      setError(`${failures.length} selected ${failures.length === 1 ? 'request' : 'requests'} could not be updated. ${firstError}`);
    }
    setBulkBusy(false);
  };

  const approvals = selectedRequest?.approval_steps || [];
  return (
    <section className="leave-section leave-history-report" aria-labelledby="leave-history-report-title">
      <div className="leave-section-heading">
        <div>
          <p className="leave-kicker">MANAGEMENT RECORDS</p>
          <h2 id="leave-history-report-title">Leave application history</h2>
          <p className="leave-muted">Review decisions, balances, and reasons for requests in your reporting scope.</p>
        </div>
        <div className="report-view-tabs" role="group" aria-label="Leave history records">
          <button type="button" className={!archivedView ? 'is-active' : ''} aria-pressed={!archivedView} onClick={() => { setPage(1); setSelectedIds([]); setArchivedView(false); }}>Current records</button>
          <button type="button" className={archivedView ? 'is-active' : ''} aria-pressed={archivedView} onClick={() => { setPage(1); setSelectedIds([]); setArchivedView(true); }}>Archive</button>
        </div>
      </div>
      {message && <div className="leave-alert success" role="status">{message}</div>}
      {error && <div className="leave-alert error" role="alert">{error}</div>}
      <div className="report-filter-bar leave-history-report-filters">
        <label>Employee<input value={filters.employee} onChange={(event) => updateFilter('employee', event.target.value)} placeholder="Name or employee ID" /></label>
        <label>From<input type="date" value={filters.from} onChange={(event) => updateFilter('from', event.target.value)} /></label>
        <label>To<input type="date" value={filters.to} onChange={(event) => updateFilter('to', event.target.value)} /></label>
        <label>Status<select value={filters.status} onChange={(event) => updateFilter('status', event.target.value)}><option value="">All statuses</option>{['pending', 'approved', 'rejected', 'cancelled', 'PENDING_HANDOVER', 'PENDING_DEPT_MANAGER', 'PENDING_GENERAL_MANAGER', 'manager_verification'].map((status) => <option value={status} key={status}>{status.replaceAll('_', ' ')}</option>)}</select></label>
        <label>Leave type<select value={filters.leave_type_id} onChange={(event) => updateFilter('leave_type_id', event.target.value)}><option value="">All leave types</option>{leaveTypes.map((type) => <option value={type.id} key={type.id}>{type.name}</option>)}</select></label>
        <button type="button" className="leave-text-button" onClick={() => { setPage(1); setSelectedIds([]); setFilters(emptyFilters); }}>Clear filters</button>
      </div>
      <div className="leave-history-report-summary" role="status">{pagination.total} {pagination.total === 1 ? 'record' : 'records'}</div>
      <div className="leave-history-bulk-actions" aria-label="Actions for selected leave requests">
        <span aria-live="polite">{selectedRequests.length} selected</span>
        <button
          type="button"
          className="leave-secondary-button"
          disabled={selectedRequests.length === 0 || bulkBusy || loading}
          onClick={() => runBulkAction('archive')}
        >
          {archivedView ? 'Restore selected' : 'Archive selected'}
        </button>
        {canPermanentlyDelete && <button
          type="button"
          className="leave-secondary-button danger-action"
          disabled={selectedRequests.length === 0 || bulkBusy || loading}
          onClick={() => runBulkAction('delete')}
        >
          Delete selected
        </button>}
      </div>
      <div className="leave-table-wrap">
        {loading ? <p className="leave-loading" role="status">Loading leave history…</p> : rows.length === 0 ? <p className="leave-empty">{archivedView ? 'No archived leave requests match these filters.' : 'No leave requests match these filters.'}</p> : (
          <table className="leave-table">
            <thead><tr><th className="leave-history-select-cell"><input type="checkbox" aria-label="Select all leave requests on this page" checked={allRowsSelected} disabled={loading || bulkBusy} onChange={(event) => setSelectedIds(event.target.checked ? rows.map((request) => request.id) : [])} /></th><th>Employee</th><th>Department</th><th>Leave type</th><th>Dates</th><th>Days</th><th>Remaining</th><th>Status</th><th>Approved By</th><th>Action</th></tr></thead>
            <tbody>{rows.map((request) => {
              const approvers = (request.approval_steps || [])
                .filter((step) => step.actor_name && String(step.decision).toLowerCase() === 'approve')
                .map((step) => step.actor_name);
              if (request.supervisor_name && String(request.supervisor_decision).toLowerCase() === 'approve') {
                approvers.push(request.supervisor_name);
              }
              const approvedBy = [...new Set(approvers)].join(', ')
                || (request.status === 'pending' ? 'Pending' : '—');
              return (
                <tr key={request.id} className={selectedIds.includes(request.id) ? 'is-selected' : ''}>
                  <td className="leave-history-select-cell"><input type="checkbox" aria-label={`Select ${request.requester_name}'s leave request`} checked={selectedIds.includes(request.id)} disabled={loading || bulkBusy} onChange={(event) => setSelectedIds((current) => event.target.checked ? [...current, request.id] : current.filter((id) => id !== request.id))} /></td>
                  <td>{request.requester_name}</td>
                  <td>{request.department_name}</td>
                  <td>{request.type_name}</td>
                  <td>{formatDate(request.start_date)} – {formatDate(request.end_date)}</td>
                  <td>{request.days_requested}</td>
                  <td>{request.remaining_leave_days === null ? '—' : `${request.remaining_leave_days} days`}</td>
                  <td><span className={`leave-status leave-status-${String(request.workflow_state || request.status).toLowerCase()}`}>{String(request.workflow_state || request.status).replaceAll('_', ' ')}</span></td>
                  <td>{approvedBy}</td>
                  <td className="leave-history-report-actions">
                    <button type="button" className="leave-text-button" disabled={bulkBusy} onClick={() => setSelectedRequest(request)}>View</button>
                    <button type="button" className="leave-text-button" disabled={busyId === request.id || bulkBusy} onClick={() => runAction(request, 'archive')}>{archivedView ? 'Restore' : 'Archive'}</button>
                    {canPermanentlyDelete && <button type="button" className="leave-text-button danger-action" disabled={busyId === request.id || bulkBusy} onClick={() => runAction(request, 'delete')}>Delete</button>}
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
        )}
      </div>
      {pagination.pages > 1 && <div className="leave-history-pagination">
        <button type="button" className="leave-secondary-button" disabled={page <= 1 || loading} onClick={() => { setSelectedIds([]); setPage((current) => current - 1); }}>Previous</button>
        <span>Page {page} of {pagination.pages}</span>
        <button type="button" className="leave-secondary-button" disabled={page >= pagination.pages || loading} onClick={() => { setSelectedIds([]); setPage((current) => current + 1); }}>Next</button>
      </div>}
      {selectedRequest && <div className="leave-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedRequest(null); }}>
        <section className="leave-modal leave-modal-wide leave-history-detail-modal" role="dialog" aria-modal="true" aria-labelledby="leave-history-detail-title">
          <div className="leave-modal-heading">
            <div><p className="leave-kicker">{selectedRequest.type_name || 'Leave'} · REQUEST #{selectedRequest.id}</p><h2 id="leave-history-detail-title">Request details</h2></div>
            <button type="button" className="leave-close" onClick={() => setSelectedRequest(null)} aria-label="Close leave request details">×</button>
          </div>
          <dl className="request-detail-grid">
            <strong>Employee</strong><span>{selectedRequest.requester_name}</span>
            <strong>Department</strong><span>{selectedRequest.department_name}</span>
            <strong>Leave type</strong><span>{selectedRequest.type_name}</span>
            <strong>Dates</strong><span>{formatDate(selectedRequest.start_date)} – {formatDate(selectedRequest.end_date)}</span>
            <strong>Days requested</strong><span>{selectedRequest.days_requested}</span>
            <strong>Remaining balance</strong><span>{selectedRequest.remaining_leave_days ?? 'Not available'}</span>
            <strong>Application reason</strong><span>{selectedRequest.reason || '—'}</span>
            <strong>Status</strong><span>{String(selectedRequest.workflow_state || selectedRequest.status).replaceAll('_', ' ')}</span>
          </dl>
          <h3>Approval history</h3>
          {approvals.length === 0 ? <p className="leave-muted">No approval decisions have been recorded yet.</p> : <div className="leave-table-wrap"><table className="leave-table"><thead><tr><th>Approver</th><th>Stage</th><th>Decision</th><th>Reason</th><th>Date</th></tr></thead><tbody>{approvals.map((step, index) => <tr key={`${step.stage_role}-${index}`}><td>{step.actor_name || '—'}</td><td>{String(step.stage_role || '').replaceAll('_', ' ')}</td><td>{step.decision}</td><td>{step.decision_comment || '—'}</td><td>{step.decided_at ? new Date(step.decided_at).toLocaleString() : '—'}</td></tr>)}</tbody></table></div>}
          <div className="leave-modal-actions leave-history-detail-actions">
            <div>
              <button type="button" className="leave-secondary-button" disabled={busyId === selectedRequest.id || bulkBusy} onClick={() => runAction(selectedRequest, 'archive')}>{archivedView ? 'Restore' : 'Archive'}</button>
              {canPermanentlyDelete && <button type="button" className="leave-secondary-button danger-action" disabled={busyId === selectedRequest.id || bulkBusy} onClick={() => runAction(selectedRequest, 'delete')}>Delete permanently</button>}
            </div>
            <button type="button" className="leave-secondary-button" onClick={() => setSelectedRequest(null)}>Close</button>
          </div>
        </section>
      </div>}
    </section>
  );
}
