import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Inbox, Mail, MailCheck, Send } from 'lucide-react';
import MFloatTableTools, { filterMFloatRows } from './MFloatTableTools';
import { internalMemoApi } from '../services/internalMemoApi';
import { organizationApi } from '../services/organizationApi';
import './InternalMemoPage.css';

const employeeColumns = [
  { key: 'employee_id', label: 'Employee ID' },
  { key: 'name', label: 'Employee' },
  { key: 'department', label: 'Department' },
  { key: 'position', label: 'Position' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
];

const formatDate = (value) => {
  if (!value) return '';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
};

const Toggle = ({ checked, onChange, children }) => (
  <label className="memo-option">
    <input type="checkbox" checked={checked} onChange={onChange} />
    <span>{children}</span>
  </label>
);

const InternalMemoPage = () => {
  const [options, setOptions] = useState(null);
  const [inbox, setInbox] = useState([]);
  const [sent, setSent] = useState([]);
  const [activeTab, setActiveTab] = useState('inbox');
  const [expandedMemo, setExpandedMemo] = useState(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [allHeads, setAllHeads] = useState(false);
  const [allEmployees, setAllEmployees] = useState(false);
  const [selectedEmployeeIds, setSelectedEmployeeIds] = useState([]);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [selectedDepartment, setSelectedDepartment] = useState('');
  const [viewingEmployee, setViewingEmployee] = useState(null);
  const [editingEmployee, setEditingEmployee] = useState(null);
  const [employeeForm, setEmployeeForm] = useState(null);
  const [savingEmployee, setSavingEmployee] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const loadPage = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const memoOptions = await internalMemoApi.getOptions();
      setOptions(memoOptions);
      const [receivedResult, sentResult] = await Promise.allSettled([
        internalMemoApi.getMemos('inbox'),
        memoOptions.can_send
          ? internalMemoApi.getMemos('sent')
          : Promise.resolve([]),
      ]);
      const loadErrors = [];
      if (receivedResult.status === 'fulfilled') {
        setInbox(receivedResult.value);
      } else {
        setInbox([]);
        loadErrors.push(`Inbox: ${receivedResult.reason.message || 'Unable to load memos.'}`);
      }
      if (sentResult.status === 'fulfilled') {
        setSent(sentResult.value);
      } else {
        setSent([]);
        loadErrors.push(`Sent: ${sentResult.reason.message || 'Unable to load memos.'}`);
      }
      if (loadErrors.length) setError(loadErrors.join(' '));
    } catch (loadError) {
      setError(loadError.message || 'Unable to load internal memos.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPage();
  }, [loadPage]);

  useEffect(() => {
    if (options?.can_send === false) setActiveTab('inbox');
  }, [options?.can_send]);

  const unreadCount = useMemo(
    () => inbox.filter((memo) => !memo.read_at).length,
    [inbox],
  );
  const employeeRows = useMemo(() => (
    options?.role === 'general_manager'
      ? options.employees || []
      : options?.recipients || []
  ), [options]);
  const filteredEmployeeRows = useMemo(() => filterMFloatRows(
    employeeRows.filter((employee) => (
      !selectedDepartment || employee.department === selectedDepartment
    )),
    employeeSearch,
  ), [employeeRows, employeeSearch, selectedDepartment]);
  const visibleEmployeeIds = useMemo(
    () => filteredEmployeeRows.map((employee) => employee.id),
    [filteredEmployeeRows],
  );
  const allVisibleEmployeesSelected = visibleEmployeeIds.length > 0
    && visibleEmployeeIds.every((id) => selectedEmployeeIds.includes(id));
  const hasAudience = options?.role === 'general_manager'
    ? allHeads || allEmployees || selectedEmployeeIds.length > 0
    : selectedEmployeeIds.length > 0;
  const hasEmployeeSelection = selectedEmployeeIds.length > 0 || allHeads || allEmployees;

  const toggleEmployee = (employeeId) => {
    setSelectedEmployeeIds((current) => (
      current.includes(employeeId)
        ? current.filter((id) => id !== employeeId)
        : [...current, employeeId]
    ));
  };

  const selectVisibleEmployees = (shouldSelect) => {
    setSelectedEmployeeIds((current) => (
      shouldSelect
        ? [...new Set([...current, ...visibleEmployeeIds])]
        : current.filter((id) => !visibleEmployeeIds.includes(id))
    ));
  };

  const startEmployeeMessage = (employee) => {
    setSelectedEmployeeIds((current) => (
      current.includes(employee.id) ? current : [...current, employee.id]
    ));
    setActiveTab('compose');
    setSuccess(`${employee.name} selected. Review your memo and send when ready.`);
    window.setTimeout(() => {
      document.getElementById('internal-memo-subject')?.focus();
    }, 0);
  };

  const startEmployeeEdit = (employee) => {
    setError('');
    setSuccess('');
    setEditingEmployee(employee);
    setEmployeeForm({
      full_name: employee.name || '',
      email: employee.email || '',
      phone_number: employee.phone || '',
      job_position_title: employee.position || '',
    });
  };

  const saveEmployee = async (event) => {
    event.preventDefault();
    setError('');
    setSuccess('');
    setSavingEmployee(true);
    try {
      await organizationApi.updateUserProfile(editingEmployee.id, {
        full_name: employeeForm.full_name,
        official_email: employeeForm.email,
        phone_number: employeeForm.phone_number,
        job_position_title: employeeForm.job_position_title,
      });
      setEditingEmployee(null);
      setEmployeeForm(null);
      setSuccess(`${employeeForm.full_name}’s details were updated.`);
      await loadPage();
    } catch (saveError) {
      setError(saveError.message || 'Unable to save employee details.');
    } finally {
      setSavingEmployee(false);
    }
  };

  const openMemo = async (memo) => {
    setExpandedMemo(expandedMemo === memo.id ? null : memo.id);
    if (memo.read_at) return;
    try {
      const result = await internalMemoApi.markRead(memo.id);
      setInbox((current) => current.map((item) => (
        item.id === memo.id ? { ...item, read_at: result.read_at } : item
      )));
    } catch (readError) {
      setError(readError.message || 'Unable to mark this memo as read.');
    }
  };

  const sendMemo = async (event) => {
    event.preventDefault();
    setError('');
    setSuccess('');
    if (!hasAudience) {
      setError('Message failed. Select at least one employee or audience before sending.');
      return;
    }
    if (!subject.trim() || !body.trim()) {
      setError('Message failed. Enter a subject and message before sending.');
      return;
    }
    let payload;
    if (options?.role === 'general_manager') {
      const audiences = [
        ...(allHeads ? ['all_heads'] : []),
        ...(allEmployees ? ['all_employees'] : []),
        ...(selectedEmployeeIds.length ? ['selected_employees'] : []),
      ];
      payload = { audiences, employee_ids: selectedEmployeeIds };
    } else {
      payload = {
        audience: 'selected_recipients',
        recipient_ids: selectedEmployeeIds,
      };
    }
    setSending(true);
    try {
      await internalMemoApi.sendMemo({ subject, body, ...payload });
      setSuccess('Message sent successfully.');
      setSubject('');
      setBody('');
      setAllHeads(false);
      setAllEmployees(false);
      setSelectedEmployeeIds([]);
      setEmployeeSearch('');
      setSelectedDepartment('');
      await loadPage();
      setActiveTab('sent');
    } catch (sendError) {
      setError(`Message failed. ${sendError.message || 'Please try again.'}`);
    } finally {
      setSending(false);
    }
  };

  const renderInbox = () => (
    <div className="memo-list">
      {inbox.length ? inbox.map((memo) => (
        <article className={`memo-card ${memo.read_at ? '' : 'unread'}`} key={memo.id}>
          <button type="button" className="memo-card-trigger" onClick={() => openMemo(memo)}>
            <span className="memo-card-icon">{memo.read_at ? <MailCheck size={19} /> : <Mail size={19} />}</span>
            <span className="memo-card-copy">
              <span className="memo-card-title">{memo.subject}</span>
              <span className="memo-card-meta">From {memo.sender.name} · {formatDate(memo.created_at)}</span>
            </span>
            {!memo.read_at && <span className="memo-unread-label">Unread</span>}
          </button>
          {expandedMemo === memo.id && (
            <div className="memo-message">
              <p>{memo.body}</p>
              <span>{memo.read_at ? `Read ${formatDate(memo.read_at)}` : 'Just marked as read'}</span>
            </div>
          )}
        </article>
      )) : <div className="memo-empty"><Inbox size={24} /><strong>Your inbox is clear</strong><span>Internal messages sent to you will appear here.</span></div>}
    </div>
  );

  const renderSent = () => (
    <div className="memo-list">
      {sent.length ? sent.map((memo) => (
        <article className="memo-card" key={memo.id}>
          <button type="button" className="memo-card-trigger" onClick={() => setExpandedMemo(expandedMemo === memo.id ? null : memo.id)}>
            <span className="memo-card-icon"><Send size={18} /></span>
            <span className="memo-card-copy">
              <span className="memo-card-title">{memo.subject}</span>
              <span className="memo-card-meta">Sent {formatDate(memo.created_at)}</span>
            </span>
            <span className="memo-read-count">{memo.read_count}/{memo.recipient_count} read</span>
          </button>
          {expandedMemo === memo.id && (
            <div className="memo-message">
              <p>{memo.body}</p>
              <div className="memo-recipient-list">
                <strong>Recipients and read status</strong>
                {memo.recipients.map((recipient) => (
                  <span key={recipient.id}>
                    {recipient.name} · {recipient.read_at ? `Read ${formatDate(recipient.read_at)}` : 'Not read'}
                  </span>
                ))}
              </div>
            </div>
          )}
        </article>
      )) : <div className="memo-empty"><Send size={24} /><strong>No sent memos yet</strong><span>Memos you send will be saved here.</span></div>}
    </div>
  );

  const canSubmit = Boolean(hasAudience && subject.trim() && body.trim() && !sending);

  return (
    <main className="internal-memo-page">
      <header className="memo-page-header">
        <div>
          <span className="memo-eyebrow">TEAM COMMUNICATION</span>
          <h1>Internal Memos</h1>
          <p>Share important updates with the right people and track who has read them.</p>
        </div>
        <div className="memo-header-stat"><Inbox size={18} /><span><strong>{unreadCount}</strong> unread</span></div>
      </header>

      {error && <div className="memo-alert error" role="alert">{error}</div>}
      {success && <div className="memo-alert success" role="status"><Check size={17} />{success}</div>}

      <nav className="memo-tabs" aria-label="Internal memo sections">
        <button type="button" className={activeTab === 'inbox' ? 'active' : ''} onClick={() => setActiveTab('inbox')}>
          <Inbox size={17} /> Inbox {unreadCount > 0 && <span>{unreadCount}</span>}
        </button>
        {options?.can_send && (
          <>
            <button type="button" className={activeTab === 'sent' ? 'active' : ''} onClick={() => setActiveTab('sent')}><Send size={17} /> Sent</button>
            <button type="button" className={activeTab === 'compose' ? 'active' : ''} onClick={() => setActiveTab('compose')}><Mail size={17} /> New memo</button>
          </>
        )}
      </nav>

      {loading ? <div className="memo-loading">Loading your internal memos…</div> : (
        <>
          {activeTab === 'inbox' && renderInbox()}
          {activeTab === 'sent' && options?.can_send && renderSent()}
          {activeTab === 'compose' && options?.can_send && (
                <form id="internal-memo-form" className="memo-compose" onSubmit={sendMemo}>
              <div className="memo-compose-heading"><div><span className="memo-eyebrow">NEW MESSAGE</span><h2>Compose a memo</h2></div></div>
              <label className="memo-field">Subject
                <input id="internal-memo-subject" maxLength={160} value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="What is this memo about?" required />
              </label>
              <label className="memo-field">Message
                <textarea maxLength={5000} rows={6} value={body} onChange={(event) => setBody(event.target.value)} placeholder="Write your message…" required />
                <small>{body.length}/5000 characters</small>
              </label>
              <div className="memo-recipient-heading"><h3>Choose recipients</h3><span>Only eligible people can be selected.</span></div>
              {options.role === 'general_manager' ? (
                <div className="memo-global-audiences">
                  <Toggle checked={allHeads} onChange={(event) => setAllHeads(event.target.checked)}>
                    All Heads of Department
                  </Toggle>
                  <Toggle checked={allEmployees} onChange={(event) => setAllEmployees(event.target.checked)}>
                    All employees in all departments
                  </Toggle>
                </div>
              ) : (
                <p className="memo-scope-note">
                  Select employees in {options.scope_department || 'your assigned team'}.
                </p>
              )}
              <MFloatTableTools
                tableName="Employees"
                rows={employeeRows.filter((employee) => (
                  !selectedDepartment || employee.department === selectedDepartment
                ))}
                columns={employeeColumns}
                searchValue={employeeSearch}
                onSearch={setEmployeeSearch}
                onError={(exportError) => setError(exportError.message || 'Unable to export employees.')}
                extraActions={(
                  <>
                    {(options.departments?.length || 0) > 1 && (
                      <label className="memo-department-filter">Department
                        <select value={selectedDepartment} onChange={(event) => setSelectedDepartment(event.target.value)}>
                          <option value="">All departments</option>
                          {(options.departments || []).map((department) => (
                            <option key={department.id} value={department.name}>{department.name}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    <span className="memo-selected-count">
                      {options.role === 'general_manager' && allEmployees
                        ? 'All employees selected'
                        : options.role === 'general_manager' && allHeads && !selectedEmployeeIds.length
                          ? 'All Heads selected'
                          : `${selectedEmployeeIds.length} selected`}
                    </span>
                    <button
                      type="submit"
                      form="internal-memo-form"
                      className="memo-send-button"
                      disabled={!canSubmit}
                    >
                      {sending ? 'Sending…' : 'Send message'}
                    </button>
                    {hasEmployeeSelection && (
                      <button
                        type="button"
                        className="memo-clear-button"
                        onClick={() => {
                          setSelectedEmployeeIds([]);
                          setAllHeads(false);
                          setAllEmployees(false);
                        }}
                        disabled={sending}
                      >
                        Clear selection
                      </button>
                    )}
                  </>
                )}
              />
              <div className="memo-employee-table-wrap">
                <table className="memo-employee-table">
                  <colgroup>
                    <col className="memo-column-select" />
                    <col className="memo-column-employee" />
                    <col className="memo-column-department" />
                    <col className="memo-column-position" />
                    <col className="memo-column-email" />
                    <col className="memo-column-phone" />
                    <col className="memo-column-status" />
                    <col className="memo-column-actions" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          aria-label="Select all visible employees"
                          checked={allVisibleEmployeesSelected}
                          onChange={(event) => selectVisibleEmployees(event.target.checked)}
                        />
                      </th>
                      <th>Employee</th>
                      <th>Department</th>
                      <th>Position</th>
                      <th>Email</th>
                      <th>Phone</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEmployeeRows.map((employee) => (
                      <tr className={selectedEmployeeIds.includes(employee.id) ? 'is-selected' : ''} key={employee.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${employee.name}`}
                            checked={selectedEmployeeIds.includes(employee.id)}
                            onChange={() => toggleEmployee(employee.id)}
                          />
                        </td>
                        <td><strong>{employee.name}</strong><small>{employee.employee_id}</small></td>
                        <td>{employee.department || '—'}</td>
                        <td>{employee.position || '—'}</td>
                        <td title={employee.email || ''}>{employee.email || '—'}</td>
                        <td title={employee.phone || ''}>{employee.phone || '—'}</td>
                        <td><span className="memo-employee-status">{employee.status || 'Active'}</span></td>
                        <td>
                          <div className="memo-row-actions">
                            <button type="button" onClick={() => setViewingEmployee(employee)}>View</button>
                            <button type="button" onClick={() => startEmployeeMessage(employee)}>Send message</button>
                            <button
                              type="button"
                              onClick={() => startEmployeeEdit(employee)}
                              disabled={!employee.can_edit}
                              title={employee.can_edit ? 'Edit employee details' : 'You do not have permission to edit this employee.'}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="memo-delete-action"
                              disabled
                              title="Permanent employee deletion is restricted to System Administrators."
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {!filteredEmployeeRows.length && (
                      <tr><td className="memo-no-employees" colSpan={8}>No employees match this search and department.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="memo-compose-actions">
                <span>
                  {selectedEmployeeIds.length} employee{selectedEmployeeIds.length === 1 ? '' : 's'} selected.
                  {options.role === 'general_manager' && (allHeads || allEmployees)
                    ? ` ${allHeads ? 'All Heads of Department' : ''}${allHeads && allEmployees ? ' and ' : ''}${allEmployees ? 'all employees' : ''} will also receive this memo.`
                    : ' The memo will be delivered in-app.'}
                </span>
              </div>
            </form>
          )}
          {activeTab === 'sent' && !options?.can_send && renderInbox()}
          {activeTab === 'compose' && !options?.can_send && renderInbox()}
        </>
      )}
      {viewingEmployee && (
        <div className="memo-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setViewingEmployee(null);
        }}>
          <section className="memo-modal" role="dialog" aria-modal="true" aria-labelledby="memo-employee-view-title">
            <div className="memo-modal-heading">
              <div><span className="memo-eyebrow">EMPLOYEE PROFILE</span><h2 id="memo-employee-view-title">{viewingEmployee.name}</h2></div>
              <button type="button" className="memo-modal-close" onClick={() => setViewingEmployee(null)} aria-label="Close employee details">×</button>
            </div>
            <dl className="memo-employee-details">
              <div><dt>Employee ID</dt><dd>{viewingEmployee.employee_id || '—'}</dd></div>
              <div><dt>Department</dt><dd>{viewingEmployee.department || '—'}</dd></div>
              <div><dt>Position</dt><dd>{viewingEmployee.position || '—'}</dd></div>
              <div><dt>Email</dt><dd>{viewingEmployee.email || '—'}</dd></div>
              <div><dt>Phone</dt><dd>{viewingEmployee.phone || '—'}</dd></div>
              <div><dt>Status</dt><dd>{viewingEmployee.status || 'Active'}</dd></div>
            </dl>
            <div className="memo-modal-actions"><button type="button" onClick={() => setViewingEmployee(null)}>Close</button></div>
          </section>
        </div>
      )}
      {editingEmployee && employeeForm && (
        <div className="memo-modal-backdrop" role="presentation">
          <section className="memo-modal" role="dialog" aria-modal="true" aria-labelledby="memo-employee-edit-title">
            <div className="memo-modal-heading">
              <div><span className="memo-eyebrow">EMPLOYEE PROFILE</span><h2 id="memo-employee-edit-title">Edit employee details</h2></div>
              <button type="button" className="memo-modal-close" onClick={() => {
                setEditingEmployee(null);
                setEmployeeForm(null);
              }} aria-label="Close employee editor" disabled={savingEmployee}>×</button>
            </div>
            <form className="memo-employee-edit-form" onSubmit={saveEmployee}>
              <label>Full name<input value={employeeForm.full_name} onChange={(event) => setEmployeeForm((current) => ({ ...current, full_name: event.target.value }))} required /></label>
              <label>Official email<input type="email" autoComplete="email" value={employeeForm.email} onChange={(event) => setEmployeeForm((current) => ({ ...current, email: event.target.value }))} required /></label>
              <label>Phone<input autoComplete="tel" value={employeeForm.phone_number} onChange={(event) => setEmployeeForm((current) => ({ ...current, phone_number: event.target.value }))} required /></label>
              <label>Position<input value={employeeForm.job_position_title} onChange={(event) => setEmployeeForm((current) => ({ ...current, job_position_title: event.target.value }))} required /></label>
              <p>Department and reporting-line changes are managed separately to protect organizational access.</p>
              <div className="memo-modal-actions">
                <button type="button" onClick={() => {
                  setEditingEmployee(null);
                  setEmployeeForm(null);
                }} disabled={savingEmployee}>Cancel</button>
                <button type="submit" className="memo-modal-save" disabled={savingEmployee}>
                  {savingEmployee ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
};

export default InternalMemoPage;
