/**
 * Platzhalter in automatischen Vinted-Nachrichten. In der Oberfläche stehen deutsche Namen
 * wie `{Artikel}`; gespeichert und vom Server ersetzt werden weiterhin die englischen Kürzel.
 */
export interface MessagePlaceholder {
  readonly label: string;
  readonly token: string;
}

export const favoriteMessagePlaceholders: readonly MessagePlaceholder[] = [
  { label: 'Artikel', token: '{article}' },
  { label: 'Rabatt', token: '{discountPercent}' },
];

export const negotiationMessagePlaceholders: readonly MessagePlaceholder[] = [
  { label: 'Artikel', token: '{article}' },
  { label: 'Preis', token: '{price}' },
  { label: 'Originalpreis', token: '{original_price}' },
];

export const automaticMessagePlaceholders: readonly MessagePlaceholder[] =
  negotiationMessagePlaceholders;

export function placeholderLabel(placeholder: MessagePlaceholder): string {
  return `{${placeholder.label}}`;
}

/** Gespeicherter Text → Anzeige mit deutschen Platzhaltern. */
export function showMessagePlaceholders(
  text: string,
  placeholders: readonly MessagePlaceholder[],
): string {
  return placeholders.reduce(
    (result, placeholder) => result.replaceAll(placeholder.token, placeholderLabel(placeholder)),
    text,
  );
}

/** Angezeigter Text → gespeicherter Text mit den Kürzeln, die der Server ersetzt. */
export function storeMessagePlaceholders(
  text: string,
  placeholders: readonly MessagePlaceholder[],
): string {
  return placeholders.reduce(
    (result, placeholder) => result.replaceAll(placeholderLabel(placeholder), placeholder.token),
    text,
  );
}

interface TextControl {
  readonly value: string;
  setValue(value: string): void;
}

/** Merkt sich die zuletzt bearbeitete Textstelle, damit ein Platzhalterknopf dort einfügt. */
export class MessageTextCaret<TControl extends TextControl = TextControl> {
  private caret: { control: TControl; start: number; end: number } | null = null;

  remember(control: TControl, event: FocusEvent): void {
    const target = event.target;
    if (target instanceof HTMLTextAreaElement)
      this.caret = { control, start: target.selectionStart, end: target.selectionEnd };
  }

  /** Fügt an der gemerkten Stelle ein, sonst am Ende des Ersatztexts. */
  insert(placeholder: MessagePlaceholder, fallback: TControl): void {
    const label = placeholderLabel(placeholder);
    const control = this.caret?.control ?? fallback;
    const text = control.value;
    const start = this.caret ? Math.min(this.caret.start, text.length) : text.length;
    const end = this.caret ? Math.min(this.caret.end, text.length) : text.length;
    control.setValue(text.slice(0, start) + label + text.slice(end));
    this.caret = { control, start: start + label.length, end: start + label.length };
  }

  reset(): void {
    this.caret = null;
  }
}
