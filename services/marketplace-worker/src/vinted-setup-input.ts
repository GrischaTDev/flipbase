import type { Page } from 'playwright';
import type { BrowserConnection } from './gologin-cloud-browser.ts';
import {
  readVintedAccountIdentity,
  VintedLoginPendingError,
  VintedLoginRejectedError,
} from './vinted-browser-reader.ts';
import { observeLoginPage, parseLoginObservation } from './vinted-login-observation.ts';

/** Nur die unveränderte Gastseite darf eine bestätigte 401 für weitere Eingaben nutzen. */
export function createSetupInputGuard(connection: BrowserConnection) {
  let guest: Page | undefined;

  function revoke() {
    if (!guest) return;
    guest.off('framenavigated', revoke);
    guest.off('close', revoke);
    guest.context().off('page', revoke);
    guest.context().off('request', revoke);
    guest.context().off('response', revoke);
    guest = undefined;
  }

  function remember(page: Page) {
    guest = page;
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
        if (
          guest === page &&
          stable() &&
          !cookies.some(({ name }) => name === 'access_token_web' || name === 'refresh_token_web')
        )
          return true;
      }
      revoke();
      if (!stable()) return false;
      try {
        await readVintedAccountIdentity(page);
        // Weder ein erkanntes Konto noch eine unklare Antwort erlauben Fernbedienung.
        return false;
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
