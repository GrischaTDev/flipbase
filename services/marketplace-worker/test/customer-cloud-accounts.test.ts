import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { customerCloudAccounts } from '../src/customer-cloud-accounts.ts';

const owner = '25600000-0000-4000-8000-000000000001';
const address = '192.0.2.5';
const connection = (name: string, banned = false) => ({
  requested_by: owner,
  state: 'completed',
  marketplace_connections: { display_name: name, account_banned: banned },
});
const row = {
  id: 42,
  slot_owner_id: owner,
  enabled: true,
  retired_after_ban_at: null,
  verified_at: '2026-10-10',
  network_id: 'test-network',
  exit_ip_fingerprint: createHash('sha256').update(address).digest('hex'),
  marketplace_cloud_setups: [connection('Store A'), connection('Store B')],
};
function fixture(rows: unknown[]) {
  const urls: URL[] = [];
  let resolutions = 0;
  const options = {
    url: 'https://test.invalid',
    serviceRoleKey: 'service-key',
    networks: {
      resolve: () => {
        resolutions++;
        return {
          kind: 'proxy' as const,
          server: 'http://' + address + ':9000',
          username: 'private',
          password: 'secret',
        };
      },
    },
    fetch: (async (input, init) => {
      assert.equal(init?.method ?? 'GET', 'GET');
      urls.push(new URL(String(input)));
      return Response.json(rows);
    }) as typeof fetch,
  };
  return { options, urls, resolutions: () => resolutions };
}

test('Zwei Konten auf einer Adresse zählen einmal, ohne die IP in die Kundenliste zu laden', async () => {
  const f = fixture([
    row,
    {
      ...row,
      retired_after_ban_at: '2026-11-02',
      marketplace_cloud_setups: [connection('Old', true)],
    },
    { ...row, marketplace_cloud_setups: [] },
  ]);
  const totals = { accounts: 2, activeIps: 1, totalIps: 3 };
  assert.deepEqual(await customerCloudAccounts(f.options), {
    customers: [{ id: owner, accounts: 2 }],
  });
  assert.equal(f.resolutions(), 0);
  const query = f.urls[0]!.searchParams;
  assert.doesNotMatch(
    query.get('select') ?? '',
    /display_name|network_id|fingerprint|workspace_id/,
  );
  assert.match(query.get('expires_at') ?? '', /^gt\./);
  assert.equal(query.get('marketplace_cloud_setups.state'), 'neq.cancelled');
  const details = await customerCloudAccounts(f.options, owner);
  assert.ok(f.urls[1]!.searchParams.get('select')?.split(',').includes('id'));
  assert.equal(f.urls[1]!.searchParams.get('slot_owner_id'), 'eq.' + owner);
  assert.deepEqual(details, {
    ...totals,
    addresses: [
      {
        cloudIpId: 42,
        ip: address,
        status: 'active',
        accounts: [
          { name: 'Store A', status: 'connected' },
          { name: 'Store B', status: 'connected' },
        ],
      },
      {
        cloudIpId: 42,
        ip: address,
        status: 'retired',
        accounts: [{ name: 'Old', status: 'banned' }],
      },
      { cloudIpId: 42, ip: address, status: 'free', accounts: [] },
    ],
  });
});

test('Fehlende oder falsche IP-Bindung gibt weder Zugangsdaten noch eine andere Adresse preis', async () => {
  const f = fixture([{ ...row, exit_ip_fingerprint: 'different' }]);
  assert.deepEqual(await customerCloudAccounts(f.options, owner), {
    accounts: 2,
    activeIps: 1,
    totalIps: 1,
    addresses: [
      {
        cloudIpId: 42,
        ip: null,
        status: 'active',
        accounts: [
          { name: 'Store A', status: 'connected' },
          { name: 'Store B', status: 'connected' },
        ],
      },
    ],
  });
  await assert.rejects(
    customerCloudAccounts(fixture([{ ...row, slot_owner_id: 'foreign' }]).options, owner),
  );
  await assert.rejects(
    customerCloudAccounts(
      fixture([
        {
          ...row,
          marketplace_cloud_setups: [{ ...connection('Foreign'), requested_by: 'foreign' }],
        },
      ]).options,
      owner,
    ),
  );
  assert.deepEqual(await customerCloudAccounts(fixture([]).options, owner), {
    addresses: [],
    activeIps: 0,
    totalIps: 0,
    accounts: 0,
  });
});
