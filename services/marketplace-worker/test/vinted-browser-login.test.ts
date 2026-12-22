import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errors, type Page } from 'playwright';
import { submitVintedLogin, type VintedLoginDiagnosticEvent } from '../src/vinted-browser-login.ts';
import { createVintedDesktopInput, type VintedLoginDesktop } from '../src/vinted-desktop-input.ts';

const submitSelector = 'form:has(input[name="username"]) button[type="submit"]';
const usernameSelector = 'input[name="username"]';
const passwordSelector = 'input[name="password"][type="password"]';
const cookieSelector = '#onetrust-reject-all-handler';
const loginUrl = 'https://www.vinted.de/member/login/email';
const verificationUrl = 'https://www.vinted.de/member/login/2fa';

function pageFixture(origin = 'https://www.vinted.de', missingForm = false) {
  const actions: string[] = [];
  const values = new Map<string, string>();
  const selectedFields = new Set<string>();
  let address = 'about:blank';
  const page = {
    url: () => address,
    evaluate: async () => false,
    goto: async (url: string) => {
      actions.push(url);
      address = `${origin}/member/login/email`;
    },
    waitForURL: async () => {
      throw new errors.TimeoutError('No matching navigation');
    },
    addLocatorHandler: async () => undefined,
    removeLocatorHandler: async () => undefined,
    locator: (selector: string) => ({
      and() {
        return this;
      },
      count: async () => (missingForm ? 0 : 1),
      isVisible: async () => !missingForm && selector !== '#onetrust-reject-all-handler',
      waitFor: async (options?: { state?: string }) => {
        if (missingForm || (selector === cookieSelector && options?.state === 'visible'))
          throw new errors.TimeoutError('Element did not become visible');
      },
      press: async (key: string) => {
        if (key === 'ControlOrMeta+A') selectedFields.add(selector);
        if (key === 'Backspace') {
          values.set(
            selector,
            selectedFields.has(selector) ? '' : (values.get(selector) ?? '').slice(0, -1),
          );
          selectedFields.delete(selector);
        }
      },
      pressSequentially: async (value: string) => {
        values.set(selector, (values.get(selector) ?? '') + value);
        actions.push(`${selector}:${value}`);
      },
      inputValue: async () => values.get(selector) ?? '',
      blur: async () => undefined,
      click: async () => {
        if (selector === submitSelector) actions.push('submit');
      },
    }),
  } as unknown as Page;
  return { page, actions, values };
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

test('never falls back to Playwright credential input when native login controls are unavailable', async () => {
  const { page, actions } = pageFixture();
  const diagnostics: VintedLoginDiagnosticEvent[] = [];
  assert.equal(
    await submitVintedLogin(
      page,
      { username: 'private-member', password: 'private-password' },
      undefined,
      (event) => diagnostics.push(event),
      undefined,
      {},
    ),
    'form_unavailable',
  );
  assert.deepEqual(actions, [loginUrl]);
  assert.equal(diagnostics.at(-1)?.submissionStarted, false);
  assert.equal(diagnostics.at(-1)?.submissionAttempts, 0);
  assert.doesNotMatch(JSON.stringify(diagnostics), /private-member|private-password/);
});

test('reuses an open login form and replaces existing values after one interrupted selection', async () => {
  const { page, actions, values } = pageFixture();
  page.url = () => loginUrl;
  values.set(usernameSelector, 'previous-user');
  values.set(passwordSelector, 'previous-password');
  const credentials = { username: 'replacement-user', password: 'replacement-password' };
  let selectionInterrupted = false;
  const locate = page.locator.bind(page);
  page.locator = ((selector: string) => {
    const control = locate(selector);
    if (selector !== usernameSelector) return control;
    return {
      ...control,
      press: async (key: string) => {
        if (key === 'Backspace' && !selectionInterrupted) {
          // Ein zwischenzeitlich fokussierter Cookiebutton lässt die erste Löschung ins Leere laufen.
          selectionInterrupted = true;
          return;
        }
        await control.press(key);
      },
    };
  }) as Page['locator'];

  assert.equal(await submitVintedLogin(page, credentials), 'submitted');
  assert.equal(selectionInterrupted, true);
  assert.equal(values.get(usernameSelector), credentials.username);
  assert.equal(values.get(passwordSelector), credentials.password);
  assert.deepEqual(actions, [
    `${usernameSelector}:${credentials.username}`,
    `${passwordSelector}:${credentials.password}`,
    'submit',
  ]);
});

test('preserves an already open verification step without navigation or credential actions', async () => {
  const { page, actions } = pageFixture();
  page.url = () => verificationUrl;

  assert.equal(
    await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }),
    'verification_required',
  );
  assert.deepEqual(actions, []);
});

