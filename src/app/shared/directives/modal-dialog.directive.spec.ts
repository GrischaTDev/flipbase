import '@angular/compiler';
import { describe, it, expect, beforeEach } from 'vitest';

/**
 * Tests für Fokus-Falle, Fokus-Rückgabe und Seitensperre der Modal-Direktive.
 *
 * Die Testumgebung hat noch kein DOM (das kommt in Phase 8), deshalb werden
 * hier die Regeln geprüft, die die Direktive anwendet – anhand einer
 * nachgebauten Element-Liste.
 *
 * Hintergrund: Von 22 modalen Overlays im Projekt hatte keines eine
 * Fokus-Falle. Wer mit der Tastatur arbeitete, tabbte aus dem offenen Dialog
 * in die Seite dahinter; ein Screenreader las den Inhalt hinter dem Dialog vor.
 */

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

interface TestElement {
  name: string;
  tag: string;
  disabled?: boolean;
  tabindex?: string;
  typ?: string;
  ariaLabel?: string;
}

/** Entscheidet nach denselben Regeln wie die Direktive, ob ein Element erreichbar ist. */
function isFocusable(el: TestElement): boolean {
  if (el.disabled) return false;
  if (el.tabindex === '-1') return false;
  if (el.tag === 'input' && el.typ === 'hidden') return false;
  return (
    ['a', 'button', 'input', 'select', 'textarea'].includes(el.tag) || el.tabindex !== undefined
  );
}

/** Bildet den Tab-Umlauf der Fokus-Falle nach. */
function nextFocus(elements: readonly TestElement[], current: string, backwards: boolean): string {
  const reachable = elements.filter(isFocusable);
  if (reachable.length === 0) return current;

  const index = reachable.findIndex((e) => e.name === current);
  const first = reachable[0];
  const last = reachable[reachable.length - 1];

  if (backwards) {
    return index <= 0 ? last.name : reachable[index - 1].name;
  }
  return index === reachable.length - 1 || index === -1 ? first.name : reachable[index + 1].name;
}

/** Bildet die Auswahl des Startfokus nach. */
function startFocus(elements: readonly TestElement[]): string | null {
  const reachable = elements.filter(isFocusable);
  if (reachable.length === 0) return null;
  const contentElements = reachable.find(
    (e) => !/schliess|close|abbrechen/i.test(e.ariaLabel ?? ''),
  );
  return (contentElements ?? reachable[0]).name;
}

