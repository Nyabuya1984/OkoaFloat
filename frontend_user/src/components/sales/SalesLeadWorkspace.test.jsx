import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import SalesLeadWorkspace from './SalesLeadWorkspace';

window.IS_REACT_ACT_ENVIRONMENT = true;
const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  document.body.innerHTML = '';
});

test('loads the call queue when SMS campaign history fails', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  global.fetch = jest.fn((url) => {
    const requestUrl = String(url);
    const campaignsRequest = requestUrl.includes('/leads/sms/campaigns');
    const leadsRequest = requestUrl.endsWith('/api/sales/leads');
    const capabilitiesRequest = requestUrl.includes('/leads/capabilities');
    const analyticsRequest = requestUrl.includes('/leads/analytics');
    return Promise.resolve({
      ok: !campaignsRequest,
      status: campaignsRequest ? 403 : 200,
      json: async () => campaignsRequest
        ? { msg: 'SMS campaign storage is unavailable.' }
        : capabilitiesRequest
          ? { data: { can_send_sms: true } }
          : analyticsRequest
            ? { data: { statuses: {}, employees: [], funnel: {} } }
            : { data: leadsRequest ? [{
              id: 1,
              lead_name: 'Queue Lead',
              company_name: 'Queue Shop',
              phone_number: '+254700000001',
              status: 'new',
              assigned_to_id: 7,
              call_logs: [],
            }] : [] },
    });
  });

  await act(async () => root.render(<SalesLeadWorkspace />));

  expect(container.textContent).toContain('Queue Lead');
  expect(container.querySelector('.sales-lead-error')).toBeNull();
  expect(container.querySelector('[aria-label="My SMS campaigns"] [role="alert"]').textContent)
    .toContain('SMS campaign storage is unavailable.');

  await act(async () => root.unmount());
  container.remove();
});

test('manager call sheet exposes standardized outcomes, import, distribution and export controls', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  global.fetch = jest.fn((url) => Promise.resolve({
    ok: true,
    status: 200,
    json: async () => String(url).includes('/assignees')
      ? { data: [{ id: 8, full_name: 'Sales Rep' }] }
      : String(url).includes('/analytics')
        ? { data: { statuses: { new_or_existing: 1 }, employees: [], funnel: {} } }
        : String(url).includes('/assignments/bulk')
          ? { data: { assigned: 1 } }
        : String(url).includes('/follow-ups')
          ? { data: [{ id: 33, lead_name: 'Follow-up Lead', phone_number: '+254700000033' }] }
        : { data: [{
          id: 4, lead_name: 'Jane Owner', phone_number: '+254700000077',
          company_name: 'Jane Shop', status: 'new', assigned_to_id: null, call_logs: [],
        }] },
  }));

  await act(async () => root.render(<SalesLeadWorkspace canManage />));
  const filters = container.querySelector('.sales-lead-filters');
  const allocation = container.querySelector('[aria-label="Share selected leads"]');
  const followUps = container.querySelector('[aria-label="Follow-up tasks"]');
  const table = container.querySelector('.sales-lead-table-wrap');
  expect(filters.compareDocumentPosition(followUps) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(followUps.compareDocumentPosition(allocation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(allocation.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(allocation.className).toContain('sales-lead-allocation');
  const outcome = container.querySelector('select[aria-label="Outcome for Jane Owner"]');
  await act(async () => Simulate.change(outcome, { target: { value: 'appointment' } }));
  expect(container.querySelector('input[type="datetime-local"][required]')).not.toBeNull();
  const saveCallButton = container.querySelector('[aria-label="Save call for Jane Owner"]');
  expect(saveCallButton.textContent.trim()).toBe('Save call');
  expect(saveCallButton.className).toContain('sales-lead-save-call');
  await act(async () => Simulate.click(saveCallButton));
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/leads/4/calls'),
    expect.objectContaining({ method: 'POST' }),
  );
  expect(container.textContent).toContain('Call outcome saved for Jane Owner.');
  expect(container.querySelector('input[aria-label="Select Jane Owner"]')).not.toBeNull();
  expect(container.textContent).toContain("Director's Name");
  expect(container.textContent).toContain('Download template');
  expect(container.querySelectorAll('.sales-lead-template-actions button')).toHaveLength(1);
  expect(container.querySelector('[aria-label="Template format"]')).not.toBeNull();
  expect(container.textContent).toContain('Upload prospect list (CSV or Excel .xlsx)');
  expect(container.textContent).toContain('Distribute uploaded leads evenly');
  expect(container.textContent).toContain('Split selected evenly');
  expect(container.textContent).toContain('New');
  expect(container.textContent).toContain('Wrong Number');
  expect(container.textContent).toContain('Export filtered lead sheet Excel');
  expect(container.textContent).toContain('Export filtered lead sheet PDF');
  expect(container.textContent).toContain('Export call history CSV');
  expect(container.textContent).toContain('Export call history Excel');
  expect(container.textContent).toContain('Export call history PDF');
  expect(container.querySelector('a[href="tel:+254700000077"]')).not.toBeNull();

  await act(async () => Simulate.change(
    container.querySelector('input[aria-label="Select Jane Owner"]'),
    { target: { checked: true } },
  ));
  await act(async () => Simulate.change(
    container.querySelector('.sales-lead-allocation select'),
    { target: { value: '8' } },
  ));
  const assignButton = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Assign selected');
  await act(async () => Simulate.click(assignButton));
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/leads/assignments/bulk'),
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ lead_ids: [4], employee_id: 8 }),
    }),
  );

  await act(async () => root.unmount());
  container.remove();
});

