import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../core/services/auth.service';
import { AppDisplayPreferencesService } from '../../../../core/services/app-display-preferences.service';
import { AppSettingsComponent } from './app-settings.component';

let user = signal({ id: 'user-a' });
let preferences: {
  actionOverviewEnabled: ReturnType<typeof signal<boolean>>;
  savedActionOverviewEnabled: ReturnType<typeof signal<boolean>>;
  saving: ReturnType<typeof signal<boolean>>;
  error: ReturnType<typeof signal<string | null>>;
  save: ReturnType<typeof vi.fn>;
};
beforeEach(() => {
  user = signal({ id: 'user-a' });
  preferences = {
    actionOverviewEnabled: signal(false),
    savedActionOverviewEnabled: signal(false),
    saving: signal(false),
    error: signal(null),
    save: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { currentUser: user } },
      { provide: AppDisplayPreferencesService, useValue: preferences },
    ],
  });
});
afterEach(() => TestBed.resetTestingModule());
function create() {
  const component = TestBed.runInInjectionContext(() => new AppSettingsComponent());
  TestBed.tick();
  return component;
}
describe('Persönliche App-Einstellung speichern', () => {
  it('wiederholt nach einem Fehler dieselbe Änderung', () => {
    const component = create();
    expect(component.canSave).toBe(false);
    component.form.controls.enabled.setValue(true);
    component.form.controls.enabled.markAsDirty();
    component.save();
    preferences.actionOverviewEnabled.set(true);
    preferences.saving.set(true);
    TestBed.tick();
    expect(component.canSave).toBe(false);
    preferences.error.set('offline');
    preferences.saving.set(false);
    TestBed.tick();
    expect(component.canSave).toBe(true);
    component.form.controls.enabled.setValue(false);
    expect(component.canSave).toBe(false);
    component.form.controls.enabled.setValue(true);
    component.save();
    expect(preferences.save.mock.calls).toEqual([
      [{ actionOverviewEnabled: true }],
      [{ actionOverviewEnabled: true }],
    ]);
  });
  it('speichert eine geänderte Auswahl erst mit dem Speichern-Aufruf', () => {
    const component = create();
    component.form.controls.enabled.setValue(true);
    component.form.controls.enabled.markAsDirty();
    expect(preferences.save).not.toHaveBeenCalled();
    component.save();
    expect(preferences.save).toHaveBeenCalledWith({ actionOverviewEnabled: true });
  });
  it('behält einen Entwurf bei verzögertem Lesen und setzt ihn nach erfolgreichem Speichern zurück', () => {
    const component = create();
    component.form.controls.enabled.setValue(true);
    component.form.controls.enabled.markAsDirty();
    preferences.actionOverviewEnabled.set(true);
    preferences.saving.set(true);
    TestBed.tick();
    expect(component.form.dirty).toBe(true);
    preferences.savedActionOverviewEnabled.set(true);
    preferences.saving.set(false);
    TestBed.tick();
    expect(component.form.pristine).toBe(true);
    expect(component.canSave).toBe(false);
    expect(component.form.controls.enabled.value).toBe(true);
  });
  it('behält die Auswahl bei Fehlern und verwirft sie bei Nutzerwechsel', () => {
    const component = create();
    component.form.controls.enabled.setValue(true);
    component.form.controls.enabled.markAsDirty();
    preferences.saving.set(true);
    TestBed.tick();
    preferences.error.set('offline');
    preferences.saving.set(false);
    TestBed.tick();
    expect(component.form.dirty).toBe(true);
    user.set({ id: 'user-b' });
    component.save();
    expect(preferences.save).not.toHaveBeenCalled();
    TestBed.tick();
    expect(component.form.pristine).toBe(true);
    expect(component.form.controls.enabled.value).toBe(false);
  });
});
