import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import * as XLSX from 'xlsx';
import DashboardLanding from './DashboardLanding';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const originalFetch = global.fetch;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const originalAnchorClick = HTMLAnchorElement.prototype.click;

const mount = async (props) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<DashboardLanding {...props} />));
  return { container, root };
};

afterEach(() => {
  global.fetch = originalFetch;
  if (originalCreateObjectURL) URL.createObjectURL = originalCreateObjectURL;
  else delete URL.createObjectURL;
  if (originalRevokeObjectURL) URL.revokeObjectURL = originalRevokeObjectURL;
  else delete URL.revokeObjectURL;
  HTMLAnchorElement.prototype.click = originalAnchorClick;
  jest.restoreAllMocks();
  document.body.innerHTML = '';
});

test('employee workspace prioritizes personal leave and self-service actions', async () => {
  const onNavigate = jest.fn();
  const { container, root } = await mount({
    currentUser: { full_name: 'Taylor Employee' },
    tier: 'employee',
    overview: { requests: [{ id: 1 }], balances: [] },
    pendingRequests: [],
    availableDays: 12,
    pendingCount: 1,
    usedDays: 4,
    loading: false,
    message: null,
    canAccessSalesReports: false,
    canAccessDebtCollection: false,
    onNavigate,
  });

  expect(container.textContent).toContain('Good day, Taylor Employee');
  expect(container.textContent).toContain('Leave available');
  expect(container.textContent).toContain('My leave');
  expect(container.textContent).not.toContain('Approvals needing attention');
  expect(container.textContent).not.toContain('Department directory');
  await act(async () => container.querySelector('button').click());
  expect(onNavigate).toHaveBeenCalledWith('apply-leave');
  await act(async () => root.unmount());
});

test('team leader workspace shows approval priorities without embedding the approval workflow', async () => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ data: { rows: [], total_rows: 0 }, error: null }),
  });
  const { container, root } = await mount({
    currentUser: { full_name: 'Jordan Leader' },
    tier: 'team_leader',
    departmentName: 'Sales & Marketing',
    overview: { requests: [], balances: [] },
    pendingRequests: [{ id: 1 }, { id: 2 }],
    availableDays: 0,
    pendingCount: 0,
    usedDays: 0,
    loading: false,
    message: null,
    canAccessSalesReports: true,
    canViewEmployeePerformance: true,
    canAccessDebtCollection: false,
    onNavigate: jest.fn(),
  });

  expect(container.textContent).toContain('Team Leader Workspace');
  expect(container.querySelector('.role-dashboard-kpi strong').textContent).toBe('2');
  expect(container.querySelector('.role-dashboard-kpi small').textContent).toBe('requests awaiting review');
  expect(container.textContent).toContain('Group members');
  expect(container.textContent).toContain('Sales team performance');
  expect(container.textContent).not.toContain('Employee performance and sales outcomes');
  expect(container.querySelector('[aria-label="Telesales lead operations"]')).toBeNull();
  expect(container.textContent).not.toContain('Add Client');
  expect(container.querySelector('[aria-label="Performance period from"]')).toBeNull();
  expect(container.querySelector('.approval-card-list')).toBeNull();
  await act(async () => root.unmount());
});

test.each(['employee', 'team_leader', 'department_manager'])(
  '%s dashboard links to its assigned Debt Collection workspace',
  async (tier) => {
    const onNavigate = jest.fn();
    const { container, root } = await mount({
      currentUser: { full_name: 'Debt Collection User' },
      tier,
      departmentName: 'Debt Collection',
      overview: { requests: [], balances: [] },
      pendingRequests: [],
      availableDays: 0,
      pendingCount: 0,
      usedDays: 0,
      loading: false,
      message: null,
      canAccessSalesReports: false,
      canAccessDebtCollection: true,
      onNavigate,
    });

    const actionLabel = tier === 'employee' ? 'Debt Collection' : 'Debt Collection operations';
    const debtCollectionAction = Array.from(container.querySelectorAll('button'))
      .find((button) => button.textContent.includes(actionLabel));
    expect(debtCollectionAction).toBeTruthy();
    await act(async () => debtCollectionAction.click());
    expect(onNavigate).toHaveBeenCalledWith('debt-collection');

    await act(async () => root.unmount());
  },
);

