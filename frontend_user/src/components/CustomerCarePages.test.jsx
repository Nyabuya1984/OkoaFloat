import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import { CallLogsPage, CustomerCarePage } from './CustomerCarePages';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const escalationLog = {
  id: 14,
  reference_number: 'OF-2026-000014',
  customer: { id: 9, name: 'Amina Wanjiku', phone_number: '+254711223344' },
  concern_category: 'RECONCILIATION',
  call_type: 'Incoming',
  priority: 'Urgent',
  status: 'Escalated',
  staff_name: 'Care Agent',
  created_at: '2026-10-23T08:00:00Z',
  requires_escalation: true,
  escalation_resolved: false,
  escalation_id: 21,
};

const response = (data) => ({
  ok: true,
  status: 200,
  headers: { get: () => 'application/json' },
  json: async () => ({ data }),
});

const mount = async (currentUser) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <CallLogsPage currentUser={currentUser} />
      </MemoryRouter>,
    );
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  return { container, root };
};

const mountNewCallLog = async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <CustomerCarePage page="customer-care-new" />
      </MemoryRouter>,
    );
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  return { container, root };
};

const mountCustomerDirectory = async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <CustomerCarePage page="customer-care-customers" />
      </MemoryRouter>,
    );
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  return { container, root };
};

const fill = async (element, value) => {
  await act(async () => Simulate.change(element, { target: { value } }));
};

beforeEach(() => {
  jest.spyOn(global, 'fetch').mockImplementation(async (_url, options = {}) => (
    options.method === 'PATCH'
      ? response({ ...escalationLog, status: 'Resolved', escalation_resolved: true })
      : response([escalationLog])
  ));
  sessionStorage.setItem('okoa_access_token', 'test-token');
});

afterEach(() => {
  global.fetch.mockRestore();
  sessionStorage.clear();
});

