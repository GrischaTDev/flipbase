import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceShopService } from './workspace-shop.service';
import { WorkspaceService } from './workspace.service';
import { SupabaseService } from './supabase.service';
import type { WorkspaceShopState } from '../models/workspace-shop.models';
import type { Workspace } from '../models/flipbase.models';

const row = (id = 'a', version = 0, enabled = false) =>
  ({ id, shop_enabled: enabled, shop_entitled: true, shop_version: version }) as Workspace;
const response = (id: string, version: number, enabled: boolean) => ({
  data: { workspace_id: id, shop_enabled: enabled, shop_entitled: true, shop_version: version },
  error: null,
});

describe('Shop-Einstellung', () => {
  const currentWorkspace = signal<Workspace | null>(null);
  const applyShopState = vi.fn((state: WorkspaceShopState) => {
    const current = currentWorkspace();
    if (
      !current ||
      current.id !== state.workspace_id ||
      state.shop_version <= (current.shop_version ?? 0)
    )
      return;
    currentWorkspace.set({
      ...current,
      shop_enabled: state.shop_enabled,
      shop_entitled: state.shop_entitled,
      shop_version: state.shop_version,
    });
  });
  let rpc: ReturnType<typeof vi.fn>;
  let service: WorkspaceShopService;
  beforeEach(() => {
    currentWorkspace.set(row());
    applyShopState.mockClear();
    rpc = vi.fn(async () => response('a', 0, false));
    TestBed.configureTestingModule({
      providers: [
        WorkspaceShopService,
        { provide: WorkspaceService, useValue: { currentWorkspace, applyShopState } },
        { provide: SupabaseService, useValue: { client: { rpc } } },
      ],
    });
    service = TestBed.inject(WorkspaceShopService);
  });
  afterEach(() => TestBed.resetTestingModule());
  it('lässt bei unverändertem Abgleich offene Ansichten und Workspace-Identität bestehen', async () => {
    const original = currentWorkspace();
    await service.refresh();
    expect(currentWorkspace()).toBe(original);
  });
  it('speichert mit Version und aktualisiert die Navigation des aktuellen Kontos', async () => {
    rpc.mockResolvedValueOnce(response('a', 1, true));
    expect(await service.setEnabled(true)).toBe(true);
    expect(rpc).toHaveBeenCalledWith('set_workspace_shop_enabled', {
      p_workspace_id: 'a',
      p_enabled: true,
      p_expected_version: 0,
    });
    expect(service.active()).toBe(true);
    expect(currentWorkspace()?.shop_version).toBe(1);
  });
  it('übernimmt verspätete Antworten eines vorherigen Workspace nicht', async () => {
    let complete!: (value: ReturnType<typeof response>) => void;
    rpc.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const pending = service.refresh();
    currentWorkspace.set(row('b'));
    complete(response('a', 2, true));
    await pending;
    expect(currentWorkspace()?.id).toBe('b');
    expect(applyShopState).not.toHaveBeenCalled();
    expect(service.active()).toBe(false);
  });
  it('bestätigt keine Shop-Änderung für eine andere Konto-ID', async () => {
    rpc.mockResolvedValueOnce(response('b', 1, true));
    expect(await service.setEnabled(true)).toBe(false);
    expect(service.active()).toBe(false);
    expect(currentWorkspace()?.id).toBe('a');
    expect(applyShopState).not.toHaveBeenCalledWith(expect.objectContaining({ workspace_id: 'b' }));
  });
  it('setzt eine neuere Version bei verspäteten Antworten nicht zurück', async () => {
    currentWorkspace.set(row('a', 3, true));
    await service.refresh();
    expect(currentWorkspace()?.shop_version).toBe(3);
    expect(service.active()).toBe(true);
  });
  it('lädt bei Versionskonflikten neu und erhält die konkrete Fehlermeldung', async () => {
    rpc
      .mockResolvedValueOnce({
        data: null,
        error: { message: 'Die Einstellung wurde inzwischen geändert.' },
      })
      .mockResolvedValueOnce(response('a', 2, true));
    expect(await service.setEnabled(false)).toBe(false);
    expect(service.active()).toBe(true);
    expect(service.error()).toContain('inzwischen geändert');
    expect(service.saving()).toBe(false);
  });
});
