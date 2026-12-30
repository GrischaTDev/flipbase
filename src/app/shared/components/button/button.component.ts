import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { LucideDynamicIcon, LucideIconInput, LucideLoader2 } from '@lucide/angular';
import { NgTemplateOutlet } from '@angular/common';
import { Params, RouterLink } from '@angular/router';
import { PremiumEffectComponent } from '../premium-effect/premium-effect.component';

export type ButtonVariant =
  | 'primary'
  | 'premium'
  | 'discord'
  | 'secondary'
  | 'ai-feature'
  | 'ai-action'
  | 'segment'
  | 'brand-hover'
  | 'favorite'
  | 'image-overlay'
  | 'image-tool'
  | 'upload'
  | 'destructive'
  | 'ghost'
  | 'list-row'
  | 'plain'
  | 'table-action'
  | 'thumbnail-remove'
  | 'toggle'
  | 'vote';

export type TableActionTone = 'neutral' | 'brand' | 'positive' | 'warning' | 'critical';

/** `inset`: Knopf innerhalb einer Segmentleiste, die selbst die Feldhöhe vorgibt. */
export type ButtonSize = 'slim' | 'md' | 'lg' | 'search' | 'comfortable' | 'touch' | 'inset';

@Component({
  selector: 'app-button',
  imports: [LucideDynamicIcon, NgTemplateOutlet, RouterLink, PremiumEffectComponent],
  templateUrl: './button.component.html',
  styleUrl: './button.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.inline-block]': '!fullWidth()',
    '[class.block]': 'fullWidth()',
    '[class.w-full]': 'fullWidth()',
    '[class.max-w-full]': 'wrapLabel()',
  },
})
export class ButtonComponent {
  readonly variant = input<ButtonVariant>('secondary');
  readonly tone = input<TableActionTone>('neutral');
  readonly size = input<ButtonSize>('md');
  readonly density = input<'default' | 'compact' | 'menu'>('default');
  readonly shape = input<'default' | 'circle' | 'capsule'>('default');
  readonly loading = input<boolean>(false);
  readonly disabled = input<boolean>(false);
  readonly icon = input<LucideIconInput | null>(null);
  readonly iconPosition = input<'start' | 'end'>('start');
  readonly iconOnly = input<boolean>(false);
  readonly fullWidth = input<boolean>(false);
  readonly wrapLabel = input(false);
  readonly contentAlign = input<'center' | 'start'>('center');
  readonly type = input<'button' | 'submit' | 'reset'>('button');
  readonly formId = input('');
  readonly link = input<string | null>(null);
  readonly href = input<string | null>(null);
  readonly target = input<'_self' | '_blank'>('_self');
  readonly queryParams = input<Params | null>(null);
  readonly fragment = input<string | null>(null);
  readonly ariaLabel = input<string>('');
  readonly title = input<string>('');
  readonly ariaExpanded = input<boolean | null>(null);
  readonly ariaPressed = input<boolean | null>(null);
  readonly ariaControls = input<string>('');
  readonly ariaHaspopup = input<'dialog' | 'menu' | 'listbox' | null>(null);

  readonly clicked = output<MouseEvent>();

  protected readonly spinnerIcon = LucideLoader2;

  readonly effectiveDisabled = computed(() => this.disabled() || this.loading());