test('general manager workspace shows organization-wide priorities and team reporting', async () => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ data: { rows: [], total_rows: 0 }, error: null }),
  });
  const { container, root } = await mount({
    currentUser: { full_name: 'Morgan Manager' },
    tier: 'general_manager',
    departmentName: 'All',
    overview: { requests: [], balances: [] },
    pendingRequests: [{ id: 1 }],
    availableDays: 0,
    pendingCount: 0,
    usedDays: 0,
    loading: false,
    message: null,
    canAccessSalesReports: true,
    canViewEmployeePerformance: true,
    canAccessDebtCollection: true,
    onNavigate: jest.fn(),
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

  expect(container.textContent).toContain('Organization Overview');
  expect(container.textContent).toContain('Organization approvals');
  expect(container.textContent).toContain('All departments');
  expect(container.textContent).toContain('Sales & Marketing reports');
  expect(container.textContent).not.toContain('Employee performance and sales outcomes');
  expect(container.querySelector('[aria-label="Telesales lead operations"]')).toBeNull();
  expect(container.textContent).toContain('Debt Collection operations');
  expect(container.textContent).not.toContain('Add Client');
  expect(container.textContent).not.toContain('Good day, Morgan Manager');
  await act(async () => root.unmount());
});

test('performance access suppresses employee client-entry action even when user tier is stale', async () => {
  const { container, root } = await mount({
    currentUser: { full_name: 'Sales Manager' },
    tier: 'employee',
    overview: { requests: [], balances: [] },
    pendingRequests: [],
    availableDays: 0,
    pendingCount: 0,
    usedDays: 0,
    loading: false,
    message: null,
    canAccessSalesReports: true,
    canViewEmployeePerformance: true,
    canAccessDebtCollection: false,
    onNavigate: jest.fn(),
  });

  expect(container.textContent).not.toContain('Add Client');
  await act(async () => root.unmount());
});

test('Sales representative dashboard keeps sales details in Sales Reports', async () => {
  const onNavigate = jest.fn();
  const { container, root } = await mount({
    currentUser: { full_name: 'Sales Rep' },
    tier: 'employee',
    overview: { requests: [], balances: [] },
    pendingRequests: [],
    availableDays: 0,
    pendingCount: 0,
    usedDays: 0,
    loading: false,
    message: null,
    canAccessSalesReports: true,
    canAccessDebtCollection: false,
    onNavigate,
  });

  expect(container.textContent).not.toContain('Your registration results');
  expect(container.querySelector('[aria-label="Telesales calling queue"]')).toBeNull();
  const salesLink = [...container.querySelectorAll('button')]
    .find((button) => button.textContent.includes('Add Client'));
  expect(salesLink).toBeTruthy();
  await act(async () => salesLink.click());
  expect(onNavigate).toHaveBeenCalledWith('client-registration');
  await act(async () => root.unmount());
});

