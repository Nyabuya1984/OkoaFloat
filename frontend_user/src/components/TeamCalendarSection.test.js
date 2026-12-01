import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import TeamCalendarSection from './TeamCalendarSection';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

test('selecting a calendar date opens a report with all leave and approval details', async () => {
  const request = {
    id: 8,
    requester_name: 'Amina Employee',
    department_name: 'Finance',
    leave_type_id: 1,
    type_name: 'Sick leave',
    start_date: '2026-11-19',
    end_date: '2026-11-20',
    status: 'approved',
    workflow_state: 'APPROVED',
    reason: 'Family responsibility',
    decision_comment: 'Coverage arranged',
    supervisor_name: 'Daniel Manager',
    approval_steps: [{
      actor_name: 'Daniel Manager',
      decision: 'approve',
      decision_comment: 'Coverage arranged',
    }],
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const CalendarHarness = () => {
    const [selectedDate, setSelectedDate] = useState(null);
    return <TeamCalendarSection
      calendarDate={new Date(2026, 10, 1)}
      calendarDays={[19]}
      calendarOffset={0}
      calendarRequestsForDay={() => [request]}
      selectedCalendarDate={selectedDate}
      setSelectedCalendarDate={setSelectedDate}
      selectedCalendarEvents={selectedDate ? [request] : []}
      setCalendarMonth={jest.fn()}
      openRequestView={jest.fn()}
      leaveTypeName={() => 'Leave #1'}
      formatDate={(value) => value}
      workflowLabel={() => 'Approved'}
      currentUser={{ name: 'Manager' }}
    />;
  };

  await act(async () => root.render(<CalendarHarness />));
  await act(async () => container.querySelector('.calendar-day').click());

  expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  expect(container.textContent).toContain('Amina Employee');
  expect(container.textContent).toContain('Sick leave');
  expect(container.textContent).not.toContain('Leave #1');
  expect(container.textContent).toContain('Family responsibility');
  expect(container.textContent).toContain('Daniel Manager');
  expect(container.textContent).toContain('Coverage arranged');

  await act(async () => root.unmount());
  container.remove();
});
