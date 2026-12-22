# Vinted-Kontosperren: bekannte Codes

Interne Codeliste für Sperren und Einschränkungen von Vinted-Konten. Vinted dokumentiert
diese Werte nicht; alles hier ist beobachtet. Neue Beobachtungen hier nachtragen, sobald
ihre Bedeutung belegt ist.

## Wo die Rohdaten liegen

- Tabelle `marketplace_vinted_account_signals` (nur für Betreiber lesbar). Jede
  unterschiedliche Kombination aus Quelle und Feldern wird je Konto einmal gespeichert und bei
  Wiederholung hochgezählt (`seen_count`, `first_seen_at`, `last_seen_at`).
- Quelle `profile`: auffällige Felder aus `/api/v2/users/current` (`is_account_banned`,
  `account_ban_date`, `account_status`, `soft_restricted_by_terms`, `action_restriction.*`).
  Unauffällige Konten erzeugen keinen Eintrag.
- Quelle `forbidden`: Vinted lehnt die Profilabfrage mit HTTP 403 und JSON-Antwort ab
  (`code`, `message_code`, `message`). HTML-Seiten des Bot-Schutzes zählen nicht.
- Zusätzlich schreibt der Worker `vinted_account_restriction_probe` ins Protokoll.
- Bei Problemen mit der Sitzungserneuerung oder einem abgewiesenen Gastprofil steht
  `vinted_session_refresh_outcome` im Worker-Tagesprotokoll. Bei Synchronisationen verbindet
  `operationId` das Ereignis mit dem Abruf. `refreshStatuses` enthält bis zu acht HTTP-Antwortcodes
  der Erneuerung. `expiredCookies` zeigt eine Antwort vom Endpunkt `expire-cookies` an.
  `failure` kennzeichnet Zeitüberschreitung, Abbruch oder Netzwerkfehler.
  `guestProfileStatus` und `profileCode` gehören zur späteren Profilabfrage. Ein 403 mit Code 106
  belegt für sich allein weder den Grund der Abmeldung noch eine Sperre.

```sql
select source, signal, count(*) as konten, sum(seen_count) as beobachtungen
from public.marketplace_vinted_account_signals
group by source, signal
order by beobachtungen desc;
```

## Bekannte Bedeutungen

| Quelle      | Merkmal                                              | Bedeutung                                                                                             | Flipbase                                                                                          | Belegt                               |
| ----------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `forbidden` | `code: 106`, `message_code: access_denied`           | Nicht eindeutig (auch abgemeldete Gast-Sitzung `scope: "public"` nach `/web/api/auth/expire-cookies`) | Nur Codeliste, **keine** Kontosperre; bei Gast-Cookie als `unauthorized` (`needs_login`) gewertet | 4 Konten + Referenzkonto, 22.12.2026 |
| `profile`   | `action_restriction.action: 6` mit `expiration_date` | Befristete Sperre (hier 5 Tage)                                                                       | Sperre mit Ende: Abrufe laufen weiter, Inserate, Chats und Automatisierungen deaktiviert          | 1 Konto, 17.12.2026                  |
| `profile`   | `action_restriction.action: 5` mit `expiration_date` | Befristete Sperre                                                                                     | wie `action: 6`                                                                                   | 1 Konto, 18.12.2026                  |
| `profile`   | `is_account_banned: true`, `account_ban_date: null`  | Dauerhafte Sperre, Profil bleibt lesbar                                                               | Sperre ohne Ende                                                                                  | 1 Konto, 19.12.2026                  |
| `profile`   | `is_account_banned: true` mit `account_ban_date`     | Sperre mit Ende                                                                                       | Sperre mit Ende                                                                                   | aus älterer Erkennung                |
| `profile`   | `action_restriction` ohne lesbares Ende              | Unbekannt                                                                                             | Nur Codeliste, keine Sperre                                                                       | —                                    |
| `forbidden` | anderer `code`                                       | Unbekannt                                                                                             | Nur Codeliste, der Abruf scheitert wie bisher als „Abruf abgelehnt“                               | —                                    |

Unauffällige Konten liefern `action_restriction: null` und `account_status: 0`.

## Grenzen

- Eine Sperre mustert keine Cloud-IP aus und löst keinen IP-Wechsel aus. Das ist bewusst
  zurückgestellt.
- Gesperrte Cloud-Konten können nicht auf Lokal wechseln und behalten ihren Cloud-Platz:
  befristet bis zur Aufhebung, dauerhaft bis das Konto entfernt wird.
- Eine dauerhafte Sperre wird aufgehoben, sobald ein (manueller) Abruf ein unauffälliges Profil
  liest. Eine befristete Sperre endet erst, wenn ein Abruf sie nicht mehr meldet, nicht
  automatisch mit dem Ablaufdatum.
