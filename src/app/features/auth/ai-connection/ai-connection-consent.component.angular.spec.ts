import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceService } from '../../../core/services/workspace.service';
import {
  AiConnectionService,
  type AiConnectionAccount,
} from '../../settings/services/ai-connection.service';
import { AiConnectionConsentComponent } from './ai-connection-consent.component';

describe('AI consent boundaries', () => {
  afterEach(() => TestBed.resetTestingModule());
  function setup(role = 'owner') {
    const currentWorkspace = signal<{ id: string } | null>(null);
    const service = {
      authorizationDetails: vi
        .fn()
        .mockResolvedValue({ data: { client: { name: 'Eigene KI' } }, error: null }),
      accounts: vi
        .fn<(_id: string) => Promise<readonly AiConnectionAccount[]>>()
        .mockResolvedValue([]),
      approve: vi.fn().mockResolvedValue(undefined),
      deny: vi.fn().mockResolvedValue(undefined),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: AiConnectionService, useValue: service },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { queryParamMap: convertToParamMap({ authorization_id: 'own-request' }) },
          },
        },
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace, currentRole: signal(role) },
        },
      ],
    });
    const component = TestBed.runInInjectionContext(() => new AiConnectionConsentComponent());
    return { component, service, currentWorkspace };
  }
  it('defaults to application-wide read access and works without a Vinted account', async () => {
    const { component, service, currentWorkspace } = setup();
    await vi.waitFor(() => expect(component.busy()).toBe(false));
    currentWorkspace.set({ id: 'workspace-one' });
    TestBed.tick();
    await vi.waitFor(() => expect(component.loadingAccounts()).toBe(false));
    expect(component.form.controls.mode.value).toBe('read');
    await component.decide(true);
    expect(service.approve).toHaveBeenCalledExactlyOnceWith(
      'own-request',
      'workspace-one',
      'read',
      [],
      { workspace: { inventory: 'allow', sales: 'allow', purchases: 'allow' }, accounts: {} },
    );
  });
  it('beschränkt die Freigabe für Steuerberater auf Lesen ohne Marktplatzkonten', async () => {
    const { component, service, currentWorkspace } = setup('accountant');
    currentWorkspace.set({ id: 'team-account' });
    TestBed.tick();
    await vi.waitFor(() => expect(component.busy()).toBe(false));
    expect(component.canEdit()).toBe(false);
    expect(service.accounts).not.toHaveBeenCalled();
    await component.decide(true);
    expect(service.approve).toHaveBeenCalledExactlyOnceWith(
      'own-request',
      'team-account',
      'read',
      [],
      { workspace: { inventory: 'allow', sales: 'allow', purchases: 'allow' }, accounts: {} },
    );
  });
  it('session switches drop selected accounts and ignore older account responses', async () => {
    const { component, service, currentWorkspace } = setup();
    await vi.waitFor(() => expect(component.busy()).toBe(false));
    let finishOld!: (accounts: readonly AiConnectionAccount[]) => void;
    service.accounts.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        }),
    );
    currentWorkspace.set({ id: 'old-workspace' });
    TestBed.tick();
    component.selectAccount('old-account', true);
    currentWorkspace.set({ id: 'new-workspace' });
    TestBed.tick();
    await vi.waitFor(() => expect(component.loadingAccounts()).toBe(false));
    finishOld([{ id: 'old-account', display_name: 'Altes Konto' }]);
    await Promise.resolve();
    expect(component.accounts()).toEqual([]);
    expect(component.selectedAccounts()).toEqual([]);
    component.form.controls.mode.setValue('edit');
    await component.decide(true);
    expect(service.approve).toHaveBeenCalledExactlyOnceWith(
      'own-request',
      'new-workspace',
      'edit',
      [],
      { workspace: { inventory: 'allow', sales: 'allow', purchases: 'allow' }, accounts: {} },
    );
  });
  it('denying consent never creates or replaces an existing grant', async () => {
    const { component, service } = setup();
    await vi.waitFor(() => expect(component.busy()).toBe(false));
    await component.decide(false);
    expect(service.deny).toHaveBeenCalledExactlyOnceWith('own-request');
    expect(service.approve).not.toHaveBeenCalled();
  });
});
