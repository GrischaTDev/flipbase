import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { chromiumHostHandler } from '../src/chromium-host-broker.ts';
import {
  parseChromiumPoolMetrics,
  parseDockerMemoryBytes,
  parseDockerStatsOutput,
} from '../src/chromium-pool-metrics.ts';

const brokerToken = 'a'.repeat(64);

test('parses docker memory sizes and stats lines into structured browser metrics', () => {
  assert.equal(parseDockerMemoryBytes('512MiB'), 512 * 1024 ** 2);
  assert.equal(parseDockerMemoryBytes('2GiB'), 2 * 1024 ** 3);
  assert.equal(parseDockerMemoryBytes('1.5GB'), 1_500_000_000);
  assert.equal(parseDockerMemoryBytes('invalid'), 0);

  const parsed = parseDockerStatsOutput('14.26%\t410MiB / 2GiB\t48\n2.10%\t256MiB / 2GiB\t31\n');
  assert.deepEqual(parsed, [
    {
      index: 1,
      cpuPercent: 14.3,
      memoryBytes: 410 * 1024 ** 2,
      memoryLimitBytes: 2 * 1024 ** 3,
      pids: 48,
    },
    {
      index: 2,
      cpuPercent: 2.1,
      memoryBytes: 256 * 1024 ** 2,
      memoryLimitBytes: 2 * 1024 ** 3,
      pids: 31,
    },
  ]);
});

test('validates pool metrics payloads strictly and rejects malformed entries', () => {
  const valid = parseChromiumPoolMetrics({
    measuredAt: '2026-12-21T16:00:00.000Z',
    hostCapacity: 4,
    activeBrowsers: 1,
    totalBrowserCpuPercent: 12.5,
    totalBrowserMemoryBytes: 420_000_000,
    hostCpuCores: 4,
    hostLoad1m: 0.75,
    hostMemoryTotalBytes: 8_000_000_000,
    hostMemoryAvailableBytes: 3_200_000_000,
    browsers: [
      {
        index: 1,
        cpuPercent: 12.5,
        memoryBytes: 420_000_000,
        memoryLimitBytes: 2_147_483_648,
        pids: 44,
      },
    ],
  });
  assert.equal(valid.hostCapacity, 4);
  assert.equal(valid.browsers.length, 1);
  assert.throws(() => parseChromiumPoolMetrics({ hostCapacity: 9 }));
  assert.throws(() => parseChromiumPoolMetrics(null));
});

test('host broker exposes GET /metrics only with valid bearer token', async () => {
  const sample = {
    measuredAt: '2026-12-21T16:00:00.000Z',
    hostCapacity: 4,
    activeBrowsers: 0,
    totalBrowserCpuPercent: 0,
    totalBrowserMemoryBytes: 0,
    hostCpuCores: 4,
    hostLoad1m: 0.4,
    hostMemoryTotalBytes: 8_000_000_000,
    hostMemoryAvailableBytes: 3_500_000_000,
    browsers: [],
  };
  const server = createServer(
    chromiumHostHandler(brokerToken, {
      capacity: () => 4,
      metrics: async () => sample,
      launch: async () => 'unused',
      recover: async () => undefined,
      inspect: async () => [],
      archive: async () => undefined,
      purge: async () => undefined,
      desktop: () => {
        throw new Error('unused');
      },
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    const unauthorized = await fetch(`http://127.0.0.1:${port}/metrics`);
    assert.equal(unauthorized.status, 401);

    const authorized = await fetch(`http://127.0.0.1:${port}/metrics`, {
      headers: { Authorization: `Bearer ${brokerToken}` },
    });
    assert.equal(authorized.status, 200);
    assert.deepEqual(await authorized.json(), sample);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
