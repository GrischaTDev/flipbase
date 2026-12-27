import '@angular/compiler';
import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VintedMonitorService } from '../../services/vinted-monitor.service';
import { preloadVintedMonitor } from './preload-vinted-monitor';
import { snapshot } from './vinted-dsa-snapshot';
import { VintedMonitorComponent } from './vinted-monitor.component';

const last = snapshot[snapshot.length - 1];
const updated = { ...last, bans: 42 };
const archive = vi.fn();

beforeEach(() => {
  archive.mockReset().mockResolvedValue([updated]);
  TestBed.configureTestingModule({
    providers: [{ provide: VintedMonitorService, useValue: { archive } }],
  });
  TestBed.overrideComponent(VintedMonitorComponent, {
    set: { template: '', templateUrl: undefined, imports: [] },
  });
});
afterEach(() => TestBed.resetTestingModule());

const prepare = () =>
  preloadVintedMonitor(TestBed.inject(Injector), {
    withImages: true,
    isCurrent: () => true,
    params: {},
  });
const open = () => {
  const fixture = TestBed.createComponent(VintedMonitorComponent);
  fixture.detectChanges();
  return fixture;
};

it('zeigt die vorbereiteten Tageswerte schon beim ersten Zeichnen', async () => {
  await prepare();
  expect(open().componentInstance.latest().bans).toBe(42);
  expect(archive).toHaveBeenCalledOnce();
});

it('liest nach einer gescheiterten Vorbereitung selbst', async () => {
  archive.mockRejectedValueOnce(new Error('offline'));
  await prepare().catch(() => undefined);
  const fixture = open();
  expect(fixture.componentInstance.latest().bans).toBe(last.bans);
  await fixture.whenStable();
  expect(fixture.componentInstance.latest().bans).toBe(42);
});
