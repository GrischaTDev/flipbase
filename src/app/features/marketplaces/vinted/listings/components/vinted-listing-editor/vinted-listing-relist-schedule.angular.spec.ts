import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, FormGroup } from '@angular/forms';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emptyVintedListingPhotoOptions } from '../../../photos/models/vinted-listing-photo-options';
import type { VintedListingDraftFields } from './vinted-listing-draft-fields';
import type { VintedListingDraftPhotos } from './vinted-listing-draft-photos';
import type { VintedListingEditorSession } from './vinted-listing-editor-session';
import type { VintedListingFavoriteDiscount } from './vinted-listing-favorite-discount';
import {
  recommendedUnchangedRelistDelayMinutes,
  VintedListingRelistSchedule,
} from './vinted-listing-relist-schedule';

function createScheduleHarness(options: { relisting?: boolean; editingPlan?: boolean } = {}) {
  const changed = signal(0);
  const relistingListing = signal(options.relisting ?? true);
  const editingRelistPlan = signal(options.editingPlan ?? false);
  const plannedJob = signal<{ relistDeletedAt?: string | null } | null>(null);
  const form = new FormGroup({
    title: new FormControl('Nike Vintage Track Jacket', { nonNullable: true }),
    description: new FormControl('Sehr guter Zustand', { nonNullable: true }),
    price: new FormControl('24,90', { nonNullable: true }),
  });
  const favoriteDiscountOverride = signal<number | null>(null);
  const images = signal([
    {
      key: 'photo-1',
      storagePath: 'ws/1/a.jpg',
      fileName: 'photo-1.jpg',
      previewUrl: 'blob:photo-1',
      crop: null as { x: number; y: number; width: number; height: number; rotation: 0 } | null,
    },
  ]);
  const photoOptions = signal(emptyVintedListingPhotoOptions());

  const schedule = TestBed.runInInjectionContext(
    () =>
      new VintedListingRelistSchedule(
        {
          changed,
          relistingListing,
          editingRelistPlan,
          plannedJob,
        } as unknown as VintedListingEditorSession,
        { form } as unknown as VintedListingDraftFields,
        { images, photoOptions } as unknown as VintedListingDraftPhotos,
        { favoriteDiscountOverride } as unknown as VintedListingFavoriteDiscount,
      ),
  );
  return {
    schedule,
    changed,
    relistingListing,
    editingRelistPlan,
    plannedJob,
    form,
    images,
    photoOptions,
  };
}

describe('VintedListingRelistSchedule – Sicherheitshinweis bei unverändertem Relist', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('warnt bei unverändertem Relist unter 5 Minuten Wartezeit und übernimmt die 5-Minuten-Empfehlung', () => {
    const h = createScheduleHarness({ relisting: true });
    h.schedule.rememberSourceBaseline();

    expect(h.schedule.shouldWarnAboutUnchangedRelistDelay(null, 'user-1')).toBe(true);

    h.schedule.relistDelayMinutes.set(3);
    expect(h.schedule.shouldWarnAboutUnchangedRelistDelay(null, 'user-1')).toBe(true);

    h.schedule.applyRecommendedMinimumDelay();
    expect(h.schedule.relistDelayMinutes()).toBe(recommendedUnchangedRelistDelayMinutes);
    expect(h.schedule.relistDelaySeconds()).toBe(300);
    expect(h.schedule.shouldWarnAboutUnchangedRelistDelay(null, 'user-1')).toBe(false);
  });

  it('warnt nicht mehr, sobald Titel, Beschreibung, Preis oder Fotos verändert wurden', () => {
    const h = createScheduleHarness({ relisting: true });
    h.schedule.rememberSourceBaseline();
    expect(h.schedule.shouldWarnAboutUnchangedRelistDelay(null, 'user-1')).toBe(true);

    h.form.controls.title.setValue('Nike Vintage Track Jacket L');
    h.changed.update((v) => v + 1);
    expect(h.schedule.shouldWarnAboutUnchangedRelistDelay(null, 'user-1')).toBe(false);

    // Zurück zum Ausgangstitel, aber geänderte Foto-Option (z. B. Filter): bleibt als geändert erkannt.
    h.form.controls.title.setValue('Nike Vintage Track Jacket');
    h.photoOptions.set({ ...emptyVintedListingPhotoOptions(), filter: 'lighter' });
    h.changed.update((v) => v + 1);
    expect(h.schedule.shouldWarnAboutUnchangedRelistDelay(null, 'user-1')).toBe(false);
  });

  it('warnt nicht bei geplantem Termin, bereits gelöschtem Alt-Inserat oder gesetztem „Nicht mehr anzeigen“-Haken', () => {
    const h = createScheduleHarness({ relisting: true });
    h.schedule.rememberSourceBaseline();

    expect(
      h.schedule.shouldWarnAboutUnchangedRelistDelay(
        {
          scheduledAt: '2026-12-30T15:00:00.000Z',
          timeZone: 'Europe/Berlin',
          latePolicy: 'pause_after_30_minutes',
        },
        'user-1',
      ),
    ).toBe(false);

    h.plannedJob.set({ relistDeletedAt: '2026-12-30T01:25:12.000Z' });
    expect(h.schedule.shouldWarnAboutUnchangedRelistDelay(null, 'user-1')).toBe(false);
    h.plannedJob.set(null);

    h.schedule.dismissUnchangedDelayNotice('user-1');
    expect(h.schedule.shouldWarnAboutUnchangedRelistDelay(null, 'user-1')).toBe(false);
    expect(h.schedule.shouldWarnAboutUnchangedRelistDelay(null, 'user-2')).toBe(true);
  });

  it('stellt im kompakten Relist-Plan-Modus bei Übernahme auf „Verzögert“ mit 5 Minuten um', () => {
    const h = createScheduleHarness({ relisting: false, editingPlan: true });
    h.schedule.rememberBaseline();
    expect(h.schedule.shouldWarnAboutUnchangedRelistDelay(null, 'user-1')).toBe(true);

    h.schedule.applyRecommendedMinimumDelay();
    expect(h.schedule.relistTiming()).toBe('delay');
    expect(h.schedule.relistMinutes()).toBe(5);
    expect(h.schedule.relistDelaySeconds()).toBe(300);
    expect(h.schedule.shouldWarnAboutUnchangedRelistDelay(null, 'user-1')).toBe(false);
  });
});
