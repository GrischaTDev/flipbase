import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  LucideApple,
  LucideArrowLeft,
  LucideCar,
  LucideClock,
  LucideFlag,
  LucideHand,
  LucideHeart,
  LucideLightbulb,
  LucidePalette,
  LucidePawPrint,
  LucideSmile,
  LucideTrophy,
} from '@lucide/angular';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { CustomSearchInputComponent } from '../../shared/components/custom-search-input/custom-search-input.component';
import {
  SegmentedChoiceComponent,
  type SegmentedChoiceOption,
} from '../../shared/components/segmented-choice/segmented-choice.component';
import { RecentEmojisService } from './recent-emojis.service';

const groupIcons = [
  LucideSmile,
  LucideHand,
  LucidePalette,
  LucidePawPrint,
  LucideApple,
  LucideCar,
  LucideTrophy,
  LucideLightbulb,
  LucideHeart,
  LucideFlag,
];
const batchSize = 48;

interface Glyph {
  emoji: string;
  label: string;
}
interface Entry extends Glyph {
  group?: number;
  tags?: string[];
  skins?: readonly Glyph[];
}
export function findEmojis(data: readonly Entry[], query: string, category: number | null) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return data.filter((item) => {
    // Einzeln kodierte Regionalzeichen gehören in der Auswahl zu den Flaggen.
    if (!terms.length) return (item.group ?? 9) === (category ?? 0);
    const text = [item.label, item.emoji, ...(item.tags ?? [])].join(' ').toLowerCase();
    return terms.every((word) => text.includes(word));
  });
}

@Component({
  selector: 'app-emoji-picker',
  imports: [ButtonComponent, CustomSearchInputComponent, SegmentedChoiceComponent],
  templateUrl: './emoji-picker.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'inline-flex',
    '(keydown.escape)': 'escape($event)',
  },
})
export class EmojiPickerComponent {
  readonly disabled = input(false);
  readonly picked = output<string>();
  protected readonly smile = LucideSmile;
  protected readonly previous = LucideArrowLeft;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private readonly grid = viewChild<ElementRef<HTMLElement>>('grid');
  private readonly search = viewChild(CustomSearchInputComponent);
  protected readonly visible = signal(false);
  protected readonly error = signal(false);
  protected readonly groups = signal<SegmentedChoiceOption<string>[]>([]);
  private readonly entries = signal<readonly Entry[]>([]);
  private readonly history = inject(RecentEmojisService);
  protected readonly category = signal('0');
  protected readonly query = signal('');
  protected readonly showingRecent = computed(
    () => this.category() === 'recent' && !this.query().trim(),
  );
  private readonly labels = computed(() => {
    const labels = new Map<string, string>();
    for (const item of this.entries()) {
      labels.set(item.emoji, item.label);
      for (const skin of item.skins ?? []) labels.set(skin.emoji, skin.label);
    }
    return labels;
  });
  private readonly recent = computed(() => {
    const items: Glyph[] = [];
    for (const emoji of this.history.symbols()) {
      const label = this.labels().get(emoji);
      if (label) items.push({ emoji, label });
    }
    return items;
  });
  private readonly limit = signal(batchSize);
  protected readonly variants = signal<readonly Glyph[] | null>(null);
  private readonly results = computed(() => {
    if (this.showingRecent()) return this.recent();
    return this.variants() ?? findEmojis(this.entries(), this.query(), Number(this.category()));
  });
  protected readonly shown = computed(() => this.results().slice(0, this.limit()));

  constructor() {
    afterRenderEffect((onCleanup) => {
      const panel = this.panel()?.nativeElement;
      if (!panel) return;
      panel.showPopover?.();
      const listeners = new AbortController();
      const { signal } = listeners;
      onCleanup(() => listeners.abort());
      const dismissOutside = (event: Event) => {
        if (event.target instanceof Node && !this.host.nativeElement.contains(event.target))
          this.visible.set(false);
      };
      document.addEventListener('pointerdown', dismissOutside, { signal });
      document.addEventListener('focusin', dismissOutside, { signal });
      const position = (event?: Event) => {
        if (event?.target instanceof Node && panel.contains(event.target)) return;
        this.positionPanel(panel);
      };
      position();
      document.addEventListener('scroll', position, { capture: true, signal });
      window.visualViewport?.addEventListener('resize', position, { signal });
      window.visualViewport?.addEventListener('scroll', position, { signal });
      panel
        .querySelector('[aria-pressed="true"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (!window.matchMedia('(pointer: coarse)').matches) {
        this.search()?.inputElement()?.nativeElement.focus({ preventScroll: true });
      }
    });
  }

  private positionPanel(panel: HTMLElement) {
    const anchor = this.host.nativeElement.getBoundingClientRect();
    const viewport = window.visualViewport;
    const gap = 8;
    const left = (viewport?.offsetLeft ?? 0) + gap;
    const top = (viewport?.offsetTop ?? 0) + gap;
    const width = (viewport?.width ?? window.innerWidth) - 2 * gap;
    const height = (viewport?.height ?? window.innerHeight) - 2 * gap;
    const above = anchor.top - top - gap;
    const below = top + height - anchor.bottom - gap;
    panel.style.maxWidth = `${width}px`;
    panel.style.maxHeight = `${Math.min(height, Math.max(200, above, below))}px`;
    panel.style.left = `${Math.max(left, Math.min(anchor.left, left + width - panel.offsetWidth))}px`;
    const y =
      above >= panel.offsetHeight || above >= below
        ? anchor.top - panel.offsetHeight - gap
        : anchor.bottom + gap;
    panel.style.top = `${Math.max(top, Math.min(y, top + height - panel.offsetHeight))}px`;
  }

  protected escape(event: Event) {
    if (!this.visible()) return;
    event.stopPropagation();
    this.visible.set(false);
    this.host.nativeElement.querySelector('button')?.focus({ preventScroll: true });
  }

  protected async toggle() {
    if (this.visible()) {
      this.visible.set(false);
      return;
    }
    this.filter('', this.history.symbols().length ? 'recent' : '0');
    this.error.set(false);
    this.visible.set(true);
    if (this.entries().length) return;
    try {
      const [data, messages] = await Promise.all([
        import('emojibase-data/de/data.json'),
        import('emojibase-data/de/messages.json'),
      ]);
      this.entries.set(data.default);
      this.groups.set([
        { value: 'recent', label: 'Zuletzt verwendet', icon: LucideClock },
        ...messages.default.groups.map(({ order, message }) => ({
          value: String(order),
          label: message,
          icon: groupIcons[order],
        })),
      ]);
    } catch {
      this.error.set(true);
    }
  }

  protected filter(query: string, category = this.category()) {
    this.query.set(query);
    this.category.set(category);
    this.showResults(null);
  }

  protected showResults(variants: readonly Glyph[] | null) {
    this.variants.set(variants);
    this.limit.set(batchSize);
    this.grid()?.nativeElement.scrollTo(0, 0);
  }

  protected loadMore(grid: HTMLElement) {
    if (
      this.limit() < this.results().length &&
      grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 48
    )
      this.limit.update((limit) => limit + batchSize);
  }

  protected select(item: Entry) {
    if (item.skins?.length && !this.variants()) {
      this.showResults([item, ...item.skins]);
      return;
    }
    this.visible.set(false);
    this.picked.emit(item.emoji);
  }
}
