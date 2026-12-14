import '@angular/compiler';
import { inputBinding, signal, ɵresolveComponentResources } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PremiumEffectMotionService } from '../../../core/services/premium-effect-motion.service';
import {
  PremiumEffectComponent,
  type PremiumEffectSize,
  type PremiumEffectTone,
} from './premium-effect.component';

beforeAll(async () => {
  await ɵresolveComponentResources((url) => readFile(new URL(url, import.meta.url), 'utf8'));
});

describe('PremiumEffectComponent', () => {
  let fixture: ComponentFixture<PremiumEffectComponent>;
  const tone = signal<PremiumEffectTone>('purple');
  const size = signal<PremiumEffectSize>('regular');
  const paused = signal(false);
  const intensity = signal<'normal' | 'subtle'>('normal');
  const sparkleSwitch = signal(true);
  const rings = signal(true);
  const loop = signal(true);

  beforeEach(() => {
    localStorage.removeItem('flipbase.tariff-motion');
    tone.set('purple');
    size.set('regular');
    paused.set(false);
    intensity.set('normal');
    sparkleSwitch.set(true);
    rings.set(true);
    loop.set(true);
    fixture = TestBed.createComponent(PremiumEffectComponent, {
      bindings: [
        inputBinding('tone', tone),
        inputBinding('size', size),
        inputBinding('paused', paused),
        inputBinding('intensity', intensity),
        inputBinding('sparkles', sparkleSwitch),
        inputBinding('rings', rings),
        inputBinding('loop', loop),
      ],
    });
  });

  afterEach(() => {
    fixture.destroy();
    localStorage.removeItem('flipbase.tariff-motion');
  });

  const sparkles = () => fixture.nativeElement.querySelectorAll('.premium-sparkle').length;

  it('ist rein dekorativ und schaltet Funken und Ringe getrennt', () => {
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.getAttribute('aria-hidden')).toBe('true');
    expect(sparkles()).toBe(15);
    expect(host.querySelectorAll('.orbit')).toHaveLength(3);

    intensity.set('subtle');
    fixture.detectChanges();
    expect(sparkles()).toBe(9);

    sparkleSwitch.set(false);
    rings.set(false);
    fixture.detectChanges();
    expect(sparkles()).toBe(0);
    expect(host.querySelector('.premium-art')).toBeNull();
  });

  it.each([
    { color: 'yellow', count: 13, motion: 'falling' },
    { color: 'on-accent', count: 12, motion: 'falling' },
    { color: 'blue', count: 5, motion: 'rising' },
    { color: 'green', count: 10, motion: 'rising' },
    { color: 'purple', count: 15, motion: 'glints' },
    { color: 'ai', count: 18, motion: 'glints' },
  ] as const)('erhält Funkenzahl und Bewegungsart für $color', ({ color, count, motion }) => {
    tone.set(color);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    const layer = host.querySelector('.premium-sparkles');
    expect(sparkles()).toBe(count);
    expect(layer?.classList.contains('falling')).toBe(motion === 'falling');
    expect(layer?.classList.contains('glints')).toBe(motion === 'glints');
    if (motion === 'glints') expect(layer?.querySelector('.star')).not.toBeNull();
    expect(layer?.querySelector<HTMLElement>('.premium-sparkle')?.style.left).toBe('7%');
    intensity.set('subtle');
    fixture.detectChanges();
    expect(sparkles()).toBe(Math.round(count * 0.6));
  });

  it('begrenzt beide Ebenen im kompakten Format und lässt den dritten Ring weg', () => {
    size.set('compact');
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelectorAll('.premium-sparkles.compact, .premium-art.compact')).toHaveLength(
      2,
    );
    expect(host.querySelectorAll('.orbit')).toHaveLength(2);
    expect(host.querySelector('.grain')).not.toBeNull();
    size.set('regular');
    fixture.detectChanges();
    expect(host.querySelector('.compact')).toBeNull();
    expect(host.querySelectorAll('.orbit')).toHaveLength(3);
  });

  it('zeigt beim Sniper-Ton das Radar statt Funken', () => {
    tone.set('sniper');
    fixture.detectChanges();
    expect(sparkles()).toBe(0);
    expect(fixture.nativeElement.querySelectorAll('.radar-sweep, .radar-ping')).toHaveLength(3);
  });

  it('folgt der gemeinsamen Pause und läuft ohne Wiederholung nur einmal', () => {
    loop.set(false);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.classList).toContain('once');
    expect(host.classList).not.toContain('paused');

    paused.set(true);
    fixture.detectChanges();
    expect(host.classList).toContain('paused');

    TestBed.inject(PremiumEffectMotionService).toggle();
    paused.set(false);
    fixture.detectChanges();
    expect(host.classList).toContain('paused');
  });
});
