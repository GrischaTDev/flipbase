import { describe, expect, it, vi } from 'vitest';
import { PendingRead } from './pending-read';

describe('PendingRead', () => {
  it('reicht einen vorbereiteten Stand genau einmal weiter', async () => {
    const pending = new PendingRead<string>();
    const read = vi.fn(async () => 'neu');
    await pending.prepare('konto-a', async () => 'vorbereitet');

    await expect(pending.run('konto-a', read)).resolves.toBe('vorbereitet');
    expect(read).not.toHaveBeenCalled();
    await expect(pending.run('konto-a', read)).resolves.toBe('neu');
  });

  it('verwirft den vorbereiteten Stand nach Kontowechsel, Änderung oder zehn Sekunden', async () => {
    vi.useFakeTimers();
    try {
      const pending = new PendingRead<string>();
      const read = async () => 'neu';
      await pending.prepare('konto-a', async () => 'alt');
      await expect(pending.run('konto-b', read)).resolves.toBe('neu');

      await pending.prepare('konto-a', async () => 'alt');
      pending.invalidate();
      await expect(pending.run('konto-a', read)).resolves.toBe('neu');

      await pending.prepare('konto-a', async () => 'alt');
      vi.advanceTimersByTime(10_001);
      await expect(pending.run('konto-a', read)).resolves.toBe('neu');
    } finally {
      vi.useRealTimers();
    }
  });
});
