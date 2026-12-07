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
import { LucideCoins, LucideSparkles } from '@lucide/angular';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import {
  VintedListingAiService,
  type ListingAiInput,
  type ListingAiPatch,
  type ListingAiUsage,
} from '../../services/vinted-listing-ai.service';

type PatchField = keyof ListingAiPatch;

@Component({
  selector: 'app-vinted-listing-ai',
  imports: [ButtonComponent, CustomCheckboxComponent, ModalShellComponent, CurrencyPipe, DatePipe],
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
  protected readonly usageIcon = LucideCoins;
  protected readonly label = computed(() =>
    this.source().mode === 'optimize'
      ? 'Inserat mit KI optimieren'
      : 'Inserat mit KI vervollständigen',
  );
  protected readonly hasAnchor = computed(
    () =>
      this.source().photos.length > 0 ||
      Boolean(this.source().content.title.trim() || this.source().content.description.trim()),
  );
  protected readonly canSuggest = computed(() => !this.disabled() && this.hasAnchor());
  protected readonly actionTitle = computed(() =>
    this.hasAnchor()
      ? ''
      : 'Füge mindestens ein Foto oder Titel/Beschreibung als Anhaltspunkt hinzu.',
  );
  protected readonly dialog = signal<'usage' | 'suggest' | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly patch = signal<ListingAiPatch | null>(null);
  protected readonly excludedFields = signal<ReadonlySet<PatchField>>(new Set());
  protected readonly usage = signal<ListingAiUsage | null>(null);
  protected readonly rows = computed<readonly { key: PatchField; label: string; value: string }[]>(
    () => {
      const p = this.patch();
      if (!p) return [];
      const entries: { key: PatchField; label: string; value: string | undefined }[] = [
        { key: 'title', label: 'Titel', value: p.title },
        { key: 'description', label: 'Beschreibung', value: p.description },
        { key: 'category', label: 'Kategorie', value: p.category?.path },
        { key: 'brand', label: 'Marke', value: p.brand?.name },
        { key: 'size', label: 'Größe', value: p.size },
        { key: 'color', label: 'Farbe', value: p.color },
        { key: 'material', label: 'Material', value: p.material },
      ];
      return entries.filter((row): row is { key: PatchField; label: string; value: string } =>
        Boolean(row.value),
      );
    },
  );
  protected readonly selectedCount = computed(() => {
    const excluded = this.excludedFields();
    return this.rows().filter((row) => !excluded.has(row.key)).length;
  });
  protected readonly operations: Record<string, string> = {
    'photo-run': 'KI-Hintergrund',
    details: 'Inserat vervollständigen (mit Fotos)',
    rewrite: 'Inserat optimieren (Text)',
    'extract-foreground': 'Freistellung',
    'generate-background': 'Hintergrund',
    'replace-background': 'Manuell markierter Hintergrund',
    'generate-tryon': 'KI-Tragebild',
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
  protected isSelected(field: PatchField): boolean {
    return !this.excludedFields().has(field);
  }
  protected toggleField(field: PatchField, checked: boolean): void {
    this.excludedFields.update((current) => {
      const next = new Set(current);
      if (checked) next.delete(field);
      else next.add(field);
      return next;
    });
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
    this.excludedFields.set(new Set());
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
    if (
      !patch ||
      !this.selectedCount() ||
      this.busy() ||
      !this.canSuggest() ||
      this.openedScope !== this.scope()
    )
      return;
    const excluded = this.excludedFields();
    const filtered: ListingAiPatch = {};
    if (patch.title && !excluded.has('title')) filtered.title = patch.title;
    if (patch.description && !excluded.has('description')) filtered.description = patch.description;
    if (patch.category && !excluded.has('category')) filtered.category = patch.category;
    if (patch.brand && !excluded.has('brand')) filtered.brand = patch.brand;
    if (patch.size && !excluded.has('size')) filtered.size = patch.size;
    if (patch.color && !excluded.has('color')) filtered.color = patch.color;
    if (patch.material && !excluded.has('material')) filtered.material = patch.material;
    this.close();
    this.applied.emit(filtered);
  }
}
