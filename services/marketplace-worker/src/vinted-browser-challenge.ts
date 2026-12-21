import type { Page } from 'playwright';

export const vintedChallengeKinds = [
  'blocked',
  'vpn_notice',
  'device_check',
  'human_check',
  'challenge_frame',
] as const;
export type VintedChallenge = (typeof vintedChallengeKinds)[number];

/** Nur sichtbare Prüfungen zählen; normale Schutzskripte sind kein Eingabezustand. */
export function detectVisibleVintedChallenge(): VintedChallenge | false {
  let detected: VintedChallenge | false = false;
  const isVisible = (element: Element): boolean => {
    const rectangle = element.getBoundingClientRect();
    if (
      rectangle.width <= 0 ||
      rectangle.height <= 0 ||
      rectangle.bottom <= 0 ||
      rectangle.right <= 0 ||
      rectangle.top >= innerHeight ||
      rectangle.left >= innerWidth
    )
      return false;
    for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0)
        return false;
    }
    return true;
  };
  for (const iframe of Array.from(document.querySelectorAll('iframe')).slice(0, 32)) {
    if (!isVisible(iframe)) continue;
    try {
      const source = new URL(iframe.src, location.href);
      const host = source.hostname;
      if (
        host === 'captcha-delivery.com' ||
        host.endsWith('.captcha-delivery.com') ||
        ((host === 'google.com' || host.endsWith('.google.com') || host === 'www.recaptcha.net') &&
          source.pathname.startsWith('/recaptcha/')) ||
        ((host === 'hcaptcha.com' || host.endsWith('.hcaptcha.com')) &&
          /captcha/i.test(source.pathname)) ||
        ((host === 'geetest.com' || host.endsWith('.geetest.com')) &&
          /captcha|challenge/i.test(source.pathname))
      )
        detected = 'challenge_frame';
    } catch {
      // Eine ungültige Frame-Adresse ist kein Nachweis für eine Prüfung.
    }
  }
  const humanCheck =
    /(?:bist du|sind sie) ein mensch|(?:bestätige|bestätigen sie|überprüfe|überprüfen sie).{0,80}(?:mensch|kein roboter)|ich bin kein roboter|are you (?:a )?human|verify (?:that )?you(?:'re| are) (?:a )?human|i(?:'m| am) not a robot|slide.{0,60}(?:verify|puzzle)|(?:schiebe|ziehe).{0,80}(?:regler|schieberegler|puzzle)/i;
  const messages = document.querySelectorAll(
    'h1, h2, h3, p, label, button, [role="alert"], [role="dialog"], [role="slider"], [aria-label]',
  );
  // Einfache Textblöcke dürfen die bisherigen Dialoge und Warnungen nicht verdrängen.
  const blocks = document.querySelectorAll('div:not(:has(*)):not(:empty)');
  for (const element of [
    ...Array.from(messages).slice(0, 200),
    ...Array.from(blocks).slice(0, 200),
  ]) {
    if (!isVisible(element)) continue;
    const text = element instanceof HTMLElement ? element.innerText : '';
    const message = (
      text.slice(0, 2000) +
      ' ' +
      (element.getAttribute('aria-label') ?? '')
    ).replace(/\s+/g, ' ');
    if (
      /(?:deine|ihre) sitzung wurde (?:blockiert|gesperrt)|your session (?:has been|was) blocked/i.test(
        message,
      )
    )
      return 'blocked';
    if (/(?:vpn\s*\/\s*bot|vpn oder (?:einen )?bot) deaktivieren/i.test(message))
      detected = 'vpn_notice';
    if (detected === 'vpn_notice') continue;
    if (
      /(?:das |dein |ihr )?gerät wird (?:gerade )?(?:überprüft|geprüft)|(?:checking|verifying) your device|your device is being (?:checked|verified)/i.test(
        message,
      )
    )
      detected = 'device_check';
    else if (detected !== 'device_check' && humanCheck.test(message)) detected = 'human_check';
  }
  return detected;
}

export async function readVisibleVintedChallenge(
  page: Pick<Page, 'evaluate'> & Partial<Pick<Page, 'mainFrame'>>,
): Promise<VintedChallenge | false> {
  const result: unknown = await page.evaluate(detectVisibleVintedChallenge);
  if (result === true) return 'human_check';
  let detected: VintedChallenge | false =
    vintedChallengeKinds.find((kind) => kind === result) ?? false;
  if (detected === 'challenge_frame' && typeof page.mainFrame === 'function') {
    for (const frame of page.mainFrame().childFrames().slice(0, 32)) {
      let frameUrl: URL;
      try {
        frameUrl = new URL(frame.url());
      } catch {
        continue;
      }
      if (
        frameUrl.protocol !== 'https:' ||
        !(
          frameUrl.hostname === 'captcha-delivery.com' ||
          frameUrl.hostname.endsWith('.captcha-delivery.com')
        )
      )
        continue;
      let element: Awaited<ReturnType<typeof frame.frameElement>>;
      try {
        element = await frame.frameElement();
      } catch {
        continue;
      }
      try {
        if (!(await element.isVisible())) continue;
        const inner: unknown = await frame.evaluate(detectVisibleVintedChallenge);
        const refined: VintedChallenge | false =
          inner === true
            ? 'human_check'
            : (vintedChallengeKinds.find((kind) => kind === inner) ?? false);
        if (refined) detected = refined;
        else if (/^\/interstitial(?:\/|$)/i.test(frameUrl.pathname)) detected = 'device_check';
        if (detected === 'blocked') break;
      } catch {
        // Ein Frame-Wechsel während der Prüfung darf die Auswertung nicht abbrechen.
      } finally {
        await element.dispose().catch(() => undefined);
      }
    }
  }
  return detected;
}

export async function hasVisibleVintedChallenge(
  page: Pick<Page, 'evaluate'> & Partial<Pick<Page, 'mainFrame'>>,
): Promise<boolean> {
  return (await readVisibleVintedChallenge(page)) !== false;
}
