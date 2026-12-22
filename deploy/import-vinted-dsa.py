"""Vinted UAB aus den täglichen EU-Archiven. Nur Tagesaggregate verlassen den Prozess."""
import argparse
import csv
from collections import Counter
from datetime import date, timedelta
import io
import json
import re
import subprocess
import sys
import urllib.request
import zipfile

BASE = "https://transparency.dsa.ec.europa.eu/explore-data/"
FIELDS = ("uuid", "platform_name", "decision_account", "decision_visibility",
          "content_type", "automated_decision", "category")


def fetch(path, limit):
    with urllib.request.urlopen(BASE + path, timeout=90) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError("EU-Datei überschreitet das Größenlimit")
    return data


def archives(html, days):
    if not re.search(r'value="40">\s*Vinted UAB\s*<', html):
        raise ValueError("Plattformzuordnung fehlt")
    found = []
    for row in html.split('</tr>'):
        day = re.search(r'header="Date">(\d{4}-\d\d-\d\d)</td>', row)
        link = re.search(r'download-file/(\d+)/full"', row)
        if day and link:
            found.append((date.fromisoformat(day[1]), int(link[1])))
    result = sorted(found, reverse=True)[:days]
    if len(result) != days or any(d != result[0][0] - timedelta(i)
                                 for i, (d, _) in enumerate(result)):
        raise ValueError("EU-Tagesreihe ist unvollständig")
    return result


def entries(data, nested=False):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        if sum(f.file_size for f in archive.infolist()) > 1024**3:
            raise ValueError("Unerwartete Archivgröße")
        for file in archive.infolist():
            if file.filename.endswith(".zip") and not nested:
                yield from entries(archive.read(file), True)
            elif file.filename.endswith(".csv"):
                with archive.open(file) as raw:
                    rows = csv.reader(io.TextIOWrapper(raw, encoding="utf-8-sig"), strict=True)
                    columns = next(rows)
                    indexes = [columns.index(k) for k in FIELDS]
                    for row in rows:
                        if len(row) != len(columns):
                            raise ValueError("Ungültige EU-Zeile")
                        yield tuple(row[i] for i in indexes)
            elif not file.is_dir():
                raise ValueError("Unbekanntes Archivformat")


def summarize(day, archive_id, rows):
    ids, reasons, decisions = set(), Counter(), Counter()
    bans = products = automated_bans = 0
    for uid, platform, account, visibility, content, automation, reason in rows:
        if not uid or uid in ids or platform != "Vinted UAB":
            raise ValueError("Ungültige oder doppelte EU-Meldung")
        ids.add(uid)
        decisions[automation] += 1
        if account == "DECISION_ACCOUNT_TERMINATED":
            bans += 1
            automated_bans += automation == "AUTOMATED_DECISION_FULLY"
            reasons[reason or "UNKNOWN"] += 1
        if ("DECISION_VISIBILITY_CONTENT_REMOVED" in re.findall("[A-Z_]+", visibility)
                and "CONTENT_TYPE_PRODUCT" in re.findall("[A-Z_]+", content)):
            products += 1
    if not ids:
        raise ValueError("Leeres EU-Archiv")
    category, count = reasons.most_common(1)[0] if bans else ("UNKNOWN", 0)
    if not re.fullmatch("[A-Z0-9_]{1,150}", category):
        raise ValueError("Unbekanntes Kategorieformat")
    return dict(day=day.isoformat(), archive_id=archive_id, total=len(ids), bans=bans,
                products=products, automated=decisions["AUTOMATED_DECISION_FULLY"],
                partial=decisions["AUTOMATED_DECISION_PARTIALLY"],
                unautomated=decisions["AUTOMATED_DECISION_NOT_AUTOMATED"],
                automated_bans=automated_bans, top_category=category, top_count=count)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--days", type=int, choices=range(1, 31), default=2)
    parser.add_argument("--write", action="store_true", help="Über den PostgreSQL-Dienst speichern")
    args = parser.parse_args()
    days = archives(fetch("download?platform_id=40", 4_000_000).decode(), args.days)
    results = []
    for day, archive_id in reversed(days):
        data = fetch(f"download-file/{archive_id}/light", 64 * 1024**2)
        results.append(summarize(day, archive_id, entries(data)))
        print(day, results[-1]["total"], file=sys.stderr)
    if not args.write:
        print(json.dumps(results))
        return
    save(results)


def save(results):
    columns = ", ".join(results[0])
    updates = ", ".join(f"{key}=excluded.{key}" for key in results[0] if key != "day")
    # psql zitiert das JSON als Literal. Erst nach vollständiger Prüfung atomar aktualisieren.
    sql = f"""insert into public.vinted_dsa_days ({columns})
        select {columns} from jsonb_populate_recordset(null::public.vinted_dsa_days, :'days'::jsonb)
        on conflict (day) do update set {updates};"""
    subprocess.run(["psql", "-X", "--no-password", "--dbname=service=flipbase_dsa",
                    "-v", "ON_ERROR_STOP=1", "-v", "days=" + json.dumps(results)],
                   input=sql, text=True, check=True)


if __name__ == "__main__":
    main()
