import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import SalesReportsPage from './SalesReportsPage';
import { SalesAppointmentReminderSettings } from './SalesReportActionSections';
import SalesRegistrationAnalytics, { RegistrationFollowUpTable } from './SalesRegistrationAnalytics';
import { appointmentStatusOf } from './salesReportActionUtils';

window.IS_REACT_ACT_ENVIRONMENT = true;
const originalFetch = global.fetch;
const originalConfirm = window.confirm;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

afterEach(() => {
  global.fetch = originalFetch;
  window.confirm = originalConfirm;
  if (originalCreateObjectURL) URL.createObjectURL = originalCreateObjectURL;
  else delete URL.createObjectURL;
  if (originalRevokeObjectURL) URL.revokeObjectURL = originalRevokeObjectURL;
  else delete URL.revokeObjectURL;
  document.body.innerHTML = '';
});

test('Sales reports no longer embeds client entry or the telesales workspace', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<SalesReportsPage canAddClient />);
  });

  expect(container.querySelector('#sales-daily-report')).toBeNull();
  expect([...container.querySelectorAll('button')].some((button) => button.textContent === 'Add Client')).toBe(false);
  expect(container.querySelector('.sales-lead-workspace')).toBeNull();

  await act(async () => root.unmount());
  container.remove();
});

test('sales report records show existing-client product feedback and market insights', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => root.render(
    <SalesReportsPage reports={[{
      id: 91,
      new_client: false,
      outcome: 'existing',
      agent_name: 'Existing Agent',
      product_experience: 'The service is reliable.',
      market_insights: 'Nearby shops are interested.',
    }]} />,
  ));

  expect(container.textContent).toContain('The service is reliable.');
  expect(container.textContent).toContain('Market insight: Nearby shops are interested.');

  await act(async () => root.unmount());
  container.remove();
});

test('sales report records link captured GPS coordinates to Google Maps', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => root.render(
    <SalesReportsPage reports={[
      {
        id: 92,
        agent_name: 'GPS Agent',
        outcome: 'appointment',
        gps_latitude: -1.2864,
        gps_longitude: 36.8172,
        gps_accuracy_meters: 12,
      },
      { id: 93, agent_name: 'Legacy Agent', outcome: 'appointment' },
    ]} />,
  ));

  const mapLink = container.querySelector('tbody a[href*="google.com/maps/search"]');
  expect(mapLink.href).toContain('query=-1.2864,36.8172');
  expect(container.textContent).toContain('-1.286400, 36.817200 · ±12 m');
  expect(container.textContent).toContain('Not captured');

  await act(async () => root.unmount());
  container.remove();
});

test('visit reports keep row actions compact and export selected rows safely', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const report = { id: 94, agent_name: '=2+2', outcome: 'interested' };
  URL.createObjectURL = jest.fn(() => 'blob:sales-report');
  URL.revokeObjectURL = jest.fn();
  const anchorClick = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

  await act(async () => root.render(<SalesReportsPage reports={[report]} />));
  const rowActions = container.querySelector('.sales-record-row-actions');
  expect([...rowActions.querySelectorAll('button')].map((button) => button.textContent))
    .toEqual(['View']);

  await act(async () => Simulate.click(
    [...rowActions.querySelectorAll('button')].find((button) => button.textContent === 'View'),
  ));
  expect(container.querySelector('[role="dialog"]').textContent).toContain('=2+2');
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(container.querySelector('[role="dialog"]')).toBeNull();

  const selectAll = container.querySelector('input[aria-label="Select all visible visit reports"]');
  await act(async () => Simulate.change(selectAll, { target: { checked: true } }));
  expect(container.textContent).toContain('1 selected');
  expect(container.textContent).toContain('Export selected Excel');
  await act(async () => Simulate.click(
    [...container.querySelectorAll('.sales-record-bulk-actions button')]
      .find((button) => button.textContent === 'Export selected CSV'),
  ));
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  expect(anchorClick).toHaveBeenCalledTimes(1);
  const exportedBlob = URL.createObjectURL.mock.calls[0][0];
  const reader = new FileReader();
  const csvText = await new Promise((resolve, reject) => {
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsText(exportedBlob);
  });
  expect(csvText).toContain("'=2+2");
  expect(csvText).toContain('Sales & Marketing agent');

  await act(async () => root.unmount());
  anchorClick.mockRestore();
  container.remove();
});

test('sales managers can bulk archive and restore visit reports', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const report = { id: 95, agent_name: 'Archive Shop', outcome: 'registered' };
  global.fetch = jest.fn((url, options = {}) => {
    const requestUrl = String(url);
    if (requestUrl.includes('?archived=true')) {
      return Promise.resolve({ ok: true, json: async () => ({ data: [{ ...report, archived_at: '2026-11-25T00:00:00' }] }) });
    }
    if (requestUrl.endsWith('/reports/archive')) {
      return Promise.resolve({
        ok: true,
        json: async () => ({ data: { report_ids: [95], archived_count: 1 } }),
      });
    }
    if (requestUrl.endsWith('/95/restore')) {
      return Promise.resolve({
        ok: true,
        json: async () => ({ data: { id: 95, is_archived: false } }),
      });
    }
    throw new Error(`Unexpected request: ${requestUrl} ${options.method || 'GET'}`);
  });
  window.confirm = jest.fn(() => true);

  await act(async () => root.render(<SalesReportsPage reports={[report]} canManageAgentRecords />));
  await act(async () => Simulate.change(
    container.querySelector('input[aria-label="Select all visible visit reports"]'),
    { target: { checked: true } },
  ));
  await act(async () => Simulate.click(
    [...container.querySelectorAll('.sales-record-bulk-actions button')]
      .find((button) => button.textContent === 'Archive selected'),
  ));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/reports/archive'),
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ report_ids: [95] }) }),
  );
  expect(container.textContent).toContain('1 visit report archived.');
  expect(container.querySelector('.sales-visit-table-wrap')).toBeNull();

  await act(async () => Simulate.click(
    [...container.querySelectorAll('button')].find((button) => button.textContent === 'View archived reports'),
  ));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(container.textContent).toContain('Archive Shop');
  await act(async () => Simulate.click(
    [...container.querySelectorAll('.sales-record-row-actions button')]
      .find((button) => button.textContent === 'Restore'),
  ));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/reports/95/restore'),
    expect.objectContaining({ method: 'POST' }),
  );
  expect(container.textContent).toContain('Visit report restored.');

  await act(async () => root.unmount());
  container.remove();
});

