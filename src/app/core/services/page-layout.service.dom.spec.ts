import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageLayoutService, pageContentMaxWidth } from './page-layout.service';

afterEach(() => vi.restoreAllMocks());

describe('PageLayoutService', () => {
  it('verwendet ohne gespeicherte Auswahl Mittel', () => {
    expect(new PageLayoutService().width()).toBe('medium');
  });

  it('speichert die Auswahl und stellt sie beim nächsten Start wieder her', () => {
    const layout = new PageLayoutService();
    layout.setWidth('full');
    expect(new PageLayoutService().width()).toBe('full');
    layout.setWidth('medium');
    expect(new PageLayoutService().width()).toBe('medium');
  });

  it('merkt sich den Widescreen-Modus und beendet ihn bei einer gewählten Breite', () => {
    localStorage.removeItem('flipbase_widescreen');
    const layout = new PageLayoutService();
    expect(layout.widescreen()).toBe(false);
    layout.setWidescreen(true);
    expect(new PageLayoutService().widescreen()).toBe(true);
    layout.setWidth('full');
    expect(layout.widescreen()).toBe(false);
    expect(new PageLayoutService().widescreen()).toBe(false);
  });

  it.each(['invalid', 'narrow'])('fällt für %s auf Normal zurück', (stored) => {
    localStorage.setItem('flipbase_page_width', stored);
    expect(new PageLayoutService().width()).toBe('medium');
  });

  it('funktioniert auch bei gesperrtem Browserspeicher', () => {
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const layout = new PageLayoutService();
    expect(layout.width()).toBe('medium');
    layout.setWidth('full');
    expect(layout.width()).toBe('full');
  });
});

describe('pageContentMaxWidth', () => {
  it.each([
    ['medium', '88rem'],
    ['full', null],
  ] as const)('wendet %s unabhängig von der Seite an', (width, expected) => {
    expect(pageContentMaxWidth(width)).toBe(expected);
  });
});
