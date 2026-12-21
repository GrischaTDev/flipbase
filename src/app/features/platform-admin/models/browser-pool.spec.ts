import { describe, expect, it } from 'vitest';
import { formatMemorySize, hostMemoryUsedPercent, parseBrowserPoolMetrics } from './browser-pool';

describe('BrowserPoolModel', () => {
  it('validiert Leistungsdaten des Browser-Pools und berechnet RAM-Auslastung', () => {
    const metrics = parseBrowserPoolMetrics({
      measuredAt: '2026-12-21T16:00:00.000Z',
      hostCapacity: 4,
      activeBrowsers: 1,
      totalBrowserCpuPercent: 14.5,
      totalBrowserMemoryBytes: 420 * 1024 * 1024,
      hostCpuCores: 4,
      hostLoad1m: 0.65,
      hostMemoryTotalBytes: 8 * 1024 ** 3,
      hostMemoryAvailableBytes: 2 * 1024 ** 3,
      browsers: [
        {
          index: 1,
          cpuPercent: 14.5,
          memoryBytes: 420 * 1024 * 1024,
          memoryLimitBytes: 2 * 1024 ** 3,
          pids: 44,
        },
      ],
    });
    expect(metrics.activeBrowsers).toBe(1);
    expect(hostMemoryUsedPercent(metrics)).toBe(75);
    expect(formatMemorySize(420 * 1024 * 1024)).toBe('420 MB');
    expect(formatMemorySize(3.2 * 1024 ** 3)).toBe('3,2 GB');
  });

  it('lehnt ungültige Leistungsantworten ab', () => {
    expect(() => parseBrowserPoolMetrics(null)).toThrow('ungültig');
    expect(() => parseBrowserPoolMetrics({ hostCapacity: 99 })).toThrow('ungültig');
  });
});