test('does not submit or retry when page logic resets a field after keyboard entry', async () => {
  const { page, actions, values } = pageFixture();
  const events: VintedLoginDiagnosticEvent[] = [];
  const locate = page.locator.bind(page);
  page.locator = ((selector: string) => {
    const control = locate(selector);
    if (selector !== passwordSelector) return control;
    return {
      ...control,
      press: async (key: string) => {
        await control.press(key);
        if (key === 'Tab') values.set(usernameSelector, 'reset-by-page');
      },
    };
  }) as Page['locator'];

  assert.equal(
    await submitVintedLogin(
      page,
      { username: 'synthetic-user', password: 'synthetic-password' },
      undefined,
      (event) => events.push(event),
    ),
    'form_unavailable',
  );
  assert.deepEqual(actions, [
    loginUrl,
    `${usernameSelector}:synthetic-user`,
    `${passwordSelector}:synthetic-password`,
  ]);
  assert.equal(events.at(-1)?.submissionStarted, false);
  assert.equal(events.at(-1)?.submissionAttempts, 0);
});

test('detects a visible human check before entering or submitting credentials', async () => {
  const { page, actions } = pageFixture();
  page.evaluate = (async () => true) as unknown as Page['evaluate'];
  assert.equal(
    await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }),
    'interaction_required',
  );
  assert.deepEqual(actions, []);
});

test('detects a block that appears shortly after the single submit without resubmitting', async () => {
  const { page, actions } = pageFixture();
  let checksAfterSubmit = 0;
  page.evaluate = (async () =>
    actions.includes('submit') && ++checksAfterSubmit >= 3) as unknown as Page['evaluate'];
  assert.equal(
    await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }),
    'interaction_required',
  );
  assert.equal(checksAfterSubmit, 3);
  assert.equal(actions.filter((action) => action === 'submit').length, 1);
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

test('reports verification immediately after one submit with accurate private diagnostics', async () => {
  const { page, actions } = pageFixture();
  const events: VintedLoginDiagnosticEvent[] = [];
  const credentials = {
    username: 'post-submit-user-secret',
    password: 'post-submit-password-secret',
  };
  let address = loginUrl;
  page.url = () => address;
  const locate = page.locator.bind(page);
  page.locator = ((selector: string) => {
    const control = locate(selector);
    if (selector !== submitSelector) return control;
    return {
      ...control,
      click: async () => {
        await control.click();
        address = verificationUrl;
      },
    };
  }) as Page['locator'];

  assert.equal(
    await submitVintedLogin(page, credentials, undefined, (event) => events.push(event)),
    'verification_required',
  );
  assert.equal(actions.filter((action) => action === 'submit').length, 1);
  const outcome = events.at(-1);
  assert.ok(outcome);
  assert.equal(outcome.phase, 'post_submit');
  assert.equal(outcome.submissionAttempts, 1);
  assert.equal(outcome.submissionStarted, true);
  assert.equal(outcome.responseConfirmed, true);
  assert.equal(outcome.outcome, 'verification_required');
  assert.equal(outcome.challengeDetected, false);
  assert.equal(outcome.abortKind, 'none');
  const serialized = JSON.stringify(events);
  assert.equal(serialized.includes(credentials.username), false);
  assert.equal(serialized.includes(credentials.password), false);
});