test('appointment action filters exclude reports without an appointment date', async () => {
  const oldAppointment = {
    id: 101,
    agent_name: 'Old appointment',
    outcome: 'appointment',
    appointment_date: '2000-01-01',
    appointment_time: '09:00',
  };
  expect(appointmentStatusOf(oldAppointment)).toBe('overdue');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => root.render(
    <SalesReportsPage reports={[
      oldAppointment,
      { id: 102, agent_name: 'Unscheduled appointment', outcome: 'appointment' },
      { id: 103, agent_name: 'No appointment', outcome: 'registered' },
    ]} />,
  ));

  expect(container.querySelector('.sales-report-table-filters label select[aria-label*="appointment"]'))
    .toBeNull();
  await act(async () => Simulate.click(
    [...container.querySelectorAll('.report-view-tabs button')]
      .find((button) => button.textContent === 'Appointments'),
  ));
  const appointmentFilter = container.querySelector('.sales-action-filter select');
  appointmentFilter.value = 'overdue';
  await act(async () => Simulate.change(appointmentFilter));
  expect(appointmentFilter.value).toBe('overdue');

  const visibleRows = container.querySelector('.sales-action-list').textContent;
  expect(visibleRows).toContain('Old appointment');
  expect(visibleRows).not.toContain('Unscheduled appointment');
  expect(visibleRows).not.toContain('No appointment');

  await act(async () => root.unmount());
  container.remove();
});

test('sales report actions can update appointments and referral follow-ups', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const report = {
    id: 104,
    employee_id: 104,
    agent_name: 'Action Shop',
    business_owner_name: 'Shop Owner',
    contact_phone: '0712345678',
    business_location: 'Nairobi',
    outcome: 'appointment',
    appointment_date: '2099-01-01',
    appointment_time: '10:00',
    appointment_status: 'scheduled',
    appointment: {
      local_end: '2099-01-01T10:30:00+03:00',
      representative_name: 'Sales Rep',
      representative_phone: '0712345679',
      channel: 'in_person',
      location: 'Nairobi',
      reminder_status: 'pending',
      approval_status: 'pending',
      reminders: [{ recipient_role: 'client', recipient_name: 'Shop Owner', status: 'queued' }],
    },
    referral_agreed: 'yes',
    referral_name: 'Referral Shop',
    referral_contact_number: '0712345679',
    referral_follow_up: { status: 'open', due_date: '2099-01-08', notes: '' },
  };
  const approvalReport = {
    ...report,
    id: 105,
    agent_name: 'Approval Shop',
    business_owner_name: 'Approval Owner',
    appointment_date: '2099-01-02',
    appointment: { ...report.appointment, approval_status: 'pending' },
  };
  global.fetch = jest.fn((url, options) => {
    const body = options.body ? JSON.parse(options.body) : undefined;
    const urlValue = String(url);
    return Promise.resolve({
    ok: true,
    status: 200,
    json: async () => ({
      data: urlValue.includes('/appointments/reminder-settings')
        ? {
          default_send_time: '18:00',
          allow_representative_custom_reminders: true,
          notifications_enabled: true,
        }
        : urlValue.includes('/appointment/approval')
        ? {
          ...(urlValue.includes('/105/') ? approvalReport : report),
          appointment: {
            ...(urlValue.includes('/105/') ? approvalReport : report).appointment,
            approval_status: body.decision,
            approval_decided_by_name: 'Farid CK Murimi',
            approval_decided_by_designation: 'General Manager',
            approval_rejection_reason: body.rejection_reason || null,
          },
        }
        : urlValue.includes('/appointment/archive')
        ? {
          ...report,
          appointment: { ...report.appointment, archived_at: '2099-01-01T00:00:00Z' },
        }
        : {
          ...report,
          referral_follow_up: {
            status: 'completed',
            due_date: '2099-01-08',
            notes: '',
            completed_at: '2099-01-01T10:00:00',
          },
        },
    }),
  });
  });

  await act(async () => root.render(<SalesReportsPage reports={[report, approvalReport]} canAddClient canApproveAppointments currentUserId={104} />));
  const tabs = [...container.querySelectorAll('.report-view-tabs button')];
  await act(async () => Simulate.click(tabs.find((button) => button.textContent === 'Appointments')));
  expect(container.textContent).toContain('Action Shop');
  expect(container.textContent).toContain('Client Name');
  expect(container.textContent).not.toContain('Assigned representative');
  expect(container.textContent).toContain('Reminder schedule');
  expect(container.textContent).toContain('Default: evening before');
  expect([...container.querySelectorAll('.sales-appointment-actions button')].map((button) => button.textContent))
    .toEqual(['View', 'Approve', 'Reject', 'Archive', 'View', 'Approve', 'Reject', 'Archive']);
  await act(async () => Simulate.click(
    [...container.querySelectorAll('.sales-appointment-actions button')].find((button) => button.textContent === 'View'),
  ));
  expect(container.textContent).toContain('Assigned representative');
  expect(container.textContent).toContain('0712345679');

  await act(async () => Simulate.click(
    [...container.querySelectorAll('.sales-appointment-actions button')].find((button) => button.textContent === 'Reject'),
  ));
  const rejectionForm = container.querySelector('.sales-action-edit');
  expect(rejectionForm.textContent).toContain('Reason for rejection');
  await act(async () => Simulate.change(rejectionForm.querySelector('textarea'), {
    target: { value: 'Client documents are incomplete.' },
  }));
  await act(async () => Simulate.submit(rejectionForm));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  const rejectionRequest = global.fetch.mock.calls.find(([url]) => String(url).includes('/appointment/approval'));
  expect(rejectionRequest[0]).toContain('/api/sales/reports/104/appointment/approval');
  expect(rejectionRequest[1].method).toBe('POST');
  expect(JSON.parse(rejectionRequest[1].body)).toEqual({
    decision: 'rejected',
    rejection_reason: 'Client documents are incomplete.',
  });
  expect(container.textContent).toContain('Rejected by General Manager — Farid CK Murimi');
  expect(container.textContent).toContain('Client documents are incomplete.');

  const approvalCard = [...container.querySelectorAll('.sales-action-card')]
    .find((card) => card.textContent.includes('Approval Shop'));
  await act(async () => Simulate.click(
    [...approvalCard.querySelectorAll('.sales-appointment-actions button')]
      .find((button) => button.textContent === 'Approve'),
  ));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(container.textContent).toContain('Approval Owner appointment approved.');

  await act(async () => Simulate.click(
    [...container.querySelectorAll('.sales-appointment-actions button')].find((button) => button.textContent === 'Archive'),
  ));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/reports/104/appointment/archive'),
    expect.objectContaining({ method: 'PATCH' }),
  );

  await act(async () => Simulate.click(
    [...container.querySelectorAll('.report-view-tabs button')].find((button) => button.textContent === 'Referral follow-up'),
  ));
  expect(container.textContent).toContain('Referral Shop');
  const referralFollowUpForm = [...container.querySelectorAll('.sales-action-edit')]
    .find((form) => form.textContent.includes('Mark followed up'));
  await act(async () => Simulate.submit(referralFollowUpForm));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/reports/104/referral-follow-up'),
    expect.objectContaining({ method: 'PATCH' }),
  );
  expect(container.textContent).toContain('Shop Owner referral follow-up completed.');

  await act(async () => root.unmount());
  container.remove();
});

