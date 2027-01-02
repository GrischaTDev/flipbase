# Flipbase im Chrome Web Store

Alle Angaben für den Store-Eintrag. Bilder liegen in [`images/`](images/), das Paket baut
`npm run extension:package` nach `dist/browser-extension/`.

## Paket aktualisieren

1. Bei Änderungen am Paket die Version in `tools/flipbase-extension/manifest.json` und
   `flipbase-bridge.js` erhöhen. Der PR prüft die Versionsnummer und die Übereinstimmung.
2. Nach dem Merge in `master` und erfolgreichen Pflichtprüfungen testet GitHub die Erweiterung
   und baut das ZIP ohne lokale Entwicklungsadressen. Der getrennte Auftrag „Chrome Web Store“
   vergleicht die Version mit Google und reicht nur neuere Pakete zur normalen Prüfung ein.
3. Google veröffentlicht nach Freigabe. [Chrome aktualisiert Store-Installationen](https://developer.chrome.com/docs/extensions/develop/concepts/extensions-update-lifecycle)
   im Leerlauf oder beim Neustart. Wer die Erweiterung entpackt geladen hat, muss einmal auf die
   Store-Installation wechseln.

Die erste Einreichung erfolgt im Dashboard. Eine laufende Prüfung derselben Version bleibt
unverändert. Bei einer anderen offenen Prüfung, einer Ablehnung oder einer Warnung hält der
Auftrag an. Den Status im Dashboard klären. Bei unverändertem `master` den fehlgeschlagenen
Auftrag erneut starten, sonst den bestehenden manuellen CI-Wiederanlauf für den aktuellen
Hauptzweig verwenden. Keine parallelen Änderungen am Store-Entwurf während eines Uploads.

Die [Store-API](https://developer.chrome.com/docs/webstore/using-api) verwendet ein
[verknüpftes Dienstkonto](https://developer.chrome.com/docs/webstore/service-accounts).
Die GitHub-Variablen `CHROME_STORE_PROVIDER`, `CHROME_STORE_SERVICE_ACCOUNT` und
`CHROME_STORE_PUBLISHER_ID` enthalten die Zuordnung. Google erlaubt die Anmeldung per
Workload Identity Federation nur für dieses Repository, `master`, GitHub-Runner und den Aufruf
von `chrome-store-release.yml` aus `ci.yml` bei Push oder manuellem Wiederanlauf. Beim Umbenennen
auch die Bedingung in Google Cloud prüfen. Nur der Veröffentlichungsauftrag erhält ein
kurzlebiges Token. Zugangsschlüssel und Testkonten sind dafür unnötig.

## Konto

| Feld         | Angabe                                             |
| ------------ | -------------------------------------------------- |
| Händlerkonto | Ja, Flipbase wird gewerblich angeboten             |
| Publisher    | Flipbase                                           |
| Kontakt      | `hello@flipbase.de`                                |
| Anschrift    | wie im [Impressum](https://flipbase.de/impressum/) |

## Store-Eintrag

- **Name:** Flipbase (aus dem Paket)
- **Kategorie:** Workflow und Planung
- **Sprache:** Deutsch
- **Website:** `https://flipbase.de`
- **Support:** `https://flipbase.de/impressum/`

**Beschreibung:**

> Flipbase verbindet Deine eigenen Vinted- und Kleinanzeigen-Konten mit Deinem Flipbase-Konto.
> Du verwaltest Inserate, Nachrichten und Angebote an einem Ort.
> Die Erweiterung unterstützt derzeit nur vinted.de und kleinanzeigen.de.
>
> Das kannst Du mit der Erweiterung:
> • Vinted-Profil und eigene Inserate in Flipbase übernehmen
> • Vinted-Nachrichten in Flipbase lesen und beantworten, wenn Du es freigibst
> • Interessenten und Angebote nach Deinen eigenen Regeln beantworten
> • eigene Kleinanzeigen-Inserate abgleichen, vorbereiten und neu einstellen
>
> So funktioniert es:
>
> 1. Installiere die Erweiterung.
> 2. Melde Dich bei Flipbase und im selben Browserprofil bei Deinem Marktplatz an.
> 3. Wähle in Flipbase „Konto hinzufügen“ und bestätige die Verbindung.
>
> Dein Marktplatz-Passwort und Deine Sitzungscookies bleiben in Deinem Browser. Du kannst die
> Verbindung jederzeit in Flipbase trennen.
>
> Du brauchst ein Flipbase-Konto. Marktplätze können externe Werkzeuge einschränken. Beachte die
> Regeln des jeweiligen Anbieters.
>
> Flipbase ist ein unabhängiges Angebot und steht in keiner Verbindung zu Vinted oder
> Kleinanzeigen.

## Datenschutz

**Alleiniger Zweck:**

> Die Erweiterung verbindet die eigenen Marktplatzkonten des Nutzers mit seinem Flipbase-Konto,
> damit er seine Inserate, Nachrichten und Angebote dort verwalten kann.

**Begründungen der Berechtigungen:**

| Berechtigung       | Begründung                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`          | Speichert die vom Nutzer bestätigte Verbindung zu seinem Flipbase-Konto und den Stand laufender Aufträge im Browser.                                                                                                                                                                                                                                                       |
| `alarms`           | Startet den regelmäßigen Abgleich der verbundenen Konten, solange der Browser läuft.                                                                                                                                                                                                                                                                                       |
| `tabGroups`        | Fasst die Arbeitstabs der Erweiterung in einer erkennbaren Gruppe zusammen, damit sie die Tabs des Nutzers nicht stören.                                                                                                                                                                                                                                                   |
| Hostberechtigungen | `www.vinted.de` und `kleinanzeigen.de`: eigene Inserate, Nachrichten und Angebote des angemeldeten Nutzers lesen und die von ihm beauftragten Aktionen ausführen. `api.flipbase.de`: diese Daten mit seinem Flipbase-Konto abgleichen. `img.kleinanzeigen.de`, `img.classistatic.de`, `i.ebayimg.com`: Fotos eigener Kleinanzeigen-Inserate beim Neueinstellen übernehmen. |

- **Remote-Code:** Nein. Der gesamte Code liegt im Paket.
- **Erhobene Daten:** personenidentifizierbare Informationen, persönliche Kommunikation, Websitecontent, Ort (Ort im Vinted-Profil, Postleitzahl der Anzeige), Finanzdaten und Zahlungsinformationen (Preise und Kaufstatus aus Chats). Alle anderen Felder bleiben leer.
- **Alle drei Zusicherungen** zur Datennutzung bestätigen.
- **Datenschutzerklärung:** `https://flipbase.de/datenschutz/`

## Vertrieb

- **Sichtbarkeit:** Öffentlich
- **Regionen:** Deutschland. Die Erweiterung unterstützt nur `vinted.de` und `kleinanzeigen.de`.

## Testanleitung für die Prüfer

[Testanweisungen sind optional](https://developer.chrome.com/docs/webstore/cws-dashboard-test-instructions).
Nutzername und Passwort bleiben leer. Die Installation lässt sich ohne Anmeldung prüfen.
Im Dashboard stehen für Version 1.14.28 folgende Hinweise (höchstens 500 Zeichen).

> Install Flipbase and reload https://flipbase.de. Without signing in, check the html element in Chrome DevTools > Elements for data-flipbase-extension-installed="true". Full sync requires your own Flipbase and www.vinted.de accounts in the same Chrome profile. Sign in to both. Open https://app.flipbase.de/marketplaces/vinted/accounts?add=local, enter a name, continue, check the Vinted account, approve in the extension and click "Jetzt synchronisieren" to import your listings.

Bei Änderungen an der Kontoeinrichtung die Hinweise im Dashboard an den ausgelieferten
Ablauf anpassen. Für die vollständige Prüfung mit eigenen Konten gelten diese Schritte.

> 1. Sign in at https://app.flipbase.de with your own Flipbase account.
> 2. Sign in to your own account at https://www.vinted.de in the same browser profile.
> 3. Open https://app.flipbase.de/marketplaces/vinted/accounts?add=local, enter any name, continue.
> 4. Click "Angemeldetes Vinted-Konto prüfen", then "Dieses Konto freigeben" and approve the window.
> 5. Click "Jetzt synchronisieren": your profile and listings appear.
>
> The extension only acts on the user's own accounts.
