import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  executeBrowserAction,
  isolatedBrowserActions,
  validateBrowserResult,
} from '../src/isolated-browser-actions.ts';
import { vintedListingStillProcessing } from '../src/vinted-browser-listing-state.ts';
import type { BrowserInfo } from '../src/cloud-browser-contracts.ts';

test('only Vinted review alerts on the own listing keep a publication in review', () => {
  const item = { id: 98765, user_id: 123 };
  assert.equal(
    vintedListingStillProcessing(
      { ...item, item_alert: { item_alert_type: 'delayed_publication' } },
      '123',
      '98765',
    ),
    true,
  );
  assert.equal(
    vintedListingStillProcessing(
      { ...item, item_alert_type: 'delayed_publication' },
      '123',
      '98765',
    ),
    true,
  );
  assert.equal(vintedListingStillProcessing(item, '123', '98765'), false);
  assert.equal(vintedListingStillProcessing({ ...item, id: 98766 }, '123', '98765'), null);
  assert.equal(vintedListingStillProcessing({ ...item, user_id: 124 }, '123', '98765'), null);
  assert.equal(vintedListingStillProcessing(null, '123', '98765'), null);
  assert.equal(vintedListingStillProcessing([item], '123', '98765'), null);
});

test('isolated publication state read passes the title and accepts only known states', async () => {
  const calls: unknown[] = [];
  let value: unknown = 'processing';
  const browser = isolatedBrowserActions({
    request: async (input) => {
      calls.push(input);
      if (input.action === 'start') return { id: '00000000-0000-0000-0000-000000000001' };
      if (input.action === 'poll') return { kind: 'result', value };
      return null;
    },
  });
  assert.equal(
    await browser.readListingPublicationState!('123', '98765', 'Strickjacke', () =>
      Promise.resolve(),
    ),
    'processing',
  );
  assert.ok(
    calls.some((input) =>
      JSON.stringify(input).includes(
        '"name":"readListingPublicationState","arguments":["123","98765","Strickjacke"]',
      ),
    ),
  );
  value = 'hidden';
  await assert.rejects(
    browser.readListingPublicationState!('123', '98765', 'Strickjacke', () => Promise.resolve()),
  );
  assert.equal(validateBrowserResult('readListingPublicationState', 'active'), 'active');
  assert.throws(() => validateBrowserResult('readListingPublicationState', { state: 'active' }));
});

test('publication state read rejects malformed arguments before invoking the browser', async () => {
  let reads = 0;
  const browser = {
    version: () => 'fixture',
    readListingPublicationState: () => {
      reads++;
      return Promise.resolve('active');
    },
  } as unknown as BrowserInfo;
  for (const argumentsList of [
    ['123', '98765'],
    ['123', '98765/edit', 'Titel'],
    ['0123', '98765', 'Titel'],
    ['123', '98765', 42],
    ['123', '98765', 'Titel', 'extra'],
  ])
    await assert.rejects(
      executeBrowserAction(
        browser,
        { name: 'readListingPublicationState', arguments: argumentsList },
        () => Promise.resolve(),
        () => Promise.resolve(),
      ),
    );
  assert.equal(reads, 0);
  assert.equal(
    await executeBrowserAction(
      browser,
      { name: 'readListingPublicationState', arguments: ['123', '98765', 'Titel'] },
      () => Promise.resolve(),
      () => Promise.resolve(),
    ),
    'active',
  );
  assert.equal(reads, 1);
});
