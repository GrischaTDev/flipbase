import { BreakpointObserver } from '@angular/cdk/layout';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';

@Component({
  selector: 'app-mobile-save-bar',
  templateUrl: './mobile-save-bar.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'contents max-md:block',
    '[style.width.px]': 'pinned()?.width',
    '[style.height.px]': 'pinned()?.height',
  },
})
export class MobileSaveBarComponent {
  readonly label = input.required<string>();
  readonly enabled = input(true);
  readonly mobile = toSignal(
    inject(BreakpointObserver)
      .observe('(width < 48rem)')
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );
  protected readonly pinned = signal<{ width: number; height: number; top: number } | null>(null);

  constructor() {
    const slot = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterRenderEffect((onCleanup) => {
      if (
        !this.mobile() ||
        !this.enabled() ||
        typeof ResizeObserver === 'undefined' ||
        typeof IntersectionObserver === 'undefined'
      )
        return;
      const header = slot.closest('[data-shell-content]')?.querySelector('[data-shell-header]');
      if (!header || slot.closest('[role="dialog"]')) return;

      // Derselbe Button bleibt fokussiert. Sein Platz im Seitenkopf bleibt beim Anheften frei.
      let position: IntersectionObserver | undefined;
      const size = new ResizeObserver(() => {
        position?.disconnect();
        const top = header.getBoundingClientRect().height;
        const edge = top + 4;
        position = new IntersectionObserver(
          ([{ boundingClientRect: rect }]) => {
            this.pinned.set(
              rect.width && rect.top < edge
                ? { width: rect.width, height: rect.height, top }
                : null,
            );
          },
          { rootMargin: `-${edge}px 0px 0px`, threshold: 1 },
        );
        position.observe(slot);
      });
      size.observe(header);
      onCleanup(() => {
        size.disconnect();
        position?.disconnect();
        this.pinned.set(null);
      });
    });
  }
}