test('system administrator can configure the default appointment reminder time', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  global.fetch = jest.fn()
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          default_send_time: '18:00',
          allow_representative_custom_reminders: true,
          notifications_enabled: true,
        },
      }),
    })
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          default_send_time: '19:30',
          allow_representative_custom_reminders: true,
          notifications_enabled: true,
        },
      }),
    })
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          default_send_time: '19:30',
          allow_representative_custom_reminders: false,
          notifications_enabled: true,
        },
      }),
    })
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          default_send_time: '19:30',
          allow_representative_custom_reminders: false,
          notifications_enabled: false,
        },
      }),
    });

  await act(async () => {
    root.render(<SalesAppointmentReminderSettings />);
    await Promise.resolve();
  });
  await act(async () => { await Promise.resolve(); });
  const timeInput = container.querySelector('input[type="time"]');
  expect(timeInput.value).toBe('18:00');
  await act(async () => Simulate.change(timeInput, { target: { value: '19:30' } }));
  await act(async () => Simulate.submit(container.querySelector('form')));
  await act(async () => { await Promise.resolve(); });

  expect(global.fetch).toHaveBeenLastCalledWith(
    expect.stringContaining('/api/sales/appointments/reminder-settings'),
    expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ default_send_time: '19:30' }),
    }),
  );
  expect(container.textContent).toContain('Appointment reminder time saved.');

  const repReminderToggle = container.querySelector(
    'input[aria-label="Allow sales reps to adjust reminder times"]',
  );
  expect(repReminderToggle.checked).toBe(true);
  await act(async () => Simulate.change(repReminderToggle, { target: { checked: false } }));
  await act(async () => { await Promise.resolve(); });
  expect(global.fetch).toHaveBeenLastCalledWith(
    expect.stringContaining('/api/sales/appointments/reminder-settings'),
    expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ allow_representative_custom_reminders: false }),
    }),
  );
  expect(repReminderToggle.checked).toBe(false);

  const notificationsToggle = container.querySelector(
    'input[aria-label="Send appointment notifications"]',
  );
  expect(notificationsToggle.checked).toBe(true);
  await act(async () => Simulate.change(notificationsToggle, { target: { checked: false } }));
  await act(async () => { await Promise.resolve(); });
  expect(global.fetch).toHaveBeenLastCalledWith(
    expect.stringContaining('/api/sales/appointments/reminder-settings'),
    expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ notifications_enabled: false }),
    }),
  );
  expect(notificationsToggle.checked).toBe(false);

  await act(async () => root.unmount());
  container.remove();
});

test('appointment reminder settings show load errors and can be retried', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  global.fetch = jest.fn()
    .mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: { message: 'Reminder settings migration is missing.' } }),
    })
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          default_send_time: '19:45',
          allow_representative_custom_reminders: false,
          notifications_enabled: true,
        },
      }),
    });

  await act(async () => {
    root.render(<SalesAppointmentReminderSettings />);
    await Promise.resolve();
  });
  await act(async () => { await Promise.resolve(); });
  expect(container.querySelector('[role="alert"]')?.textContent)
    .toBe('Reminder settings migration is missing.');
  expect(container.querySelector('input[type="time"]').disabled).toBe(true);

  await act(async () => {
    container.querySelector('.sales-reminder-settings-retry').click();
    await Promise.resolve();
  });
  await act(async () => { await Promise.resolve(); });
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelector('input[type="time"]').value).toBe('19:45');
  expect(container.querySelector(
    'input[aria-label="Allow sales reps to adjust reminder times"]',
  ).checked).toBe(false);

  await act(async () => root.unmount());
  container.remove();
});

test('manager reports open on analytics without client entry or report corrections', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  global.fetch = jest.fn((url) => Promise.resolve({
    ok: true,
    status: 200,
    json: async () => String(url).includes('registration-records')
      ? { data: {
        rows: [{
          id: 8,
          agent_name: 'Incomplete Agent',
          customer_type: 'agent',
          employee_name: 'Sales Rep',
          has_contact_phone: true,
          documents: [{ key: 'company_kra_pin', label: 'Company KRA PIN', submitted: false }],
          missing_requirements: ['company_kra_pin'],
        }],
        page: 1,
        per_page: 100,
        total_rows: 1,
      } }
      : { data: {
        rows: [],
        page: 1,
        per_page: 25,
        total_rows: 0,
        daily: { rows: [], totals: {} },
      } },
  }));

  await act(async () => {
    root.render(<SalesReportsPage canViewEmployeePerformance canAddClient={false} canEdit />);
  });

  expect(container.textContent).toContain('Sales & Marketing Performance');
  expect(container.querySelector('#sales-daily-report')).toBeNull();
  expect(container.querySelector('.sales-edit-panel')).toBeNull();
  expect([...container.querySelectorAll('.report-view-tabs button')]
    .find((button) => button.textContent === 'Registration & performance').className).toContain('is-active');
  const documentFollowUpTab = [...container.querySelectorAll('.report-view-tabs button')]
    .find((button) => button.textContent === 'Document follow-up');
  expect(documentFollowUpTab).toBeDefined();
  await act(async () => Simulate.click(documentFollowUpTab));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(container.querySelector('.registration-follow-up-table')).not.toBeNull();
  expect(container.textContent).toContain('Incomplete Agent');
  expect(container.textContent).toContain('Incomplete Agent & Sub-Agent registrations');
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/analytics/registration-records?metric=incomplete'),
    expect.anything(),
  );
  expect([...container.querySelectorAll('button')].some((button) => button.textContent === 'Add Client')).toBe(false);

  await act(async () => root.unmount());
  container.remove();
});

