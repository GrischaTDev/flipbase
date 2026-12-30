import { describe, expect, it } from 'vitest';
import {
  canDiscardFailedRelisting,
  canReleaseUnclearRelisting,
  canResumeRelisting,
  isRelistingAwaitingDecision,
  isVintedListingConfirmationPending,
  canReconcileListingPublication,
  parseVintedListingJob,
  parseVintedListingPermission,
  vintedListingJobLabel,
  vintedRelistingJobLabel,
} from './vinted-listing-job';

const job = {
  id: '9007199254740999',
  workspaceId: 'workspace-a',
  connectionId: '46300000-0000-4000-8000-000000000021',
  draftId: '9007199254740998',
  draftRevision: 3,
  executionMode: 'local',
  externalAccountId: '46301',
  action: 'publish',
  state: 'queued',
  version: 1,
  scheduledAt: '2026-10-10T12:00:00.123456+00:00',
  timeZone: 'Europe/Berlin',
  latePolicy: 'pause_after_30_minutes',
  errorCode: null,
  externalId: null,
  providerState: null,
  verifiedAt: null,
  replacesJobId: null,
  createdAt: '2026-10-09T12:00:00+00:00',
  updatedAt: '2026-10-09T12:00:00+00:00',
};

it('übernimmt den Titelbildausschnitt eines Auftrags und ignoriert unbrauchbare Koordinaten', () => {
  const coverCrop = { x: 0.25, y: 0, width: 0.5, height: 1, rotation: 90 };
  expect(parseVintedListingJob({ ...job, coverCrop }, job.workspaceId).coverCrop).toEqual(
    coverCrop,
  );
  expect(
    parseVintedListingJob({ ...job, coverCrop: { ...coverCrop, width: 1 } }, job.workspaceId)
      .coverCrop,
  ).toBeNull();
});

it('übernimmt die servergebundene Relist-Entry-ID und liest ältere Aufträge ohne Bindung weiter', () => {
  const relistEntryId = '46300000-0000-4000-8000-000000000099';
  expect(parseVintedListingJob({ ...job, relistEntryId }, job.workspaceId).relistEntryId).toBe(
    relistEntryId,
  );
  expect(parseVintedListingJob(job, job.workspaceId).relistEntryId).toBeNull();
  for (const invalid of ['', 'relisting-30', 12])
    expect(() =>
      parseVintedListingJob({ ...job, relistEntryId: invalid }, job.workspaceId),
    ).toThrow();
});

it('bezeichnet Relist-Vorbereitung, bestätigte Wartezeit und tatsächliches Inserieren eindeutig', () => {
  const now = Date.parse('2026-11-03T12:00:00Z');
  const relist = {
    ...parseVintedListingJob(job, job.workspaceId),
    relistExternalId: '123',
    relistDeletedAt: null,
    relistDelaySeconds: 300,
    scheduledAt: '2026-11-03T12:05:00Z',
  };
  for (const state of ['queued', 'claimed', 'writing'] as const)
    expect(vintedRelistingJobLabel({ ...relist, state }, now)).toBe('Wird vorbereitet');
  expect(vintedRelistingJobLabel({ ...relist, relistDeletedAt: '2026-11-03T11:59:00Z' }, now)).toBe(
    'Wird in 5 Minuten relistet',
  );
  expect(
    vintedRelistingJobLabel(
      { ...relist, relistDeletedAt: '2026-11-03T11:59:00Z', state: 'writing' },
      now,
    ),
  ).toBe('Wird inseriert');
  expect(vintedRelistingJobLabel({ ...relist, state: 'failed' }, now)).toBe('Fehlgeschlagen');
});

