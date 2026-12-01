import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import InternalMemoPage from './InternalMemoPage';
import { internalMemoApi } from '../services/internalMemoApi';
import { organizationApi } from '../services/organizationApi';

jest.mock('../services/internalMemoApi', () => ({
  internalMemoApi: {
    getOptions: jest.fn(),
    getMemos: jest.fn(),
    sendMemo: jest.fn(),
    markRead: jest.fn(),
  },
}));

jest.mock('../services/organizationApi', () => ({
  organizationApi: {
    updateUserProfile: jest.fn(),
  },
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mountPage = async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<InternalMemoPage />));
  await act(async () => { await Promise.resolve(); });
  return { container, root };
};

const setValue = (element, value) => {
  const prototype = element instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
};

beforeEach(() => {
  internalMemoApi.getOptions.mockResolvedValue({
    can_send: true,
    role: 'general_manager',
    departments: [{ id: 1, name: 'Sales & Marketing' }],
    heads: [],
    employees: [{
      id: 7,
      employee_id: 'EMP-007',
      name: 'Sales Lead',
      department: 'Sales & Marketing',
      position: 'Department Manager',
      email: 'sales@example.test',
      phone: '+254700000007',
      status: 'Active',
      can_edit: true,
    }],
    recipients: [],
  });
  internalMemoApi.getMemos.mockResolvedValue([]);
});

afterEach(() => {
  jest.clearAllMocks();
  document.body.innerHTML = '';
});

test('a General Manager can select an employee from the organization-wide table', async () => {
  internalMemoApi.sendMemo.mockResolvedValue({
    message: 'Memo sent to 3 recipient(s).',
  });
  const { container, root } = await mountPage();

  await act(async () => {
    [...container.querySelectorAll('button')]
      .find((button) => button.textContent.includes('New memo'))
      .click();
  });
  const subject = container.querySelector('.memo-field input');
  const body = container.querySelector('.memo-field textarea');
  await act(async () => {
    setValue(subject, 'Department update');
    setValue(body, 'Please review this update.');
    container.querySelector('input[aria-label="Select Sales Lead"]').click();
  });
  await act(async () => {
    container.querySelector('form').dispatchEvent(new Event('submit', {
      bubbles: true,
      cancelable: true,
    }));
    await Promise.resolve();
  });

  expect(internalMemoApi.sendMemo).toHaveBeenCalledWith(expect.objectContaining({
    subject: 'Department update',
    body: 'Please review this update.',
    audiences: ['selected_employees'],
    employee_ids: [7],
  }));
  expect(container.querySelector('.memo-alert.success').textContent)
    .toContain('Message sent successfully.');
  await act(async () => root.unmount());
});

test('a Department Manager can select all employees listed in the assigned department', async () => {
  internalMemoApi.getOptions.mockResolvedValue({
    can_send: true,
    role: 'department_manager',
    scope_department: 'Sales & Marketing',
    departments: [{ id: 1, name: 'Sales & Marketing' }],
    recipients: [
      { id: 11, employee_id: 'EMP-011', name: 'Sales Rep One', department: 'Sales & Marketing' },
      { id: 12, employee_id: 'EMP-012', name: 'Sales Rep Two', department: 'Sales & Marketing' },
    ],
  });
  internalMemoApi.sendMemo.mockResolvedValue({ message: 'Memo sent to 2 recipient(s).' });
  const { container, root } = await mountPage();
  const tabNames = [...container.querySelectorAll('.memo-tabs button')]
    .map((button) => button.textContent.trim());
  expect(tabNames.some((name) => name.includes('Inbox'))).toBe(true);
  expect(tabNames.some((name) => name.includes('Sent'))).toBe(true);
  expect(tabNames.some((name) => name.includes('New memo'))).toBe(true);
  await act(async () => {
    [...container.querySelectorAll('button')]
      .find((button) => button.textContent.includes('New memo'))
      .click();
  });
  await act(async () => {
    setValue(container.querySelector('.memo-field input'), 'Department update');
    setValue(container.querySelector('.memo-field textarea'), 'Please read this.');
    container.querySelector('input[aria-label="Select all visible employees"]').click();
  });
  await act(async () => {
    container.querySelector('form').dispatchEvent(new Event('submit', {
      bubbles: true,
      cancelable: true,
    }));
    await Promise.resolve();
  });

  expect(internalMemoApi.sendMemo).toHaveBeenCalledWith(expect.objectContaining({
    audience: 'selected_recipients',
    recipient_ids: [11, 12],
  }));
  await act(async () => root.unmount());
});

