import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import { LucideDynamicIcon, LucideIconInput, LucideX } from '@lucide/angular';
import { ModalDialogDirective } from '../../directives/modal-dialog.directive';

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'full';
export type ModalTone = 'neutral' | 'brand' | 'info' | 'success' | 'caution' | 'critical';

@Component({
  selector: 'app-modal-shell',
  imports: [ModalDialogDirective, LucideDynamicIcon],
  templateUrl: './modal-shell.component.html',
  styleUrl: './modal-shell.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'contents',
    '[attr.data-printable]': "printable() ? '' : null",
  },
})
export class ModalShellComponent {
  readonly title = input.required<string>();
  readonly centered = input(false);
  readonly subtitle = input<string>('');
  readonly icon = input<LucideIconInput | null>(null);
  readonly iconTone = input<ModalTone>('info');
  readonly size = input<ModalSize>('lg');
  /** `adaptive`: auf dem Handy als Blatt von unten, ab `sm` mittig wie `center`. */
  readonly presentation = input<'center' | 'drawer' | 'sheet' | 'adaptive'>('center');
  /** Auf kleinen Bildschirmen folgen kurze Eingaben der Unterkante, lange Formulare nutzen die ganze Fläche. */
  readonly mobileLayout = input<'fullscreen' | 'sheet' | 'center'>();
  protected readonly resolvedMobileLayout = computed(() => {
    if (this.mobileLayout()) return this.mobileLayout();
    if (this.centered()) return 'center';
    switch (this.presentation()) {
      case 'sheet':
      case 'adaptive':
        return 'sheet';
      case 'drawer':
        return this.drawerStyle() === 'flush-right' ? 'drawer' : 'fullscreen';
      default:
        return this.size() === 'sm' ? 'sheet' : 'fullscreen';
    }
  });
  readonly drawerWidth = input<'default' | 'wide'>('default');
  readonly drawerStyle = input<'default' | 'flush-right'>('default');
  readonly closeOnBackdrop = input<boolean>(false);
  readonly hasFooter = input<boolean>(true);
  readonly closeLabel = input('Dialog schließen');
  /** Beim Drucken nur den Beleg im Inhaltsbereich zeigen. */
  readonly printable = input(false);

  readonly closed = output<void>();

  private readonly destroyRef = inject(DestroyRef);
  private closeState: 'open' | 'closing' | 'closed' = 'open';
  private closingAnimations: Animation[] = [];
  private stopMotionListener: (() => void) | undefined;