it('nennt beim wartenden Relist die blockierende ungeklärte Änderung', () => {
  const blockedByActionId = '46300000-0000-4000-8000-000000000077';
  const relist = parseVintedListingJob(
    {
      ...job,
      scheduledAt: null,
      timeZone: null,
      relistExternalId: '123',
      waitReason: 'dependency_unresolved',
      blockedByActionId,
    },
    job.workspaceId,
  );
  expect(relist.waitReason).toBe('dependency_unresolved');
  expect(relist.blockedByActionId).toBe(blockedByActionId);
  expect(vintedRelistingJobLabel(relist, Date.parse('2026-11-03T12:00:00Z'))).toBe(
    'Wartet auf Prüfung der vorherigen Änderung',
  );
  const running = parseVintedListingJob(
    {
      ...job,
      state: 'claimed',
      waitReason: 'dependency_unresolved',
      blockedByActionId: 'kein-uuid',
    },
    job.workspaceId,
  );
  expect(running.waitReason).toBeNull();
  expect(running.blockedByActionId).toBeNull();
});

describe('Vinted-Inserataufträge', () => {
  it('erhält große Kennungen und bezeichnet Annahme nicht als Veröffentlichung', () => {
    const result = parseVintedListingJob(job, 'workspace-a', job.draftId, job.id);
    expect(result.id).toBe('9007199254740999');
    expect(result.scheduledAt).toBe(job.scheduledAt);
    expect(vintedListingJobLabel(result)).toBe('Veröffentlichung beauftragt');
  });
  it('verwirft fremde Kontexte, gerundete Kennungen und unbekannte Auftragsarten', () => {
    expect(() => parseVintedListingJob(job, 'workspace-b')).toThrow();
    expect(() => parseVintedListingJob(job, 'workspace-a', '42')).toThrow();
    expect(() => parseVintedListingJob(job, 'workspace-a', job.draftId, '42')).toThrow();
    for (const change of [
      { id: Number('9007199254740999') },
      { draftId: '01' },
      { externalAccountId: 46301 },
      { state: 'sent' },
      { action: 'delete' },
      { version: 0 },
    ]) {
      expect(() => parseVintedListingJob({ ...job, ...change }, 'workspace-a')).toThrow();
    }
  });
  it('verwirft falsche Terminpaare und nicht existente Kalendertage', () => {
    for (const change of [
      { timeZone: null },
      { timeZone: 'Not/AZone' },
      { scheduledAt: null },
      { scheduledAt: '2026-02-30T12:00:00Z' },
    ]) {
      expect(() => parseVintedListingJob({ ...job, ...change }, 'workspace-a')).toThrow();
    }
  });
  it('verlangt für Anbietererfolg Kennung, passenden Zustand und Bestätigungszeit', () => {
    const confirmed = {
      ...job,
      state: 'confirmed',
      externalId: '46302',
      providerState: 'active',
      verifiedAt: '2026-10-09T12:01:00Z',
    };
    expect(vintedListingJobLabel(parseVintedListingJob(confirmed, 'workspace-a'))).toBe(
      'Veröffentlicht',
    );
    expect(
      vintedListingJobLabel(
        parseVintedListingJob({ ...confirmed, providerState: 'processing' }, 'workspace-a'),
      ),
    ).toBe('Vinted prüft Dein Inserat');
    expect(
      vintedListingJobLabel(
        parseVintedListingJob(
          { ...confirmed, action: 'vinted_draft', providerState: 'draft' },
          'workspace-a',
        ),
      ),
    ).toBe('Vinted-Entwurf angelegt');
    for (const change of [
      { externalId: null },
      { externalId: 46302 },
      { providerState: 'draft' },
      { verifiedAt: null },
      { errorCode: 'authorization_revoked' },
    ]) {
      expect(() => parseVintedListingJob({ ...confirmed, ...change }, 'workspace-a')).toThrow();
    }
  });
  it('erhält unklare Ergebnisse und den Verweis auf die ersetzte Planung', () => {
    const result = parseVintedListingJob(
      {
        ...job,
        state: 'outcome_unknown',
        errorCode: 'authorization_revoked',
        replacesJobId: '9007199254740997',
      },
      'workspace-a',
    );
    expect(result.replacesJobId).toBe('9007199254740997');
    expect(vintedListingJobLabel(result)).toBe('Ergebnis unklar');
  });
  it('verwechselt eine fehlende Freigabe nicht mit einer gültigen Freigabe', () => {
    expect(
      parseVintedListingPermission({
        allowed: false,
        authorizationVersion: 0,
        executionMode: 'local',
      }),
    ).toEqual({ allowed: false, authorizationVersion: 0, executionMode: 'local' });
    for (const permission of [
      { allowed: true, authorizationVersion: 0, executionMode: 'local' },
      { allowed: 'true', authorizationVersion: 1, executionMode: 'local' },
      { allowed: true, authorizationVersion: 1, executionMode: 'automatic' },
    ]) {
      expect(() => parseVintedListingPermission(permission)).toThrow();
    }
  });
});