  protected readonly buttonClasses = computed(() => {
    const focusColor =
      this.variant() === 'image-tool'
        ? 'focus-visible:outline-media-light'
        : this.variant() === 'table-action'
          ? 'focus-visible:outline-fb-text-primary'
          : 'focus-visible:outline-[color:var(--fb-control-focus)]';
    const compactImageAction =
      this.variant() === 'thumbnail-remove' ||
      (this.variant() === 'image-tool' && this.density() === 'compact');
    const base =
      'fb-button inline-flex items-center font-medium ' +
      (this.wrapLabel() ? 'leading-normal ' : 'leading-4 ') +
      'select-none cursor-pointer ' +
      (compactImageAction
        ? 'pointer-coarse:min-h-7 pointer-coarse:min-w-7 '
        : this.size() === 'inset'
          ? ''
          : 'pointer-coarse:min-h-11 pointer-coarse:min-w-11 ') +
      'focus-visible:outline-2 focus-visible:outline-offset-2 ' +
      'disabled:cursor-not-allowed disabled:opacity-40';

    const width = this.fullWidth() ? 'w-full' : '';
    const alignment =
      this.contentAlign() === 'start' ? 'justify-start text-left' : 'justify-center';

    const variantStyles: Record<ButtonVariant, string> = {
      primary: 'linear-btn-primary text-fb-on-accent',
      // Kaufaktionen: Logo-Gelb mit dem gemeinsamen Premium-Effekt.
      premium: 'linear-btn-primary text-fb-on-accent relative isolate',
      discord: 'bg-[#5865F2] hover:bg-[#4752C4] text-white shadow-sm font-semibold',
      // Ein eingeschalteter Filter auf kritische Inhalte (z. B. gesperrte Konten) bleibt sichtbar markiert.
      secondary:
        this.ariaPressed() && this.tone() === 'critical'
          ? 'border border-transparent bg-fb-critical-surface text-fb-critical hover:bg-fb-critical-border'
          : 'linear-btn-secondary',
      // Füllt die Zeilenhöhe, damit nebeneinanderliegende KI-Aktionen gleich hoch bleiben.
      'ai-feature': 'fb-button-ai-feature h-full font-semibold',
      'ai-action': 'fb-button-ai-action font-semibold',
      segment: this.ariaPressed()
        ? 'bg-fb-surface text-fb-text-primary shadow-sm font-medium'
        : 'bg-transparent text-fb-text-secondary hover:bg-fb-surface-hover font-medium',
      'brand-hover':
        'bg-fb-surface text-fb-text-secondary border border-fb-border shadow-sm hover:bg-fb-brand-strong hover:border-fb-brand-strong hover:text-fb-on-accent focus-visible:bg-fb-brand-strong focus-visible:text-fb-on-accent',
      favorite: this.ariaPressed()
        ? 'bg-fb-critical-surface text-fb-critical border border-fb-critical-border shadow-sm hover:bg-fb-critical-border'
        : 'bg-fb-surface text-fb-critical border border-fb-border shadow-sm hover:bg-fb-critical-surface hover:border-fb-critical-border',
      // Dunkle Bildwerkzeuge liegen auf der vorhandenen Leiste, auch im hellen Theme.
      'image-tool':
        'relative text-media-light/80 ' +
        (this.ariaExpanded() ? 'bg-media-light/15 ' : '') +
        (this.tone() === 'critical'
          ? 'hover:bg-fb-critical-surface hover:text-fb-critical'
          : 'hover:bg-media-light/10 hover:text-media-light'),
      upload:
        'border border-dashed border-fb-border bg-fb-subtle text-fb-text-secondary hover:border-fb-primary hover:bg-fb-surface-hover',
      'image-overlay':
        'max-sm:min-h-11 max-sm:min-w-11 ' +
        ((this.density() === 'compact'
          ? 'min-h-7 min-w-7 border border-white/25 bg-media-ink/60 '
          : 'min-h-11 min-w-11 border border-white/25 bg-media-ink/85 ') +
          'shadow-sm hover:bg-media-ink focus-visible:outline-fb-brand-strong ' +
          (this.ariaPressed() ? 'text-fb-brand-strong' : 'text-white')),
      destructive:
        'bg-fb-critical-surface hover:bg-fb-critical-border text-fb-critical border border-fb-critical-border shadow-sm font-semibold focus-visible:outline-fb-critical',
      ghost:
        'bg-transparent text-fb-text-secondary hover:text-fb-text-primary hover:bg-fb-surface-hover border border-transparent',
      'list-row':
        this.tone() === 'critical'
          ? 'bg-transparent text-fb-critical hover:bg-fb-critical-surface border border-transparent'
          : this.ariaPressed()
            ? 'bg-fb-well text-fb-text-primary border border-transparent'
            : 'bg-transparent text-fb-text-primary hover:bg-fb-surface-hover border border-transparent',
      plain:
        'bg-transparent text-fb-text-secondary hover:text-fb-text-primary p-0 border-0 underline-offset-4 hover:underline',
      'table-action': 'border border-transparent bg-transparent text-fb-text-muted shadow-none',
      // Mehrfachauswahl als Knopfreihe, z. B. Wochentage: eingeschaltet dunkel gefüllt.
      toggle: this.ariaPressed()
        ? 'border border-fb-text-primary bg-fb-text-primary text-fb-surface font-medium'
        : 'border border-fb-border bg-fb-surface text-fb-text-secondary hover:bg-fb-surface-hover hover:text-fb-text-primary font-medium',
      'thumbnail-remove':
        'rounded-full border border-media-line bg-media-light text-media-ink shadow-sm hover:bg-media-hover focus-visible:outline-media-ink',
      // Stimme für einen Beitrag: abgegeben in Logo-Gelb, sonst als ruhige Kachel.
      vote: this.ariaPressed()
        ? 'border border-fb-brand-border bg-fb-brand text-fb-on-accent font-semibold hover:bg-fb-brand-strong'
        : 'border border-fb-border bg-fb-surface text-fb-text-primary font-semibold hover:bg-fb-surface-hover',
    };

    const tableActionToneStyles: Record<TableActionTone, string> = {
      neutral:
        'hover:bg-fb-surface-hover hover:text-fb-text-primary focus-visible:bg-fb-surface-hover focus-visible:text-fb-text-primary',
      brand:
        'hover:bg-[var(--fb-color-brand-surface)] hover:text-[var(--fb-color-brand-text)] focus-visible:bg-[var(--fb-color-brand-surface)] focus-visible:text-[var(--fb-color-brand-text)]',
      positive:
        'hover:bg-[var(--fb-color-success-surface)] hover:text-[var(--fb-color-success-text)] focus-visible:bg-[var(--fb-color-success-surface)] focus-visible:text-[var(--fb-color-success-text)]',
      warning:
        'hover:bg-[var(--fb-color-warning-surface)] hover:text-[var(--fb-color-warning-text)] focus-visible:bg-[var(--fb-color-warning-surface)] focus-visible:text-[var(--fb-color-warning-text)]',
      critical:
        'hover:bg-[var(--fb-color-critical-surface)] hover:text-[var(--fb-color-critical-text)] focus-visible:bg-[var(--fb-color-critical-surface)] focus-visible:text-[var(--fb-color-critical-text)]',
    };

    const sizeStyles: Record<ButtonSize, string> = this.iconOnly()
      ? {
          slim:
            this.variant() === 'thumbnail-remove'
              ? 'h-7 w-7 px-0 text-body rounded-full gap-0'
              : 'h-7 w-7 px-0 text-body rounded-lg gap-0',
          md: 'h-7 w-7 px-0 text-body rounded-lg gap-0',
          lg: 'h-8 w-8 px-0 text-body rounded-lg gap-0',
          search: 'h-9 w-9 px-0 text-body rounded-lg gap-0',
          comfortable: 'h-10 w-10 px-0 text-body rounded-lg gap-0',
          touch: 'h-11 w-11 px-0 text-sm rounded-lg gap-0',
          inset:
            'h-6 w-7 px-0 text-body rounded-[5px] gap-0 pointer-coarse:h-[30px] pointer-coarse:w-9',
        }
      : {
          slim: 'h-7 text-body rounded-lg gap-1.5',
          md: 'h-7 text-body rounded-lg gap-1.5',
          lg: 'h-8 text-body rounded-lg gap-2',
          search: 'h-9 text-body rounded-lg gap-1.5',
          comfortable: 'h-10 text-body rounded-lg gap-1.5',
          touch: 'h-11 text-sm rounded-lg gap-2',
          inset: 'h-6 text-body rounded-[5px] gap-1.5 pointer-coarse:h-[30px]',
        };
    const voteTile = this.variant() === 'vote' && this.density() !== 'compact';
    const horizontalPadding =
      this.iconOnly() || voteTile
        ? ''
        : this.variant() === 'plain'
          ? 'px-0'
          : {
              slim: 'px-2',
              md: 'px-3',
              lg: 'px-4',
              search: 'px-2',
              comfortable: 'px-3',
              touch: 'px-4',
              inset: 'px-2',
            }[this.size()];
    const wrapStyles =
      this.density() === 'compact' && this.variant() !== 'list-row'
        ? 'max-w-full min-w-0 py-0.5 wrap-anywhere max-sm:min-h-11'
        : 'max-w-full min-w-0 py-2';
    const sizeClasses =
      this.variant() === 'upload'
        ? 'min-h-11 rounded-lg text-body gap-1.5'
        : this.variant() === 'image-tool' && !this.iconOnly()
          ? 'h-8 rounded-lg gap-1.5 text-caption font-semibold'
          : this.wrapLabel() && !this.iconOnly()
            ? sizeStyles[this.size()].replace(/\bh-/, 'min-h-')
            : sizeStyles[this.size()];

    return [
      base,
      focusColor,
      alignment,
      width,
      this.variant() === 'upload'
        ? this.density() === 'compact'
          ? 'py-3'
          : 'py-5'
        : this.wrapLabel()
          ? wrapStyles
          : '',
      variantStyles[this.variant()],
      this.size() !== 'inset' &&
      [
        'primary',
        'premium',
        'secondary',
        'destructive',
        'discord',
        'ai-action',
        'ai-feature',
        'ghost',
        'toggle',
        'brand-hover',
        'favorite',
      ].includes(this.variant())
        ? this.iconOnly()
          ? 'fb-touch-surface fb-touch-square'
          : 'fb-touch-surface'
        : '',
      this.variant() === 'table-action' ? tableActionToneStyles[this.tone()] : '',
      voteTile
        ? 'h-16 w-14 flex-col justify-center gap-0.5 rounded-xl text-title leading-5'
        : this.variant() === 'list-row'
          ? this.density() === 'menu'
            ? 'min-h-7 rounded-md py-1 text-body gap-2'
            : this.density() === 'compact'
              ? 'min-h-11 rounded-lg py-2 text-body gap-2'
              : 'min-h-18 rounded-lg py-3 text-sm gap-2'
          : this.shape() === 'circle' || this.shape() === 'capsule'
            ? sizeClasses.replace('rounded-lg', 'rounded-full')
            : [
                  'table-action',
                  'thumbnail-remove',
                  'image-overlay',
                  'ai-feature',
                  'ai-action',
                ].includes(this.variant())
              ? sizeClasses
              : sizeClasses.replace('rounded-lg', 'rounded-md'),
      horizontalPadding,
    ]
      .filter(Boolean)
      .join(' ');
  });

  protected readonly iconClasses = computed(() => {
    if (this.variant() === 'image-tool') return 'h-3.5 w-3.5 shrink-0';
    const tint =
      this.variant() === 'ai-feature' || this.variant() === 'ai-action'
        ? ' text-[color:var(--fb-ai-button-icon)]'
        : '';
    const filled =
      (this.variant() === 'favorite' || this.variant() === 'image-overlay') && this.ariaPressed()
        ? ' fill-current'
        : '';
    switch (this.size()) {
      case 'slim':
        return (
          (this.variant() === 'table-action' ? 'w-4 h-4 shrink-0' : 'w-3.5 h-3.5 shrink-0') +
          filled +
          tint
        );
      case 'lg':
        return 'w-5 h-5 shrink-0' + filled + tint;
      case 'md':
      default:
        return 'w-4 h-4 shrink-0' + filled + tint;
    }
  });

  protected handleClick(event: MouseEvent): void {
    if (this.effectiveDisabled()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    this.clicked.emit(event);
  }
}
