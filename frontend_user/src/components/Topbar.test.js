import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import Topbar from './Topbar';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mountTopbar = async (props) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(
    <MemoryRouter>
      <Topbar
        currentUser={{ role: 'employee', name: 'Field Agent' }}
        dashboardLabel="Sales & Marketing Representative"
        onLogout={() => {}}
        {...props}
      />
    </MemoryRouter>,
  ));
  return { container, root };
};

afterEach(() => {
  document.body.innerHTML = '';
});

test('shows green turn-off control when live location is enabled', async () => {
  const onToggleLiveLocation = jest.fn();
  const { container, root } = await mountTopbar({
    isFieldAgent: true,
    liveLocationEnabled: true,
    onToggleLiveLocation,
  });
  const button = container.querySelector('.topbar-location-toggle');

  expect(button.textContent).toBe('Turn Off Live Location');
  expect(button.className).toContain('turn-off');
  expect(button.getAttribute('aria-pressed')).toBe('true');
  await act(async () => button.click());
  expect(onToggleLiveLocation).toHaveBeenCalledTimes(1);

  await act(async () => root.unmount());
});

test('shows red turn-on control when live location is disabled', async () => {
  const { container, root } = await mountTopbar({
    isFieldAgent: true,
    liveLocationEnabled: false,
  });
  const button = container.querySelector('.topbar-location-toggle');

  expect(button.textContent).toBe('Turn On Live Location');
  expect(button.className).toContain('turn-on');
  expect(button.getAttribute('aria-pressed')).toBe('false');

  await act(async () => root.unmount());
});

test('hides live location control from non-field agents', async () => {
  const { container, root } = await mountTopbar({ isFieldAgent: false });

  expect(container.querySelector('.topbar-location-toggle')).toBeNull();

  await act(async () => root.unmount());
});