test('Add Client is hidden by default unless explicitly enabled for a representative', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<SalesReportsPage />);
  });

  expect([...container.querySelectorAll('button')].some((button) => button.textContent === 'Add Client')).toBe(false);
  await act(async () => root.unmount());
  container.remove();
});

test('Sales users can access M-Pesa agent record CSV import and export tools', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => root.render(<SalesReportsPage canAddClient canManageAgentRecords />));

  expect(container.textContent).toContain('Import or export report data');
  expect(container.textContent).toContain('Download CSV template');
  expect(container.textContent).toContain('Download Excel template');
  expect(container.textContent).toContain('Export report records');
  expect(container.querySelector('input[type="file"][accept*=".xlsx"]')).not.toBeNull();
  expect(container.textContent).toContain('Import records');

  await act(async () => root.unmount());
  container.remove();
});

test('sales reports show and search by Sales & Marketing employee name', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const reports = [
    {
      id: 1, employee_id: 10, employee_name: 'John Sales', agent_name: 'Shop One',
      date_visited: '2026-04-03', customer_type: 'agent', outcome: 'registered',
    },
    {
      id: 2, employee_id: 11, employee_name: 'Mary Marketing', agent_name: 'Shop Two',
      date_visited: '2026-04-04', customer_type: 'sub_agent', outcome: 'appointment',
    },
  ];

  await act(async () => {
    root.render(<SalesReportsPage reports={reports} />);
  });

  expect(container.textContent).toContain('John Sales');
  expect(container.textContent).toContain('Mary Marketing');
  expect(container.querySelector('.sales-report-table-filters'))
    .toBe(container.querySelector('.sales-visit-list .sales-report-table-filters'));

  const search = container.querySelector('input[placeholder^="Salesperson"]');
  await act(async () => Simulate.change(search, { target: { value: 'Mary' } }));
  expect(container.textContent).toContain('Records (1)');
  const visibleRows = container.querySelector('.sales-visit-table-wrap tbody').textContent;
  expect(visibleRows).toContain('Mary Marketing');
  expect(visibleRows).not.toContain('John Sales');

  await act(async () => root.unmount());
  container.remove();
});

test('record filters follow interested lead next steps and stay scoped to the records table', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const reports = [
    {
      id: 201,
      new_client: true,
      interest_status: 'interested',
      interest_next_step: 'appointment',
      outcome: 'appointment',
      appointment_date: '2099-01-01',
      appointment_time: '10:00',
      agent_name: 'Appointment Shop',
    },
    {
      id: 202,
      new_client: true,
      interest_status: 'interested',
      interest_next_step: 'ready_to_register',
      outcome: 'ready_to_register',
      registration_status: 'INCOMPLETE',
      agent_name: 'Registration Shop',
    },
    { id: 203, new_client: false, outcome: 'existing', agent_name: 'Existing Shop' },
  ];

  await act(async () => root.render(<SalesReportsPage reports={reports} canAddClient />));

  const clientTypeFilter = container.querySelector('[aria-label="Filter report client type"]');
  clientTypeFilter.value = 'new';
  await act(async () => Simulate.change(clientTypeFilter));
  const outcomeFilter = container.querySelector('[aria-label="Filter report client outcome"]');
  expect([...outcomeFilter.options].map((option) => option.textContent))
    .not.toContain('Existing client');
  outcomeFilter.value = 'interested';
  await act(async () => Simulate.change(outcomeFilter));

  const nextStepFilter = container.querySelector('[aria-label="Filter interested next step"]');
  expect(nextStepFilter).not.toBeNull();
  expect([...nextStepFilter.options].map((option) => option.textContent))
    .toEqual(['Appointment or ready to register', 'Appointment', 'Ready to register']);
  nextStepFilter.value = 'appointment';
  await act(async () => Simulate.change(nextStepFilter));
  expect(container.textContent).toContain('Records (1)');
  expect(container.querySelector('.sales-visit-table-wrap tbody').textContent)
    .toContain('Appointment Shop');

  await act(async () => Simulate.click(
    [...container.querySelectorAll('.report-view-tabs button')]
      .find((button) => button.textContent === 'Appointments'),
  ));
  expect(container.textContent).toContain('Appointment Shop');
  expect(container.querySelector('.sales-report-table-filters')).toBeNull();

  await act(async () => root.unmount());
  container.remove();
});

