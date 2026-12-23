import { Injectable, inject } from '@angular/core';
import {
  hasUniqueVintedListingPhotoFolder,
  matchingVintedListingPhotoAliasFolder,
} from '../../../../../services/marketplace-worker/src/vinted-listing-photo-variants';
import { parseVintedListingContent } from '../models/vinted-listing-content';
import { AuthService } from '../../../core/services/auth.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { VintedBrandSearchService } from '../../../core/services/vinted-brand-search.service';
import { VintedCategoryService } from '../../../core/services/vinted-category.service';
import type { MarketplaceEntry } from '../models/marketplace-read.models';
import type { MarketplaceConnection } from '../models/marketplace.models';
import {
  vintedListingPhotoDigest,
  vintedListingSourceContent,
} from '../models/vinted-listing-source';
import { VintedCategoryFieldStore } from './vinted-category-field.store';
import {
  flipbaseVintedListingFields,
  flipbaseVintedListingReviewContent,
  prepareFlipbaseVintedListingContent,
  resolveScarfCategory,
} from '../models/flipbase-vinted-listing-form';
import {
  parseVintedListingPhotoOptions,
  savedVintedListingPhotoOptions,
  type VintedListingPhotoOptions,
} from '../models/vinted-listing-photo-options';
import {
  validateVintedListingEditor,
  vintedListingAccountIssue,
} from '../models/vinted-listing-editor-validation';
import { reviewVintedListingPublication } from '../models/vinted-listing-publication-review';
import { MarketplaceApiService } from './marketplace-api.service';
import { MarketplaceBrowserTestApiService } from './marketplace-browser-test-api.service';
import { VintedActionOverviewHeaderStore } from './vinted-action-overview-header.store';
import { VintedListingDraftService } from './vinted-listing-draft.service';
import { VintedListingImageService } from './vinted-listing-image.service';
import { VintedListingJobService, type VintedListingJobIntent } from './vinted-listing-job.service';
import { VintedListingOperationStore } from './vinted-listing-operation.store';
import { VintedListingOriginalPhotoService } from './vinted-listing-original-photo.service';
import { VintedListingPhotoSourceService } from './vinted-listing-photo-source.service';

export interface VintedRelistingSubmission {
  readonly entry: MarketplaceEntry;
  readonly account: MarketplaceConnection;
  readonly title: string;
  readonly description: string;
  readonly descriptionKnown: boolean;
  readonly aiPhoto: boolean;
  readonly photoOptions: VintedListingPhotoOptions;
  readonly photoKeys?: readonly string[];
  readonly replacedPhotos?: Readonly<Record<string, File>>;
  readonly backgroundSourceDigests?: Readonly<Record<string, string>>;
  readonly additionalPhotos?: readonly File[];
  readonly schedule: VintedListingJobIntent['schedule'];
  readonly delaySeconds: number;
  readonly requestId: string;
  readonly favoriteDiscountPercent?: number | null;
}

/** Ein bestätigter Relist-Auftrag gehört zur Anwendung, nicht zur Lebensdauer seines Formulars. */
@Injectable({ providedIn: 'root' })
export class VintedRelistingSubmissionService {
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly accounts = inject(MarketplaceApiService);
  private readonly drafts = inject(VintedListingDraftService);
  private readonly images = inject(VintedListingImageService);
  private readonly originals = inject(VintedListingOriginalPhotoService);
  private readonly photos = inject(VintedListingPhotoSourceService);
  private readonly jobs = inject(VintedListingJobService);
  private readonly brands = inject(VintedBrandSearchService);
  private readonly browser = inject(MarketplaceBrowserTestApiService);
  private readonly operations = inject(VintedListingOperationStore);
  private readonly overview = inject(VintedActionOverviewHeaderStore);
  private readonly categoryFields = inject(VintedCategoryFieldStore, { optional: true });
  private readonly categories = inject(VintedCategoryService);

  start(input: VintedRelistingSubmission): Promise<void> {
    const submission = structuredClone(input);
    const userId = this.auth.currentUser()?.id;
    const target = submission.account;
    this.assertCurrent(userId, submission.entry, target);
    const options = parseVintedListingPhotoOptions(
      submission.photoOptions,
      submission.photoKeys ?? [],
    );
    return this.operations.prepareRelisting(submission.entry, async () => {
      const current = () => this.assertCurrent(userId, submission.entry, target);
      const authorize = async () => {
        current();
        const result = await this.accounts.listConnections(submission.entry.workspaceId);
        current();
        const account = result.connections.find(
          (value) => value.connectionId === target.connectionId,
        );
        if (
          !result.canManage ||
          !account ||
          vintedListingAccountIssue(account, submission.entry.workspaceId) ||
          account.status !== 'connected' ||
          account.accountBanned ||
          account.externalAccountId !== target.externalAccountId
        )
          throw new Error('Die Kontofreigabe hat sich geändert.');
      };
      await authorize();
      await this.prepare(submission, target, options, current, authorize, userId!);
      await this.overview.refresh();
    });
  }

