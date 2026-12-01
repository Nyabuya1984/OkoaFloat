import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import LeaveApplicationWizard from './LeaveApplicationWizard';
import { createLeaveRequest, getHandoverUsers } from '../services/leaveApi';

jest.mock('../services/leaveApi', () => ({
  createLeaveRequest: jest.fn(),
  getHandoverUsers: jest.fn().mockResolvedValue({ data: [] }),
}));
jest.mock('../services/authStorage', () => ({
  getAuthToken: () => 'test-token',
}));
jest.mock('./HandoverReportForm', () => ({
  __esModule: true,
  default: () => null,
  emptyReport: () => ({}),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const renderWizard = async (currentUser, onSubmitted) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(
    <LeaveApplicationWizard
      currentUser={currentUser}
      leaveTypes={[{ id: 1, code: 'ANNUAL', name: 'Annual Leave' }]}
      colleagues={[]}
      onSubmitted={onSubmitted}
      onClose={jest.fn()}
    />,
  ));
  return { container, root };
};

afterEach(() => {
  jest.clearAllMocks();
  window.sessionStorage.clear();
  document.body.innerHTML = '';
});

test('read-only account access explains why leave cannot be submitted', async () => {
  const { container, root } = await renderWizard({
    name: 'Immaculate Favour',
    acting_as: { id: 42, name: 'System Administrator' },
  });

  expect(container.textContent).toContain('Leave application unavailable');
  expect(container.textContent).toContain('Leave requests cannot be submitted during read-only account access.');
  expect(container.querySelector('form')).toBeNull();

  await act(async () => root.unmount());
});

test('regular users continue to receive the leave application form', async () => {
  const { container, root } = await renderWizard({ name: 'Employee' });

  expect(container.querySelector('form')).not.toBeNull();
  expect(container.querySelector('button[type="button"]')?.textContent).not.toContain('Return to System Administrator');

  await act(async () => root.unmount());
});

test('successful submission notifies its parent and shows the success state', async () => {
  createLeaveRequest.mockResolvedValue({ data: { id: 123 } });
  getHandoverUsers.mockResolvedValue({ data: [] });
  const onSubmitted = jest.fn();
  const { container, root } = await renderWizard({ name: 'Employee' }, onSubmitted);

  const setValue = async (element, value) => {
    const prototype = element instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set;
    await act(async () => {
      setter.call(element, value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };

  await setValue(container.querySelector('select'), '1');
  await setValue(container.querySelector('input[type="date"]'), '2026-11-23');
  await setValue(container.querySelectorAll('input[type="date"]')[1], '2026-11-23');
  await setValue(container.querySelector('textarea'), 'Annual leave');
  await act(async () => container.querySelector('input[type="checkbox"]').click());
  await act(async () => {
    [...container.querySelectorAll('button')].find((button) => button.textContent === 'Next').click();
  });
  await act(async () => {
    [...container.querySelectorAll('button')].find((button) => button.textContent === 'Next').click();
  });
  await act(async () => {
    [...container.querySelectorAll('button')].find((button) => button.textContent === 'Submit Leave Request').click();
  });

  expect(createLeaveRequest).toHaveBeenCalledTimes(1);
  expect(onSubmitted).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain('Your leave request has been submitted successfully.');

  await act(async () => root.unmount());
});