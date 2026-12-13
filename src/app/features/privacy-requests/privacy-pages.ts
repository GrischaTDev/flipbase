import { computed, effect, inject, signal, untracked } from '@angular/core';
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
  ) {
    let last: unknown;
    effect((cleanup) => {
      const key = filter();
      if (last !== key) {
        last = key;
        this.offset.set(0);
        this.page.set({ items: [], more: false });
      }
      this.api.revision();
      const offset = this.offset();
      this.pending.set(true);
      this.error.set(null);
      let stale = false;
      cleanup(() => {
        stale = true;
      });
      untracked(
        () =>
          void load(offset)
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
