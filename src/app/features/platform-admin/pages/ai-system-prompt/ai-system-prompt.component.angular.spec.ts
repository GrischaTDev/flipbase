import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import axe from 'axe-core';
import { BehaviorSubject } from 'rxjs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import type { AiSystemPrompt } from '../../services/ai-system-prompt.service';
import { AiSystemPromptService } from '../../services/ai-system-prompt.service';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { SYSTEM_PROMPTS_KEY } from '../../services/platform-page-reads';
import { AiSystemPromptComponent } from './ai-system-prompt.component';

const prompt = (extra: Partial<AiSystemPrompt> = {}): AiSystemPrompt => ({
  key: 'listing_core',
  defaultText: 'Standardregeln für Inserate',
  customText: null,
  updatedAt: null,
  ...extra,
});

describe('AiSystemPromptComponent', () => {
  let restoreBindings: (() => void) | undefined;
  beforeAll(async () => {
    restoreBindings = await prepareMarketplaceRendering([
      {
        type: AiSystemPromptComponent,
        path: 'src/app/features/platform-admin/pages/ai-system-prompt/ai-system-prompt.component.ts',
      },
    ]);
  });
  afterAll(() => restoreBindings?.());
  afterEach(() => TestBed.resetTestingModule());

  async function render(
    slug: string,
    service: Partial<Record<'list' | 'save' | 'reset', ReturnType<typeof vi.fn>>>,
    confirmed = true,
    prepared?: AiSystemPrompt[],
  ) {
    const params = new BehaviorSubject(convertToParamMap({ prompt: slug }));
    await TestBed.configureTestingModule({
      imports: [AiSystemPromptComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: params } },
        { provide: AiSystemPromptService, useValue: service },
        { provide: ToastService, useValue: { success: vi.fn(), error: vi.fn() } },
        { provide: ConfirmDialogService, useValue: { frage: vi.fn(async () => confirmed) } },
      ],
    }).compileComponents();
    if (prepared)
      await TestBed.inject(PreparedReadService).prepare(
        SYSTEM_PROMPTS_KEY,
        async () => prepared,
        () => true,
      );
    const fixture = TestBed.createComponent(AiSystemPromptComponent);
    fixture.detectChanges();
    if (prepared) return { fixture, element: fixture.nativeElement as HTMLElement, params };
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, element: fixture.nativeElement as HTMLElement, params };
  }

  const textarea = (element: HTMLElement) => element.querySelector('textarea')!;
  const button = (element: HTMLElement, selector: string) =>
    element.querySelector<HTMLButtonElement>(`${selector} button`);

  it('zeigt den vorbereiteten Prompt sofort und behält danach die Eingabe', async () => {
    const list = vi.fn();
    const { fixture, element } = await render('listing-rules', { list }, true, [prompt()]);
    expect(textarea(element).value).toBe('Standardregeln für Inserate');
    expect(list).not.toHaveBeenCalled();

    textarea(element).value = 'Meine Änderung';
    textarea(element).dispatchEvent(new Event('input'));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.draft()).toBe('Meine Änderung');
  });

  it('zeigt den Standardtext und speichert erst nach einer Änderung', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce([prompt()])
      .mockResolvedValueOnce([
        prompt({ customText: 'Eigene Regeln', updatedAt: '2026-12-08T10:00:00Z' }),
      ]);
    const save = vi.fn(async () => undefined);
    const { fixture, element } = await render('listing-rules', { list, save });

    expect(element.querySelector('h1')?.textContent).toContain('Inserat-Grundregeln');
    expect(textarea(element).value).toBe('Standardregeln für Inserate');
    expect(element.textContent).toContain('Standard');
    expect(button(element, '[data-save-prompt]')?.disabled).toBe(true);
    expect(element.querySelector('[data-restore-default]')).toBeNull();
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);

    textarea(element).value = 'Eigene Regeln';
    textarea(element).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(element, '[data-save-prompt]')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(save).toHaveBeenCalledWith('listing_core', 'Eigene Regeln');
    expect(element.textContent).toContain('Angepasst');
    expect(element.querySelector('[data-restore-default]')).not.toBeNull();
    expect(button(element, '[data-save-prompt]')?.disabled).toBe(true);
  });

  it('lässt einen leeren Prompt nicht speichern', async () => {
    const save = vi.fn();
    const { fixture, element } = await render('listing-rules', {
      list: vi.fn(async () => [prompt()]),
      save,
    });
    textarea(element).value = '   ';
    textarea(element).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(element.textContent).toContain('Der Prompt darf nicht leer sein.');
    expect(button(element, '[data-save-prompt]')?.disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it('stellt nach Bestätigung den Standard wieder her', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce([
        prompt({ customText: 'Eigene Regeln', updatedAt: '2026-12-08T10:00:00Z' }),
      ])
      .mockResolvedValueOnce([prompt()]);
    const reset = vi.fn(async () => undefined);
    const { fixture, element } = await render('listing-rules', { list, reset });
    expect(textarea(element).value).toBe('Eigene Regeln');

    button(element, '[data-restore-default]')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(reset).toHaveBeenCalledWith('listing_core');
    expect(textarea(element).value).toBe('Standardregeln für Inserate');
    expect(element.querySelector('[data-restore-default]')).toBeNull();
  });

  it('wechselt beim nächsten Unterpunkt auf dessen Text', async () => {
    const list = vi.fn(async () => [
      prompt(),
      prompt({ key: 'photo_tryon_fidelity', defaultText: 'Product fidelity rules' }),
    ]);
    const { fixture, element, params } = await render('listing-rules', { list });
    params.next(convertToParamMap({ prompt: 'photo-tryon' }));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(element.querySelector('h1')?.textContent).toContain('Anprobe');
    expect(textarea(element).value).toBe('Product fidelity rules');
  });
});
