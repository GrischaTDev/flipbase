import '@angular/compiler';
import { signal, ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ExpenseCategoryService } from '../../../../core/services/expense-category.service';
import { UnsavedEntryLockService } from '../../../../core/services/unsaved-entry-lock.service';
import { ExpenseCategoryDialogComponent } from './expense-category-dialog.component';
import { readTestComponentResource } from '../../../../../test-support/test-component-resources';

beforeAll(async () => {
  await ɵresolveComponentResources(readTestComponentResource);
});

describe('ExpenseCategoryDialogComponent', () => {
  it('legt eine eigene Kategorie an und leert danach die Eingabe', async () => {
    const create = vi.fn().mockResolvedValue({ data: { id: 'custom' }, error: null });
    const fixture = TestBed.configureTestingModule({
      imports: [ExpenseCategoryDialogComponent],
      providers: [
        {
          provide: ExpenseCategoryService,
          useValue: {
            allCategories: signal([]),
            create,
            rename: vi.fn(),
            archive: vi.fn(),
            restore: vi.fn(),
          },
        },
        { provide: UnsavedEntryLockService, useValue: { acquire: () => () => undefined } },
      ],
    })
      .overrideComponent(ExpenseCategoryDialogComponent, { set: { template: '' } })
      .createComponent(ExpenseCategoryDialogComponent);

    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.newNameControl.setValue('Lager');
    await component.createCategory();

    expect(create).toHaveBeenCalledWith('Lager');
    expect(component.newNameControl.value).toBe('');
  });
});