it('names known category and provider preparation failures', () => {
  expect(
    vintedRelistingJobLabel(
      {
        ...parseVintedListingJob(job, job.workspaceId),
        state: 'failed',
        errorCode: 'category_unavailable',
      },
      0,
    ),
  ).toBe('Vinted-Kategorie konnte nicht geladen werden');
  expect(
    vintedRelistingJobLabel(
      {
        ...parseVintedListingJob(job, job.workspaceId),
        state: 'failed',
        errorCode: 'provider_unavailable',
      },
      0,
    ),
  ).toBe('Vorbereitung bei Vinted fehlgeschlagen');
});

it('zeigt bei bekannter neuer Kennung die laufende Nachprüfung zeitlich begrenzt neutral an', () => {
  const now = Date.parse('2026-11-05T08:29:00Z');
  const pending = {
    ...parseVintedListingJob(job, job.workspaceId),
    executionMode: 'cloud' as const,
    state: 'outcome_unknown' as const,
    externalId: '46302',
    relistExternalId: '46303',
    errorCode: 'provider_unconfirmed_saved_form',
    updatedAt: new Date(now - 15_000).toISOString(),
  };
  expect(vintedRelistingJobLabel(pending, now)).toBe('Veröffentlichung wird geprüft …');
  for (const changed of [
    { externalId: null },
    { externalId: '46303' },
    { state: 'failed' as const },
    { errorCode: 'provider_unconfirmed_saved_form_match' },
    { errorCode: 'provider_unconfirmed_saved_photos_match' },
    { errorCode: 'authorization_revoked' },
    { updatedAt: new Date(now - 120_000).toISOString() },
    { updatedAt: new Date(now + 60_001).toISOString() },
  ])
    expect(vintedRelistingJobLabel({ ...pending, ...changed }, now)).not.toBe(
      'Veröffentlichung wird geprüft …',
    );
});

it('zeigt den tatsächlichen Kontoabgleich auch ohne neue Artikelnummer und beendet ihn beim Abschluss', () => {
  const snapshot = {
    ...job,
    executionMode: 'cloud',
    state: 'outcome_unknown',
    action: 'publish',
    errorCode: 'provider_unconfirmed_save_response',
    externalId: null,
    confirmationPending: true,
  };
  const pending = parseVintedListingJob(snapshot, job.workspaceId);
  const later = Date.parse(pending.updatedAt) + 10 * 60_000;
  expect(vintedRelistingJobLabel(pending, later)).toBe('Veröffentlichung wird geprüft …');
  const ended = parseVintedListingJob({ ...snapshot, confirmationPending: false }, job.workspaceId);
  expect(vintedRelistingJobLabel(ended, later)).toBe('Ergebnis unklar');
  // Auch eine bereits bekannte Kennung darf einen beendeten Abruf nicht erneut als laufend anzeigen.
  expect(
    vintedRelistingJobLabel(
      { ...ended, externalId: '456', errorCode: 'provider_unconfirmed_saved_form' },
      Date.parse(ended.updatedAt),
    ),
  ).toBe('Ergebnis unklar');
});

