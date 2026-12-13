import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import type { ActivatedRouteSnapshot } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { routeHasUnsavedEntry, UnsavedEntryLockService } from './unsaved-entry-lock.service';

function snapshot(
  options: {
    canDeactivate?: unknown[];
    unsavedEntryLocked?: boolean;
    firstChild?: ActivatedRouteSnapshot | null;
  } = {},
): ActivatedRouteSnapshot {
  return {
    data: options.unsavedEntryLocked ? { unsavedEntryLocked: true } : {},
    routeConfig: { canDeactivate: options.canDeactivate ?? [] },
    firstChild: options.firstChild ?? null,
  } as unknown as ActivatedRouteSnapshot;
}

describe('Schutz ungespeicherter Eingaben', () => {
  it('sperrt auf Seiten mit dem Unsaved-Entry-Guard', () => {
    expect(routeHasUnsavedEntry(snapshot({ canDeactivate: [() => true] }))).toBe(true);
  });

  it('erkennt den Guard auch in einer untergeordneten Route', () => {
    expect(
      routeHasUnsavedEntry(snapshot({ firstChild: snapshot({ unsavedEntryLocked: true }) })),
    ).toBe(true);
  });

  it('sperrt normale Übersichtsseiten nicht', () => {
    expect(routeHasUnsavedEntry(snapshot())).toBe(false);
  });

  it('hält manuelle Erfassungsdialoge bis zum letzten Release gesperrt', () => {
    const injector = Injector.create({ providers: [] });
    const service = runInInjectionContext(injector, () => new UnsavedEntryLockService());

    const releaseFirst = service.acquire();
    const releaseSecond = service.acquire();

    expect(service.locked()).toBe(true);
    releaseFirst();
    expect(service.locked()).toBe(true);
    releaseSecond();
    expect(service.locked()).toBe(false);
    releaseSecond();
    expect(service.locked()).toBe(false);
  });
});