test('a Team Leader has inbox, sent, and compose sections', async () => {
  internalMemoApi.getOptions.mockResolvedValue({
    can_send: true,
    role: 'team_leader',
    scope_department: 'Sales & Marketing',
    departments: [{ id: 1, name: 'Sales & Marketing' }],
    recipients: [],
  });
  const { container, root } = await mountPage();
  const tabNames = [...container.querySelectorAll('.memo-tabs button')]
    .map((button) => button.textContent.trim());

  expect(tabNames.some((name) => name.includes('Inbox'))).toBe(true);
  expect(tabNames.some((name) => name.includes('Sent'))).toBe(true);
  expect(tabNames.some((name) => name.includes('New memo'))).toBe(true);
  await act(async () => root.unmount());
});

test('a failed send displays a red failure status and preserves the draft', async () => {
  internalMemoApi.sendMemo.mockRejectedValue(new Error('The service is unavailable.'));
  const { container, root } = await mountPage();
  await act(async () => {
    [...container.querySelectorAll('button')]
      .find((button) => button.textContent.includes('New memo'))
      .click();
  });
  const subject = container.querySelector('.memo-field input');
  const body = container.querySelector('.memo-field textarea');
  await act(async () => {
    setValue(subject, 'Department update');
    setValue(body, 'Please review this update.');
    container.querySelector('input[aria-label="Select Sales Lead"]').click();
  });
  await act(async () => {
    container.querySelector('form').dispatchEvent(new Event('submit', {
      bubbles: true,
      cancelable: true,
    }));
    await Promise.resolve();
  });

  expect(container.querySelector('.memo-alert.error').textContent)
    .toContain('Message failed. The service is unavailable.');
  expect(container.querySelector('.memo-field input').value).toBe('Department update');
  expect(container.querySelector('.memo-field textarea').value).toBe('Please review this update.');
  await act(async () => root.unmount());
});

test('a General Manager can view, message, and edit employees from the directory', async () => {
  organizationApi.updateUserProfile.mockResolvedValue({});
  const { container, root } = await mountPage();
  await act(async () => {
    [...container.querySelectorAll('button')]
      .find((button) => button.textContent.includes('New memo'))
      .click();
  });
  await act(async () => {
    [...container.querySelectorAll('.memo-row-actions button')]
      .find((button) => button.textContent === 'View')
      .click();
  });
  expect(container.textContent).toContain('sales@example.test');
  expect([...container.querySelectorAll('.memo-row-actions button')]
    .find((button) => button.textContent === 'Delete').disabled).toBe(true);
  await act(async () => {
    container.querySelector('.memo-modal-close').click();
  });

  await act(async () => {
    [...container.querySelectorAll('.memo-row-actions button')]
      .find((button) => button.textContent === 'Send message')
      .click();
  });
  expect(container.querySelector('input[aria-label="Select Sales Lead"]').checked).toBe(true);

  await act(async () => {
    [...container.querySelectorAll('.memo-row-actions button')]
      .find((button) => button.textContent === 'Edit')
      .click();
  });
  const nameInput = container.querySelector('.memo-employee-edit-form input');
  await act(async () => {
    setValue(nameInput, 'Updated Sales Lead');
    container.querySelector('.memo-modal-save').click();
    await Promise.resolve();
  });

  expect(organizationApi.updateUserProfile).toHaveBeenCalledWith(7, {
    full_name: 'Updated Sales Lead',
    official_email: 'sales@example.test',
    phone_number: '+254700000007',
    job_position_title: 'Department Manager',
  });
  expect(container.textContent).toContain('Updated Sales Lead’s details were updated.');
  await act(async () => root.unmount());
});

test('employees can read their inbox but cannot access compose controls', async () => {
  internalMemoApi.getOptions.mockResolvedValue({ can_send: false, role: null });
  internalMemoApi.getMemos.mockResolvedValue([{
    id: 12,
    subject: 'Team update',
    body: 'Please review your schedule.',
    created_at: '2026-03-01T10:00:00',
    sender: { name: 'Department Manager' },
  }]);
  const { container, root } = await mountPage();

  expect(container.textContent).toContain('Team update');
  expect([...container.querySelectorAll('.memo-tabs button')]
    .some((button) => button.textContent.includes('Inbox'))).toBe(true);
  expect([...container.querySelectorAll('.memo-tabs button')]
    .some((button) => button.textContent.includes('Sent'))).toBe(false);
  expect([...container.querySelectorAll('button')]
    .some((button) => button.textContent.includes('New memo'))).toBe(false);
  expect(container.textContent).not.toContain('Compose a memo');
  expect(internalMemoApi.getMemos).toHaveBeenCalledTimes(1);
  expect(internalMemoApi.getMemos).toHaveBeenCalledWith('inbox');
  await act(async () => root.unmount());
});

test('authorized senders retain compose access when the memo history endpoint fails', async () => {
  internalMemoApi.getMemos.mockRejectedValue(new Error('The internal memo service returned HTTP 500.'));
  const { container, root } = await mountPage();

  expect(container.textContent).toContain('The internal memo service returned HTTP 500.');
  expect([...container.querySelectorAll('button')]
    .some((button) => button.textContent.includes('New memo'))).toBe(true);
  await act(async () => root.unmount());
});