it('lässt nur sicher vor der Löschung gescheiterte Cloud-Relists verwerfen', () => {
  const failed = {
    ...parseVintedListingJob(job, job.workspaceId),
    state: 'failed' as const,
    action: 'publish' as const,
    executionMode: 'cloud' as const,
    relistExternalId: '46303',
    relistDeletedAt: null,
  };
  expect(canDiscardFailedRelisting(failed)).toBe(true);
  for (const change of [
    { state: 'queued' as const },
    { state: 'writing' as const },
    { state: 'outcome_unknown' as const },
    { relistDeletedAt: '2026-11-10T20:00:00Z' },
    { externalId: '46304' },
    { relistExternalId: null },
    { action: 'vinted_draft' as const },
    { executionMode: 'local' as const },
  ]) {
    expect(canDiscardFailedRelisting({ ...failed, ...change })).toBe(false);
  }
});

it('bietet nach bestätigter Löschung für jeden offenen Relist einen Weg zurück', () => {
  const unclear = {
    ...parseVintedListingJob(job, job.workspaceId),
    state: 'outcome_unknown' as const,
    action: 'publish' as const,
    executionMode: 'cloud' as const,
    relistExternalId: '46303',
    relistDeletedAt: '2026-11-10T20:00:00Z',
    errorCode: 'provider_unconfirmed_save_response',
    confirmationPending: false,
  };
  expect(canReleaseUnclearRelisting(unclear)).toBe(true);
  expect(canReconcileListingPublication(unclear)).toBe(true);
  expect(
    canReconcileListingPublication({
      ...unclear,
      errorCode: 'provider_unconfirmed_saved_item_check',
    }),
  ).toBe(true);
  expect(
    canReconcileListingPublication({
      ...unclear,
      errorCode: 'provider_unconfirmed_saved_item_check',
      externalId: '46304',
    }),
  ).toBe(true);
  expect(
    canReconcileListingPublication({
      ...unclear,
      errorCode: 'provider_unconfirmed_saved_item_check',
      externalId: unclear.relistExternalId,
    }),
  ).toBe(false);
  expect(
    isVintedListingConfirmationPending(
      {
        ...unclear,
        errorCode: 'provider_unconfirmed_saved_item_check',
        externalId: '46304',
        confirmationPending: undefined,
        updatedAt: '2026-11-10T20:00:30Z',
      },
      Date.parse('2026-11-10T20:01:00Z'),
    ),
  ).toBe(true);
  expect(isRelistingAwaitingDecision(unclear)).toBe(true);
  expect(isRelistingAwaitingDecision({ ...unclear, state: 'failed' })).toBe(true);
  // Läuft die Prüfung noch oder steht das alte Inserat noch, gibt es nichts zu entscheiden.
  for (const change of [{ confirmationPending: true }, { relistDeletedAt: null }]) {
    expect(canReleaseUnclearRelisting({ ...unclear, ...change })).toBe(false);
    expect(canReconcileListingPublication({ ...unclear, ...change })).toBe(false);
  }
  expect(canReleaseUnclearRelisting({ ...unclear, externalId: '46304' })).toBe(false);
  expect(
    canReleaseUnclearRelisting({
      ...unclear,
      externalId: '46304',
      errorCode: 'provider_unconfirmed_saved_item_check',
    }),
  ).toBe(true);
  expect(
    canResumeRelisting({
      ...unclear,
      state: 'failed',
      externalId: '46304',
      errorCode: 'publish_released_after_review',
    }),
  ).toBe(true);
  expect(
    canResumeRelisting({
      ...unclear,
      state: 'failed',
      externalId: '46304',
      errorCode: 'provider_unavailable',
    }),
  ).toBe(false);
});

it('meldet die Arbeit ab der Fotoauswahl ohne vorzeitige Speicherbestätigung', () => {
  for (const action of ['publish', 'vinted_draft']) {
    const writing = parseVintedListingJob({ ...job, action, state: 'writing' }, job.workspaceId);
    expect(vintedListingJobLabel(writing)).toBe('Inserat wird verarbeitet');
  }
});

