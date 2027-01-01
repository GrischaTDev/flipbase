import '@angular/compiler';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LucideInfo } from '@lucide/angular';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../e2e/support/marketplace-rendering';
import { teardownAngularRendering } from '../../../../test-support/angular-test-teardown';
import { ModalShellComponent } from './modal-shell.component';

let restoreBindings: (() => void) | undefined;

/** jsdom hat keine Animations-Zeitleiste; Abschluss und Abbruch bleiben steuerbar. */
function controlledAnimation() {
  let finish!: (animation: Animation) => void;
  let cancel!: (reason: DOMException) => void;
  const finished = new Promise<Animation>((resolve, reject) => {
    finish = resolve;
    cancel = reject;
  });
  const animation = {
    finished,
    finish: vi.fn(() => finish(animation as unknown as Animation)),
    cancel: vi.fn(() => cancel(new DOMException('Abgebrochen', 'AbortError'))),
  };
  return animation;
}

async function settleAnimations() {
  await Promise.resolve();
  await Promise.resolve();
}

beforeAll(async () => {
  restoreBindings = await prepareMarketplaceRendering([
    {
      type: ModalShellComponent,
      path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
    },
  ]);
});

afterAll(() => teardownAngularRendering(restoreBindings));

describe('ModalShellComponent', () => {
  let component: ModalShellComponent;
  let fixture: ComponentFixture<ModalShellComponent>;

  beforeEach(async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [ModalShellComponent],
    });

    fixture = TestBed.createComponent(ModalShellComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('title', 'Einkauf erfassen');
    fixture.detectChanges();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  it('should create and render dialog title', () => {
    const h2 = fixture.nativeElement.querySelector('h2');
    expect(h2.textContent).toContain('Einkauf erfassen');
  });

  it('wählt mobil die passende Fläche auch bei einem Schrittwechsel im offenen Dialog', () => {
    const overlay = fixture.nativeElement.querySelector('[role="dialog"]');
    expect(overlay.dataset.mobileLayout).toBe('fullscreen');
    fixture.componentRef.setInput('size', 'sm');
    fixture.detectChanges();
    expect(overlay.dataset.mobileLayout).toBe('sheet');
    fixture.componentRef.setInput('mobileLayout', 'center');
    fixture.detectChanges();
    expect(overlay.dataset.mobileLayout).toBe('center');
    fixture.componentRef.setInput('mobileLayout', undefined);
    fixture.componentRef.setInput('size', 'xl');
    fixture.detectChanges();
    expect(overlay.dataset.mobileLayout).toBe('fullscreen');
  });

  it('uses the shared brand tone for branded modal icons', () => {
    fixture.componentRef.setInput('iconTone', 'brand');
    fixture.componentRef.setInput('icon', LucideInfo);
    fixture.detectChanges();

    const iconWrapper = fixture.nativeElement.querySelector('header div.border');
    expect(iconWrapper?.className).toContain('bg-fb-brand-surface');
    expect(iconWrapper?.className).toContain('border-fb-brand-border');
  });

  it('markiert nur Druckdialoge und behält die Beschriftung der Schließaktion', () => {
    const host = fixture.nativeElement as HTMLElement;
    const close = host.querySelector('button');
    expect(host.hasAttribute('data-printable')).toBe(false);
    expect(close?.getAttribute('aria-label')).toBe('Dialog schließen');
    fixture.componentRef.setInput('printable', true);
    fixture.componentRef.setInput('closeLabel', 'Beleg schließen');
    fixture.detectChanges();
    expect(host.hasAttribute('data-printable')).toBe(true);
    expect(close?.getAttribute('aria-label')).toBe('Beleg schließen');
  });

  it('should emit closed when close button is clicked', () => {
    let closed = false;
    component.closed.subscribe(() => {
      closed = true;
    });

    const closeBtn = fixture.nativeElement.querySelector('button[aria-label="Dialog schließen"]');
    expect(closeBtn).toBeTruthy();
    closeBtn.click();
    expect(closed).toBe(true);
  });

  function prepareAnimatedDrawer() {
    fixture.componentRef.setInput('presentation', 'drawer');
    fixture.componentRef.setInput('drawerStyle', 'flush-right');
    fixture.detectChanges();
    const overlay = fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
    const surface = fixture.nativeElement.querySelector('[data-modal-surface]') as HTMLElement;
    const close = fixture.nativeElement.querySelector('.fb-modal-close') as HTMLButtonElement;
    const surfaceAnimation = controlledAnimation();
    const overlayAnimation = controlledAnimation();
    Object.defineProperty(surface, 'animate', {
      configurable: true,
      value: vi.fn(() => surfaceAnimation),
    });
    Object.defineProperty(overlay, 'animate', {
      configurable: true,
      value: vi.fn(() => overlayAnimation),
    });
    const media = Object.assign(new EventTarget(), {
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
    });
    vi.spyOn(window, 'matchMedia').mockReturnValue(media as MediaQueryList);
    return { close, overlay, surface, surfaceAnimation, overlayAnimation, media };
  }

  it('schließt den Aktionen-Drawer erst nach beiden Ausfahranimationen genau einmal', async () => {
    const { close, surfaceAnimation, overlayAnimation } = prepareAnimatedDrawer();
    let closed = 0;
    component.closed.subscribe(() => closed++);

    close.click();
    close.click();
    expect(closed).toBe(0);
    surfaceAnimation.finish();
    await settleAnimations();
    expect(closed).toBe(0);
    overlayAnimation.finish();
    await settleAnimations();
    expect(closed).toBe(1);

    // Der Endzustand muss bis zur tatsächlichen DOM-Entfernung erhalten bleiben.
    expect(surfaceAnimation.cancel).not.toHaveBeenCalled();
    expect(overlayAnimation.cancel).not.toHaveBeenCalled();
    close.click();
    expect(closed).toBe(1);
  });

  it('verwirft einen ausstehenden Drawer-Abschluss nach dem Zerstören', async () => {
    const { close, surfaceAnimation, overlayAnimation } = prepareAnimatedDrawer();
    const emit = vi.spyOn(component.closed, 'emit');

    close.click();
    fixture.destroy();
    await settleAnimations();
    expect(emit).not.toHaveBeenCalled();
    expect(surfaceAnimation.cancel).toHaveBeenCalledOnce();
    expect(overlayAnimation.cancel).toHaveBeenCalledOnce();
  });

  it('schließt bei reduzierter Bewegung ohne auf eine Animation zu warten', () => {
    const { close, media } = prepareAnimatedDrawer();
    media.matches = true;
    let closed = 0;
    component.closed.subscribe(() => closed++);

    close.click();
    expect(closed).toBe(1);
  });

  it('beendet die laufende Ausfahrt beim Wechsel zu reduzierter Bewegung', async () => {
    const { close, media } = prepareAnimatedDrawer();
    let closed = 0;
    component.closed.subscribe(() => closed++);

    close.click();
    expect(closed).toBe(0);
    media.matches = true;
    media.dispatchEvent(new Event('change'));
    await settleAnimations();
    expect(closed).toBe(1);
  });

  it('lässt den Drawer auch ohne Browser-Animationsunterstützung schließen', () => {
    const { close, surface } = prepareAnimatedDrawer();
    Reflect.deleteProperty(surface, 'animate');
    let closed = 0;
    component.closed.subscribe(() => closed++);

    close.click();
    expect(closed).toBe(1);
  });

  it.each(['center', 'drawer', 'sheet', 'adaptive'] as const)(
    'behält das direkte Schließen der Standardvariante %s bei',
    (presentation) => {
      const { close } = prepareAnimatedDrawer();
      fixture.componentRef.setInput('presentation', presentation);
      fixture.componentRef.setInput(
        'drawerStyle',
        presentation === 'drawer' ? 'default' : 'flush-right',
      );
      fixture.detectChanges();
      let closed = 0;
      component.closed.subscribe(() => closed++);

      close.click();
      expect(closed).toBe(1);
    },
  );

  it('behält eine Auswahl über den Dialogrand und schließt erst bei einem echten Hintergrundklick', () => {
    fixture.componentRef.setInput('closeOnBackdrop', true);
    fixture.detectChanges();
    const overlay = fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
    const content = overlay.querySelector('[data-modal-content]') as HTMLElement;
    const closed = vi.fn();
    component.closed.subscribe(closed);
    const drag = (from: HTMLElement, to: HTMLElement) => {
      from.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      to.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      overlay.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    };
    drag(content, overlay);
    drag(overlay, content);
    expect(closed).not.toHaveBeenCalled();
    drag(overlay, overlay);
    expect(closed).toHaveBeenCalledOnce();
  });

  it('keeps the dialog in the viewport while only its content scrolls', () => {
    const overlay = fixture.nativeElement.querySelector('[role="dialog"]');
    const card = overlay.querySelector('.linear-surface');
    const content = card.querySelector('.overflow-y-auto');

    expect(overlay.classList.contains('overflow-hidden')).toBe(true);
    expect(overlay.classList.contains('overflow-y-auto')).toBe(false);
    expect(card.className).toContain('max-h-[calc(100dvh-1.5rem)]');
    expect(content.classList.contains('overscroll-contain')).toBe(true);
  });

  it('opens as a floating side drawer with inset spacing when requested', () => {
    fixture.componentRef.setInput('presentation', 'drawer');
    fixture.detectChanges();
    const overlay = fixture.nativeElement.querySelector('[role="dialog"]');
    const card = overlay.querySelector('.linear-surface');
    expect(overlay.className).toContain('justify-end');
    expect(overlay.className).toContain('p-2');
    expect(card.className).toContain('h-full');
    expect(card.className).toContain('rounded-2xl');
    expect(card.className).toContain('fb-drawer-floating');
  });

  it('supports a bottom sheet with bounded scrolling on narrow screens', () => {
    fixture.componentRef.setInput('presentation', 'sheet');
    fixture.detectChanges();
    const overlay = fixture.nativeElement.querySelector('[role="dialog"]');
    const card = overlay.querySelector('[data-modal-surface]');
    expect(overlay.className).toContain('items-end');
    expect(card.className).toContain('max-h-[85dvh]');
    expect(card.className).toContain('rounded-t-2xl');
  });
});
