import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ADMIN_NAVIGATION_GROUPS } from '../../core/config/platform-admin-navigation';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { PageLayoutService, pageContentMaxWidth } from '../../core/services/page-layout.service';
import { HeaderComponent } from '../header/header.component';
import { ClassicSidebarComponent } from '../sidebar/classic-sidebar.component';
import { ClassicBottomNavComponent } from '../bottom-nav/classic-bottom-nav.component';
import { SidebarComponent } from '../sidebar/sidebar.component';
import { BottomNavComponent } from '../bottom-nav/bottom-nav.component';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    HeaderComponent,
    SidebarComponent,
    ClassicSidebarComponent,
    ClassicBottomNavComponent,
    BottomNavComponent,
    ConfirmDialogComponent,
  ],
  templateUrl: './shell.component.html',
  host: { class: 'fb-admin block', '[class.new-design]': 'newDesign()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShellComponent {
  private readonly pageLayout = inject(PageLayoutService);
  readonly newDesign = this.pageLayout.newDesign;
  private readonly router = inject(Router);
  private readonly currentPage = computed(
    () =>
      this.router.lastSuccessfulNavigation()?.finalUrl?.root.children['primary']?.segments[0]?.path,
  );
  readonly detailMenu = computed(() => {
    if (!this.newDesign()) return;
    const path = this.router.lastSuccessfulNavigation()?.finalUrl?.toString().split(/[?#]/)[0];
    if (!path?.startsWith('/admin/')) return;
    return ADMIN_NAVIGATION_GROUPS.flatMap((g) => g.items).find((item) =>
      item.children?.some((child) => child.path === path),
    );
  });
  readonly widescreenAvailable = computed(() => this.currentPage() !== 'dashboard');
  readonly widescreen = computed(
    () =>
      this.currentPage() !== 'plans' && this.widescreenAvailable() && this.pageLayout.widescreen(),
  );
  readonly viewportLocked = this.pageLayout.viewportLocked;
  readonly fullWidth = computed(
    () =>
      this.currentPage() !== 'plans' && (this.widescreen() || this.pageLayout.width() === 'full'),
  );
  readonly contentMaxWidth = computed(() => {
    if (this.fullWidth()) return pageContentMaxWidth('full');
    const page =
      this.router.lastSuccessfulNavigation()?.finalUrl?.root.children['primary']?.segments;
    if (page?.[0]?.path === 'admin' && ['overview', 'system'].includes(page[1]?.path))
      return '108.75rem';
    return pageContentMaxWidth('medium');
  });

  readonly isSidebarOpen = signal<boolean>(false);

  toggleSidebar(): void {
    this.isSidebarOpen.update((v) => !v);
  }

  closeSidebar(): void {
    this.isSidebarOpen.set(false);
  }
}
