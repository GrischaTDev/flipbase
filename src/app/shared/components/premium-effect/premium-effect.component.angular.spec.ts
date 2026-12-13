import '@angular/compiler';
import { inputBinding, signal, ɵresolveComponentResources } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PremiumEffectMotionService } from '../../../core/services/premium-effect-motion.service';
import { PremiumEffectComponent, type PremiumEffectTone } from './premium-effect.component';

beforeAll(async () => {
  await ɵresolveComponentResources((url) => readFile(new URL(url, import.meta.url), 'utf8'));
});

describe('PremiumEffectComponent', () => {
  let fixture: ComponentFixture<PremiumEffectComponent>;
  const tone = signal<PremiumEffectTone>('purple');
  const intensity = signal<'normal' | 'subtle'>('normal');
  const sparkleSwitch = signal(true);
  const rings = signal(true);
  const loop = signal(true);

  beforeEach(() => {
    localStorage.removeItem('flipbase.tariff-motion');
    tone.set('purple');
    intensity.set('normal');
    sparkleSwitch.set(true);
    rings.set(true);
    loop.set(true);
    fixture = TestBed.createComponent(PremiumEffectComponent, {
      bindings: [
        inputBinding('tone', tone),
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

    TestBed.inject(PremiumEffectMotionService).toggle();
    fixture.detectChanges();
    expect(host.classList).toContain('paused');
  });
});
