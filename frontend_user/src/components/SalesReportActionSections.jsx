import React, { useEffect, useMemo, useState } from 'react';
import { apiUrl } from '../services/apiConfig';
import { getAuthToken, refreshAuthToken } from '../services/authStorage';
import {
  appointmentDateOf,
  appointmentStatusOf,
  appointmentTimeOf,
  isAppointmentReport,
  referralFollowUpStatusOf,
  reportHasReferral,
  reportValue,
} from './salesReportActionUtils';
import './sales/sales-report-actions.css';

const requestAction = async (path, body, method = 'PATCH') => {
  const send = () => fetch(apiUrl(path), {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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
};

const isReminderSettings = (settings) => (
  settings
  && typeof settings.default_send_time === 'string'
  && typeof settings.allow_representative_custom_reminders === 'boolean'
  && typeof settings.notifications_enabled === 'boolean'
);

const clientNameOf = (report) => reportValue(report, 'business_owner_name')
  || reportValue(report, 'agent_name')
  || 'Client';

const statusLabels = {
  scheduled: 'Scheduled',
  rescheduled: 'Rescheduled',
  cancelled: 'Cancelled',
  archived: 'Archived',
  upcoming: 'Upcoming',
  overdue: 'Past appointment',
  unscheduled: 'Needs scheduling',
  completed: 'Completed',
};

export function SalesAppointmentReminderSettings() {
  const [sendTime, setSendTime] = useState('18:00');
  const [allowRepresentativeCustomReminders, setAllowRepresentativeCustomReminders] = useState(true);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    requestAction('/api/sales/appointments/reminder-settings', undefined, 'GET')
      .then((settings) => {
        if (!isReminderSettings(settings)) {
          throw new Error('The server returned incomplete appointment reminder settings. Ensure the latest backend and database migrations are installed.');
        }
        if (!active) return;
        setSendTime(settings.default_send_time);
        setAllowRepresentativeCustomReminders(settings.allow_representative_custom_reminders);
        setNotificationsEnabled(settings.notifications_enabled);
        setSettingsLoaded(true);
      })
      .catch((requestError) => {
        if (active) {
          setSettingsLoaded(false);
          setError(requestError.message || 'Unable to load appointment reminder settings.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [loadAttempt]);

  const saveSettings = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const settings = await requestAction(
        '/api/sales/appointments/reminder-settings',
        { default_send_time: sendTime },
      );
      if (!isReminderSettings(settings)) {
        throw new Error('The server returned incomplete appointment reminder settings.');
      }
      setSendTime(settings.default_send_time);
      setMessage('Appointment reminder time saved.');
    } catch (requestError) {
      setError(requestError.message || 'Unable to save appointment reminder settings.');
    } finally {
      setSaving(false);
    }
  };

  const saveToggle = async (setting, enabled) => {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const settings = await requestAction(
        '/api/sales/appointments/reminder-settings',
        { [setting]: enabled },
      );
      if (!isReminderSettings(settings)) {
        throw new Error('The server returned incomplete appointment reminder settings.');
      }
      setAllowRepresentativeCustomReminders(
        settings.allow_representative_custom_reminders,
      );
      setNotificationsEnabled(settings.notifications_enabled);
      setMessage('Appointment reminder settings saved.');
    } catch (requestError) {
      setError(requestError.message || 'Unable to save appointment reminder settings.');
    } finally {
      setSaving(false);
    }
  };

  return <section className="admin-card sales-appointment-reminder-settings" aria-labelledby="sales-appointment-reminder-settings-title">
    <div className="leave-section-heading">
      <div><p className="leave-kicker">SALES &amp; MARKETING</p><h2 id="sales-appointment-reminder-settings-title">Appointment reminders</h2></div>
    </div>
    <p className="leave-muted">Set the default time for appointment reminders sent to the client and assigned representative. Control whether sales representatives can customize reminder times and whether appointment notifications are sent.</p>
    {error && <p role="alert" className="leave-alert error">{error}</p>}
    {message && <p role="status" className="leave-alert success">{message}</p>}
    {!settingsLoaded && !loading && <button
      type="button"
      className="leave-secondary-button sales-reminder-settings-retry"
      onClick={() => setLoadAttempt((attempt) => attempt + 1)}
    >
      Retry loading settings
    </button>}
    <form className="admin-form" onSubmit={saveSettings}>
      <div className="sales-reminder-time-setting">
        <label>Default reminder time (East Africa Time)
          <input
            type="time"
            value={sendTime}
            onChange={(event) => setSendTime(event.target.value)}
            required
            disabled={!settingsLoaded || loading || saving}
          />
        </label>
        <small>Default: 6:00 PM on the day before the appointment.</small>
      </div>
      <label className="sales-reminder-setting-toggle">
        <input
          type="checkbox"
          role="switch"
          aria-label="Allow sales reps to adjust reminder times"
          checked={allowRepresentativeCustomReminders}
          onChange={(event) => saveToggle(
            'allow_representative_custom_reminders',
            event.target.checked,
          )}
          disabled={!settingsLoaded || loading || saving}
        />
        <span>Allow sales reps to adjust reminder times</span>
      </label>
      <label className="sales-reminder-setting-toggle">
        <input
          type="checkbox"
          role="switch"
          aria-label="Send appointment notifications"
          checked={notificationsEnabled}
          onChange={(event) => saveToggle(
            'notifications_enabled',
            event.target.checked,
          )}
          disabled={!settingsLoaded || loading || saving}
        />
        <span>Send appointment notifications</span>
      </label>
      <button type="submit" className="leave-primary-button" disabled={!settingsLoaded || loading || saving}>
        {loading ? 'Loading settings…' : saving ? 'Saving…' : 'Save reminder time'}
      </button>
    </form>
  </section>;
}

export function SalesAppointmentSchedule({
  reports = [],
  onUpdated,
  canApproveAppointments = false,
}) {
  const [statusFilter, setStatusFilter] = useState('all');
  const [viewingId, setViewingId] = useState(null);
  const [rejectingId, setRejectingId] = useState(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const appointments = useMemo(() => reports.filter(isAppointmentReport), [reports]);
  const filteredAppointments = useMemo(
    () => appointments
      .filter((report) => {
        const archived = Boolean(report.appointment?.archived_at);
        if (statusFilter === 'archived') return archived;
        if (archived) return false;
        if (['scheduled', 'rescheduled', 'cancelled', 'completed'].includes(statusFilter)) {
          return report.appointment?.status === statusFilter;
        }
        return statusFilter === 'all' || appointmentStatusOf(report) === statusFilter;
      })
      .sort((left, right) => {
        const leftDate = appointmentDateOf(left) || '9999-12-31';
        const rightDate = appointmentDateOf(right) || '9999-12-31';
        return leftDate.localeCompare(rightDate);
      }),
    [appointments, statusFilter],
  );
  const counts = useMemo(() => appointments.reduce((result, report) => {
    const status = report.appointment?.archived_at ? 'archived' : appointmentStatusOf(report);
    result[status] = (result[status] || 0) + 1;
    return result;
  }, {}), [appointments]);

  const archiveAppointment = async (report) => {
    setBusyId(report.id);
    setError('');
    setMessage('');
    try {
      const updatedReport = await requestAction(
        `/api/sales/reports/${report.id}/appointment/archive`,
        { archived: true },
      );
      onUpdated?.(updatedReport);
      setMessage(`${clientNameOf(report)} appointment archived.`);
    } catch (requestError) {
      setError(requestError.message || 'Unable to update this appointment.');
    } finally {
      setBusyId(null);
    }
  };

  const decideAppointment = async (report, decision) => {
    if (decision === 'rejected' && !rejectionReason.trim()) {
      setError('A reason is required when rejecting an appointment.');
      return;
    }
    setBusyId(report.id);
    setError('');
    setMessage('');
    try {
      const updatedReport = await requestAction(
        `/api/sales/reports/${report.id}/appointment/approval`,
        {
          decision,
          ...(decision === 'rejected' ? { rejection_reason: rejectionReason.trim() } : {}),
        },
        'POST',
      );
      onUpdated?.(updatedReport);
      setRejectingId(null);
      setRejectionReason('');
      setMessage(`${clientNameOf(report)} appointment ${decision}.`);
    } catch (requestError) {
      setError(requestError.message || 'Unable to update this appointment.');
    } finally {
      setBusyId(null);
    }
  };

  return <section className="sales-action-section" aria-label="Appointment scheduling">
    <div className="leave-section-heading">
      <div><p className="leave-kicker">APPOINTMENT SCHEDULE</p><h3>Interested clients with appointments</h3></div>
      <span>{appointments.length} total</span>
    </div>
    <p className="leave-muted">Review appointments and approve or reject each request. Unacted appointments are approved automatically at their scheduled start time.</p>
    <div className="sales-action-summary">
      <span><strong>{counts.upcoming || 0}</strong> upcoming</span>
      <span><strong>{counts.overdue || 0}</strong> past appointments</span>
      <span><strong>{counts.unscheduled || 0}</strong> need scheduling</span>
    </div>
    <label className="sales-action-filter">Appointment status
      <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
        <option value="all">All appointments</option>
        <option value="archived">Archived</option>
        <option value="scheduled">Scheduled</option>
        <option value="rescheduled">Rescheduled</option>
        <option value="upcoming">Upcoming</option>
        <option value="overdue">Past appointments</option>
        <option value="unscheduled">Needs scheduling</option>
        <option value="completed">Completed</option>
        <option value="cancelled">Cancelled</option>
      </select>
    </label>
    {error && <p role="alert" className="leave-alert error">{error}</p>}
    {message && <p role="status" className="leave-alert success">{message}</p>}
    {!filteredAppointments.length
      ? <div className="sales-empty-state">{appointments.length ? 'No appointments match this status filter.' : 'No interested clients have scheduled an appointment.'}</div>
      : <div className="sales-action-list">{filteredAppointments.map((report) => {
        const status = appointmentStatusOf(report);
        const date = appointmentDateOf(report);
        const time = appointmentTimeOf(report);
        const appointment = report.appointment || {};
        const archived = Boolean(appointment.archived_at);
        const bookingStatus = archived
          ? 'archived'
          : reportValue(report, 'appointment_status') || appointment.status || appointmentStatusOf(report);
        const endTime = appointment.local_end?.split('T')[1]?.slice(0, 5);
        const deliveryStatus = appointment.reminder_status || reportValue(report, 'appointment_reminder_status');
        const customReminder = appointment.custom_reminder_at;
        const reminderScheduleLabel = customReminder
          ? `Custom: ${customReminder.slice(0, 16).replace('T', ' ')} EAT · ${
            appointment.reminder_schedule_override_by === 'system_admin'
              ? 'Administrator'
              : 'Representative'
          }`
          : 'Default: evening before';
        return <article className="sales-action-card" key={report.id}>
          <div className="sales-action-card-heading">
            <div><strong>{clientNameOf(report)}</strong><small>{reportValue(report, 'agent_name') || 'Agent not recorded'} · {reportValue(report, 'customer_type') || 'Category not recorded'}</small></div>
            <span className={`sales-action-status is-${bookingStatus}`}>{statusLabels[bookingStatus] || statusLabels[status]}</span>
          </div>
          <div className="sales-appointment-table-wrap">
            <table className="sales-appointment-table">
              <thead><tr><th>Client Name</th><th>Contact</th><th>Date &amp; time</th><th>Location</th><th>Status</th><th>Approval</th><th>Reminder schedule</th><th>Action</th></tr></thead>
              <tbody><tr>
                <td><strong>{clientNameOf(report)}</strong></td>
                <td>{reportValue(report, 'contact_phone') || 'Not recorded'}</td>
                <td>{date || 'Date not set'}{time ? <small>{time}{endTime ? `–${endTime}` : ''} EAT</small> : null}</td>
                <td>{(appointment.channel || reportValue(report, 'appointment_channel')) === 'virtual'
                  ? <a href={appointment.meeting_link || reportValue(report, 'appointment_meeting_link')} target="_blank" rel="noreferrer">Open meeting link</a>
                  : appointment.location || reportValue(report, 'business_location') || 'Not recorded'}</td>
                <td><span className={`sales-action-status is-${bookingStatus}`}>{statusLabels[bookingStatus] || statusLabels[status]}</span></td>
                <td>
                  <span className={`sales-action-status is-${appointment.approval_status || 'pending'}`}>
                    {appointment.approval_status || 'pending'}
                  </span>
                  {appointment.approval_decided_by_name && <small>
                    {(appointment.approval_status === 'rejected' ? 'Rejected' : 'Approved') + ' by '}
                    {appointment.approval_decided_by_designation
                      ? `${appointment.approval_decided_by_designation} — `
                      : ''}
                    {appointment.approval_decided_by_name}
                  </small>}
                  {appointment.approval_rejection_reason && <small>{appointment.approval_rejection_reason}</small>}
                </td>
                <td>{reminderScheduleLabel}
                  {deliveryStatus === 'sent' && appointment.reminder_sent_at
                    ? <small>Sent {new Date(appointment.reminder_sent_at).toLocaleString()}</small>
                    : deliveryStatus === 'cancelled'
                      ? <small>Not sent / cancelled</small>
                      : <small>{deliveryStatus === 'failed' ? 'Delivery failed' : 'Pending'}</small>}
                </td>
                <td className="sales-appointment-actions">
                  <div>
                    <button type="button" className="leave-secondary-button" onClick={() => setViewingId((current) => current === report.id ? null : report.id)}>
                      {viewingId === report.id ? 'Hide' : 'View'}
                    </button>
                    {canApproveAppointments && !archived && appointment.approval_status === 'pending' && <>
                      <button type="button" className="leave-primary-button" onClick={() => decideAppointment(report, 'approved')} disabled={busyId === report.id}>Approve</button>
                      <button type="button" className="leave-secondary-button" onClick={() => { setRejectingId((current) => current === report.id ? null : report.id); setRejectionReason(''); setError(''); }} disabled={busyId === report.id}>Reject</button>
                    </>}
                    {canApproveAppointments && !archived && <button type="button" className="leave-secondary-button" onClick={() => archiveAppointment(report)} disabled={busyId === report.id}>Archive</button>}
                  </div>
                </td>
              </tr></tbody>
            </table>
          </div>
          {viewingId === report.id && (
            <dl className="sales-appointment-details">
              <div><dt>Business / outlet</dt><dd>{reportValue(report, 'agent_name') || 'Not recorded'} · {reportValue(report, 'store_number') || 'Store not recorded'} · {reportValue(report, 'business_location') || 'Location not recorded'}</dd></div>
              <div><dt>Assigned representative</dt><dd>{appointment.representative_name || reportValue(report, 'employee_name') || 'Not recorded'} · {appointment.representative_phone || 'Contact not recorded'}</dd></div>
              <div><dt>Appointment channel</dt><dd>{appointment.channel === 'virtual' ? 'Virtual' : 'In-person'}{appointment.meeting_link ? ` · ${appointment.meeting_link}` : ''}</dd></div>
              <div><dt>Approval</dt><dd>
                {appointment.approval_status || 'pending'}
                {appointment.approval_decided_by_name && ` · ${
                  appointment.approval_status === 'rejected' ? 'Rejected' : 'Approved'
                } by ${
                  appointment.approval_decided_by_designation
                    ? `${appointment.approval_decided_by_designation} — `
                    : ''
                }${appointment.approval_decided_by_name}`}
                {appointment.approval_rejection_reason ? ` · Reason: ${appointment.approval_rejection_reason}` : ''}
              </dd></div>
              <div><dt>Remarks</dt><dd>{reportValue(report, 'notes') || 'No remarks recorded.'}</dd></div>
            </dl>
          )}
          {rejectingId === report.id && (
            <form className="sales-action-edit" onSubmit={(event) => { event.preventDefault(); decideAppointment(report, 'rejected'); }}>
              <label>Reason for rejection<textarea value={rejectionReason} onChange={(event) => setRejectionReason(event.target.value)} maxLength={1000} required /></label>
              <button type="submit" className="leave-primary-button" disabled={busyId === report.id}>{busyId === report.id ? 'Rejecting…' : 'Confirm rejection'}</button>
              <button type="button" className="leave-secondary-button" onClick={() => { setRejectingId(null); setRejectionReason(''); }} disabled={busyId === report.id}>Cancel</button>
            </form>
          )}
        </article>;
      })}</div>}
  </section>;
}

export function SalesReferralFollowUps({ reports = [], onUpdated, canManage = true }) {
  const [statusFilter, setStatusFilter] = useState('open');
  const [notes, setNotes] = useState({});
  const [dueDates, setDueDates] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const referrals = useMemo(
    () => reports.filter(reportHasReferral)
      .filter((report) => statusFilter === 'all' || referralFollowUpStatusOf(report) === statusFilter),
    [reports, statusFilter],
  );
  const openCount = reports.filter((report) => reportHasReferral(report) && referralFollowUpStatusOf(report) === 'open').length;
  const completeCount = reports.filter((report) => reportHasReferral(report) && referralFollowUpStatusOf(report) === 'completed').length;

  const updateFollowUp = async (event, report) => {
    event.preventDefault();
    const currentStatus = referralFollowUpStatusOf(report);
    const nextStatus = currentStatus === 'completed' ? 'open' : 'completed';
    const savedFollowUp = reportValue(report, 'referral_follow_up') || {};
    setBusyId(report.id);
    setError('');
    setMessage('');
    try {
      const updatedReport = await requestAction(`/api/sales/reports/${report.id}/referral-follow-up`, {
        status: nextStatus,
        due_date: dueDates[report.id] ?? savedFollowUp.due_date ?? '',
        notes: notes[report.id] ?? savedFollowUp.notes ?? '',
      });
      onUpdated?.(updatedReport);
      setMessage(`${clientNameOf(report)} referral follow-up ${nextStatus}.`);
    } catch (requestError) {
      setError(requestError.message || 'Unable to update referral follow-up.');
    } finally {
      setBusyId(null);
    }
  };

  return <section className="sales-action-section" aria-label="Referral follow-up">
    <div className="leave-section-heading">
      <div><p className="leave-kicker">REFERRAL FOLLOW-UP</p><h3>Referrals to contact</h3></div>
      <span>{openCount} open · {completeCount} completed</span>
    </div>
    <p className="leave-muted">Every provided referral is queued for follow-up. Record when the referral has been contacted and add notes for the next action.</p>
    <label className="sales-action-filter">Follow-up status
      <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
        <option value="open">Open follow-ups</option>
        <option value="completed">Completed follow-ups</option>
        <option value="all">All referrals</option>
      </select>
    </label>
    {error && <p role="alert" className="leave-alert error">{error}</p>}
    {message && <p role="status" className="leave-alert success">{message}</p>}
    {!referrals.length
      ? <div className="sales-empty-state">{statusFilter === 'open' ? 'No open referral follow-ups.' : 'No referrals match this filter.'}</div>
      : <div className="sales-action-list">{referrals.map((report) => {
        const followUp = reportValue(report, 'referral_follow_up') || {};
        const status = referralFollowUpStatusOf(report);
        const referralCount = Number(reportValue(report, 'referral_count')) || 1;
        return <article className="sales-action-card" key={report.id}>
          <div className="sales-action-card-heading">
            <div><strong>{reportValue(report, 'referral_name') || report.client_record?.existing?.referralName || 'Referral details recorded'}</strong>
              <small>Referred by {clientNameOf(report)} · {referralCount} referral{referralCount === 1 ? '' : 's'}</small>
            </div>
            <span className={`sales-action-status is-${status}`}>{status === 'completed' ? 'Followed up' : 'Follow-up required'}</span>
          </div>
          <dl>
            <div><dt>Referral contact</dt><dd>{reportValue(report, 'referral_contact_number') || report.client_record?.existing?.referralContactNumber || 'Not recorded'}</dd></div>
            <div><dt>Business location</dt><dd>{reportValue(report, 'business_location') || 'Not recorded'}</dd></div>
            <div><dt>Follow-up due</dt><dd>{dueDates[report.id] ?? followUp.due_date ?? 'Set when follow-up is updated'}</dd></div>
          </dl>
          {canManage && <form className="sales-action-edit" onSubmit={(event) => updateFollowUp(event, report)}>
            <label>Follow-up date<input type="date" value={dueDates[report.id] ?? followUp.due_date ?? ''} onChange={(event) => setDueDates((current) => ({ ...current, [report.id]: event.target.value }))} /></label>
            <label>Follow-up notes<textarea value={notes[report.id] ?? followUp.notes ?? ''} onChange={(event) => setNotes((current) => ({ ...current, [report.id]: event.target.value }))} maxLength="1000" /></label>
            <button type="submit" className={status === 'completed' ? 'leave-secondary-button' : 'leave-primary-button'} disabled={busyId === report.id}>
              {busyId === report.id ? 'Saving…' : status === 'completed' ? 'Reopen follow-up' : 'Mark followed up'}
            </button>
          </form>}
        </article>;
      })}</div>}
  </section>;
}