test('registration analytics use API totals and open matching client details', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const totals = {
    visited: 3, started: 2, complete: 1, incomplete: 1, total_registrations: 2,
    unconverted: 1, outstanding_followups: 1, not_started: 1, conversion_rate: 66.67,
    completion_rate: 50, visit_to_complete_rate: 33.33, incomplete_rate: 50,
  };
  const analyticsPayload = {
    daily: { rows: [{
      date: '2026-04-03', weekday: 'Friday', month_label: 'April 2026', category: 'agent',
      visited: 3, started: 2, complete: 1, incomplete: 1, total_registrations: 2,
      unconverted: 1, conversion_rate: 66.67, completion_rate: 50,
      visit_to_complete_rate: 33.33, incomplete_rate: 50,
    }], totals },
    categories: { rows: [{ category: 'agent', label: 'Agent', ...totals }], totals },
    monthly: { rows: [{ month: '2026-04', month_label: 'April 2026', year: '2026', ...totals }], totals },
    yearly: { rows: [{ year: '2026', ...totals }], totals },
    documents: [{
      key: 'certificate_of_incorporation', label: 'Certificate of incorporation',
      category: 'agent', applicable: 2, submitted: 1, pending: 1, rate: 50, priority: 'required',
    }],
    statuses: { rows: [
      { status: 'complete', count: 1, percent: 33.33, missing_requirements: [], recommended_action: 'Registration is complete.' },
      { status: 'incomplete', count: 1, percent: 33.33, missing_requirements: [{ key: 'company_kra_pin', count: 1 }], recommended_action: 'Collect missing documents.' },
      { status: 'not_started', count: 1, percent: 33.33, missing_requirements: ['registration start'], recommended_action: 'Begin registration.' },
    ], totals },
    funnel: { visited: 3, started: 2, complete: 1 },
  };
  global.fetch = jest.fn((url) => Promise.resolve({
    ok: true,
    status: 200,
    json: async () => String(url).includes('registration-records')
      ? { data: { rows: [{
        id: 1, agent_name: 'Ready Agent', agent_number: 'AG-1', store_number: 'ST-1',
        business_location: 'Nairobi', employee_name: 'Officer One', date_visited: '2026-04-03',
        registration_date: '2026-04-03', registration_status: 'COMPLETE', customer_type: 'agent',
        documents: [{ key: 'certificate_of_incorporation', label: 'Certificate of incorporation', submitted: true }],
        missing_requirements: [], witness_name: 'Witness One', witness_id_number: 'ID-1',
      }], page: 1, per_page: 25, total_rows: 1 } }
      : { data: analyticsPayload },
  }));

  await act(async () => {
    root.render(<SalesReportsPage />);
  });

  await act(async () => {
    Simulate.click([...container.querySelectorAll('.report-view-tabs button')].find((button) => button.textContent === 'Analytics'));
  });

  expect(container.querySelector('.sales-registration-analytics')).not.toBeNull();
  expect(container.textContent).toContain('50.0%');
  expect(container.textContent).toContain('Clients visited');
  expect(container.textContent).toContain('Complete registrations');
  expect(container.textContent).toContain('Incomplete registrations');
  expect(container.querySelector('[aria-label="Registration funnel"]')).toBeNull();
  expect(container.textContent).not.toContain('Monthly registration performance');
  expect(container.textContent).not.toContain('Complete and incomplete registrations');
  expect(container.textContent).not.toContain('Visit and registration outcomes');
  expect(container.textContent).not.toContain('Visited clients and registration outcomes');
  expect(container.textContent).not.toContain('Agent / Dealer and Sub-Agent outcomes');
  expect(container.textContent).not.toContain('Document compliance');
  expect(container.textContent).not.toContain('Registrations started');
  expect(container.querySelector('[aria-label="Filter analytics by Agent category"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="Group visits by period"]')).toBeNull();
  expect(container.querySelector('.registration-analytics-charts')).toBeNull();
  const completeSummary = [...container.querySelectorAll('.registration-analytics-summary-card')]
    .find((card) => card.textContent.includes('Complete registrations'));
  await act(async () => Simulate.click(completeSummary));
  expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  expect(container.querySelector('[role="dialog"]').textContent).toContain('Ready Agent');
  expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('metric=complete'), expect.any(Object));

  await act(async () => Simulate.click([...container.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent === 'Close')));
  expect(container.querySelector('[role="dialog"]')).toBeNull();

  await act(async () => root.unmount());
  container.remove();
});

test('manager performance ranks registration categories, selects a period, and opens an employee report', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  URL.createObjectURL = jest.fn(() => 'blob:sales-performance');
  URL.revokeObjectURL = jest.fn();
  const anchorClick = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const analyticsPayload = {
    daily: { rows: [], totals: {} },
    categories: { rows: [], totals: {} },
    monthly: { rows: [], totals: {} },
    yearly: { rows: [], totals: {} },
    documents: [],
    statuses: { rows: [] },
  };
  global.fetch = jest.fn((url) => {
    if (String(url).includes('/export.xlsx')) {
      return Promise.resolve({ ok: true, status: 200, blob: async () => new Blob(['workbook']) });
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => String(url).includes('employee-performance')
        ? { data: {
          total_complete: 2,
          agent_complete: 2,
          sub_agent_complete: 0,
          team_average: 1,
          employee_count: 2,
          rows: [
            { employee_id: 10, employee_name: 'Alex Agent', complete: 2, incomplete: 3, agent_complete: 2, agent_incomplete: 3, sub_agent_complete: 0, sub_agent_incomplete: 1, rank: 1, performance: 'above_average' },
            { employee_id: 11, employee_name: 'Blair Agent', complete: 0, incomplete: 1, agent_complete: 0, agent_incomplete: 1, sub_agent_complete: 0, sub_agent_incomplete: 0, rank: 2, performance: 'needs_support' },
          ],
        } }
        : String(url).includes('registration-records')
          ? { data: { rows: [], page: 1, per_page: 25, total_rows: 0 } }
          : { data: analyticsPayload },
    });
  });

  await act(async () => {
    root.render(<SalesRegistrationAnalytics
      filters={{ from: '2026-04-01', to: '2026-04-07' }}
      canViewEmployeePerformance
    />);
  });

  expect(container.querySelector('.employee-performance-table')).not.toBeNull();
  expect(container.textContent).toContain('ANALYSIS & PERFORMANCE');
  expect(container.textContent).toContain('Export team Excel');
  expect(container.textContent).toContain('Export team CSV');
  const pivotToggle = container.querySelector('[aria-label="PivotTable inclusion on"]');
  expect(pivotToggle.getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('.employee-performance-table').textContent).toContain('Alex Agent');
  expect(container.textContent).toContain('Above peer average');
  expect(container.textContent).toContain('Needs support');
  expect(container.querySelector('[aria-label="Agent / Dealer registration status"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="Sub-Agent registration status"]')).not.toBeNull();
  expect([...container.querySelector('[aria-label="Agent / Dealer registration status"]').options].map((option) => option.textContent))
    .toEqual(['Complete registration', 'Incomplete registration']);
  const alexRow = [...container.querySelectorAll('.employee-performance-row')]
    .find((row) => row.textContent.includes('Alex Agent'));
  expect(alexRow.children[2].textContent).toBe('2');
  await act(async () => Simulate.change(container.querySelector('[aria-label="Agent / Dealer registration status"]'), {
    target: { value: 'incomplete' },
  }));
  expect(alexRow.children[2].textContent).toBe('3');
  expect(container.querySelectorAll('.employee-performance-table thead th')[4].textContent)
    .toContain('Total complete registrations');
  expect([...container.querySelector('[aria-label="Export Alex Agent report"]').options]
    .map((option) => option.textContent))
    .toContain('Microsoft Excel (.xlsx)');
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/analytics/employee-performance?from=2026-04-01&to=2026-04-07'),
    expect.anything(),
  );

  await act(async () => Simulate.click(pivotToggle));
  expect(container.querySelector('[aria-label="PivotTable inclusion off"]').getAttribute('aria-pressed'))
    .toBe('false');
  await act(async () => Simulate.click(
    [...container.querySelectorAll('button')].find((button) => button.textContent === 'Export team Excel'),
  ));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  const teamExcelRequest = global.fetch.mock.calls
    .map(([url]) => String(url))
    .find((url) => url.includes('/export.xlsx') && !url.includes('employee_id='));
  expect(teamExcelRequest).toContain('include_pivot_table=false');

  const alexExport = container.querySelector('[aria-label="Export Alex Agent report"]');
  await act(async () => Simulate.change(alexExport, { target: { value: 'xlsx' } }));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  const employeeExcelRequest = global.fetch.mock.calls
    .map(([url]) => String(url))
    .find((url) => url.includes('/export.xlsx') && url.includes('employee_id=10'));
  expect(employeeExcelRequest).toContain('include_pivot_table=false');

  const blairRow = [...container.querySelectorAll('.employee-performance-row')]
    .find((row) => row.textContent.includes('Blair Agent'));
  await act(async () => Simulate.click([...blairRow.querySelectorAll('button')].find((button) => button.textContent === 'View')));
  await act(async () => Promise.resolve());
  const detailRequest = global.fetch.mock.calls
    .map(([url]) => String(url))
    .find((url) => url.includes('registration-records'));
  expect(detailRequest).toContain('metric=visited');
  expect(detailRequest).toContain('employee_id=11');
  expect(detailRequest).toContain('from=2026-04-01');
  expect(detailRequest).toContain('to=2026-04-07');

  await act(async () => root.unmount());
  anchorClick.mockRestore();
  container.remove();
});

