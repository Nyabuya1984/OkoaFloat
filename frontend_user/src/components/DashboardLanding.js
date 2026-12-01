import React, { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { apiUrl, readJsonResponse } from '../services/apiConfig';
import { getAuthToken, refreshAuthToken } from '../services/authStorage';

const registrationDocumentLabels = {
  business_permit: 'Business permit',
  individual_kra_pin: 'Individual KRA PIN',
  six_months_commission: 'Six months commission statement',
  subagent_agent_contract: 'Sub-Agent / Agent contract',
  owner_national_id: 'Owner national ID',
  sign_contract: 'Signed contract',
  certificate_of_incorporation: 'Certificate of incorporation',
  company_kra_pin: 'Company KRA PIN',
  owners_directors_national_ids: 'Owners/directors national IDs',
  cr12_directors: 'CR12 directors',
  witness_name: 'Witness name',
  witness_id_number: 'Witness ID number',
  witness_phone: 'Witness phone',
};

const registrationDocumentLabel = (item) => {
  const key = typeof item === 'string' ? item : item?.key;
  return registrationDocumentLabels[key] || String(key || '').replaceAll('_', ' ');
};

const registrationCustomerType = (followUp) => String(followUp.customer_type || '')
  .trim()
  .toLowerCase()
  .replace(/[\s-]+/g, '_');

const registrationCustomerTypeLabel = (followUp) => {
  const type = registrationCustomerType(followUp);
  if (type === 'sub_agent') return 'Sub-agent';
  return type === 'agent' ? 'Agent' : 'Unknown';
};

const registrationFollowUpId = (followUp) => String(followUp.id ?? followUp.report_id ?? '');

export default function DashboardLanding({
  currentUser,
  tier,
  departmentName,
  overview,
  pendingRequests,
  availableDays,
  pendingCount,
  usedDays,
  loading,
  message,
  canAccessSalesReports,
  canViewEmployeePerformance,
  canAccessDebtCollection,
  onNavigate,
}) {
  const [registrationFollowUps, setRegistrationFollowUps] = useState([]);
  const [registrationFollowUpsLoading, setRegistrationFollowUpsLoading] = useState(false);
  const [registrationFollowUpsError, setRegistrationFollowUpsError] = useState('');
  const [registrationCustomerTypeFilter, setRegistrationCustomerTypeFilter] = useState('all');
  const [selectedRegistrationFollowUpIds, setSelectedRegistrationFollowUpIds] = useState([]);
  const [selectedRegistrationFollowUp, setSelectedRegistrationFollowUp] = useState(null);
  const employeeName = currentUser?.name || currentUser?.full_name || 'there';
  const pendingApprovals = pendingRequests.length;
  const personalRequests = overview.requests || [];
  const awaitingUpdates = personalRequests.filter((request) => (
    [
      'pending',
      'handover_pending',
      'team_leader_pending',
      'department_manager_pending',
      'general_manager_pending',
      'manager_verification',
      'PENDING_HANDOVER',
      'PENDING_DEPT_MANAGER',
      'PENDING_GENERAL_MANAGER',
    ]
      .includes(request.workflow_state || request.status)
  )).length;
  const manager = ['general_manager', 'department_manager', 'team_leader'].includes(tier);
  const canViewRegistrationFollowUps = canAccessSalesReports
    && ['general_manager', 'department_manager', 'team_leader'].includes(tier);
  const filteredRegistrationFollowUps = registrationFollowUps.filter((followUp) => (
    registrationCustomerTypeFilter === 'all'
    || registrationCustomerType(followUp) === registrationCustomerTypeFilter
  ));
  const selectedRegistrationFollowUps = filteredRegistrationFollowUps.filter((followUp) => (
    selectedRegistrationFollowUpIds.includes(registrationFollowUpId(followUp))
  ));
  const allVisibleRegistrationFollowUpsSelected = filteredRegistrationFollowUps.length > 0
    && filteredRegistrationFollowUps.every((followUp) => (
      selectedRegistrationFollowUpIds.includes(registrationFollowUpId(followUp))
    ));
  const pageLabel = tier === 'general_manager'
    ? 'Organization Overview'
    : tier === 'team_leader' ? 'Team Leader Workspace' : 'Department Overview';
  const approvalLabel = tier === 'general_manager'
    ? 'Organization approvals'
    : tier === 'team_leader' ? 'Team approvals' : 'Approvals needing attention';

  useEffect(() => {
    if (!selectedRegistrationFollowUp) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setSelectedRegistrationFollowUp(null);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [selectedRegistrationFollowUp]);

  const exportRegistrationFollowUps = (format) => {
    const rowsToExport = selectedRegistrationFollowUps.length
      ? selectedRegistrationFollowUps
      : filteredRegistrationFollowUps;
    const spreadsheetValue = (value) => {
      const text = String(value ?? '');
      return /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
    };
    const worksheet = XLSX.utils.aoa_to_sheet([
      ['Client', 'Type', 'Registered by', 'Registration date', 'Location', 'Missing documents'],
      ...rowsToExport.map((followUp) => [
        followUp.business_owner_name || followUp.agent_name || 'Client registration',
        registrationCustomerTypeLabel(followUp),
        followUp.employee_name || 'Unassigned',
        followUp.registration_date || followUp.date_visited || '',
        followUp.business_location || '',
        (followUp.missing_requirements || []).map(registrationDocumentLabel).join(', '),
      ].map(spreadsheetValue)),
    ]);
    const filename = `incomplete-registration-follow-ups-${new Date().toISOString().slice(0, 10)}`;

    if (format === 'excel') {
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Incomplete follow-ups');
      XLSX.writeFile(workbook, `${filename}.xlsx`);
      return;
    }

    const csv = XLSX.utils.sheet_to_csv(worksheet);
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], {
      type: 'text/csv;charset=utf-8',
    }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filename}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  useEffect(() => {
    if (!canViewRegistrationFollowUps) {
      setRegistrationFollowUps([]);
      setSelectedRegistrationFollowUpIds([]);
      setRegistrationFollowUpsError('');
      setRegistrationFollowUpsLoading(false);
      return undefined;
    }

    let active = true;
    const loadRegistrationFollowUps = async () => {
      setRegistrationFollowUps([]);
      setSelectedRegistrationFollowUpIds([]);
      setRegistrationFollowUpsLoading(true);
      setRegistrationFollowUpsError('');
      try {
        const allFollowUps = [];
        let totalRows = Infinity;
        for (let page = 1; allFollowUps.length < totalRows; page += 1) {
          const query = new URLSearchParams({
            metric: 'incomplete',
            page: String(page),
            per_page: '100',
          });
          const send = () => fetch(apiUrl(
            `/api/sales/analytics/registration-records?${query.toString()}`,
          ), {
            headers: getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {},
          });
          let response = await send();
          if (response.status === 401 && await refreshAuthToken()) response = await send();
          const payload = await readJsonResponse(response, 'The server responded unexpectedly.');
          if (!response.ok) {
            throw new Error(payload.error?.message || 'Unable to load incomplete registration follow-ups.');
          }
          if (
            !Array.isArray(payload.data?.rows)
            || typeof payload.data?.total_rows !== 'number'
            || !Number.isFinite(payload.data.total_rows)
            || payload.data.total_rows < 0
          ) {
            throw new Error('The server returned an invalid registration follow-up list.');
          }
          allFollowUps.push(...payload.data.rows);
          totalRows = payload.data.total_rows;
          if (!payload.data.rows.length) break;
        }
        if (active) setRegistrationFollowUps(allFollowUps);
      } catch (requestError) {
        if (active) {
          setRegistrationFollowUpsError(
            requestError.message || 'Unable to load incomplete registration follow-ups.',
          );
        }
      } finally {
        if (active) setRegistrationFollowUpsLoading(false);
      }
    };

    loadRegistrationFollowUps();
    return () => { active = false; };
  }, [canAccessSalesReports, canViewRegistrationFollowUps, currentUser?.id, tier]);

  return (
    <main className={`leave-main dashboard-page role-dashboard role-dashboard-${tier}`} aria-labelledby="dashboard-page-title">
      <header className="leave-header">
        <div>
          <p className="leave-kicker">{manager
            ? tier === 'general_manager' ? 'ORGANIZATION WORKSPACE' : tier === 'team_leader' ? 'TEAM WORKSPACE' : 'DEPARTMENT WORKSPACE'
            : 'PERSONAL WORKSPACE'}</p>
          <h1 id="dashboard-page-title">{manager ? pageLabel : `Good day, ${employeeName}`}</h1>
          <p className="leave-muted">{manager
            ? tier === 'general_manager'
              ? 'Organization-wide workload, approvals, and operational follow-up.'
              : `${departmentName || 'Your department'} · Focus on team workload, approvals, and operational follow-up.`
            : 'Your leave, requests, and self-service actions in one place.'}</p>
        </div>
        {!manager && <div className="leave-header-actions">
          <button className="leave-primary-button leave-apply-button" type="button" onClick={() => onNavigate('apply-leave')}>Apply for leave</button>
        </div>}
      </header>

      {message && <div className={`leave-alert ${message.type}`} role={message.type === 'error' ? 'alert' : 'status'}>{message.text}</div>}
      {loading ? <div className="leave-loading" role="status">Loading your workspace…</div> : manager ? <>
        <section className="role-dashboard-kpis" aria-label="Team overview">
          <article className="role-dashboard-kpi is-highlight">
            <span>{approvalLabel}</span>
            <strong>{pendingApprovals}</strong>
            <small>{pendingApprovals === 1 ? 'request awaiting review' : 'requests awaiting review'}</small>
          </article>
          <article className="role-dashboard-kpi">
            <span>{tier === 'general_manager' ? 'Organization' : 'Department'}</span>
            <strong className="role-dashboard-department">{tier === 'general_manager' ? 'All departments' : departmentName || 'Assigned department'}</strong>
            <small>{tier === 'general_manager' ? 'Organization-wide operations' : tier === 'team_leader' ? 'Group-level operations' : 'Department-level operations'}</small>
          </article>
          <article className="role-dashboard-kpi">
            <span>Leave workflow</span>
            <strong>{pendingApprovals ? 'Action required' : 'On track'}</strong>
            <small>{pendingApprovals ? 'Review assigned requests' : 'No assigned approvals pending'}</small>
          </article>
        </section>
        {canViewRegistrationFollowUps && (
          <section className="role-dashboard-panel role-dashboard-registration-follow-ups" aria-label="Incomplete registration follow-ups">
            <header className="role-dashboard-follow-ups-header">
              <div>
                <p className="leave-kicker">SALES &amp; MARKETING</p>
                <h2>Incomplete registration follow-ups</h2>
                <p>{tier === 'general_manager'
                  ? 'Organization-wide registrations requiring document recovery.'
                  : tier === 'team_leader'
                    ? 'Registrations requiring document recovery for your team.'
                    : 'Registrations requiring document recovery in your department.'}</p>
              </div>
              <strong className="role-dashboard-follow-up-count">
                {filteredRegistrationFollowUps.length} open
              </strong>
            </header>
            {registrationFollowUpsLoading
              ? <p className="leave-muted" role="status">Loading incomplete registrations…</p>
              : registrationFollowUpsError
                ? <p className="leave-error" role="alert">{registrationFollowUpsError}</p>
                : registrationFollowUps.length === 0
                  ? <p className="leave-muted">No incomplete registrations need follow-up.</p>
                    : <>
                      <div className="role-dashboard-follow-up-tools">
                        <label>
                          Agent or sub-agent
                          <select
                            aria-label="Filter agent or sub-agent registrations"
                            value={registrationCustomerTypeFilter}
                            onChange={(event) => {
                              setRegistrationCustomerTypeFilter(event.target.value);
                              setSelectedRegistrationFollowUpIds([]);
                            }}
                          >
                            <option value="all">All types</option>
                            <option value="agent">Agent</option>
                            <option value="sub_agent">Sub-agent</option>
                          </select>
                        </label>
                        {selectedRegistrationFollowUps.length > 0 && (
                          <span className="role-dashboard-follow-up-selected" role="status">
                            {selectedRegistrationFollowUps.length} selected
                          </span>
                        )}
                        <button
                          type="button"
                          className="leave-secondary-button"
                          disabled={!filteredRegistrationFollowUps.length}
                          onClick={() => exportRegistrationFollowUps('excel')}
                        >
                          {selectedRegistrationFollowUps.length ? 'Export selected Excel' : 'Export Excel'}
                        </button>
                        <button
                          type="button"
                          className="leave-secondary-button"
                          disabled={!filteredRegistrationFollowUps.length}
                          onClick={() => exportRegistrationFollowUps('csv')}
                        >
                          {selectedRegistrationFollowUps.length ? 'Export selected CSV' : 'Export CSV'}
                        </button>
                      </div>
                      {filteredRegistrationFollowUps.length === 0
                        ? <p className="leave-muted">No incomplete registrations match this type.</p>
                        : <div className="role-dashboard-follow-up-table-wrap">
                          <table className="role-dashboard-follow-up-table">
                            <thead>
                              <tr>
                                <th scope="col">
                                  <input
                                    type="checkbox"
                                    aria-label="Select all visible incomplete registration follow-ups"
                                    checked={allVisibleRegistrationFollowUpsSelected}
                                    onChange={(event) => setSelectedRegistrationFollowUpIds(
                                      event.target.checked
                                        ? filteredRegistrationFollowUps.map(registrationFollowUpId)
                                        : [],
                                    )}
                                  />
                                </th>
                                <th scope="col">Client</th>
                                <th scope="col">Type</th>
                                <th scope="col">Registered by</th>
                                <th scope="col">Registration date</th>
                                <th scope="col">Missing documents</th>
                                <th scope="col">Actions</th>
                              </tr>
                            </thead>
                            <tbody>
                              {filteredRegistrationFollowUps.map((followUp) => {
                                const missingRequirements = followUp.missing_requirements || [];
                                const followUpId = registrationFollowUpId(followUp);
                                return (
                                  <tr key={followUpId}>
                                    <td>
                                      <input
                                        type="checkbox"
                                        aria-label={`Select ${followUp.business_owner_name || followUp.agent_name || 'client registration'}`}
                                        checked={selectedRegistrationFollowUpIds.includes(followUpId)}
                                        onChange={(event) => {
                                          setSelectedRegistrationFollowUpIds((current) => (
                                            event.target.checked
                                              ? [...new Set([...current, followUpId])]
                                              : current.filter((id) => id !== followUpId)
                                          ));
                                        }}
                                      />
                                    </td>
                                    <td>{followUp.business_owner_name || followUp.agent_name || 'Client registration'}</td>
                                    <td>{registrationCustomerTypeLabel(followUp)}</td>
                                    <td>{followUp.employee_name || 'Unassigned'}</td>
                                    <td>{followUp.registration_date || followUp.date_visited || '—'}</td>
                                    <td>
                                      <strong>{missingRequirements.length} remaining</strong>
                                      <span>{missingRequirements.map(registrationDocumentLabel).join(', ') || 'No missing document details recorded'}</span>
                                    </td>
                                    <td>
                                      <div className="role-dashboard-follow-up-row-actions">
                                        <button
                                          type="button"
                                          className="leave-secondary-button"
                                          onClick={() => setSelectedRegistrationFollowUp(followUp)}
                                        >
                                          View
                                        </button>
                                        <button
                                          type="button"
                                          className="role-dashboard-action is-priority"
                                          onClick={() => onNavigate('sales-documentfollowup')}
                                        >
                                          Review follow-up
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>}
                    </>}
          </section>
        )}
        <section className="role-dashboard-panel">
          <div className="leave-section-heading">
            <div><p className="leave-kicker">{tier === 'team_leader' ? 'GROUP EXECUTION' : 'DEPARTMENT OPERATIONS'}</p><h2>{tier === 'team_leader' ? 'Team priorities' : 'Department priorities'}</h2></div>
          </div>
          <div className="role-dashboard-actions">
            {pendingApprovals > 0 && <button type="button" className="role-dashboard-action is-priority" onClick={() => onNavigate('approvals')}>
              <strong>Review {pendingApprovals} pending {pendingApprovals === 1 ? 'approval' : 'approvals'}</strong><span>Open the assigned leave approval queue</span>
            </button>}
            <button type="button" className="role-dashboard-action" onClick={() => onNavigate('calendar')}>
              <strong>Leave calendar</strong><span>Review team schedules and planned leave</span>
            </button>
            <button type="button" className="role-dashboard-action" onClick={() => onNavigate('employees')}>
              <strong>{tier === 'team_leader' ? 'Group members' : 'Department directory'}</strong><span>View people and their current assignments</span>
            </button>
            {canAccessSalesReports && <button type="button" className="role-dashboard-action" onClick={() => onNavigate('sales-reports')}>
              <strong>{tier === 'general_manager' ? 'Sales & Marketing reports' : 'Sales team performance'}</strong><span>Review employee outcomes, registration trends, and follow-up gaps</span>
            </button>}
            {canAccessDebtCollection && <button type="button" className="role-dashboard-action" onClick={() => onNavigate('debt-collection')}>
              <strong>Debt Collection operations</strong><span>Open department follow-up and collection reports</span>
            </button>}
          </div>
        </section>
        <p className="role-dashboard-note">Detailed approval decisions and operational records are available in their dedicated pages.</p>
      </> : <>
        <section className="role-dashboard-kpis" aria-label="Personal summary">
          <article className="role-dashboard-kpi is-highlight"><span>Leave available</span><strong>{availableDays}</strong><small>days across your leave balances</small></article>
          <article className="role-dashboard-kpi"><span>Days taken</span><strong>{usedDays}</strong><small>across all leave types</small></article>
          <article className="role-dashboard-kpi"><span>Requests awaiting updates</span><strong>{awaitingUpdates}</strong><small>leave requests in progress</small></article>
        </section>
        <section className="role-dashboard-panel">
          <div className="leave-section-heading"><div><p className="leave-kicker">YOUR WORKSPACE</p><h2>Quick actions</h2></div></div>
          <div className="role-dashboard-actions">
            <button type="button" className="role-dashboard-action" onClick={() => onNavigate('apply-leave')}><strong>Apply for leave</strong><span>Start a new leave request</span></button>
            <button type="button" className="role-dashboard-action" onClick={() => onNavigate('my-leave')}><strong>My leave</strong><span>{personalRequests.length} {personalRequests.length === 1 ? 'request' : 'requests'} · {pendingCount} pending</span></button>
            <button type="button" className="role-dashboard-action" onClick={() => onNavigate('history')}><strong>Leave history</strong><span>Review previous requests and decisions</span></button>
            {canAccessSalesReports && !canViewEmployeePerformance && <button type="button" className="role-dashboard-action" onClick={() => onNavigate('client-registration')}><strong>Add Client</strong><span>Record a Sales &amp; Marketing client visit</span></button>}
            {canAccessDebtCollection && <button type="button" className="role-dashboard-action" onClick={() => onNavigate('debt-collection')}><strong>Debt Collection</strong><span>Open your assigned operations workspace</span></button>}
          </div>
        </section>
      </>}
      {selectedRegistrationFollowUp && (
        <div className="role-dashboard-follow-up-backdrop" role="presentation">
          <section
            className="role-dashboard-follow-up-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="registration-follow-up-title"
          >
            <header>
              <div>
                <p className="leave-kicker">INCOMPLETE REGISTRATION</p>
                <h2 id="registration-follow-up-title">
                  {selectedRegistrationFollowUp.business_owner_name
                    || selectedRegistrationFollowUp.agent_name
                    || 'Client registration'}
                </h2>
              </div>
              <button
                type="button"
                className="leave-secondary-button"
                onClick={() => setSelectedRegistrationFollowUp(null)}
              >
                Close
              </button>
            </header>
            <dl>
              <div><dt>Type</dt><dd>{registrationCustomerTypeLabel(selectedRegistrationFollowUp)}</dd></div>
              <div><dt>Registered by</dt><dd>{selectedRegistrationFollowUp.employee_name || 'Unassigned'}</dd></div>
              <div><dt>Registration date</dt><dd>{selectedRegistrationFollowUp.registration_date || selectedRegistrationFollowUp.date_visited || '—'}</dd></div>
              <div><dt>Location</dt><dd>{selectedRegistrationFollowUp.business_location || '—'}</dd></div>
              <div><dt>Missing documents</dt><dd>{(selectedRegistrationFollowUp.missing_requirements || []).map(registrationDocumentLabel).join(', ') || 'No missing document details recorded'}</dd></div>
            </dl>
          </section>
        </div>
      )}
    </main>
  );
}
