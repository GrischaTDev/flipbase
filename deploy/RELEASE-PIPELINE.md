# Kontrollierte Release-Pipeline

Aktueller CI-Ablauf: [Einmal prüfen, anschließend veröffentlichen](../docs/development/ci-validation.md).
Die folgenden Versions-/Bootstrap-Nachweise dokumentieren den damaligen Stand,
nicht die jeweils neueste produktive Commit-ID.

Stand 05.09.2026: Die Deployment-Dateien sind auf dem Server installiert und die
alten Dateien unter `/opt/flipbase/release-bootstrap-20260905/original` gesichert.
Der alte Migrationshelfer wurde wiederherstellbar außer Betrieb genommen.
**Produktionsmigration und Deployment sind abgeschlossen.**
PR #19 ist gemergt; Produktionslauf `33931627849`, Versuch 3, ist vollständig
erfolgreich. Produktiv sind 76 Migrationen registriert. Die 23 Updates wurden
nach frischer lokaler und externer Sicherung gemeinsam in einer Transaktion
eingespielt; die geprüften Geschäftszahlen blieben unverändert.
`RELEASE_MIGRATIONS_V1=true` ist aktiviert und der neue Weg tatsächlich in der
Action geprüft. Öffentlich wird Commit `6bfaefb33ffb6fd4d3ba32f2edb6e95cf10fb744`
aus dem gesunden Image-Digest
`sha256:fb29dd9782a27a83f8e7272ad2a9198ca4b859ad2847f2febcd0b0fb5e14d95c` ausgeliefert.
Die vier isolierten Wiederherstellungscontainer wurden entfernt; verschlüsselte
Sicherungen, geschützte Betriebsprotokolle und gesicherte Serverdateien bleiben erhalten.

Die nachstehenden Bootstrap-Schritte dokumentieren die Voraussetzungen und wurden
auf diesem Server erfüllt. Ein unvorbereiteter Server darf den Check nicht umgehen.

## Ablauf und Bauzeit

| Bereich                      | Bisher                                    | Jetzt                                                                                            |
| ---------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------ |
| PR                           | Angular-Bau in Quality, Demo-E2E          | Unverändert                                                                                      |
| master                       | Angular-Bau in Quality und im Docker-Bau  | Ein Produktionsbau im Docker-Job                                                                 |
| Image                        | Direkt nach dem Bau veröffentlichen       | Lokal laden, HTTP/Build-SHA/JS/CSS prüfen, dasselbe Image veröffentlichen                        |
| Freigabe                     | Einzelne Jobs                             | Gemeinsamer Pflichtcheck aus Task 1                                                              |
| Datenbank                    | Historie prüfen, fehlende Dateien stoppen | Bis Bootstrap unverändert; danach geprüfte ausstehende Migrationen aus dem Image-Digest anwenden |
| Frontend ohne neue Migration | Historie prüfen                           | Historie prüfen, kein zusätzliches Backup                                                        |

Die Browserprüfungen verwenden weiterhin `ng serve` und die Demo-Konfiguration.
Das veröffentlichte Image wird weiterhin mit ausgeschaltetem Demo-Modus gebaut.
Der Image-Smoke liest ausschließlich HTTP und statische Dateien; er meldet sich
nicht an und schreibt keine Produktionsdaten. Die kurze isolierte DB-Prüfung läuft
nur bei der vorhandenen Supabase-Auswahl; diese umfasst jetzt auch Änderungen am
Release-/Backupweg. Keine zusätzliche Filterausgabe oder Artefaktplattform.

Gemessen: Die lokalen Shell-/Migrationsprüfungen auf isoliertem PostgreSQL 17.6
brauchten rund 0,6 Sekunden reine Testlaufzeit; Containerstart und Werkzeuginstallation
kamen hinzu. Die vollständige lokale Projektprüfung bestand. Die entfallene zweite
Angular-Kompilierung spart voraussichtlich deren bisherige Laufzeit. Netto-CI-Zeit
und Minutenersparnis sind **noch nicht gemessen**: Image-Laden und Smoke kommen hinzu,
parallel laufende Jobs bestimmen die Gesamtdauer. Nach dem ersten echten Lauf vergleichen.

## Automatische Paketierung und Freigabe im PR

