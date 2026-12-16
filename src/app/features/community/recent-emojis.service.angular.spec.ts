import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { RecentEmojisService } from './recent-emojis.service';

describe('Zuletzt verwendete Emojis', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
  });

  function setup() {
    const currentUser = signal<{ id: string } | null>({ id: 'first' });
    TestBed.configureTestingModule({
      providers: [{ provide: AuthService, useValue: { currentUser } }],
    });
    return { currentUser, history: TestBed.inject(RecentEmojisService) };
  }

  it('trennt den Verlauf beim Kontowechsel und lädt ihn beim Zurückwechseln', () => {
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key),
      setItem: (key: string, value: string) => saved.set(key, value),
    });
    const { currentUser, history } = setup();
    history.remember('👋🏽');
    currentUser.set({ id: 'second' });
    expect(history.symbols()).toEqual([]);
    history.remember('🚀');
    currentUser.set(null);
    history.remember('🙂');
    expect(history.symbols()).toEqual([]);
    currentUser.set({ id: 'first' });
    expect(history.symbols()).toEqual(['👋🏽']);
    currentUser.set({ id: 'second' });
    expect(history.symbols()).toEqual(['🚀']);
  });

  it('behält bei gesperrtem Speicher die letzte Auswahl zuerst und jede Variante nur einmal', () => {
    const denied = () => {
      throw new DOMException('Gesperrt', 'SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: denied, setItem: denied });
    const { history } = setup();
    history.remember('👋🏽');
    history.remember('👋');
    history.remember('👋🏽');
    expect(history.symbols()).toEqual(['👋🏽', '👋']);
  });
});
