import '@angular/compiler';
import { describe, it, expect } from 'vitest';
import { DOCUMENT, Injector, runInInjectionContext } from '@angular/core';
import {
  LANDING_HINT_COOKIE,
  LANDING_HINT_MAX_AGE_SECONDS,
  LandingHintService,
  signedOutCookieLine,
  signedInCookieLine,
} from './landing-hint.service';
import { environment } from '../../../environments/environment';

/**
 * Legt einen Dienst mit einem gefaelschten Dokument an und sammelt jede
 * geschriebene Cookie-Zeile ein. Das echte document.cookie in jsdom lehnt
 * fremde Domains ab - hier geht es aber genau darum, was geschrieben wird.
 */
function createServiceWithLog(): { service: LandingHintService; written: string[] } {
  const written: string[] = [];
  const fakeDocument = {
    set cookie(value: string) {
      written.push(value);
    },
    get cookie(): string {
      return written.join('; ');
    },
  } as unknown as Document;

  const injector = Injector.create({ providers: [{ provide: DOCUMENT, useValue: fakeDocument }] });
  const service = runInInjectionContext(injector, () => new LandingHintService());
  return { service, written };
}

describe('Merk-Cookie fuer die Landingpage', () => {
  it('enthaelt keinen Token, sondern nur eine 1', () => {
    expect(signedInCookieLine('.flipbase.de')).toContain(`${LANDING_HINT_COOKIE}=1;`);
  });

  it('gilt fuer die ganze Domain und wird nur verschluesselt uebertragen', () => {
    const line = signedInCookieLine('.flipbase.de') ?? '';
    expect(line).toContain('Domain=.flipbase.de');
    expect(line).toContain('Path=/');
    expect(line).toContain('Secure');
    expect(line).toContain('SameSite=Lax');
  });

  it('laeuft nach 7 Tagen ab - gleitend wie die Inaktivitaetsgrenze, nicht die 30-Tage-Timebox', () => {
    expect(LANDING_HINT_MAX_AGE_SECONDS).toBe(7 * 24 * 60 * 60);
    expect(signedInCookieLine('.flipbase.de')).toContain(`Max-Age=${LANDING_HINT_MAX_AGE_SECONDS}`);
  });

  it('loescht mit derselben Domain, sonst trifft der Browser das Cookie nicht', () => {
    const line = signedOutCookieLine('.flipbase.de') ?? '';
    expect(line).toContain('Domain=.flipbase.de');
    expect(line).toContain('Max-Age=0');
  });

  it('tut ohne eingestellte Domain gar nichts', () => {
    expect(signedInCookieLine('')).toBeNull();
    expect(signedOutCookieLine('')).toBeNull();
  });

  it('der Dienst schreibt genau eine Zeile beim Anmelden', () => {
    // vitest laedt immer die Produktionsumgebung, dort ist die Domain gesetzt.
    expect(environment.landingHintCookieDomain).not.toBe('');

    const { service, written } = createServiceWithLog();
    service.setSignedInHint();

    expect(written).toHaveLength(1);
    expect(written[0]).toBe(signedInCookieLine(environment.landingHintCookieDomain));
  });

  it('der Dienst raeumt das Cookie beim Abmelden wieder weg', () => {
    const { service, written } = createServiceWithLog();
    service.clearSignedInHint();

    expect(written).toHaveLength(1);
    expect(written[0]).toBe(signedOutCookieLine(environment.landingHintCookieDomain));
  });
});
