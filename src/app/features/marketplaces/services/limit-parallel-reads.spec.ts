import { describe, expect, it } from 'vitest';
import { limitParallelReads } from './limit-parallel-reads';

describe('limitParallelReads', () => {
  it('hält die Grenze ein und macht nach einem Fehler weiter', async () => {
    const limited = limitParallelReads(3);
    let running = 0;
    let highest = 0;
    const read = (number: number) =>
      limited(async () => {
        highest = Math.max(highest, ++running);
        await new Promise((resolve) => setTimeout(resolve));
        running--;
        if (number === 1) throw new Error('nicht erreichbar');
        return number;
      });

    const results = await Promise.allSettled([0, 1, 2, 3, 4, 5, 6].map(read));

    expect(highest).toBe(3);
    expect(results.map(({ status }) => status)).toEqual([
      'fulfilled',
      'rejected',
      ...Array(5).fill('fulfilled'),
    ]);
  });
});