for (const transition of ['form_ready', 'username_filled', 'password_filled'] as const) {
  test(`stops credential actions when verification appears at ${transition}`, async () => {
    const { page, actions } = pageFixture();
    let address = loginUrl;
    page.url = () => address;
    const locate = page.locator.bind(page);
    page.locator = ((selector: string) => {
      const control = locate(selector);
      return {
        ...control,
        waitFor: async (options: Parameters<typeof control.waitFor>[0]) => {
          await control.waitFor(options);
          if (selector === submitSelector && transition === 'form_ready') address = verificationUrl;
        },
        pressSequentially: async (value: string) => {
          await control.pressSequentially(value);
          if (
            (selector === usernameSelector && transition === 'username_filled') ||
            (selector === passwordSelector && transition === 'password_filled')
          )
            address = verificationUrl;
        },
      };
    }) as Page['locator'];

    assert.equal(
      await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }),
      'verification_required',
    );
    assert.deepEqual(actions, [
      ...(transition === 'form_ready' ? [] : [`${usernameSelector}:synthetic`]),
      ...(transition === 'password_filled' ? [`${passwordSelector}:synthetic`] : []),
    ]);
  });
}

test('preserves detected verification when a subsequent navigation prevents diagnosis', async () => {
  const { page, actions } = pageFixture();
  let address = loginUrl;
  let executionContextDestroyed = false;
  page.url = () => {
    const currentAddress = address;
    if (currentAddress === verificationUrl) {
      // Die bereits sichtbare 2FA-Seite wechselt unmittelbar nach ihrer Erkennung weiter.
      queueMicrotask(() => {
        address = 'https://www.vinted.de/';
        executionContextDestroyed = true;
      });
    }
    return currentAddress;
  };
  page.evaluate = (async () => {
    if (executionContextDestroyed) throw new Error('Execution context was destroyed');
    return false;
  }) as Page['evaluate'];
  const locate = page.locator.bind(page);
  page.locator = ((selector: string) => {
    const control = locate(selector);
    if (selector !== submitSelector) return control;
    return {
      ...control,
      waitFor: async () => {
        address = verificationUrl;
      },
    };
  }) as Page['locator'];

  assert.equal(
    await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }),
    'verification_required',
  );
  assert.deepEqual(actions, []);
});

test('stops immediately when permission is revoked before dismissing visible cookies', async () => {
  const { page, actions } = pageFixture();
  let permissionRevoked = false;
  const laterControlActions: string[] = [];
  const locate = page.locator.bind(page);
  page.locator = ((selector: string) => {
    const control = locate(selector);
    if (selector === cookieSelector)
      return {
        ...control,
        isVisible: async () => {
          permissionRevoked = true;
          return true;
        },
      };
    return {
      ...control,
      waitFor: async (options: Parameters<typeof control.waitFor>[0]) => {
        if (permissionRevoked) laterControlActions.push(selector);
        await control.waitFor(options);
      },
    };
  }) as Page['locator'];

  assert.equal(
    await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }, async () => {
      if (permissionRevoked) throw new Error('Session permission revoked');
    }),
    'form_unavailable',
  );
  assert.deepEqual(laterControlActions, []);
  assert.deepEqual(actions, [loginUrl]);
});

test('does not continue when a visible cookie banner cannot be dismissed', async () => {
  const { page, actions } = pageFixture();
  const events: VintedLoginDiagnosticEvent[] = [];
  const credentials = { username: 'cookie-user-secret', password: 'cookie-password-secret' };
  const locate = page.locator.bind(page);
  page.locator = ((selector: string) => {
    const control = locate(selector);
    if (selector !== cookieSelector) return control;
    return {
      ...control,
      isVisible: async () => true,
      click: async () => {
        throw new errors.TimeoutError(
          `Cookie dismissal was blocked: ${credentials.username} ${credentials.password}`,
        );
      },
    };
  }) as Page['locator'];

  assert.equal(
    await submitVintedLogin(page, credentials, undefined, (event) => events.push(event)),
    'form_unavailable',
  );
  assert.deepEqual(actions, [loginUrl]);
  assert.ok(events.length > 0);
  const serialized = JSON.stringify(events);
  assert.equal(serialized.includes(credentials.username), false);
  assert.equal(serialized.includes(credentials.password), false);
  assert.equal(serialized.includes('Cookie dismissal was blocked'), false);
});

