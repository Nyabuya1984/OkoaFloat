import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import MFloatModule from './MFloatModule';

window.IS_REACT_ACT_ENVIRONMENT = true;
const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  document.body.innerHTML = '';
});

test('selected CRM customers can open a message campaign with their IDs prefilled', async () => {
  global.fetch = jest.fn((url) => Promise.resolve({
    ok: true,
    status: 200,
    text: async () => JSON.stringify((() => {
      const requestUrl = String(url);
      if (requestUrl.includes('/crm/customers/ids')) return { data: [52], total: 1 };
      if (requestUrl.includes('/crm/customers')) return {
        data: [{
          id: 52,
          customer_id: 'MF-52',
          full_name: 'Agent Customer',
          phone_number: '0712345678',
          customer_status: 'Active',
          messaging_consent: true,
        }],
        pagination: { page: 1, pages: 1, total: 1, per_page: 25 },
      };
      return { data: [], pagination: { page: 1, pages: 1, total: 0, per_page: 25 } };
    })()),
  }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => root.render(
    <MFloatModule currentUser={{ role: 'employee', mfloat_roles: ['desk_agent'] }} />,
  ));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

  expect(container.textContent).toContain('Agent Customer');
  const toolbarSendButton = [...container.querySelectorAll('.mfloat-table-tool-actions button')]
    .find((button) => button.textContent === 'Send message');
  expect(toolbarSendButton.disabled).toBe(true);

  const rowSendButton = [...container.querySelectorAll('.mfloat-crm-table .mfloat-row-actions button')]
    .find((button) => button.textContent === 'Send message');
  expect(rowSendButton).toBeDefined();
  await act(async () => Simulate.click(rowSendButton));
  expect(container.querySelector('input[placeholder="Comma-separated internal customer IDs"]').value).toBe('52');

  const crmTab = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Customer CRM');
  await act(async () => Simulate.click(crmTab));
  const customerCheckbox = container.querySelector('.mfloat-crm-table tbody input[type="checkbox"]');
  await act(async () => Simulate.change(customerCheckbox, { target: { checked: true } }));

  const selectedCustomersSendButton = [...container.querySelectorAll('.mfloat-table-tool-actions button')]
    .find((button) => button.textContent === 'Send message');
  expect(selectedCustomersSendButton.disabled).toBe(false);
  await act(async () => Simulate.click(selectedCustomersSendButton));

  expect(container.textContent).toContain('Create campaign');
  expect(container.querySelector('input[placeholder="Comma-separated internal customer IDs"]').value).toBe('52');

  await act(async () => root.unmount());
  container.remove();
});
