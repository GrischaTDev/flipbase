import { describe, expect, it, vi } from 'vitest';
import { ListingRetention } from '../../src/runtime/listing-retention.js';

describe('ListingRetention', () => {
  it('continues a full batch on the next cycle, then resumes the minute interval', async () => {
    const purge = vi.fn().mockResolvedValueOnce(1000).mockResolvedValue(2);
    const retention = new ListingRetention(purge, { info: vi.fn(), error: vi.fn() }, () => 0);
    await retention.runIfDue();
    await retention.runIfDue();
    await retention.runIfDue();
    expect(purge).toHaveBeenCalledTimes(2);
  });

  it('purges at startup and once per minute, logging only actual deletions', async () => {
    let now = 1000;
    const purge = vi.fn().mockResolvedValueOnce(2).mockResolvedValue(0);
    const log = { info: vi.fn(), error: vi.fn() };
    const retention = new ListingRetention(purge, log, () => now);
    await retention.runIfDue();
    expect(log.info).toHaveBeenCalledWith('listings_expired', { deleted: 2 });
    now += 59_999;
    await retention.runIfDue();
    expect(purge).toHaveBeenCalledTimes(1);
    now++;
    await retention.runIfDue();
    expect(purge).toHaveBeenCalledTimes(2);
    expect(log.info).toHaveBeenCalledTimes(1);
  });

  it('logs transient failures without leaking backend errors and reports persistent failures after three attempts', async () => {
    let now = 0;
    const timeoutError = Object.assign(new Error('secret backend detail'), { code: '57014' });
    const purge = vi
      .fn()
      .mockRejectedValueOnce(timeoutError)
      .mockRejectedValueOnce(timeoutError)
      .mockRejectedValueOnce(timeoutError)
      .mockResolvedValue(0);
    const log = { info: vi.fn(), error: vi.fn() };
    const retention = new ListingRetention(purge, log, () => now);

    await expect(retention.runIfDue()).resolves.toBeUndefined();
    expect(retention.error).toBeNull();
    expect(log.error).toHaveBeenLastCalledWith(
      'listing_retention_failed',
      expect.objectContaining({ consecutiveFailures: 1, code: '57014' }),
    );

    now += 60_000;
    await retention.runIfDue();
    expect(retention.error).toBeNull();
    expect(log.error).toHaveBeenLastCalledWith(
      'listing_retention_failed',
      expect.objectContaining({ consecutiveFailures: 2, code: '57014' }),
    );

    now += 60_000;
    await retention.runIfDue();
    expect(retention.error).toBe(
      'Alte Artikel konnten nicht bereinigt werden (code=57014). Der Dienst versucht es erneut.',
    );
    expect(JSON.stringify(log.error.mock.calls)).not.toContain('secret');

    now += 59_999;
    await retention.runIfDue();
    expect(retention.error).not.toBeNull();

    now++;
    await retention.runIfDue();
    expect(retention.error).toBeNull();
  });

  it('does not overlap a slow cleanup and waits a minute after it completes', async () => {
    let finish!: (count: number) => void;
    let now = 0;
    const purge = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          finish = resolve;
        }),
    );
    const retention = new ListingRetention(purge, { info: vi.fn(), error: vi.fn() }, () => now);
    const pending = retention.runIfDue();
    now = 120_000;
    await retention.runIfDue();
    expect(purge).toHaveBeenCalledTimes(1);
    finish(0);
    await pending;
    now += 59_999;
    await retention.runIfDue();
    expect(purge).toHaveBeenCalledTimes(1);
  });
});