  private assertCurrent(
    userId: string | undefined,
    entry: MarketplaceEntry,
    target: MarketplaceConnection | undefined,
  ): void {
    const workspace = this.workspace.currentWorkspace();
    if (
      !userId ||
      this.auth.currentUser()?.id !== userId ||
      !workspace ||
      workspace.archived_at ||
      workspace.id !== entry.workspaceId ||
      !target ||
      target.status !== 'connected' ||
      target.accountBanned ||
      vintedListingAccountIssue(target, entry.workspaceId) ||
      !/^[1-9][0-9]{0,31}$/.test(entry.externalId ?? '')
    )
      throw new Error('Die Artikelauswahl oder Kontofreigabe hat sich geändert.');
  }

  private async prepare(
    submission: VintedRelistingSubmission,
    account: MarketplaceConnection,
    options: VintedListingPhotoOptions,
    current: () => void,
    authorize: () => Promise<void>,
    userId: string,
  ): Promise<void> {
    const { entry } = submission;
    const sameAccount = account.connectionId === entry.connectionId;
    current();
    if (entry.currency !== 'EUR')
      throw new Error('Die Währung dieses Inserats wird nicht unterstützt.');
    let sourceContent: ReturnType<typeof parseVintedListingContent>;
    let photoUrls: readonly string[];
    let realFields: ReturnType<VintedCategoryFieldStore['fields']> = null;
    if (sameAccount) {
      // Vor einem Relisting auf demselben Konto die vollständigen aktuellen Anbietermerkmale lesen.
      // Ältere lokale Stände kennen neu eingeführte Pflichtfelder noch nicht.
      const token = this.auth.session()?.access_token;
      if (!token) throw new Error('Melde Dich erneut bei Flipbase an.');
      const source = await this.browser.readListingContent(
        { workspaceId: entry.workspaceId, connectionId: entry.connectionId },
        entry.id,
        account.externalAccountId!,
        token,
      );
      current();
      if (
        source.externalId !== entry.externalId ||
        source.externalAccountId !== account.externalAccountId
      )
        throw new Error('Die Artikelzuordnung hat sich geändert.');
      sourceContent = parseVintedListingContent({
        ...source.content,
        aiPhoto: submission.aiPhoto,
      });
      photoUrls = source.photoUrls;
      // Die gemeinsam mit dem Inserat gelesenen echten Auswahlwerte ersetzen die eigene Liste.
      realFields = source.schema?.categoryId === sourceContent.categoryId ? source.schema : null;
    } else {
      // Beim Veröffentlichen auf einem anderen Zielkonto (z. B. nach Kontosperre) werden die
      // gespeicherten Artikeldaten übernommen, ohne das ursprüngliche Konto abzufragen oder zu löschen.
      sourceContent = parseVintedListingContent({
        ...vintedListingSourceContent(
          entry,
          submission.descriptionKnown ? submission.description : null,
        ),
        aiPhoto: submission.aiPhoto,
      });
      photoUrls = entry.imageUrls?.length
        ? entry.imageUrls
        : entry.imageUrl
          ? [entry.imageUrl]
          : [];
      if (sourceContent.categoryId !== null && this.categoryFields) {
        await this.categoryFields
          .load(account.connectionId, sourceContent.categoryId)
          .catch(() => null);
        current();
        realFields = this.categoryFields.fields(account.connectionId, sourceContent.categoryId);
      }
    }
    if (sourceContent.categoryId === 89 || sourceContent.categoryId === 87) {
      const { categories } = await this.categories.readSnapshot();
      current();
      const resolved = resolveScarfCategory(sourceContent, categories);
      if (!categories.some((category) => category.id === resolved.categoryId))
        throw new Error(
          'Die bisherige Kategorie ist nicht mehr verfügbar. Prüfe die Zielgruppe im Entwurf.',
        );
      if (resolved !== sourceContent) {
        sourceContent = resolved;
        await this.categoryFields?.load(account.connectionId, resolved.categoryId);
        current();
        realFields = this.categoryFields?.fields(account.connectionId, resolved.categoryId) ?? null;
      }
    }
    const content = prepareFlipbaseVintedListingContent(
      {
        ...sourceContent,
        title: submission.title,
        description: submission.descriptionKnown
          ? submission.description
          : sourceContent.description,
      },
      realFields,
    );
    const savedOriginals = await this.originals.read(
      { workspaceId: entry.workspaceId, connectionId: entry.connectionId },
      entry.externalId!,
      true,
    );
    current();
    const sources =
      savedOriginals ??
      photoUrls.map((previewUrl, index) => ({
        previewUrl,
        fileName: `photo-${index + 1}.jpg`,
      }));
    const files: File[] = [];
    for (const source of sources) {
      const blob = await this.photos.read(source.previewUrl, {
        workspaceId: entry.workspaceId,
        connectionId: entry.connectionId,
        entryId: entry.id,
      });
      current();
      files.push(new File([blob], source.fileName, { type: blob.type }));
    }
    const directReplacements = submission.replacedPhotos ?? {};
    const replacementKeys = [
      ...new Set([
        ...Object.keys(options.backgroundReplacements ?? {}),
        ...Object.keys(directReplacements),
      ]),
    ];
    if (replacementKeys.length) {
      // Ein geänderter Bilderbestand darf eine angenommene Ausgabe nicht einem anderen Original zuordnen.
      const sourceKeys = (submission.photoKeys ?? []).slice(0, files.length);
      const changed = 'Die Originalfotos haben sich geändert. Öffne das Relisting erneut.';
      if (sourceKeys.length !== files.length) throw new Error(changed);
      const galleryUrls = entry.imageUrls?.length
        ? entry.imageUrls
        : entry.imageUrl
          ? [entry.imageUrl]
          : [];
      for (const key of replacementKeys) {
        const index = sourceKeys.indexOf(key);
        const file = files[index];
        const expected = submission.backgroundSourceDigests?.[key];
        if (!file || !expected) throw new Error(changed);
        const matches = (await vintedListingPhotoDigest(file)) === expected;
        current();
        if (!matches) {
          // Vinted liefert für Galerie und Bearbeitungsmaske verschiedene Kodierungen desselben Fotos.
          const galleryUrl = galleryUrls[index];
          const editUrl = photoUrls[index];
          if (savedOriginals || galleryUrls.length !== files.length || !galleryUrl || !editUrl)
            throw new Error(changed);
          const folder = matchingVintedListingPhotoAliasFolder(galleryUrl, editUrl);
          if (
            !folder ||
            !hasUniqueVintedListingPhotoFolder(folder, galleryUrls) ||
            !hasUniqueVintedListingPhotoFolder(folder, photoUrls)
          )
            throw new Error(changed);
          const galleryPhoto = await this.photos.read(galleryUrl, {
            workspaceId: entry.workspaceId,
            connectionId: entry.connectionId,
            entryId: entry.id,
          });
          current();
          if ((await vintedListingPhotoDigest(galleryPhoto)) !== expected) throw new Error(changed);
          current();
          files[index] = new File([galleryPhoto], file.name, { type: galleryPhoto.type });
        }
        const replacementFile = directReplacements[key];
        if (replacementFile) {
          files[index] = replacementFile;
        }
      }
    }
    if (submission.additionalPhotos?.length) {
      for (const extra of submission.additionalPhotos) {
        if (files.length >= 20) break;
        files.push(extra);
      }
    }
    const photoKeys = submission.photoKeys ?? [];
    if (
      photoKeys.length &&
      (photoKeys.length !== files.length || new Set(photoKeys).size !== files.length)
    )
      throw new Error('Die Originalfotos haben sich geändert. Öffne das Relisting erneut.');
    for (const [index, key] of photoKeys.entries()) {
      const crop = options.crops[key];
      if (!crop || options.backgroundReplacements?.[key]) continue;
      files[index] = await this.images.renderDraftCrop(
        files[index]!,
        crop,
        entry.workspaceId,
        options.backgroundCalm?.[key],
      );
      current();
    }
    const schema =
      content.categoryId === null
        ? null
        : flipbaseVintedListingFields(
            content.categoryId,
            content.categoryLabel,
            content,
            realFields,
          );
    const errors = validateVintedListingEditor(
      content,
      files.map((file) => ({
        mimeType: file.type,
        byteSize: file.size,
      })),
      schema,
    );
    if (Object.keys(errors).length) throw new Error(Object.values(errors)[0]);
    current();
    let draft = sameAccount
      ? await this.drafts.createRelisting(
          entry.workspaceId,
          content,
          account.connectionId,
          submission.requestId,
          entry.externalId!,
          submission.favoriteDiscountPercent,
        )
      : await this.drafts.create(
          entry.workspaceId,
          content,
          account.connectionId,
          submission.requestId,
          undefined,
          submission.favoriteDiscountPercent,
        );
    current();
    if (
      draft.connectionId !== account.connectionId ||
      (sameAccount && draft.relistExternalId !== entry.externalId)
    )
      throw new Error('Der Relist-Entwurf gehört nicht zum gewählten Inserat.');
    if (
      JSON.stringify(draft.content) !== JSON.stringify(content) ||
      (submission.favoriteDiscountPercent !== undefined &&
        draft.favoriteDiscountPercent !== submission.favoriteDiscountPercent)
    ) {
      draft = await this.drafts.save(
        draft,
        content,
        account.connectionId,
        submission.favoriteDiscountPercent,
      );
      current();
    }
    // Nach einer verlorenen Antwort kann bereits ein privater Teilstand existieren.
    const replaceIds = draft.images.map((image) => image.id);
    const imageIds: string[] = [];
    for (const [index, file] of files.entries()) {
      const previousIds = new Set(draft.images.map((image) => image.id));
      draft = await this.images.upload(draft, file, replaceIds[index]);
      current();
      const uploaded = draft.images.find((image) => !previousIds.has(image.id));
      if (!uploaded) throw new Error('Das hochgeladene Foto konnte nicht zugeordnet werden.');
      imageIds.push(uploaded.id);
    }
    if (JSON.stringify(draft.images.map((image) => image.id)) !== JSON.stringify(imageIds)) {
      draft = await this.images.setOrder(draft, imageIds);
      current();
    }
    const resolvedOptions = savedVintedListingPhotoOptions(options, photoKeys, imageIds);
    if (
      JSON.stringify(draft.photoOptions ?? { resize: null, crops: {} }) !==
      JSON.stringify(resolvedOptions)
    ) {
      draft = await this.images.savePhotoOptions(draft, resolvedOptions);
      current();
    }
    const [brands, permission, runtime, jobs] = await Promise.all([
      content.brandId === null
        ? Promise.resolve([])
        : this.brands.search(content.brandLabel.slice(0, 100), entry.workspaceId),
      this.jobs.readPermission(entry.workspaceId, account.connectionId),
      this.browser.available(),
      this.jobs.list(entry.workspaceId, draft.id),
    ]);
    current();
    const review = reviewVintedListingPublication(
      { ...draft, content: flipbaseVintedListingReviewContent(draft.content, realFields) },
      schema!,
      brands,
      submission.aiPhoto,
    );
    if (!review.ready)
      throw new Error(review.messages[0] ?? 'Die Artikeldaten sind unvollständig.');
    if (
      !runtime.available ||
      runtime.readOnly ||
      runtime.listingPublishingEnabled !== true ||
      permission.executionMode !== 'cloud'
    )
      throw new Error('Die Veröffentlichung ist für dieses Konto derzeit nicht verfügbar.');
    if (
      jobs.some((job) =>
        ['queued', 'paused', 'claimed', 'writing', 'outcome_unknown', 'confirmed'].includes(
          job.state,
        ),
      )
    )
      throw new Error(
        'Für dieses Inserat besteht bereits ein Auftrag. Prüfe die laufenden Aktionen.',
      );
    if (!permission.allowed) {
      const approved = await this.jobs.approve(
        entry.workspaceId,
        account.connectionId,
        account.externalAccountId!,
      );
      current();
      if (!approved.allowed || approved.executionMode !== 'cloud')
        throw new Error('Die Inseratfreigabe konnte nicht bestätigt werden.');
    }
    if (submission.schedule && Date.parse(submission.schedule.scheduledAt) <= Date.now())
      throw new Error(
        'Der Termin liegt inzwischen in der Vergangenheit. Wähle einen neuen Termin.',
      );
    const schedule =
      !sameAccount && !submission.schedule && submission.delaySeconds > 0
        ? {
            scheduledAt: new Date(Date.now() + submission.delaySeconds * 1000).toISOString(),
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin',
            latePolicy: 'pause_after_30_minutes' as const,
          }
        : submission.schedule;
    const intent: VintedListingJobIntent = {
      requestId: submission.requestId,
      action: 'publish',
      aiPhoto: submission.aiPhoto,
      schedule,
      relistDelaySeconds: sameAccount ? submission.delaySeconds : 0,
    };
    await authorize();
    current();
    const accepted = await this.jobs.enqueue(draft, intent);
    if (
      accepted.externalAccountId !== account.externalAccountId ||
      accepted.executionMode !== account.executionMode ||
      accepted.connectionId !== account.connectionId
    )
      throw new Error(
        'Die Auftragsantwort passt nicht zu Deinem Zielkonto. Prüfe den Auftragsverlauf.',
      );
    if (sameAccount) this.operations.acceptRelisting(entry, accepted, draft, userId);
  }
}
