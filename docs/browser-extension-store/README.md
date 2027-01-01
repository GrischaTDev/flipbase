# Flipbase im Chrome Web Store

Alle Angaben für den Store-Eintrag. Bilder liegen in [`images/`](images/), das Paket baut
`npm run extension:package` nach `dist/browser-extension/`.

## Paket aktualisieren

1. Version in `tools/flipbase-extension/manifest.json` und `flipbase-bridge.js` erhöhen.
2. `npm run extension:package` ausführen. Das Skript entfernt die Adressen der lokalen Entwicklung.
3. Neues ZIP im Dashboard unter „Paket“ hochladen und zur Prüfung einreichen.

Chrome verteilt die freigegebene Version danach automatisch.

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

Ein eigenes Flipbase-Testkonto anlegen. Die Zugangsdaten gehören nur in das Dashboard, nicht in
dieses Repository. Das Feld fasst höchstens 500 Zeichen.

> 1. Sign in at https://app.flipbase.de with the test account.
> 2. Sign in to your own account at https://www.vinted.de in the same browser profile.
> 3. Open https://app.flipbase.de/marketplaces/vinted/accounts?add=local, enter any name, continue.
> 4. Click "Angemeldetes Vinted-Konto prüfen", then "Dieses Konto freigeben" and approve the window.
> 5. Click "Jetzt synchronisieren": your profile and listings appear.
>
> The extension only acts on the user's own accounts.
