import React, { useCallback, useEffect, useState } from 'react';
import { apiUrl } from '../services/apiConfig';
import { getAuthToken, refreshAuthToken } from '../services/authStorage';
import './SalesRecoveryFollowUps.css';

const requirements = {
  agent: ['certificate_of_incorporation', 'company_kra_pin', 'six_months_commission', 'owners_directors_national_ids', 'cr12_directors'],
  sub_agent: ['business_permit', 'individual_kra_pin', 'six_months_commission', 'subagent_agent_contract', 'owner_national_id', 'sign_contract'],
};
const labels = {
  business_permit: 'Business permit', individual_kra_pin: 'Individual KRA PIN',
  six_months_commission: 'Six months commission statement',
  subagent_agent_contract: 'Sub-agent/agent contract', owner_national_id: 'Owner national ID',
  sign_contract: 'Signed contract', certificate_of_incorporation: 'Certificate of incorporation',
  company_kra_pin: 'Company KRA PIN', owners_directors_national_ids: 'Owners/directors national IDs',
  cr12_directors: 'CR12 directors', witness_name: 'Witness name',
  witness_id_number: 'Witness ID number', witness_phone: 'Witness phone',
};
const witnessKeys = ['witness_name', 'witness_id_number', 'witness_phone'];

const missingDocumentsFor = (task) => (
  (requirements[task.customer_type] || [])
    .filter((key) => (task.missing_requirements || []).includes(key))
);

async function request(path, options = {}) {
  const send = () => fetch(apiUrl(path), {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {}),
    },
  });
  let response = await send();
  if (response.status === 401 && await refreshAuthToken()) response = await send();
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof payload.error === 'string'
      ? payload.error
      : payload.error?.message || payload.message;
    throw new Error(detail || `Request failed with status ${response.status}.`);
  }
  return payload.data;
}

