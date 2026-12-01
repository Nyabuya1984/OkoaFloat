import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { getLeaveOverview } from '../services/leaveApi';
import LeaveDashboard from './LeaveDashboard';

jest.mock('../services/leaveApi', () => ({
  getLeaveOverview: jest.fn(),
}));

jest.mock('./OrganizationPages', () => ({
  LocationSharingAdminPanel: () => null,
  LocationTrackingScheduleSettings: () => null,
}));

window.IS_REACT_ACT_ENVIRONMENT = true;
const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  document.body.innerHTML = '';
  jest.clearAllMocks();
});

test('System Administrator dashboard shows appointment reminder settings', async () => {
  getLeaveOverview.mockResolvedValue({ types: [], balances: [], requests: [] });
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      data: {
        default_send_time: '18:00',
        allow_representative_custom_reminders: true,
        notifications_enabled: true,
      },
    }),
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(
      <MemoryRouter>
        <Routes>
          <Route element={<Outlet context={{ dashboardFeatures: {}, setDashboardFeatures: jest.fn() }} />}>
            <Route
              path="/"
              element={<LeaveDashboard currentUser={{ role: 'system_admin', is_superuser: true }} />}
            />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  expect(container.querySelector('#sales-appointment-reminder-settings-title')?.textContent)
    .toBe('Appointment reminders');

  await act(async () => root.unmount());
  container.remove();
});
