import { organizationApi } from './organizationApi';

jest.mock('./authStorage', () => ({
  getAuthToken: () => 'access-token',
  refreshAuthToken: jest.fn().mockResolvedValue(false),
}));

afterEach(() => {
  jest.restoreAllMocks();
});

test('preserves the authentication error from the live locations API', async () => {
  jest.spyOn(global, 'fetch').mockResolvedValue({
    status: 401,
    ok: false,
    json: async () => ({ msg: 'Missing Authorization Header' }),
  });

  await expect(organizationApi.getLiveLocations())
    .rejects.toMatchObject({
      message: 'Missing Authorization Header',
      status: 401,
    });
});

test('preserves the authentication error from the live location stream', async () => {
  jest.spyOn(global, 'fetch').mockResolvedValue({
    status: 401,
    ok: false,
    json: async () => ({ msg: 'Missing Authorization Header' }),
  });

  await expect(
    organizationApi.streamLiveLocations(jest.fn(), new AbortController().signal),
  ).rejects.toThrow('Missing Authorization Header');
});

test('updates employee profile details through the existing authorized user API', async () => {
  jest.spyOn(global, 'fetch').mockResolvedValue({
    status: 200,
    ok: true,
    json: async () => ({ data: { id: 7 } }),
  });
  const profile = {
    full_name: 'Sales Lead',
    official_email: 'sales@example.test',
    phone_number: '+254700000007',
    job_position_title: 'Sales Manager',
  };

  await expect(organizationApi.updateUserProfile(7, profile)).resolves.toEqual({ id: 7 });

  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/auth/admin/users/7'),
    expect.objectContaining({ method: 'PATCH' }),
  );
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual(profile);
});
