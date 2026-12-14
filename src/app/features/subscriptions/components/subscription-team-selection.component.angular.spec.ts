import { TestBed } from '@angular/core/testing';
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../e2e/support/marketplace-rendering';
import type { SubscriptionTeamMember } from '../account-subscription.service';
import { plans, type SubscriptionPlan } from '../models/subscription-plans';
import { SubscriptionTeamSelectionComponent } from './subscription-team-selection.component';

const members: SubscriptionTeamMember[] = [
  { id: 'owner', name: 'Alex', email: 'alex@example.test', role: 'owner', invitation: false },
  { id: 'admin', name: 'Kim', email: 'kim@example.test', role: 'admin', invitation: false },
  { id: 'member', name: 'Lou', email: 'lou@example.test', role: 'member', invitation: false },
  { id: 'invite', name: '', email: 'sam@example.test', role: 'member', invitation: true },
  { id: 'other', name: '', email: 'ari@example.test', role: 'admin', invitation: true },
  { id: 'tax', name: 'Emil', email: 'emil@example.test', role: 'accountant', invitation: false },
  { id: 'tax-invite', name: '', email: 'tax@example.test', role: 'accountant', invitation: true },
];

let restore: () => void;
beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: SubscriptionTeamSelectionComponent,
      path: 'src/app/features/subscriptions/components/subscription-team-selection.component.ts',
    },
  ]);
});
afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());

function render(plan: SubscriptionPlan, initialIds: readonly string[] = []) {
  TestBed.configureTestingModule({ imports: [SubscriptionTeamSelectionComponent] });
  const fixture = TestBed.createComponent(SubscriptionTeamSelectionComponent);
  fixture.componentRef.setInput('members', members);
  fixture.componentRef.setInput('plan', plan);
  fixture.componentRef.setInput('removalIds', initialIds);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const checkboxes = [...element.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')];
  const click = (checkbox: HTMLButtonElement) => {
    checkbox.click();
    fixture.detectChanges();
  };
  return { fixture, element, checkboxes, click, ids: fixture.componentInstance.removalIds };
}

describe('Teamauswahl beim Paketwechsel', () => {
  it('zählt Inhaber und Einladungen mit und lässt Steuerberater und Inhaber unangetastet', async () => {
    const { element, checkboxes, click, ids } = render(plans[2]);
    const status = element.querySelector('[role="status"]');
    expect(status?.textContent).toContain('0 von 2 ausgewählt');
    expect(element.textContent).toContain('3 Teamplätze');
    expect(element.textContent).not.toContain('Steuerberater');
    expect(ids()).toEqual([]);
    expect(checkboxes.map((item) => item.getAttribute('aria-label'))).toEqual([
      'Kim entfernen',
      'Lou entfernen',
      'Einladung an sam@example.test zurückziehen',
      'Einladung an ari@example.test zurückziehen',
    ]);
    const [admin, member, invitation, other] = checkboxes;
    click(admin);
    click(invitation);
    expect(ids()).toEqual(['admin', 'invite']);
    expect(status?.textContent).toContain('2 von 2 ausgewählt');
    expect(element.contains(member)).toBe(false);
    expect(element.contains(other)).toBe(false);
    expect(element.querySelectorAll('app-badge')).toHaveLength(2);
    expect(element.textContent).toContain('Bleibt');
    click(admin);
    const available = element.querySelector<HTMLButtonElement>(
      '[aria-label="Einladung an ari@example.test zurückziehen"]',
    );
    expect(available?.disabled).toBe(false);
    click(available!);
    expect(ids()).toEqual(['invite', 'other']);
    expect(element.querySelector('[role="status"]')).toBe(status);
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
  });

  it.each([plans[0], plans[1]])(
    'verlangt für $name eine ausdrückliche Bestätigung aller Entfernungen',
    (plan) => {
      const { element, checkboxes, click, ids } = render(plan);
      expect(element.textContent).toContain('1 Teamplatz für dich');
      expect(element.textContent).not.toContain('Steuerberater');
      expect(checkboxes).toHaveLength(1);
      expect(checkboxes[0].getAttribute('aria-checked')).toBe('false');
      expect(ids()).toEqual([]);
      expect(element.querySelectorAll('li')).toHaveLength(4);
      expect(element.textContent).toContain('Einladung an sam@example.test');
      expect(element.textContent).not.toContain('tax@example.test');
      expect(element.textContent).not.toContain('alex@example.test');
      click(checkboxes[0]);
      expect(ids()).toEqual(['admin', 'member', 'invite', 'other']);
      click(checkboxes[0]);
      expect(ids()).toEqual([]);
    },
  );

  it('zeigt E-Mail-Adressen von Mitgliedern nur zur Unterscheidung gleicher Namen', () => {
    const { fixture, element } = render(plans[2]);
    expect(element.textContent).not.toContain('kim@example.test');
    fixture.componentRef.setInput(
      'members',
      members.map((member) => (member.id === 'member' ? { ...member, name: 'Kim' } : member)),
    );
    fixture.detectChanges();
    expect(element.textContent).toContain('Kim (kim@example.test)');
    expect(element.textContent).toContain('Kim (lou@example.test)');
  });

  it('gibt bei einer neuen Auswahl keine veralteten oder geschützten IDs zurück', () => {
    const { element, checkboxes, click, ids } = render(plans[2], [
      'missing',
      'tax',
      'owner',
      'admin',
      'admin',
    ]);
    expect(element.textContent).toContain('1 von 2 ausgewählt');
    click(checkboxes[1]);
    expect(ids()).toEqual(['admin', 'member']);
  });

  it.each([plans[1], plans[2]])('sperrt die Auswahl bei laufendem Wechsel zu $name', (plan) => {
    const { fixture, checkboxes, click, ids } = render(plan);
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    expect(checkboxes.every((item) => item.disabled)).toBe(true);
    click(checkboxes[0]);
    expect(ids()).toEqual([]);
  });
});
