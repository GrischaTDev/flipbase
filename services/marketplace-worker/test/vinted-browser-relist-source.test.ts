import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import type { NewVintedListingForm } from '../src/new-vinted-listing-form.ts';
import {
  defaultRelistPostDeleteDelayMs,
  deleteRelistedVintedListing,
} from '../src/vinted-browser-relist-source.ts';

function fakeForm(events: string[]): NewVintedListingForm {
  return {
    page: { context: () => ({ newPage: async () => ({}) }) } as unknown as Page,
    accountId: '3225180432',
    enter: (step: string) => events.push(`enter:${step}`),
    authorize: async () => {
      events.push('authorize');
    },
    checkAccount: async () => {
      events.push('checkAccount');
    },
  } as unknown as NewVintedListingForm;
}

test('hält bei sofortigem Relist eine Sicherheitspause nach bestätigter Löschung ein', async () => {
  assert.equal(defaultRelistPostDeleteDelayMs, 5_000);
  const events: string[] = [];
  let recordedAt = 0;
  let checkedAt = 0;
  const form = fakeForm(events);
  form.checkAccount = async () => {
    checkedAt = performance.now();
    events.push('checkAccount');
  };

  const result = await deleteRelistedVintedListing(
    form,
    '11252174269',
    async () => {
      events.push('beginWrite');
    },
    async () => {
      recordedAt = performance.now();
      events.push('recordSourceDeletion');
      return true;
    },
    40,
    async () => ({ status: 'confirmed', step: 'verify' }),
  );

  assert.equal(result, null);
  assert.deepEqual(events, ['enter:relisting_delete', 'recordSourceDeletion', 'checkAccount']);
  assert.ok(checkedAt - recordedAt >= 30, `Pause war zu kurz: ${checkedAt - recordedAt}ms`);
});

test('wartet bei verzögertem oder geplantem Relist nach dem Löschen nicht unnötig', async () => {
  const events: string[] = [];
  const startedAt = performance.now();
  const result = await deleteRelistedVintedListing(
    fakeForm(events),
    '11252174269',
    async () => undefined,
    async () => {
      events.push('recordSourceDeletion');
      return false;
    },
    500,
    async () => ({ status: 'confirmed', step: 'verify' }),
  );

  const elapsed = performance.now() - startedAt;
  assert.equal(result?.outcome, 'relisting_deleted');
  assert.deepEqual(events, ['enter:relisting_delete', 'recordSourceDeletion']);
  assert.ok(elapsed < 200, `Verzögerter Relist sollte nicht warten (${elapsed}ms)`);
});
