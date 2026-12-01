import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import ApplicationErrorBoundary from './ApplicationErrorBoundary';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = '';
  jest.restoreAllMocks();
});

test('shows a recovery screen instead of a blank workspace after a render failure', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  function BrokenPage() {
    throw new Error('test render failure');
  }

  await act(async () => root.render(
    <ApplicationErrorBoundary>
      <BrokenPage />
    </ApplicationErrorBoundary>,
  ));

  expect(container.textContent).toContain('We couldn’t load your workspace');
  expect(container.textContent).toContain('Reload workspace');
  if (process.env.NODE_ENV !== 'production') {
    expect(container.textContent).toContain('test render failure');
  }

  await act(async () => root.unmount());
});