test('manager can open incomplete registrations, review missing documents, and compose an SMS reminder', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  global.fetch = jest.fn((url) => Promise.resolve({
    ok: true,
    status: 200,
    json: async () => String(url).includes('/reminder')
      ? { data: { sms_sent: true } }
      : String(url).includes('registration-records')
      ? { data: {
        rows: [{
          id: 91,
          agent_name: 'Agent A',
          category_label: 'M-Pesa Agent / Dealer',
          customer_type: 'agent',
          employee_name: 'Sales Rep One',
          registration_status: 'INCOMPLETE',
          has_contact_phone: true,
          documents: [{ key: 'company_kra_pin', label: 'Company KRA PIN', submitted: false }],
          missing_requirements: ['company_kra_pin'],
        }],
        page: 1,
        per_page: 25,
        total_rows: 1,
      } }
      : String(url).includes('employee-performance')
        ? { data: { rows: [], total_complete: 0, agent_complete: 0, sub_agent_complete: 0, team_average: 0 } }
        : { data: { daily: { rows: [], totals: {} }, categories: { rows: [] }, monthly: { rows: [] }, yearly: { rows: [] }, documents: [], statuses: { rows: [] } } },
  }));

  await act(async () => root.render(<SalesRegistrationAnalytics canViewEmployeePerformance />));
  const openButton = [...container.querySelectorAll('button')]
    .find((button) => button.textContent.includes('Review incomplete registrations'));
  expect(openButton).toBeDefined();
  await act(async () => Simulate.click(openButton));
  await act(async () => Promise.resolve());

  expect(container.textContent).toContain('Registered by');
  expect(container.textContent).toContain('Sales Rep One');
  expect(container.textContent).toContain('Company KRA PIN');
  await act(async () => Simulate.click([...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Send message')));

  const message = container.querySelector('.registration-reminder-composer textarea');
  expect(message.value).toContain('Company / applicable owner KRA PIN');
  await act(async () => Simulate.change(message, { target: { value: 'Please submit your Company KRA PIN.' } }));
  await act(async () => Simulate.click([...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Send SMS')));

  const reminderRequest = global.fetch.mock.calls.find(([url]) => String(url).includes('/91/reminder'));
  expect(reminderRequest[1].method).toBe('POST');
  expect(JSON.parse(reminderRequest[1].body)).toEqual({ message: 'Please submit your Company KRA PIN.' });
  expect(container.textContent).toContain('SMS reminder sent.');

  await act(async () => root.unmount());
  container.remove();
});

test('document follow-up marks failed SMS delivery in red while sending selected reminders', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  global.fetch = jest.fn((url, options = {}) => Promise.resolve({
    ok: true,
    status: 200,
    json: async () => String(url).includes('/reminder')
      ? { data: {
        sms_sent: !String(url).includes('/92/reminder'),
        sms_detail: String(url).includes('/92/reminder') ? 'Carrier rejected message' : null,
      } }
      : String(url).includes('/registration-reminder-templates')
      ? options.method === 'POST' || options.method === 'PATCH'
        ? { data: { id: 'template-3', ...JSON.parse(options.body) } }
        : options.method === 'DELETE' ? { data: { id: 'template-3' } } : { data: [] }
      : { data: {
        rows: [
          {
            id: 91,
            agent_name: 'Agent A',
            customer_type: 'agent',
            employee_name: 'Sales Rep One',
            registration_date: '2026-11-20',
            registration_status: 'INCOMPLETE',
            has_contact_phone: true,
            documents: [{ key: 'company_kra_pin', label: 'Company KRA PIN', submitted: false }],
            missing_requirements: ['company_kra_pin'],
          },
          {
            id: 92,
            agent_name: 'Sub-Agent B',
            customer_type: 'sub_agent',
            employee_name: 'Sales Rep Two',
            registration_date: '2026-11-21',
            registration_status: 'INCOMPLETE',
            has_contact_phone: true,
            documents: [{ key: 'owners_directors_national_ids', label: 'Owners/directors national IDs', submitted: false }],
            missing_requirements: ['owners_directors_national_ids'],
          },
        ],
        page: 1,
        per_page: 100,
        total_rows: 2,
      } },
  }));

  await act(async () => root.render(<RegistrationFollowUpTable />));
  await act(async () => Promise.resolve());

  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(container.querySelector('.registration-follow-up-table').textContent).toContain('Sales Rep One');
  expect(container.querySelector('.registration-follow-up-table').textContent).toContain('Company / applicable owner KRA PIN');
  expect(container.querySelector('.registration-follow-up-table').textContent).toContain('National IDs of owners / directors');
  expect(container.querySelector('.registration-follow-up-table').textContent).toContain('Incomplete registration');
  expect(container.textContent).toContain('Export Excel');
  expect(container.textContent).toContain('Export CSV');
  expect(container.querySelector('.registration-follow-up-actions')).not.toBeNull();
  for (const action of ['View', 'Send message', 'Edit', 'Delete']) {
    expect([...container.querySelectorAll('.registration-follow-up-actions button')]
      .some((button) => button.textContent === action)).toBe(true);
  }
  await act(async () => Simulate.click([...container.querySelectorAll('.registration-follow-up-actions button')]
    .find((button) => button.textContent === 'View')));
  expect(container.textContent).toContain('Registration details');
  expect(container.textContent).toContain('Document checklist');
  await act(async () => Simulate.click([...container.querySelectorAll('.registration-follow-up-actions button')]
    .find((button) => button.textContent === 'Hide')));
  await act(async () => Simulate.click([...container.querySelectorAll('.registration-follow-up-actions button')]
    .find((button) => button.textContent === 'Edit')));
  const phoneInput = container.querySelector('.registration-follow-up-edit-grid input[type="tel"]');
  await act(async () => Simulate.change(phoneInput, { target: { value: '+254700123456' } }));
  await act(async () => Simulate.submit(container.querySelector('.registration-follow-up-edit-form'), { preventDefault() {} }));
  const updateRequest = global.fetch.mock.calls.find(([url]) => String(url).includes('/api/sales/reports/91'));
  expect(updateRequest[1].method).toBe('PATCH');
  expect(JSON.parse(updateRequest[1].body).contact_phone).toBe('+254700123456');

  const checkboxes = [...container.querySelectorAll('.registration-follow-up-table tbody input[type="checkbox"]')];
  await act(async () => Simulate.change(checkboxes[0], { target: { checked: true } }));
  await act(async () => Simulate.change(checkboxes[1], { target: { checked: true } }));
  await act(async () => Simulate.click([...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Send message')));
  expect(container.querySelector('.registration-bulk-reminder-composer')).not.toBeNull();
  await act(async () => Simulate.click([...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Preview messages')));
  expect(container.textContent).toContain('Personalized message preview');
  expect(container.querySelector('.registration-reminder-campaign-preview').textContent).toContain('Agent A');
  expect(container.querySelector('.registration-reminder-campaign-preview').textContent).toContain('infor@okoafloat.com');
  await act(async () => Simulate.click([...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Edit message')));
  expect(container.querySelector('.registration-reminder-message-label textarea').disabled).toBe(false);
  const templateName = container.querySelector('.registration-reminder-template-name input');
  await act(async () => Simulate.change(templateName, { target: { value: 'Missing documents reminder' } }));
  await act(async () => Simulate.click([...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Save as new template')));
  const createTemplateRequest = global.fetch.mock.calls.find(([url, options]) => (
    String(url).includes('/registration-reminder-templates') && options?.method === 'POST'
  ));
  expect(JSON.parse(createTemplateRequest[1].body).name).toBe('Missing documents reminder');
  expect(JSON.parse(createTemplateRequest[1].body).body).toContain('For more info,visit:www.okoafloat.com.');
  const reminderTextarea = container.querySelector('.registration-reminder-message-label textarea');
  await act(async () => Simulate.change(reminderTextarea, {
    target: { value: reminderTextarea.value.replace('Hello', 'Greetings') },
  }));
  await act(async () => Simulate.click([...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Save changes')));
  const updateTemplateRequest = global.fetch.mock.calls.find(([url, options]) => (
    String(url).includes('/registration-reminder-templates/template-3') && options?.method === 'PATCH'
  ));
  expect(JSON.parse(updateTemplateRequest[1].body).body).toContain('Greetings {agent_name}');

  await act(async () => Simulate.click([...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Review and send')));
  expect(container.textContent).toContain('Ready to send 2 SMS reminders');
  await act(async () => Simulate.click([...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Confirm and send to 2')));

  const reminderRequests = global.fetch.mock.calls
    .filter(([url]) => String(url).includes('/reminder'));
  expect(reminderRequests).toHaveLength(2);
  const firstReminder = JSON.parse(reminderRequests[0][1].body).message;
  const secondReminder = JSON.parse(reminderRequests[1][1].body).message;
  expect(firstReminder).toContain('Agent A');
  expect(firstReminder).toContain('Company / applicable owner KRA PIN');
  expect(secondReminder).toContain('Sub-Agent B');
  expect(secondReminder).toContain('National IDs of owners / directors');
  for (const reminder of [firstReminder, secondReminder]) {
    expect(reminder).toContain('infor@okoafloat.com');
    expect(reminder).toContain('For more info,visit:www.okoafloat.com.');
    expect(reminder).toContain('+254 703 777 555');
    expect(reminder).toContain('Customer care: +254 703 777 555');
    expect(reminder).not.toContain('Customer care (24/7)');
    expect(reminder).not.toContain('info@okoafloat.com');
  }
  expect(container.textContent).toContain('1 SMS sent');
  expect(container.textContent).toContain('1 failed delivery');
  expect(container.textContent).toContain('Carrier rejected message');
  expect(container.querySelector('.registration-follow-up-feedback').classList.contains('is-error')).toBe(true);

  await act(async () => root.unmount());
  container.remove();
});

test('registration follow-up filters records by owner, representative, date, documents, and status', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const incompleteRows = [
    {
      id: 101,
      agent_name: 'Agent North',
      business_owner_name: 'Kiambukuta Mamu',
      customer_type: 'agent',
      employee_name: 'Megan Kwamboka',
      registration_date: '2026-11-20',
      registration_status: 'INCOMPLETE',
      documents: [{ key: 'company_kra_pin', label: 'Company KRA PIN', submitted: true }],
      missing_requirements: ['certificate_of_incorporation'],
    },
    {
      id: 102,
      agent_name: 'Sub-Agent East',
      business_owner_name: 'Owner Two',
      customer_type: 'sub_agent',
      employee_name: 'Sales Rep Two',
      registration_date: '2026-11-24',
      registration_status: 'INCOMPLETE',
      documents: [{ key: 'business_permit', label: 'Business permit', submitted: true }],
      missing_requirements: ['individual_kra_pin'],
    },
  ];
  const completeRow = {
    id: 103,
    agent_name: 'Agent Complete',
    customer_type: 'agent',
    employee_name: 'Sales Rep Three',
    registration_date: '2026-11-25',
    registration_status: 'COMPLETE',
    documents: [],
    missing_requirements: [],
  };
  global.fetch = jest.fn((url) => {
    const requestUrl = new URL(String(url), window.location.origin);
    if (requestUrl.pathname.includes('registration-reminder-templates')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: [] }) });
    }
    const metric = requestUrl.searchParams.get('metric');
    const rows = metric === 'complete' ? [completeRow]
      : metric === 'visited' ? [...incompleteRows, completeRow]
        : incompleteRows;
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ data: { rows, page: 1, per_page: 100, total_rows: rows.length } }),
    });
  });

  await act(async () => root.render(<RegistrationFollowUpTable />));
  await act(async () => Promise.resolve());
  expect(container.textContent).toContain('Kiambukuta Mamu');
  const kiambukutaRow = container.querySelector('.registration-follow-up-table tbody tr');
  expect(kiambukutaRow.querySelector('td[data-label="Agent / Sub-Agent"] strong').textContent)
    .toBe('Kiambukuta Mamu');
  expect(kiambukutaRow.querySelector('td[data-label="Agent / Sub-Agent"] small').textContent)
    .toBe('Business: Agent North');

  const agentFilter = container.querySelector('input[placeholder="Name, agent number, or store"]');
  await act(async () => Simulate.change(agentFilter, { target: { value: 'Kiambukuta' } }));
  expect(container.querySelector('.registration-follow-up-table').textContent).toContain('Kiambukuta Mamu');
  expect(container.querySelector('.registration-follow-up-table').textContent).not.toContain('Sub-Agent East');

  await act(async () => Simulate.change(agentFilter, { target: { value: '' } }));
  const registeredByFilter = container.querySelector('input[placeholder="Representative name"]');
  await act(async () => Simulate.change(registeredByFilter, { target: { value: 'M' } }));
  const meganSuggestion = container.querySelector('[role="option"]');
  expect(meganSuggestion.textContent).toBe('Megan Kwamboka');
  await act(async () => Simulate.keyDown(registeredByFilter, { key: 'ArrowDown', keyCode: 40 }));
  expect(container.querySelector('[role="option"]').getAttribute('aria-selected')).toBe('true');
  await act(async () => Simulate.keyDown(registeredByFilter, { key: 'Enter', keyCode: 13 }));
  expect(registeredByFilter.value).toBe('Megan Kwamboka');
  expect(container.querySelector('.registration-follow-up-table').textContent).not.toContain('Sub-Agent East');

  await act(async () => Simulate.change(registeredByFilter, { target: { value: '' } }));
  await act(async () => Simulate.change(registeredByFilter, { target: { value: 'Sales Rep Two' } }));
  expect(container.querySelector('.registration-follow-up-table').textContent).toContain('Sub-Agent East');
  expect(container.querySelector('.registration-follow-up-table').textContent).not.toContain('Agent North');

  await act(async () => Simulate.change(registeredByFilter, { target: { value: '' } }));
  const customerTypeFilter = [...container.querySelectorAll('.registration-follow-up-filters label')]
    .find((label) => label.textContent.includes('Customer type'))
    .querySelector('select');
  await act(async () => Simulate.change(customerTypeFilter, { target: { value: 'sub_agent' } }));
  expect(container.querySelector('.registration-follow-up-table').textContent).toContain('Sub-Agent East');
  expect(container.querySelector('.registration-follow-up-table').textContent).not.toContain('Agent North');
  await act(async () => Simulate.change(customerTypeFilter, { target: { value: '' } }));

  const dateFromFilter = container.querySelector('input[type="date"]');
  await act(async () => Simulate.change(dateFromFilter, { target: { value: '2026-11-24' } }));
  expect(container.querySelector('.registration-follow-up-table').textContent).toContain('Sub-Agent East');
  expect(container.querySelector('.registration-follow-up-table').textContent).not.toContain('Agent North');

  await act(async () => Simulate.change(dateFromFilter, { target: { value: '' } }));
  const missingFilter = container.querySelector('input[placeholder="Search missing documents"]');
  await act(async () => Simulate.change(missingFilter, { target: { value: 'incorporation' } }));
  expect(container.querySelector('.registration-follow-up-table').textContent).toContain('Agent North');
  expect(container.querySelector('.registration-follow-up-table').textContent).not.toContain('Sub-Agent East');

  await act(async () => Simulate.change(missingFilter, { target: { value: '' } }));
  const submittedFilter = container.querySelector('input[placeholder="Search submitted documents"]');
  await act(async () => Simulate.change(submittedFilter, { target: { value: 'permit' } }));
  expect(container.querySelector('.registration-follow-up-table').textContent).toContain('Sub-Agent East');
  expect(container.querySelector('.registration-follow-up-table').textContent).not.toContain('Agent North');

  await act(async () => Simulate.change(submittedFilter, { target: { value: '' } }));
  const statusFilter = [...container.querySelectorAll('.registration-follow-up-filters label')]
    .find((label) => label.textContent.includes('Status'))
    .querySelector('select');
  await act(async () => {
    Simulate.change(statusFilter, { target: { value: 'complete' } });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(global.fetch.mock.calls.some(([url]) => (
    String(url).includes('registration-records') && String(url).includes('metric=complete')
  ))).toBe(true);
  expect(container.querySelector('.registration-follow-up-table').textContent).toContain('Agent Complete');

  await act(async () => root.unmount());
  container.remove();
});