test('lead upload displays row validation errors and keeps a single template control', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  global.fetch = jest.fn((url) => Promise.resolve(
    String(url).includes('/leads/import')
      ? {
        ok: false,
        status: 422,
        json: async () => ({
          data: { errors: [{ row: 2, message: 'A contact name and phone number are required.' }] },
          error: { message: 'Lead-list validation failed' },
        }),
      }
      : { ok: true, status: 200, json: async () => ({ data: [] }) },
  ));

  await act(async () => root.render(<SalesLeadWorkspace canManage />));
  const fileInput = container.querySelector('input[type="file"]');
  const file = new File(['Business Name,Phone Number\nShop,+254700000001'], 'leads.csv', {
    type: 'text/csv',
  });
  await act(async () => Simulate.change(fileInput, { target: { files: [file] } }));
  await act(async () => Simulate.submit(container.querySelector('.sales-lead-upload-form')));

  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/leads/import'),
    expect.objectContaining({ method: 'POST', body: expect.any(FormData) }),
  );
  expect(container.querySelector('[role="alert"]').textContent).toContain('Row 2');
  expect(container.querySelector('[role="alert"]').textContent)
    .toContain('A contact name and phone number are required.');

  await act(async () => root.unmount());
  container.remove();
});

test('successful lead upload displays a green success message', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  global.fetch = jest.fn((url) => Promise.resolve(
    String(url).includes('/leads/import')
      ? {
        ok: true,
        status: 201,
        json: async () => ({
          data: { created: 1, assigned: 0, duplicates: [] },
          message: 'Imported 1 lead.',
        }),
      }
      : { ok: true, status: 200, json: async () => ({ data: [] }) },
  ));

  await act(async () => root.render(<SalesLeadWorkspace canManage />));
  const fileInput = container.querySelector('input[type="file"]');
  const file = new File(['Business Name,Phone Number\nShop,+254700000001'], 'leads.csv', {
    type: 'text/csv',
  });
  await act(async () => Simulate.change(fileInput, { target: { files: [file] } }));
  await act(async () => Simulate.submit(container.querySelector('.sales-lead-upload-form')));

  expect(container.querySelector('[role="status"].sales-lead-upload-success').textContent)
    .toContain('1 leads uploaded');
  expect(container.querySelector('[role="alert"]')).toBeNull();

  await act(async () => root.unmount());
  container.remove();
});

