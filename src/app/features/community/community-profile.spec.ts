import { describe, expect, it } from 'vitest';
import { communityHandle } from './community-profile';

describe('Automatische Kürzel für Erwähnungen', () => {
  it('bildet aus dem Anzeigenamen ein lesbares Kürzel ohne Sonderzeichen', () => {
    expect(communityHandle(' Zoë Groß ', false)).toBe('zoe_gross');
    expect(communityHandle('Léa ... M.', false)).toBe('lea_m');
  });

  it('hält bei langen Namen auch mit zufälliger Endung die Grenze von 24 Zeichen ein', () => {
    const name = 'a'.repeat(40);
    expect(communityHandle(name, false)).toBe('a'.repeat(24));
    expect(communityHandle(name, true)).toMatch(/^a{17}_[a-f0-9]{6}$/);
  });

  it('vermeidet zu kurze und reservierte Kürzel auch nach der Normalisierung', () => {
    expect(communityHandle('李明', false)).toMatch(/^mitglied_[a-f0-9]{6}$/);
    expect(communityHandle('Jo', false)).toMatch(/^jo_[a-f0-9]{6}$/);
    expect(communityHandle('Ádmin!', false)).toMatch(/^admin_[a-f0-9]{6}$/);
  });
});
