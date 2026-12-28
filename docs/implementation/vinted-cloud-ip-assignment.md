# Vinted-Cloud: feste IP je Konto und Wechsel in die Cloud

Jedes Cloud-Konto bekommt eine eigene deutsche Dedicated-ISP-IP von IPRoyal. Kauf, Verlängerung und offene
Bestellungen stehen unter [IPRoyal-Cloud-IP](iproyal-cloud-ip-purchase.md).

## Bestand

- Frei ist eine IP nur, wenn sie aktiv, geprüft, nicht abgelaufen, nicht gesperrt und niemandem zugeordnet ist.
- Vor jeder Vergabe liest der Dienst die Bestellungen vollständig ein. Scheitert das, wird nichts reserviert.
- Die Zuordnung in Flipbase ist maßgeblich. Das IPRoyal-Konto darf nur für Flipbase genutzt werden, fremde
  Nutzung meldet die Schnittstelle nicht.
- IPRoyal nennt die Ablaufuhrzeit ohne Zeitzone. Flipbase nutzt eine IP deshalb nur bis 00:00 UTC am Tag vor dem
  Ablauftag.
- Zugangsdaten und API-Schlüssel bleiben in der privaten Serverkonfiguration. Geänderte Zugangsdaten einer
  eingetragenen IP stoppen den Abgleich, laufende Konten werden nicht umgeschrieben.

## Einrichtung

- Wiederholte Anfragen verwenden dieselbe Reservierung. Zwei Konten erhalten nie dieselbe IP.
- Fest zugeordnet wird die IP erst nach bestätigter Anmeldung.
- Direkt nach einem Kauf kann die IP noch fehlen oder nicht antworten. Die Einrichtung meldet dann
  `purchase_pending`, und die App fragt erneut nach, ohne noch einmal zu kaufen.
- Ein technischer Fehler wird nie als „keine freie IP“ angezeigt.

## Lokales Konto in die Cloud wechseln

1. Der Nutzer meldet sich in einem getrennten Serverprofil an. Cookies und Schlüssel der Erweiterung werden
   nicht kopiert.
2. Der Dienst prüft, ob es dasselbe Vinted-Konto ist. Ein anderes Konto verhindert den Abschluss.
3. Laufende Aktionen und ungeklärte Aufträge sperren den Wechsel (`cloud_switch_blocked`). Eine Nachricht, die
   gerade verschickt wird, sperrt höchstens 90 Sekunden. Alte unklare Nachrichten sperren nicht.
4. Der Abschluss ordnet die IP zu, stellt das Konto auf Cloud um und widerruft den Zugriff der Erweiterung in
   einem Schritt. Verbindung und gespeicherte Daten bleiben gleich.

Bis zum Abschluss arbeitet nur die Erweiterung, danach nur die Cloud.

## Abbruch und Betrieb

- Ein abgebrochener Wechsel lässt das lokale Konto unverändert.
- Eine IP wird erst wieder frei, wenn der Browser beendet und das Profil bereinigt ist. Ein Zeitablauf allein
  genügt nicht.
- Fehlt die IP, ist sie abgelaufen oder nicht erreichbar, pausiert das Konto mit einem Fehler. Es gibt keinen
  Ersatz über die Serveradresse oder eine andere IP.