test('agent dashboard separates contacted clients from the active call queue', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  let contacted = false;
  const getLead = () => ({
    id: 41,
    lead_name: 'Queue Prospect',
    phone_number: '+254700000041',
    status: contacted ? 'interested' : 'new',
    assigned_to_id: 7,
    call_logs: contacted ? [{
      id: 93,
      response: 'interested',
      reached: true,
      contacted_by_name: 'Sales Agent',
      contact_date: '2026-10-30',
      contact_day: 'Friday',
      contact_time: '10:00:00',
    }] : [],
  });
  global.fetch = jest.fn((url, options = {}) => {
    if (String(url).includes('/analytics')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: {
        call_attempts: 1,
        reached_calls: 1,
        reachability_rate: 100,
        registration_counts: { COMPLETE: 1, INCOMPLETE: 0 },
        statuses: { interested: 1 },
        funnel: { assigned: 1, attempted: 1, reached: 1 },
        employees: [],
        incomplete_bottlenecks: [],
      } }) });
    }
    if (String(url).includes('/follow-ups')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: [] }) });
    }
    if (String(url).includes('/calls') && options.method === 'POST') {
      contacted = true;
      return Promise.resolve({ ok: true, status: 201, json: async () => ({ data: {} }) });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: [getLead()] }) });
  });

  await act(async () => root.render(<SalesLeadWorkspace />));
  expect(container.textContent).toContain('Calls attempted');
  expect(container.querySelector('[aria-selected="true"]').textContent).toContain('Active call queue');
  await act(async () => Simulate.click(container.querySelector('[aria-label="Save call for Queue Prospect"]')));
  expect(container.textContent).toContain('All assigned leads have been contacted.');

  await act(async () => Simulate.click(
    [...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent.includes('Contacted clients')),
  ));
  expect(container.textContent).toContain('Contacted clients · shared history');
  expect(container.querySelector('.sales-lead-response-tag.is-interested')).not.toBeNull();

  await act(async () => root.unmount());
  container.remove();
});

test('reporting period and response filters are applied to the lead list', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  global.fetch = jest.fn(() => Promise.resolve({
    ok: true,
    status: 200,
    json: async () => ({ data: [] }),
  }));

  await act(async () => root.render(<SalesLeadWorkspace />));
  const filters = container.querySelector('.sales-lead-filters');
  const dateInput = filters.querySelector('input[type="date"]');
  const responseSelect = filters.querySelectorAll('select')[1];

  await act(async () => Simulate.change(dateInput, { target: { value: '2026-10-01' } }));
  await act(async () => Simulate.change(responseSelect, { target: { value: 'interested' } }));

  const leadListRequest = global.fetch.mock.calls
    .map(([url]) => String(url))
    .find((url) => url.includes('/api/sales/leads?') && url.includes('status=interested'));
  expect(leadListRequest).toContain('from=2026-10-01');
  expect(leadListRequest).toContain('status=interested');

  await act(async () => root.unmount());
  container.remove();
});

test('agent can route a lead escalation to management with a reason', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const lead = {
    id: 51,
    lead_name: 'Escalation Prospect',
    phone_number: '+254700000051',
    status: 'interested',
    assigned_to_id: 7,
    call_logs: [{ id: 101, response: 'interested', reached: true }],
  };
  global.fetch = jest.fn((url, options = {}) => {
    if (String(url).includes('/analytics')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: {
        call_attempts: 0, reached_calls: 0, reachability_rate: 0,
        registration_counts: {}, statuses: {}, funnel: {}, employees: [],
        incomplete_bottlenecks: [],
      } }) });
    }
    if (String(url).includes('/follow-ups')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: [] }) });
    }
    if (String(url).includes('/escalations') && options.method === 'POST') {
      return Promise.resolve({ ok: true, status: 201, json: async () => ({ data: { notified_count: 1 } }) });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: [lead] }) });
  });

  await act(async () => root.render(<SalesLeadWorkspace />));
  await act(async () => Simulate.click(
    [...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent.includes('Contacted clients')),
  ));
  const reason = container.querySelector('[aria-label="Escalation reason for Escalation Prospect"]');
  await act(async () => Simulate.change(reason, { target: { value: 'Compliance dispute requires review.' } }));
  await act(async () => Simulate.click(container.querySelector('.sales-lead-escalate-button')));
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/leads/51/escalations'),
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        level: 'team_leader',
        reason: 'Compliance dispute requires review.',
      }),
    }),
  );
  expect(container.textContent).toContain('Escalation sent for Escalation Prospect.');

  await act(async () => root.unmount());
  container.remove();
});

test('manager can split selected assigned leads without a reassignment reason', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  global.fetch = jest.fn((url) => Promise.resolve({
    ok: true,
    status: 200,
    json: async () => String(url).includes('/assignees')
      ? { data: [{ id: 8, full_name: 'Sales Rep' }, { id: 9, full_name: 'Second Rep' }] }
      : String(url).includes('/analytics')
        ? { data: { statuses: {}, employees: [], funnel: {} } }
        : String(url).includes('/follow-ups')
          ? { data: [] }
          : String(url).includes('/leads/distribute')
            ? { data: { assigned: 1, representatives: 2 } }
            : { data: [{
              id: 12, lead_name: 'Assigned Owner', phone_number: '+254700000012',
              status: 'interested', assigned_to_id: 8, assignee_name: 'Sales Rep', call_logs: [],
            }] },
  }));
  await act(async () => root.render(<SalesLeadWorkspace canManage />));
  await act(async () => Simulate.change(
    container.querySelector('input[aria-label="Select Assigned Owner"]'),
    { target: { checked: true } },
  ));
  const reassignmentReason = container.querySelector(
    '[aria-label="Share selected leads"] input[maxlength="255"]',
  );
  expect(reassignmentReason).not.toBeNull();
  expect(reassignmentReason.required).toBe(false);
  const splitButton = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Split selected evenly');
  expect(splitButton.disabled).toBe(false);
  await act(async () => Simulate.click(splitButton));
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/leads/distribute'),
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        lead_ids: [12],
      }),
    }),
  );

  await act(async () => root.unmount());
  container.remove();
});