it('unterscheidet blockiertes Absenden, fehlende Bestätigung und das Ergebnis des Abgleichs', () => {
  const base = {
    ...job,
    executionMode: 'cloud',
    state: 'outcome_unknown',
    errorCode: 'provider_unconfirmed_save_response',
    confirmationPending: false,
  };
  for (const [stage, label] of [
    ['save_button_blocked', 'Absenden bei Vinted blockiert'],
    ['save_click_unconfirmed', 'Unklar, ob das Formular abgesendet wurde'],
    ['save_rejected', 'Vinted hat das Speichern abgelehnt'],
    ['save_response_lost', 'Übertragung zu Vinted unterbrochen'],
    ['save_missing_id', 'Vinted-Antwort ohne bestätigte Artikelnummer'],
    ['save_check_missing', 'Inserat noch nicht in der Kleiderstange gefunden'],
    ['save_check_unavailable', 'Direktabgleich mit Vinted ohne eindeutiges Ergebnis'],
    ['save_item_mismatch', 'Abgleich unklar. Prüfe das Inserat bei Vinted.'],
  ]) {
    const parsed = parseVintedListingJob({ ...base, stage }, job.workspaceId);
    expect(vintedListingJobLabel(parsed)).toBe(label);
  }
  const checked = parseVintedListingJob({ ...base, stage: 'save_check_missing' }, job.workspaceId);
  const pending = { ...checked, confirmationPending: true };
  expect(vintedListingJobLabel(pending)).toBe('Veröffentlichung wird geprüft …');
  expect(canReconcileListingPublication(pending)).toBe(false);
  expect(canReconcileListingPublication(checked)).toBe(true);
});

it.each([
  ['account', 'Vinted-Konto'],
  ['item', 'andere Artikelnummer'],
  ['title', 'Titel'],
  ['description', 'Beschreibung'],
  ['price', 'Verkaufspreis'],
  ['currency', 'Währung'],
  ['category', 'Kategorie'],
  ['brand', 'Marke'],
  ['size', 'Größe'],
  ['condition', 'Zustand'],
  ['accessory_department', 'Zielgruppe'],
  ['package', 'Paketgröße'],
  ['color', 'Farbangaben'],
  ['material', 'Materialangaben'],
  ['attributes', 'Weitere Artikelangaben'],
  ['measurements', 'Maße'],
  ['bump', 'Push-Option'],
  ['ai_photo', 'Kennzeichnung für KI-Fotos'],
  ['status', 'Inseratsstatus'],
  ['photo_count', 'Anzahl der Fotos'],
  ['photo_order', 'Reihenfolge der Fotos'],
  ['photos', 'Fotos weichen bei Vinted ab'],
  ['controls', 'Formularangaben ließen sich nicht bestätigen'],
  ['multiple', 'Mehrere Inserate kommen infrage'],
  ['previous', 'Artikelnummer des alten Inserats'],
])('benennt beim direkten Abgleich nur das festgestellte Merkmal %s', (field, label) => {
  const parsed = parseVintedListingJob(
    {
      ...job,
      executionMode: 'cloud',
      state: 'outcome_unknown',
      errorCode: 'provider_unconfirmed_saved_item_mismatch',
      stage: 'save_mismatch_' + field,
      confirmationPending: false,
    },
    job.workspaceId,
  );
  expect(vintedListingJobLabel(parsed)).toContain(label);
  expect(vintedRelistingJobLabel({ ...parsed, relistExternalId: '123' }, 0)).toBe(
    vintedListingJobLabel(parsed),
  );
  expect(canReconcileListingPublication(parsed)).toBe(false);
});