test('GM call logs expose call review, escalation brief, and confirmed resolution actions', async () => {
  const { container, root } = await mount({ role: 'manager', department: 'All' });

  expect(container.textContent).toContain('Executive case review');
  expect(container.textContent).toContain('1 open escalation');
  expect(container.querySelector('th:last-child').textContent).toBe('GM actions');
  expect(container.querySelector('tbody tr td:first-child a')).toBeNull();
  expect(container.querySelector('tbody tr td:nth-child(2) a')).toBeNull();
  expect(container.querySelector('a[aria-label="View call OF-2026-000014"]')).not.toBeNull();
  expect(container.querySelector('a[aria-label="View customer profile for Amina Wanjiku"]')).not.toBeNull();
  expect(container.querySelector('a[aria-label="Review escalation OF-2026-000014"]')).not.toBeNull();

  const resolveButton = container.querySelector('button[aria-label="Resolve escalation for OF-2026-000014"]');
  expect(resolveButton).not.toBeNull();
  await act(async () => { resolveButton.click(); });
  expect(container.textContent).toContain('Confirm resolving this escalation?');

  const confirmButton = [...container.querySelectorAll('button')].find(
    (button) => button.textContent.includes('Confirm resolve'),
  );
  await act(async () => {
    confirmButton.click();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

  expect(global.fetch.mock.calls.some(
    ([url, options]) => url.endsWith('/api/calls/14/resolve-escalation') && options.method === 'PATCH',
  )).toBe(true);
  expect(container.textContent).toContain('was marked resolved.');
  expect(container.textContent).toContain('Resolved');

  await act(async () => root.unmount());
  container.remove();
});

test('Customer Care reviews personalized SMS, sends to opted-in clients, and shows delivery status', async () => {
  const customer = {
    id: 44,
    name: 'Amina Wanjiku',
    phone_number: '+254711223344',
    messaging_consent: true,
    interaction_count: 2,
    created_at: '2026-10-23T08:00:00Z',
  };
  const pendingCampaign = {
    id: 81,
    name: 'Customer Care SMS',
    status: 'QUEUED',
    recipient_count: 1,
    sent_count: 0,
    failed_count: 0,
    recipients: [{
      id: 111,
      customer_id: customer.id,
      name: customer.name,
      phone: '254711223344',
      message: 'Hello Amina Wanjiku, thank you for being an Okoa Float client. For help, contact Customer Care (24/7): +254 703 777 555 | info@okoafloat.com | www.okoafloat.com.',
      status: 'QUEUED',
    }],
  };
  global.fetch.mockImplementation(async (url, options = {}) => {
    const requestUrl = String(url);
    if (requestUrl.includes('/sms-preview')) {
      const messageTemplate = JSON.parse(options.body).message_template;
      return response({
        recipient_count: 1,
        skipped_count: 0,
        previews: [{
          customer_id: customer.id,
          name: customer.name,
          phone: '254711223344',
          message: messageTemplate.replace('{{customer_name}}', customer.name),
        }],
        skipped: [],
      });
    }
    if (requestUrl.includes('/sms-campaigns') && options.method === 'POST') {
      return response(pendingCampaign);
    }
    if (requestUrl.includes('/sms-campaigns/81')) {
      return response({
        ...pendingCampaign,
        status: 'COMPLETED',
        sent_count: 1,
        recipients: [{ ...pendingCampaign.recipients[0], status: 'SENT' }],
      });
    }
    if (requestUrl.includes('/sms-consent')) {
      return response({ ...customer, messaging_consent: false });
    }
    if (requestUrl.includes('/customers?')) {
      return response([customer]);
    }
    return response([]);
  });

  const { container, root } = await mountCustomerDirectory();
  const selectCustomer = container.querySelector('input[aria-label="Select Amina Wanjiku for SMS"]');
  expect(selectCustomer.disabled).toBe(false);
  const reviewAndSend = [...container.querySelectorAll('button')]
    .find((button) => button.textContent.includes('Send message'));
  expect(reviewAndSend.disabled).toBe(true);
  await act(async () => selectCustomer.click());
  expect(reviewAndSend.disabled).toBe(false);
  await act(async () => reviewAndSend.click());
  expect(container.textContent).toContain('Review and send SMS');

  const messageField = container.querySelector('textarea[aria-label="Customer Care SMS message"]');
  expect(messageField.value).toContain('+254 703 777 555');
  expect(messageField.value).toContain('info@okoafloat.com');
  expect(messageField.value).toContain('www.okoafloat.com');

  const reviewButton = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Review messages');
  expect(reviewButton).toBeTruthy();
  expect(container.textContent).not.toContain('Send SMS to 1 clients');
  await act(async () => reviewButton.click());
  const previewRequest = global.fetch.mock.calls.find(([url]) => String(url).includes('/sms-preview'));
  expect(JSON.parse(previewRequest[1].body).message_template).toContain('+254 703 777 555');
  expect(container.textContent).toContain(pendingCampaign.recipients[0].message);
  const sendButton = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Send SMS to 1 clients');
  expect(sendButton.disabled).toBe(false);
  await act(async () => sendButton.click());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  expect(container.textContent).toContain('COMPLETED');
  expect(container.textContent).toContain('SENT');

  await act(async () => root.unmount());
  container.remove();
});

test('Customer Care can create a customer profile without inferring SMS consent', async () => {
  const createdCustomer = {
    id: 51,
    name: 'Grace Njeri',
    phone_number: '+254700123456',
    messaging_consent: false,
    customer_status: 'Active',
  };
  global.fetch.mockImplementation(async (url, options = {}) => {
    if (String(url).includes('/api/customer-care/customers') && options.method === 'POST') {
      return response(createdCustomer);
    }
    if (String(url).includes('/api/customer-care/customers?')) {
      return response([createdCustomer]);
    }
    return response([]);
  });

  const { container, root } = await mountCustomerDirectory();
  await act(async () => {
    [...container.querySelectorAll('button')].find((button) => button.textContent === 'Add customer').click();
  });
  const field = (labelText) => [...container.querySelectorAll('.care-customer-editor label')]
    .find((label) => label.textContent.includes(labelText)).querySelector('input');
  await fill(field('Full name'), createdCustomer.name);
  await fill(field('Phone number'), createdCustomer.phone_number);
  await act(async () => {
    [...container.querySelectorAll('.care-customer-editor button')]
      .find((button) => button.textContent === 'Create customer').click();
    await new Promise((resolve) => setTimeout(resolve, 25));
  });

  const createRequest = global.fetch.mock.calls.find(
    ([url, options]) => String(url).includes('/api/customer-care/customers') && options.method === 'POST',
  );
  expect(createRequest).toBeTruthy();
  expect(JSON.parse(createRequest[1].body)).not.toHaveProperty('messaging_consent');
  expect(container.textContent).toContain('Customer profile created.');
  expect(container.textContent).toContain(createdCustomer.name);

  await act(async () => root.unmount());
  container.remove();
});

test('Customer directory row actions and archive recovery are available', async () => {
  const customer = {
    id: 61,
    name: 'Lilian Wanjiru',
    phone_number: '+254700987654',
    messaging_consent: true,
    customer_status: 'Active',
    is_deleted: false,
  };
  let archived = false;
  let exists = true;
  global.fetch.mockImplementation(async (url, options = {}) => {
    const requestUrl = String(url);
    if (requestUrl.includes('/customers/bulk')) {
      const { action } = JSON.parse(options.body);
      if (action === 'archive') archived = true;
      if (action === 'restore') archived = false;
      if (action === 'permanent_delete') exists = false;
      return response({ updated: 1 });
    }
    if (requestUrl.includes('/customers?')) {
      const isArchivedView = new URL(requestUrl, 'http://localhost').searchParams.get('archived') === 'true';
      return response(exists && isArchivedView === archived ? [{ ...customer, is_deleted: archived }] : []);
    }
    return response([]);
  });
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);

  const { container, root } = await mountCustomerDirectory();
  expect(container.querySelector('.care-row-actions button[aria-label="Edit Lilian Wanjiru"]').textContent).toBe('Edit');
  expect(container.querySelector('.care-row-actions a[aria-label="View Lilian Wanjiru"]').textContent).toBe('View');
  expect(container.querySelector('.care-row-actions button[aria-label="Send message to Lilian Wanjiru"]').textContent).toBe('Message');
  expect(container.querySelector('.care-row-actions button[aria-label="Archive Lilian Wanjiru"]').textContent).toBe('Archive');
  expect(container.querySelector('.care-row-actions button[aria-label="Delete Lilian Wanjiru permanently"]').textContent).toBe('Delete');
  expect(container.querySelector('a[aria-label="View Lilian Wanjiru"]').getAttribute('href'))
    .toBe('/dashboard/customer-care/customers/61');

  await act(async () => container.querySelector('.care-row-actions button[aria-label="Edit Lilian Wanjiru"]').click());
  expect(container.textContent).toContain('Edit customer');
  await act(async () => [...container.querySelectorAll('.care-customer-editor button')]
    .find((button) => button.textContent === 'Close').click());

  await act(async () => [...container.querySelectorAll('.care-row-actions button')]
    .find((button) => button.getAttribute('aria-label') === 'Send message to Lilian Wanjiru').click());
  expect(container.textContent).toContain('Review and send SMS');
  await act(async () => [...container.querySelectorAll('[role="dialog"] button')]
    .find((button) => button.textContent === 'Close').click());

  await act(async () => [...container.querySelectorAll('.care-bulk-actions button')]
    .find((button) => button.textContent.includes('Archive selected')).click());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  const archiveRequest = global.fetch.mock.calls.find(
    ([url, options]) => String(url).includes('/customers/bulk') && JSON.parse(options.body).action === 'archive',
  );
  expect(archiveRequest).toBeTruthy();

  const profilesFilter = [...container.querySelectorAll('.care-filter')]
    .find((label) => label.textContent.includes('Profiles')).querySelector('select');
  await fill(profilesFilter, 'true');
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  expect(container.querySelector('button[aria-label="Restore Lilian Wanjiru"]')).not.toBeNull();

  await act(async () => [...container.querySelectorAll('.care-row-actions button')]
    .find((button) => button.getAttribute('aria-label') === 'Restore Lilian Wanjiru').click());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  const restoreRequest = global.fetch.mock.calls.find(
    ([url, options]) => String(url).includes('/customers/bulk') && JSON.parse(options.body).action === 'restore',
  );
  expect(restoreRequest).toBeTruthy();

  await fill(profilesFilter, 'false');
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  await act(async () => container.querySelector('input[aria-label="Select Lilian Wanjiru for SMS"]').click());
  const deleteButton = [...container.querySelectorAll('.care-bulk-actions button')]
    .find((button) => button.textContent.includes('Delete permanently'));
  expect(deleteButton).toBeTruthy();
  await act(async () => deleteButton.click());
  const permanentDeleteRequest = global.fetch.mock.calls.find(
    ([url, options]) => String(url).includes('/customers/bulk') && JSON.parse(options.body).action === 'permanent_delete',
  );
  expect(permanentDeleteRequest).toBeTruthy();

  confirm.mockRestore();
  await act(async () => root.unmount());
  container.remove();
});

test('Customer Care saved segments can preview recipients and start an SMS review', async () => {
  const customer = {
    id: 45,
    name: 'Brian Otieno',
    phone_number: '+254722334455',
    messaging_consent: true,
    customer_status: 'Active',
  };
  global.fetch.mockImplementation(async (url) => {
    const requestUrl = String(url);
    if (requestUrl.endsWith('/segments')) {
      return response([{
        id: 9,
        name: 'Consented customers',
        description: 'Customers eligible for SMS',
        rules: { messaging_consent: true, customer_status: 'Active' },
        recipient_count: 1,
      }]);
    }
    if (requestUrl.endsWith('/segments/9/recipients')) return response([customer]);
    if (requestUrl.includes('/customers?')) return response([customer]);
    return response([]);
  });

  const { container, root } = await mountCustomerDirectory();
  const segmentTab = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Saved segments');
  await act(async () => segmentTab.click());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  expect(container.textContent).toContain('Consented customers');

  const previewButton = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Preview');
  await act(async () => previewButton.click());
  expect(container.textContent).toContain('Brian Otieno');
  const startReview = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Review SMS for this segment');
  await act(async () => startReview.click());
  expect(container.textContent).toContain('Review and send SMS');
  expect(container.querySelector('textarea[aria-label="Customer Care SMS message"]')).not.toBeNull();

  await act(async () => root.unmount());
  container.remove();
});

test('non-GM call logs do not show executive resolution actions', async () => {
  const { container, root } = await mount({ role: 'employee', department: 'Customer Care' });

  expect(container.textContent).not.toContain('Executive case review');
  expect(container.textContent).not.toContain('Decision brief');
  expect(container.querySelector('button[aria-label="Resolve escalation for OF-2026-000014"]')).toBeNull();
  expect(container.querySelector('.care-gm-log-actions')).toBeNull();
  expect(container.querySelector('tbody tr td:first-child a')).not.toBeNull();
  expect(container.querySelector('tbody tr td:nth-child(2) a')).not.toBeNull();

  await act(async () => root.unmount());
  container.remove();
});

test('caller ready to register offers the Sales new-client registration workflow', async () => {
  const { container, root } = await mountNewCallLog();
  const concernSelect = [...container.querySelectorAll('select')]
    .find((select) => [...select.options].some((option) => option.value === 'CALLER_READY_TO_REGISTER'));

  expect(concernSelect).not.toBeNull();
  expect([...concernSelect.options].find((option) => option.value === 'CALLER_READY_TO_REGISTER').textContent)
    .toBe('Caller ready to register');
  await act(async () => Simulate.change(concernSelect, { target: { value: 'CALLER_READY_TO_REGISTER' } }));
  await act(async () => Simulate.change(concernSelect, { target: { value: 'CALLER_READY_TO_REGISTER' } }));
  expect(container.querySelector('.sales-report-section h2').textContent).toBe('Register A Client');
  expect(container.textContent).not.toContain('SALES REPORT');
  expect(container.textContent).not.toContain('Add one client record at a time.');
  expect(container.textContent).toContain('Status: ready to register');
  expect(container.textContent).not.toContain('This caller is ready to register.');
  expect([...container.querySelectorAll('button')].some((button) => button.textContent === 'Add new client')).toBe(false);
  expect(container.querySelector('textarea[placeholder="What did the customer call about? What was discussed or agreed?"]')).toBeNull();
  expect([...container.querySelectorAll('button')].some((button) => button.textContent === 'Save call log')).toBe(false);
  const clientCategory = [...container.querySelectorAll('select')]
    .find((select) => [...select.options].some((option) => option.value === 'mpesa_sub_agent'));
  await act(async () => Simulate.change(clientCategory, { target: { value: 'mpesa_sub_agent' } }));
  expect(container.querySelector('[name="registration_date"]')).not.toBeNull();
  expect(container.querySelectorAll('.sales-documents button')).toHaveLength(6);

  await act(async () => root.unmount());
  container.remove();
});

test('removed registration and repayment concerns are not selectable', async () => {
  const { container, root } = await mountNewCallLog();
  const concernSelect = [...container.querySelectorAll('select')]
    .find((select) => [...select.options].some((option) => option.value === 'INFORMATION_INQUIRY'));
  const options = [...concernSelect.options];

  expect(options.map((option) => option.value)).not.toEqual(
    expect.arrayContaining(['REGISTRATION_HOW', 'REPAYMENT_HOW']),
  );
  expect(options.map((option) => option.textContent)).not.toEqual(
    expect.arrayContaining(['How do I register?', 'How do I repay Okoa Float?']),
  );

  await act(async () => root.unmount());
  container.remove();
});

test('call summary and save controls appear only after client registration completes', async () => {
  global.fetch.mockImplementation(async (_url, options = {}) => (
    options.method === 'POST'
      ? response({ id: 42, outcome: 'ready_to_register', registration_status: 'INCOMPLETE' })
      : response([escalationLog])
  ));
  const { container, root } = await mountNewCallLog();
  const concernSelect = [...container.querySelectorAll('select')]
    .find((select) => [...select.options].some((option) => option.value === 'CALLER_READY_TO_REGISTER'));

  await act(async () => Simulate.change(concernSelect, { target: { value: 'CALLER_READY_TO_REGISTER' } }));
  const categorySelect = [...container.querySelectorAll('select')]
    .find((select) => [...select.options].some((option) => option.value === 'mpesa_agent_dealer'));
  await fill(categorySelect, 'mpesa_agent_dealer');
  await fill(container.querySelector('[name="agent_name"]'), 'Agent One');
  await fill(container.querySelector('[name="agent_number"]'), 'AG-1');
  await fill(container.querySelector('[name="store_number"]'), 'STORE-1');
  await fill(container.querySelector('[name="business_location"]'), 'Nairobi');
  await fill(container.querySelector('[name="registration_date"]'), '2026-10-26');
  await fill(container.querySelector('.sales-witness label:nth-of-type(1) input'), 'Witness');
  await fill(container.querySelector('.sales-witness label:nth-of-type(2) input'), 'ID-1');
  await fill(container.querySelector('.sales-witness label:nth-of-type(3) input'), '0712345678');

  await act(async () => Simulate.submit(container.querySelector('.sales-report-form')));
  await act(async () => {
    [...container.querySelectorAll('.sales-review-summary button')]
      .find((button) => button.textContent === 'Submit').click();
  });

  expect(container.querySelector('.sales-report-section')).toBeNull();
  expect(container.querySelector('textarea[placeholder="What did the customer call about? What was discussed or agreed?"]')).not.toBeNull();
  expect([...container.querySelectorAll('button')].some((button) => button.textContent === 'Save call log')).toBe(true);
  expect(container.textContent).toContain('Client registration submitted. Complete and save the Customer Care call log below.');
  await act(async () => root.unmount());
  container.remove();
});