test('manager can view, edit, archive, and filter leads from compact table actions', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  global.fetch = jest.fn((url) => Promise.resolve({
    ok: true,
    status: 200,
    json: async () => String(url).includes('/assignees')
      ? { data: [{ id: 8, full_name: 'Sales Rep' }] }
      : String(url).includes('/analytics')
        ? { data: { statuses: {}, employees: [], funnel: {} } }
        : String(url).includes('/follow-ups')
          ? { data: [] }
          : { data: [{
            id: 21,
            lead_name: 'Jane Owner',
            director_name: 'Jane Owner',
            phone_number: '+254700000021',
            business_name: 'Jane Shop',
            company_name: 'Jane Shop',
            business_location: 'Westlands',
            head_office_location: 'Nairobi',
            status: 'interested',
            assigned_to_id: null,
            call_logs: [],
          }] },
  }));
  await act(async () => root.render(<SalesLeadWorkspace canManage />));
  expect(container.querySelector('.sales-lead-table.is-manager')).not.toBeNull();
  expect(container.querySelector('.sales-lead-select-header').textContent.trim()).toBe('');
  expect(container.querySelector('[aria-label="Select all visible leads"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="Edit Jane Owner"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="Archive Jane Owner"]')).not.toBeNull();

  await act(async () => Simulate.change(container.querySelector('[aria-label="Filter location"]'), {
    target: { value: 'Westlands' },
  }));
  expect(container.querySelectorAll('.sales-lead-table tbody tr')).toHaveLength(1);
  await act(async () => Simulate.change(container.querySelector('[aria-label="Filter location"]'), {
    target: { value: 'Mombasa' },
  }));
  expect(container.querySelectorAll('.sales-lead-table tbody tr')).toHaveLength(0);
  await act(async () => Simulate.click(container.querySelector('.sales-lead-filter-row button')));

  await act(async () => Simulate.click(container.querySelector('[aria-label="View Jane Owner"]')));
  expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  expect(container.querySelector('[role="dialog"]').textContent).toContain('Westlands');
  await act(async () => Simulate.click(container.querySelector('[role="dialog"] button')));

  await act(async () => Simulate.click(container.querySelector('[aria-label="Edit Jane Owner"]')));
  const businessInput = container.querySelector('[aria-label="Business name"]');
  await act(async () => Simulate.change(businessInput, { target: { value: 'Updated Shop' } }));
  await act(async () => Simulate.submit(container.querySelector('form[role="dialog"]')));
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/leads/21/details'),
    expect.objectContaining({
      method: 'PATCH',
      body: expect.stringContaining('"business_name":"Updated Shop"'),
    }),
  );

  await act(async () => Simulate.click(container.querySelector('[aria-label="Archive Jane Owner"]')));
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/leads/21'),
    expect.objectContaining({ method: 'DELETE' }),
  );
  confirm.mockRestore();
  await act(async () => root.unmount());
  container.remove();
});