export default function SalesRecoveryFollowUps() {
  const [tasks, setTasks] = useState([]);
  const [expanded, setExpanded] = useState(null);
  const [documents, setDocuments] = useState({});
  const [witness, setWitness] = useState({});
  const [notes, setNotes] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sendingReminderId, setSendingReminderId] = useState(null);

  const refresh = useCallback(async () => {
    const rows = await request('/api/sales/reports/recovery-follow-ups');
    setTasks(Array.isArray(rows) ? rows : []);
  }, []);
  useEffect(() => { refresh().catch((requestError) => setError(requestError.message)); }, [refresh]);

  const submit = async (event, task) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await request(`/api/sales/reports/${task.report_id}/recovery-follow-up`, {
        method: 'PATCH',
        body: JSON.stringify({ documents, ...witness, notes }),
      });
      setMessage(result.status === 'COMPLETE'
        ? `${task.client_name} registration is complete.`
        : `${task.client_name} remains open: ${result.missing_requirements.map((key) => labels[key] || key).join(', ')}.`);
      setExpanded(null);
      setDocuments({});
      setWitness({});
      setNotes('');
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  const sendReminder = async (task) => {
    setSendingReminderId(task.report_id);
    setError('');
    setMessage('');
    try {
      const result = await request(
        `/api/sales/analytics/registration-records/${task.report_id}/reminder`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      if (!result.sms_sent) {
        setError(
          result.sms_detail
            || `The reminder was recorded, but SMS delivery to ${task.client_name} was unavailable.`,
        );
        return;
      }
      const remainingDocuments = (result.missing_documents || [])
        .join(', ');
      setMessage(
        `Reminder sent to ${task.client_name}. Remaining documents: ${remainingDocuments}.`,
      );
    } catch (requestError) {
      setError(requestError.message || 'Unable to send the document reminder.');
    } finally {
      setSendingReminderId(null);
    }
  };

  return <section className="sales-recovery-follow-ups" aria-label="Incomplete registration recovery">
    <header className="sales-recovery-heading">
      <div>
        <p className="leave-kicker">DOCUMENT FOLLOW-UP</p>
        <h3>Incomplete field registrations</h3>
        <p>Review the documents still needed, send a personalized SMS reminder, and update the recovery checklist.</p>
      </div>
      <span className="sales-recovery-count">{tasks.length} open</span>
    </header>
    {error && <p role="alert" className="leave-alert error">{error}</p>}
    {message && <p role="status" className="leave-alert success">{message}</p>}
    {!tasks.length && !error && (
      <div className="sales-recovery-empty">
        <strong>All caught up</strong>
        <span>No incomplete field registrations need recovery.</span>
      </div>
    )}
    <div className="sales-recovery-list">
      {tasks.map((task) => {
        const missingDocuments = missingDocumentsFor(task);
        const canSendReminder = task.has_contact_phone && missingDocuments.length > 0;
        const isExpanded = expanded === task.report_id;
        return <article className="sales-recovery-task" key={task.report_id}>
          <div className="sales-recovery-task-header">
            <div>
              <span className="sales-recovery-task-kicker">
                {task.customer_type === 'sub_agent' ? 'Sub-Agent' : 'Agent / Dealer'}
              </span>
              <h4>{task.client_name || task.agent_name || 'Client registration'}</h4>
              <p>Registered by {task.employee_name || 'Unassigned'} · {task.date_visited || 'Date not recorded'}</p>
            </div>
            <span className="sales-recovery-status">Incomplete registration</span>
          </div>

          <div className="sales-recovery-task-details">
            <div>
              <span>Follow-up due</span>
              <strong>{task.due_date || 'Within seven days'}</strong>
            </div>
            <div>
              <span>Documents remaining</span>
              <strong>{missingDocuments.length}</strong>
            </div>
          </div>

          <section className="sales-recovery-missing" aria-label={`Documents remaining for ${task.client_name || 'client'}`}>
            <h5>Documents still required</h5>
            {missingDocuments.length
              ? <ul>{missingDocuments.map((key) => <li key={key}>{labels[key] || key}</li>)}</ul>
              : <p>No outstanding documents. Complete the remaining witness details below.</p>}
            {!task.has_contact_phone
              && <p className="sales-recovery-note">A client phone number is required to send an SMS reminder.</p>}
          </section>

          <div className="sales-recovery-actions">
            <button
              type="button"
              className="sales-recovery-send-button"
              onClick={() => sendReminder(task)}
              disabled={!canSendReminder || Boolean(sendingReminderId) || busy}
              title={!task.has_contact_phone
                ? 'A client phone number is required to send a reminder.'
                : !missingDocuments.length
                  ? 'There are no outstanding documents to include in a reminder.'
                  : 'Send a personalized SMS listing the remaining documents.'}
            >
              {sendingReminderId === task.report_id ? 'Sending…' : 'Send document reminder'}
            </button>
            <button
              type="button"
              className="leave-secondary-button"
              onClick={() => {
                setExpanded(isExpanded ? null : task.report_id);
                setDocuments({});
                setWitness({});
                setNotes(task.notes || '');
              }}
              disabled={Boolean(sendingReminderId) || busy}
            >
              {isExpanded ? 'Close recovery' : 'Update checklist'}
            </button>
          </div>

          {isExpanded && <form className="sales-recovery-form" onSubmit={(event) => submit(event, task)}>
            <fieldset>
              <legend>Documents verified</legend>
              <p>Select only the documents that have been received and verified.</p>
              <div className="sales-recovery-document-grid">
                {(requirements[task.customer_type] || [])
                  .filter((key) => (task.missing_requirements || []).includes(key))
                  .map((key) => <label key={key}>
                    <input
                      type="checkbox"
                      checked={Boolean(documents[key])}
                      onChange={(event) => setDocuments((current) => ({
                        ...current,
                        [key]: event.target.checked,
                      }))}
                    />
                    <span>{labels[key] || key}</span>
                  </label>)}
              </div>
            </fieldset>
            {witnessKeys.some((key) => (task.missing_requirements || []).includes(key)) && (
              <div className="sales-recovery-witness-grid">
                {witnessKeys
                  .filter((key) => (task.missing_requirements || []).includes(key))
                  .map((key) => <label key={key}>{labels[key]}
                    <input
                      value={witness[key] || ''}
                      onChange={(event) => setWitness((current) => ({
                        ...current,
                        [key]: event.target.value,
                      }))}
                    />
                  </label>)}
              </div>
            )}
            <label className="sales-recovery-notes">Recovery notes
              <textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                maxLength="1000"
                rows="3"
              />
            </label>
            <div className="sales-recovery-form-actions">
              <span>Changes are recorded in the recovery history.</span>
              <button type="submit" className="leave-primary-button" disabled={busy}>
                {busy ? 'Saving…' : 'Save recovery update'}
              </button>
            </div>
          </form>}
        </article>;
      })}
    </div>
  </section>;
}
