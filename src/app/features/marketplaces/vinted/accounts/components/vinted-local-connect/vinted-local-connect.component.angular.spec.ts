import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import {
  VintedLocalExtensionBridge,
  type VintedLocalAccountStatus,
} from '../../services/vinted-local-extension-bridge';
import { VintedLocalExtensionStore } from '../../services/vinted-local-extension.store';
import { VintedLocalSetupComponent } from '../vinted-local-setup/vinted-local-setup.component';
import { AuthService } from '../../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { createMarketplaceFixtures } from '../../../../shared/testing/marketplace-fixtures';
import { VintedLocalConnectComponent } from './vinted-local-connect.component';

const account = {
  ...createMarketplaceFixtures().connections[0],
  connectionId: '35000000-0000-4000-8000-000000000021',
  executionMode: 'local' as const,
};
const profileAccount = signal<VintedLocalAccountStatus | null | undefined>(undefined);
const validBinding = signal(false);
const identify = vi.fn().mockRejectedValue(new Error('Melde Dich zuerst an.'));
let restore: (() => void) | undefined;
beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: VintedLocalConnectComponent,
      path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-local-connect/vinted-local-connect.component.ts',
    },
    {
      type: VintedLocalSetupComponent,
      path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-local-setup/vinted-local-setup.component.ts',
    },
    { type: BadgeComponent, path: 'src/app/shared/components/badge/badge.component.ts' },
    { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
    { type: CardComponent, path: 'src/app/shared/components/card/card.component.ts' },
    {
      type: NoticeBannerComponent,
      path: 'src/app/shared/components/notice-banner/notice-banner.component.ts',
    },
  ]);
});
afterAll(() => restore?.());
beforeEach(() => {
  TestBed.resetTestingModule();
  vi.clearAllMocks();
  profileAccount.set(undefined);
  validBinding.set(false);
  const parameters = convertToParamMap({ connectionId: account.connectionId });
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: { paramMap: of(parameters), snapshot: { paramMap: parameters } },
      },
      {
        provide: MarketplaceAccountStore,
        useValue: {
          connections: signal([account]),
          canManage: signal(true),
          loading: signal(false),
          selectedConnection: signal(account),
          selectConnection: vi.fn(),
        },
      },
      { provide: AuthService, useValue: { currentUser: signal({ id: 'operator' }) } },
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: signal({ id: account.workspaceId }) },
      },
      {
        provide: VintedLocalExtensionBridge,
        useValue: {
          localAccount: profileAccount,
          installed: signal(true),
          checkingInstallation: signal(false),
          installationCheckFailed: signal(false),
          checkInstallation: vi.fn(),
        },
      },
      {
        provide: VintedLocalExtensionStore,
        useValue: {
          connection: signal(null),
          error: signal(null),
          notice: signal(null),
          binding: signal(null),
          imported: signal(null),
          busy: signal(false),
          hasValidBinding: validBinding,
          canRevoke: () => false,
          identify,
        },
      },
    ],
  });
});
function render() {
  const fixture = TestBed.createComponent(VintedLocalConnectComponent);
  fixture.detectChanges();
  return fixture;
}
function connectButton(root: HTMLElement): HTMLButtonElement | undefined {
  return [...root.querySelectorAll('button')].find((element) =>
    element.textContent?.includes('Konto verbinden'),
  );
}
it('führt ohne gültige Freigabe direkt durch die gemeinsame Einrichtung', () => {
  const root = render().nativeElement as HTMLElement;
  expect(root.querySelector('app-vinted-local-setup')).not.toBeNull();
  expect(root.textContent).toContain('Erweiterung erkannt');
  expect(root.textContent).not.toContain('Entwicklermodus');
  expect(root.textContent).not.toContain('Jetzt synchronisieren');
});
it('zeigt bei gültiger Freigabe die Verwaltung statt der Einrichtung', () => {
  validBinding.set(true);
  const root = render().nativeElement as HTMLElement;
  expect(root.querySelector('app-vinted-local-setup')).toBeNull();
  expect(root.textContent).toContain('Jetzt synchronisieren');
  expect(root.textContent).toContain('Nachrichtenzugriff freigeben');
});
it('verhindert das Verbinden in einem anders verknüpften Browserprofil', () => {
  profileAccount.set({
    boundUsername: 'andereskonto',
    boundConnectionId: '35000000-0000-4000-8000-000000000022',
    expiresAt: '2026-10-07T10:00:00.000Z',
    state: 'linked',
  });
  const root = render().nativeElement as HTMLElement;
  expect(root.textContent).toContain('@andereskonto');
  const button = connectButton(root);
  expect(button?.disabled).toBe(true);
  button?.click();
  expect(identify).not.toHaveBeenCalled();
});
it('erneuert eine abgelaufene Verknüpfung desselben Browserprofils', async () => {
  profileAccount.set({
    boundUsername: null,
    boundConnectionId: account.connectionId,
    expiresAt: '2026-10-05T10:00:00.000Z',
    state: 'expired',
  });
  const fixture = render();
  const button = connectButton(fixture.nativeElement);
  expect(button?.disabled).toBe(false);
  button?.click();
  await fixture.whenStable();
  fixture.detectChanges();
  expect(identify).toHaveBeenCalledOnce();
  expect(fixture.nativeElement.textContent).toContain('Melde Dich zuerst an.');
});
