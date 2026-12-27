import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDeviceViews } from '../utils/clear-device-views';
import { AuthService } from './auth.service';
import { LastKnownValuesService } from './last-known-values.service';
import { WorkspaceService } from './workspace.service';

describe('Zuletzt bekannte Werte', () => {
  const readContext = signal<object | null>(null);
  const currentUser = signal<{ id: string } | null>(null);

  /** Wie nach dem Neuladen der Seite: neuer Dienst, gleicher Gerätespeicher. */
  function restart(): LastKnownValuesService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { currentUser } },
        { provide: WorkspaceService, useValue: { readContext } },
      ],
    });
    return TestBed.inject(LastKnownValuesService);
  }

  beforeEach(() => {
    localStorage.clear();
    currentUser.set({ id: 'user-1' });
    readContext.set({ workspaceId: 'a', role: 'owner' });
  });

  it('verwirft Werte beim Kontowechsel und verspätete Antworten des alten Kontos', () => {
    const values = restart();
    const before = values.currentContext();
    values.store('wallet', 12, before);
    expect(values.read('wallet')).toBe(12);
    readContext.set({ workspaceId: 'b', role: 'owner' });
    expect(values.read('wallet')).toBeNull();
    values.store('wallet', 12, before);
    expect(values.read('wallet')).toBeNull();
  });

  it('übergibt einen vorbereiteten Wert nur einmal und nur frisch', () => {
    vi.useFakeTimers();
    try {
      const values = restart();
      values.store('company', 'A');
      expect(values.takeFresh('company')).toBe('A');
      expect(values.takeFresh('company')).toBeNull();
      values.store('company', 'B');
      vi.advanceTimersByTime(10_001);
      expect(values.takeFresh('company')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('behält nur ausdrücklich gespeicherte Werte über das Neuladen', () => {
    const values = restart();
    values.store('wallet', 12);
    values.storeOnDevice('seat', 999);
    values.storeOnDevice('allowed', false);
    const reloaded = restart();
    expect(reloaded.readFromDevice('wallet')).toBeNull();
    expect(reloaded.readFromDevice('seat')).toBe(999);
    expect(reloaded.readFromDevice('allowed')).toBe(false);
  });

  it('gibt Gerätewerte keiner anderen Person, keinem anderen Konto und keiner anderen Rolle', () => {
    restart().storeOnDevice('seat', 999);
    currentUser.set({ id: 'user-2' });
    expect(restart().readFromDevice('seat')).toBeNull();
    currentUser.set({ id: 'user-1' });
    readContext.set({ workspaceId: 'a', role: 'member' });
    expect(restart().readFromDevice('seat')).toBeNull();
    readContext.set({ workspaceId: 'b', role: 'owner' });
    expect(restart().readFromDevice('seat')).toBeNull();
  });

  it('löscht Gerätewerte beim Abmelden und auf Wunsch einzeln', () => {
    const values = restart();
    values.storeOnDevice('seat', 999);
    values.storeOnDevice('allowed', true);
    values.forget('allowed');
    expect(restart().readFromDevice('allowed')).toBeNull();
    clearDeviceViews();
    expect(restart().readFromDevice('seat')).toBeNull();
    expect(localStorage).toHaveLength(0);
  });

  it('speichert ohne Konto nichts', () => {
    readContext.set(null);
    const values = restart();
    values.storeOnDevice('seat', 999);
    expect(values.readFromDevice('seat')).toBeNull();
    expect(localStorage).toHaveLength(0);
  });
});
