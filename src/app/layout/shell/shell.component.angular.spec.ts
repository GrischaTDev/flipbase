import '@angular/compiler';
import { Component, input, output } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { PageLayoutService } from '../../core/services/page-layout.service';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShellComponent } from './shell.component';

class SidebarStubComponent {
  readonly isOpen = input(false);
  readonly closed = output<void>();
}
Component({ selector: 'app-sidebar', template: '' })(SidebarStubComponent);

class HeaderStubComponent {
  readonly isSidebarOpen = input(false);
  readonly widescreenAvailable = input(true);
  readonly toggleSidebar = output<void>();
}
Component({ selector: 'app-header', template: '' })(HeaderStubComponent);

class BottomNavStubComponent {
  readonly isMenuOpen = input(false);
  readonly toggleMenu = output<void>();
}
Component({ selector: 'app-bottom-nav', template: '' })(BottomNavStubComponent);

class ConfirmDialogStubComponent {}
Component({ selector: 'app-confirm-dialog', template: '' })(ConfirmDialogStubComponent);

class RouterOutletStubComponent {}
Component({ selector: 'router-outlet', template: '' })(RouterOutletStubComponent);

afterEach(() => TestBed.resetTestingModule());

describe('ShellComponent', () => {
  it('behält den Umschalter auch bei blockiertem Browserspeicher bedienbar', () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      const layout = TestBed.inject(PageLayoutService);
      expect(layout.newDesign()).toBe(false);
      layout.setNewDesign(true);
      expect(layout.newDesign()).toBe(true);
      layout.setNewDesign(false);
      expect(layout.newDesign()).toBe(false);
    } finally {
      read.mockRestore();
      write.mockRestore();
    }
  });

  it('wendet die Layoutwahl an und behält für Tarife die Standardbreite', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'dashboard', component: RouterOutletStubComponent },
          { path: 'plans', component: RouterOutletStubComponent },
          { path: 'settings', component: RouterOutletStubComponent },
        ]),
      ],
    });
    TestBed.overrideComponent(ShellComponent, {
      set: {
        template: readFileSync('src/app/layout/shell/shell.component.html', 'utf8'),
        imports: [
          SidebarStubComponent,
          HeaderStubComponent,
          BottomNavStubComponent,
          ConfirmDialogStubComponent,
          RouterOutletStubComponent,
        ],
      },
    });
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const content = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      '[data-page-content]',
    )!;
    expect(content.style.maxWidth).toBe('88rem');
    TestBed.inject(PageLayoutService).setWidth('full');
    fixture.detectChanges();
    expect(content.style.maxWidth).toBe('');
    expect(content.closest('main')?.className).toContain('md:px-9');
    TestBed.inject(PageLayoutService).setWidth('medium');
    fixture.detectChanges();
    expect(content.style.maxWidth).toBe('88rem');
    TestBed.inject(PageLayoutService).setWidescreen(true);
    fixture.detectChanges();
    expect(content.style.maxWidth).toBe('');
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/dashboard?range=month');
    fixture.detectChanges();
    expect(fixture.componentInstance.widescreenAvailable()).toBe(false);
    expect(content.style.maxWidth).toBe('88rem');
    expect(content.closest('main')?.style.paddingInline).toBe('');
    expect(TestBed.inject(PageLayoutService).widescreen()).toBe(true);
    await router.navigateByUrl('/settings');
    fixture.detectChanges();
    expect(fixture.componentInstance.widescreenAvailable()).toBe(true);
    expect(content.style.maxWidth).toBe('');
    await router.navigateByUrl('/plans?source=sidebar#tarife');
    fixture.detectChanges();
    expect(content.style.maxWidth).toBe('88rem');
    expect(content.closest('main')?.style.paddingInline).toBe('');
    TestBed.inject(PageLayoutService).setWidth('full');
    fixture.detectChanges();
    expect(content.style.maxWidth).toBe('88rem');
    await router.navigateByUrl('/settings');
    fixture.detectChanges();
    expect(content.style.maxWidth).toBe('');
    TestBed.inject(PageLayoutService).setWidth('medium');
    TestBed.inject(PageLayoutService).setWidescreen(false);
    fixture.detectChanges();
    expect(content.style.maxWidth).toBe('88rem');

    const root = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('div')!;
    expect(root.classList.contains('overflow-clip')).toBe(false);
    TestBed.inject(PageLayoutService).setViewportLocked(true);
    fixture.detectChanges();
    expect(root.classList.contains('h-dvh')).toBe(true);
    expect(root.classList.contains('overflow-clip')).toBe(true);
    TestBed.inject(PageLayoutService).setViewportLocked(false);
    fixture.detectChanges();
    expect(root.classList.contains('overflow-clip')).toBe(false);
  });

  it('rendert eindeutige Druckhaken für alle Teile des Admin-Rahmens', () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([])],
    });
    TestBed.overrideComponent(ShellComponent, {
      set: {
        template: readFileSync('src/app/layout/shell/shell.component.html', 'utf8'),
        imports: [
          SidebarStubComponent,
          HeaderStubComponent,
          BottomNavStubComponent,
          ConfirmDialogStubComponent,
          RouterOutletStubComponent,
        ],
      },
    });

    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const shell = fixture.nativeElement as HTMLElement;

    for (const hook of [
      '[data-shell-sidebar]',
      '[data-shell-content]',
      '[data-shell-header]',
      '[data-shell-main]',
      '[data-shell-bottom-nav]',
    ]) {
      expect(shell.querySelector(hook)).not.toBeNull();
    }
  });
});
