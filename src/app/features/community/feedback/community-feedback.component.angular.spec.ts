import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../e2e/support/marketplace-rendering';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { CommunityApiService } from '../community-api.service';
import type { FeedbackPost } from '../community-contracts';
import { CommunityFeedbackComponent } from './community-feedback.component';

const example: FeedbackPost = {
  id: 25,
  title: 'Export erweitern',
  body: 'Eine weitere Spalte für Notizen',
  kind: 'idea',
  status: 'open',
  author: 'Romy',
  votes: 3,
  voted: false,
  answer: null,
  createdAt: '2026-12-13T10:00:00Z',
  hidden: false,
  reported: false,
};

describe('Bugs und Ideen', () => {
  let restoreBindings: (() => void) | undefined;
  beforeAll(async () => {
    restoreBindings = await prepareMarketplaceRendering([
      {
        type: CommunityFeedbackComponent,
        path: 'src/app/features/community/feedback/community-feedback.component.ts',
      },
    ]);
  });
  afterAll(() => restoreBindings?.());
  afterEach(() => TestBed.resetTestingModule());

  async function render(admin = false, details: Partial<FeedbackPost> = {}) {
    let post = { ...example, ...details };
    const markRead = vi.fn(async () => undefined);
    const request = vi.fn(async (action: string, payload: { voted: boolean; kind: string }) => {
      if (action === 'feedback_list')
        return {
          items:
            payload.kind === 'idea' ? [post, { ...post, id: 37, title: 'Hauptbeitrag' }] : [post],
          more: false,
        };
      if (action === 'feedback_get') return post;
      if (action === 'feedback_vote') {
        post = { ...post, votes: payload.voted ? 4 : 3, voted: payload.voted };
        return post;
      }
      if (action === 'feedback_create') return post.id;
      return undefined;
    });
    await TestBed.configureTestingModule({
      imports: [CommunityFeedbackComponent],
      providers: [
        provideRouter([]),
        { provide: CommunityApiService, useValue: { request, markRead, revision: signal(0) } },
        { provide: ToastService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CommunityFeedbackComponent);
    fixture.componentRef.setInput('admin', admin);
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    const element = fixture.nativeElement as HTMLElement;
    const open = async () => {
      element.querySelector<HTMLElement>('article .line-clamp-2')!.click();
      await settle();
    };
    return { fixture, element, request, markRead, open, settle };
  }

  it('trennt die Stimme vom Klick auf eine beliebige Stelle im Beitrag', async () => {
    const { element, request, markRead, open, settle } = await render();
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    const vote = () =>
      element.querySelector<HTMLButtonElement>('article app-feedback-vote button')!;
    vote().click();
    await settle();
    expect(request).toHaveBeenCalledWith('feedback_vote', { id: 25, voted: true, admin: false });
    expect(vote().getAttribute('aria-pressed')).toBe('true');
    expect(element.querySelector('app-feedback-post-dialog')).toBeNull();
    vote().click();
    await settle();
    expect(request).toHaveBeenCalledWith('feedback_vote', { id: 25, voted: false, admin: false });
    await open();
    expect(markRead).toHaveBeenCalledWith('feedback', '25');
    expect(element.querySelector('app-feedback-post-dialog')?.textContent).toContain(example.body);
  });

  it('erlaubt dem Team das Speichern nur bei echten Änderungen', async () => {
    const { request, markRead, open, settle } = await render(true);
    await open();
    expect(markRead).toHaveBeenCalledWith('feedback_admin', '25');
    const save = document.querySelector<HTMLButtonElement>(
      'button[form="community-feedback-update"]',
    )!;
    const answer = document.querySelector<HTMLTextAreaElement>(
      '#community-feedback-update textarea',
    )!;
    const change = async (value: string) => {
      answer.value = value;
      answer.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    };
    expect(save.disabled).toBe(true);
    await change('Neue Antwort');
    expect(save.disabled).toBe(false);
    await change('  ');
    expect(save.disabled).toBe(true);
    await change('In Planung');
    save.click();
    await settle();
    expect(request).toHaveBeenCalledWith('feedback_update', {
      admin: true,
      id: 25,
      status: 'open',
      answer: 'In Planung',
      hidden: false,
    });
  });

  it('zeigt ähnliche Ideen und erhält den Entwurf beim Öffnen eines Vorschlags', async () => {
    const { fixture, element, request, settle } = await render();
    fixture.componentRef.setInput('create', 1);
    await settle();
    const title = element.querySelector<HTMLInputElement>(
      '#create-feedback-post app-text-field input',
    )!;
    title.value = 'Export mit Notizen';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(element.querySelector('section[aria-label="Ähnliche Beiträge"]')).not.toBeNull();
    });
    expect(request).toHaveBeenCalledWith(
      'feedback_list',
      expect.objectContaining({ admin: false, kind: 'idea', query: 'Notizen' }),
    );
    element
      .querySelector<HTMLButtonElement>('section[aria-label="Ähnliche Beiträge"] button')!
      .click();
    await settle();
    expect(element.querySelector('app-feedback-post-dialog')).not.toBeNull();
    expect(title.value).toBe('Export mit Notizen');
    expect(request.mock.calls.some(([action]) => action === 'feedback_create')).toBe(false);
  });

  it('nimmt Meldungen erst mit eingegebenem Grund entgegen', async () => {
    const { open, element, settle, request } = await render();
    await open();
    const action = (text: string) =>
      Array.from(
        element.querySelectorAll<HTMLButtonElement>('app-feedback-post-dialog button'),
      ).find((btn) => btn.textContent?.trim() === text)!;
    action('Beitrag melden').click();
    await settle();
    const report = element.querySelector(
      'app-feedback-post-dialog textarea',
    ) as HTMLTextAreaElement;
    expect(action('Melden').disabled).toBe(true);
    report.value = 'Meine Telefonnummer steht dort.';
    report.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    action('Melden').click();
    await settle();
    expect(request).toHaveBeenCalledWith('feedback_report', {
      admin: false,
      id: 25,
      body: 'Meine Telefonnummer steht dort.',
    });
  });

  it('schließt den eigenen Beitrag als Ziel einer Zusammenführung aus', async () => {
    const { fixture, element, settle, open, request } = await render(true);
    await open();
    const merge = (dialog: string) =>
      Array.from(element.querySelectorAll<HTMLButtonElement>(dialog + ' button')).find(
        (btn) => btn.textContent?.trim() === 'Zusammenführen',
      )!;
    merge('app-feedback-post-dialog').click();
    await settle();
    const dialog = fixture.debugElement.query(By.css('app-merge-feedback-dialog'));
    const select = dialog
      .query(By.directive(CustomSelectComponent))
      .injector.get(CustomSelectComponent);
    expect(select.options().map((item) => item.value)).toEqual([37]);
    expect(merge('app-merge-feedback-dialog').disabled).toBe(true);
    select.value.set(select.options()[0].value);
    await settle();
    merge('app-merge-feedback-dialog').click();
    await settle();
    expect(request).toHaveBeenCalledWith('feedback_merge', { admin: true, id: 25, into: 37 });
  });

  it('verlangt eine bewusste Prüfung gemeldeter Beiträge', async () => {
    const { request, open, settle } = await render(true, {
      reported: true,
      reports: ['Enthält private Daten'],
    });
    await open();
    const save = document.querySelector<HTMLButtonElement>(
      'button[form="community-feedback-update"]',
    )!;
    const [hidden, reviewed] = document.querySelectorAll<HTMLButtonElement>(
      '#community-feedback-update [role="checkbox"]',
    );
    hidden.click();
    await settle();
    expect(save.disabled).toBe(true);
    reviewed.click();
    await settle();
    expect(save.disabled).toBe(false);
    save.click();
    await settle();
    expect(request).toHaveBeenCalledWith('feedback_update', {
      admin: true,
      id: 25,
      status: 'open',
      answer: '',
      hidden: true,
    });
  });
});