test('preserves a challenge that appears during session refresh recovery', async () => {
  const { page, actions } = pageFixture(undefined, true);
  let address = loginUrl;
  let challengeVisible = false;
  let cookiesCleared = false;
  page.url = () => address;
  page.evaluate = (async () => challengeVisible) as Page['evaluate'];
  page.waitForURL = (async () => {
    address = 'https://www.vinted.de/session-refresh';
    challengeVisible = true;
  }) as Page['waitForURL'];
  page.context = (() => ({
    clearCookies: async () => {
      cookiesCleared = true;
    },
  })) as Page['context'];

  assert.equal(
    await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }),
    'interaction_required',
  );
  assert.equal(cookiesCleared, false);
  assert.deepEqual(actions, []);
});

for (const state of ['verification', 'challenge'] as const) {
  test(`cancels the pending action without rejecting a late cookie handler for ${state}`, async () => {
    const { page, actions } = pageFixture();
    const events: VintedLoginDiagnosticEvent[] = [];
    const credentials = { username: 'handler-user-secret', password: 'handler-password-secret' };
    let address = loginUrl;
    let challengeVisible = false;
    let handlerActive = false;
    let handlerRejected = false;
    let actionAborted = false;
    let cookieHandler: (() => Promise<void>) | undefined;
    page.url = () => address;
    page.evaluate = (async () => challengeVisible) as Page['evaluate'];
    page.addLocatorHandler = async (locator, callback) => {
      cookieHandler = async () => {
        await callback(locator);
      };
    };
    const locate = page.locator.bind(page);
    page.locator = ((selector: string) => {
      const control = locate(selector);
      if (selector !== passwordSelector) return control;
      return {
        ...control,
        pressSequentially: async (
          value: string,
          options: Parameters<typeof control.pressSequentially>[1],
        ) => {
          handlerActive = true;
          // Wie bei Playwright ist der Callback ein eigener asynchroner Fehlerkanal.
          // Sein Fehler darf nicht stellvertretend das Action-Promise zurückweisen.
          await cookieHandler?.().catch(() => {
            handlerRejected = true;
          });
          handlerActive = false;
          address = 'https://www.vinted.de/';
          challengeVisible = false;
          if (options?.signal?.aborted) {
            actionAborted = true;
            throw new Error('The pending action was aborted');
          }
          await control.pressSequentially(value);
        },
      };
    }) as Page['locator'];

    const result = await submitVintedLogin(
      page,
      credentials,
      async () => {
        if (!handlerActive) return;
        if (state === 'verification') address = verificationUrl;
        else challengeVisible = true;
      },
      (event) => events.push(event),
    );

    assert.equal(handlerRejected, false);
    assert.equal(actionAborted, true);
    assert.equal(
      result,
      state === 'verification' ? 'verification_required' : 'interaction_required',
    );
    assert.deepEqual(actions, [`${usernameSelector}:${credentials.username}`]);
    assert.ok(events.length > 0);
    const serialized = JSON.stringify(events);
    assert.equal(serialized.includes(credentials.username), false);
    assert.equal(serialized.includes(credentials.password), false);
    assert.equal(serialized.includes('The pending action was aborted'), false);
  });
}

