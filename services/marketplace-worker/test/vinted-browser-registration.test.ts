import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import {
  submitVintedRegistration,
  vintedRegistrationUrl,
  type VintedRegistrationDetails,
} from '../src/vinted-browser-registration.ts';

const details: VintedRegistrationDetails = {
  username: 'synthetic1',
  email: 'synthetic@example.com',
  password: 'secret12',
  termsAccepted: true,
};

function pageFixture(missingForm = false) {
  const actions: string[] = [];
  const control = (selector: string) => ({
    count: async () => (missingForm ? 0 : 1),
    isVisible: async () => !missingForm && selector !== '#onetrust-reject-all-handler',
    waitFor: async () => {
      // Kein Cookie-Banner in dieser Attrappe.
      if (missingForm || selector === '#onetrust-reject-all-handler') throw new Error('timeout');
    },
    fill: async (value: string) => {
      actions.push(`${selector}:${value}`);
    },
    check: async () => {
      actions.push(`check:${selector}`);
    },
    uncheck: async () => {
      actions.push(`uncheck:${selector}`);
    },
    click: async () => {
      actions.push('submit');
    },
  });
  const page = {
    url: () => vintedRegistrationUrl,
    evaluate: async () => false,
    goto: async (url: string) => {
      actions.push(url);
    },
    addLocatorHandler: async () => undefined,
    removeLocatorHandler: async () => undefined,
    locator: control,
    getByRole: () => control('submit'),
  } as unknown as Page;
  return { page, actions };
}

test('fills the fixed Vinted registration form once in order', async () => {
  const { page, actions } = pageFixture();
  assert.equal(await submitVintedRegistration(page, details), 'submitted');
  assert.deepEqual(actions, [
    vintedRegistrationUrl,
    'input[name="login"]:synthetic1',
    'input[name="email"]:synthetic@example.com',
    'input[name="password"][type="password"]:secret12',
    'uncheck:input[name="subscribeToNewsletter"][type="checkbox"]',
    'check:input[name="agreeRules"][type="checkbox"]',
    'submit',
  ]);
});

test('stops before entering anything when a human check is visible', async () => {
  const { page, actions } = pageFixture();
  page.evaluate = (async () => true) as unknown as Page['evaluate'];
  assert.equal(await submitVintedRegistration(page, details), 'interaction_required');
  assert.deepEqual(actions, [vintedRegistrationUrl]);
});

test('reports a missing form without submitting', async () => {
  const { page, actions } = pageFixture(true);
  assert.equal(await submitVintedRegistration(page, details), 'form_unavailable');
  assert.equal(actions.includes('submit'), false);
});

test('refuses to register without accepted terms', async () => {
  const { page, actions } = pageFixture();
  await assert.rejects(
    submitVintedRegistration(page, {
      ...details,
      termsAccepted: false as unknown as true,
    }),
  );
  assert.deepEqual(actions, []);
});
