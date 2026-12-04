import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { LucideSparkles } from '@lucide/angular';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import {
  VintedListingAiService,
  type ListingAiInput,
  type ListingAiPatch,
  type ListingAiUsage,
} from '../../services/vinted-listing-ai.service';

@Component({
  selector: 'app-vinted-listing-ai',
  imports: [ButtonComponent, ModalShellComponent, CurrencyPipe, DatePipe],
  providers: [VintedListingAiService],
  templateUrl: './vinted-listing-ai.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedListingAiComponent {
  readonly source = input.required<ListingAiInput>();
  readonly scope = input.required<string>();
  readonly disabled = input(false);
  readonly applied = output<ListingAiPatch>();
  protected readonly icon = LucideSparkles;
  protected readonly label = computed(() =>
    this.source().mode === 'rewrite'
      ? 'Titel und Beschreibung mit KI anpassen'
      : 'Details mit KI ergänzen',
  );
  protected readonly canSuggest = computed(
    () =>
      !this.disabled() &&
      (this.source().mode === 'rewrite'
        ? !!(this.source().content.title.trim() || this.source().content.description.trim())
        : this.source().photos.length > 0),
  );
  protected readonly dialog = signal<'usage' | 'suggest' | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly patch = signal<ListingAiPatch | null>(null);
  protected readonly usage = signal<ListingAiUsage | null>(null);
  protected readonly rows = computed(() => {
    const p = this.patch();
    return p
      ? [
          ['Titel', p.title],
          ['Beschreibung', p.description],
          ['Kategorie', p.category?.path],
          ['Marke', p.brand?.name],
          ['Größe', p.size],
          ['Farbe', p.color],
          ['Material', p.material],
        ].filter((row) => !!row[1])
      : [];
  });
  protected readonly operations: Record<string, string> = {
    'photo-run': 'KI-Hintergrund',
    details: 'Artikeldetails',
    rewrite: 'Inseratstext',
    'extract-foreground': 'Freistellung',
    'generate-background': 'Hintergrund',
    'replace-background': 'Manuell markierter Hintergrund',
  };
  private readonly api = inject(VintedListingAiService);
  private controller: AbortController | null = null;
  private openedScope = '';
  constructor() {
    effect(() => {
      if (this.dialog() && this.scope() !== this.openedScope) this.close();
    });
    inject(DestroyRef).onDestroy(() => this.controller?.abort());
  }
  protected close() {
    this.controller?.abort();
    this.controller = null;
    this.dialog.set(null);
    this.busy.set(false);
  }
  protected async open(kind: 'usage' | 'suggest') {
    if (this.busy() || (kind === 'suggest' && !this.canSuggest())) return;
    this.openedScope = this.scope();
    const original = this.source();
    const controller = new AbortController();
    this.controller = controller;
    this.dialog.set(kind);
    this.error.set('');
    this.patch.set(null);
    this.usage.set(null);
    this.busy.set(true);
    try {
      if (kind === 'usage') {
        const data = await this.api.usage(original.workspaceId);
        if (!controller.signal.aborted) this.usage.set(data);
      } else {
        const patch = await this.api.suggest(original, controller.signal);
        if (!controller.signal.aborted && this.openedScope === this.scope()) this.patch.set(patch);
      }
    } catch (error) {
      if (!controller.signal.aborted)
        this.error.set(
          error instanceof Error ? error.message : 'Die KI-Anfrage ist fehlgeschlagen.',
        );
    } finally {
      if (!controller.signal.aborted) this.busy.set(false);
    }
  }
  protected accept() {
    const patch = this.patch();
    if (!patch || this.busy() || !this.canSuggest() || this.openedScope !== this.scope()) return;
    this.close();
    this.applied.emit(patch);
  }
}
