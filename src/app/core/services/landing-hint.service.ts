import { DOCUMENT, Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';

/**
 * Merk-Cookie fuer die Landingpage.
 *
 * Landingpage (flipbase.de) und App (app.flipbase.de) sind fuer den Browser
 * getrennte Herkuenfte - die Landingpage kann die Supabase-Sitzung also nicht
 * sehen. Sie traegt ausserdem bewusst kein JavaScript. Deshalb dieser Umweg:
 * Die App hinterlegt ein Cookie auf der gemeinsamen Domain, und Caddy wertet
 * es beim Ausliefern der Seite aus.
 *
 * Im Cookie steht ausschliesslich eine 1. Kein Token, keine Kennung - wer es
 * ausliest, erfaehrt nur, dass hier jemand angemeldet war.
 */
export const LANDING_HINT_COOKIE = 'flipbase_angemeldet';

/**
 * Laufzeit in Sekunden. Absichtlich **nicht** die 30-Tage-Timebox: Das
 * Cookie wird bei jeder Token-Erneuerung neu gesetzt (applySession() laeuft
 * dabei jedes Mal), die Laufzeit rutscht also staendig nach vorn - waehrend
 * die Timebox ab der Anmeldung zaehlt und nicht rutscht. Mit 30 Tagen wuerde
 * ein aktiver Nutzer ein Cookie tragen, das die eigentliche Sitzung um fast
 * 30 Tage ueberlebt. 7 Tage bilden stattdessen die ebenfalls gleitende
 * 7-Tage-Inaktivitaetsgrenze fast genau nach.
 */
export const LANDING_HINT_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

/** Baut die Cookie-Zeile fuer eine bestehende Anmeldung. */
export function signedInCookieLine(domain: string): string | null {
  if (!domain) return null;
  return (
    `${LANDING_HINT_COOKIE}=1; Domain=${domain}; Path=/; Secure; SameSite=Lax; ` +
    `Max-Age=${LANDING_HINT_MAX_AGE_SECONDS}`
  );
}

/**
 * Baut die Zeile, die das Cookie entfernt. Domain und Pfad muessen dabei
 * uebereinstimmen, sonst trifft der Browser das vorhandene Cookie nicht.
 */
export function signedOutCookieLine(domain: string): string | null {
  if (!domain) return null;
  return `${LANDING_HINT_COOKIE}=; Domain=${domain}; Path=/; Secure; SameSite=Lax; Max-Age=0`;
}

@Injectable({
  providedIn: 'root',
})
export class LandingHintService {
  private readonly document = inject(DOCUMENT);
  private readonly domain = environment.landingHintCookieDomain;

  /** Hinterlegt den Hinweis. Ohne eingestellte Domain passiert nichts. */
  setSignedInHint(): void {
    const line = signedInCookieLine(this.domain);
    if (line) this.document.cookie = line;
  }

  /** Entfernt den Hinweis. */
  clearSignedInHint(): void {
    const line = signedOutCookieLine(this.domain);
    if (line) this.document.cookie = line;
  }
}
