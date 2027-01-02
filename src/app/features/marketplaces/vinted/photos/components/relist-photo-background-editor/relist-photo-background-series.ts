import { computed, signal } from '@angular/core';
import type {
  RelistBackgroundPhoto,
  RelistBackgroundReplacement,
} from '../../models/relist-photo-background-style';
import {
  RelistPhotoSeriesUnavailableError,
  VintedPhotoBackgroundEditService,
} from '../../services/vinted-photo-background-edit.service';

export interface RelistBackgroundPreview extends RelistBackgroundReplacement {
  readonly faithful?: Blob;
}

export class RelistPhotoBackgroundSeries {
  readonly results = signal<readonly RelistBackgroundPreview[]>([]);
  readonly selectedKey = signal('');
  readonly selected = computed(() =>
    this.results().find((item) => item.key === this.selectedKey()),
  );
  readonly progress = signal('');
  readonly activeKey = signal<string | null>(null);
  readonly activeStep = signal<'loading' | 'extracting' | 'generating' | null>(null);
  readonly failures = signal<ReadonlyMap<string, { label: string; reason: string }>>(new Map());
  readonly failure = computed(() =>
    [...this.failures().values()].map((entry) => entry.label + ': ' + entry.reason).join('\n'),
  );

  setTitle(result: RelistBackgroundPreview): void {
    this.results.set([result]);
    this.selectedKey.set(result.key);
  }

  clear(): void {
    this.results.set([]);
    this.selectedKey.set('');
    this.failures.set(new Map());
    this.progress.set('');
    this.activeKey.set(null);
    this.activeStep.set(null);
  }

  async generate(
    photos: readonly RelistBackgroundPhoto[],
    workspaceId: string,
    background: string,
    editor: VintedPhotoBackgroundEditService,
    signal: AbortSignal,
    savedTitle?: { readonly key: string | undefined; readonly load: () => Promise<Blob> },
    onlyKey?: string,
  ): Promise<void> {
    const runId = crypto.randomUUID();
    const title = photos[0];
    if (!title) return;
    const errors = onlyKey
      ? new Map(this.failures())
      : new Map<string, { label: string; reason: string }>();
    if (onlyKey) errors.delete(onlyKey);
    let reference = this.results().find((item) => item.key === title.key)?.file;
    try {
      if (savedTitle && savedTitle.key !== title.key) {
        reference = await savedTitle.load();
        signal.throwIfAborted();
      }
      for (const [index, photo] of photos.entries()) {
        if (signal.aborted) return;
        if (this.results().some((item) => item.key === photo.key)) continue;
        if (onlyKey && photo.key !== onlyKey) continue;
        const position = `${photo.label} (${index + 1}/${photos.length})`;
        this.activeKey.set(photo.key);
        this.activeStep.set('loading');
        try {
          this.progress.set(`${position} · Original wird geladen …`);
          const source = await photo.loadOriginal();
          signal.throwIfAborted();
          if (photo.key === savedTitle?.key) {
            reference = await savedTitle.load();
            signal.throwIfAborted();
            this.setTitle({ key: photo.key, source, file: reference });
            continue;
          }
          this.activeStep.set('extracting');
          this.progress.set(`${position} · Artikel wird erkannt …`);
          const variants = await editor.generateAutomatically(
            workspaceId,
            source,
            background,
            signal,
            () => {
              if (!signal.aborted) {
                this.activeStep.set('generating');
                this.progress.set(`${position} · Hintergrund wird erstellt …`);
              }
            },
            reference,
            runId,
          );
          signal.throwIfAborted();
          if (index === 0) {
            reference ??= variants.file;
            this.setTitle({ key: photo.key, source, ...variants });
          } else {
            this.results.update((current) => [...current, { key: photo.key, source, ...variants }]);
          }
        } catch (error) {
          if (signal.aborted) return;
          const reason =
            error instanceof Error
              ? error.message
              : 'Der Hintergrund konnte nicht erstellt werden.';
          errors.set(photo.key, { label: photo.label, reason });
          if (index === 0 || error instanceof RelistPhotoSeriesUnavailableError) break;
        }
      }
      this.failures.set(errors);
    } finally {
      if (!signal.aborted) {
        this.progress.set('');
        this.activeKey.set(null);
        this.activeStep.set(null);
      }
    }
  }
}
