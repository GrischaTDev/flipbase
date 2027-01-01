import {
  Directive,
  ElementRef,
  OnDestroy,
  afterNextRender,
  booleanAttribute,
  inject,
  input,
  output,
} from '@angular/core';

/**
 * Rüstet einen vorhandenen modalen Dialog um alles nach, was für Tastatur- und
 * Screenreader-Bedienung nötig ist:
 *
 * - `role="dialog"` und `aria-modal="true"`, damit Screenreader den Dialog als
 *   solchen ankündigen und den Inhalt dahinter ausblenden
 * - eine Fokus-Falle: Tab und Shift+Tab bleiben im Dialog, statt in die Seite
 *   dahinter zu wandern
 * - Escape schließt den Dialog
 * - der Fokus kehrt beim Schließen auf das auslösende Element zurück
 * - der Hintergrund lässt sich nicht scrollen, solange der Dialog offen ist
 *
 * Bewusst als Direktive und nicht als Hülle: So lassen sich die vorhandenen
 * Overlays mit einer Zeile nachrüsten, ohne ihr Layout anzufassen.
 *
 * Verwendung am **Hintergrund** des Dialogs, also am `fixed inset-0`-Element:
 *
 * ```html
 * <div class="fixed inset-0 …"
 *      appModalDialog
 *      dialogTitle="Neuen Einkauf erfassen"
 *      (dialogClose)="close.emit()">
 *   <div class="card …">…</div>
 * </div>
 * ```
 *
 * Ein Klick auf den Hintergrund schließt den Dialog nur, wenn
 * `closesOnOutsideClick` gesetzt ist. Standard ist **aus**, damit ein
 * Fehlklick neben einem Formular keine Eingaben verwirft.
 *
 * Zuvor lag diese Logik in den Templates: Der Hintergrund trug `(click)` zum
 * Schließen und der innere Kasten `(click)="$event.stopPropagation()"`, damit
 * Klicks im Dialog nicht durchschlagen. Beides waren aus Sicht der
 * Barrierefreiheit Klick-Handler auf nicht bedienbaren Elementen.
 */
@Directive({
  selector: '[appModalDialog]',
  host: {
    role: 'dialog',
    'aria-modal': 'true',
    tabindex: '-1',
    '[attr.aria-label]': 'dialogTitle() || null',
    '(pointerdown)': 'onPointerDown($event)',
    '(pointerup)': 'onPointerUp($event)',
    '(pointercancel)': 'backdropPress = false',
    '(click)': 'onBackdropClick($event)',
    '(document:keydown.escape)': 'onEscape($event)',
    '(document:keydown.tab)': 'onTab($event)',
    '(document:keydown.shift.tab)': 'onTab($event)',
    '(document:visibilitychange)': 'onVisibilityChange()',
  },
})
export class ModalDialogDirective implements OnDestroy {
  private static readonly activeDialogs: ModalDialogDirective[] = [];
  private static readonly backgroundLocks = new Map<HTMLElement, boolean>();
  private static originalOverflow = '';
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Bezeichnung des Dialogs für Screenreader. */
  readonly dialogTitle = input<string>('');

  /** Ob Escape den Dialog schließt. Bei Dialogen mit Datenverlustgefahr abschaltbar. */
  readonly closesOnEscape = input<boolean>(true);

  /**
   * Ob ein Klick auf den Hintergrund den Dialog schließt. Standard: nein.
   * Bei Formulardialogen bewusst aus, damit ein Fehlklick nichts verwirft.
   */
  readonly closesOnOutsideClick = input(false, { transform: booleanAttribute });

  readonly dialogClose = output<void>();

  /** Element, das vor dem Öffnen den Fokus hatte. */
  private readonly previouslyFocused = (document.activeElement as HTMLElement) ?? null;

  constructor() {
    // Falls der Browser einen Tab lange pausiert und ein Dialog-Knoten dabei
    // verschwindet, darf dessen statischer Zustand keinen spaeteren Dialog
    // beeinflussen. Vor jedem neuen Dialog deshalb verwaiste Eintraege abbauen.
    // Ein frischer Seitenzustand ohne Modalsperre darf dabei seinen eigenen
    // Overflow-Wert behalten; er wird erst danach als Ausgangszustand gemerkt.
    ModalDialogDirective.syncBackground();

    if (ModalDialogDirective.activeDialogs.length === 0) {
      ModalDialogDirective.originalOverflow = document.body.style.overflow;
    }
    ModalDialogDirective.activeDialogs.push(this);
    document.body.style.overflow = 'hidden';
    afterNextRender(() => {
      ModalDialogDirective.syncBackground();
      if (this.host.nativeElement.isConnected) this.focusFirstElement();
    });
  }

  ngOnDestroy(): void {
    const wasTopDialog = this.isTopDialog();
    const dialogs = ModalDialogDirective.activeDialogs;
    const index = dialogs.indexOf(this);
    // Ein verwaister Dialog kann beim Wieder-Sichtbarwerden bereits aus der
    // Liste entfernt worden sein. `splice(-1, 1)` wuerde dann faelschlich den
    // letzten noch echten Dialog entfernen.
    const wasRegistered = index >= 0;
    if (wasRegistered) dialogs.splice(index, 1);
    ModalDialogDirective.syncBackground(wasRegistered);
    // Fokus dorthin zurückgeben, wo er herkam – sonst springt er an den
    // Seitenanfang und der Nutzer verliert die Orientierung.
    if (wasTopDialog) this.previouslyFocused?.focus?.();
  }

