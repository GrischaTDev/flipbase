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
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { LucideGauge, LucideSparkles } from '@lucide/angular';
import { AiFeatureBandComponent } from '../../../../shared/components/ai-feature-band/ai-feature-band.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import {
  VintedListingAiService,
  type ListingAiInput,
  type ListingAiPatch,
  type ListingAiSuggestion,
  type ListingAiUsage,
} from '../../services/vinted-listing-ai.service';

type PatchField = Exclude<keyof ListingAiPatch, 'extras'> | `extra:${string}`;
interface SuggestionRow {
  key: PatchField;
  label: string;
  previous?: string;
  value?: string;
}

@Component({
  selector: 'app-vinted-listing-ai',
  imports: [
    AiFeatureBandComponent,
    ButtonComponent,
    CustomCheckboxComponent,
    ModalShellComponent,
    TextFieldComponent,
    ReactiveFormsModule,
    CurrencyPipe,
    DatePipe,
  ],
  providers: [VintedListingAiService],
  templateUrl: './vinted-listing-ai.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Als Block, damit der Kartenabstand der Seitenleiste (space-y-4) auch nach den KI-Buttons greift.
  host: { class: 'block' },
})
export class VintedListingAiComponent {
  readonly source = input.required<ListingAiInput>();
  readonly scope = input.required<string>();
  readonly disabled = input(false);
  readonly applied = output<ListingAiPatch>();
  protected readonly icon = LucideSparkles;
  protected readonly usageIcon = LucideGauge;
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
  protected readonly patch = signal<ListingAiSuggestion | null>(null);
  protected readonly articleNotesLimit = 1000;
  protected readonly articleNotes = new FormControl('', {
    nonNullable: true,
    validators: [Validators.maxLength(this.articleNotesLimit)],
  });
  protected readonly showNotes = computed(
    () => this.dialog() === 'suggest' && this.source().mode === 'optimize' && !this.patch(),
  );
  protected readonly excludedFields = signal<ReadonlySet<PatchField>>(new Set());
  protected readonly usage = signal<ListingAiUsage | null>(null);
  protected readonly preview = computed(() => {
    const patch = this.patch();
    if (!patch?.currentCategory || this.isSelected('category')) return patch;
    const { title, description, category, currentCategory } = patch;
    return { title, description, category, ...currentCategory };
  });
  protected readonly rows = computed(() => {
    const p = this.preview();
    if (!p) return [];
    const { content } = this.source();
    const entries: SuggestionRow[] = [
      { key: 'title', label: 'Titel', value: p.title },
      { key: 'description', label: 'Beschreibung', value: p.description },
      {
        key: 'category',
        label: 'Kategorie',
        previous: content.categoryLabel,
        value: p.category?.path,
      },
      {
        key: 'department',
        label: 'Zielgruppe',
        previous: content.attributes['accessory_department_label'],
        value: p.department?.label,
      },
      { key: 'brand', label: 'Marke', previous: content.brandLabel, value: p.brand?.name },
      { key: 'size', label: 'Größe', previous: content.sizeLabel, value: p.size },
      { key: 'condition', label: 'Zustand', previous: content.conditionLabel, value: p.condition },
      { key: 'color', label: 'Farbe', previous: content.colorLabels.join(', '), value: p.color },
      {
        key: 'material',
        label: 'Material',
        previous: content.materialLabels.join(', '),
        value: p.material,
      },
    ];
    for (const extra of p.extras ?? []) entries.push({ ...extra, key: `extra:${extra.key}` });
    return entries.filter((row) => row.value);
  });
  protected readonly selectedCount = computed(() => {
    const excluded = this.excludedFields();
    return this.rows().filter((row) => !excluded.has(row.key)).length;
  });
  protected readonly operations: Record<string, string> = {
    'photo-run': 'KI-Hintergrund',
    details: 'Inserat mit Fotos prüfen',
    rewrite: 'Inserat optimieren (Text)',
    'extract-foreground': 'Freistellung',
    'generate-background': 'Hintergrund',
    'replace-background': 'Manuell markierter Hintergrund',
    'generate-tryon': 'KI-Tragebild',
    'studio-light': 'KI-Studiolicht',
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
    this.articleNotes.reset({ value: '', disabled: false });
  }
  protected open(kind: 'usage' | 'suggest') {
    if (this.dialog() || (kind === 'suggest' && !this.canSuggest())) return;
    this.openedScope = this.scope();
    this.dialog.set(kind);
    this.error.set('');
    this.patch.set(null);
    this.excludedFields.set(new Set());
    this.usage.set(null);
    if (kind === 'usage') {
      const { workspaceId } = this.source();
      void this.runRequest(async (signal) => {
        const data = await this.api.usage(workspaceId);
        if (!signal.aborted) this.usage.set(data);
      });
    } else if (this.source().mode === 'complete') {
      void this.suggest();
    }
  }

  protected async suggest() {
    if (
      this.dialog() !== 'suggest' ||
      this.patch() ||
      this.busy() ||
      !this.canSuggest() ||
      this.articleNotes.invalid ||
      this.openedScope !== this.scope()
    )
      return;
    const source = this.source();
    const notes = this.articleNotes.value.trim();
    this.articleNotes.disable();
    await this.runRequest(async (signal) => {
      const patch = await this.api.suggest(source, signal, notes);
      if (!signal.aborted && this.openedScope === this.scope()) this.patch.set(patch);
    });
  }

  private async runRequest(request: (signal: AbortSignal) => Promise<void>) {
    const controller = new AbortController();
    this.controller = controller;
    this.error.set('');
    this.busy.set(true);
    try {
      await request(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted)
        this.error.set(
          error instanceof Error ? error.message : 'Die KI-Anfrage ist fehlgeschlagen.',
        );
    } finally {
      if (!controller.signal.aborted) {
        this.controller = null;
        this.articleNotes.enable();
        this.busy.set(false);
      }
    }
  }
  protected accept() {
    const patch = this.preview();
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
    if (patch.department && !excluded.has('department')) filtered.department = patch.department;
    if (patch.brand && !excluded.has('brand')) filtered.brand = patch.brand;
    if (patch.size && !excluded.has('size')) filtered.size = patch.size;
    if (patch.condition && !excluded.has('condition')) filtered.condition = patch.condition;
    if (patch.color && !excluded.has('color')) filtered.color = patch.color;
    if (patch.material && !excluded.has('material')) filtered.material = patch.material;
    const extras = patch.extras?.filter((extra) => !excluded.has(`extra:${extra.key}`));
    if (extras?.length) filtered.extras = extras;
    this.close();
    this.applied.emit(filtered);
  }
}