test('preserves the diagnostic context through session refresh without resubmitting credentials', async () => {
  const { page, actions } = pageFixture();
  const events: VintedLoginDiagnosticEvent[] = [];
  const context = { attemptId: '00000000-0000-4000-8000-000000000905', elapsedMs: 250 };
  const credentials = { username: 'retry-user-secret', password: 'retry-password-secret' };
  let address = 'about:blank';
  let staleSession = true;
  let cookieResets = 0;
  page.url = () => address;
  page.goto = async (url: string) => {
    actions.push(url);
    address = staleSession ? 'https://www.vinted.de/session-refresh' : loginUrl;
    return null;
  };
  page.waitForURL = async () => undefined;
  page.context = (() => ({
    clearCookies: async () => {
      cookieResets++;
      staleSession = false;
    },
  })) as unknown as Page['context'];

  assert.equal(
    await submitVintedLogin(page, credentials, undefined, (event) => events.push(event), context),
    'submitted',
  );
  assert.equal(cookieResets, 1);
  assert.deepEqual(actions, [
    loginUrl,
    loginUrl,
    `${usernameSelector}:${credentials.username}`,
    `${passwordSelector}:${credentials.password}`,
    'submit',
  ]);
  assert.ok(events.length > 0);
  for (const event of events) {
    assert.equal(event.attemptId, context.attemptId);
    assert.ok(event.elapsedMs >= context.elapsedMs);
  }
  const recovery = events.find((event) => event.phase === 'session_refresh_retry');
  assert.equal(recovery?.submissionAttempts, 0);
  assert.equal(recovery?.submissionStarted, false);
  assert.equal(events.at(-1)?.outcome, 'submitted');
  assert.equal(events.at(-1)?.submissionAttempts, 1);
  assert.equal(events.at(-1)?.submissionStarted, true);
  const serialized = JSON.stringify(events);
  assert.equal(serialized.includes(credentials.username), false);
  assert.equal(serialized.includes(credentials.password), false);
});

for (const clickFails of [false, true]) {
  test(`isolates diagnostic sink errors from a ${clickFails ? 'failed' : 'completed'} submit`, async () => {
    const { page, actions } = pageFixture();
    const locate = page.locator.bind(page);
    page.locator = ((selector: string) => {
      const control = locate(selector);
      if (selector !== submitSelector) return control;
      return {
        ...control,
        click: async () => {
          await control.click();
          if (clickFails) throw new Error('ambiguous-network-reset');
        },
      };
    }) as Page['locator'];
    let diagnosticCalls = 0;

    const result = await submitVintedLogin(
      page,
      { username: 'own-test', password: 'synthetic' },
      undefined,
      () => {
        diagnosticCalls++;
        throw new Error('diagnostic-sink-failure');
      },
    );

    assert.equal(result, clickFails ? 'submission_unconfirmed' : 'submitted');
    assert.equal(diagnosticCalls, 2);
    assert.equal(actions.filter((action) => action === 'submit').length, 1);
    assert.equal(actions.filter((action) => action === loginUrl).length, 1);
  });
}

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

  assert.equal(events.length, 5);
  assert.equal(events[0]?.phase, 'authorize_init');
  assert.equal(events[0]?.submissionAttempts, 0);
  assert.equal(events[0]?.submissionStarted, false);
  assert.equal(events[0]?.responseConfirmed, true);
  assert.equal(events[0]?.outcome, 'interaction_required');
  assert.equal(events[0]?.abortKind, 'interaction_required');

  for (const start of [events[1], events[3]]) {
    assert.equal(start?.phase, 'submit_started');
    assert.equal(start?.submissionAttempts, 1);
    assert.equal(start?.submissionStarted, true);
    assert.equal(start?.responseConfirmed, false);
    assert.equal(start?.challengeDetected, false);
    assert.equal(start?.outcome, 'unknown');
    assert.equal(start?.abortKind, 'none');
  }

  assert.equal(events[2]?.phase, 'post_submit');
  assert.equal(events[2]?.submissionAttempts, 1);
  assert.equal(events[2]?.submissionStarted, true);
  assert.equal(events[2]?.responseConfirmed, false);
  assert.equal(events[2]?.outcome, 'submitted');
  assert.equal(events[2]?.abortKind, 'none');

  assert.equal(events[4]?.phase, 'submit_started');
  assert.equal(events[4]?.submissionAttempts, 1);
  assert.equal(events[4]?.submissionStarted, true);
  assert.equal(events[4]?.responseConfirmed, false);
  assert.equal(events[4]?.outcome, 'unknown');
  assert.equal(events[4]?.abortKind, 'error');

  assert.equal(events[1]?.attemptId, events[2]?.attemptId);
  assert.equal(events[3]?.attemptId, events[4]?.attemptId);
  assert.equal(new Set(events.map((event) => event.attemptId)).size, 3);
  const serialized = JSON.stringify(events);
  assert.equal(serialized.includes('secret-user-name'), false);
  assert.equal(serialized.includes('secret-password-value'), false);
  assert.equal(serialized.includes('vinted.de'), false);
  assert.equal(serialized.includes('http'), false);
});

