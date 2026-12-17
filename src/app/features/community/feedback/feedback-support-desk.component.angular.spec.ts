import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../e2e/support/marketplace-rendering';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CommunityApiService } from '../community-api.service';
import type { FeedbackPost } from '../community-contracts';
import { FeedbackSupportDeskComponent } from './feedback-support-desk.component';

const example: FeedbackPost = {
  id: 25,
  title: 'Relist bricht ab',
  body: 'Bei mehr als 15 Fotos bleibt die Warteschlange stehen.',
  kind: 'bug',
  status: 'open',
  author: 'Mara K.',
  votes: 3,
  voted: false,
  answer: null,
  createdAt: '2026-12-13T10:00:00Z',
  hidden: false,
  reported: false,
  seen: false,
  assignee: null,
  activity: [
    {
      kind: 'note',
      value: null,
      body: 'Nur bei Cloud-Konten',
      at: '2026-12-13T11:00:00Z',
      actor: 'Alex',
      mine: false,
    },
  ],
};

describe('Support-Arbeitsplatz für Bugs und Ideen', () => {
  let restoreBindings: (() => void) | undefined;
  beforeAll(async () => {
    restoreBindings = await prepareMarketplaceRendering([
      {
        type: FeedbackSupportDeskComponent,
        path: 'src/app/features/community/feedback/feedback-support-desk.component.ts',
      },
    ]);
  });
  afterAll(() => restoreBindings?.());
  afterEach(() => TestBed.resetTestingModule());

  async function render(details: Partial<FeedbackPost> = {}) {
    let post = { ...example, ...details };
    const markRead = vi.fn(async () => undefined);
    const request = vi.fn(async (action: string, payload: Record<string, unknown>) => {
      if (action === 'feedback_list')
        return {
          items: payload['view'] === 'reported' ? [] : [post, { ...post, id: 37, title: 'Haupt' }],
          more: false,
        };
      if (action === 'feedback_counts') return { active: 2, unseen: 1 };
      if (action === 'feedback_get') return post;
      if (action === 'feedback_set') {
        post = { ...post, ...(payload as Partial<FeedbackPost>) };
        return null;
      }
      if (action === 'feedback_assign') {
        post = { ...post, assignee: payload['assigned'] ? { name: 'Lina', me: true } : null };
        return null;
      }
      return null;
    });
    await TestBed.configureTestingModule({
      imports: [FeedbackSupportDeskComponent],
      providers: [
        provideRouter([]),
        { provide: CommunityApiService, useValue: { request, markRead, revision: signal(0) } },
        { provide: ToastService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(FeedbackSupportDeskComponent);
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    const element = fixture.nativeElement as HTMLElement;
    const button = (scope: string, text: string) =>
      Array.from(element.querySelectorAll<HTMLButtonElement>(scope + ' button')).find(
        (item) => item.textContent?.trim() === text,
      )!;
    const open = async () => {
      element
        .querySelector<HTMLButtonElement>('section[aria-label="Beiträge"] app-button button')!
        .click();
      await settle();
      await settle();
    };
    return { fixture, element, request, markRead, settle, open, button };
  }

  it('öffnet keinen Beitrag von selbst und markiert ihn erst beim Öffnen als gesehen', async () => {
    const { element, request, markRead, open } = await render();
    expect(request.mock.calls.some(([action]) => action === 'feedback_get')).toBe(false);
    expect(element.textContent).toContain('Wähle einen Beitrag aus');
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    await open();
    expect(request).toHaveBeenCalledWith('feedback_get', { id: 25, admin: true, view: true });
    expect(markRead).toHaveBeenCalledWith('feedback_admin', '25');
    const detail = element.querySelector('app-feedback-desk-detail')!;
    expect(detail.textContent).toContain('Alex hat eine interne Notiz geschrieben.');
    expect(detail.textContent).toContain('Nur bei Cloud-Konten');
    expect(detail.textContent).toContain('Mara K. hat den Beitrag erstellt.');
  });

  it('setzt den Status mit einem Klick und verlangt für Ablehnungen eine Antwort', async () => {
    const { element, request, settle, open, button } = await render();
    await open();
    button('app-feedback-desk-detail [role="group"]', 'In Arbeit').click();
    await settle();
    expect(request).toHaveBeenCalledWith('feedback_set', {
      admin: true,
      id: 25,
      status: 'working',
    });

    button('app-feedback-desk-detail [role="group"]', 'Abgelehnt').click();
    await settle();
    expect(request.mock.calls.some(([, payload]) => payload['status'] === 'declined')).toBe(false);
    expect(element.textContent).toContain(
      'Für eine Ablehnung braucht es eine öffentliche Antwort.',
    );
    const answer = element.querySelector<HTMLTextAreaElement>('app-feedback-desk-detail textarea')!;
    answer.value = 'Passt nicht zu Flipbase.';
    answer.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    button('app-feedback-desk-detail', 'Ablehnen und antworten').click();
    await settle();
    expect(request).toHaveBeenCalledWith('feedback_set', {
      admin: true,
      id: 25,
      answer: 'Passt nicht zu Flipbase.',
      status: 'declined',
    });
  });

  it('weist Beiträge zu und schreibt interne Notizen', async () => {
    const { element, request, settle, open, button } = await render();
    await open();
    button('app-feedback-desk-detail', 'Mir zuweisen').click();
    await settle();
    await settle();
    expect(request).toHaveBeenCalledWith('feedback_assign', {
      admin: true,
      id: 25,
      assigned: true,
    });
    expect(button('app-feedback-desk-detail', 'Abgeben')).toBeTruthy();
    button('app-feedback-desk-detail [role="group"]', 'Interne Notiz').click();
    await settle();
    const note = element.querySelector<HTMLTextAreaElement>('app-feedback-desk-detail textarea')!;
    expect(button('app-feedback-desk-detail', 'Notiz speichern').disabled).toBe(true);
    note.value = 'Mit Alex abgestimmt';
    note.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    button('app-feedback-desk-detail', 'Notiz speichern').click();
    await settle();
    expect(request).toHaveBeenCalledWith('feedback_note', {
      admin: true,
      id: 25,
      body: 'Mit Alex abgestimmt',
    });
  });

  it('markiert als ungelesen und schließt Meldungen bewusst', async () => {
    const { element, request, settle, open, button } = await render({
      reported: true,
      reports: ['Enthält private Daten'],
    });
    await open();
    expect(button('app-feedback-desk-detail', 'Zusammenführen').disabled).toBe(true);
    button('app-feedback-desk-detail', 'Als geprüft schließen').click();
    await settle();
    expect(request).toHaveBeenCalledWith('feedback_set', {
      admin: true,
      id: 25,
      closeReports: true,
    });
    button('app-feedback-desk-detail', 'Als ungelesen markieren').click();
    await settle();
    expect(request).toHaveBeenCalledWith('feedback_seen', { admin: true, id: 25, seen: false });
    expect(element.querySelector('app-feedback-desk-detail')).toBeNull();
  });

  it('schließt den eigenen Beitrag als Ziel einer Zusammenführung aus', async () => {
    const { fixture, request, settle, open, button } = await render();
    await open();
    button('app-feedback-desk-detail', 'Zusammenführen').click();
    await settle();
    const dialog = fixture.debugElement.query(By.css('app-merge-feedback-dialog'));
    const select = dialog
      .query(By.directive(CustomSelectComponent))
      .injector.get(CustomSelectComponent);
    expect(select.options().map((item) => item.value)).toEqual([37]);
    select.value.set(37);
    await settle();
    button('app-merge-feedback-dialog', 'Zusammenführen').click();
    await settle();
    expect(request).toHaveBeenCalledWith('feedback_merge', { admin: true, id: 25, into: 37 });
  });
});
