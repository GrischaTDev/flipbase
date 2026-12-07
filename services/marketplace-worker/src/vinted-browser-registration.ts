import type { Page } from 'playwright';
import { hasVisibleVintedChallenge } from './vinted-browser-challenge.ts';
import { VintedInteractionRequiredError } from './vinted-browser-reader.ts';

/** Angaben eines neuen, eigenen Vinted-Kontos; werden nie gespeichert. */
export interface VintedRegistrationDetails {
  username: string;
  email: string;
  password: string;
  /** Ausdrückliche Zustimmung der Person zu Vinted-AGB, Datenschutzhinweisen und Mindestalter. */
  termsAccepted: true;
}

export type VintedRegistrationResult =
  'submitted' | 'interaction_required' | 'form_unavailable' | 'submission_unconfirmed';

/** Öffentlich am 06.12.2026 geprüfte Registrierungsseite mit E-Mail. */
export const vintedRegistrationUrl = 'https://www.vinted.de/member/register/email';

/**
 * Füllt Vinteds eigenes Registrierungsformular genau einmal aus und schickt es ab. Der
 * Newsletter bleibt abgewählt. Mensch-Prüfungen, Bestätigungscodes und Fehlermeldungen von
 * Vinted bedient die Person anschließend selbst in der sichtbaren Browseransicht.
 */
export async function submitVintedRegistration(
  page: Page,
  details: VintedRegistrationDetails,
  authorize: () => Promise<void> = async () => undefined,
): Promise<VintedRegistrationResult> {
  if (details.termsAccepted !== true) throw new Error('Zustimmung zu den Vinted-AGB fehlt');
  const isRegistrationPage = () => {
    const url = new URL(page.url());
    return url.origin === 'https://www.vinted.de' && url.pathname === '/member/register/email';
  };
  const cookieButton = page.locator('#onetrust-reject-all-handler');
  let handlerAdded = false;
  let submissionStarted = false;
  let currentStep = 'init';
  const authorizeRegistrationPage = async () => {
    await authorize();
    if (await hasVisibleVintedChallenge(page)) throw new VintedInteractionRequiredError();
    if (!isRegistrationPage()) throw new Error('Unerwartete Registrierungsseite');
  };
  const dismissCookies = async () => {
    await authorizeRegistrationPage();
    // „Notwendige auswählen“, wie bei der Anmeldung.
    await cookieButton.click({ timeout: 5_000 });
    await cookieButton.waitFor({ state: 'hidden', timeout: 5_000 });
  };
  try {
    currentStep = 'authorize_init';
    await authorize();
    currentStep = 'goto_registration';
    await page.goto(vintedRegistrationUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    await authorize();
    if (await hasVisibleVintedChallenge(page)) return 'interaction_required';
    currentStep = 'authorize_page';
    await authorizeRegistrationPage();
    currentStep = 'dismiss_cookies';
    try {
      if (await cookieButton.isVisible()) {
        await dismissCookies();
      } else {
        await cookieButton.waitFor({ state: 'visible', timeout: 2_000 });
        await dismissCookies();
      }
    } catch {
      // Kein Cookie-Banner erschienen
    }
    await page.addLocatorHandler(cookieButton, dismissCookies);
    handlerAdded = true;
    currentStep = 'wait_controls';
    const username = page.locator('input[name="login"]');
    const email = page.locator('input[name="email"]');
    const password = page.locator('input[name="password"][type="password"]');
    // Vinted blendet die echten Kästchen durchsichtig über eigene Symbole.
    const newsletter = page.locator('input[name="subscribeToNewsletter"][type="checkbox"]');
    const terms = page.locator('input[name="agreeRules"][type="checkbox"]');
    // Der Cloud-Browser zeigt Vinted je nach Profil auf Deutsch oder Englisch.
    const submit = page.locator('form:has(input[name="login"]) button[type="submit"]');
    for (const control of [username, email, password, terms, submit]) {
      await control.waitFor({ state: 'attached', timeout: 10_000 });
    }
    currentStep = 'fill_username';
    await authorizeRegistrationPage();
    await username.fill(details.username, { timeout: 5_000 });
    currentStep = 'fill_email';
    await authorizeRegistrationPage();
    await email.fill(details.email, { timeout: 5_000 });
    currentStep = 'fill_password';
    await authorizeRegistrationPage();
    await password.fill(details.password, { timeout: 5_000 });
    currentStep = 'newsletter';
    await authorizeRegistrationPage();
    if ((await newsletter.count()) > 0) await newsletter.uncheck({ force: true, timeout: 5_000 });
    currentStep = 'terms';
    await authorizeRegistrationPage();
    await terms.check({ force: true, timeout: 5_000 });
    currentStep = 'submit_click';
    await authorizeRegistrationPage();
    submissionStarted = true;
    await submit.click({ timeout: 5_000 });
    if (await hasVisibleVintedChallenge(page)) return 'interaction_required';
    return 'submitted';
  } catch (error) {
    let challengeDetected = error instanceof VintedInteractionRequiredError;
    try {
      challengeDetected ||= await hasVisibleVintedChallenge(page);
    } catch {
      // Fehler bei der Diagnoseabfrage nicht weiterwerfen
    }
    try {
      process.stderr.write(
        `${JSON.stringify({
          event: 'marketplace_registration_diagnostic',
          step: currentStep,
          challengeDetected,
          submissionStarted,
        })}\n`,
      );
    } catch {
      // Eine defekte Logausgabe verändert keinen Registrierungsstatus.
    }
    if (challengeDetected) return 'interaction_required';
    return submissionStarted ? 'submission_unconfirmed' : 'form_unavailable';
  } finally {
    if (handlerAdded) await page.removeLocatorHandler(cookieButton).catch(() => undefined);
  }
}
