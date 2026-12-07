export const VINTED_MEDIA_LIBRARY_LIMIT_BYTES = 524_288_000; // 500 MiB
export const VINTED_MEDIA_LIBRARY_MAX_FILE_BYTES = 15_728_640; // 15 MiB

export type VintedMediaSource = 'upload' | 'ai_background' | 'ai_tryon';
export type VintedMediaFilter = 'all' | 'ai' | 'upload';

export interface VintedMediaAsset {
  readonly id: string;
  readonly workspaceId: string;
  readonly source: VintedMediaSource;
  readonly label: string;
  readonly storagePath: string;
  readonly mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
  readonly byteSize: number;
  readonly width: number | null;
  readonly height: number | null;
  readonly createdAt: string;
  readonly previewUrl: string;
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
  return source === 'ai_background' || source === 'ai_tryon';
}

export function mediaSourceBadgeLabel(source: VintedMediaSource): string {
  switch (source) {
    case 'ai_background':
      return 'KI-Hintergrund';
    case 'ai_tryon':
      return 'KI-Tragebild';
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
