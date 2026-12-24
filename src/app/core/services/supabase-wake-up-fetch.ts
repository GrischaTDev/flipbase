/**
 * Mobile Browser pausieren im Hintergrund die Token-Erneuerung. Nach dem Aufwecken ist der
 * Zugriffstoken oft abgelaufen und das Netz noch nicht bereit. Supabase sendet Datenanfragen dann
 * mit abgelaufenem Token (401) oder ohne Anmeldung nur mit dem öffentlichen Schlüssel. Beides sah
 * in der Oberfläche wie ein fehlendes Verwaltungsrecht aus.
 *
 * Diese Hülle wiederholt eine solche Datenanfrage genau einmal mit einer frisch bestätigten
 * Sitzung. Ohne bekannte Anmeldung oder ohne neuen Token bleibt die ursprüngliche Antwort.
 *
 * Außerdem bricht das Handy laufende Verbindungen beim Einfrieren der App ab. Reine Leseabfragen
 * werden deshalb nach einem Verbindungsabbruch kurz erneut versucht. Schreibende Anfragen nie: Ihr
 * Ergebnis ist nach einem Abbruch unbekannt.
 */
export interface WakeUpFetchOptions {
  readonly supabaseUrl: string;
  readonly anonKey: string;
  /** Ob für diesen Browser eine Anmeldung besteht, die nicht abgemeldet wurde. */
  readonly hasSignedInUser: () => boolean;
  /** Liefert einen gültigen Zugriffstoken; erneuert ihn bei Bedarf. */
  readonly freshAccessToken: () => Promise<string | null>;
  readonly fetch?: typeof fetch;
  readonly waitForNetworkMs?: number;
  readonly readRetryDelaysMs?: readonly number[];
}

const DATA_PATHS = ['/rest/v1/', '/functions/v1/', '/storage/v1/'];

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** Nur Abfragen, deren Wiederholung nichts zusätzlich auslöst. RPC-Namen folgen dem Schema. */
export function isRepeatableRead(url: string, method = 'GET'): boolean {
  const verb = method.toUpperCase();
  if (verb === 'GET' || verb === 'HEAD') return true;
  const rpc = /\/rest\/v1\/rpc\/([a-z0-9_]+)(?:\?|$)/.exec(url)?.[1];
  if (verb !== 'POST' || !rpc || /(?:^|_)mark_/.test(rpc)) return false;
  return /^(?:[a-z]+_)?(?:read|list|get)_/.test(rpc) || /_(?:read|list|summary)$/.test(rpc);
}

function pause(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function waitForNetwork(timeoutMs: number): Promise<void> {
  if (typeof navigator === 'undefined' || navigator.onLine !== false) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener('online', done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    window.addEventListener('online', done);
  });
}

export function createWakeUpFetch(options: WakeUpFetchOptions): typeof fetch {
  const base = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const origin = new URL(options.supabaseUrl).origin;
  const anonHeader = `Bearer ${options.anonKey}`;

  const retryDelays = options.readRetryDelaysMs ?? [500, 1_500];

  async function send(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = requestUrl(input);
    const repeatable =
      !(input instanceof Request) &&
      DATA_PATHS.some((path) => url.startsWith(origin + path)) &&
      isRepeatableRead(url, init?.method);
    for (let attempt = 0; ; attempt++) {
      try {
        return await base(input, init);
      } catch (error) {
        const delay = retryDelays[attempt];
        // Ohne Netz sofort melden, damit die Offline-Ansicht nicht auf Wiederholungen wartet.
        if (
          !repeatable ||
          delay === undefined ||
          init?.signal?.aborted ||
          (typeof navigator !== 'undefined' && navigator.onLine === false)
        )
          throw error;
        await pause(delay);
        if (init?.signal?.aborted) throw error;
      }
    }
  }

  return async (input, init) => {
    const response = await send(input, init);
    const url = requestUrl(input);
    // Nur echte Datenanfragen mit wiederverwendbarem Inhalt; Auth-Aufrufe nie, sonst Rekursion.
    if (
      !url.startsWith(origin) ||
      !DATA_PATHS.some((path) => url.startsWith(origin + path)) ||
      input instanceof Request ||
      (init?.body != null && typeof init.body !== 'string')
    )
      return response;
    const headers = new Headers(init?.headers);
    const sent = headers.get('Authorization');
    const expired = response.status === 401;
    const sentAnonymously = sent === anonHeader;
    if ((!expired && !sentAnonymously) || !options.hasSignedInUser()) return response;

    await waitForNetwork(options.waitForNetworkMs ?? 5_000);
    let token: string | null;
    try {
      token = await options.freshAccessToken();
    } catch {
      return response;
    }
    if (!token || `Bearer ${token}` === sent) return response;
    headers.set('Authorization', `Bearer ${token}`);
    return send(input, { ...init, headers });
  };
}
