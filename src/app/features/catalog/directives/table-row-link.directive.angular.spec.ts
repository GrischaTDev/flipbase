import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TableRowLinkDirective } from './table-row-link.directive';

const detailUrl = '/inventory/42?returnTo=%2Fcatalog';

function setup() {
  const navigateByUrl = vi.fn().mockResolvedValue(true);
  TestBed.configureTestingModule({
    providers: [{ provide: Router, useValue: { navigateByUrl } }],
  });
  const directive = TestBed.runInInjectionContext(() => new TableRowLinkDirective());
  vi.spyOn(directive, 'appTableRowLink').mockReturnValue(detailUrl);
  const row = document.createElement('article');
  row.addEventListener('click', (event) => directive.open(event));
  return { row, navigateByUrl };
}

describe('TableRowLinkDirective', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('öffnet bei Klick auf die freie Fläche das Detail mit Rückweg zum Katalog', () => {
    const { row, navigateByUrl } = setup();
    row.click();
    expect(navigateByUrl).toHaveBeenCalledExactlyOnceWith(detailUrl);
  });

  it.each(['a', 'button', 'app-table-action-menu'])(
    'lässt die Bedienung von %s ohne zusätzliche Navigation zu',
    (tag) => {
      const { row, navigateByUrl } = setup();
      const control = document.createElement(tag);
      const icon = document.createElement('span');
      control.append(icon);
      row.append(control);
      icon.click();
      expect(navigateByUrl).not.toHaveBeenCalled();
    },
  );

  it('übernimmt keinen Klick mit gedrückter Steuerungstaste', () => {
    const { row, navigateByUrl } = setup();
    row.dispatchEvent(new MouseEvent('click', { ctrlKey: true }));
    expect(navigateByUrl).not.toHaveBeenCalled();
  });
});
