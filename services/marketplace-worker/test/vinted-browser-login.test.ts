import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { submitVintedLogin, type VintedLoginDiagnosticEvent } from '../src/vinted-browser-login.ts';

const submitSelector = 'form:has(input[name="username"]) button[type="submit"]';

function pageFixture(origin = 'https://www.vinted.de', missingForm = false) {
  const actions: string[] = [];
  const page = {
    url: () => `${origin}/member/login/email`,
    evaluate: async () => false,
    goto: async (url: string) => {
      actions.push(url);
    },
    addLocatorHandler: async () => undefined,
    removeLocatorHandler: async () => undefined,
    locator: (selector: string) => ({
      count: async () => (missingForm ? 0 : 1),
      isVisible: async () => !missingForm && selector !== '#onetrust-reject-all-handler',
      waitFor: async () => {
        if (missingForm) throw new Error('timeout');
      },
      fill: async (value: string) => {
        actions.push(`${selector}:${value}`);
      },
      click: async () => {
        if (selector === submitSelector) actions.push('submit');
      },
    }),
  } as unknown as Page;
  return { page, actions };
}

test('submits credentials once to the fixed Vinted login form', async () => {
  const { page, actions } = pageFixture();
  assert.equal(
    await submitVintedLogin(page, { username: 'own-test', password: 'synthetic' }),
    'submitted',
  );
  assert.deepEqual(actions, [
    'https://www.vinted.de/member/login/email',
    'input[name="username"]:own-test',
    'input[name="password"][type="password"]:synthetic',
    'submit',
  ]);
});

test('detects a visible human check before entering or submitting credentials', async () => {
  const { page, actions } = pageFixture();
  page.evaluate = (async () => true) as unknown as Page['evaluate'];
  assert.equal(
    await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }),
    'interaction_required',
  );
  assert.deepEqual(actions, ['https://www.vinted.de/member/login/email']);
});

test('never enters credentials after a redirect to another origin', async () => {
  const { page, actions } = pageFixture('https://untrusted.example');
  assert.equal(
    await submitVintedLogin(page, { username: 'own-test', password: 'synthetic' }),
    'form_unavailable',
  );
  assert.equal(actions.length, 1);
});

test('leaves an unexpected form or challenge for the user without entering credentials', async () => {
  const { page, actions } = pageFixture(undefined, true);
  assert.equal(
    await submitVintedLogin(page, { username: 'own-test', password: 'synthetic' }),
    'form_unavailable',
  );
  assert.equal(actions.length, 1);
});

test('does not repeat submission or expose credentials on an ambiguous error', async () => {
  const { page } = pageFixture();
  let submissions = 0;
  const locate = page.locator.bind(page);
  page.locator = ((selector: string) =>
    selector === submitSelector
      ? {
          count: async () => 1,
          isVisible: async () => true,
          waitFor: async () => undefined,
          click: async () => {
            submissions++;
            throw new Error('synthetic-secret');
          },
        }
      : locate(selector)) as unknown as Page['locator'];
  assert.equal(
    await submitVintedLogin(page, { username: 'own-test', password: 'synthetic-secret' }),
    'submission_unconfirmed',
  );
  assert.equal(submissions, 1);
});

test('rechecks permission after navigation before sending credentials', async () => {
  const { page, actions } = pageFixture();
  let checks = 0;
  const result = await submitVintedLogin(
    page,
    { username: 'synthetic', password: 'synthetic' },
    async () => {
      if (++checks > 1) throw new Error('expired');
    },
  );
  assert.equal(result, 'form_unavailable');
  assert.equal(actions.length, 1);
});

test('emits privacy-preserving phase diagnostics distinguishing pre-submit block, submitted, and unknown outcomes', async () => {
  const events: VintedLoginDiagnosticEvent[] = [];
  const secretCredentials = { username: 'secret-user-name', password: 'secret-password-value' };

  const preSubmit = pageFixture();
  preSubmit.page.evaluate = (async () => true) as unknown as Page['evaluate'];
  assert.equal(
    await submitVintedLogin(preSubmit.page, secretCredentials, undefined, (event) =>
      events.push(event),
    ),
    'interaction_required',
  );

  const submitted = pageFixture();
  assert.equal(
    await submitVintedLogin(submitted.page, secretCredentials, undefined, (event) =>
      events.push(event),
    ),
    'submitted',
  );

  const unconfirmed = pageFixture();
  const locate = unconfirmed.page.locator.bind(unconfirmed.page);
  unconfirmed.page.locator = ((selector: string) =>
    selector === submitSelector
      ? {
          count: async () => 1,
          isVisible: async () => true,
          waitFor: async () => undefined,
          click: async () => {
            throw new Error('ambiguous-network-reset');
          },
        }
      : locate(selector)) as unknown as Page['locator'];
  assert.equal(
    await submitVintedLogin(unconfirmed.page, secretCredentials, undefined, (event) =>
      events.push(event),
    ),
    'submission_unconfirmed',
  );

  assert.equal(events.length, 3);
  assert.equal(events[0]?.phase, 'goto_login');
  assert.equal(events[0]?.submissionAttempts, 0);
  assert.equal(events[0]?.submissionStarted, false);
  assert.equal(events[0]?.responseConfirmed, true);
  assert.equal(events[0]?.outcome, 'interaction_required');
  assert.equal(events[0]?.abortKind, 'interaction_required');

  assert.equal(events[1]?.phase, 'post_submit');
  assert.equal(events[1]?.submissionAttempts, 1);
  assert.equal(events[1]?.submissionStarted, true);
  assert.equal(events[1]?.responseConfirmed, false);
  assert.equal(events[1]?.outcome, 'submitted');
  assert.equal(events[1]?.abortKind, 'none');

  assert.equal(events[2]?.phase, 'submit_started');
  assert.equal(events[2]?.submissionAttempts, 1);
  assert.equal(events[2]?.submissionStarted, true);
  assert.equal(events[2]?.responseConfirmed, false);
  assert.equal(events[2]?.outcome, 'unknown');
  assert.equal(events[2]?.abortKind, 'error');

  assert.equal(new Set(events.map((event) => event.attemptId)).size, 3);
  const serialized = JSON.stringify(events);
  assert.equal(serialized.includes('secret-user-name'), false);
  assert.equal(serialized.includes('secret-password-value'), false);
  assert.equal(serialized.includes('vinted.de'), false);
  assert.equal(serialized.includes('http'), false);
});
