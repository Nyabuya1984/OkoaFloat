import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import LeaveHistoryReport from './LeaveHistoryReport';
import {
  archiveLeaveRequest,
  getLeaveHistoryReport,
  permanentlyDeleteLeaveRequest,
} from '../services/leaveApi';

jest.mock('../services/leaveApi', () => ({
  archiveLeaveRequest: jest.fn(),
  getLeaveHistoryReport: jest.fn(),
  permanentlyDeleteLeaveRequest: jest.fn(),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const request = {
  id: 12,
  user_id: 7,
  requester_name: 'Amina Employee',
  department_name: 'Finance',
  type_name: 'Annual leave',
  start_date: '2026-11-19',
  end_date: '2026-11-20',
  days_requested: 2,
  remaining_leave_days: 18,
  reason: 'Family responsibility',
  status: 'approved',
  workflow_state: 'APPROVED',
  approval_steps: [{ actor_name: 'Daniel Manager', decision: 'approve' }],
  decision_comment: 'Coverage confirmed',
};

test('history report keeps the table compact and exposes authorized delete for current and archived records', async () => {
  getLeaveHistoryReport.mockImplementation(({ archived }) => Promise.resolve({
    data: archived ? [{ ...request, archived_at: '2026-11-20T10:00:00' }] : [request],
    pagination: { pages: 1, total: 1 },
  }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  archiveLeaveRequest.mockResolvedValue({});
  permanentlyDeleteLeaveRequest.mockResolvedValue({});
  await act(async () => {
    root.render(<LeaveHistoryReport leaveTypes={[{ id: 1, name: 'Annual leave' }]} canPermanentlyDelete />);
    await Promise.resolve();
  });

  expect(container.textContent).toContain('18 days');
  expect(container.textContent).toContain('Approved By');
  expect(container.textContent).toContain('Daniel Manager');
  expect(container.textContent).not.toContain('Daniel Manager (approve)');
  const reportTable = container.querySelector('.leave-history-report > .leave-table-wrap .leave-table');
  const columnNames = [...reportTable.querySelectorAll('thead th')].map((cell) => cell.textContent);
  expect(columnNames).not.toContain('Reason');
  expect(columnNames).not.toContain('Decision reason');
  expect(container.textContent).toContain('Delete');

  const archiveSelected = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Archive selected');
  const deleteSelected = [...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Delete selected');
  expect(archiveSelected.disabled).toBe(true);
  expect(deleteSelected.disabled).toBe(true);
  await act(async () => {
    container.querySelector('input[aria-label^="Select Amina"]').click();
  });
  expect(archiveSelected.disabled).toBe(false);
  expect(deleteSelected.disabled).toBe(false);
  await act(async () => {
    archiveSelected.click();
    await Promise.resolve();
  });
  expect(archiveLeaveRequest).toHaveBeenCalledWith(request.id, true);

  await act(async () => {
    [...container.querySelectorAll('button')].find((button) => button.textContent === 'Delete').click();
    await Promise.resolve();
  });
  expect(permanentlyDeleteLeaveRequest).toHaveBeenCalledWith(request.id);
  expect(confirm).toHaveBeenCalled();

  await act(async () => {
    [...container.querySelectorAll('button')].find((button) => button.textContent === 'View').click();
  });
  expect(container.querySelector('.leave-history-detail-modal').textContent).toContain('Annual leave · REQUEST #12');
  expect(container.querySelector('.leave-history-detail-modal').textContent).toContain('Family responsibility');
  expect(container.querySelector('.leave-history-detail-modal').textContent).not.toContain('Decision reason');
  expect(container.querySelector('.leave-history-detail-actions').textContent).toContain('Archive');
  expect(container.querySelector('.leave-history-detail-actions').textContent).toContain('Delete permanently');
  await act(async () => {
    [...container.querySelectorAll('button')].find((button) => button.textContent === 'Close').click();
  });

  await act(async () => {
    [...container.querySelectorAll('button')].find((button) => button.textContent === 'Archive').click();
    await Promise.resolve();
  });

  expect(container.textContent).toContain('Restore');
  expect(container.textContent).toContain('Delete');

  await act(async () => root.unmount());
  confirm.mockRestore();
  container.remove();
});