test('general manager can bulk archive and permanently delete selected leads', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const lead = {
    id: 31,
    lead_name: 'Selected Owner',
    company_name: 'Selected Shop',
    phone_number: '+254700000031',
    status: 'new',
    assigned_to_id: null,
    call_logs: [],
  };
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  global.fetch = jest.fn((url, options = {}) => {
    const path = String(url);
    if (path.includes('/leads/archive/bulk') && options.method === 'POST') {
      return Promise.resolve({
        ok: true, status: 200, json: async () => ({ data: { archived: 1 } }),
      });
    }
    if (path.includes('/leads/permanent/bulk') && options.method === 'DELETE') {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ data: { deleted: 1, interaction_history_preserved: true } }),
      });
    }
    const data = path.includes('/assignees')
      ? [{ id: 8, full_name: 'Sales Rep' }]
      : path.includes('/capabilities')
        ? { can_archive: true, can_permanently_delete: true }
        : path.includes('/analytics')
          ? { statuses: {}, employees: [], funnel: {} }
          : path.includes('/follow-ups') || path.includes('/approval-queue')
            ? []
            : [lead];
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ data }) });
  });

  await act(async () => root.render(<SalesLeadWorkspace canManage />));
  const checkbox = container.querySelector('[aria-label="Select Selected Owner"]');
  expect(checkbox.disabled).toBe(false);
  await act(async () => Simulate.change(checkbox, { target: { checked: true } }));

  const archiveButton = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Archive selected');
  const permanentDeleteButton = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Permanently delete selected');
  expect(archiveButton.disabled).toBe(false);
  expect(permanentDeleteButton.disabled).toBe(false);

  await act(async () => Simulate.click(archiveButton));
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/leads/archive/bulk'),
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ lead_ids: [31] }),
    }),
  );
  const refreshedCheckbox = container.querySelector('[aria-label="Select Selected Owner"]');
  await act(async () => Simulate.change(refreshedCheckbox, { target: { checked: true } }));
  const refreshedPermanentDeleteButton = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Permanently delete selected');
  await act(async () => Simulate.click(refreshedPermanentDeleteButton));
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/leads/permanent/bulk'),
    expect.objectContaining({
      method: 'DELETE',
      body: JSON.stringify({ lead_ids: [31] }),
    }),
  );
  expect(container.textContent).toContain('Call and SMS delivery history was preserved.');

  confirm.mockRestore();
  await act(async () => root.unmount());
  container.remove();
});

test('representative can send an individual scheduled SMS and view delivery outcomes', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const lead = {
    id: 63,
    lead_name: 'Jane Owner',
    business_name: 'Jane Shop',
    company_name: 'Jane Shop',
    phone_number: '0720111010',
    status: 'new',
    registration_status: 'NOT_REGISTERED',
    operational_status: 'OPERATIONAL',
    assigned_to_id: 7,
    can_send_sms: true,
    call_logs: [],
  };
  const deliveryRows = [
    {
      id: 1, business_name: 'Jane Shop', recipient_name: 'Jane Owner',
      phone_number: '0720111010', status: 'SENT', provider_reference: 'provider-1',
    },
    {
      id: 2, business_name: 'Other Shop', recipient_name: 'Other Owner',
      phone_number: '0720111011', status: 'FAILED', error_message: 'Provider rejected the message.',
    },
  ];
  global.fetch = jest.fn((url, options = {}) => {
    const path = String(url);
    if (path.includes('/sms/campaigns') && options.method === 'POST') {
      return Promise.resolve({
        ok: true,
        status: 202,
        json: async () => ({ data: {
          id: 55,
          name: 'Sales SMS',
          status: 'SCHEDULED',
          scheduled_at: '2099-01-03T11:00:00',
          recipient_count: 1,
          sent_count: 0,
          failed_count: 0,
        } }),
      });
    }
    if (path.includes('/sms/campaigns/55/deliveries')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: deliveryRows }) });
    }
    if (path.includes('/sms/campaigns')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: [{
        id: 55,
        name: 'Sales SMS',
        status: 'SCHEDULED',
        scheduled_at: '2099-01-03T11:00:00',
        recipient_count: 1,
        sent_count: 0,
        failed_count: 0,
      }] }) });
    }
    if (path.includes('/capabilities')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: {
        can_manage: false,
        can_send_sms: true,
      } }) });
    }
    if (path.includes('/analytics')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: {
        call_attempts: 0, reached_calls: 0, reachability_rate: 0,
        registration_counts: {}, statuses: {}, funnel: {}, employees: [],
        incomplete_bottlenecks: [],
      } }) });
    }
    if (path.includes('/follow-ups')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: [] }) });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: [lead] }) });
  });

  await act(async () => root.render(<SalesLeadWorkspace />));
  expect(container.querySelector('[aria-label="Select Jane Owner"]')).not.toBeNull();
  const individualSend = container.querySelector('[aria-label="Send Message to Jane Owner"]');
  expect(individualSend).not.toBeNull();
  expect(individualSend.disabled).toBe(false);
  await act(async () => Simulate.click(individualSend));

  const scheduleInput = container.querySelector('input[type="datetime-local"]');
  await act(async () => Simulate.change(scheduleInput, {
    target: { value: '2099-01-03T11:00' },
  }));
  const submitButton = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Schedule SMS');
  expect(submitButton).not.toBeNull();
  await act(async () => Simulate.submit(container.querySelector('.sales-lead-sms-composer')));

  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/leads/sms/campaigns'),
    expect.objectContaining({
      method: 'POST',
      body: expect.stringContaining('"lead_ids":[63]'),
    }),
  );
  expect(global.fetch.mock.calls.find(([, options]) => options?.method === 'POST')[1].body)
    .toContain('"scheduled_at":"2099-01-03T11:00"');
  expect(container.textContent).toContain('SMS scheduled for');
  expect(container.textContent).toContain('SENT');
  expect(container.textContent).toContain('FAILED');
  expect(container.textContent).toContain('Provider rejected the message.');

  await act(async () => root.unmount());
  container.remove();
});

