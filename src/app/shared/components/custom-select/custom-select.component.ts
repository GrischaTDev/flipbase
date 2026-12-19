import { BadgeComponent, type BadgeTone } from '../badge/badge.component';
import { FormFieldComponent } from '../form-field/form-field.component';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  forwardRef,
  inject,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import {
  LucideDynamicIcon,
  LucideIconInput,
  LucideChevronsUpDown,
  LucidePlus,
  LucideCheck as Check,
} from '@lucide/angular';

export interface SelectOption<T = string> {
  value: T;
  label: string;
  searchText?: string;
  badgeClass?: string;
  badge?: { readonly text: string; readonly tone: BadgeTone };
  colorClass?: string;
  /** Anzahl rechts in der geöffneten Liste; im geschlossenen Feld nicht sichtbar. */
  count?: number;
  icon?: LucideIconInput;
  description?: string;
}

let nextCustomSelectId = 0;

@Component({
  selector: 'app-custom-select',
  imports: [LucideDynamicIcon, FormFieldComponent, BadgeComponent, NgTemplateOutlet],
  templateUrl: './custom-select.component.html',
  styleUrl: './custom-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => CustomSelectComponent),
      multi: true,
    },
  ],
  host: {
    /*
      Ohne dieses `block` ist das eigene Element ein Inline-Element und damit
      nur so breit wie sein Inhalt - das `w-full` im Inneren bezieht sich dann
      auf genau diese Breite und bewirkt nichts. Die Felder schrumpfen auf die
      Laenge des laengsten Eintrags zusammen.
    */
    class: 'block',
    '[class.relative]': 'true',
    '[class.z-50]': 'isOpen()',
  },
})
export class CustomSelectComponent<T = string> implements ControlValueAccessor {
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly trigger = viewChild.required<ElementRef<HTMLElement>>('trigger');
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private readonly destroyRef = inject(DestroyRef);
  private readonly instanceId = ++nextCustomSelectId;
  protected readonly supportsPopover = typeof HTMLElement.prototype.showPopover === 'function';
  protected readonly panelPosition = signal({ left: 0, top: 0, width: 160, maxHeight: 240 });

  readonly options = input.required<readonly SelectOption<T>[]>();
  protected readonly triggerDescription = computed(() => {
    const id = this.resolvedTriggerId();
    const field = this.error() ? id + '-error' : this.helpText() ? id + '-help' : '';
    const badge = this.selectedOption()?.badge ? id + '-badge' : '';
    return [field, badge].filter(Boolean).join(' ') || null;
  });
  readonly searchable = input(false);
  readonly queryChange = output<string>();
  readonly emptyLabel = input('Keine passenden Einträge');
  /** Eine Suche im bestehenden Inserat ändert die Auswahl erst beim Bestätigen eines Treffers. */
  readonly keepSelectionWhileSearching = input(false);
  readonly value = model<T | null>(null);
  readonly placeholder = input<string>('Bitte wählen...');
  /** `chip`: Filterchip in einer Werkzeugleiste; bleibt auch bei Touch bei 13px Schrift. */
  readonly variant = input<'default' | 'pill' | 'filter' | 'toolbar' | 'chip'>('default');
  /** Kleines Symbol oder Profilbild vor dem Wert, z. B. für Filterchips. */
  readonly leadingIcon = input<LucideIconInput | null>(null);
  readonly leadingImage = input<string | null>(null);
  /** Erscheint ab `sm` vor dem Wert, z. B. „Änderungen:“; auf dem Handy nur der Wert. */
  readonly valuePrefix = input('');
  /** `sheet`: Bei Touchbedienung öffnet die Auswahl als Blatt von unten. */
  readonly touchPresentation = input<'popover' | 'sheet'>('popover');
  readonly sheetTitle = input('');
  readonly size = input<'sm' | 'md'>('sm');
  protected readonly popupChevron = LucideChevronsUpDown;
  protected readonly actionIcon = LucidePlus;
  protected readonly triggerClasses = computed(() => {
    const base =
      'fb-select-trigger group flex w-full cursor-pointer items-center gap-2 overflow-hidden border text-body leading-4 font-medium text-[var(--fb-control-text)] [font-family:var(--fb-control-font)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--fb-control-focus)] disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:min-h-11';
    if (this.variant() === 'pill') {
      return (
        base +
        ' min-h-7 rounded-md px-3 ' +
        (this.selectedOption()?.colorClass ||
          'border-transparent bg-[var(--fb-control-bg)] hover:bg-[var(--fb-control-hover)]')
      );
    }
    if (this.variant() === 'chip') {
      return (
        base +
        ' fb-touch-surface fb-select-chip min-h-7 rounded-md border-transparent bg-[var(--fb-control-bg)] pl-2.5 hover:bg-[var(--fb-control-hover)]'
      );
    }
    if (this.variant() === 'filter' || this.variant() === 'toolbar') {
      return (
        base +
        ' fb-touch-surface min-h-7 rounded-md border-transparent bg-[var(--fb-control-bg)] pl-3 hover:bg-[var(--fb-control-hover)]'
      );
    }
    return (
      base +
      ' fb-touch-surface rounded-md border-transparent bg-[var(--fb-control-bg)] pl-3 hover:bg-[var(--fb-control-hover)] ' +
      'min-h-7'
    );
  });
  readonly label = input('');
  readonly helpText = input('');
  readonly error = input<string | null>(null);
  readonly disabled = input<boolean>(false);
  readonly widthClass = input<string>('w-full');
  readonly minPanelWidth = input(160);
  readonly openDirection = input<'auto' | 'down' | 'up'>('auto');
  readonly ariaLabel = input.required<string>();
  readonly triggerId = input<string>('');
  readonly actionLabel = input<string | null>(null);
  readonly required = input(false);
  readonly requiredIndicator = input(false);
  readonly action = output<void>();