Das Release enthält SQL unter `/opt/flipbase/migrations`, außerhalb des Nginx-Webroots.
`scripts/package-migrations.mjs` kopiert beim Docker-Bau sämtliche SQL-Dateien
unverändert in ein neues Paket und erzeugt SHA-256-Prüfsummen daraus. SQL und Liste
werden gemeinsam aus derselben Build-Stufe ins Image kopiert. Die handgepflegte
Datei `deploy/approved-migrations.sha256` entfällt. Der Paketname `approved.sha256`
bleibt für den vorhandenen Server-Runner erhalten; es ist jetzt eine technische
Integritätsliste, keine gesonderte manuelle SQL-Freigabe.

Die frühe CI-Prüfung erkennt Änderungen an Schema-Dateien ohne neue Migration,
Änderungen/Löschungen bestehender Migrationen, ungültige Namen, leere Dateien und
doppelte Versionen. Sie beweist nicht, dass jede Schemaänderung vollständig in SQL
übertragen wurde. Das bleibt Aufgabe von Review und Datenbanktests. Auch reine
Kommentaränderungen an Schema-SQL werden von dieser konservativen Dateiprüfung erfasst.

**Der Review/Merge der SQL-Dateien ist die inhaltliche Freigabe.** Vor Merge prüfen:
vollständig transaktionales SQL, keine eigenen
`begin`/`commit`/`rollback`, keine psql-Metabefehle, keine Änderungen an
`supabase_migrations`, keine externen Seiteneffekte und keine nichttransaktionalen
Operationen wie `create index concurrently`. Keine Löschung, verlustbehaftete
Typumwandlung oder Datenumschreibung ohne gesonderte Planung. Der Runner ersetzt
diese inhaltliche Prüfung nicht durch einen selbstgebauten SQL-Parser.

Solche riskanten oder nichttransaktionalen Änderungen dürfen nicht als ausstehende
normale Release-Migration gemergt werden: eigener geprüfter Ablauf mit Wartungsfenster, Backup/Restoreplan,
Kompatibilitätsprüfung und nachgewiesener Historienregistrierung. Bei Fehlern nicht
blind die Historie nachtragen oder denselben nichttransaktionalen Schritt wiederholen.
Bestehende Migrationsdateien niemals nachträglich verändern.

Der Server prüft weiterhin die Prüfsummen, sichert vor ausstehenden Migrationen,
schreibt jeweils SQL und Historie in einer Transaktion und startet das neue
Frontend erst nach erfolgreicher Anwendung. Bereits registrierte Migrationen
werden nicht wiederholt. Ein neuer/unvorbereiteter Server braucht weiterhin den
geprüften Bootstrap; die automatische Liste ist keine Erlaubnis, einen unbekannten
alten Migrationsrückstand ungeprüft einzuspielen.

## Einmaliger Serverbootstrap durch den Betreiber

Diese Schritte sind Voraussetzungen, **kein Bestandteil dieser Umsetzung auf dem Server**:

Für die Sicherheitskorrekturen vom 07.10.2026 muss das Auth-Overlay
`docker-compose.beta-application.yml` gemeinsam mit der Anwendung eingeführt
werden. Der Auth-Dienst muss `GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_CURRENT_PASSWORD=true`
übernehmen; ein direkter Passwortwechsel ohne bisheriges Passwort muss danach
abgewiesen werden. Einladungen und bestätigte Passwort-Resets bleiben möglich.
Früher für bereits abgeschlossene Beta-Anmeldungen erzeugte Recovery-Sitzungen
müssen vor Freigabe des neuen Stands widerrufen werden; neue Beta-Abschlüsse
liefern normale Passwortsitzungen. Die neue Erweiterung muss installiert beziehungsweise
neu geladen sein, damit ihre verbindliche Verbindungserlaubnis wirksam ist.
Diese Voraussetzungen sind produktiv noch nicht bestätigt.

1. Betreiberzugang getrennt vom eingeschränkten CI-Schlüssel verwenden. Aktuelle
   Serverdateien sichern und Unterschiede prüfen. `/opt/flipbase/deploy.sh`,
   `/opt/flipbase/apply-release-migrations.sh` und `/opt/flipbase/migration-backup.sh`
   aus genau dem geprüften Commit mit Eigentümer `root:root` und Modus `0700`
   installieren. Das aktuelle Deployskript koppelt außerdem
   `/opt/supabase/volumes/proxy/caddy/Caddyfile` an die Landingpage im selben
   Release; ohne diese Fassung darf eine neue Landingpage nicht ausgerollt werden.
   Verzeichnis `/opt/flipbase` darf nicht für andere Benutzer schreibbar sein.