test('waits briefly for a transient device_check after submit and continues once Vinted completes login', async () => {
  const { page } = pageFixture();
  let address = loginUrl;
  let postSubmitChecks = 0;
  let submitted = false;
  page.url = () => address;
  const locate = page.locator.bind(page);
  page.locator = ((selector: string) => {
    const control = locate(selector);
    if (selector !== submitSelector) return control;
    return {
      ...control,
      click: async () => {
        submitted = true;
        await control.click();
      },
    };
  }) as Page['locator'];
  page.evaluate = (async () => {
    if (!submitted) return false;
    postSubmitChecks++;
    if (postSubmitChecks < 3) return 'device_check';
    address = 'https://www.vinted.de/';
    return false;
  }) as unknown as Page['evaluate'];

  assert.equal(
    await submitVintedLogin(page, { username: 'own-test', password: 'synthetic' }),
    'submitted',
  );
  assert.ok(postSubmitChecks >= 3);
});

test('stops waiting immediately when device_check escalates to a human_check challenge', async () => {
  const { page } = pageFixture();
  let postSubmitChecks = 0;
  let submitted = false;
  page.url = () => loginUrl;
  const locate = page.locator.bind(page);
  page.locator = ((selector: string) => {
    const control = locate(selector);
    if (selector !== submitSelector) return control;
    return {
      ...control,
      click: async () => {
        submitted = true;
        await control.click();
      },
    };
  }) as Page['locator'];
  page.evaluate = (async () => {
    if (!submitted) return false;
    postSubmitChecks++;
    return postSubmitChecks === 1 ? 'device_check' : 'human_check';
  }) as unknown as Page['evaluate'];

  assert.equal(
    await submitVintedLogin(page, { username: 'own-test', password: 'synthetic' }),
    'interaction_required',
  );
  assert.equal(postSubmitChecks, 2);
});

test('waits for device_check rendered inside a captcha-delivery.com interstitial child frame', async () => {
  const { page } = pageFixture();
  let address = loginUrl;
  let postSubmitChecks = 0;
  let submitted = false;
  page.url = () => address;
  const locate = page.locator.bind(page);
  page.locator = ((selector: string) => {
    const control = locate(selector);
    if (selector !== submitSelector) return control;
    return {
      ...control,
      click: async () => {
        submitted = true;
        await control.click();
      },
    };
  }) as Page['locator'];
  page.evaluate = (async () => {
    if (!submitted) return false;
    postSubmitChecks++;
    if (postSubmitChecks < 4) return 'challenge_frame';
    address = 'https://www.vinted.de/';
    return false;
  }) as unknown as Page['evaluate'];
  page.mainFrame = (() => ({
    childFrames: () => [
      {
        url: () => 'https://geo.captcha-delivery.com/interstitial/?initialCid=test',
        frameElement: async () => ({
          isVisible: async () => true,
          dispose: async () => undefined,
        }),
        evaluate: async () => (postSubmitChecks === 1 ? false : 'device_check'),
      },
    ],
  })) as unknown as Page['mainFrame'];

  assert.equal(
    await submitVintedLogin(page, { username: 'own-test', password: 'synthetic' }),
    'submitted',
  );
  assert.ok(postSubmitChecks >= 4);
});

