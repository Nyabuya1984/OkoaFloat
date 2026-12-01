import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { RolePageRoute, ShellRoute } from './AuthenticatedRoutes';

jest.mock('./AppShell', () => ({
  children,
  isFieldAgent,
  liveLocationEnabled,
  onToggleLiveLocation,
}) => (
  <div data-testid="app-shell">
    {isFieldAgent && (
      <button type="button" onClick={onToggleLiveLocation}>
        {liveLocationEnabled ? 'Turn Off Live Location' : 'Turn On Live Location'}
      </button>
    )}
    {children}
  </div>
));
jest.mock('./OkoaOperationsPages', () => ({
  EscalationDetailPage: () => null,
  ConcernCategoryDetailPage: () => null,
  OkoaOperationsPage: () => <div>Executive operations overview</div>,
}));
jest.mock('./OrganizationPages', () => ({
  ActiveAssignmentGuard: ({ children }) => children,
  AgentLocationTracker: ({ isFieldAgent, enabled, userId }) => (
    isFieldAgent
      ? <div data-testid="agent-location-tracker" data-enabled={enabled}>{userId}</div>
      : null
  ),
  ClientRegistrationPage: () => <div>Client registration page</div>,
  DepartmentTransferPage: () => null,
  HistoricalReportsPage: () => null,
  LiveLocationDashboard: () => <div>Agent live tracking page</div>,
}));
jest.mock('../modules/sales-live-tracking/SalesLiveTrackingDashboard', () => (
  () => <div>Sales live tracking page</div>
));
jest.mock('../modules/sales-live-tracking/CombinedLiveTrackingDashboard', () => (
  () => <div>Combined live tracking page</div>
));
jest.mock('./CustomerCarePages', () => ({
  CallLogDetailPage: () => null,
  CustomerCarePage: () => <div>Department page loaded</div>,
  CustomerCareSettingsPage: () => null,
  CustomerProfilePage: () => null,
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  document.body.innerHTML = '';
});

test.each([
  [
    'Sales & Marketing field agents',
    {
      id: 21,
      role: 'employee',
      active_assignment: {
        organizational_role: 'field_agent',
        department_name: 'Sales & Marketing',
      },
    },
    '21',
  ],
  [
    'other department field agents',
    {
      id: 22,
      role: 'employee',
      active_assignment: {
        organizational_role: 'field_agent',
        department_name: 'Customer Care',
      },
    },
    null,
  ],
  [
    'Sales managers',
    {
      id: 23,
      role: 'employee',
      active_assignment: {
        organizational_role: 'department_manager',
        department_name: 'Sales & Marketing',
      },
    },
    null,
  ],
])('mounts automatic GPS tracking for %s only', async (_label, currentUser, expectedUserId) => {
  global.fetch = jest.fn(async (url) => {
    const requestUrl = String(url);
    const data = requestUrl.includes('/api/organization/assignment/me')
      ? currentUser.active_assignment
      : requestUrl.includes('/api/organization/department-pages/me')
        ? { pages: [] }
        : { features: {} };
    return {
      ok: true,
      status: 200,
      json: async () => ({ data }),
    };
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(
      <MemoryRouter>
        <Routes>
          <Route
            element={(
              <ShellRoute currentUser={currentUser}>
                <div>Employee dashboard</div>
              </ShellRoute>
            )}
          >
            <Route path="/" element={<div />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    await Promise.resolve();
    await Promise.resolve();
  });

  const tracker = container.querySelector('[data-testid="agent-location-tracker"]');
  if (expectedUserId) {
    expect(tracker?.textContent).toBe(expectedUserId);
    expect(tracker?.getAttribute('data-enabled')).toBe('true');
    const toggle = container.querySelector('button');
    expect(toggle?.textContent).toBe('Turn Off Live Location');
    await act(async () => toggle.click());
    expect(container.querySelector('[data-testid="agent-location-tracker"]')?.getAttribute('data-enabled')).toBe('false');
  } else {
    expect(tracker).toBeNull();
  }

  await act(async () => root.unmount());
  container.remove();
});

test('General Manager dashboard keeps the telesales workspace off the overview page', async () => {
  global.fetch = jest.fn((url) => Promise.resolve({
    ok: true,
    status: 200,
    json: async () => {
      const requestUrl = String(url);
      if (requestUrl.includes('/api/sales/leads/assignees')) return { data: [] };
      if (requestUrl.includes('/api/sales/leads/analytics')) return { data: { statuses: {}, employees: [] } };
      if (requestUrl.includes('/api/sales/leads')) return { data: [] };
      return { data: {} };
    },
  }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => root.render(
    <RolePageRoute
      page="dashboard"
      currentUser={{ role: 'manager', active_assignment: { organizational_role: 'general_manager', department_name: 'All' } }}
      roles={['manager']}
    />,
  ));

  expect(container.textContent).toContain('Executive operations overview');
  expect(container.querySelector('[aria-label="Telesales lead operations"]')).toBeNull();
  expect(container.textContent).not.toContain('Your daily calling queue');

  await act(async () => root.unmount());
});

test.each([
  ['General Manager', {
    role: 'manager',
    active_assignment: { organizational_role: 'general_manager', department_name: 'All' },
  }],
  ['Departmental Manager', {
    role: 'manager',
    active_assignment: { organizational_role: 'department_manager', department_name: 'Sales & Marketing' },
  }],
  ['Team Leader', {
    role: 'manager',
    active_assignment: { organizational_role: 'team_leader', department_name: 'Sales & Marketing' },
  }],
  ['System Administrator', { role: 'system_admin' }],
])('Telesales route opens manager controls for %s', async (_designation, currentUser) => {
  global.fetch = jest.fn((url) => Promise.resolve({
    ok: true,
    status: 200,
    json: async () => {
      const requestUrl = String(url);
      if (requestUrl.includes('/api/sales/leads/assignees')) return { data: [] };
      if (requestUrl.includes('/api/sales/leads/analytics')) return { data: { statuses: {}, employees: [] } };
      if (requestUrl.includes('/api/sales/leads')) return { data: [] };
      return { data: {} };
    },
  }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => root.render(
    <RolePageRoute
      page="telesales"
      currentUser={currentUser}
      roles={['manager', 'system_admin']}
    />,
  ));

  expect(container.querySelector('.sales-lead-workspace')).not.toBeNull();
  expect(container.textContent).toContain('Upload prospect list (CSV or Excel .xlsx)');
  expect(container.textContent).toContain('Representative performance');
  expect(container.querySelector('[aria-label="Share selected leads"]')).not.toBeNull();
  expect(container.textContent).toContain('Export management report Excel');
  expect(container.textContent).toContain('Export call history CSV');

  await act(async () => root.unmount());
});

test('Add Client route opens its dedicated registration page', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => root.render(
    <RolePageRoute
      page="client-registration"
      currentUser={{
        role: 'employee',
        department_pages: ['sales-reports'],
        active_assignment: { organizational_role: 'field_agent', department_name: 'Sales & Marketing' },
      }}
      roles={['employee']}
    />,
  ));

  expect(container.textContent).toContain('Client registration page');
  await act(async () => root.unmount());
});

test('configured department page bypasses role and feature gates for its assigned user', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => root.render(
    <MemoryRouter initialEntries={['/customer-care']}>
      <Routes>
        <Route element={<Outlet context={{ dashboardFeatures: { customer_care: false } }} />}>
          <Route
            path="/customer-care"
            element={(
              <RolePageRoute
                page="customer-care-logs"
                currentUser={{
                  role: 'employee',
                  department_pages: ['customer-care-logs'],
                  active_assignment: {
                    organizational_role: 'field_agent',
                    department_name: 'Customer Care',
                  },
                }}
                roles={['manager', 'SYSTEM_ADMIN', 'system_admin', 'super_admin']}
              />
            )}
          />
        </Route>
      </Routes>
    </MemoryRouter>,
  ));

  expect(container.textContent).toContain('Department page loaded');
  await act(async () => root.unmount());
});

test.each(['organization-live', 'sales-live-tracking'])(
  'sales field agents cannot open the %s page through configured department access',
  async (page) => {
    const path = '/tracking';
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path={path}
            element={(
              <RolePageRoute
                page={page}
                currentUser={{
                  role: 'employee',
                  department_pages: ['organization-live', 'sales-live-tracking'],
                  active_assignment: {
                    organizational_role: 'field_agent',
                    department_name: 'Sales & Marketing',
                  },
                }}
                roles={['manager', 'system_admin', 'super_admin']}
              />
            )}
          />
          <Route path="/dashboard" element={<div>Returned to dashboard</div>} />
        </Routes>
      </MemoryRouter>,
    ));

    expect(container.textContent).not.toContain('Combined live tracking page');
    await act(async () => root.unmount());
  },
);

test.each([
  'organization-live',
  'sales-live-tracking',
])('%s opens the combined tracking workspace for team leaders', async (page) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => root.render(
    <MemoryRouter initialEntries={['/tracking']}>
      <Routes>
        <Route
          path="/tracking"
          element={(
            <RolePageRoute
              page={page}
              currentUser={{
                role: 'employee',
                active_assignment: {
                  organizational_role: 'team_leader',
                  department_name: 'Sales & Marketing',
                },
              }}
              roles={['manager', 'system_admin', 'super_admin']}
              organizationalRoles={['team_leader']}
            />
          )}
        />
      </Routes>
    </MemoryRouter>,
  ));

  expect(container.textContent).toContain('Combined live tracking page');
  await act(async () => root.unmount());
});
