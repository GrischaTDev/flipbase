import { computed, effect, inject, signal, untracked } from '@angular/core';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import type { PrivacyPage } from './privacy-contracts';
import { PrivacyRequestService, requestError } from './privacy-request.service';

export interface PageState {
  offset: () => number;
  pending: () => boolean;
  error: () => string | null;
  more: () => boolean;
  count: () => number;
  step(direction: 1 | -1): void;
  refresh(): void;
}

/** Filterwechsel beginnen auf der ersten Seite. Alte Antworten werden verworfen. */
export class PrivacyPages<T> implements PageState {
  private readonly api = inject(PrivacyRequestService);
  private readonly prepared = inject(PreparedReadService);
  readonly offset = signal(0);
  readonly pending = signal(true);
  readonly error = signal<string | null>(null);
  private readonly page = signal<PrivacyPage<T>>({ items: [], more: false });
  readonly items = computed(() => this.page().items);
  readonly more = computed(() => this.page().more);
  readonly count = computed(() => this.items().length);
  constructor(
    load: (offset: number) => Promise<PrivacyPage<T>>,
    filter: () => unknown = () => null,
    /** Schlüssel der vorbereiteten ersten Seite. */
    openingKey?: string,
  ) {
    let last: unknown;
    let opening = openingKey;
    effect((cleanup) => {
      const selection = filter();
      if (last !== selection) {
        last = selection;
        this.offset.set(0);
        this.page.set({ items: [], more: false });
      }
      this.api.revision();
      const offset = this.offset();
      const key = opening;
      opening = undefined;
      const prepared = key ? this.prepared.take<PrivacyPage<T>>(key) : null;
      this.pending.set(!prepared);
      this.error.set(null);
      if (prepared) {
        this.page.set(prepared.value);
        return;
      }
      let stale = false;
      cleanup(() => {
        stale = true;
      });
      untracked(
        () =>
          void (key ? this.prepared.read(key, () => load(offset)) : load(offset))
            .then((page) => {
              if (stale) return;
              if (!page.items.length && offset > 0) {
                this.offset.set(Math.max(offset - 25, 0));
                return;
              }
              this.page.set(page);
            })
            .catch((error) => {
              if (stale) return;
              this.page.set({ items: [], more: false });
              this.error.set(requestError(error));
            })
            .finally(() => {
              if (!stale) this.pending.set(false);
            }),
      );
    });
  }
  refresh() {
    this.api.refresh();
  }
  step(direction: 1 | -1) {
    if (this.pending() || (direction === 1 && !this.more())) return;
    this.offset.update((value) => Math.max(0, value + direction * 25));
  }
}
