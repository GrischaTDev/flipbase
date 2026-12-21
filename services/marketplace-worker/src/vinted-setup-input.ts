import type { Page } from 'playwright';
import type { BrowserConnection } from './cloud-browser-contracts.ts';
import {
  readVintedIdentityStatus,
  VintedLoginPendingError,
  VintedLoginRejectedError,
} from './vinted-browser-reader.ts';
import { observeLoginPage, parseLoginObservation } from './vinted-login-observation.ts';

// Auch auf der öffentlichen Startseite kann die private Kontoabfrage 403 liefern.
// Weder der Status noch ein Cookie-Banner allein belegen eine Anmeldeseite.
async function publicLoginVisible(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const path = location.pathname;
    if (
      location.origin !== 'https://www.vinted.de' ||
      ![
        '/',
        '/member/signup/select_type',
        '/member/register/select_type',
        '/member/login/select_type',
        '/member/login',
        '/member/login/email',
        '/member/register/email',
      ].includes(path)
    )
      return false;
    const visible = (element: Element | null) => {
      if (!element?.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        return false;
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0;
    };
    if (
      Array.from(
        document.querySelectorAll('header a[href="/inbox"], header a[href="/settings/profile"]'),
      ).some(visible)
    )
      return false;
    // Der Header verlinkt auf signup, die Auswahl selbst verwendet Schaltflächen.
    if (path === '/member/register/select_type' || path === '/member/login/select_type') {
      const mode = path === '/member/register/select_type' ? 'register' : 'login';
      const choices = document.querySelectorAll(
        `[role="button"][data-testid="auth-select-type--${mode}-switch"], [role="button"][data-testid="auth-select-type--${mode}-email"]`,
      );
      if (Array.from(choices).some(visible)) return true;
      if (mode === 'register') return false;
    }
    const link = document.querySelector<HTMLAnchorElement>(
      'header a[data-testid="header--login-button"]',
    );
    if (
      link &&
      link.origin === location.origin &&
      link.pathname === '/member/signup/select_type' &&
      visible(link)
    )
      return true;
    if (path === '/member/login/select_type' || path === '/member/signup/select_type')
      return visible(
        document.querySelector(
          'a[href="/member/login/email"], a[href="/member/login/select_type"], a[href="/member/register/email"]',
        ),
      );
    if (path !== '/member/login/email' && path !== '/member/register/email') return false;
    const form = document.querySelector('input[name="password"][type="password"]')?.closest('form');
    return (
      !!form &&
      visible(form.querySelector('input[name="password"]')) &&
      visible(
        form.querySelector(
          path === '/member/login/email' ? 'input[name="username"]' : 'input[name="login"]',
        ),
      ) &&
      visible(form.querySelector('button[type="submit"]'))
    );
  });
}

/** Nur die unveränderte Gastseite darf eine Freigabe für weitere Eingaben nutzen. */
export function createSetupInputGuard(connection: BrowserConnection) {
  let guest: Page | undefined;
  let needsVisibleLogin = false;

  function revoke() {
    if (!guest) return;
    guest.off('framenavigated', revoke);
    guest.off('close', revoke);
    guest.context().off('page', revoke);
    guest.context().off('request', revoke);
    guest.context().off('response', revoke);
    guest = undefined;
  }

  function remember(page: Page, requireLogin = false) {
    guest = page;
    needsVisibleLogin = requireLogin;
    page.on('framenavigated', revoke);
    page.on('close', revoke);
    page.context().on('page', revoke);
    page.context().on('request', revoke);
    page.context().on('response', revoke);
  }

  function onlyPage() {
    const pages = connection.contexts?.().flatMap((context) => context.pages());
    return pages?.length === 1 ? pages[0] : undefined;
  }

  async function allow(): Promise<boolean> {
    try {
      const page = onlyPage();
      if (!page) {
        revoke();
        return false;
      }
      const address = page.url();
      const stable = () => onlyPage() === page && page.url() === address && !page.isClosed();
      const { view, check } = parseLoginObservation(
        await observeLoginPage(page, connection.version()),
      );
      if (!stable() || view === 'unknown' || check === 'unknown' || check === 'blocked') {
        revoke();
        return false;
      }
      if (view === 'verification' || check !== 'none') {
        revoke();
        return true;
      }

      // Auch bei unverändertem Formular kann inzwischen eine Sitzung vorliegen.
      if (guest === page) {
        const cookies = await page.context().cookies('https://www.vinted.de/api/v2/users/current');
        const stillPublic = !needsVisibleLogin || (await publicLoginVisible(page));
        if (
          stillPublic &&
          guest === page &&
          stable() &&
          !cookies.some(({ name }) => name === 'access_token_web' || name === 'refresh_token_web')
        )
          return true;
      }
      revoke();
      if (!stable()) return false;
      try {
        const identity = await readVintedIdentityStatus(page);
        if (identity !== 'forbidden' || !stable()) return false;
        if (!(await publicLoginVisible(page)) || !stable()) return false;
        remember(page, true);
        return true;
      } catch (error) {
        if (!(
          error instanceof VintedLoginPendingError || error instanceof VintedLoginRejectedError
        ))
          return false;
        if (!stable()) return false;
        if (['/', '/member/login', '/member/login/email'].includes(new URL(address).pathname))
          remember(page);
        return true;
      }
    } catch {
      revoke();
      return false;
    }
  }
  return { allow, revoke };
}