test.each([
  {
    tier: 'department_manager',
    departmentName: 'Sales & Marketing',
    salesAction: 'Sales team performance',
    followUpScope: 'Registrations requiring document recovery in your department.',
  },
  {
    tier: 'team_leader',
    departmentName: 'Sales & Marketing',
    salesAction: 'Sales team performance',
    followUpScope: 'Registrations requiring document recovery for your team.',
  },
  {
    tier: 'general_manager',
    departmentName: 'All',
    salesAction: 'Sales & Marketing reports',
    followUpScope: 'Organization-wide registrations requiring document recovery.',
  },
])('$tier dashboard shows every incomplete registration follow-up', async ({
  tier,
  departmentName,
  salesAction,
  followUpScope,
}) => {
  const onNavigate = jest.fn();
  const followUpRows = [
    {
      id: 91,
      agent_name: 'Josy Comms',
      business_owner_name: 'Kiambukuta Mamu',
      employee_name: 'Megan Kwamboka',
      registration_date: '2026-11-24',
      registration_status: 'INCOMPLETE',
      customer_type: 'sub_agent',
      missing_requirements: ['six_months_commission', 'cr12_directors'],
    },
    {
      id: 92,
      agent_name: 'Embcomm Ltd',
      employee_name: 'Peter Hugo',
      registration_status: 'INCOMPLETE',
      customer_type: 'agent',
      missing_requirements: ['company_kra_pin'],
    },
  ];
  global.fetch = jest.fn((url) => {
    const page = new URL(String(url), window.location.origin).searchParams.get('page');
    const row = followUpRows[Number(page) - 1];
    return Promise.resolve({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        data: { rows: row ? [row] : [], total_rows: followUpRows.length },
        error: null,
      }),
    });
  });
  const { container, root } = await mount({
    currentUser: { full_name: 'Sales Manager' },
    tier,
    departmentName,
    overview: { requests: [], balances: [] },
    pendingRequests: [],
    availableDays: 0,
    pendingCount: 0,
    usedDays: 0,
    loading: false,
    message: null,
    canAccessSalesReports: true,
    canViewEmployeePerformance: true,
    canAccessDebtCollection: false,
    onNavigate,
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

  expect(container.querySelector('[aria-label="Telesales lead operations"]')).toBeNull();
  expect(container.textContent).not.toContain('Manager Queue Lead');
  expect(container.textContent).not.toContain('Employee performance and sales outcomes');
  const salesLink = [...container.querySelectorAll('button')]
    .find((button) => button.textContent.includes(salesAction));
  expect(salesLink).toBeTruthy();
  await act(async () => salesLink.click());
  expect(onNavigate).toHaveBeenCalledWith('sales-reports');
  expect(container.textContent).toContain('Incomplete registration follow-ups');
  expect(container.textContent).toContain(followUpScope);
  expect(container.textContent).toContain('2 open');
  expect(container.textContent).toContain('Kiambukuta Mamu');
  expect(container.textContent).toContain('Megan Kwamboka');
  expect(container.textContent).toContain('Sub-agent');
  expect(container.textContent).toContain('Embcomm Ltd');
  expect(container.textContent).toContain('Peter Hugo');
  expect(container.textContent).toContain('2 remaining');
  const selectAll = container.querySelector(
    '[aria-label="Select all visible incomplete registration follow-ups"]',
  );
  await act(async () => Simulate.change(selectAll, { target: { checked: true } }));
  expect(container.textContent).toContain('2 selected');
  expect([...container.querySelectorAll('.role-dashboard-follow-up-table tbody input[type="checkbox"]')]
    .every((checkbox) => checkbox.checked)).toBe(true);
  await act(async () => Simulate.change(selectAll, { target: { checked: false } }));
  expect(container.textContent).not.toContain('selected');

  const typeFilter = container.querySelector('[aria-label="Filter agent or sub-agent registrations"]');
  expect(typeFilter).toBeTruthy();
  await act(async () => Simulate.change(typeFilter, { target: { value: 'sub_agent' } }));
  expect(container.querySelectorAll('.role-dashboard-follow-up-table tbody tr')).toHaveLength(1);
  expect(container.textContent).toContain('Kiambukuta Mamu');
  expect(container.textContent).not.toContain('Embcomm Ltd');
  await act(async () => Simulate.change(
    container.querySelector('.role-dashboard-follow-up-table tbody input[type="checkbox"]'),
    { target: { checked: true } },
  ));
  expect(container.textContent).toContain('1 selected');

  await act(async () => Simulate.click(
    [...container.querySelectorAll('.role-dashboard-follow-up-row-actions button')]
      .find((button) => button.textContent === 'View'),
  ));
  expect(container.querySelector('[role="dialog"]').textContent).toContain('Megan Kwamboka');
  expect(container.querySelector('[role="dialog"]').textContent).toContain('Sub-agent');
  await act(async () => Simulate.click(
    [...container.querySelectorAll('[role="dialog"] button')]
      .find((button) => button.textContent === 'Close'),
  ));

  const writeFile = jest.spyOn(XLSX, 'writeFile').mockImplementation(() => {});
  await act(async () => Simulate.click(
    [...container.querySelectorAll('.role-dashboard-follow-up-tools button')]
      .find((button) => button.textContent === 'Export selected Excel'),
  ));
  expect(writeFile).toHaveBeenCalledTimes(1);
  const workbook = writeFile.mock.calls[0][0];
  const exportedRows = XLSX.utils.sheet_to_json(
    workbook.Sheets['Incomplete follow-ups'],
    { header: 1 },
  );
  expect(exportedRows[1]).toContain('Megan Kwamboka');

  URL.createObjectURL = jest.fn(() => 'blob:registration-follow-ups');
  URL.revokeObjectURL = jest.fn();
  const anchorClick = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await act(async () => Simulate.click(
    [...container.querySelectorAll('.role-dashboard-follow-up-tools button')]
      .find((button) => button.textContent === 'Export selected CSV'),
  ));
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  expect(anchorClick).toHaveBeenCalledTimes(1);
  const reader = new FileReader();
  const csvText = await new Promise((resolve, reject) => {
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsText(URL.createObjectURL.mock.calls[0][0]);
  });
  expect(csvText).toContain('Megan Kwamboka');

  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/sales/analytics/registration-records?metric=incomplete'),
    expect.anything(),
  );
  expect(global.fetch.mock.calls.map(([url]) => (
    new URL(String(url), window.location.origin).searchParams.get('page')
  ))).toEqual(['1', '2']);
  const reviewFollowUp = [...container.querySelectorAll('button')]
    .find((button) => button.textContent.includes('Review follow-up'));
  expect(reviewFollowUp).toBeTruthy();
  await act(async () => reviewFollowUp.click());
  expect(onNavigate).toHaveBeenCalledWith('sales-documentfollowup');

  await act(async () => root.unmount());
});
