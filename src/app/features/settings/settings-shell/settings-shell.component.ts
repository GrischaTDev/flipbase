import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  LucideBell,
  LucideCreditCard,
  LucideLink,
  LucideMonitor,
  LucideHash,
  LucideBuilding2,
  LucideDatabase,
  LucideDynamicIcon,
  LucideIconInput,
  LucidePackage,
  LucideScale,
  LucideStore,
  LucideUser,
  LucideUsers,
} from '@lucide/angular';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { VERSION } from '../../../core/version';
import { PlatformOperatorService } from '../../../core/services/platform-operator.service';
import { PageLayoutService } from '../../../core/services/page-layout.service';
import {
  CustomSelectComponent,
  SelectOption,
} from '../../../shared/components/custom-select/custom-select.component';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { ACCOUNTANT_SETTINGS_SECTIONS } from '../../../core/config/accountant-pages';

export interface SettingsNavigationItem {
  readonly path: string;
  readonly label: string;
  readonly description: string;
  readonly icon: LucideIconInput;
}

export const SETTINGS_NAVIGATION: readonly SettingsNavigationItem[] = [
  {
    path: 'account',
    label: 'Konto',
    description: 'Persönliche Daten & Sicherheit',
    icon: LucideUser,
  },
  {
    path: 'subscription',
    label: 'Abonnement',
    description: 'Tarife und Rechnungen',
    icon: LucideCreditCard,
  },
  {
    path: 'legal',
    label: 'Rechtliches',
    description: 'Dokumente und Verträge',
    icon: LucideScale,
  },
  {
    path: 'ai-connections',
    label: 'KI-Verbindung',
    description: 'Persönliche KI-Zugänge',
    icon: LucideLink,
  },
  {
    path: 'company',
    label: 'Unternehmen',
    description: 'Geschäfts- und Rechnungsdaten',
    icon: LucideBuilding2,
  },
  {
    path: 'numbering',
    label: 'Nummernkreise',
    description: 'Formate und Zähler',
    icon: LucideHash,
  },
  { path: 'team', label: 'Team & Rollen', description: 'Zugriffe verwalten', icon: LucideUsers },
  {
    path: 'marketplaces',
    label: 'Marktplätze',
    description: 'Verkaufskanäle und Kontoverbindungen',
    icon: LucideStore,
  },
  {
    path: 'notifications',
    label: 'Benachrichtigungen',
    description: 'Push und weitere Benachrichtigungen',
    icon: LucideBell,
  },
  {
    path: 'store',
    label: 'Shop & Zahlungen',
    description: 'Zahlungsarten konfigurieren',
    icon: LucideStore,
  },
  {
    path: 'shipping',
    label: 'Versand',
    description: 'Versanddienste anbinden',
    icon: LucidePackage,
  },
  {
    path: 'app',
    label: 'App',
    description: 'Persönliche Darstellung',
    icon: LucideMonitor,
  },
  {
    path: 'data',
    label: 'Daten & Protokolle',
    description: 'Prüfprotokoll und Exporte',
    icon: LucideDatabase,
  },
] as const;

@Component({
  selector: 'app-settings-shell',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, LucideDynamicIcon, CustomSelectComponent],
  templateUrl: './settings-shell.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
})
export class SettingsShellComponent {
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly operator = inject(PlatformOperatorService);
  private readonly layout = inject(PageLayoutService);
  private readonly content = viewChild<ElementRef<HTMLElement>>('settingsContent');

  private readonly workspace = inject(WorkspaceService);
  readonly navigation = computed(() =>
    this.workspace.currentRole() === 'member'
      ? SETTINGS_NAVIGATION.filter((item) => item.path === 'notifications')
      : this.workspace.currentRole() === 'admin'
        ? SETTINGS_NAVIGATION.filter((item) => item.path !== 'subscription')
        : this.workspace.currentRole() === 'accountant'
          ? SETTINGS_NAVIGATION.filter((item) => ACCOUNTANT_SETTINGS_SECTIONS.includes(item.path))
          : SETTINGS_NAVIGATION,
  );
  readonly version = VERSION;
  readonly mobileOptions = computed<readonly SelectOption<string>[]>(() =>
    this.navigation().map((item) => ({
      value: item.path,
      label: item.label,
      description: item.description,
      icon: item.icon,
    })),
  );
  readonly currentPath = signal(this.pathFromUrl(this.router.url));
  readonly printView = signal(this.isPrintView(this.router.url));
  readonly currentItem = computed(
    () =>
      this.navigation().find((item) => item.path === this.currentPath()) ?? this.navigation()[0],
  );

  constructor() {
    this.layout.setViewportLocked(!this.printView());
    this.destroyRef.onDestroy(() => this.layout.setViewportLocked(false));
    void this.operator.isOperator();
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((event) => {
        const path = this.pathFromUrl(event.urlAfterRedirects);
        const printView = this.isPrintView(event.urlAfterRedirects);
        if (path !== this.currentPath() || printView !== this.printView()) {
          const content = this.content()?.nativeElement;
          if (content) content.scrollTop = 0;
        }
        this.currentPath.set(path);
        this.printView.set(printView);
        this.layout.setViewportLocked(!printView);
      });
  }

  async onMobileSectionChange(path: string | null): Promise<void> {
    if (!path || !this.navigation().some((item) => item.path === path)) return;
    await this.router.navigate(['/settings', path]);
  }

  private pathFromUrl(url: string): string {
    return url.split(/[?#]/u)[0].split('/').filter(Boolean)[1] ?? 'account';
  }

  private isPrintView(url: string): boolean {
    return url.split(/[?#]/u)[0].replace(/\/$/u, '') === '/settings/data/print';
  }
}
