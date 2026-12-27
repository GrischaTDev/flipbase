import { Injectable, signal } from '@angular/core';

export interface ConfirmDialogRequest {
  /** Ueberschrift, kurz und konkret: "Einkauf loeschen?" */
  title: string;
  /** Was passiert und was das bedeutet - ganze Saetze. */
  text: string;
  /** Beschriftung der bestaetigenden Schaltflaeche. */
  confirmLabel?: string;
  /** Beschriftung der abbrechenden Schaltflaeche. */
  cancelLabel?: string;
  /**
   * Kennzeichnet einen nicht umkehrbaren Eingriff. Faerbt die Schaltflaeche rot
   * und legt den Fokus auf Abbrechen statt auf Bestaetigen.
   */
  destructive?: boolean;
  /**
   * Fuer Rueckfragen vor dem Verwerfen ungespeicherter Eingaben: Die abbrechende
   * Schaltflaeche ("Weiter bearbeiten") ist die gelbe Hauptaktion rechts und
   * erhaelt den Fokus, die bestaetigende ("Entwurf verwerfen") steht links
   * daneben. So verwirft ein versehentliches Enter oder ein schneller Klick nichts.
   */
  keepEditingPrimary?: boolean;
  /** Nur ein Hinweis mit einer Schaltflaeche zum Schliessen, keine Rueckfrage. */
  noticeOnly?: boolean;
}

/**
 * Rueckfragen und Hinweise in einem Dialog der Anwendung statt im Fenster des
 * Browsers.
 *
 * `window.confirm` sperrt den gesamten Browser-Tab, sieht in jedem Browser
 * anders aus, laesst sich nicht gestalten und nennt die Adresse der Seite
 * ("Auf app.flipbase.de wird Folgendes angezeigt") - bei einer Frage, ob Daten
 * geloescht werden sollen, ist das weder vertrauenerweckend noch verstaendlich.
 *
 * Der Dienst haelt bewusst eine einzelne Anfrage: Zwei gleichzeitige
 * Rueckfragen waeren fuer den Nutzer ohnehin nicht zu beantworten.
 *
 * ```ts
 * if (await this.dialog.ask({ titel: 'Einkauf loeschen?', text: '...' })) {
 *   await this.service.delete(id);
 * }
 * ```
 */
@Injectable({
  providedIn: 'root',
})
export class ConfirmDialogService {
  readonly request = signal<ConfirmDialogRequest | null>(null);

  private resolveAnswer: ((confirmed: boolean) => void) | null = null;

  /** Stellt eine Rueckfrage und wartet auf die Antwort. */
  ask(request: ConfirmDialogRequest): Promise<boolean> {
    // Eine offene Frage wird als abgelehnt beantwortet, damit ihr Aufrufer
    // nicht ewig wartet, falls doch einmal zwei Fragen aufeinandertreffen.
    this.resolveAnswer?.(false);

    this.request.set(request);
    return new Promise<boolean>((resolveAnswer) => {
      this.resolveAnswer = resolveAnswer;
    });
  }

  /** Zeigt einen reinen Hinweis mit einer Schaltflaeche zum Schliessen. */
  showNotice(title: string, text: string, confirmLabel = 'Verstanden'): Promise<boolean> {
    return this.ask({ title, text, confirmLabel, noticeOnly: true });
  }

  /** Beantwortet die offene Anfrage und schliesst den Dialog. */
  answer(confirmed: boolean): void {
    this.request.set(null);
    this.resolveAnswer?.(confirmed);
    this.resolveAnswer = null;
  }
}
