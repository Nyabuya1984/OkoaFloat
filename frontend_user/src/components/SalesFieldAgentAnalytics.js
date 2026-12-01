import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { apiUrl } from '../services/apiConfig';
import { getAuthToken, refreshAuthToken } from '../services/authStorage';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const EMPTY_ROWS = [];
const CATEGORY_LABELS = {
  agent: 'M-Pesa Agent / Dealer',
  sub_agent: 'M-Pesa Sub-Agent',
};

async function loadCalendar(url) {
  const send = () => fetch(apiUrl(url), {
    headers: getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {},
  });
  let response = await send();
  if (response.status === 401 && await refreshAuthToken()) response = await send();
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error?.message || 'Unable to load the Sales & Marketing calendar.');
  return payload.data;
}

function monthWeeks(year, month) {
  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = [
    ...Array(firstWeekday).fill(null),
    ...Array.from({ length: daysInMonth }, (_, index) => (
      `${year}-${String(month + 1).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}`
    )),
  ];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, index) => cells.slice(index * 7, index * 7 + 7));
}

function safeCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
}

function csvCell(value) {
  return `"${safeCell(value).replaceAll('"', '""')}"`;
}

function statusLabel(status) {
  if (status === 'complete') return 'Complete';
  if (status === 'incomplete') return 'Incomplete';
  return 'Not started';
}

function dateValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export default function SalesFieldAgentAnalytics() {
  const today = new Date();
  const defaultExportStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 3);
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth());
  const [exportStartDate, setExportStartDate] = useState(dateValue(defaultExportStart));
  const [exportEndDate, setExportEndDate] = useState(dateValue(today));
  const [employeeId, setEmployeeId] = useState('');
  const [calendar, setCalendar] = useState(null);
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [selectedVisitIds, setSelectedVisitIds] = useState([]);
  const [clientFilter, setClientFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ year: String(year) });
    if (employeeId) params.set('employee_id', employeeId);
    setLoading(true);
    setError('');
    loadCalendar(`/api/sales/analytics/field-agents/calendar?${params}`)
      .then((result) => active && setCalendar(result))
      .catch((requestError) => active && setError(requestError.message))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [year, employeeId]);

  useEffect(() => {
    if (!employeeId && calendar?.employees?.length === 1) {
      setEmployeeId(String(calendar.employees[0].id));
    }
  }, [calendar, employeeId]);

  useEffect(() => {
    setSelectedDate('');
    setSelectedRecord(null);
    setSelectedVisitIds([]);
  }, [employeeId, year, month]);

  useEffect(() => {
    if (!selectedRecord) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setSelectedRecord(null);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [selectedRecord]);

  const employees = calendar?.employees || [];
  const visits = calendar?.visits || EMPTY_ROWS;
  const appointments = calendar?.appointments || EMPTY_ROWS;
  const weeks = useMemo(() => monthWeeks(year, month), [year, month]);
  const visitsByDate = useMemo(() => visits.reduce((groups, visit) => {
    groups[visit.date] = [...(groups[visit.date] || []), visit];
    return groups;
  }, {}), [visits]);
  const appointmentsByDate = useMemo(() => appointments.reduce((groups, appointment) => {
    groups[appointment.date] = [...(groups[appointment.date] || []), appointment];
    return groups;
  }, {}), [appointments]);
  const selectedVisits = selectedDate ? visitsByDate[selectedDate] || [] : [];
  const selectedAppointments = selectedDate ? appointmentsByDate[selectedDate] || [] : [];
  const filteredVisits = selectedVisits.filter((visit) => {
    const client = `${visit.client_name || ''} ${visit.business_name || ''}`.toLowerCase();
    const status = visit.status || 'not_started';
    return (!clientFilter || client.includes(clientFilter.trim().toLowerCase()))
      && (!categoryFilter || visit.category === categoryFilter)
      && (!statusFilter || status === statusFilter);
  });
  const completeVisits = selectedVisits.filter((visit) => visit.status === 'complete');
  const incompleteVisits = selectedVisits.filter((visit) => visit.status === 'incomplete');
  const completeAgents = completeVisits.filter((visit) => visit.category === 'agent').length;
  const completeSubAgents = completeVisits.filter((visit) => visit.category === 'sub_agent').length;
  const dayLabel = selectedDate
    ? new Date(`${selectedDate}T00:00:00`).toLocaleDateString(undefined, {
      weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
    })
    : '';
  const selectedEmployee = employees.find((employee) => String(employee.id) === employeeId);

  const changeMonth = (amount) => {
    const next = new Date(year, month + amount, 1);
    setYear(next.getFullYear());
    setMonth(next.getMonth());
  };

  const exportSelectedDay = () => {
    if (!selectedDate || !selectedEmployee) return;
    const rows = [
      ['Type', 'Date', 'Time', 'Client', 'Business', 'Category', 'Status', 'Documents missing', 'Location', 'Appointment status'],
      ...selectedVisits.map((visit) => [
        'Visit', visit.date, '', visit.client_name, visit.business_name,
        CATEGORY_LABELS[visit.category] || visit.category, statusLabel(visit.status),
        (visit.missing_documents || []).join(', '), visit.location, '',
      ]),
      ...selectedAppointments.map((appointment) => [
        'Appointment', appointment.date, appointment.time, appointment.client_name,
        appointment.business_name, '', '', '', appointment.location, appointment.status,
      ]),
    ];
    const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${selectedDate}-sales-marketing-calendar.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const exportVisitsExcel = (rows) => {
    if (!selectedEmployee || !rows.length) return;
    const visitRows = [
      ['Date', 'Representative', 'Client', 'Business', 'Category', 'Registration status', 'Documents submitted', 'Documents missing', 'Location', 'Outcome', 'Notes'],
      ...rows.map((visit) => [
        visit.date, selectedEmployee.name, visit.client_name, visit.business_name,
        CATEGORY_LABELS[visit.category] || visit.category, statusLabel(visit.status),
        (visit.submitted_documents || []).join(', '), (visit.missing_documents || []).join(', '),
        visit.location, visit.outcome, visit.notes,
      ]),
    ].map((row) => row.map(safeCell));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(visitRows), 'Visits');
    const representative = selectedEmployee.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const visitType = rows.length === 1 ? 'visit' : 'visits';
    XLSX.writeFile(workbook, `${representative}-${selectedDate}-${visitType}.xlsx`);
  };

  const exportSelectedVisitsExcel = () => {
    const selectedIds = new Set(selectedVisitIds);
    exportVisitsExcel(selectedVisits.filter((visit) => selectedIds.has(String(visit.id))));
  };

  const toggleVisibleVisits = (checked) => {
    const visibleIds = new Set(filteredVisits.map((visit) => String(visit.id)));
    setSelectedVisitIds((current) => checked
      ? [...new Set([...current, ...visibleIds])]
      : current.filter((id) => !visibleIds.has(id)));
  };

  const exportDateRangeExcel = async () => {
    if (!selectedEmployee) return;
    if (!exportStartDate || !exportEndDate) {
      setError('Choose both a From date and a To date before exporting.');
      return;
    }
    if (exportStartDate > exportEndDate) {
      setError('From date must be on or before To date.');
      return;
    }
    setExporting(true);
    setError('');
    try {
      const start = exportStartDate;
      const end = exportEndDate;
      const firstYear = Number(start.slice(0, 4));
      const lastYear = Number(end.slice(0, 4));
      const calendarByYear = new Map();
      for (let targetYear = firstYear; targetYear <= lastYear; targetYear += 1) {
        if (calendar?.year === targetYear) {
          calendarByYear.set(targetYear, calendar);
        } else {
          const params = new URLSearchParams({
            year: String(targetYear),
            employee_id: employeeId,
          });
          calendarByYear.set(targetYear, await loadCalendar(
            `/api/sales/analytics/field-agents/calendar?${params}`,
          ));
        }
      }

      const inRange = (record) => record.date >= start && record.date <= end;
      const rangeVisits = [...calendarByYear.values()].flatMap((yearCalendar) => yearCalendar.visits || [])
        .filter(inRange);
      const rangeAppointments = [...calendarByYear.values()].flatMap((yearCalendar) => yearCalendar.appointments || [])
        .filter(inRange);
      const workbook = XLSX.utils.book_new();
      const visitRows = [
        ['Date', 'Representative', 'Client', 'Business', 'Category', 'Registration status', 'Documents submitted', 'Documents missing', 'Location', 'Outcome', 'Notes'],
        ...rangeVisits.map((visit) => [
          visit.date, selectedEmployee.name, visit.client_name, visit.business_name,
          CATEGORY_LABELS[visit.category] || visit.category, statusLabel(visit.status),
          (visit.submitted_documents || []).join(', '), (visit.missing_documents || []).join(', '),
          visit.location, visit.outcome, visit.notes,
        ]),
      ].map((row) => row.map(safeCell));
      const appointmentRows = [
        ['Date', 'Time', 'Representative', 'Client', 'Business', 'Status', 'Channel', 'Location', 'Meeting link'],
        ...rangeAppointments.map((appointment) => [
          appointment.date, appointment.time, selectedEmployee.name, appointment.client_name,
          appointment.business_name, appointment.status, appointment.channel,
          appointment.location, appointment.meeting_link,
        ]),
      ].map((row) => row.map(safeCell));
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(visitRows), 'Visits');
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(appointmentRows), 'Appointments');
      const name = selectedEmployee.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      XLSX.writeFile(workbook, `${name}-sales-marketing-calendar-${start}-to-${end}.xlsx`);
    } catch (exportError) {
      setError(exportError.message);
    } finally {
      setExporting(false);
    }
  };

  const years = Array.from({ length: 5 }, (_, index) => today.getFullYear() - 2 + index);

  return <section className="sales-field-agent-analytics sales-marketing-calendar" aria-label="Sales and Marketing calendar">
    <div className="leave-section-heading">
      <div>
        <p className="leave-kicker">SALES &amp; MARKETING CALENDAR</p>
        <h3>Representative visits and appointments</h3>
        <p>Annual calendar: January to December {year}</p>
      </div>
      <span>{calendar?.scope === 'org' ? 'Organization scope' : calendar?.scope === 'team' ? 'Team scope' : 'My calendar'}</span>
    </div>

    <div className="sales-calendar-toolbar" aria-label="Calendar filters and exports">
      <label>
        Sales &amp; Marketing Representative
        <select
          aria-label="Select Sales and Marketing representative"
          value={employeeId}
          onChange={(event) => setEmployeeId(event.target.value)}
        >
          <option value="">Select a representative</option>
          {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
        </select>
      </label>
      <label>
        Month
        <select aria-label="Select calendar month" value={month} onChange={(event) => setMonth(Number(event.target.value))}>
          {MONTHS.map((monthName, index) => <option key={monthName} value={index}>{monthName}</option>)}
        </select>
      </label>
      <label>
        Year
        <select aria-label="Select calendar year" value={year} onChange={(event) => setYear(Number(event.target.value))}>
          {[...new Set([...years, year])].sort((a, b) => a - b).map((calendarYear) => (
            <option key={calendarYear} value={calendarYear}>{calendarYear}</option>
          ))}
        </select>
      </label>
      <label>
        From date
        <input aria-label="Export from date" type="date" value={exportStartDate}
          onChange={(event) => setExportStartDate(event.target.value)} />
      </label>
      <label>
        To date
        <input aria-label="Export to date" type="date" value={exportEndDate}
          onChange={(event) => setExportEndDate(event.target.value)} />
      </label>
      <button type="button" className="leave-secondary-button" onClick={exportDateRangeExcel}
        disabled={!employeeId || loading || exporting || !exportStartDate || !exportEndDate
          || exportStartDate > exportEndDate}>{exporting ? 'Exporting…' : 'Export Excel'}</button>
    </div>
    <p className="sales-calendar-export-range" aria-live="polite">
      {!exportStartDate || !exportEndDate
        ? 'Choose a From date and a To date for the export.'
        : exportStartDate > exportEndDate
          ? 'From date must be on or before To date.'
          : `Export includes dates from ${exportStartDate} through ${exportEndDate}, inclusive.`}
    </p>

    {error && <p role="alert" className="leave-alert error">{error}</p>}
    {loading && <p role="status">Loading calendar…</p>}

    <div className="sales-calendar-month-heading">
      <button type="button" className="leave-secondary-button" aria-label="Previous month" onClick={() => changeMonth(-1)}>‹</button>
      <h4>{MONTHS[month]} {year}</h4>
      <button type="button" className="leave-secondary-button" aria-label="Next month" onClick={() => changeMonth(1)}>›</button>
    </div>

    {!employeeId && <p className="leave-muted">Select a representative to view their visits, registration outcomes, and appointments.</p>}
    <div className="sales-calendar-wrap">
      <table className="sales-calendar-grid" aria-label={`${MONTHS[month]} ${year} calendar`}>
        <thead><tr>{WEEKDAYS.map((day) => <th key={day} scope="col">{day}</th>)}</tr></thead>
        <tbody>{weeks.map((week, weekIndex) => <tr key={`${year}-${month}-${weekIndex}`}>
          {week.map((dateValue, dayIndex) => {
            if (!dateValue) return <td key={`empty-${weekIndex}-${dayIndex}`} className="is-outside-month" />;
            const dayVisits = visitsByDate[dateValue] || [];
            const dayAppointments = appointmentsByDate[dateValue] || [];
            const dayNumber = Number(dateValue.slice(-2));
            const isSelected = selectedDate === dateValue;
            return <td key={dateValue}>
              <button
                type="button"
                className={`sales-calendar-day${isSelected ? ' is-selected' : ''}${dayAppointments.length ? ' has-appointment' : ''}`}
                aria-label={`${new Date(`${dateValue}T00:00:00`).toLocaleDateString(undefined, {
                  weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
                })}: ${dayVisits.length} visits, ${dayAppointments.length} appointments`}
                aria-pressed={isSelected}
                onClick={() => {
                  setSelectedDate(dateValue);
                  setSelectedVisitIds([]);
                }}
                disabled={!employeeId}
              >
                <span className="sales-calendar-date">{dayNumber}</span>
                <span>{dayVisits.length} {dayVisits.length === 1 ? 'visit' : 'visits'}</span>
                {dayVisits.length > 0 && <span className="sales-calendar-event-list">
                  {dayVisits.map((visit) => (
                    <span
                      className={`sales-calendar-visit-marker is-${visit.status}`}
                      key={visit.id}
                      title={`${visit.client_name || visit.business_name || 'Unnamed client'} · ${CATEGORY_LABELS[visit.category] || visit.category} · ${statusLabel(visit.status)}`}
                    >
                      <span>{visit.client_name || visit.business_name || 'Unnamed client'}</span>
                      <strong>{statusLabel(visit.status)}</strong>
                    </span>
                  ))}
                </span>}
                {dayAppointments.length > 0 && <strong className="sales-calendar-appointment-marker">
                  {dayAppointments.length} {dayAppointments.length === 1 ? 'appointment' : 'appointments'}
                </strong>}
              </button>
            </td>;
          })}
        </tr>)}</tbody>
      </table>
    </div>

    {selectedDate && employeeId && <section className="sales-calendar-day-detail" aria-label={`Daily report for ${dayLabel}`}>
      <header className="sales-calendar-day-heading">
        <div><p className="leave-kicker">DAILY FIELD REPORT</p><h4>{dayLabel}</h4></div>
        <div className="sales-calendar-day-actions">
          <button type="button" className="leave-secondary-button" onClick={exportSelectedDay}>Export selected day CSV</button>
          <button type="button" className="leave-secondary-button" onClick={exportSelectedVisitsExcel}
            disabled={!selectedVisitIds.length}>Export selected Excel</button>
        </div>
      </header>
      <div className="sales-calendar-summary">
        <div><strong>{selectedVisits.length}</strong><span>Clients visited</span></div>
        <div><strong>{completeVisits.length}</strong><span>Complete registrations</span></div>
        <div><strong>{completeAgents}</strong><span>Complete M-Pesa Agents / Dealers</span></div>
        <div><strong>{completeSubAgents}</strong><span>Complete M-Pesa Sub-Agents</span></div>
        <div><strong>{incompleteVisits.length}</strong><span>Incomplete registrations</span></div>
        <div><strong>{selectedAppointments.length}</strong><span>Appointments</span></div>
      </div>

      <h5>Visits and registration status</h5>
      <div className="leave-table-wrap compact-table">
        <table className="leave-table sales-calendar-detail-table">
          <thead><tr>
            <th><input type="checkbox" aria-label="Select all visible visits"
              checked={filteredVisits.length > 0 && filteredVisits.every((visit) => selectedVisitIds.includes(String(visit.id)))}
              onChange={(event) => toggleVisibleVisits(event.target.checked)} /></th>
            <th>Client<input type="search" aria-label="Filter visits by client" value={clientFilter}
              onChange={(event) => setClientFilter(event.target.value)} /></th>
            <th>Category<select aria-label="Filter visits by category" value={categoryFilter}
              onChange={(event) => setCategoryFilter(event.target.value)}>
              <option value="">All categories</option><option value="agent">M-Pesa Agent / Dealer</option>
              <option value="sub_agent">M-Pesa Sub-Agent</option>
            </select></th>
            <th>Registration status<select aria-label="Filter visits by registration status" value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="">All statuses</option><option value="complete">Complete</option>
              <option value="incomplete">Incomplete</option><option value="not_started">Not started</option>
            </select></th>
            <th>Documents missing</th><th>Location</th><th>Action</th>
          </tr></thead>
          <tbody>{filteredVisits.length ? filteredVisits.map((visit) => (
            <tr key={visit.id}>
              <td><input type="checkbox" aria-label={`Select ${visit.client_name || visit.business_name || 'client'} for Excel export`}
                checked={selectedVisitIds.includes(String(visit.id))}
                onChange={(event) => setSelectedVisitIds((current) => event.target.checked
                  ? [...new Set([...current, String(visit.id)])]
                  : current.filter((id) => id !== String(visit.id)))} /></td>
              <td>{visit.client_name || visit.business_name || 'Unnamed client'}</td>
              <td>{CATEGORY_LABELS[visit.category] || visit.category}</td>
              <td><span className={`sales-calendar-status is-${visit.status}`}>{statusLabel(visit.status)}</span></td>
              <td>{visit.missing_documents?.join(', ') || 'None'}</td>
              <td>{visit.location || '—'}</td>
              <td><div className="sales-calendar-row-actions">
                <button type="button" className="sales-agent-view-button"
                  onClick={() => setSelectedRecord({ type: 'visit', record: visit })}>View report</button>
                <button type="button" className="sales-agent-view-button"
                  onClick={() => exportVisitsExcel([visit])}>Export Excel</button>
              </div></td>
            </tr>
          )) : <tr><td colSpan="7">{selectedVisits.length ? 'No visits match these filters.' : 'No client visits on this date.'}</td></tr>}</tbody>
        </table>
      </div>

      <h5>Scheduled appointments</h5>
      <div className="leave-table-wrap compact-table">
        <table className="leave-table sales-calendar-detail-table">
          <thead><tr><th>Time</th><th>Client</th><th>Status</th><th>Channel</th><th>Location</th><th>Actions</th></tr></thead>
          <tbody>{selectedAppointments.length ? selectedAppointments.map((appointment) => (
            <tr key={appointment.id}>
              <td>{appointment.time}</td>
              <td>{appointment.client_name || appointment.business_name || 'Unnamed client'}</td>
              <td>{appointment.status}</td>
              <td>{appointment.channel === 'virtual' ? 'Virtual' : 'In person'}</td>
              <td>{appointment.location || '—'}</td>
              <td><button type="button" className="sales-agent-view-button"
                onClick={() => setSelectedRecord({ type: 'appointment', record: appointment })}>View appointment</button></td>
            </tr>
          )) : <tr><td colSpan="6">No appointments on this date.</td></tr>}</tbody>
        </table>
      </div>
    </section>}

    {selectedRecord && <div className="sales-drilldown-backdrop" role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setSelectedRecord(null);
      }}>
      <section className="sales-drilldown-modal sales-calendar-record-modal" role="dialog" aria-modal="true"
        aria-labelledby="sales-calendar-record-title">
        <header className="sales-drilldown-heading">
          <div><p className="leave-kicker">{selectedRecord.type === 'visit' ? 'VISIT REPORT' : 'APPOINTMENT'}</p>
            <h3 id="sales-calendar-record-title">{selectedRecord.record.client_name || selectedRecord.record.business_name || 'Client details'}</h3></div>
          <button type="button" className="leave-secondary-button" onClick={() => setSelectedRecord(null)}>Close</button>
        </header>
        {selectedRecord.type === 'visit' ? <>
          <p>{CATEGORY_LABELS[selectedRecord.record.category] || selectedRecord.record.category} · {statusLabel(selectedRecord.record.status)}</p>
          <p><strong>Date:</strong> {selectedRecord.record.date} · <strong>Location:</strong> {selectedRecord.record.location || '—'}</p>
          <p><strong>Documents submitted:</strong> {selectedRecord.record.submitted_documents?.join(', ') || 'None recorded'}</p>
          <p><strong>Documents missing:</strong> {selectedRecord.record.missing_documents?.join(', ') || 'None'}</p>
          {selectedRecord.record.notes && <p><strong>Notes:</strong> {selectedRecord.record.notes}</p>}
        </> : <>
          <p><strong>Date and time:</strong> {selectedRecord.record.date} at {selectedRecord.record.time}</p>
          <p><strong>Status:</strong> {selectedRecord.record.status} · <strong>Channel:</strong> {selectedRecord.record.channel === 'virtual' ? 'Virtual' : 'In person'}</p>
          <p><strong>Location:</strong> {selectedRecord.record.location || '—'}</p>
          {selectedRecord.record.meeting_link && <p><a href={selectedRecord.record.meeting_link} target="_blank" rel="noreferrer">Open meeting link</a></p>}
        </>}
      </section>
    </div>}
  </section>;
}
