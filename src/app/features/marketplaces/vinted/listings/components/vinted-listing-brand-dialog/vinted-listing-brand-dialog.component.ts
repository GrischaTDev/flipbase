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
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { LucideLock } from '@lucide/angular';
import { VintedListingBrandProtection } from '../../services/vinted-listing-brand-protection';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { VintedBrandSearchService } from '../../../../../../core/services/vinted-brand-search.service';
import { AttributePickerComponent } from '../../../../../../shared/components/attribute-picker/attribute-picker.component';
import type { VintedBrand } from '../../../../../../core/models/vinted-brand.model';
import {
  validVintedListingBrand,
  type VintedListingBrandSelection,
} from '../../models/vinted-listing-brand-selection';

@Component({
  selector: 'app-vinted-listing-brand-dialog',
  templateUrl: './vinted-listing-brand-dialog.component.html',
  imports: [
    ReactiveFormsModule,
    ButtonComponent,
    ModalShellComponent,
    NoticeBannerComponent,
    TextFieldComponent,
    AttributePickerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedListingBrandDialogComponent {
  private readonly protection = inject(VintedListingBrandProtection);
  readonly lockIcon = LucideLock;
  // undefined bei Neuanlage, null wenn keine gespeicherte Marke beibehalten werden kann.
  readonly retainedBrandId = input<number | null | undefined>(undefined);
  readonly lockedOptions = computed(() => {
    const names = new Set(
      this.results()
        .filter((brand) => this.protection.protectedBrand(brand.id))
        .map((brand) => brand.name),
    );
    const saved = this.savedBrand();
    if (saved && this.protection.protectedBrand(saved.brandId)) names.add(saved.brandLabel);
    return names;
  });
  readonly disabledOptions = computed(() => {
    const names = new Set(
      this.results()
        .filter((brand) => this.blocked(brand.id))
        .map((brand) => brand.name),
    );
    const saved = this.savedBrand();
    if (saved && this.blocked(saved.brandId)) names.add(saved.brandLabel);
    return names;
  });
  readonly brandHint = computed(() => {
    const saved = this.savedBrand();
    if (
      !saved ||
      this.initialLabel() !== saved.brandLabel ||
      !this.protection.protectedBrand(saved.brandId)
    )
      return '';
    return 'Um diese Marke nach einem Marken- oder Kategoriewechsel wieder zu wählen, musst Du den Artikel neu einstellen.';
  });

  blocked(id: number | null): boolean {
    const retained = this.retainedBrandId();
    return retained !== undefined && retained !== id && this.protection.protectedBrand(id);
  }

  readonly fieldError = input<string | null>(null);
  readonly requiredIndicator = input(false);
  readonly inline = input(false);
  readonly edited = output<string>();
  readonly labelControl = new FormControl('', { nonNullable: true });
  readonly savedBrand = input<VintedListingBrandSelection | null>(null);
  private readonly inlineTerm = signal('');
  readonly labels = computed(() => {
    const term = this.inlineTerm().trim().toLocaleLowerCase('de');
    const saved = this.savedBrand()?.brandLabel ?? '';
    return [
      ...new Set([saved, 'Keine Marke', ...this.results().map((brand) => brand.name)]),
    ].filter((name) => name && name.toLocaleLowerCase('de').includes(term));
  });
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  readonly scopeKey = input.required<string>();
  readonly workspaceId = input.required<string>();
  readonly initialLabel = input('');
  readonly disabled = input(false);
  readonly selected = output<VintedListingBrandSelection>();
  readonly closed = output<void>();
  readonly query = new FormControl('', {
    nonNullable: true,
    validators: [Validators.maxLength(100)],
  });
  readonly results = signal<readonly VintedBrand[]>([]);
  readonly loading = signal(false);
  readonly searched = signal(false);
  readonly error = signal<string | null>(null);
  private readonly api = inject(VintedBrandSearchService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly binding = computed(() => JSON.stringify([this.scopeKey(), this.workspaceId()]));
  private loadedBinding: string | null = null;
  private generation = 0;
  private closing = false;

  constructor() {
    effect(() => {
      const id = this.savedBrand()?.brandId;
      if (id) untracked(() => void this.protection.load(id));
    });
    effect(() => {
      if (this.disabled()) this.labelControl.disable({ emitEvent: false });
      else this.labelControl.enable({ emitEvent: false });
    });
    effect(() => {
      const label = this.initialLabel();
      if (this.inline()) untracked(() => this.labelControl.setValue(label, { emitEvent: false }));
    });
    this.labelControl.valueChanges.pipe(takeUntilDestroyed()).subscribe((label) => {
      const saved = this.savedBrand();
      this.edited.emit(label);
      if (
        saved &&
        label === saved.brandLabel &&
        validVintedListingBrand(saved) &&
        !this.blocked(saved.brandId) &&
        this.canChoose(true)
      ) {
        this.selected.emit({ brandId: saved.brandId, brandLabel: saved.brandLabel });
        this.finishInlineSelection();
        return;
      }
      const brand = this.results().filter((brand) => brand.name === label);
      if (brand.length === 1) this.choose(brand[0]);
      if (label === 'Keine Marke') this.chooseNoBrand();
    });
    effect(() => {
      const binding = this.binding();
      const label = this.initialLabel();
      untracked(() => {
        if (this.loadedBinding === binding) return;
        this.loadedBinding = binding;
        this.closing = false;
        this.query.setValue(label === 'Keine Marke' ? '' : label, { emitEvent: false });
        this.invalidate();
      });
    });
    this.query.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.invalidate());
    this.destroyRef.onDestroy(() => {
      this.generation++;
      if (this.searchTimer) clearTimeout(this.searchTimer);
    });
  }
  searchText(query: string): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.inlineTerm.set(query);
    this.query.setValue(query);
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      void this.search();
    }, 200);
  }

  async search(): Promise<void> {
    const binding = this.binding();
    if (this.closing || this.disabled() || this.loading() || binding !== this.loadedBinding) return;
    if (this.query.invalid) {
      this.error.set('Kürze Deine Suche auf höchstens 100 Zeichen.');
      return;
    }
    const keyword = this.query.value.trim();
    if (!keyword && !this.inline()) {
      this.error.set('Gib einen Markennamen ein oder wähle „Keine Marke“.');
      return;
    }
    const generation = ++this.generation;
    this.results.set([]);
    this.searched.set(false);
    this.loading.set(true);
    this.error.set(null);
    try {
      const results = await this.api.search(keyword, this.workspaceId());
      if (!this.current(generation, binding)) return;
      const choices = new Map<number, VintedBrand>();
      for (const brand of results) {
        if (!validVintedListingBrand({ brandId: brand.id, brandLabel: brand.name })) continue;
        if (choices.has(brand.id) && choices.get(brand.id)!.name !== brand.name)
          throw new Error(
            'Die Markensuche hat widersprüchliche Ergebnisse geliefert. Versuche es erneut.',
          );
        choices.set(brand.id, brand);
      }
      this.protection.remember(results);
      this.results.set([...choices.values()]);
      this.searched.set(true);
    } catch (error) {
      if (this.current(generation, binding))
        this.error.set(
          error instanceof Error
            ? error.message
            : 'Die Vinted-Marken konnten nicht geladen werden. Versuche es erneut.',
        );
    } finally {
      if (this.current(generation, binding)) this.loading.set(false);
    }
  }

  choose(brand: VintedBrand): void {
    if (
      this.blocked(brand.id) ||
      !this.canChoose() ||
      !this.results().some((value) => value.id === brand.id && value.name === brand.name)
    )
      return;
    this.selected.emit({ brandId: brand.id, brandLabel: brand.name });
    if (this.inline()) this.finishInlineSelection();
  }
  chooseNoBrand(): void {
    if (this.canChoose(this.inline())) {
      this.selected.emit({ brandId: null, brandLabel: 'Keine Marke' });
      if (this.inline()) this.finishInlineSelection();
    }
  }
  close(): void {
    if (this.closing) return;
    this.closing = true;
    this.invalidate();
    this.closed.emit();
  }
  private canChoose(knownChoice = false): boolean {
    return (
      !this.closing &&
      !this.destroyRef.destroyed &&
      !this.disabled() &&
      (!this.loading() || knownChoice) &&
      this.loadedBinding === this.binding()
    );
  }
  private finishInlineSelection(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = null;
    this.invalidate();
  }
  private current(generation: number, binding: string): boolean {
    return (
      !this.destroyRef.destroyed && generation === this.generation && binding === this.binding()
    );
  }
  private invalidate(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = null;
    this.generation++;
    this.results.set([]);
    this.loading.set(false);
    this.searched.set(false);
    this.error.set(null);
  }
}