  /**
   * Stellt Seitensperre und Scrollzustand aus den tatsaechlich noch im Dokument
   * vorhandenen Dialogen neu her. Damit kann ein vom Browser/Framework
   * abgehängter Dialog keine unsichtbare `inert`-Schicht zurücklassen.
   *
   * `restoreOverflowWhenEmpty` wird beim normalen Zerstoeren gesetzt: Dort
   * wurde der letzte Dialog bereits aus der Liste entfernt, die Methode muss
   * aber trotzdem wissen, dass `originalOverflow` wiederherzustellen ist.
   */
  private static syncBackground(restoreOverflowWhenEmpty = false): void {
    const hadDialogs = this.activeDialogs.length > 0;
    const hadLocks = this.backgroundLocks.size > 0;

    for (let index = this.activeDialogs.length - 1; index >= 0; index -= 1) {
      if (!this.activeDialogs[index].host.nativeElement.isConnected) {
        this.activeDialogs.splice(index, 1);
      }
    }

    for (const [element, wasInert] of this.backgroundLocks) element.inert = wasInert;
    this.backgroundLocks.clear();

    const active = this.activeDialogs.at(-1);
    if (!active) {
      // Beim allerersten Dialog gibt es noch nichts wiederherzustellen. Ohne
      // diese Unterscheidung wuerde ein bereits gesetztes `overflow: scroll`
      // vor dem Speichern durch den statischen Defaultwert ueberschrieben.
      if (restoreOverflowWhenEmpty || hadDialogs || hadLocks) {
        document.body.style.overflow = this.originalOverflow;
      }
      return;
    }

    document.body.style.overflow = 'hidden';
    let branch: HTMLElement = active.host.nativeElement;
    while (branch.parentElement) {
      for (const sibling of Array.from(branch.parentElement.children)) {
        if (!(sibling instanceof HTMLElement) || sibling === branch) continue;
        this.backgroundLocks.set(sibling, sibling.inert);
        sibling.inert = true;
      }
      branch = branch.parentElement;
      if (branch === document.body) break;
    }
  }

  private isTopDialog(): boolean {
    return ModalDialogDirective.activeDialogs.at(-1) === this;
  }

  /**
   * Browser drosseln Hintergrund-Tabs stark. Beim Zurückkehren wird der globale
   * Dialogzustand deshalb aus dem echten DOM neu aufgebaut statt einem alten
   * statischen Eintrag zu vertrauen.
   */
  protected onVisibilityChange(): void {
    ModalDialogDirective.syncBackground();
  }

  // Beim Markieren über den Rand wird der gemeinsame Vorfahr zum Klickziel.
  protected backdropPress = false;

  protected onPointerDown(event: PointerEvent): void {
    this.backdropPress = event.target === this.host.nativeElement;
  }

  protected onPointerUp(event: PointerEvent): void {
    this.backdropPress &&= event.target === this.host.nativeElement;
  }

  protected onBackdropClick(event: MouseEvent): void {
    const outside = this.backdropPress || event.detail === 0;
    this.backdropPress = false;
    if (!outside || event.target !== this.host.nativeElement) return;
    if (!this.closesOnOutsideClick() || !this.isTopDialog()) return;
    this.dialogClose.emit();
  }

  protected onEscape(event: Event): void {
    if (!this.isTopDialog()) return;
    if (!this.closesOnEscape()) return;
    event.stopPropagation();
    this.dialogClose.emit();
  }

  /** Hält den Tastaturfokus innerhalb des Dialogs. */
  protected onTab(event: Event): void {
    if (!this.isTopDialog()) return;
    const keyboardEvent = event as KeyboardEvent;
    const elements = this.focusableElements();
    if (elements.length === 0) return;

    const first = elements[0];
    const last = elements[elements.length - 1];
    const active = document.activeElement;
    const insideDialog = this.host.nativeElement.contains(active);

    if (keyboardEvent.shiftKey) {
      if (active === first || !insideDialog) {
        keyboardEvent.preventDefault();
        last.focus();
      }
    } else if (active === last || !insideDialog) {
      keyboardEvent.preventDefault();
      first.focus();
    }
  }

  private focusableElements(): HTMLElement[] {
    const selector = [
      'a[href]',
      'button:not([disabled])',
      'input:not([disabled]):not([type="hidden"])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[tabindex]',
    ]
      // Per Tab nicht erreichbare Elemente (etwa inaktive Reiter) dürfen nicht Anfang oder
      // Ende der Fokusfalle sein, sonst verlässt der Fokus den Dialog.
      .map((selector) => `${selector}:not([tabindex="-1"])`)
      .join(',');

    return Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>(selector)).filter(
      (el) => el.offsetParent !== null,
    );
  }

  private focusFirstElement(): void {
    const elements = this.focusableElements();
    // Ein ausdrücklich markiertes Element hat Vorrang, etwa „Weiter bearbeiten“,
    // das rechts neben „Entwurf verwerfen“ steht. Sonst reine Schließen-Knöpfe
    // überspringen, damit der Fokus auf dem ersten inhaltlichen Element landet –
    // meist das erste Eingabefeld.
    const target =
      elements.find((el) => el.closest('[data-initial-focus]')) ??
      elements.find(
        (el) => !/schliess|close|abbrechen/i.test(el.getAttribute('aria-label') ?? ''),
      ) ??
      elements[0];
    (target ?? this.host.nativeElement).focus?.();
  }
}
