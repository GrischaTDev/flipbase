import { computed, effect, inject, signal, untracked, type Signal } from '@angular/core';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { CommunityApiService } from './community-api.service';
import type { CommunityPage } from './community-contracts';
import { communityReadKey } from './community-page-reads';

/** Erste Seite bei neuem Filter, aktuelle Seite bei einer Live-Aktualisierung. */
export class CommunityList<T> {
  private readonly api = inject(CommunityApiService);
  private readonly prepared = inject(PreparedReadService);
  private readonly reload = signal(0);
  readonly offset = signal(0);
  readonly page = signal<CommunityPage<T>>({ items: [], more: false });
  readonly items = computed(() => this.page().items);
  /** Läuft nur bei neuer Auswahl oder nach einem Fehler, nicht beim stillen Abgleich. */
  readonly pending = signal(true);
  readonly failed = signal(false);

  constructor(
    action: 'ticket_list' | 'feedback_list',
    filters: Signal<{ admin: boolean; query: string }>,
  ) {
    let last: { admin: boolean; query: string } | undefined;
    let shown: string | null = null;
    effect((onCleanup) => {
      const params = filters();
      const changed = last !== params;
      const delay = last && last.query !== params.query ? 180 : 0;
      if (last && last.admin !== params.admin) this.page.set({ items: [], more: false });
      last = params;
      if (changed) this.offset.set(0);
      const offset = this.offset();
      this.api.revision();
      this.reload();
      const payload = { ...params, offset };
      const key = communityReadKey(action, payload);
      const prepared = this.prepared.take<CommunityPage<T>>(key);
      this.pending.set(!prepared && shown !== key);
      this.failed.set(false);
      if (prepared) {
        shown = key;
        this.page.set(prepared.value);
        return;
      }
      let stale = false;
      const load = async () => {
        try {
          const page = await this.prepared.read(key, () =>
            this.api.request<CommunityPage<T>>(action, payload),
          );
          if (stale) return;
          if (!page.items.length && offset > 0) {
            this.offset.set(Math.max(0, offset - 40));
            return;
          }
          shown = key;
          this.page.set(page);
        } catch {
          if (!stale) {
            shown = null;
            this.failed.set(true);
            this.page.set({ items: [], more: false });
          }
        } finally {
          if (!stale) this.pending.set(false);
        }
      };
      const timer = delay ? setTimeout(load, delay) : null;
      if (timer === null) untracked(() => void load());
      onCleanup(() => {
        stale = true;
        if (timer !== null) clearTimeout(timer);
      });
    });
  }
  refresh() {
    this.reload.update((v) => v + 1);
  }
  changePage(direction: 1 | -1) {
    if (this.pending() || (direction === 1 && !this.page().more)) return;
    this.offset.update((v) => Math.max(0, v + 40 * direction));
  }
}