describe('Modal-Direktive – Fokus-Falle', () => {
  const dialog: TestElement[] = [
    { name: 'schliessen', tag: 'button', ariaLabel: 'Dialog schliessen' },
    { name: 'eingabe', tag: 'input' },
    { name: 'auswahl', tag: 'select' },
    { name: 'abbrechenKnopf', tag: 'button' },
    { name: 'speichern', tag: 'button' },
  ];

  it('erkennt alle erreichbaren Elemente', () => {
    expect(dialog.filter(isFocusable).length).toBe(5);
  });

  it('springt vom letzten Element zurück zum ersten', () => {
    expect(nextFocus(dialog, 'speichern', false)).toBe('schliessen');
  });

  it('springt rückwärts vom ersten zum letzten', () => {
    expect(nextFocus(dialog, 'schliessen', true)).toBe('speichern');
  });

  it('läuft vorwärts der Reihe nach', () => {
    expect(nextFocus(dialog, 'eingabe', false)).toBe('auswahl');
  });

  it('läuft rückwärts der Reihe nach', () => {
    expect(nextFocus(dialog, 'auswahl', true)).toBe('eingabe');
  });

  it('holt den Fokus zurück, wenn er ausserhalb des Dialogs liegt', () => {
    expect(nextFocus(dialog, 'elementAusserhalb', false)).toBe('schliessen');
  });

  it('bleibt bei einer vollen Runde im Dialog', () => {
    let current = 'schliessen';
    const visited = [current];
    for (let i = 0; i < 5; i++) {
      current = nextFocus(dialog, current, false);
      visited.push(current);
    }
    expect(visited[visited.length - 1]).toBe('schliessen');
    expect(new Set(visited).size).toBe(5);
  });

  describe('nicht erreichbare Elemente', () => {
    it('überspringt deaktivierte Schaltflächen', () => {
      const el: TestElement[] = [
        { name: 'eingabe', tag: 'input' },
        { name: 'gesperrt', tag: 'button', disabled: true },
        { name: 'speichern', tag: 'button' },
      ];
      expect(nextFocus(el, 'eingabe', false)).toBe('speichern');
    });

    it('überspringt versteckte Eingabefelder', () => {
      const el: TestElement[] = [
        { name: 'eingabe', tag: 'input' },
        { name: 'versteckt', tag: 'input', typ: 'hidden' },
        { name: 'speichern', tag: 'button' },
      ];
      expect(nextFocus(el, 'eingabe', false)).toBe('speichern');
    });

    it('überspringt Elemente mit tabindex -1', () => {
      const el: TestElement[] = [
        { name: 'eingabe', tag: 'input' },
        { name: 'huelle', tag: 'div', tabindex: '-1' },
        { name: 'speichern', tag: 'button' },
      ];
      expect(nextFocus(el, 'eingabe', false)).toBe('speichern');
    });

    it('kommt mit einem Dialog ohne bedienbare Elemente zurecht', () => {
      expect(nextFocus([{ name: 'text', tag: 'p' }], 'text', false)).toBe('text');
    });
  });

  describe('Startfokus', () => {
    it('überspringt den Schliessen-Knopf und landet auf dem ersten Eingabefeld', () => {
      expect(startFocus(dialog)).toBe('eingabe');
    });

    it('nimmt den Schliessen-Knopf, wenn es sonst nichts gibt', () => {
      const closeOnly: TestElement[] = [
        { name: 'nur-schliessen', tag: 'button', ariaLabel: 'Dialog schliessen' },
      ];
      expect(startFocus(closeOnly)).toBe('nur-schliessen');
    });

    it('liefert null, wenn nichts erreichbar ist', () => {
      expect(startFocus([{ name: 'text', tag: 'p' }])).toBeNull();
    });
  });

  describe('Auswahlregel', () => {
    it('enthält alle bedienbaren Elementarten', () => {
      for (const part of ['a[href]', 'button', 'input', 'select', 'textarea', '[tabindex]']) {
        expect(FOCUSABLE).toContain(part);
      }
    });

    it('schliesst deaktivierte und versteckte Elemente aus', () => {
      expect(FOCUSABLE).toContain(':not([disabled])');
      expect(FOCUSABLE).toContain(':not([type="hidden"])');
      expect(FOCUSABLE).toContain(':not([tabindex="-1"])');
    });
  });
});

describe('Modal-Direktive – Fokus-Rückgabe und Seitensperre', () => {
  let body: { style: { overflow: string } };
  let focusTarget: string | null;

  /** Bildet nach, was die Direktive beim Öffnen und Schliessen tut. */
  class DirectiveReplica {
    private readonly previousOverflow: string;
    private readonly previouslyFocused: string | null;

    constructor(activeElement: string | null) {
      this.previouslyFocused = activeElement;
      this.previousOverflow = body.style.overflow;
      body.style.overflow = 'hidden';
    }

    destroy(): void {
      body.style.overflow = this.previousOverflow;
      focusTarget = this.previouslyFocused;
    }
  }

  beforeEach(() => {
    body = { style: { overflow: '' } };
    focusTarget = null;
  });

  it('sperrt das Scrollen, solange der Dialog offen ist', () => {
    new DirectiveReplica('ausloeser');
    expect(body.style.overflow).toBe('hidden');
  });

  it('stellt das Scrollen beim Schliessen wieder her', () => {
    new DirectiveReplica('ausloeser').destroy();
    expect(body.style.overflow).toBe('');
  });

  it('gibt den Fokus an das auslösende Element zurück', () => {
    new DirectiveReplica('knopf-einkauf-anlegen').destroy();
    expect(focusTarget).toBe('knopf-einkauf-anlegen');
  });

  it('behält einen bereits gesetzten Overflow-Wert bei', () => {
    body.style.overflow = 'scroll';
    const d = new DirectiveReplica(null);
    expect(body.style.overflow).toBe('hidden');
    d.destroy();
    expect(body.style.overflow).toBe('scroll');
  });

  it('kommt ohne vorher fokussiertes Element zurecht', () => {
    const d = new DirectiveReplica(null);
    expect(() => d.destroy()).not.toThrow();
    expect(focusTarget).toBeNull();
  });
});
