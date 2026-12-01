import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import App from './App';

jest.mock('./components/AuthenticatedRoutes', () => ({
  __esModule: true,
  default: () => require('react').createElement('div', null, 'Authenticated workspace'),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const originalFetch = global.fetch;
let mountedRoot;

const jsonResponse = (payload) => ({
  ok: true,
  text: async () => JSON.stringify(payload),
});

afterEach(() => {
  if (mountedRoot) {
    act(() => mountedRoot.unmount());
    mountedRoot = null;
  }
  global.fetch = originalFetch;
  window.sessionStorage.clear();
  document.body.innerHTML = '';
  window.history.replaceState(window.history.state, '', '/');
});

test('waits for the profile and sends a team leader to the dashboard after OTP login', async () => {
  window.sessionStorage.clear();
  window.history.replaceState(window.history.state, '', '/dashboard/sales/telesales');
  let resolveProfile;
  global.fetch = jest.fn((url) => {
    if (url.endsWith('/api/auth/login')) return Promise.resolve(jsonResponse({ sms_sent: true }));
    if (url.endsWith('/api/auth/verify-otp')) {
      return Promise.resolve(jsonResponse({
        access_token: 'access-token',
        refresh_token: 'refresh-token',
        user: { id: 17, role: 'employee' },
      }));
    }
    if (url.endsWith('/api/auth/me')) {
      return new Promise((resolve) => {
        resolveProfile = resolve;
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mountedRoot = root;

  await act(async () => root.render(<App />));
  await act(async () => {
    Simulate.change(container.querySelector('.login-phone-group input'), {
      target: { value: '0712345678' },
    });
  });
  await act(async () => {
    Simulate.change(container.querySelector('input[type="password"]'), {
      target: { value: 'password123' },
    });
  });
  await act(async () => {
    Simulate.click(Array.from(container.querySelectorAll('button'))
      .find((button) => button.textContent === 'Sign in'));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  expect(container.textContent).toContain('Verify your identity');

  await act(async () => {
    Simulate.change(container.querySelector('.otp-input'), {
      target: { value: '123456' },
    });
  });
  await act(async () => {
    Simulate.click(Array.from(container.querySelectorAll('button'))
      .find((button) => button.textContent === 'Verify code'));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringMatching(/\/api\/auth\/me$/),
    expect.objectContaining({ cache: 'no-store' }),
  );
  expect(container.textContent).toContain('Restoring your secure session');
  expect(container.textContent).not.toContain('Authenticated workspace');

  await act(async () => {
    resolveProfile(jsonResponse({
      user: {
        id: 17,
        role: 'employee',
        active_assignment: {
          organizational_role: 'team_leader',
          department_name: 'Sales & Marketing',
        },
      },
    }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  expect(container.textContent).toContain('Authenticated workspace');
  expect(window.location.pathname).toBe('/dashboard');
  await act(async () => root.unmount());
  mountedRoot = null;
  container.remove();
});
