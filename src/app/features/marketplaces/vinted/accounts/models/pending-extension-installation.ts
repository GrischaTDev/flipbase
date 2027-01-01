const storageKey = 'flipbase.vinted-extension-installation';

/** Begonnene Installation. Flipbase muss danach einmal neu laden, damit Chrome die Erweiterung einbindet. */
export interface PendingExtensionInstallation {
  /** Nutzer und Arbeitsbereich, damit ein Wechsel keine fremde Einrichtung fortsetzt. */
  readonly context: string;
  /** Name des neuen Kontos; `null` bei einem vorhandenen Konto. */
  readonly accountName: string | null;
}

export function savePendingExtensionInstallation(pending: PendingExtensionInstallation): void {
  sessionStorage.setItem(storageKey, JSON.stringify(pending));
}

export function readPendingExtensionInstallation(
  context: string,
): PendingExtensionInstallation | null {
  try {
    const pending = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') as unknown;
    if (!pending || typeof pending !== 'object') return null;
    const { context: savedContext, accountName } = pending as Record<string, unknown>;
    return savedContext === context && (accountName === null || typeof accountName === 'string')
      ? { context, accountName }
      : null;
  } catch {
    return null;
  }
}

export function clearPendingExtensionInstallation(): void {
  sessionStorage.removeItem(storageKey);
}
