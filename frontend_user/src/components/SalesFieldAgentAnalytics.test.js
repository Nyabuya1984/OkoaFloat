import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import * as XLSX from 'xlsx';
import SalesFieldAgentAnalytics from './SalesFieldAgentAnalytics';

window.IS_REACT_ACT_ENVIRONMENT = true;
const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
  document.body.innerHTML = '';
});

test('filters the calendar by representative and shows daily visits, statuses, and appointments', async () => {
  const today = new Date();
  const visitDate = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0'),
  ].join('-');
  const olderVisit = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 5);
  const olderVisitDate = [
    olderVisit.getFullYear(),
    String(olderVisit.getMonth() + 1).padStart(2, '0'),
    String(olderVisit.getDate()).padStart(2, '0'),
  ].join('-');
  const monthOldVisit = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 45);
  const monthOldVisitDate = [
    monthOldVisit.getFullYear(),
    String(monthOldVisit.getMonth() + 1).padStart(2, '0'),
    String(monthOldVisit.getDate()).padStart(2, '0'),
  ].join('-');
  const defaultStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 3);
  const defaultStartDate = [
    defaultStart.getFullYear(),
    String(defaultStart.getMonth() + 1).padStart(2, '0'),
    String(defaultStart.getDate()).padStart(2, '0'),
  ].join('-');
  const monthStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30);
  const monthStartDate = [
    monthStart.getFullYear(),
    String(monthStart.getMonth() + 1).padStart(2, '0'),
    String(monthStart.getDate()).padStart(2, '0'),
  ].join('-');
  const dayLabel = today.toLocaleDateString(undefined, {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
  });
  global.fetch = jest.fn((url) => Promise.resolve({
    ok: true,
    status: 200,
    json: async () => ({ data: {
      year: today.getFullYear(),
      scope: 'mine',
      employees: [{ id: 7, name: 'Agent Seven' }],
      visits: String(url).includes('employee_id=7') ? [
        {
          id: 90, date: visitDate, client_name: 'Shop Nine', business_name: 'Shop Nine Ltd',
          category: 'agent', status: 'incomplete', submitted_documents: ['Business permit'],
          missing_documents: ['Company KRA PIN'], location: 'Nairobi', notes: 'Follow up',
        },
        {
          id: 91, date: olderVisitDate, client_name: 'Older Shop', business_name: 'Older Shop Ltd',
          category: 'sub_agent', status: 'complete',
        },
        {
          id: 92, date: monthOldVisitDate, client_name: 'Month Old Shop', business_name: 'Month Old Shop Ltd',
          category: 'agent', status: 'complete',
        },
      ] : [],
      appointments: String(url).includes('employee_id=7') ? [{
        id: 41, report_id: 90, date: visitDate, time: '10:00', client_name: 'Shop Nine',
        business_name: 'Shop Nine Ltd', status: 'scheduled', channel: 'in_person',
        location: 'Nairobi',
      }] : [],
    } }),
  }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<SalesFieldAgentAnalytics />));
  expect(container.textContent).toContain('Representative visits and appointments');
  expect(container.textContent).toContain('Agent Seven');
  expect(container.textContent).toContain('January to December');
  expect(container.textContent).toContain('Monday');
  expect(container.textContent).toContain('Sunday');
  expect(container.textContent).toContain('Shop Nine');
  expect(container.textContent).toContain('Incomplete');
  expect(container.textContent).toContain('From date');
  expect(container.textContent).toContain('To date');
  expect(container.textContent).toContain('Export Excel');
  const fromDate = container.querySelector('[aria-label="Export from date"]');
  const toDate = container.querySelector('[aria-label="Export to date"]');
  expect(fromDate.value).toBe(defaultStartDate);
  expect(toDate.value).toBe(visitDate);
  expect(container.textContent).toContain(`from ${defaultStartDate} through ${visitDate}, inclusive`);
  expect(global.fetch.mock.calls[0][0]).toContain('/api/sales/analytics/field-agents/calendar');
  const dayButton = [...container.querySelectorAll('.sales-calendar-day')]
    .find((button) => button.getAttribute('aria-label').includes(dayLabel));
  expect(dayButton).toBeTruthy();
  await act(async () => dayButton.click());
  expect(container.textContent).toContain('Clients visited');
  expect(container.textContent).toContain('Incomplete registrations');
  expect(container.textContent).toContain('Company KRA PIN');
  expect(container.textContent).toContain('Export selected day CSV');
  expect(container.textContent).toContain('View appointment');
  expect(container.querySelector('[aria-label="Filter visits by client"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="Filter visits by category"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="Filter visits by registration status"]')).not.toBeNull();
  const visitTableBody = container.querySelector('.sales-calendar-detail-table tbody');
  const clientFilter = container.querySelector('[aria-label="Filter visits by client"]');
  await act(async () => {
    clientFilter.value = 'Unknown';
    Simulate.change(clientFilter, { target: { value: 'Unknown' } });
  });
  expect(visitTableBody.textContent).toContain('No visits match these filters.');
  await act(async () => {
    clientFilter.value = 'Shop Nine';
    Simulate.change(clientFilter, { target: { value: 'Shop Nine' } });
  });
  expect(visitTableBody.textContent).toContain('Shop Nine');

  const categoryFilter = container.querySelector('[aria-label="Filter visits by category"]');
  await act(async () => {
    categoryFilter.value = 'sub_agent';
    Simulate.change(categoryFilter, { target: { value: 'sub_agent' } });
  });
  expect(visitTableBody.textContent).toContain('No visits match these filters.');
  await act(async () => {
    categoryFilter.value = '';
    Simulate.change(categoryFilter, { target: { value: '' } });
  });

  const statusFilter = container.querySelector('[aria-label="Filter visits by registration status"]');
  await act(async () => {
    statusFilter.value = 'complete';
    Simulate.change(statusFilter, { target: { value: 'complete' } });
  });
  expect(visitTableBody.textContent).toContain('No visits match these filters.');
  await act(async () => {
    statusFilter.value = 'incomplete';
    Simulate.change(statusFilter, { target: { value: 'incomplete' } });
  });
  const visitCheckbox = container.querySelector('[aria-label="Select Shop Nine for Excel export"]');
  const exportSelectedButton = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Export selected Excel');
  expect(exportSelectedButton.disabled).toBe(true);
  const writeFile = jest.spyOn(XLSX, 'writeFile').mockImplementation(() => {});
  await act(async () => visitCheckbox.click());
  expect(exportSelectedButton.disabled).toBe(false);
  const rowExportButton = [...container.querySelectorAll('.sales-calendar-row-actions button')]
    .find((button) => button.textContent === 'Export Excel');
  await act(async () => rowExportButton.click());
  expect(XLSX.utils.sheet_to_json(writeFile.mock.calls[0][0].Sheets.Visits, { header: 1 })[1]).toContain('Shop Nine');
  await act(async () => exportSelectedButton.click());
  expect(writeFile).toHaveBeenCalledTimes(2);

  const viewReport = [...container.querySelectorAll('button')].find((button) => button.textContent === 'View report');
  await act(async () => viewReport.click());
  expect(container.textContent).toContain('VISIT REPORT');
  expect(container.textContent).toContain('Follow up');

  const exportButton = container.querySelector('.sales-calendar-toolbar button');
  writeFile.mockClear();
  await act(async () => {
    exportButton.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(writeFile).toHaveBeenCalledTimes(1);
  const workbook = writeFile.mock.calls[0][0];
  const exportedVisits = XLSX.utils.sheet_to_json(workbook.Sheets.Visits, { header: 1 });
  expect(exportedVisits).toHaveLength(2);
  expect(exportedVisits[1]).toContain('Shop Nine');
  expect(exportedVisits.flat()).not.toContain('Older Shop');

  await act(async () => {
    fromDate.value = olderVisitDate;
    Simulate.change(fromDate, { target: { value: olderVisitDate } });
  });
  writeFile.mockClear();
  await act(async () => {
    exportButton.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const weekVisits = XLSX.utils.sheet_to_json(writeFile.mock.calls[0][0].Sheets.Visits, { header: 1 });
  expect(weekVisits).toHaveLength(3);
  expect(weekVisits.flat()).toContain('Older Shop');
  expect(weekVisits.flat()).not.toContain('Month Old Shop');

  await act(async () => {
    fromDate.value = monthStartDate;
    Simulate.change(fromDate, { target: { value: monthStartDate } });
  });
  writeFile.mockClear();
  await act(async () => {
    exportButton.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const monthVisits = XLSX.utils.sheet_to_json(writeFile.mock.calls[0][0].Sheets.Visits, { header: 1 });
  expect(monthVisits).toHaveLength(3);
  expect(monthVisits.flat()).toContain('Older Shop');
  expect(monthVisits.flat()).not.toContain('Month Old Shop');

  await act(async () => {
    fromDate.value = visitDate;
    Simulate.change(fromDate, { target: { value: visitDate } });
    toDate.value = olderVisitDate;
    Simulate.change(toDate, { target: { value: olderVisitDate } });
  });
  expect(exportButton.disabled).toBe(true);
  expect(container.textContent).toContain('From date must be on or before To date.');
  await act(async () => root.unmount());
  container.remove();
});
