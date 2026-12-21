export class VintedEditUnconfirmedError extends Error {
  constructor(subject: 'Artikel' | 'Profil' = 'Artikel') {
    super(
      `Vinted hat die Änderung nicht eindeutig bestätigt. Prüfe ${subject === 'Profil' ? 'Dein Profil' : 'den Artikel'} bei Vinted, bevor Du erneut speicherst.`,
    );
  }
}

/** Das Inserat wurde bei Vinted geändert, nachdem Flipbase es gelesen hat; nichts wurde gespeichert. */
export class VintedListingChangedError extends Error {
  constructor() {
    super(
      'Das Inserat wurde inzwischen bei Vinted geändert. Es wurde nichts gespeichert. Lade den aktuellen Stand und trage Deine Änderungen erneut ein.',
    );
  }
}

/** Die Aktion brach ab, bevor bei Vinted gespeichert wurde; dort ist nichts geändert. */
export class VintedListingNotSavedError extends Error {
  constructor() {
    super(
      'Die Änderung wurde nicht gespeichert – bei Vinted ist alles unverändert. Versuch es bitte noch einmal.',
    );
  }
}

/** Der Cloud-Browser des Kontos ist gerade belegt, etwa durch die Synchronisierung. */
export class MarketplaceCloudAccountBusyError extends Error {
  constructor() {
    super('Das Cloud-Konto wird gerade verwendet. Versuche die Aktualisierung gleich erneut.');
    this.name = 'MarketplaceCloudAccountBusyError';
  }
}

/** Für das Konto läuft bereits eine Browseraktion; die Änderung wurde gar nicht begonnen. */
export class VintedAccountBusyError extends Error {
  constructor() {
    super(
      'Für dieses Konto läuft gerade eine andere Aktion, zum Beispiel die Synchronisierung. Es wurde nichts gespeichert. Versuch es gleich noch einmal.',
    );
  }
}

export class VintedListingRelistingLockedError extends Error {
  constructor() {
    super('Dieses Inserat wird gerade relistet. Warte, bis der Auftrag abgeschlossen ist.');
  }
}

export class VintedListingPriceChangedError extends VintedListingChangedError {
  constructor(readonly priceCents: number) {
    super();
    this.message =
      'Bei Vinted beträgt der Preis inzwischen ' +
      (priceCents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' }) +
      '. Prüfe Deinen neuen Preis und speichere erneut.';
  }
}

export class VintedProfileConflictError extends Error {
  constructor(
    message = 'Dein Profiltext hat sich bei Vinted geändert. Lade die Kontodaten neu, bevor Du speicherst.',
  ) {
    super(message);
  }
}

export class BrowserTestSessionEndedError extends Error {
  constructor() {
    super('Browsersitzung wurde beendet');
  }
}

export class BrowserTestInputDeniedError extends Error {
  constructor() {
    super(
      'Eingaben im Browserfenster sind gerade gesperrt. Falls Du bereits bei Vinted angemeldet bist, klicke unten auf „Anmeldung prüfen & verbinden“.',
    );
  }
}

export class BrowserPresenceUnavailableError extends Error {
  constructor() {
    super('Die Anmeldung kann nicht wiederaufgenommen werden. Öffne den Dialog erneut.');
  }
}

export class CloudSetupPresenceRequiredError extends Error {
  constructor() {
    super('Die Cloud-Verbindung ist unterbrochen. Öffne die Anmeldung erneut.');
  }
}

export class BrowserTestSessionBusyError extends Error {
  constructor() {
    super(
      'Der Browser ist gerade durch eine andere Aktion belegt oder wird beendet. Versuche es gleich erneut.',
    );
  }
}

export class CloudNetworkUnavailableError extends Error {
  constructor() {
    super(
      'Die Cloud-Verbindung dieses Kontos ist nicht verfügbar. Bitte wende dich an den Support.',
    );
  }
}

export class GoLoginApiLimitError extends Error {
  constructor() {
    super(
      'GoLogin meldet: Das kostenlose API-Anfragelimit dieses Schlüssels ist erreicht. Prüfe im GoLogin-Bereich „API & MCP“, welche API-Nutzung Dein Testzugang erlaubt. Die Vinted-Anmeldung wurde nicht gestartet.',
    );
  }
}

export class GoLoginProfileLimitError extends Error {
  constructor() {
    super(
      'Die maximale Zahl Deiner GoLogin-Profile ist erreicht. Lösche zuerst ein nicht mehr benötigtes Konto oder prüfe Dein Profilkontingent bei GoLogin. Die Vinted-Anmeldung wurde nicht gestartet.',
    );
  }
}

export class VintedLoginRejectedError extends Error {
  constructor() {
    super(
      'Vinted hat die Zugangsdaten abgelehnt. Prüfe Mitgliedsname oder E-Mail und Passwort und melde Dich erneut an.',
    );
  }
}

export class VintedLoginPendingError extends Error {
  constructor() {
    super('Vinted zeigt weiterhin das Anmeldeformular.');
  }
}

export class VintedVerificationRequiredError extends Error {
  constructor() {
    super('Vinted verlangt einen Bestätigungscode.');
  }
}

export class VintedInteractionRequiredError extends Error {
  constructor() {
    super('Vinted verlangt eine manuelle Mensch-Prüfung.');
  }
}

export class MarketplaceConnectionRemovalError extends Error {
  constructor() {
    super(
      'Das Konto konnte noch nicht vollständig gelöscht werden. Eine laufende Sitzung wird beendet oder das Browserprofil muss geprüft werden. Versuche es erneut.',
    );
  }
}

export class MarketplaceWorkerOutdatedError extends Error {
  constructor() {
    super('Der Browserdienst muss aktualisiert werden. Bitte versuche es danach erneut.');
  }
}

export class MarketplaceImportError extends Error {
  constructor(stage?: string) {
    if (stage === 'identity') {
      super(
        'Vinted bestätigt Deine Anmeldung nicht mehr. Öffne die Vinted-Anmeldung und melde Dich für dieses Konto erneut an.',
      );
      return;
    }
    const stageNames = new Map([
      ['navigation', 'beim Öffnen von Vinted'],
      ['profile', 'beim Lesen des Profils'],
      ['publications', 'beim Lesen der Inserate'],
      ['conversations', 'beim Lesen der Gesprächsliste'],
      ['messages', 'beim Lesen eines Gesprächsverlaufs'],
      ['transaction', 'beim Lesen einer Bestellung'],
      ['parse', 'beim Verarbeiten der Vinted-Daten'],
      ['browser', 'beim Start des Browsers'],
      ['sales', 'beim Abgleich der Verkäufe'],
      ['persist', 'beim Speichern der Kontodaten'],
      ['cleanup', 'beim Beenden des Browsers'],
      ['access', 'bei der erneuten Rechteprüfung'],
      ['interrupted', 'durch eine Unterbrechung des Browserdienstes'],
    ]);
    const detail = stage ? stageNames.get(stage) : undefined;
    super(
      detail
        ? `Die Aktualisierung ist ${detail} fehlgeschlagen. Bitte versuche es später erneut.`
        : 'Die Vinted-Daten konnten nicht vollständig aktualisiert werden. Prüfe die Verbindung und versuche es später erneut.',
    );
  }
}
