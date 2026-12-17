import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirmVintedEdit, confirmVintedSave } from '../src/vinted-edit-confirmation.ts';
import type { VintedListingSaveResponse } from '../src/vinted-listing-save-response.ts';

test('bestätigt erst nach einem späteren passenden Anbieterwert', async () => {
  let reads = 0;
  const result = await confirmVintedEdit(
    async () => (++reads === 1 ? 'Alt' : 'Neu'),
    (value) => value === 'Neu',
    1_000,
  );
  assert.equal(result, 'confirmed');
  assert.equal(reads, 2);
});

test('ein Lesefehler nach dem Klick bedeutet keinen sicheren Misserfolg', async () => {
  const result = await confirmVintedEdit(
    async () => {
      throw new Error('Verbindung unterbrochen');
    },
    () => true,
    5,
  );
  assert.equal(result, 'unconfirmed');
});

for (const scenario of [
  { answer: { outcome: 'saved', item: 'Neu' }, lastValue: 'Alt', evidence: 'response' },
  { answer: { outcome: 'rejected', httpStatus: 422 }, lastValue: 'Neu', evidence: 'read' },
] as const) {
  test(`prüft beim letzten Nachlesen eintreffende Antworten (${scenario.evidence})`, async () => {
    let reads = 0;
    let finish!: (answer: VintedListingSaveResponse) => void;
    const response = new Promise<VintedListingSaveResponse>((resolve) => {
      finish = resolve;
    });
    const result = await confirmVintedSave({
      response,
      responseMatches: (item) => item === 'Neu',
      readSaved: async () => {
        if (++reads < 4) return 'Alt';
        finish(scenario.answer);
        return scenario.lastValue;
      },
      matches: (value) => value === 'Neu',
      timeoutMs: 1_000,
      pollMs: 1,
      settledReads: { settled: () => true, reads: 4 },
    });
    assert.deepEqual(result, { status: 'confirmed', evidence: scenario.evidence });
    assert.equal(reads, 4);
  });
}

test(
  'eine belegte Speicherantwort wartet nicht auf eine blockierte lesende Abfrage',
  { timeout: 1000 },
  async () => {
    let finish!: (answer: VintedListingSaveResponse) => void;
    const promise = new Promise<VintedListingSaveResponse>((resolve) => {
      finish = resolve;
    });
    const result = await confirmVintedSave<string>({
      response: promise,
      responseMatches: (item) => item === 'Neu',
      readSaved: () => {
        finish({ outcome: 'saved', item: 'Neu' });
        return new Promise(() => undefined);
      },
      matches: () => false,
      preferResponseDuringRead: true,
    });
    assert.deepEqual(result, { status: 'confirmed', evidence: 'response' });
  },
);