  readonly isOpen = signal<boolean>(false);
  readonly sheetOpen = signal(false);
  readonly isDisabled = signal<boolean>(false);
  readonly isDropUp = signal<boolean>(false);
  readonly activeIndex = signal(-1);
  readonly query = signal('');
  private readonly activeOption = signal<SelectOption<T> | null>(null);
  private suppressSearchFocus = false;
  private openTriggerRect: DOMRect | null = null;

  readonly visibleOptions = computed(() => {
    if (!this.searchable()) return this.options();
    const term = this.query().trim().toLocaleLowerCase('de');
    if (!term) return this.options();
    return this.options().filter((option) =>
      `${option.label} ${option.searchText ?? ''}`.toLocaleLowerCase('de').includes(term),
    );
  });

  readonly resolvedTriggerId = computed(
    () => this.triggerId() || `custom-select-trigger-${this.instanceId}`,
  );
  readonly listboxId = computed(() => `${this.resolvedTriggerId()}-listbox`);
  readonly activeDescendantId = computed(() =>
    this.isOpen() && this.activeIndex() >= 0 && this.activeIndex() < this.visibleOptions().length
      ? this.optionId(this.activeIndex())
      : null,
  );

  readonly checkIcon = Check;

  private onChange: (value: T | null) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  readonly effectiveDisabled = computed(() => this.disabled() || this.isDisabled());

  private readonly closeWhenDisabled = effect(() => {
    if (this.effectiveDisabled() && this.isOpen()) this.closeDropdown(false);
  });

  private readonly reconcileActiveIndex = effect(() => {
    if (!this.isOpen()) return;
    const options = this.visibleOptions();

    const currentIndex = this.activeIndex();
    if (options.length === 0) {
      if (currentIndex !== -1) this.setActiveIndex(-1);
      return;
    }

    const currentActiveOption = this.activeOption();
    const retainedIndex = currentActiveOption
      ? options.findIndex((option) => option.value === currentActiveOption.value)
      : -1;
    if (retainedIndex >= 0) {
      if (currentIndex !== retainedIndex) this.setActiveIndex(retainedIndex);
      return;
    }

    const selectedIndex = options.findIndex((option) => option.value === this.value());
    this.setActiveIndex(
      selectedIndex >= 0 ? selectedIndex : Math.min(Math.max(currentIndex, 0), options.length - 1),
    );
  });

  readonly selectedOption = computed(() => {
    const val = this.value();
    if (val === null || val === undefined) return null;
    return this.options().find((opt) => opt.value === val) || null;
  });

  constructor() {
    effect((onCleanup) => {
      if (!this.isOpen()) return;
      const owner = this.elementRef.nativeElement.ownerDocument;
      const outside = (event: MouseEvent) => this.onDocumentClick(event);
      owner.addEventListener('click', outside, true);
      onCleanup(() => owner.removeEventListener('click', outside, true));
    });
    // Scrollen der Liste ist erlaubt; bei bewegtem Anker schließen, statt ein losgelöstes Menü zu zeigen.
    const onScroll = (event: Event) => {
      if (!this.isOpen()) return;
      if (this.panel()?.nativeElement.contains(event.target as Node)) return;
      const triggerRect = this.trigger().nativeElement.getBoundingClientRect();
      // Der Fokusscroll vor dem Öffnen kann sein Ereignis erst danach zustellen.
      if (
        triggerRect.top === this.openTriggerRect?.top &&
        triggerRect.left === this.openTriggerRect.left
      )
        return;
      this.closeDropdown(false);
    };
    const onResize = () => {
      if (this.isOpen()) this.closeDropdown(false);
    };
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    this.destroyRef.onDestroy(() => {
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    });
  }

