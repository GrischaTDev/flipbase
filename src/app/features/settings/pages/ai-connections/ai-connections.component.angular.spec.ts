import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import {
  AiConnectionService,
  aiConnectionsKey,
  type AiConnection,
} from '../../services/ai-connection.service';
import { AiConnectionsComponent } from './ai-connections.component';

const connection: AiConnection = {
  id: 'personal-grant',
  client_id: 'client',
  client_name: 'ChatGPT',
  access_mode: 'read',
  connected: true,
  revoked_at: null,
  accounts: [],
  permissions: { workspace: { inventory: 'allow' }, vinted: { listings: 'allow' } },
};

describe('editing personal AI access', () => {
  afterEach(() => TestBed.resetTestingModule());
  async function setup(role = 'owner') {
    const currentWorkspace = signal({ id: 'own-workspace' });
    const service = {
      endpoint: '',
      list: vi.fn().mockResolvedValue([connection]),
      update: vi.fn().mockResolvedValue(undefined),
      revoke: vi.fn(),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: AiConnectionService, useValue: service },
        { provide: WorkspaceService, useValue: { currentWorkspace, currentRole: signal(role) } },
      ],
    });
    const component = TestBed.runInInjectionContext(() => new AiConnectionsComponent());
    TestBed.tick();
    await vi.waitFor(() => expect(component.busy()).toBe(false));
    return { component, service, currentWorkspace };
  }

  it('übernimmt eine vorbereitete, auch leere Liste ohne Ladezustand und zweiten Abruf', async () => {
    const list = vi.fn().mockResolvedValue([]);
    TestBed.configureTestingModule({
      providers: [
        { provide: AiConnectionService, useValue: { endpoint: '', list } },
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace: signal({ id: 'own' }), currentRole: signal('owner') },
        },
      ],
    });
    await TestBed.inject(PreparedReadService).prepare(aiConnectionsKey('own'), list, () => true);
    const component = TestBed.runInInjectionContext(() => new AiConnectionsComponent());
    TestBed.tick();
    expect(component.busy()).toBe(false);
    expect(component.items()).toEqual([]);
    expect(list).toHaveBeenCalledOnce();
  });

  it('speichert globale Rechte nur bei einer Änderung', async () => {
    const { component, service } = await setup();
    component.edit(connection);
    const access = component.access;
    expect(access.mode()).toBe('read');
    expect(access.enabled('listings')).toBe(true);
    expect(component.canSave).toBe(false);
    access.set('messages', true);
    expect(component.canSave).toBe(true);
    access.set('messages', false);
    expect(component.canSave).toBe(false);
    access.form.controls.mode.setValue('edit');
    access.set('publish', true);
    access.form.controls.mode.setValue('read');
    expect(component.canSave).toBe(false);
    await component.save();
    expect(service.update).not.toHaveBeenCalled();
    access.form.controls.mode.setValue('edit');
    access.set('set_vinted_price', true);
    await component.save();
    expect(service.update).toHaveBeenCalledExactlyOnceWith(connection, 'own-workspace', 'edit', {
      workspace: { inventory: 'allow' },
      vinted: { listings: 'allow', set_vinted_price: 'allow' },
    });
    expect(component.editing()).toBeNull();
    expect(service.revoke).not.toHaveBeenCalled();
  });
  it('übernimmt alte Kontorechte und Einzelbestätigungen niemals automatisch', async () => {
    const { component } = await setup();
    component.edit({
      ...connection,
      access_mode: 'edit',
      accounts: [{ id: 'one', display_name: 'Mein Konto' }],
      permissions: {
        workspace: { inventory: 'allow', create_invoice: 'confirm' },
        accounts: { one: { publish: 'allow' } },
      },
    });
    expect(component.access.legacy).toBe(true);
    expect(component.access.policy()).toEqual({ workspace: { inventory: 'allow' }, vinted: {} });
    expect(component.canSave).toBe(false);
    component.access.set('publish', true);
    expect(component.canSave).toBe(true);
  });
  it('verwirft den Dialog beim Wechsel des Unternehmens', async () => {
    const { component, currentWorkspace, service } = await setup();
    component.edit(connection);
    component.access.set('inventory', false);
    currentWorkspace.set({ id: 'other' });
    TestBed.tick();
    expect(component.editing()).toBeNull();
    await component.save();
    expect(service.update).not.toHaveBeenCalled();
  });
  it('keeps conflicts visible without replacing the saved snapshot', async () => {
    const { component, service } = await setup();
    service.update.mockRejectedValue({ message: 'Die Freigabe wurde inzwischen geändert.' });
    component.edit(connection);
    component.access.form.controls.mode.setValue('edit');
    await component.save();
    expect(component.editError()).toContain('inzwischen geändert');
    expect(component.editing()).toBe(connection);
    expect(component.items()[0].access_mode).toBe('read');
    expect(component.saving()).toBe(false);
  });

  it('lässt Steuerberater eine Verbindung trennen, aber keine Schreibrechte vergeben', async () => {
    const { component, service } = await setup('accountant');
    component.edit(connection);
    expect(component.editing()).toBeNull();

    await component.revoke(connection);
    expect(service.revoke).toHaveBeenCalledExactlyOnceWith(connection);
  });

  it('cannot reopen a revoked connection', async () => {
    const { component } = await setup();
    component.edit({ ...connection, revoked_at: '2026-11-15T12:00:00Z' });
    expect(component.editing()).toBeNull();
  });
});
