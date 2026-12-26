import { Injectable, effect, inject } from '@angular/core';
import { readContext } from './pending-read';
import { WorkspaceService } from './workspace.service';

const MAX_PAGES = 40;

/**
 * Zuletzt gelesene Listenseiten, nur im Arbeitsspeicher und nur für das aktuelle Konto. Eine
 * erneut geöffnete Ansicht zeigt sie sofort und liest den neuen Stand im Hintergrund.
 */
@Injectable({ providedIn: 'root' })
export class PagedListCacheService {
  private readonly workspace = inject(WorkspaceService);
  private readonly pages = new Map<string, unknown>();
  private context: unknown = null;

  constructor() {
    effect(() => this.synchronizeContext());
  }

  read(key: string): unknown {
    this.synchronizeContext();
    return this.pages.get(key);
  }

  /** Eine Antwort aus einem inzwischen verlassenen Konto wird nicht übernommen. */
  store(key: string, page: unknown, context: unknown): void {
    if (this.synchronizeContext() !== context) return;
    this.pages.delete(key);
    this.pages.set(key, page);
    const oldest = this.pages.keys().next();
    if (this.pages.size > MAX_PAGES && !oldest.done) this.pages.delete(oldest.value);
  }

  private synchronizeContext(): unknown {
    const context = readContext(this.workspace);
    if (context !== this.context) {
      this.context = context;
      this.pages.clear();
    }
    return context;
  }
}
