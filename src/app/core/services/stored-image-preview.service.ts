import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import {
  pruneStoredImagePreviews,
  readStoredImagePreview,
  removeStoredImagePreviews,
  storeImagePreview,
  storedImagePreviewKey,
} from '../utils/stored-image-preview-cache';
import { SupabaseService } from './supabase.service';

/** `row` für Tabellenzeilen, `tile` für kleine Kacheln, `card` für Inseratskarten. */
export type StoredImagePreviewSize = 'row' | 'tile' | 'card';

const SIZES: Record<StoredImagePreviewSize, { readonly width: number; readonly height: number }> = {
  row: { width: 96, height: 96 },
  tile: { width: 320, height: 428 },
  // Hohe Handyfotos behalten die volle Breite; davon zeigt die Karte oft nur einen Zuschnitt.
  card: { width: 600, height: 1200 },
};
const QUALITY = 75;
const PARALLEL_LOADS = 6;
/** Vorladen lässt dem Server und der geöffneten Seite Luft. */
const PARALLEL_PRELOADS = 3;
const MAX_IN_MEMORY = 1500;
const ORIGINAL_URL_TTL_SECONDS = 3600;
const ORIGINAL_URL_CACHE_MS = 45 * 60_000;
const RETRY_AFTER_MS = 30_000;
/** Mehrere fast gleichzeitig fertige Bilder lösen nur eine Aktualisierung der Ansicht aus. */
const NOTIFY_DELAY_MS = 30;
const PRUNE_DELAY_MS = 60_000;

interface Preview {
  readonly url: string | null;
  readonly expiresAt: number;
}

interface PendingPreview {
  readonly bucket: string;
  readonly path: string;
  readonly size: StoredImagePreviewSize;
  readonly done: Promise<void>;
  readonly finish: () => void;
}

/**
 * Lädt private Fotos verkleinert und behält sie auf dem Gerät. Der Speicherpfad ist unveränderlich;
 * deshalb braucht ein einmal geladenes Bild keine neue Anfrage und keine neue befristete Adresse.
 */
