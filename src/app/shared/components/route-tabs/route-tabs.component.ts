import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { LucideDynamicIcon, type LucideIconInput } from '@lucide/angular';
import { RouterLink } from '@angular/router';

export interface RouteTab {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly icon?: LucideIconInput;
  readonly count?: number;
}

@Component({
  selector: 'app-route-tabs',
  imports: [RouterLink, LucideDynamicIcon],
  templateUrl: './route-tabs.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class RouteTabsComponent {
  readonly tabs = input.required<readonly RouteTab[]>();
  readonly activeId = input.required<string>();
  readonly label = input('Bereiche');
  readonly compact = input(false);

  navigateWithKeys(event: KeyboardEvent, index: number, nav: HTMLElement): void {
    if (this.appearance() !== 'underline') return;
    const links = nav.querySelectorAll<HTMLAnchorElement>('a');
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
        next = (index + 1) % links.length;
        break;
      case 'ArrowLeft':
        next = (index + links.length - 1) % links.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = links.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    links[next]?.focus();
    links[next]?.click();
  }
  readonly appearance = input<'filled' | 'underline'>('filled');
}