2. Die bestehende `/opt/flipbase/docker-compose.yml` mit
   `deploy/docker-compose.app.yml` abgleichen und die neue `FLIPBASE_IMAGE`-Auswahl
   übernehmen; sonstige Serveranpassungen erhalten. Mit einem bekannten Digest
   `FLIPBASE_IMAGE=ghcr.io/grischatdev/flipbase@sha256:<64-hex> docker compose config --images web`
   aus `/opt/flipbase` prüfen. Die Ausgabe muss genau dieser Digest sein.
   Das Deployskript prüft dies ebenfalls vor jeder Migration.
   Auch `/opt/flipbase/docker-compose.sniper.yml` muss `FLIPBASE_SNIPER_IMAGE`
   übernehmen. Vor der ersten Pipeline mit Sniper-Digest das aktualisierte,
   rootgeschützte Deployskript installieren und mit
   `FLIPBASE_SNIPER_IMAGE=ghcr.io/grischatdev/flipbase-sniper@sha256:<64-hex> docker compose -f docker-compose.sniper.yml config --images sniper`
   den exakt ausgewählten Digest prüfen. Die Pipeline übermittelt anschließend
   den gebauten Digest statt einer veränderbaren Kurzkennzeichnung.
3. Docker Compose, Bash, `flock`, `sha256sum`, `age`, `gzip`, `rsync` und SSH müssen
   verfügbar sein. Der PostgreSQL-Container heißt `supabase-db`, Datenbank `postgres`,
   Rolle `postgres`. Bestehende Historie verlangt `version` als eindeutigen Schlüssel
   und `name`; `statements` wird nicht beschrieben und darf fehlen. Der Runner erstellt
   oder repariert die Historie bewusst nicht. Lesend prüfen:
   `docker exec supabase-db psql -X -U postgres -d postgres -c 'select version, name from supabase_migrations.schema_migrations limit 0'`.
   Fehlende Spalten sind ein Bootstrapfehler; keine Tabellen auf Verdacht anlegen.
4. Der öffentliche age-Empfängerschlüssel liegt unter
   `/opt/flipbase/sicherung-schluessel.pub`. Privaten Schlüssel getrennt und geschützt
   verfügbar halten. `/var/backups/flipbase` braucht Platz und Modus `0700`;
   Sicherungen erhalten `0600`. Der SSH-Schlüssel `/root/.ssh/flipbase-backup` darf
   auf `flipbackup@168.119.165.201:` nur hinzufügen. Hostschlüssel vorher über einen
   vertrauenswürdigen Weg verifizieren und hinterlegen; unbekannte Hosts brechen ab.
5. `migration-backup.sh` einmal ausdrücklich prüfen und eine entschlüsselte
   Wiederherstellung **in einer isolierten Umgebung** einschließlich Rollen testen.
   Keine Schlüssel oder Abzüge ins CI-Log kopieren. Erst nach erfolgreichem
   Wiederherstellungstest den Betreiberentscheid für den automatischen Weg treffen.
6. Den bisherigen `/opt/flipbase/apply-migrations.sh` außer Betrieb nehmen und
   vorhandene Aufrufer entfernen. Er registriert Historie getrennt vom SQL. Alle
   anderen DB-/Deploymentarbeiten müssen dieselben Sperren beachten:
   `/opt/flipbase/deploy.lock`, danach `/opt/flipbase/migrations.lock`. Es gibt keinen
   Schutz gegen einen Betreiber, der parallel direkt SQL außerhalb dieser Sperren ausführt.
7. Die 22 bisher fehlenden Versionen separat mit der echten Historie und dem Schema
   abgleichen und einzeln nach Risiko planen. Nicht automatisch in die Freigabeliste
   aufnehmen; keinen Stand als angewendet markieren, nur um das Deployment zu entsperren.
8. Forced command in `authorized_keys` bleibt ausschließlich `/opt/flipbase/deploy.sh`
   mit den bestehenden Einschränkungen. Kein allgemeiner Shell-/scp-Zugang für den
   CI-Schlüssel. Erst nach Bootstrap, Backlogprüfung und Backup-/Restoretest die
   Repository-Variable `RELEASE_MIGRATIONS_V1=true` setzen. Nicht nur den CI-Check entfernen.

