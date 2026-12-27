import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { requestedLoading } from './requested-loading';

describe('requestedLoading', () => {
  it('zeigt nur den Abruf, den der Nutzer angestoßen hat', () => {
    const loading = signal(false);
    const requested = requestedLoading(loading);
    expect(requested()).toBe(false);

    loading.set(true);
    expect(requested()).toBe(false);

    requested.start();
    expect(requested()).toBe(true);
    loading.set(false);
    expect(requested()).toBe(false);

    loading.set(true);
    expect(requested()).toBe(false);
  });

  it('bleibt frei, wenn der Klick keinen Abruf auslöst', () => {
    const loading = signal(false);
    const requested = requestedLoading(loading);
    requested.start();
    expect(requested()).toBe(false);
    loading.set(true);
    expect(requested()).toBe(false);
  });
});