test('aborts immediately for an interactive captcha-delivery.com /captcha/ child frame', async () => {
  const { page } = pageFixture();
  let postSubmitChecks = 0;
  let submitted = false;
  page.url = () => loginUrl;
  const locate = page.locator.bind(page);
  page.locator = ((selector: string) => {
    const control = locate(selector);
    if (selector !== submitSelector) return control;
    return {
      ...control,
      click: async () => {
        submitted = true;
        await control.click();
      },
    };
  }) as Page['locator'];
  page.evaluate = (async () => {
    if (!submitted) return false;
    postSubmitChecks++;
    return 'challenge_frame';
  }) as unknown as Page['evaluate'];
  page.mainFrame = (() => ({
    childFrames: () => [
      {
        url: () => 'https://geo.captcha-delivery.com/captcha/?initialCid=test',
        frameElement: async () => ({
          isVisible: async () => true,
          dispose: async () => undefined,
        }),
        evaluate: async () => false,
      },
    ],
  })) as unknown as Page['mainFrame'];

  assert.equal(
    await submitVintedLogin(page, { username: 'own-test', password: 'synthetic' }),
    'interaction_required',
  );
  assert.ok(postSubmitChecks >= 1);
});

test('waits briefly while a newly mounted captcha-delivery.com frame settles into device_check', async () => {
  const { page } = pageFixture();
  let address = loginUrl;
  let postSubmitChecks = 0;
  let submitted = false;
  page.url = () => address;
  const locate = page.locator.bind(page);
  page.locator = ((selector: string) => {
    const control = locate(selector);
    if (selector !== submitSelector) return control;
    return {
      ...control,
      click: async () => {
        submitted = true;
        await control.click();
      },
    };
  }) as Page['locator'];
  page.evaluate = (async () => {
    if (!submitted) return false;
    postSubmitChecks++;
    if (postSubmitChecks < 5) return 'challenge_frame';
    address = 'https://www.vinted.de/';
    return false;
  }) as unknown as Page['evaluate'];
  page.mainFrame = (() => ({
    childFrames: () => [
      {
        url: () => 'https://geo.captcha-delivery.com/captcha/?initialCid=test',
        frameElement: async () => ({
          isVisible: async () => true,
          dispose: async () => undefined,
        }),
        evaluate: async () => (postSubmitChecks <= 2 ? false : 'device_check'),
      },
    ],
  })) as unknown as Page['mainFrame'];

  assert.equal(
    await submitVintedLogin(page, { username: 'own-test', password: 'synthetic' }),
    'submitted',
  );
  assert.ok(postSubmitChecks >= 5);
});

