import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import { PlatformOperatorService } from './platform-operator.service';
import { SupabaseService } from './supabase.service';

function serviceWith(response: { data: unknown; error: unknown }, userId: string | null = 'u1') {
  const rpc = vi.fn().mockResolvedValue(response);
  const getSession = vi.fn().mockResolvedValue({
    data: { session: userId ? { user: { id: userId } } : null },
  });
  const currentUser = signal(userId ? { id: userId } : null);
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { currentUser } },
      { provide: SupabaseService, useValue: { client: { rpc, auth: { getSession } } } },
    ],
  });
  return { service: TestBed.inject(PlatformOperatorService), rpc, getSession, currentUser };
}

describe('PlatformOperatorService', () => {
  // TestBed instanziiert das Modul beim ersten inject() und verweigert danach
  // eine erneute Konfiguration. Ohne diesen Rueckbau wuerde der zweite und
  // dritte Test mit "test module has already been instantiated" abbrechen,
  // statt wie vorgesehen einen frischen Dienst zu bekommen.
  afterEach(() => TestBed.resetTestingModule());

  it('meldet Betreiber, wenn die Datenbank wahr liefert', async () => {
    const { service, rpc } = serviceWith({ data: true, error: null });

    await expect(service.isOperator()).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith('is_platform_operator');
  });

  it('übernimmt nur Rechte des angemeldeten Kontos und ignoriert ältere Antworten', async () => {
    const { service, rpc } = serviceWith({ data: true, error: null });
    let resolve!: (value: { data: boolean; error: null }) => void;
    rpc.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const first = service.isOperator();
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledOnce());
    service.syncPermissions('u1', ['moderate']);
    resolve({ data: true, error: null });
    await expect(first).resolves.toBe(false);
    service.syncPermissions('u2', ['admin']);
    await expect(service.isOperator()).resolves.toBe(false);
    service.syncPermissions('u1', ['admin']);
    await expect(service.isOperator()).resolves.toBe(true);
    service.syncPermissions('u1', []);
    expect(service.operator()).toBe(false);
  });

  it('meldet im Fehlerfall keinen Betreiber', async () => {
    // Eine gescheiterte Abfrage darf niemanden zum Betreiber machen. Der
    // Fehlerfall ist die Sperre, nicht die Freigabe.
    const { service } = serviceWith({ data: null, error: { message: 'weg' } });

    await expect(service.isOperator()).resolves.toBe(false);
  });

  it('fragt die Datenbank nur einmal fuer denselben Nutzer', async () => {
    // Der Wächter und die Seitenleiste fragen beide. Ohne Zwischenspeicher
    // liefe je Navigation eine Abfrage mehr.
    const { service, rpc } = serviceWith({ data: true, error: null });

    await service.isOperator();
    await service.isOperator();

    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('fragt erneut, wenn die Sitzung einer anderen Kennung gehoert', async () => {
    // Abmelden laeuft als reine Navigation ohne Neuladen - der Dienst bliebe
    // ohne diese Pruefung bestehen und gaebe die Antwort des vorherigen
    // Nutzers weiter. Meldet sich danach ein anderer Nutzer an, muss neu
    // gefragt werden statt den alten Wert zu liefern.
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    const getSession = vi
      .fn()
      .mockResolvedValueOnce({ data: { session: { user: { id: 'u1' } } } })
      .mockResolvedValueOnce({ data: { session: { user: { id: 'u2' } } } });
    const currentUser = signal<{ id: string } | null>({ id: 'u1' });
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { currentUser } },
        { provide: SupabaseService, useValue: { client: { rpc, auth: { getSession } } } },
      ],
    });
    const service = TestBed.inject(PlatformOperatorService);

    await expect(service.isOperator()).resolves.toBe(true);
    currentUser.set({ id: 'u2' });
    expect(service.operator()).toBe(false);
    await expect(service.isOperator()).resolves.toBe(true);

    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('laesst eine verspaetete Antwort des vorherigen Nutzers nicht den Badge setzen', async () => {
    let resolveFirst!: (value: { data: boolean; error: null }) => void;
    const rpc = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce({ data: false, error: null });
    const getSession = vi
      .fn()
      .mockResolvedValueOnce({ data: { session: { user: { id: 'u1' } } } })
      .mockResolvedValueOnce({ data: { session: { user: { id: 'u2' } } } });
    const currentUser = signal<{ id: string } | null>({ id: 'u1' });
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { currentUser } },
        {
          provide: SupabaseService,
          useValue: { client: { rpc, auth: { getSession } } },
        },
      ],
    });
    const service = TestBed.inject(PlatformOperatorService);

    const firstCheck = service.isOperator();
    await Promise.resolve();
    currentUser.set({ id: 'u2' });
    await expect(service.isOperator()).resolves.toBe(false);
    resolveFirst({ data: true, error: null });

    await expect(firstCheck).resolves.toBe(true);
    expect(service.operator()).toBe(false);
  });

  it('liefert false ohne Sitzung, ohne die Datenbank zu fragen', async () => {
    const { service, rpc } = serviceWith({ data: true, error: null }, null);

    await expect(service.isOperator()).resolves.toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('verbirgt Betreiber-Navigation sofort beim Abmelden', async () => {
    const { service, currentUser } = serviceWith({ data: true, error: null });

    await service.isOperator();
    expect(service.operator()).toBe(true);

    currentUser.set(null);
    expect(service.operator()).toBe(false);
  });

  it('fragt nach einem Netzaussetzer erneut, statt die Sitzung dauerhaft zu sperren', async () => {
    // Wirft der rpc-Aufruf (statt ein error-Objekt zu liefern), durfte die
    // abgelehnte Promise vorher dauerhaft zwischengespeichert werden - jede
    // Navigation nach /admin fuer den Rest der Sitzung waere dann ohne
    // Neuversuch fehlgeschlagen.
    const rpc = vi
      .fn()
      .mockRejectedValueOnce(new Error('Netzaussetzer'))
      .mockResolvedValueOnce({ data: true, error: null });
    const getSession = vi.fn().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { currentUser: signal({ id: 'u1' }) } },
        { provide: SupabaseService, useValue: { client: { rpc, auth: { getSession } } } },
      ],
    });
    const service = TestBed.inject(PlatformOperatorService);

    await expect(service.isOperator()).resolves.toBe(false);
    await expect(service.isOperator()).resolves.toBe(true);

    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