Der erlaubte SSH-Befehl lautet `release-v1 sha256:<64-hex>` und kann um
`sniper sha256:<64-hex>` ergänzt werden. Ein reines Sniper-Deployment verwendet
`sniper sha256:<64-hex>`. Alte Kurzkennzeichnungen bleiben nur für manuelle Rückfälle erhalten.
Registry-Anmeldung erfolgt über stdin in einem privaten temporären Docker-Verzeichnis.
Dieses wird auch beim Abbruch entfernt. Image und SQL kommen aus demselben Digest;
beim Start wird ebenfalls dieser Digest verwendet. Beliebige Uploadpfade oder
zusätzliche Argumente akzeptiert der Deploy-Schlüssel nicht.

## Fehler, Sicherung und Rückfall

### Öffentliche App-Dateien für unabhängige Fensterupdates

Vor dem ersten Release dieses Ablaufs müssen mit Betreiberzugang die geprüften
Dateien `deploy/deploy.sh` und `deploy/archive-app-build.py` nach
`/opt/flipbase/deploy.sh` beziehungsweise `/opt/flipbase/archive-app-build.py`
übernommen werden. Vorher bestehende Skripte sichern und Unterschiede prüfen;
Forced Command und Berechtigungen des Deploy-Schlüssels bleiben unverändert.
Python 3 ab 3.9 muss auf dem Host verfügbar sein. Der eingeschränkte CI-Schlüssel
kann diese einmalige Vorbereitung nicht selbst durchführen.

Am 24.10.2026 nach ausdrücklicher Releasefreigabe vorbereitet: Serverfassung des
Deploy-Skripts entsprach dem aktuellen Hauptzweig. Geprüfte Dateien aus `c3362e2d`
unter gemeinsamer Deploysperre mit `root:root` und `0700` installiert; Python 3.14.4
vorhanden. Vorherige Fassung und Prüfnachweise liegen rootgeschützt unter
`/opt/flipbase/update-bootstrap-20261024-c3362e2d/`. Der bisherige öffentliche Bau
`b7600e1050b1` mit 278 geprüften Dateien ist bereits archiviert. Dabei blieb der
laufende Container unverändert. Mount und öffentliche Dateiauslieferung sind
erst nach dem regulären Release bestätigt.

Der reguläre Digestlauf sichert vor dem Containerwechsel den bisherigen und den
kommenden öffentlichen App-Bau nach `/opt/flipbase/app-builds/<baukennung>/`.
Nur die explizite Dateiliste wird übernommen, jede Datei gegen ihre SHA-256 geprüft.
Fehlende Dateien, falsche Bytes und veränderte bestehende Archive stoppen den Lauf.
Anmeldung, Geschäftsdaten, SQL-Pakete und private Medien gehören nicht in dieses Archiv.

Eine temporäre Compose-Ergänzung bindet das Archiv ausschließlich lesend unter
`/usr/share/nginx/html/app-builds` ein. Die vorhandene Nginx-Dateiauslieferung
liefert damit `/app-builds/<baukennung>/…`; bestehende Netzwerke und Sicherheitsoptionen
bleiben erhalten. Die ältesten Verzeichnisse werden nach 30 Tagen entfernt,
wobei mindestens drei Stände erhalten bleiben. Erneutes Bereitstellen eines Stands
erneuert dessen Frist. Das ist ein Dateireparaturweg und keine Datenbanksicherung.

Beim Rückfall ausschließlich den Digestweg verwenden. Historische Images enthalten
den Archivierer noch nicht; dafür bleibt die beim Bootstrap geprüfte Serverkopie
verfügbar. Auch ein altes Nginx-Abbild kann das lesend eingebundene Verzeichnis als
statische Dateien ausliefern. Vor Freigabe einen alten Dateipfad aus einem zweiten
offenen Fenster und den tatsächlichen Container-Mount prüfen. Die hier ergänzte
Servervorbereitung ist nicht allein durch einen grünen Anwendungstest erledigt.

### Edge Functions des Supabase-Funktionsdienstes

