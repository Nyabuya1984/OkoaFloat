import React from 'react';

export default function TeamCalendarSection({ calendarDate, calendarDays, calendarOffset, calendarRequestsForDay, selectedCalendarDate, setSelectedCalendarDate, selectedCalendarEvents, setCalendarMonth, openRequestView, leaveTypeName, formatDate, workflowLabel, currentUser }) {
  const selectedDateLabel = selectedCalendarDate
    ? new Date(calendarDate.getFullYear(), calendarDate.getMonth(), selectedCalendarDate).toLocaleDateString(undefined, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
    : '';
  return <section className="leave-section admin-feature-section" id="team-calendar">
    <div className="leave-section-heading"><div><p className="leave-kicker">TEAM PLANNING</p><h2>Leave calendar</h2><p className="leave-muted">Select a date to view everyone scheduled to be away.</p></div><div className="calendar-controls"><button type="button" className="leave-secondary-button" onClick={() => setCalendarMonth(new Date(calendarDate.getFullYear(), calendarDate.getMonth() - 1, 1))} aria-label="Previous month">←</button><span className="section-meta">{calendarDate.toLocaleString(undefined, { month: 'long', year: 'numeric' })}</span><button type="button" className="leave-secondary-button" onClick={() => setCalendarMonth(new Date(calendarDate.getFullYear(), calendarDate.getMonth() + 1, 1))} aria-label="Next month">→</button><button type="button" className="leave-text-button" onClick={() => setCalendarMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}>Today</button></div></div>
    <div className="calendar-grid">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <strong key={day}>{day}</strong>)}{Array.from({ length: calendarOffset }).map((_, index) => <span className="calendar-empty" key={`offset-${index}`} />)}{calendarDays.map((day) => { const events = calendarRequestsForDay(day); const selected = selectedCalendarDate === day; return <button type="button" className={`calendar-day ${events.length ? 'has-events' : ''} ${selected ? 'is-selected' : ''}`} key={day} aria-label={`${calendarDate.toLocaleString(undefined, { month: 'long' })} ${day}: ${events.length} leave ${events.length === 1 ? 'request' : 'requests'}`} onClick={() => setSelectedCalendarDate(day)}><span>{day}</span>{events.slice(0, 2).map((event) => <small key={event.id}>{event.requester_name || currentUser.name} · {event.department_name || 'Unassigned'} · {event.type_name || leaveTypeName(event)}</small>)}{events.length > 2 && <em>+{events.length - 2} more</em>}</button>; })}</div>
    {selectedCalendarDate && <div className="leave-modal-backdrop calendar-report-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedCalendarDate(null); }}>
      <section className="leave-modal leave-modal-wide calendar-date-report" role="dialog" aria-modal="true" aria-labelledby="calendar-date-report-title">
        <div className="leave-modal-heading">
          <div><p className="leave-kicker">LEAVE CALENDAR</p><h2 id="calendar-date-report-title">{selectedDateLabel}</h2><p className="leave-muted">{selectedCalendarEvents.length} {selectedCalendarEvents.length === 1 ? 'person is' : 'people are'} scheduled to be away.</p></div>
          <button type="button" className="leave-close" onClick={() => setSelectedCalendarDate(null)} aria-label="Close date report">×</button>
        </div>
        {selectedCalendarEvents.length === 0 ? <p className="leave-empty">No leave is scheduled for this date.</p> : <div className="leave-table-wrap"><table className="leave-table"><thead><tr><th>Employee</th><th>Department</th><th>Leave type</th><th>Leave dates</th><th>Status</th><th>Reason</th><th>Approved by</th><th>Decision reason</th><th>Action</th></tr></thead><tbody>{selectedCalendarEvents.map((event) => {
          const approvers = (event.approval_steps || [])
            .filter((step) => step.actor_name)
            .map((step) => `${step.actor_name} (${step.decision})`);
          return <tr key={event.id}><td>{event.requester_name || 'Employee'}</td><td>{event.department_name || 'Unassigned'}</td><td>{event.type_name || leaveTypeName(event)}</td><td>{formatDate(event.start_date)} – {formatDate(event.end_date)}</td><td>{workflowLabel(event)}</td><td className="leave-history-reason">{event.reason || '—'}</td><td>{approvers.join(', ') || event.supervisor_name || 'Pending'}</td><td className="leave-history-reason">{event.decision_comment || '—'}</td><td><button type="button" className="leave-text-button" onClick={() => openRequestView(event, 'request')}>View details</button></td></tr>;
        })}</tbody></table></div>}
        <div className="leave-modal-actions"><button type="button" className="leave-secondary-button" onClick={() => setSelectedCalendarDate(null)}>Close</button></div>
      </section>
    </div>}
  </section>;
}