test('representative can select multiple leads and open the bulk SMS composer', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const leads = [63, 64].map((id) => ({
    id,
    lead_name: `Owner ${id}`,
    business_name: `Shop ${id}`,
    phone_number: `07201110${id}`,
    status: 'new',
    assigned_to_id: 7,
    can_send_sms: true,
    call_logs: [],
  }));
  global.fetch = jest.fn((url, options = {}) => {
    const path = String(url);
    if (path.includes('/sms/campaigns') && options.method === 'POST') {
      return Promise.resolve({
        ok: true,
        status: 202,
        json: async () => ({ data: {
          id: 56,
          status: 'QUEUED',
          recipient_count: 2,
          sent_count: 0,
          failed_count: 0,
        } }),
      });
    }
    const data = path.includes('/capabilities')
      ? { can_manage: false, can_send_sms: true }
      : path.includes('/analytics')
        ? { statuses: {}, employees: [], funnel: {} }
        : [];
    const responseData = path.includes('/sms/campaigns')
      ? []
      : path.includes('/sms/campaigns/56/deliveries')
        ? []
        : path.endsWith('/api/sales/leads')
          ? leads
          : data;
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ data: responseData }),
    });
  });

  await act(async () => root.render(<SalesLeadWorkspace />));
  const firstLeadCheckbox = container.querySelector('[aria-label="Select Owner 63"]');
  const secondLeadCheckbox = container.querySelector('[aria-label="Select Owner 64"]');
  expect(firstLeadCheckbox.disabled).toBe(false);
  expect(secondLeadCheckbox.disabled).toBe(false);

  await act(async () => Simulate.change(firstLeadCheckbox, { target: { checked: true } }));
  await act(async () => Simulate.change(secondLeadCheckbox, { target: { checked: true } }));

  expect(container.querySelector('.sales-lead-sms-toolbar').textContent).toContain('2 selected');
  const bulkSendButton = [...container.querySelectorAll('.sales-lead-sms-toolbar button')]
    .find((button) => button.textContent === 'Send Message to selected');
  expect(bulkSendButton.disabled).toBe(false);
  await act(async () => Simulate.click(bulkSendButton));
  expect(container.querySelector('[role="dialog"] h4').textContent)
    .toContain('Send message to 2 assigned leads');
  await act(async () => Simulate.submit(container.querySelector('.sales-lead-sms-composer')));
  const campaignRequest = global.fetch.mock.calls.find(([, options]) => options?.method === 'POST');
  expect(campaignRequest[1].body).toContain('"lead_ids":[63,64]');
  expect(container.textContent).toContain('SMS queued for 2 recipients.');

  await act(async () => root.unmount());
  container.remove();
});

test('call sheet requires decline reasons and registration incompleteness details', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  global.fetch = jest.fn((url) => Promise.resolve({
    ok: true,
    status: 200,
    json: async () => String(url).includes('/follow-ups') ? { data: [] } : { data: [{
      id: 9, lead_name: 'Amina', phone_number: '+254700000088', status: 'new_or_existing',
      assigned_to_id: 8, call_logs: [],
    }] },
  }));
  await act(async () => root.render(<SalesLeadWorkspace />));
  const outcome = container.querySelector('select[aria-label="Outcome for Amina"]');
  await act(async () => Simulate.change(outcome, { target: { value: 'not_interested' } }));
  expect(container.querySelector('input[required]')).not.toBeNull();
  await act(async () => Simulate.change(outcome, { target: { value: 'registered' } }));
  expect(container.textContent).toContain('Director ID copy');
  expect(container.textContent).toContain('Reason registration is incomplete');
  expect(container.querySelector('.sales-registration-documents').open).toBe(false);
  await act(async () => root.unmount());
  container.remove();
});
