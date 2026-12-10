import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../e2e/support/marketplace-rendering';
import { AuthService } from '../../core/services/auth.service';
import { TariffMotionService } from '../../core/services/tariff-motion.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { CloudSubscriptionComponent } from '../settings/pages/cloud-subscription/cloud-subscription.component';
import { CloudSubscriptionService } from '../settings/services/cloud-subscription.service';
import { AccountSubscriptionService } from './account-subscription.service';
import { plans } from './models/subscription-plans';
import { SubscriptionPlanSelectionComponent } from './subscription-plan-selection.component';

let restore: () => void;
beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: SubscriptionPlanSelectionComponent,
      path: 'src/app/features/subscriptions/subscription-plan-selection.component.ts',
    },
    {
      type: CloudSubscriptionComponent,
      path: 'src/app/features/settings/pages/cloud-subscription/cloud-subscription.component.ts',
    },
  ]);
});
afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());

describe('Bestehende Cloud-Pilotabos', () => {
  it('sperrt einen zusätzlichen Vertrag und bietet den geprüften bisherigen Vertrag zur Verwaltung an', async () => {
    const reason = 'Dein bestehendes Cloud-Abo benötigt vor dem Paketwechsel eine Prüfung.';
    const billing = {
      subscription: signal({
        paid: false,
        canBook: false,
        availablePlans: ['beta', 'standard', 'pro', 'ultra'],
        availableAddonPlans: [],
        legacyPilotBlockedReason: reason,
        legacyPilotWorkspaceId: 'legacy-workspace',
      }),
      message: signal(''),
      pending: signal(false),
      resumableChangeId: signal(null),
      state: { error: signal(undefined), isLoading: signal(false), reload: vi.fn() },
      open: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [SubscriptionPlanSelectionComponent],
      providers: [
        provideRouter([]),
        { provide: AccountSubscriptionService, useValue: billing },
        { provide: AuthService, useValue: { userName: signal('Konto'), userEmail: signal('') } },
        { provide: TariffMotionService, useValue: { paused: signal(true), toggle: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(SubscriptionPlanSelectionComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain(reason);
    const buttons = Array.from(host.querySelectorAll('button'));
    const choices = buttons.filter((button) => button.textContent?.includes('auswählen'));
    expect(choices).toHaveLength(4);
    expect(choices.every((button) => button.disabled)).toBe(true);
    fixture.componentInstance.book(plans[2]);
    expect(fixture.componentInstance.bookingPlan()).toBeNull();
    buttons
      .find((button) => button.textContent?.includes('Bestehendes Cloud-Abo verwalten'))
      ?.click();
    expect(billing.open).toHaveBeenCalledExactlyOnceWith('legacy_portal');
  });

  it('führt ein übernommenes Pilotabo vom bisherigen Einstieg zur kontoweiten Verwaltung', async () => {
    TestBed.configureTestingModule({
      imports: [CloudSubscriptionComponent],
      providers: [
        provideRouter([]),
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace: signal({ id: 'legacy-workspace', name: 'Bereich' }) },
        },
        {
          provide: CloudSubscriptionService,
          useValue: {
            status: vi.fn().mockResolvedValue({
              owner: true,
              accountManaged: true,
              accountPlanKey: 'pro',
              paid: true,
              canBook: false,
              hasCustomer: true,
              used: 2,
              paidUntil: '2027-01-09T12:00:00Z',
            }),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(CloudSubscriptionComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain(
      'Dein bisheriges Cloud-Abo wird jetzt über Dein Flipbase-Konto verwaltet.',
    );
    expect(host.querySelector('a[href="/settings/subscription"]')?.textContent).toContain(
      'Abo & Abrechnung öffnen',
    );
    expect(host.textContent).not.toContain('9,99');
    expect(host.textContent).not.toContain('von 1 belegt');
    expect(host.textContent).not.toContain('Cloud-Abo buchen');
    expect(host.textContent).toContain('Abo und Rechnungen verwalten');
  });
});
