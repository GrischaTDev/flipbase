import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { LucideBan } from '@lucide/angular';

const accountDotClasses = [
  'bg-account-blue-ink',
  'bg-account-teal-ink',
  'bg-account-indigo-ink',
  'bg-account-violet-ink',
] as const;

@Component({
  selector: 'app-vinted-card-photo-overlays',
  imports: [LucideBan],
  templateUrl: './vinted-card-photo-overlays.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'pointer-events-none absolute inset-2 grid grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_1fr_auto] items-start gap-1.5',
  },
})
export class VintedCardPhotoOverlaysComponent {
  readonly accountLabel = input<string | null | undefined>(null);
  readonly accountColorIndex = input(0);
  readonly accountBanned = input(false);
  readonly hidePrimaryOverlay = input(false);

  readonly bannedIcon = LucideBan;
  readonly accountDotClass = computed(
    () => accountDotClasses[Math.abs(this.accountColorIndex()) % accountDotClasses.length],
  );
}