@Injectable({ providedIn: 'root' })
export class StoredImagePreviewService {
  private readonly supabase = inject(SupabaseService);
  private readonly client = this.supabase.client;
  private readonly previews = new Map<string, Preview>();
  private readonly pending = new Map<string, PendingPreview>();
  private readonly waiting = new Set<string>();
  /** Von einer geöffneten Ansicht benötigt, im Gegensatz zu nur vorgeladenen Bildern. */
  private readonly urgent = new Set<string>();
  private readonly revision = signal(0);
  /** Aus der gespeicherten Sitzung, damit schon die ersten Bilder vom Gerät kommen. */
  private userId = this.supabase.storedUserId();
  private generation = 0;
  private running = 0;
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const subscription = this.client.auth?.onAuthStateChange?.((event, session) => {
      const nextUserId = session?.user?.id ?? null;
      if (nextUserId === this.userId && event !== 'SIGNED_OUT') return;
      const initial = this.userId === null;
      this.userId = nextUserId;
      if (!initial) this.clear();
    });
    const pruneTimer = setTimeout(() => void pruneStoredImagePreviews(), PRUNE_DELAY_MS);
    inject(DestroyRef).onDestroy(() => {
      subscription?.data?.subscription?.unsubscribe();
      clearTimeout(pruneTimer);
      this.clear();
    });
  }

  /** Anzeigeadresse oder `null`. Ansichten aktualisieren sich, sobald ein Bild fertig ist. */
  url(bucket: string, path: string, size: StoredImagePreviewSize): string | null {
    this.revision();
    const preview = this.previews.get(this.key(bucket, path, size));
    // Eine befristete Originaladresse bleibt sichtbar, bis ihre Nachfolgerin da ist.
    if (preview?.url && preview.expiresAt <= Date.now()) this.request(bucket, [path], size);
    return preview?.url ?? null;
  }

  /** Fordert fehlende Bilder in der übergebenen Reihenfolge an, vor bereits wartenden. */
  request(bucket: string, paths: readonly string[], size: StoredImagePreviewSize): void {
    this.enqueue(bucket, paths, size, true);
  }

  /** Wie `request`, aber hinter allen Bildern einer geöffneten Ansicht. Endet mit dem letzten Bild. */
  async preload(
    bucket: string,
    paths: readonly string[],
    size: StoredImagePreviewSize,
  ): Promise<void> {
    await Promise.all(this.enqueue(bucket, paths, size, false));
  }

  /** Verwirft gelöschte oder nicht darstellbare Bilder, auch auf dem Gerät. */
  forget(bucket: string, paths: readonly string[]): void {
    const sizes = Object.keys(SIZES) as StoredImagePreviewSize[];
    const keys = paths.flatMap((path) => sizes.map((size) => this.key(bucket, path, size)));
    for (const key of keys) {
      this.release(key);
      this.cancel(key);
    }
    if (this.userId) {
      const userId = this.userId;
      void removeStoredImagePreviews(
        paths.flatMap((path) =>
          sizes.map((size) => storedImagePreviewKey(userId, bucket, path, size)),
        ),
      );
    }
    this.notify();
  }

  private enqueue(
    bucket: string,
    paths: readonly string[],
    size: StoredImagePreviewSize,
    first: boolean,
  ): readonly Promise<void>[] {
    const requested = [...new Set(paths.filter(Boolean))].filter(
      (path) => !this.valid(this.key(bucket, path, size)),
    );
    const keys = requested.map((path) => {
      const key = this.key(bucket, path, size);
      if (!this.pending.has(key)) {
        let finish = (): void => undefined;
        const done = new Promise<void>((resolve) => (finish = resolve));
        this.pending.set(key, { bucket, path, size, done, finish });
        this.waiting.add(key);
      }
      return key;
    });
    if (first) {
      const others = [...this.waiting].filter((key) => !keys.includes(key));
      const own = keys.filter((key) => this.waiting.has(key));
      this.waiting.clear();
      for (const key of [...own, ...others]) this.waiting.add(key);
      for (const key of own) this.urgent.add(key);
    }
    this.loadNext();
    return keys.flatMap((key) => this.pending.get(key)?.done ?? []);
  }

  private loadNext(): void {
    for (const key of this.waiting) {
      // Angeforderte Bilder stehen vorn; danach folgen nur noch vorzuladende.
      if (this.running >= (this.urgent.has(key) ? PARALLEL_LOADS : PARALLEL_PRELOADS)) return;
      this.waiting.delete(key);
      this.urgent.delete(key);
      const target = this.pending.get(key);
      if (!target) continue;
      this.running++;
      void this.load(target).then((preview) => {
        this.running--;
        // Nach Abmeldung oder Löschen gehört das Ergebnis niemandem mehr.
        if (this.pending.get(key) === target) {
          this.pending.delete(key);
          this.remember(key, preview);
        } else if (preview.url?.startsWith('blob:')) URL.revokeObjectURL(preview.url);
        target.finish();
        this.loadNext();
      });
    }
  }

  private async load(target: PendingPreview): Promise<Preview> {
    const generation = this.generation;
    const { bucket, path, size } = target;
    const key = this.userId ? storedImagePreviewKey(this.userId, bucket, path, size) : null;
    const stored = key ? await readStoredImagePreview(key) : null;
    if (stored) return { url: URL.createObjectURL(stored), expiresAt: Infinity };
    const image = await this.download(target);
    if (!image) return this.original(target);
    if (key && generation === this.generation && this.pending.get(this.key(bucket, path, size)))
      void storeImagePreview(key, image);
    return { url: URL.createObjectURL(image), expiresAt: Infinity };
  }

  private async download({ bucket, path, size }: PendingPreview): Promise<Blob | null> {
    try {
      const { data, error } = await this.client.storage
        .from(bucket)
        // Ohne diese Angabe liefert der Server PNG-Fotos als deutlich größere PNG-Vorschau.
        .setHeader('accept', 'image/webp,image/*')
        .download(path, { transform: { ...SIZES[size], resize: 'contain', quality: QUALITY } });
      return !error && data?.size && data.type.startsWith('image/') ? data : null;
    } catch {
      return null;
    }
  }

  /** Lässt sich ein Foto nicht verkleinern, zeigt die Ansicht das Original wie bisher. */
  private async original({ bucket, path }: PendingPreview): Promise<Preview> {
    try {
      const { data } = await this.client.storage
        .from(bucket)
        .createSignedUrl(path, ORIGINAL_URL_TTL_SECONDS);
      if (data?.signedUrl)
        return { url: data.signedUrl, expiresAt: Date.now() + ORIGINAL_URL_CACHE_MS };
    } catch {
      // Der Platzhalter bleibt sichtbar; ein späterer Aufruf versucht es erneut.
    }
    return { url: null, expiresAt: Date.now() + RETRY_AFTER_MS };
  }

  private valid(key: string): Preview | null {
    const preview = this.previews.get(key);
    return preview && preview.expiresAt > Date.now() ? preview : null;
  }

  private remember(key: string, preview: Preview): void {
    this.release(key);
    this.previews.set(key, preview);
    for (const oldest of this.previews.keys()) {
      if (this.previews.size <= MAX_IN_MEMORY) break;
      this.release(oldest);
    }
    this.notify();
  }

  private release(key: string): void {
    const url = this.previews.get(key)?.url;
    if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
    this.previews.delete(key);
  }

  private cancel(key: string): void {
    this.waiting.delete(key);
    this.urgent.delete(key);
    this.pending.get(key)?.finish();
    this.pending.delete(key);
  }

  private clear(): void {
    this.generation++;
    for (const key of [...this.pending.keys()]) this.cancel(key);
    for (const key of [...this.previews.keys()]) this.release(key);
    this.notify();
  }

  private notify(): void {
    this.notifyTimer ??= setTimeout(() => {
      this.notifyTimer = null;
      this.revision.update((value) => value + 1);
    }, NOTIFY_DELAY_MS);
  }

  private key(bucket: string, path: string, size: StoredImagePreviewSize): string {
    return JSON.stringify([bucket, path, size]);
  }
}
