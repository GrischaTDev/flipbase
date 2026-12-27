import '@angular/compiler';
import { Injector, signal, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../e2e/support/marketplace-rendering';
import type { PreparePage } from '../../../layout/page-preload.service';
import { AuthService } from '../../../core/services/auth.service';
import { PlatformOperatorService } from '../../../core/services/platform-operator.service';
import { CommunityApiService } from '../../community/community-api.service';
import { preloadPlatformTeam } from '../preload-platform-pages';
import { PlatformTeamComponent } from './platform-team.component';
import { preloadTeamAccess } from './preload-team-access';
import { TeamAccessComponent } from './team-access.component';

const directory = {
  ownerId: 'owner',
  roles: [],
  members: [
    { userId: 'member', email: 'team@example.test', name: 'Romy', roleId: 1, invitationId: null },
  ],
  events: [],
};
const invitation = { id: 4, role: 'Support', permissions: [], admin: false, expiresAt: null };

describe('Vorbereitete Teamseiten', () => {
  let restoreBindings: (() => void) | undefined;
  beforeAll(async () => {
    restoreBindings = await prepareMarketplaceRendering([
      {
        type: PlatformTeamComponent,
        path: 'src/app/features/platform-admin/team/platform-team.component.ts',
      },
      {
        type: TeamAccessComponent,
        path: 'src/app/features/platform-admin/team/team-access.component.ts',
      },
    ]);
  });
  afterAll(() => restoreBindings?.());
  afterEach(() => TestBed.resetTestingModule());

  async function open(
    component: Type<unknown>,
    preload: PreparePage,
    answers: Record<string, unknown>,
  ) {
    const user = signal({ id: 'owner' });
    const revision = signal(0);
    const request = vi.fn(async (action: string) => answers[action]);
    await TestBed.configureTestingModule({
      imports: [component],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(convertToParamMap({ section: 'members' })) },
        },
        { provide: AuthService, useValue: { currentUser: user } },
        { provide: PlatformOperatorService, useValue: { operator: signal(true) } },
        {
          provide: CommunityApiService,
          useValue: { request, revision, invited: signal(true) },
        },
      ],
    }).compileComponents();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await preload(TestBed.inject(Injector), {
      withImages: true,
      isCurrent: () => true,
      params: {},
    });
    const fixture = TestBed.createComponent(component);
    fixture.detectChanges();
    return { fixture, element: fixture.nativeElement as HTMLElement, user, request, navigate };
  }

  it('zeigt Mitglieder beim ersten Zeichnen und verwirft sie beim Kontowechsel', async () => {
    const { fixture, element, user, request } = await open(
      PlatformTeamComponent,
      preloadPlatformTeam,
      { team_directory: directory },
    );
    expect(element.textContent).toContain('team@example.test');
    expect(request).toHaveBeenCalledOnce();

    request.mockReturnValue(new Promise(() => undefined));
    user.set({ id: 'other' });
    fixture.detectChanges();
    expect(element.textContent).not.toContain('team@example.test');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('zeigt eine Einladung sofort', async () => {
    const { element, request, navigate } = await open(TeamAccessComponent, preloadTeamAccess, {
      overview: { staff: false },
      team_invitation: invitation,
    });
    expect(element.textContent).toContain('Support');
    expect(request).toHaveBeenCalledTimes(2);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('führt Teammitglieder ohne Einladung direkt ins Support-Center', async () => {
    const { request, navigate } = await open(TeamAccessComponent, preloadTeamAccess, {
      overview: { staff: true },
      team_invitation: null,
    });
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/team/community/home', { replaceUrl: true });
    expect(request).toHaveBeenCalledTimes(2);
  });
});
