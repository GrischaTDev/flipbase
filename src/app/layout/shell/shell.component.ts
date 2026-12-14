import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { PageLayoutService, pageContentMaxWidth } from '../../core/services/page-layout.service';
import { HeaderComponent } from '../header/header.component';
import { SidebarComponent } from '../sidebar/sidebar.component';
import { BottomNavComponent } from '../bottom-nav/bottom-nav.component';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    HeaderComponent,
    SidebarComponent,
    BottomNavComponent,
    ConfirmDialogComponent,
  ],
  templateUrl: './shell.component.html',
  host: { class: 'fb-admin block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShellComponent {
  private readonly pageLayout = inject(PageLayoutService);
  private readonly router = inject(Router);
  private readonly fixedPlanLayout = computed(
    () =>
      this.router.lastSuccessfulNavigation()?.finalUrl?.root.children['primary']?.segments[0]
        ?.path === 'plans',
  );
  readonly widescreen = computed(() => !this.fixedPlanLayout() && this.pageLayout.widescreen());
  readonly viewportLocked = this.pageLayout.viewportLocked;
  readonly fullWidth = computed(
    () => !this.fixedPlanLayout() && (this.widescreen() || this.pageLayout.width() === 'full'),
  );
  readonly contentMaxWidth = computed(() =>
    pageContentMaxWidth(this.fullWidth() ? 'full' : 'medium'),
  );

  readonly isSidebarOpen = signal<boolean>(false);

  toggleSidebar(): void {
    this.isSidebarOpen.update((v) => !v);
  }

  closeSidebar(): void {
    this.isSidebarOpen.set(false);
  }
}