test('desktop input ignores stale mousemove events from previous pointer positions and nudges on retry', async () => {
  interface SyntheticMouseEvent {
    isTrusted: boolean;
    timeStamp: number;
    clientX: number;
    clientY: number;
  }
  let pointer = { x: 100, y: 100 };
  let clicks = 0;
  let staleDeliveredOnSecond = false;
  let missFirstTargetRead = true;
  const listeners = new Set<(event: SyntheticMouseEvent) => void>();
  const dispatchMove = (x: number, y: number) => {
    const event = { isTrusted: true, timeStamp: performance.now(), clientX: x, clientY: y };
    for (const listener of listeners) listener(event);
  };
  const globalRecord = globalThis as unknown as Record<string, unknown>;
  const previousWindow = globalRecord.window;
  const previousDocument = globalRecord.document;
  const previousHtmlInput = globalRecord.HTMLInputElement;
  const submitElement = {
    isConnected: true,
    matches: () => false,
    closest: () => null,
    contains: (node: unknown) => node === submitElement,
    getBoundingClientRect: () => ({
      x: 600,
      y: 500,
      left: 600,
      top: 500,
      right: 760,
      bottom: 548,
      width: 160,
      height: 48,
    }),
  };
  globalRecord.HTMLInputElement = class {};
  globalRecord.window = {
    addEventListener: (_type: string, handler: (event: SyntheticMouseEvent) => void) =>
      listeners.add(handler),
    removeEventListener: (_type: string, handler: (event: SyntheticMouseEvent) => void) =>
      listeners.delete(handler),
  };
  globalRecord.document = {
    visibilityState: 'visible',
    hasFocus: () => true,
    pointerLockElement: null,
    elementFromPoint: (x: number, y: number) =>
      x >= 600 && x < 760 && y >= 500 && y < 548 ? submitElement : null,
  };
  try {
    const page = {
      bringToFront: async () => undefined,
      evaluateHandle: async <T>(fn: () => T) => {
        const value = fn();
        return {
          evaluate: async <R, A>(step: (target: T, arg: A) => R, arg?: A) => step(value, arg as A),
          dispose: async () => undefined,
        };
      },
    } as unknown as Page;
    const control = {
      waitFor: async () => undefined,
      scrollIntoViewIfNeeded: async () => undefined,
      boundingBox: async () => ({ x: 600, y: 500, width: 160, height: 48 }),
      evaluate: async <R, A>(fn: (element: unknown, arg: A) => R, arg?: A) =>
        fn(submitElement, arg as A),
    } as unknown as ReturnType<Page['locator']>;
    const desktop: VintedLoginDesktop = {
      displaySize: { width: 1280, height: 900 },
      pointerPosition: async () => ({ ...pointer }),
      movePointer: async (x, y) => {
        const previous = { ...pointer };
        // Simuliert ein verspätetes mousemove der vorigen Position, bevor X11 das neue Ziel meldet.
        if (!staleDeliveredOnSecond && previous.x === 320 && previous.y === 540) {
          staleDeliveredOnSecond = true;
          dispatchMove(previous.x, previous.y);
        }
        pointer = { x, y };
        if (missFirstTargetRead && x === 680 && y === 524) {
          missFirstTargetRead = false;
          // Simuliert einen ersten versetzten Messpunkt neben dem Button (z. B. nach Layout-Versatz).
          dispatchMove(550, 524);
          return;
        }
        dispatchMove(x, y);
      },
      clickPointer: async () => {
        clicks++;
      },
      selectAll: async () => undefined,
      type: async () => undefined,
      press: async () => undefined,
    };
    const input = createVintedDesktopInput(page, desktop, {
      authorize: async () => undefined,
      signal: new AbortController().signal,
      timeoutMs: 1_000,
    });
    await input.click(control);
    assert.equal(clicks, 1);
    assert.equal(staleDeliveredOnSecond, true);
    assert.equal(missFirstTargetRead, false);
  } finally {
    if (previousWindow === undefined) delete globalRecord.window;
    else globalRecord.window = previousWindow;
    if (previousDocument === undefined) delete globalRecord.document;
    else globalRecord.document = previousDocument;
    if (previousHtmlInput === undefined) delete globalRecord.HTMLInputElement;
    else globalRecord.HTMLInputElement = previousHtmlInput;
  }
});

test('emits privacy-preserving fixed error detail codes on submit failures without leaking messages', async () => {
  const { page } = pageFixture();
  const events: VintedLoginDiagnosticEvent[] = [];
  const locate = page.locator.bind(page);
  page.locator = ((selector: string) =>
    selector === submitSelector
      ? {
          count: async () => 1,
          isVisible: async () => true,
          waitFor: async () => undefined,
          click: async () => {
            throw new Error('Anmeldefeld wurde nicht mit der Maus erreicht');
          },
        }
      : locate(selector)) as unknown as Page['locator'];
  assert.equal(
    await submitVintedLogin(
      page,
      { username: 'own-test', password: 'secret-password' },
      undefined,
      (event) => events.push(event),
    ),
    'submission_unconfirmed',
  );
  const errorEvent = events.at(-1);
  assert.equal(errorEvent?.abortKind, 'error');
  assert.equal(errorEvent?.detail, 'pointer_missed');
  assert.equal(JSON.stringify(events).includes('secret-password'), false);
});
