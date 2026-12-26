import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { VERSION } from '../../../core/version';
import { PlatformOperatorService } from '../../../core/services/platform-operator.service';
import { PageLayoutService } from '../../../core/services/page-layout.service';
import {
  CustomSelectComponent,
  SelectOption,
} from '../../../shared/components/custom-select/custom-select.component';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { isWorkspaceShopActive } from '../../../core/models/workspace-shop.models';
import {
  SETTINGS_GROUPS,
  settingsGroups,
  settingsSectionMenu,
  settingsUrl,
} from '../../../core/config/settings-navigation';

@Component({
  selector: 'app-settings-shell',
  imports: [RouterOutlet, CustomSelectComponent],
  templateUrl: './settings-shell.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class SettingsShellComponent {
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly operator = inject(PlatformOperatorService);
  private readonly layout = inject(PageLayoutService);

  private readonly workspace = inject(WorkspaceService);
  private readonly groups = computed(() =>
    settingsGroups(
      this.workspace.currentRole(),
      isWorkspaceShopActive(this.workspace.currentWorkspace()),
    ),
  );
  private readonly shopItem = {
    ...SETTINGS_GROUPS.flatMap((g) => g.items).find((item) => item.path === 'store')!,
    label: 'Shop & Zahlungen',
    description: 'Zahlungsarten konfigurieren',
  };
  readonly navigation = computed(() => this.groups().flatMap((group) => group.items));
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
  readonly currentItem = computed(() =>
    this.currentPath() === 'store'
      ? this.shopItem
      : (this.navigation().find((item) => item.path === this.currentPath()) ??
        this.navigation()[0]),
  );

  constructor() {
    this.layout.sectionMenu.set(settingsSectionMenu(this.groups, this.currentPath));
    this.destroyRef.onDestroy(() => this.layout.sectionMenu.set(null));
    void this.operator.isOperator();
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((event) => {
        const path = this.pathFromUrl(event.urlAfterRedirects);
        // Jeder Bereich beginnt oben, auch nach einer weit gescrollten Seite.
        if (path !== this.currentPath()) window.scrollTo({ top: 0, behavior: 'instant' });
        this.currentPath.set(path);
      });
  }

  async onMobileSectionChange(path: string | null): Promise<void> {
    if (!path || !this.navigation().some((item) => item.path === path)) return;
    await this.router.navigateByUrl(settingsUrl(path));
  }

  private pathFromUrl(url: string): string {
    return url.split(/[?#]/u)[0].split('/').filter(Boolean)[1] ?? 'account';
  }
}
