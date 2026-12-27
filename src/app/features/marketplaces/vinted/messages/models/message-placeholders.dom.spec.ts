import { describe, expect, it } from 'vitest';
import {
  favoriteMessagePlaceholders,
  MessageTextCaret,
  negotiationMessagePlaceholders,
  showMessagePlaceholders,
  storeMessagePlaceholders,
} from './message-placeholders';

function control(value: string) {
  return {
    value,
    setValue(next: string) {
      this.value = next;
    },
  };
}

describe('Platzhalter in Nachrichtentexten', () => {
  it('zeigt gespeicherte Platzhalter deutsch und speichert sie wieder unverändert', () => {
    const stored = 'Hallo! {article} gibt es mit {discountPercent} % Rabatt.';
    const shown = showMessagePlaceholders(stored, favoriteMessagePlaceholders);
    expect(shown).toBe('Hallo! {Artikel} gibt es mit {Rabatt} % Rabatt.');
    expect(storeMessagePlaceholders(shown, favoriteMessagePlaceholders)).toBe(stored);
  });

  it('übersetzt alle Verhandlungsplatzhalter und lässt fremde Klammern stehen', () => {
    const shown = '{Artikel} für {Preis} statt {Originalpreis} {Unbekannt}';
    expect(storeMessagePlaceholders(shown, negotiationMessagePlaceholders)).toBe(
      '{article} für {price} statt {original_price} {Unbekannt}',
    );
  });

  it('fügt an der gemerkten Stelle ein und sonst am Ende des Ersatztexts', () => {
    const caret = new MessageTextCaret();
    const first = control('Hallo');
    caret.insert(favoriteMessagePlaceholders[0], first);
    expect(first.value).toBe('Hallo{Artikel}');

    const second = control('Danke !');
    const textarea = document.createElement('textarea');
    textarea.value = second.value;
    textarea.setSelectionRange(6, 6);
    caret.remember(second, { target: textarea } as unknown as FocusEvent);
    caret.insert(favoriteMessagePlaceholders[0], first);
    expect(second.value).toBe('Danke {Artikel}!');
    expect(first.value).toBe('Hallo{Artikel}');

    caret.reset();
    caret.insert(favoriteMessagePlaceholders[1], first);
    expect(first.value).toBe('Hallo{Artikel}{Rabatt}');
  });
});
