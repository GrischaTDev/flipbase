import { MarketplaceSettingsContextService } from './core/services/marketplace-settings-context.service';
import { isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, PLATFORM_ID, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { TRANSLATIONS_DE } from './core/i18n/translations';
import { ToastContainerComponent } from './shared/components/toast/toast-container.component';
import { ToastSyncBridgeService } from './shared/components/toast/toast-sync-bridge.service';
import { AppStartupService } from './core/services/app-startup.service';
import { PwaUpdateNoticeComponent } from './shared/components/pwa-update-notice/pwa-update-notice.component';
import { PwaService } from './core/services/pwa.service';
import { PwaInstallDialogComponent } from './shared/components/pwa-install-dialog/pwa-install-dialog.component';
import { PushNavigationService } from './core/services/push-navigation.service';
import { PushNavigationNoticeComponent } from './shared/components/push-navigation-notice/push-navigation-notice.component';
import { OfflinePurchaseContextService } from './features/purchases/services/offline-purchase-context.service';
import { PurchaseBufferService } from './features/purchases/services/purchase-buffer.service';

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    ToastContainerComponent,
    PwaUpdateNoticeComponent,
    PushNavigationNoticeComponent,
    PwaInstallDialogComponent,
  ],
  templateUrl: './app.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  protected readonly startup = this.browser ? inject(AppStartupService) : null;
  protected readonly pwa = this.browser ? inject(PwaService) : null;
  protected readonly pushNavigation = this.browser ? inject(PushNavigationService) : null;
  protected readonly title = signal('flipbase');

  constructor() {
    if (!this.browser) return;
    inject(ToastSyncBridgeService);
    inject(OfflinePurchaseContextService);
    inject(PurchaseBufferService);
    inject(MarketplaceSettingsContextService);
    const translate = inject(TranslateService);
    translate.setTranslation('de', TRANSLATIONS_DE, true);
    translate.use('de');
  }
}