  // ControlValueAccessor methods
  writeValue(obj: T | null): void {
    this.value.set(obj);
  }

  registerOnChange(fn: (value: T | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.isDisabled.set(isDisabled);
  }

  toggleDropdown(event?: MouseEvent): void {
    if (event) {
      event.preventDefault();
    }
    if (this.effectiveDisabled()) return;

    if (!this.isOpen()) this.openDropdown('selected');
    else this.closeDropdown();
  }

  openDropdown(initial: 'selected' | 'first' | 'last'): void {
    if (this.effectiveDisabled()) return;
    this.openTriggerRect = this.trigger().nativeElement.getBoundingClientRect();
    this.sheetOpen.set(
      this.touchPresentation() === 'sheet' &&
        !this.searchable() &&
        (window.matchMedia?.('(pointer: coarse)').matches ?? false),
    );
    if (this.searchable() && !this.isOpen()) this.query.set('');

    if (this.openDirection() === 'auto') {
      const rect = this.elementRef.nativeElement.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      // If less than 240px below and there's enough space above, open upwards
      this.isDropUp.set(spaceBelow < 240 && rect.top > spaceBelow);
    } else {
      this.isDropUp.set(this.openDirection() === 'up');
    }

    const selectedIndex = this.visibleOptions().findIndex(
      (option) => option.value === this.value(),
    );
    const fallbackIndex = initial === 'last' ? this.visibleOptions().length - 1 : 0;
    this.setActiveIndex(selectedIndex >= 0 ? selectedIndex : fallbackIndex);
    this.isOpen.set(true);
    this.onTouched();
    if (this.supportsPopover) {
      afterNextRender(
        () => {
          const panel = this.panel()?.nativeElement;
          if (!this.isOpen() || !panel) return;
          // Die native oberste Ebene entkommt Overflow und Transform der Modal-Vorfahren.
          panel.showPopover();
          const rect = this.trigger().nativeElement.getBoundingClientRect();
          const margin = 8;
          const gap = 6;
          const width = Math.min(
            Math.max(rect.width, this.minPanelWidth()),
            window.innerWidth - margin * 2,
          );
          const available = this.isDropUp()
            ? rect.top - gap - margin
            : window.innerHeight - rect.bottom - gap - margin;
          const maxHeight = Math.max(0, Math.min(240, available));
          const height = Math.min(panel.offsetHeight, maxHeight);
          this.panelPosition.set({
            left: Math.max(
              margin,
              Math.min(
                this.variant() === 'pill' ? rect.right - width : rect.left,
                window.innerWidth - width - margin,
              ),
            ),
            top: this.isDropUp() ? Math.max(margin, rect.top - gap - height) : rect.bottom + gap,
            width,
            maxHeight,
          });
          this.scrollActiveOptionIntoViewAfterRender();
        },
        { injector: this.injector },
      );
    }
  }

  closeDropdown(restoreFocus = true): void {
    this.isOpen.set(false);
    if (this.query()) this.queryChange.emit('');
    this.query.set('');
    this.clearActiveOption();
    if (!restoreFocus) return;

    const trigger = this.trigger().nativeElement;
    queueMicrotask(() => {
      this.suppressSearchFocus = true;
      trigger.focus();
      queueMicrotask(() => (this.suppressSearchFocus = false));
    });
  }

  selectOption(option: SelectOption<T>, event?: MouseEvent): void {
    if (event) {
      event.preventDefault();
    }
    if (this.effectiveDisabled()) return;

    this.value.set(option.value);
    this.onChange(option.value);
    this.closeDropdown();
  }

  triggerAction(): void {
    if (this.effectiveDisabled()) return;
    this.closeDropdown(false);
    // Ein nachfolgender Dialog merkt sich diesen bleibenden Auslöser,
    // statt den beim Schließen des Menüs entfernten Aktionsbutton.
    this.suppressSearchFocus = true;
    this.trigger().nativeElement.focus();
    this.suppressSearchFocus = false;
    this.action.emit();
  }

  setActiveIndex(index: number): void {
    const lastIndex = this.visibleOptions().length - 1;
    const nextIndex = lastIndex < 0 ? -1 : Math.min(Math.max(index, 0), lastIndex);
    if (nextIndex < 0) {
      this.clearActiveOption();
      return;
    }

    this.activeIndex.set(nextIndex);
    this.activeOption.set(this.visibleOptions()[nextIndex] ?? null);
    this.scrollActiveOptionIntoViewAfterRender();
  }

  onTriggerBlur(): void {
    this.onTouched();
  }

  selectActiveOption(): void {
    if (this.effectiveDisabled()) return;
    const option = this.visibleOptions()[this.activeIndex()];
    if (option) this.selectOption(option);
  }

  optionId(index: number): string {
    return `${this.listboxId()}-option-${index}`;
  }

  onTriggerKeydown(event: KeyboardEvent): void {
    if (this.effectiveDisabled()) return;

    if (event.key === 'Tab') {
      if (this.isOpen()) this.closeDropdown(false);
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (this.isOpen()) this.selectActiveOption();
      else this.openDropdown('selected');
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (this.isOpen()) this.setActiveIndex(this.activeIndex() + 1);
      else this.openDropdown('first');
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (this.isOpen()) this.setActiveIndex(this.activeIndex() - 1);
      else this.openDropdown('last');
      return;
    }

    if (!this.isOpen()) return;

    if (event.key === 'Home') {
      event.preventDefault();
      this.setActiveIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      this.setActiveIndex(this.options().length - 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.closeDropdown();
    }
  }

  onSearchFocus(): void {
    if (!this.suppressSearchFocus && !this.isOpen()) this.openDropdown('selected');
  }

  onSearchInput(event: Event): void {
    const term = (event.target as HTMLInputElement).value;
    if (!this.isOpen()) this.openDropdown('first');
    if (!this.keepSelectionWhileSearching() && this.value() !== null) {
      this.value.set(null);
      this.onChange(null);
    }
    this.query.set(term);
    this.queryChange.emit(term);
    this.setActiveIndex(0);
  }

  onSearchKeydown(event: KeyboardEvent): void {
    if (this.effectiveDisabled()) return;
    if (event.key === 'Tab') {
      if (this.isOpen()) this.closeDropdown(false);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (this.isOpen()) this.selectActiveOption();
      else this.openDropdown('selected');
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (this.isOpen())
        this.setActiveIndex(this.activeIndex() + (event.key === 'ArrowDown' ? 1 : -1));
      else this.openDropdown(event.key === 'ArrowDown' ? 'first' : 'last');
    } else if (event.key === 'Escape' && this.isOpen()) {
      event.preventDefault();
      event.stopPropagation();
      this.closeDropdown();
    }
  }

  onSheetBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.closeDropdown();
  }

  onDocumentClick(event: MouseEvent): void {
    if (!this.isOpen()) return;
    const target = event.target as HTMLElement;
    if (
      !this.trigger().nativeElement.contains(target) &&
      !this.panel()?.nativeElement.contains(target)
    ) {
      this.closeDropdown(false);
    }
  }

  onPanelWheel(event: WheelEvent): void {
    const panel = this.panel()?.nativeElement;
    if (!panel) return;
    const atTop = panel.scrollTop <= 0 && event.deltaY < 0;
    const atBottom =
      panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 1 && event.deltaY > 0;
    if (atTop || atBottom) event.preventDefault();
  }

  private scrollActiveOptionIntoViewAfterRender(): void {
    afterNextRender(
      {
        mixedReadWrite: () => {
          if (!this.isOpen()) return;
          const panel = this.panel()?.nativeElement;
          const option =
            this.elementRef.nativeElement.querySelectorAll<HTMLElement>('[role="option"]')[
              this.activeIndex()
            ];
          if (!panel || !option || panel.clientHeight === 0) return;
          const panelTop = panel.getBoundingClientRect().top + panel.clientTop;
          const panelBottom = panelTop + panel.clientHeight;
          const optionRect = option.getBoundingClientRect();
          // scrollIntoView bewegt auch den Dialog und würde dessen Select schließen.
          if (optionRect.top < panelTop) panel.scrollTop += optionRect.top - panelTop;
          else if (optionRect.bottom > panelBottom)
            panel.scrollTop += optionRect.bottom - panelBottom;
        },
      },
      { injector: this.injector },
    );
  }

  private clearActiveOption(): void {
    this.activeIndex.set(-1);
    this.activeOption.set(null);
  }
}
