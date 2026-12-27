import { Injectable, signal, type Signal, type TemplateRef } from '@angular/core';
import type { RouteTab } from '../../shared/components/route-tabs/route-tabs.component';

export type SectionMenuItem = RouteTab & { readonly description?: string };

export interface SectionMenuGroup {
  readonly id: string;
  readonly label: string;
  readonly items: readonly SectionMenuItem[];
}

export interface SectionMenu {
  readonly title: string;
  readonly label: string;
  readonly items: Signal<readonly SectionMenuItem[]>;
  readonly groups?: Signal<readonly SectionMenuGroup[]>;
  readonly activeId: Signal<string>;
  readonly details?: Signal<TemplateRef<unknown> | undefined>;
}

export type PageWidth = 'medium' | 'full';
const STORAGE_KEY = 'flipbase_page_width';
const WIDESCREEN_STORAGE_KEY = 'flipbase_widescreen';

/** Dieselbe Inhaltsbreite gilt für alle Verwaltungsseiten. */
export function pageContentMaxWidth(width: PageWidth): string | null {
  if (width === 'full') return null;
  return '88rem';
}

@Injectable({ providedIn: 'root' })
export class PageLayoutService {
  private readonly selectedWidth = signal<PageWidth>(this.readWidth());
  private readonly widescreenEnabled = signal(this.readFlag(WIDESCREEN_STORAGE_KEY));
  private readonly viewportLockedState = signal(false);
  private readonly forceFullWidthState = signal(false);
  readonly width = this.selectedWidth.asReadonly();
  /** Für sehr breite Bildschirme: volle Breite und mehrere Bereiche nebeneinander. */
  readonly widescreen = this.widescreenEnabled.asReadonly();
  /** Hält die äußere Seite im Browser-Viewport, wenn Bereiche intern scrollen. */
  readonly viewportLocked = this.viewportLockedState.asReadonly();
  /** Nutzt die gesamte Bildschirmbreite als Standard, unabhängig von der globalen Breitenwahl. */
  readonly forceFullWidth = this.forceFullWidthState.asReadonly();
  readonly sectionMenu = signal<SectionMenu | null>(null);
  readonly options = ['medium', 'full'] as const;

  setViewportLocked(locked: boolean): void {
    this.viewportLockedState.set(locked);
  }

  setForceFullWidth(enabled: boolean): void {
    this.forceFullWidthState.set(enabled);
  }

  setWidth(width: PageWidth): void {
    this.selectedWidth.set(width);
    // Eine bewusst gewählte Breite beendet den Widescreen-Modus.
    this.setWidescreen(false);
    this.store(STORAGE_KEY, width);
  }

  setWidescreen(enabled: boolean): void {
    this.widescreenEnabled.set(enabled);
    this.store(WIDESCREEN_STORAGE_KEY, String(enabled));
  }

  private store(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Bei gesperrtem Speicher gilt die Auswahl für die laufende Sitzung.
    }
  }

  private readWidth(): PageWidth {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored === 'medium' || stored === 'full') return stored;
    } catch {
      // Ohne Browserspeicher gilt das Standardlayout.
    }
    return 'medium';
  }

  private readFlag(key: string): boolean {
    try {
      return localStorage.getItem(key) === 'true';
    } catch {
      return false;
    }
  }
}
