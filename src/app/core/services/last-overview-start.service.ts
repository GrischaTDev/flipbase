import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  type ActivatedRouteSnapshot,
  type GuardResult,
  NavigationEnd,
  Router,
  type UrlTree,
} from '@angular/router';
import { ToastService } from '../../shared/components/toast/toast.service';
import {
  type LastOverview,
  isCheckRequiredFirst,
  readLastOverview,
  requireCheckFirst,
} from '../utils/last-overview-storage';
import { clearDeviceViews } from '../utils/clear-device-views';
import { loadRouteCode } from '../utils/load-route-code';
import { AuthService } from './auth.service';
import { PwaUpdateService } from './pwa-update.service';
import { SupabaseService } from './supabase.service';

/** Gleiche Fristen wie der Startbildschirm in public/app-startup.js. */
const SLOW_CHECK = 10_000;
const FAILED_CHECK = 30_000;
/** Vorsprung einer Prüfung, die fast gleichzeitig mit dem Code der Seite fertig ist. */
const CHECK_HEAD_START = 50;

/**
 * Öffnet die Übersicht beim App-Start mit dem letzten Stand dieses Geräts, während die
 * Zugangsprüfungen noch laufen. Bis alle bestätigt sind, bleibt die Seite gesperrt.
 * Lehnt eine ab, verschwinden die Werte.
 */
@Injectable({ providedIn: 'root' })
export class LastOverviewStartService {
  private readonly auth = inject(AuthService);
  private readonly supabase = inject(SupabaseService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly updates = inject(PwaUpdateService);
  private readonly opened = signal<LastOverview | null>(null);
  private readonly state = signal<'closed' | 'checking' | 'confirmed' | 'rejected'>('closed');
  private decided = false;
  private rendered = false;
  private openChecks = 0;
  private pageLoaded: Promise<void> | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];

  /**
   * Die Seite ist sichtbar, aber der Zugang noch nicht bestätigt oder die Updateprüfung des
   * Starts noch offen. Sie darf die App neu laden und würde Eingaben verwerfen.
   */
  readonly locked = computed(() =>
    this.state() === 'confirmed' ? this.updates.startupPending() : this.state() !== 'closed',
  );
  readonly checking = computed(() => this.state() === 'checking');
  /** Der Zugang ist noch nicht bestätigt oder wurde gerade abgelehnt. */
  readonly unconfirmed = computed(() => this.checking() || this.state() === 'rejected');
  /** Bleibt nach der Bestätigung bekannt, bis Menü und Marktplätze ihre eigenen Werte haben. */
  readonly overview = computed(() => {
    const opened = this.opened();
    if (this.state() === 'checking') return opened;
    return this.state() === 'confirmed' && this.auth.currentUser()?.id === opened?.userId
      ? opened
      : null;
  });

  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (!(event instanceof NavigationEnd)) return;
      this.rendered = true;
      // Rechtzeitig fertige Prüfungen haben die Seite schon bestätigt geöffnet.
      if (event.id === 1 && this.state() === 'closed' && this.opened()) this.state.set('confirmed');
      this.confirmWhenComplete();
    });
    inject(DestroyRef).onDestroy(() => this.stopTimers());
  }

  /** Gilt nur für den ersten Seitenaufruf nach dem Start der App. */
  canOpenBeforeCheck(url: string): boolean {
    if (this.router.currentNavigation()?.id !== 1) return false;
    if (!this.decided) {
      this.decided = true;
      this.opened.set(this.findOverview(url));
    }
    return !!this.opened() && (this.state() === 'closed' || this.checking());
  }

  /**
   * Ist die Prüfung fertig, sobald der Code der Seite geladen ist, gilt sie wie sonst. Erst
   * danach öffnet der gespeicherte Stand. Sonst würde die Seite kurz hintereinander zweimal
   * aufgebaut und bremste auf dem Handy ihre eigenen Abfragen.
   */
  async openUnlessChecked(
    check: Promise<GuardResult>,
    route: ActivatedRouteSnapshot,
  ): Promise<GuardResult> {
    this.pageLoaded ??= loadRouteCode(route).then(
      () => new Promise((resolve) => setTimeout(resolve, CHECK_HEAD_START)),
    );
    const result = await Promise.race([check, this.pageLoaded.then(() => null)]);
    if (result !== null) {
      if (typeof result !== 'boolean') clearDeviceViews();
      return result;
    }
    if (this.state() === 'closed') this.open();
    void this.follow(check);
    return true;
  }

  /** Nimmt das Ergebnis einer Zugangsprüfung entgegen, auf die die Anzeige nicht wartet. */
  private async follow(check: Promise<GuardResult>): Promise<void> {
    this.openChecks++;
    let result: GuardResult;
    try {
      result = await check;
    } catch {
      result = false;
    }
    this.openChecks--;
    if (!this.checking()) return;
    if (result === true) this.confirmWhenComplete();
    else if (result === false) this.startAgain();
    else this.leave(result as UrlTree);
  }

  private findOverview(url: string): LastOverview | null {
    if (url !== '/dashboard' || !navigator.onLine || isCheckRequiredFirst()) return null;
    const userId = this.supabase.storedUserId();
    return userId ? readLastOverview(userId) : null;
  }

  private open(): void {
    this.state.set('checking');
    this.timers = [
      setTimeout(
        () =>
          this.toast.info(
            'Der Start dauert länger',
            'Bitte prüfe deine Verbindung. Du siehst solange den letzten Stand.',
          ),
        SLOW_CHECK,
      ),
      setTimeout(() => this.startAgain(), FAILED_CHECK),
    ];
  }

  private confirmWhenComplete(): void {
    if (!this.checking() || !this.rendered || this.openChecks) return;
    this.stopTimers();
    this.state.set('confirmed');
  }

  /** Abmeldung, abgelaufener Zugang oder eine Rolle ohne Übersicht. */
  private leave(target: UrlTree): void {
    this.reject();
    clearDeviceViews();
    void this.router.navigateByUrl(target).finally(() => this.state.set('closed'));
  }

  /** Ohne Antwort startet die App neu und wartet wie sonst auf die Prüfung. */
  private startAgain(): void {
    if (!this.checking()) return;
    this.reject();
    if (requireCheckFirst()) window.location.reload();
  }

  private reject(): void {
    this.stopTimers();
    this.state.set('rejected');
  }

  private stopTimers(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
  }
}
