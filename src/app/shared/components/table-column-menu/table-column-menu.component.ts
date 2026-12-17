import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  LucideDynamicIcon,
  LucideArrowUpDown as ArrowUpDown,
  LucideEye as Eye,
  LucideEyeOff as EyeOff,
  LucideGripVertical as GripVertical,
  LucideLock as Lock,
  LucideRefreshCcw as RefreshCcw,
  LucideColumns3 as Columns3,
  LucideChevronDown as ChevronDown,
  LucideCheck as Check,
} from '@lucide/angular';
import {
  ColumnDefinition,
  SortDirection,
  SortFieldOption,
  TableSortState,
} from '../../../core/models/table-preferences.models';

let nextMenuId = 0;

@Component({
  selector: 'app-table-column-menu',
  imports: [LucideDynamicIcon],
  templateUrl: './table-column-menu.component.html',
  styleUrl: './table-column-menu.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'relative inline-block',
    '(document:click)': 'onDocumentClick($event)',
    '(keydown.escape)': 'onEscapePressed()',
    '(window:resize)': 'onViewportChange()',
    '(window:scroll)': 'onViewportChange()',
  },
})
export class TableColumnMenuComponent<
  TColumnId extends string = string,
  TSortField extends string = string,
> {
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly triggerBtn = viewChild<ElementRef<HTMLButtonElement>>('triggerBtn');
  private readonly sortTriggerBtn = viewChild<ElementRef<HTMLButtonElement>>('sortTriggerBtn');
  private readonly panel = viewChild<ElementRef<HTMLDivElement>>('panel');
  private readonly sortMenu = viewChild<ElementRef<HTMLDivElement>>('sortMenu');

  readonly panelId = `table-column-menu-${++nextMenuId}`;
  readonly headingId = `${this.panelId}-heading`;
  readonly sortMenuId = `${this.panelId}-sort-fields`;

  protected readonly icons = {
    columns: Columns3,
    sort: ArrowUpDown,
    eye: Eye,
    eyeOff: EyeOff,
    drag: GripVertical,
    lock: Lock,
    reset: RefreshCcw,
    chevron: ChevronDown,
    check: Check,
  };

  // Inputs
  readonly columns = input.required<readonly ColumnDefinition<TColumnId>[]>();
  readonly sortOptions = input.required<readonly SortFieldOption<TSortField>[]>();
  readonly currentSort = input.required<TableSortState<TSortField>>();
  readonly viewModified = input(false);

  // Outputs
  readonly columnVisibilityToggled = output<TColumnId>();
  readonly columnsReordered = output<{ previousIndex: number; currentIndex: number }>();
  readonly sortChanged = output<TableSortState<TSortField>>();
  readonly viewResetRequested = output<void>();

  // State
  readonly isOpen = signal<boolean>(false);
  readonly isSortMenuOpen = signal<boolean>(false);
  readonly panelPosition = signal({ top: 8, left: 8 });
  readonly panelPlacement = signal<'above' | 'below'>('below');
  readonly panelMaxHeight = signal(828);
  readonly sortMenuPosition = signal({ top: 8, left: 8 });
  readonly sortMenuPlacement = signal<'above' | 'below'>('below');
  readonly sortMenuMaxHeight = signal(480);
  readonly sortDirections: readonly SortDirection[] = ['asc', 'desc'];
  protected readonly draggedIndex = signal<number | null>(null);

  protected readonly sortedColumns = computed(() =>
    [...this.columns()].sort((a, b) => a.order - b.order),
  );

  protected readonly visibleCount = computed(
    () => this.columns().filter((col) => col.visible).length,
  );

  protected readonly currentSortOption = computed(() =>
    this.sortOptions().find((option) => option.value === this.currentSort().field),
  );

  protected sortDirectionLabel(direction: SortDirection): string {
    const kind = this.currentSortOption()?.kind ?? 'text';
    if (kind === 'date') return direction === 'asc' ? 'Älteste zuerst' : 'Neueste zuerst';
    if (kind === 'number') return direction === 'asc' ? 'Kleinste zuerst' : 'Größte zuerst';
    return direction === 'asc' ? 'A–Z' : 'Z–A';
  }

  toggleOpen(): void {
    const nextIsOpen = !this.isOpen();
    this.isOpen.set(nextIsOpen);
    if (!nextIsOpen) this.isSortMenuOpen.set(false);
    if (nextIsOpen) {
      afterNextRender(
        {
          mixedReadWrite: () => {
            this.positionPanel();
            if (typeof window !== 'undefined' && 'requestAnimationFrame' in window) {
              window.requestAnimationFrame(() => {
                this.positionPanel();
                this.positionSortMenu();
              });
            }
            this.panel()?.nativeElement.querySelector<HTMLElement>('[data-popover-focus]')?.focus();
          },
        },
        { injector: this.injector },
      );
    }
  }

  resetView(): void {
    this.viewResetRequested.emit();
    afterNextRender(
      {
        mixedReadWrite: () => this.triggerBtn()?.nativeElement.focus(),
      },
      { injector: this.injector },
    );
  }

  close(): void {
    if (this.isOpen()) {
      this.isOpen.set(false);
      this.isSortMenuOpen.set(false);
      this.triggerBtn()?.nativeElement.focus();
    }
  }

  onDocumentClick(event: MouseEvent): void {
    if (!this.isOpen()) return;
    const target = event.target as Node | null;
    if (target && !this.elementRef.nativeElement.contains(target)) {
      this.close();
    }
  }

  onEscapePressed(): void {
    if (this.isSortMenuOpen()) {
      this.isSortMenuOpen.set(false);
      this.sortTriggerBtn()?.nativeElement.focus();
      return;
    }
    this.close();
  }

  toggleSortMenu(): void {
    const opens = !this.isSortMenuOpen();
    this.isSortMenuOpen.set(opens);
    if (typeof window !== 'undefined' && 'requestAnimationFrame' in window) {
      window.requestAnimationFrame(() => {
        this.positionPanel();
        this.positionSortMenu();
        if (opens) {
          this.sortMenu()
            ?.nativeElement.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
            ?.focus();
        }
      });
    }
  }

  selectSortField(field: TSortField): void {
    this.sortChanged.emit({ field, direction: this.currentSort().direction });
    this.isSortMenuOpen.set(false);
    this.sortTriggerBtn()?.nativeElement.focus();
  }

  selectSortDirection(direction: SortDirection): void {
    this.sortChanged.emit({ field: this.currentSort().field, direction });
    this.isSortMenuOpen.set(false);
    this.sortTriggerBtn()?.nativeElement.focus();
  }

  moveSortOptionFocus(event: Event, step: -1 | 1): void {
    event.preventDefault();
    const options = Array.from(
      this.sortMenu()?.nativeElement.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [],
    );
    if (options.length === 0) return;
    const currentIndex = options.indexOf(document.activeElement as HTMLButtonElement);
    const nextIndex =
      currentIndex < 0 ? 0 : (currentIndex + step + options.length) % options.length;
    options[nextIndex].focus();
  }

  onViewportChange(): void {
    if (!this.isOpen()) return;
    this.positionPanel();
    if (this.isSortMenuOpen()) this.positionSortMenu();
  }

  private positionPanel(): void {
    const trigger = this.triggerBtn()?.nativeElement;
    const panel = this.panel()?.nativeElement;
    if (!trigger || !panel) return;

    const triggerBox = trigger.getBoundingClientRect();
    const panelBox = panel.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
    const edge = 8;
    const gap = 8;
    const width = panelBox.width || 320;
    const height = panelBox.height || 480;

    const belowTop = triggerBox.bottom + gap;
    const aboveTop = triggerBox.top - height - gap;
    const top =
      belowTop + height <= viewportHeight - edge || aboveTop < edge
        ? Math.min(belowTop, viewportHeight - height - edge)
        : aboveTop;
    const placement =
      belowTop + height <= viewportHeight - edge || aboveTop < edge ? 'below' : 'above';
    const rightAlignedLeft = triggerBox.right - width;
    const left = Math.min(
      Math.max(edge, rightAlignedLeft),
      Math.max(edge, viewportWidth - width - edge),
    );

    const safeTop = Math.max(edge, top);
    this.panelPosition.set({
      top: safeTop,
      left,
    });
    this.panelPlacement.set(placement);
    this.panelMaxHeight.set(Math.max(180, viewportHeight - safeTop - edge));
  }

  private positionSortMenu(): void {
    const trigger = this.sortTriggerBtn()?.nativeElement;
    const menu = this.sortMenu()?.nativeElement;
    if (!trigger || !menu) return;

    const triggerBox = trigger.getBoundingClientRect();
    const menuBox = menu.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
    const edge = 8;
    const gap = 4;
    const width = menuBox.width || 224;
    const maxHeight = Math.max(96, viewportHeight - edge * 2);
    const contentHeight = menu.scrollHeight || menuBox.height || 300;
    const height = Math.min(contentHeight, maxHeight);
    this.sortMenuMaxHeight.set(maxHeight);
    const belowTop = triggerBox.bottom + gap;
    const aboveTop = triggerBox.top - height - gap;
    const opensBelow = belowTop + height <= viewportHeight - edge || aboveTop < edge;
    const top = opensBelow ? Math.min(belowTop, viewportHeight - height - edge) : aboveTop;
    const left = Math.min(
      Math.max(edge, triggerBox.right - width),
      Math.max(edge, viewportWidth - width - edge),
    );

    this.sortMenuPosition.set({ top: Math.max(edge, top), left });
    this.sortMenuPlacement.set(opensBelow ? 'below' : 'above');
  }

  moveColumnKeyboard(
    index: number,
    direction: 'up' | 'down',
    button: HTMLButtonElement,
    opposite: HTMLButtonElement,
  ): void {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= this.sortedColumns().length) return;
    this.columnsReordered.emit({ previousIndex: index, currentIndex: targetIndex });
    // Beim Verschieben kann der Browser den Fokus verlieren. Am Listenrand
    // bleibt nur die Gegenrichtung für dieselbe Spalte bedienbar.
    afterNextRender(
      {
        mixedReadWrite: () => {
          if (this.isOpen()) (button.disabled ? opposite : button).focus();
        },
      },
      { injector: this.injector },
    );
  }

  onDragStart(index: number): void {
    this.draggedIndex.set(index);
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
  }

  onDrop(targetIndex: number): void {
    const fromIndex = this.draggedIndex();
    if (fromIndex !== null && fromIndex !== targetIndex) {
      this.columnsReordered.emit({ previousIndex: fromIndex, currentIndex: targetIndex });
    }
    this.draggedIndex.set(null);
  }

  onDragEnd(): void {
    this.draggedIndex.set(null);
  }
}
