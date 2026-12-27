import { Injector, signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlatformOperatorService } from './platform-operator.service';
import {
  PreparedReadService,
  whileOperatorConfirmed,
  whileOperatorUnchanged,
} from './prepared-read.service';

describe('PreparedReadService', () => {
  let service: PreparedReadService;
  const always = () => true;

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000 });
    service = new PreparedReadService();
  });
  afterEach(() => vi.useRealTimers());

  it('übergibt eine vorbereitete Antwort genau einmal samt Lesezeitpunkt', async () => {
    await service.prepare('health', async () => 'gesund', always);
    vi.setSystemTime(3_000);

    expect(service.take('health')).toEqual({ value: 'gesund', readAt: 1_000 });
    expect(service.take('health')).toBeNull();
  });

  it('vergisst eine nicht abgeholte Antwort nach wenigen Sekunden', async () => {
    await service.prepare('health', async () => 'gesund', always);
    vi.advanceTimersByTime(10_001);
    const read = vi.fn(async () => 'neu');

    expect(service.take('health')).toBeNull();
    await expect(service.read('health', read)).resolves.toBe('neu');
    expect(read).toHaveBeenCalledOnce();
  });

  it('teilt eine noch laufende Abfrage mit der geöffneten Seite', async () => {
    let answer: (value: string) => void = () => undefined;
    const preparation = service.prepare('health', () => new Promise((r) => (answer = r)), always);
    const own = vi.fn(async () => 'eigener Abruf');

    expect(service.take('health')).toBeNull();
    const opened = service.read('health', own);
    answer('gesund');

    await expect(opened).resolves.toBe('gesund');
    await expect(preparation).resolves.toBe('gesund');
    expect(own).not.toHaveBeenCalled();
    expect(service.take('health')).toBeNull();
  });

  it('behält nichts, was erst nach dem Öffnen der Seite vorbereitet wird', async () => {
    const outer = service.beginOpening();
    const inner = service.beginOpening();
    inner();
    await service.prepare('rechtzeitig', async () => 'gelesen', always);
    outer();
    await service.prepare('verspätet', async () => 'alt', always);

    expect(service.take('rechtzeitig')?.value).toBe('gelesen');
    expect(service.take('verspätet')).toBeNull();
    await expect(service.read('verspätet', async () => 'neu')).resolves.toBe('neu');

    service.beginOpening();
    await service.prepare('verspätet', async () => 'frisch', always);
    expect(service.take('verspätet')?.value).toBe('frisch');
  });

  it('gibt nach einem Rechteverlust nichts mehr heraus', async () => {
    const operator = signal(true);
    const injector = Injector.create({
      providers: [{ provide: PlatformOperatorService, useValue: { operator } }],
    });
    const isCurrent = whileOperatorUnchanged(injector, always);
    await service.prepare('fertig', async () => 'geschützt', isCurrent);
    let answer: (value: string) => void = () => undefined;
    void service.prepare('laufend', () => new Promise((r) => (answer = r)), isCurrent);
    const opened = service.read('laufend', async () => 'neu geprüft');
    operator.set(false);
    answer('geschützt');

    expect(service.take('fertig')).toBeNull();
    await expect(opened).resolves.toBe('neu geprüft');
  });

  it('übergibt Betreiberseiten nichts, solange das Recht nicht bestätigt ist', async () => {
    const operator = signal(false);
    const injector = Injector.create({
      providers: [{ provide: PlatformOperatorService, useValue: { operator } }],
    });
    await service.prepare(
      'fertig',
      async () => 'geschützt',
      whileOperatorConfirmed(injector, always),
    );

    expect(service.take('fertig')).toBeNull();
  });

  it('lässt die Seite nach einem Fehler selbst lesen', async () => {
    await expect(
      service.prepare('health', () => Promise.reject(new Error('offline')), always),
    ).rejects.toThrow('offline');

    await expect(service.read('health', async () => 'gesund')).resolves.toBe('gesund');
  });
});
