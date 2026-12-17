# Pushversand

Der Dienst verarbeitet dauerhafte SQL-Aufträge alle 5 Sekunden, maximal vier pro Batch und vier parallel. Vor jedem Versand prüft SQL erneut die Gerätebindung, die Sitzung, das Flipbase-Konto und die Kategorie. Schema 472 ergänzt die Rechteprüfung für Nachrichten, Bestellungen und Kontoprobleme. Eigentests werden ebenfalls wirklich eingereiht. Anbieterannahme bestätigt keine Anzeige am Gerät.

`web-push` ist exakt auf 3.6.7 gepinnt, einschließlich npm-Integritätslock. Geprüfte Primärquellen: [Versionscode](https://github.com/web-push-libs/web-push/blob/v3.6.7/src/web-push-lib.js) und [Bibliotheksvertrag](https://github.com/web-push-libs/web-push/tree/v3.6.7). Die Bibliothek erzeugt Verschlüsselung und VAPID-Header. Der HTTPS-Transport prüft alle DNS-Adressen, bindet die konkret geprüfte Adresse und folgt keinen Redirects. 404/410 stoppen den Versand an die abgelaufene Adresse. 401/403 bleiben Konfigurationsfehler.

Bei einem vom Browser gemeldeten Adresswechsel kann der Service Worker auch bei geschlossener App die Adresse der bestehenden Gerätebindung erneuern. Die Kategorien bleiben für das zugehörige Flipbase-Konto erhalten. Während der Unterbrechung eingereihte Ereignisse können bis zu ihrem Ablauf nachgeliefert werden. Abmeldung und bewusste Deaktivierung beenden die Bindung endgültig. Vor Einführung der Erneuerung bereits widerrufene Bindungen erfordern eine einmalige Aktivierung am Gerät.

Nach 60 Sekunden kann eine Lease erneut übernommen werden. Alle Quittungen vergleichen Auftrag, Generation und Claimtoken. Es gibt maximal 5 Versuche inklusive Erstversuch, Rückstände von 30 Sekunden / 2 Minuten / 10 Minuten / 30 Minuten, Retry-After und 24 Stunden Ereignisablauf. Ein Crash nach Anbieterannahme kann einen zweiten Netzversand verursachen; `eventId` bleibt gleich und dient dem Service Worker als stabiler Notificationtag.

## Release und Erstinstallation

Einmalig `/opt/flipbase-push/push.env` nach `deploy/push.env.example` mit Eigentümer root:root und Modus 0600 vorbereiten. Privater VAPID-Key und Service Role gehören nur auf den Server. Supabase-Hauptcompose, deren `.env` und der Release-v1-Migrationsbootstrap müssen bereits vorhanden sein. Fehlende Vorbereitung stoppt den Rollout.

CI prüft Paket, Deno-Functions, echten Workercontainer und isolierten Edge Runtime/Gateway. Erst nach den Pflichtprüfungen werden Web- und Pushimage veröffentlicht. Der Deploybefehl akzeptiert `release-v1 <app-sha256> push <push-sha256>` und optional den Sniperdigest. Das Functionpaket im Appimage und das Pushimage müssen denselben Commit tragen.

Reihenfolge: Backup/Migrationen, versioniertes Functionpaket, isolierte push-functions und gedrosselter Pushgateway, Worker mit geschützter Betriebsfreigabe, kompatible App und Caddy, Health/Commit/Abbildvergleich. Vorhandene Functions/main bleiben erhalten. Die Push-URLbereiche gehen ausschließlich an den Gateway; Functions und Gateway erhalten keinen neuen Hostport. Der Workerhealthport ist an 127.0.0.1:4177 gebunden.

Der Gateway erlaubt maximal 120 Anfragen/Minute insgesamt und 10/Minute je IP, maximal 512 Byte Widerrufsbody und 4096 Byte Settingsbody. Caddy ersetzt den IP-Header. Das begrenzt auch unbekannte Generationen vor SQL. Generationstombstones werden niemals durch die Bindungsbereinigung nach 30 Tagen entfernt.

## Pilot, breite Freigabe und Rücknahme

Releases bewahren die ausdrückliche Freigabe in `push.env`. Fehlende Freigabeflags bedeuten `WEB_PUSH_ENABLED=false` und `WEB_PUSH_ALLOW_ALL=false`; eine fehlende Datei, ein Symlink oder andere Eigentümer/Rechte als root:root/0600 stoppen den Rollout. Beide Dienste lesen dieselbe Datei über Compose, ohne sie als Shellcode auszuführen. Eine temporäre Push-Defaultdatei verhindert, dass alte Pushwerte aus der Supabase-`.env` fehlende Werte ergänzen. VAPID-Schlüssel und Schlüsselkennung bleiben über Releases erhalten; bereits vorhandene Schlüssel nicht neu erzeugen.

Für den Pilotbetrieb mit `sudoedit /opt/flipbase-push/push.env` ausschließlich die verifizierte Konto-UUID in `WEB_PUSH_PILOT_USER_IDS` eintragen, `WEB_PUSH_PILOT_DEVICE_IDS` leer lassen und `WEB_PUSH_ENABLED=true`, `WEB_PUSH_ALLOW_ALL=false` speichern. Der Workerstart allein aktiviert keinen Pilot. Die Referenzen stehen nach Erfolg in `/opt/flipbase-push/current-release`: Appdigest, Pushdigest, Functioncommit. Referenzen laden und beide Dienste neu erzeugen:

```sh
export PUSH_ENV_FILE=/opt/flipbase-push/push.env
export FLIPBASE_PUSH_IMAGE="$(sed -n '2p' /opt/flipbase-push/current-release)"
export FLIPBASE_PUSH_COMMIT="$(sed -n '3p' /opt/flipbase-push/current-release)"
export PUSH_FUNCTIONS_DIRECTORY="/opt/flipbase-push/releases/$FLIPBASE_PUSH_COMMIT"
export PUSH_DEFAULTS_ENV_FILE="$(mktemp)"
trap 'rm -f -- "$PUSH_DEFAULTS_ENV_FILE"' EXIT
cat > "$PUSH_DEFAULTS_ENV_FILE" <<'PUSH_DEFAULTS'
WEB_PUSH_ENABLED=false
WEB_PUSH_ALLOW_ALL=false
WEB_PUSH_PILOT_USER_IDS=
WEB_PUSH_PILOT_DEVICE_IDS=
WEB_PUSH_VAPID_PUBLIC_KEY=
WEB_PUSH_VAPID_KEY_ID=
WEB_PUSH_ALLOWED_ORIGINS=https://app.flipbase.de
PUSH_DEFAULTS
cd /opt/supabase
docker compose --env-file .env --env-file "$PUSH_DEFAULTS_ENV_FILE" --env-file "$PUSH_ENV_FILE" -f docker-compose.yml -f /opt/flipbase-push/docker-compose.push-functions.yml up -d --no-deps --pull never push-functions push-gateway
docker compose --env-file "$PUSH_ENV_FILE" -f /opt/flipbase-push/docker-compose.push.yml up -d --pull never push-worker
```

Andere Konten bleiben bis zur noch offenen echten Geräteabnahme ausgeschlossen: Android und iPad-Home-App offen/geschlossen/gesperrt sowie Windows Chrome und Edge ohne App-Installation mit offenem/minimiertem/geschlossenem Tab prüfen; vollständig beendeten Browser separat prüfen. OS-Banner, Benachrichtigungszentrale und Klickziel nachweisen; OS-Freigabe und „Nicht stören“ prüfst Du selbst, ohne automatische Systemänderung. Erst danach kann `WEB_PUSH_ALLOW_ALL=true` ausdrücklich in der geschützten Datei freigegeben und mit denselben Befehlen übernommen werden. Browserfixtures oder Anbieterannahme belegen keinen Empfang.

Für den dauerhaften Kill-Switch zuerst `WEB_PUSH_ENABLED=false` und `WEB_PUSH_ALLOW_ALL=false` in der geschützten Datei speichern. Mit den oben geladenen Referenzen beide Dienste sofort ausschalten:

```sh
cd /opt/supabase
WEB_PUSH_ENABLED=false WEB_PUSH_ALLOW_ALL=false docker compose --env-file .env --env-file "$PUSH_DEFAULTS_ENV_FILE" --env-file "$PUSH_ENV_FILE" -f docker-compose.yml -f /opt/flipbase-push/docker-compose.push-functions.yml up -d --no-deps --pull never push-functions push-gateway
WEB_PUSH_ENABLED=false WEB_PUSH_ALLOW_ALL=false docker compose --env-file "$PUSH_ENV_FILE" -f /opt/flipbase-push/docker-compose.push.yml up -d --pull never push-worker
```

Das stoppt neue Claims; bereits laufende Sends können abschließen. Reine Shellüberschreibungen gelten nur für diesen Aufruf; der gespeicherte Kill-Switch bleibt bei späteren Releases bestehen. Derselbe Releaseaufruf mit bekannten kompatiblen App-/Pushdigests setzt auch das zugehörige Functionpaket zurück. Keine Tabellen, Bindungen oder Tombstones löschen. Ein Rückfall vor dieses Pushpaket erfordert zuerst ausgeschalteten Versand; die neuen Tabellen bleiben bestehen.

`GET /healthz` zeigt Commit, Freigabeumfang und dauerhafte Zähler waiting/accepted/retry/expired/configuration_error. Konfigurationsfehler werden über dieses Feld und kontrollierte interne ID-Logs sichtbar. SQL-Bereinigung läuft stündlich in 1000er-Batches, auch bei ausgeschaltetem Versand, sofern Backendkonfiguration vorhanden ist: Historie 7 Tage, Ereignisse 30 Tage, deaktivierte Bindungen 30 Tage; Tombstones dauerhaft.

Lokale Prüfung: `npm ci`, `npm run typecheck`, `npm test`, `npm run build` im Paket; Imagesmoke über `scripts/smoke-image.mjs`, Functionssmoke über `scripts/smoke-functions.mjs`. Diese Containerprüfungen belegen keine echte Android-/iOS-Zustellung.

Der interne eBay-Abgleich arbeitet für berechtigte verbundene Konten unabhängig von Pushgeräten, Versandfreigabe und Pilotlisten. Diese Einstellungen steuern weiterhin ausschließlich den Pushversand. `EBAY_CACHE_ENABLED=false` stoppt den eBay-Abrufdienst gesondert. Derselbe verschlüsselte OAuth-Bestand wird im Functions-Dienst verarbeitet; dafür die bestehenden EBAY-Serverwerte in push.env übernehmen. Der Versanddienst besitzt keine OAuth-Tokens. Ein eigenes internes Docker-Netz verbindet Worker und Functions; der Gateway gibt den Observer nicht frei.

Bestellungen werden zunächst mit einer stillen 90-Tage-Basis geladen und danach alle fünf Minuten anhand von `lastmodifieddate` aktualisiert. Die aktuelle offizielle Fulfillment-Spezifikation erlaubt Bestellungen bis zu zwei Jahre rückwirkend; dauerhaft gespeicherte Quellen bleiben auch darüber hinaus erhalten. Fenster und Seitenfortschritt werden gespeichert, mit zehn Minuten Überlappung und maximal fünf Seiten je Aufruf. Fehler bestätigen keine Abschlussmarke. Nach einem Tag werden abgebrochene Fenster ab Beginn neu gelesen. Aktive Inserate werden stündlich vollständig abgeglichen; erst ein vollständiger eindeutiger Durchlauf beendet fehlende Inserate. Die Anbietergrenze von 25.000 Inseraten wird als unvollständig abgewiesen. Cachefehler lassen gespeicherte Daten lesbar. Gebühren stammen nur aus `totalMarketplaceFee`; unbekannte Werte bleiben leer. Bilder werden anhand der Inseratkennung aus der Lesekopie ergänzt, ohne Einzelabruf je Tabellenzeile.

Eine nach der Erstbasis neu belegte Zahlung erzeugt einen persönlichen Glockeneintrag. Vollständig mit Bestand verknüpfte Bestellungen erhalten einen dauerhaften Verkaufsentwurf mit sofortiger eigener Mengenreservierung. Historische Bestellungen bleiben zunächst ohne automatische Reservierung; Du gleichst sie mit vorhandenen Verkäufen ab oder bereitest sie ausdrücklich vor. Umsatz, Gewinn und endgültiger Bestandsabgang entstehen erst nach Deiner Prüfung und Bestätigung. Fehlende tatsächliche Versandkosten ergänzt Du dabei selbst. Der [aktuelle Betriebsablauf](../../docs/implementation/ebay-sales-review-rollout.md) beschreibt Reservierungsklärung, gemeinsame Auslieferung und Rücknahme.