  protected readonly closeIcon = LucideX;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.stopMotionListener?.();
      this.stopMotionListener = undefined;
      for (const animation of this.closingAnimations) animation.cancel();
    });
  }

  protected readonly cardClasses = computed(() => {
    if (this.presentation() === 'sheet')
      return 'linear-surface fb-dialog-surface flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-2xl animate-modal-card';
    if (this.presentation() === 'drawer')
      return `linear-surface fb-dialog-surface fb-drawer-floating flex h-full w-full ${this.drawerWidth() === 'wide' ? 'max-w-[620px]' : 'max-w-lg'} flex-col overflow-hidden rounded-2xl ${this.drawerStyle() === 'flush-right' ? 'fb-drawer-slide-right' : 'animate-modal-card'}`;
    const base =
      this.presentation() === 'adaptive'
        ? 'linear-surface fb-dialog-surface flex min-h-0 max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-2xl animate-modal-card sm:max-h-[calc(100dvh-3rem)] sm:rounded-2xl'
        : 'linear-surface fb-dialog-surface flex min-h-0 max-h-[calc(100dvh-1.5rem)] w-full flex-col overflow-hidden rounded-2xl animate-modal-card sm:max-h-[calc(100dvh-3rem)]';

    const sizeClasses: Record<ModalSize, string> = {
      sm: 'max-w-md',
      md: 'max-w-xl',
      lg: 'max-w-[620px]',
      xl: 'max-w-4xl',
      '2xl': 'max-w-7xl',
      full: 'max-w-6xl',
    };

    return [base, sizeClasses[this.size()]].join(' ');
  });

  protected readonly overlayClasses = computed(() =>
    this.presentation() === 'sheet'
      ? 'fb-dialog-overlay fb-safe-drawer fixed inset-0 z-50 flex h-dvh items-end justify-center overflow-hidden animate-fade-in'
      : this.presentation() === 'drawer'
        ? 'fb-dialog-overlay fb-safe-drawer fixed inset-0 z-50 flex h-dvh items-stretch justify-end overflow-clip p-2 sm:p-3 animate-fade-in'
        : this.presentation() === 'adaptive'
          ? 'fb-dialog-overlay fb-safe-drawer fixed inset-0 z-50 flex h-dvh items-end justify-center overflow-hidden animate-fade-in sm:items-center sm:p-6'
          : 'fb-dialog-overlay fb-safe-modal fixed inset-0 z-50 flex h-dvh items-center justify-center overflow-hidden p-3 sm:p-6 animate-fade-in',
  );

  protected readonly iconToneClasses = computed(() => {
    if (this.centered() && this.iconTone() === 'brand')
      return 'bg-fb-brand-strong text-fb-on-accent border-transparent';
    const tones: Record<ModalTone, string> = {
      neutral:
        'bg-fb-status-neutral-surface text-fb-status-neutral border-fb-status-neutral-border',
      brand: 'bg-fb-brand-surface text-fb-brand border-fb-brand-border',
      info: 'bg-fb-info-surface text-fb-info border-fb-info-border',
      success: 'bg-fb-success-surface text-fb-success border-fb-success-border',
      caution: 'bg-fb-warning-surface text-fb-warning border-fb-warning-border',
      critical: 'bg-fb-critical-surface text-fb-critical border-fb-critical-border',
    };
    return tones[this.iconTone()];
  });

  protected requestClose(surface: HTMLElement, overlay: HTMLElement): void {
    if (this.presentation() !== 'drawer' || this.drawerStyle() !== 'flush-right') {
      this.closed.emit();
      return;
    }
    if (this.closeState !== 'open') return;
    this.closeState = 'closing';

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (
      reducedMotion.matches ||
      typeof surface.animate !== 'function' ||
      typeof overlay.animate !== 'function'
    ) {
      this.finishClose();
      return;
    }

    // Beim frühen Schließen ohne Sprung an der gerade sichtbaren Position umkehren.
    const transform = getComputedStyle(surface).transform;
    const opacity = getComputedStyle(overlay).opacity;
    const options: KeyframeAnimationOptions = {
      duration: 200,
      easing: 'cubic-bezier(0.4, 0, 1, 1)',
      fill: 'forwards',
    };
    this.closingAnimations = [
      surface.animate([{ transform }, { transform: 'translateX(calc(100% + 1rem))' }], options),
      overlay.animate([{ opacity }, { opacity: 0 }], options),
    ];
    const finishForReducedMotion = () => {
      if (reducedMotion.matches) for (const animation of this.closingAnimations) animation.finish();
    };
    reducedMotion.addEventListener('change', finishForReducedMotion);
    this.stopMotionListener = () =>
      reducedMotion.removeEventListener('change', finishForReducedMotion);

    void Promise.all(this.closingAnimations.map((animation) => animation.finished)).then(
      () => this.finishClose(),
      () => this.finishClose(),
    );
  }

  private finishClose(): void {
    if (this.destroyRef.destroyed || this.closeState !== 'closing') return;
    this.closeState = 'closed';
    this.stopMotionListener?.();
    this.stopMotionListener = undefined;
    // Endzustand bis zum DOM-Abbau halten; dabei bleiben Fokusfalle und Seitensperre aktiv.
    this.closed.emit();
  }
}