Vor dem ersten Release mit Edge-Function-Abgleich das geprüfte `deploy/deploy.sh`
wie beim obigen Bootstrap mit Betreiberzugang nach `/opt/flipbase/deploy.sh`
übernehmen (`root:root`, `0700`, vorherige Fassung sichern). `rsync` und
`sha256sum` gehören bereits zu den Bootstrapvoraussetzungen. Danach spiegelt jeder
Digest-Release `/opt/flipbase/edge-functions/` aus dem Abbild nach
`/opt/supabase/volumes/functions/`, prüft jede Datei per SHA-256 und erzeugt den
Funktionsdienst nur bei einer Änderung neu. Einzelheiten stehen in
`deploy/README.md` unter „Die Edge Functions rollt der Digest-Release mit aus“.

### Eigener Browser für den zentralen Vinted-Bot

Vor dem ersten Browserrelease das geprüfte `deploy/deploy.sh` wie beim obigen
Bootstrap mit Betreiberzugang installieren; der eingeschränkte CI-Schlüssel
aktualisiert dieses Skript nicht. In `/opt/flipbase-sniper/sniper.env` zusätzlich
`SUPABASE_ANON_KEY` aus der bestehenden öffentlichen Supabase-Konfiguration
bereitstellen. Den vorhandenen Service-Role-Key beibehalten und keine Schlüssel
in Ausgaben schreiben. Diese Servervorbereitung erfolgt erst nach Releasefreigabe.

Das Webrelease liefert Compose und Chromium-Seccomp versionstreu unter
`/opt/flipbase/` mit. Das Deployskript prüft den öffentlichen Auth-Key und legt
das separate Profil `/opt/flipbase-sniper/browser` mit UID/GID 1000 und Modus
0700 an. Bestehende Profile mit anderen Rechten oder symbolischen Links werden
abgewiesen. Anschließend übernimmt es die geprüften Laufzeitdateien und prüft
Compose vor dem Botstart. Ein Digestrelease erledigt dies vor dem Webstart.

Chrome verwendet seine Sandbox, `/tmp` und 128 MiB Shared Memory. Die Browser-API
bindet ausschließlich an `172.18.0.1:8081`, CDP an `127.0.0.1:9228` und die
Gesundheitsendpunkte an `127.0.0.1:8080`. Nur `/sniper-browser/*` wird über die
Appdomain geroutet; jede Aktion prüft Anmeldung und Betreiberrolle. Die
Gatewayadresse gehört zum bestehenden Produktionsnetz und muss bei einem
Netzwechsel mit API-Konfiguration und Caddyroute gemeinsam angepasst werden.

Bei aktiver Host-Firewall muss außerdem ausschließlich der bestehende
Caddy-Container die Browser-API erreichen können. Vor der Freigabe dessen
aktuelle IP, Gateway und Docker-Bridge prüfen und die Firewallregeln privat
sichern. Caddy hat dafür in `/opt/supabase/docker-compose.caddy.yml` die feste
Adresse `172.18.0.250` (`networks.default.ipv4_address`). Ohne feste Adresse
vergibt Docker bei jedem Neuanlegen eine neue; so zeigte die Regel am 29.10.2026
plötzlich auf einen anderen Container und die Browser-API antwortete mit 502. Im bestätigten
Produktionsnetz lautet die gezielte UFW-Regel:

```bash
ufw allow in on br-3b3934a0d38f proto tcp from 172.18.0.250 to 172.18.0.1 port 8081 comment "Flipbase Vinted browser proxy (fixed Caddy IP)"
```

Diese Adressen nicht ungeprüft auf andere Netze übertragen. Nach einem Wechsel
der Container-IP oder Bridge die Regel mit der Caddyroute abgleichen und die
alte Freigabe gezielt ersetzen. Port 8081 nicht öffentlich oder für das gesamte
Subnetz öffnen; CDP bleibt ausschließlich lokal. Ohne Anmeldung muss
`https://app.flipbase.de/sniper-browser/status` mit 401 antworten. 502 deutet auf
eine nicht erreichbare interne API hin.

Bei einer bestätigten Vinted-Prüfseite öffnen Betreiber im Botbetrieb
„Vinted-Zugriff prüfen“. Die Sitzung gilt höchstens zehn Minuten. Schließen
und Zeitablauf heben die Pause nicht auf. „Zugriff erneut prüfen“ gibt den Bot
erst nach einem gültigen, gespeicherten Katalog des unveränderten aktiven Filters
frei. Ein Anbieterzeitlimit oder fehlende aktive Filter verhindert diesen Abruf.
Eine fortgesetzte Ablehnung bleibt sichtbar; der Browser garantiert keine
Freigabe durch Vinted.

