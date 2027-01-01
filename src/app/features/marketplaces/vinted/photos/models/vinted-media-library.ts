export const VINTED_MEDIA_LIBRARY_LIMIT_BYTES = 524_288_000; // 500 MiB
export const VINTED_MEDIA_LIBRARY_MAX_FILE_BYTES = 15_728_640; // 15 MiB
export const VINTED_MEDIA_FOLDER_NAME_MAX_LENGTH = 80;

export type VintedMediaSource = 'upload' | 'ai_background' | 'ai_tryon' | 'ai_studio_light';
export type VintedMediaFilter = 'all' | 'ai' | 'upload';
export type VintedMediaFolderKind = 'custom' | 'ai_listing';

export interface VintedMediaFolder {
  readonly id: string;
  readonly workspaceId: string;
  readonly kind: VintedMediaFolderKind;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface VintedMediaAsset {
  readonly id: string;
  readonly workspaceId: string;
  readonly folderId: string | null;
  readonly source: VintedMediaSource;
  readonly label: string;
  readonly storagePath: string;
  readonly mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
  readonly byteSize: number;
  readonly width: number | null;
  readonly height: number | null;
  readonly createdAt: string;
}

export interface VintedMediaUsage {
  readonly usedBytes: number;
  readonly limitBytes: number;
  readonly totalCount: number;
  readonly aiCount: number;
  readonly uploadCount: number;
}

export const EMPTY_VINTED_MEDIA_USAGE: VintedMediaUsage = {
  usedBytes: 0,
  limitBytes: VINTED_MEDIA_LIBRARY_LIMIT_BYTES,
  totalCount: 0,
  aiCount: 0,
  uploadCount: 0,
};

export function isAiMediaSource(source: VintedMediaSource): boolean {
  return source !== 'upload';
}

export function mediaSourceBadgeLabel(source: VintedMediaSource): string {
  switch (source) {
    case 'ai_background':
      return 'KI-Hintergrund';
    case 'ai_tryon':
      return 'KI-Tragebild';
    case 'ai_studio_light':
      return 'KI-Studiolicht';
    default:
      return 'Hochgeladen';
  }
}

export function formatMediaStorageSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 10) return `${Math.round(mb)} MB`;
  if (mb >= 1) return `${mb.toFixed(1).replace('.', ',')} MB`;
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} KB`;
}

export function mediaUsagePercent(usage: VintedMediaUsage): number {
  if (usage.limitBytes <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((usage.usedBytes / usage.limitBytes) * 100)));
}

export function normalizeMediaFolderName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, VINTED_MEDIA_FOLDER_NAME_MAX_LENGTH);
}

export function formatAiListingFolderName(title: string, now = new Date()): string {
  const cleaned = normalizeMediaFolderName(title);
  if (cleaned) return cleaned;
  const day = String(now.getDate()).padStart(2, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `KI-Inserat · ${day}.${month}.`;
}

function matchesMediaFilter(source: VintedMediaSource, filter: VintedMediaFilter): boolean {
  if (filter === 'ai') return isAiMediaSource(source);
  if (filter === 'upload') return source === 'upload';
  return true;
}

export function filterMediaFolders(
  folders: readonly VintedMediaFolder[],
  items: readonly VintedMediaAsset[],
  filter: VintedMediaFilter,
  query: string,
): readonly VintedMediaFolder[] {
  const needle = query.trim().toLowerCase();
  return folders.filter((folder) => {
    if (filter === 'ai' && folder.kind !== 'ai_listing') return false;
    if (filter === 'upload' && folder.kind !== 'custom') return false;
    if (!needle) return true;
    if (folder.name.toLowerCase().includes(needle)) return true;
    return items.some(
      (item) => item.folderId === folder.id && item.label.toLowerCase().includes(needle),
    );
  });
}

export function filterLooseMediaItems(
  items: readonly VintedMediaAsset[],
  filter: VintedMediaFilter,
  query: string,
): readonly VintedMediaAsset[] {
  const needle = query.trim().toLowerCase();
  return items.filter((item) => {
    if (item.folderId !== null) return false;
    if (!matchesMediaFilter(item.source, filter)) return false;
    return !needle || item.label.toLowerCase().includes(needle);
  });
}

export function filterFolderMediaItems(
  items: readonly VintedMediaAsset[],
  folderId: string,
  query: string,
): readonly VintedMediaAsset[] {
  const needle = query.trim().toLowerCase();
  return items.filter((item) => {
    if (item.folderId !== folderId) return false;
    return !needle || item.label.toLowerCase().includes(needle);
  });
}

export const VINTED_MEDIA_BUCKET = 'vinted-media-library';

/** Quelle der verkleinerten Kachel; Bearbeitungen verwenden immer die Originaldatei. */
export function vintedMediaPreview({ storagePath }: VintedMediaAsset) {
  return { bucket: VINTED_MEDIA_BUCKET, path: storagePath, size: 'tile' } as const;
}
