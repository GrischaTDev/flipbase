import type { VintedRelistingPlan } from '../../services/vinted-relisting-plan.store';
import type { VintedListingJob } from '../../models/vinted-listing-job';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';

export function matchesRelistingPlan(job: VintedListingJob, entry: MarketplaceEntry): boolean {
  return (
    job.workspaceId === entry.workspaceId &&
    job.connectionId === entry.connectionId &&
    (job.relistEntryId === entry.id ||
      (!!job.relistExternalId && job.relistExternalId === entry.externalId) ||
      (!!job.externalId && job.externalId === entry.externalId))
  );
}

export function plannedListingEntry(
  plan: VintedRelistingPlan,
  entries: readonly MarketplaceEntry[] | undefined,
  previous?: MarketplaceEntry,
): MarketplaceEntry {
  const content = plan.draft.content;
  const confirmed = plan.job.state === 'confirmed';
  const imported = confirmed
    ? entries?.find(
        (entry) =>
          entry.workspaceId === plan.job.workspaceId &&
          entry.connectionId === plan.job.connectionId &&
          entry.externalId === plan.job.externalId,
      )
    : undefined;
  return {
    workspaceId: plan.job.workspaceId,
    connectionId: plan.job.connectionId!,
    text: content.description,
    occurredAt: null,
    currency: 'EUR',
    status: content.conditionLabel || null,
    conversationId: null,
    direction: 'unknown',
    promoted: null,
    unread: null,
    brand: content.brandLabel || null,
    size: content.sizeLabel || null,
    shipmentStatus: null,
    messageType: null,
    priceLabel: null,
    publicationState: plan.job.relistExternalId ? 'active' : 'processing',
    ...previous,
    ...imported,
    id: plan.job.relistEntryId ?? previous?.id ?? `relisting-${plan.job.id}`,
    externalId: confirmed ? plan.job.externalId : (plan.job.relistExternalId ?? null),
    title: imported?.title ?? content.title,
    price: imported
      ? imported.price
      : content.priceCents === null
        ? null
        : content.priceCents / 100,
    imageUrl: imported?.imageUrl ?? plan.imageUrl ?? previous?.imageUrl ?? null,
    coverCrop: imported?.imageUrl
      ? imported.coverCrop
      : plan.imageUrl
        ? (plan.job.coverCrop ?? plan.draft.photoOptions?.crops[plan.draft.images[0]?.id ?? ''])
        : previous?.coverCrop,
    originalCoverPath: imported?.imageUrl
      ? imported.originalCoverPath
      : plan.imageUrl
        ? undefined
        : previous?.originalCoverPath,
    metrics: !plan.job.relistExternalId
      ? { views: 0, favorites: 0, observedAt: null }
      : confirmed
        ? (imported?.metrics ?? { views: null, favorites: null, observedAt: null })
        : (previous?.metrics ?? { views: null, favorites: null, observedAt: null }),
    publishedAt: confirmed ? (imported?.publishedAt ?? null) : previous?.publishedAt,
    createdAt: confirmed ? (imported?.createdAt ?? null) : previous?.createdAt,
    publicationAge: confirmed ? (imported?.publicationAge ?? null) : previous?.publicationAge,
  };
}
