import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import apiClient from '../services/debtCollectionApi';
import { apiUrl } from '../services/apiConfig';
import DebtReminderComposer from './DebtReminderComposer';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('../services/debtCollectionApi', () => ({
  __esModule: true,
  default: { request: jest.fn() },
}));

const loans = [
  { id: 21, agent_name: 'Amina Customer', business_name: 'Shop 1', loan_balance: '20000.00' },
  { id: 22, agent_name: 'Brian Customer', business_name: 'Shop 2', loan_balance: '17000.00' },
];

test('previews distinct balances and confirms a scheduled reminder campaign', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const onSent = jest.fn();
  apiClient.request.mockReset().mockImplementation(({ url, method }) => {
    if (url === apiUrl('/api/debt-collection/reminder-templates')) {
      return Promise.resolve({ data: { data: [] } });
    }
    if (url.startsWith(apiUrl('/api/debt-collection/reminder-campaigns?'))) {
      return Promise.resolve({ data: { data: [] } });
    }
    if (url === apiUrl('/api/debt-collection/reminder-preview') && method === 'POST') {
      return Promise.resolve({ data: { data: {
        eligible_count: 2,
        skipped_count: 0,
        previews: [
          { loan_id: 21, name: 'Amina Customer', business_name: 'Shop 1', phone: '254712345678', outstanding_balance: '20000.00', message: 'Pay Ksh 20,000.00.' },
          { loan_id: 22, name: 'Brian Customer', business_name: 'Shop 2', phone: '254700000002', outstanding_balance: '17000.00', message: 'Pay Ksh 17,000.00.' },
        ],
      } } });
    }
    if (url === apiUrl('/api/debt-collection/reminder-campaigns') && method === 'POST') {
      return Promise.resolve({ data: { data: {
        id: 31,
        status: 'SCHEDULED',
        scheduled_at: '2027-01-02T06:30:00',
      } } });
    }
    return Promise.resolve({ data: { data: [] } });
  });

  await act(async () => {
    root.render(
      <DebtReminderComposer
        loanIds={[21, 22]}
        loans={loans}
        onClose={() => {}}
        onSent={onSent}
      />,
    );
    await Promise.resolve();
  });

  const message = container.querySelector('textarea[aria-label="Reminder message"]');
  await act(async () => {
    Simulate.change(message, { target: { value: 'Pay Ksh {{outstanding_balance}}.' } });
  });
  const scheduleToggle = container.querySelector('input[type="checkbox"]');
  await act(async () => {
    Simulate.change(scheduleToggle, { target: { checked: true } });
  });
  const scheduledAt = container.querySelector('input[type="datetime-local"]');
  await act(async () => {
    Simulate.change(scheduledAt, { target: { value: '2027-01-02T09:30' } });
  });
  const previewButton = Array.from(container.querySelectorAll('button'))
    .find((button) => button.textContent.includes('Preview personalized messages'));
  await act(async () => previewButton.click());

  expect(container.textContent).toContain('Pay Ksh 20,000.00.');
  expect(container.textContent).toContain('Pay Ksh 17,000.00.');
  const confirmButton = Array.from(container.querySelectorAll('button'))
    .find((button) => button.textContent.includes('Schedule 2 reminders'));
  await act(async () => confirmButton.click());

  expect(apiClient.request).toHaveBeenCalledWith(expect.objectContaining({
    url: apiUrl('/api/debt-collection/reminder-campaigns'),
    method: 'POST',
    data: expect.objectContaining({
      loan_ids: [21, 22],
      scheduled_at: '2027-01-02T09:30',
      message_template: 'Pay Ksh {{outstanding_balance}}.',
    }),
  }));
  expect(onSent).toHaveBeenCalledWith(expect.objectContaining({ status: 'SCHEDULED' }));
  await act(async () => root.unmount());
  container.remove();
});
