import type { Page } from 'playwright';
import { hasVisibleVintedChallenge } from './vinted-browser-challenge.ts';

/** Schritte, die Vinted nach dem Absenden einer Registrierung verlangt. */
export type VintedRegistrationStep = 'code' | 'phone_number';

/**
 * `filled`: Der Wert steht im Feld, Vinted bietet dort aber keinen eindeutigen Absendeknopf.
 * Die Person bestätigt dann selbst in der Browseransicht.
 */
export type VintedRegistrationStepResult =
  'submitted' | 'filled' | 'interaction_required' | 'form_unavailable' | 'submission_unconfirmed';

export function isVintedRegistrationStep(value: unknown): value is VintedRegistrationStep {
  return value === 'code' || value === 'phone_number';
}

/** Codes aus E-Mail oder SMS; die Telefonnummer ohne Vorwahl, wie Vinteds Feld sie erwartet. */
export function isVintedRegistrationStepValue(
  step: VintedRegistrationStep,
  value: unknown,
): value is string {
  return (
    typeof value === 'string' &&
    (step === 'code' ? /^[0-9]{4,8}$/.test(value) : /^[0-9]{5,15}$/.test(value))
  );
}

/*
 * Am 07.12.2026 aus Vinteds öffentlich ausgelieferten Seitendateien gelesen:
 * - E-Mail- und SMS-Codes stehen in genau einem Feld mit autocomplete="one-time-code".
 *   Das SMS-Feld ist ein unsichtbar überlagertes Eingabefeld und sendet bei voller Länge
 *   selbst ab; das E-Mail-Feld hat einen Absendeknopf im selben Formular.
 * - Die Telefonnummer steht in input[name="number"] (nur Ziffern); die Ländervorwahl wählt
 *   Vinted selbst passend zum Standort aus.
 */
const fieldSelectors: Record<VintedRegistrationStep, string> = {
  code: 'input[autocomplete="one-time-code"]',
  phone_number: 'input[name="number"][inputmode="numeric"]',
};

/** Trägt einen ausdrücklich eingegebenen Wert genau einmal in Vinteds aktuelles Feld ein. */
export async function submitVintedRegistrationStep(
  page: Page,
  step: VintedRegistrationStep,
  value: string,
  authorize: () => Promise<void>,
): Promise<VintedRegistrationStepResult> {
  if (!isVintedRegistrationStep(step) || !isVintedRegistrationStepValue(step, value))
    return 'form_unavailable';
  const isVintedPage = () => {
    try {
      return new URL(page.url()).origin === 'https://www.vinted.de';
    } catch {
      return false;
    }
  };
  const ready = async () => {
    await authorize();
    if (await hasVisibleVintedChallenge(page)) return 'interaction_required' as const;
    if (!isVintedPage()) return 'form_unavailable' as const;
    return null;
  };
  let submissionStarted = false;
  let reason = 'field_missing';
  try {
    const blocked = await ready();
    if (blocked) return blocked;
    const fields = page.locator(fieldSelectors[step]);
    if ((await fields.count()) !== 1) return report('field_count');
    const field = fields.first();
    // Das SMS-Feld liegt unsichtbar über den Ziffernkästchen; nur die Telefonnummer muss sichtbar sein.
    if (step === 'phone_number' && !(await field.isVisible())) return report('field_hidden');
    if (!(await field.isEnabled())) return report('field_disabled');
    const form = field.locator('xpath=ancestor::form[1]');
    const submit = form.locator('button[type="submit"], input[type="submit"]');
    const submitCount = (await form.count()) === 1 ? await submit.count() : 0;
    if (submitCount > 1) return report('submit_count');
    const blockedBeforeFill = await ready();
    if (blockedBeforeFill) return blockedBeforeFill;
    reason = 'fill';
    submissionStarted = step === 'code' && submitCount === 0;
    await field.fill(value, { force: step === 'code', timeout: 5_000 });
    if (submitCount === 0) {
      if (await hasVisibleVintedChallenge(page)) return 'interaction_required';
      // Der SMS-Code sendet sich bei voller Länge selbst ab; die Nummer bestätigt die Person.
      return step === 'code' ? 'submitted' : 'filled';
    }
    if (!(await submit.isVisible()) || !(await submit.isEnabled())) return 'filled';
    const blockedBeforeSubmit = await ready();
    if (blockedBeforeSubmit) return blockedBeforeSubmit;
    reason = 'submit';
    submissionStarted = true;
    await submit.click({ timeout: 5_000 });
    if (await hasVisibleVintedChallenge(page)) return 'interaction_required';
    return 'submitted';
  } catch {
    if (await hasVisibleVintedChallenge(page).catch(() => false)) return 'interaction_required';
    report(reason);
    // Nach einem unklaren Absenden wird nichts automatisch wiederholt.
    return submissionStarted ? 'submission_unconfirmed' : 'form_unavailable';
  }

  function report(failure: string): 'form_unavailable' {
    try {
      // Nur Schritt, Seitenpfad und Grund, nie eingegebene Werte.
      process.stderr.write(
        `${JSON.stringify({
          event: 'marketplace_registration_step_diagnostic',
          step,
          failure,
          path: isVintedPage() ? new URL(page.url()).pathname : null,
        })}\n`,
      );
    } catch {
      // Eine defekte Logausgabe ändert kein Ergebnis.
    }
    return 'form_unavailable';
  }
}