it('behauptet ohne gesichertes Merkmal keine Abweichung und lässt eine laufende Prüfung sichtbar', () => {
  const base = {
    ...job,
    executionMode: 'cloud',
    state: 'outcome_unknown',
    errorCode: 'provider_unconfirmed_saved_item_mismatch',
  };
  for (const stage of [
    undefined,
    'save_item_mismatch',
    'save_mismatch_unknown',
    'save_mismatch_freier Text',
  ]) {
    const parsed = parseVintedListingJob({ ...base, stage }, job.workspaceId);
    expect(vintedListingJobLabel(parsed)).toBe('Abgleich unklar. Prüfe das Inserat bei Vinted.');
  }
  const check = parseVintedListingJob(
    {
      ...base,
      stage: 'save_check_unavailable',
      errorCode: 'provider_unconfirmed_saved_item_check',
    },
    job.workspaceId,
  );
  expect(vintedListingJobLabel(check)).toBe('Direktabgleich mit Vinted ohne eindeutiges Ergebnis');
  expect(vintedListingJobLabel({ ...check, stage: null })).toBe(
    'Abgleich unklar. Prüfe das Inserat bei Vinted.',
  );
  expect(vintedListingJobLabel({ ...check, confirmationPending: true })).toBe(
    'Veröffentlichung wird geprüft …',
  );
});

it('benennt konkrete Diagnose-Schritte für fehlgeschlagene Vinted-Fotovorschauen verständlich', () => {
  const base = {
    ...parseVintedListingJob(job, job.workspaceId),
    state: 'outcome_unknown' as const,
    errorCode: 'provider_unavailable',
  };
  expect(vintedRelistingJobLabel({ ...base, stage: 'photo_preview_grid' }, 0)).toBe(
    'Vinted-Fotobereich hat sich unerwartet verändert',
  );
  expect(vintedRelistingJobLabel({ ...base, stage: 'photo_preview_timeout_empty' }, 0)).toBe(
    'Keine neue Fotokachel bei Vinted erkannt',
  );
  expect(vintedRelistingJobLabel({ ...base, stage: 'photo_preview_timeout_url' }, 0)).toBe(
    'Die Bildadresse der Vinted-Vorschau konnte nicht bestätigt werden',
  );
  expect(
    vintedRelistingJobLabel({ ...base, state: 'failed', stage: 'photo_upload_rejected' }, 0),
  ).toBe('Vinted hat den Fotoupload abgelehnt');
  for (const [stage, label] of [
    ['identity_login', 'Vinted hat die Anmeldung bei der Kontoprüfung nicht bestätigt'],
    ['identity_denied', 'Vinted hat die Kontoabfrage abgelehnt'],
    ['identity_mismatch', 'Im Vinted-Browser ist ein anderes Konto angemeldet'],
    ['photo_input_not_ready', 'Vinted-Fotoauswahl noch nicht bereit'],
    ['photo_form_error', 'Vinted meldet einen Fehler im Fotobereich'],
    ['photo_receipt_without_tile', 'Fotoupload bestätigt, aber keine neue Fotokachel erkannt'],
    ['photo_upload_unseen', 'Nur eine Vorschau sichtbar. Kein Vinted-Fotoupload erkannt'],
    ['photo_upload_pending', 'Keine rechtzeitige Bestätigung für den Vinted-Fotoupload'],
    [
      'photo_upload_other_form',
      'Die Anfrage des Vinted-Formulars ließ sich keinem Fotoupload zuordnen',
    ],
  ] as const) {
    expect(vintedRelistingJobLabel({ ...base, state: 'failed', stage }, 0)).toBe(label);
  }
  expect(vintedRelistingJobLabel({ ...base, stage: 'photo_preview_timeout_render' }, 0)).toBe(
    'Vinted-Fotovorschau konnte nicht geladen werden',
  );
  expect(vintedRelistingJobLabel({ ...base, stage: 'photo_preview_confirm' }, 0)).toBe(
    'Vinted-Fotovorschau nach dem Upload nicht bestätigt',
  );
});