Eine lokale Dateisperre hält die ganze Auslieferung zusammen; der interne Runner
sperrt zusätzlich alle von ihm ausgeführten Migrationen. Er prüft alle ausstehenden
Freigaben vor dem Backup, wendet sie sortiert an und registriert jede in derselben
Transaktion. Ein Fehler stoppt vor dem Containerstart. Bereits erfolgreich
abgeschlossene Migrationen bleiben erhalten; der nächste Lauf überspringt sie.
Die vollständige erwartete Historie wird vor dem Rollout erneut geprüft.

Jeder Lauf mit ausstehenden freigegebenen Migrationen erstellt eine **neue**
DB-Sicherung. `pg_dumpall | gzip | age` schreibt keinen unverschlüsselten Abzug auf
die Platte. Abzug, Verschlüsselung, nichtleere age-Datei und erfolgreiche Auslagerung
müssen alle gelingen. Das tolerantere nächtliche `backup.sh` wird dafür nicht benutzt.
Die nächtliche Sicherung von Storage und Konfiguration bleibt zusätzlich erforderlich.
Bei Auslagerungsfehler bleibt die verschlüsselte lokale Kopie erhalten, das Release stoppt.
Die bestehende nächtliche Aufbewahrung entfernt auch alte Release-Sicherungen nach 14 Tagen.

Eine erfolgreiche Verschlüsselung oder Übertragung beweist **keine** Wiederherstellbarkeit.
Am 05.09.2026 wurde eine frische verschlüsselte Produktionssicherung einschließlich
Rollen auf demselben Host in PostgreSQL 17.6 mit `--network none`, ohne veröffentlichte
Ports und ohne Produktionsvolumes wiederhergestellt. PostgreSQL verlangt dabei
den ursprünglichen Bootstrap-Rollennamen `supabase_admin`; dessen bereits durch
`initdb` erfolgte Rollenerstellung wird genau einmal im Dump ausgelassen. Alle
Rollenattribute und Mitgliedschaften werden wiederhergestellt. Der Eigentümer
der vorhandenen Datenbank `postgres` wird nachweislich wie auf der Quelle auf
`postgres` gesetzt. Die Wiederherstellung bricht bei jedem weiteren SQL-Fehler ab.

Die Probe spielte anschließend alle 22 Altupdates und die zusätzliche Rechtekorrektur
ein. Alle 24 SQL-Testdateien bestanden (986 Assertions); geprüfte Geschäftszahlen
und Mengen blieben unverändert. Nur für Test-Fixtures erhielt `postgres` auf der
Kopie das Recht zum Setzen von `session_replication_role`; produktive Rollenrechte
werden dafür nicht erweitert. Ein Vorher-/Nachhervergleich im Altdaten-Test wurde
auf denselben Workspace eingegrenzt, damit fremde bestehende Verkäufe nicht allein
durch den Rollenwechsel einen Fehlalarm auslösen.

Wichtig: Bestehendes Self-Hosting hat anonyme Standardfreigaben, die frische CLI-
Datenbanken nicht mehr besitzen. Deshalb wurde die Korrektur mit dem historischen
Freigabeverhalten generiert und am echten Wiederherstellungsstand geprüft. Sie
entzieht nur direkte `anon`-Rechte im Anwendungsschema `public` und entsprechende
Defaults des Migrationsbenutzers `postgres`; fachliche Daten bleiben unverändert.
Der Abzug enthält sensible Nutzerdaten und Rollen; Schlüssel und Abzug getrennt schützen.
Wiederherstellung verliert gegebenenfalls Änderungen seit dem Sicherungszeitpunkt und
braucht einen abgestimmten Stillstand. Storage/DB müssen beim Restore zusammenpassen.

Ein fehlerhafter Frontendstart oder Landing-Abgleich macht das Deployment rot.
Die Datenbank wird danach nicht automatisch zurückgesetzt. Migrationen müssen mit
der vorherigen und der neuen Anwendung kompatibel sein; zuerst erweitern, spätere
Entfernung gesondert planen. Rückfall auf einen älteren Digest erst nach dieser
Prüfung, nicht als vermeintliche Datenbank-Rückmigration.

Der Status von Branch Protection konnte per GitHub-API nicht bestätigt werden
(HTTP 403). Ein vorhandener oder neuer Schutz wird hier nicht behauptet.
