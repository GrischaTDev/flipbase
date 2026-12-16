#!/usr/bin/env python3
"""Sammelt ausschließlich Betriebs- und Abosummen für den privaten Tagesbericht."""

import datetime
import fcntl
import re
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import time

HISTORY = Path("/var/lib/flipbase-operations/samples.sqlite")
DAY = 86400
INTERVAL = 300
GIB = 2**30
CONTAINERS = {
    "flipbase-marketplace-worker": "worker", "flipbase-sniper": "vinted_feed",
    "supabase-db": "database", "supabase-storage": "object_storage", "supabase-caddy": "web_gateway",
}
SERVICES = {"marketplace-worker": "worker", "chromium-host-broker": "broker"}
# Ausschließlich fest vorgegebene Abfragen, keine IDs, Logzeilen oder Rohdatensätze.
SQL = """
begin read only;
set local statement_timeout = '4s';
select json_build_object(
  'database_bytes', pg_database_size(current_database()),
  'paid_access', (select json_build_object(
    'beta',count(*) filter (where plan_key='beta'),
    'standard',count(*) filter (where plan_key='standard'),
    'pro',count(*) filter (where plan_key='pro'),
    'ultra',count(*) filter (where plan_key='ultra'))
    from public.cloud_beta_subscriptions where subscription_id is not null
      and first_paid_at is not null and paid_until > now()
      and subscription_status in ('active','past_due')
      and (cancels_at is null or cancels_at > now())),
  'listing_due', (select count(*) from public.marketplace_listing_jobs
    where execution_mode='cloud' and state='queued' and coalesce(relist_publish_at,scheduled_at,created_at)<=now()),
  'listing_oldest_seconds', (select greatest(0,extract(epoch from now()-min(coalesce(relist_publish_at,scheduled_at,created_at))))::bigint
    from public.marketplace_listing_jobs where execution_mode='cloud' and state='queued'
      and coalesce(relist_publish_at,scheduled_at,created_at)<=now() having count(*)>0),
  'actions_due', (select count(*) from public.marketplace_account_actions
    where state='queued' and (not_before is null or not_before<=now())),
  'feed', (select json_build_object(
    'heartbeat_age_seconds', greatest(0, extract(epoch from now()-reported_at))::bigint,
    'last_success_age_seconds', case when vinted_last_success_at is not null
      then greatest(0,extract(epoch from now()-vinted_last_success_at))::bigint end,
    'requests_last_minute', requests_last_minute,'rejected_last_minute', rejected_last_minute,
    'request_budget', request_budget, 'cycle_error',last_cycle_error is not null)
    from public.sniper_runtime_status where id=1)
);
rollback;
"""
AI_SQL = """
begin read only;
set local statement_timeout = '4s';
select json_build_object(
  'estimated_usd',sum(estimated_cost_usd),
  'missing_cost_rows',count(*) filter (where estimated_cost_usd is null),
  'calls',count(*))
from public.listing_ai_usage where created_at>=now()-interval '24 hours';
rollback;
"""


def probe(function):
    try:
        return function()
    except (OSError, ValueError, KeyError, IndexError, subprocess.SubprocessError):
        return None


def command(*argv, sql=None, timeout=8):
    return subprocess.run(argv, input=sql, text=True, capture_output=True, check=True,
                          timeout=timeout, env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"}).stdout.strip()


def cpu_percent(previous, current):
    if min(len(previous), len(current)) < 5:
        return None
    differences = [b - a for a, b in zip(previous[:8], current[:8])]
    if min(differences) < 0 or sum(differences) == 0:
        return None
    return round(100 * (sum(differences) - sum(differences[3:5])) / sum(differences), 1)


def cpu_counters():
    return [int(value) for value in Path("/proc/stat").read_text().splitlines()[0].split()[1:9]]


def ram_percent():
    memory = {key: int(rest.split()[0]) for key, rest in
              (line.split(":", 1) for line in Path("/proc/meminfo").read_text().splitlines())}
    return round(100 * (1 - memory["MemAvailable"] / memory["MemTotal"]), 1)


def filesystem(path):
    value = os.statvfs(path)
    return dict(device=os.stat(path).st_dev, total=value.f_blocks * value.f_frsize, free=value.f_bavail * value.f_frsize,
                used=(value.f_blocks-value.f_bfree)*value.f_frsize)


def disk_usage(path):
    # Keine Namen ausgeben; Mountgrenzen respektieren und teure Scans begrenzen.
    return int(command("/usr/bin/du", "-sx", "-B1", "--", path, timeout=22).split()[0])


def runtime_rows():
    output = command("/usr/bin/docker", "ps", "-a", "--format", "{{.Names}} {{.State}} {{.Label \"com.docker.compose.service\"}}")
    allowed = {"running", "created", "paused", "restarting", "exited", "dead", "removing"}
    result = {key: None for key in (*CONTAINERS.values(), *SERVICES.values())}
    for line in output.splitlines():
        parts = line.split()
        if len(parts) < 2:
            continue
        name, state, *services = parts
        key = CONTAINERS.get(name) or (SERVICES.get(services[0]) if services else None)
        if key and state in allowed:
            # Mehrere passende Instanzen sind kein eindeutiger Zustandsnachweis.
            result[key] = state if result[key] is None else "multiple"
    return result


def container_stats():
    # Nur die bekannten Gruppen interessieren; keine Namen fremder Container speichern.
    lines = command("/usr/bin/docker", "stats", "--no-stream",
                    "--format", "{{.Name}}|{{.CPUPerc}}|{{.MemPerc}}")

    def percent(value):
        return float(value[:-1]) if re.fullmatch(r"[0-9]{1,6}(?:\.[0-9]{1,4})?%", value) else None

    result = {}
    for line in lines.splitlines():
        name, *figures = line.split("|")
        if name in CONTAINERS and len(figures) == 2:
            result[CONTAINERS[name]] = dict(cpu_percent=percent(figures[0]),
                                            ram_limit_percent=percent(figures[1]))
    return result


def read_history(file, since=0):
    if not file.exists():
        return []
    with sqlite3.connect(file.as_uri() + "?mode=ro", uri=True, timeout=5) as database:
        rows = database.execute("select payload from samples where at>=? order by at", (since,))
        return [json.loads(payload) for payload, in rows]


def store_sample(file, row, now):
    if not file.exists():
        with os.fdopen(os.open(file, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb"):
            pass
    with sqlite3.connect(file, timeout=5) as database:
        database.execute("create table if not exists samples (at integer primary key,payload text not null)")
        database.execute("insert into samples values (?,?) on conflict(at) do update set payload=excluded.payload",
                         (row["at"], json.dumps(row, separators=(",", ":"), allow_nan=False)))
        database.execute("delete from samples where at<?", (now-35*DAY,))


def storage_samples(rows, now):
    return [row for row in rows if isinstance(row.get("storage"), dict) and row["at"] <= now]


def storage_delta(rows, now):
    entries = storage_samples(rows, now)
    if not entries or now - entries[-1]["at"] > DAY:
        return None
    latest = entries[-1]
    prior = [row for row in entries[:-1] if 22*3600 <= latest["at"]-row["at"] <= 26*3600]
    if not prior:
        return None
    previous = min(prior, key=lambda row: abs(latest["at"] - row["at"] - DAY))["storage"]
    return {key: value - previous[key] if type(value) is int and type(previous.get(key)) is int else None
            for key, value in latest["storage"].items()}


def sustained(rows, key, threshold):
    return (len(rows) >= 24 and rows[-1]["at"]-rows[0]["at"] >= 2*3600
            and all(b["at"]-a["at"] <= 2*INTERVAL for a, b in zip(rows, rows[1:]))
            and all(row.get(key) is not None and row[key] >= threshold for row in rows))


def component_alerts(latest):
    alerts = []
    services = latest.get("services")
    database = latest.get("database")
    if not services or any(services.get(key) is None for key in ("worker", "broker", "vinted_feed")):
        alerts.append("runtime_unknown")
    if services and any(services.get(key) not in (None, "running") for key in ("worker", "broker", "vinted_feed")):
        alerts.append("runtime_not_running")
    if database is None:
        return [*alerts, "database_unknown"]
    feed = database.get("feed")
    if not feed or feed["heartbeat_age_seconds"] > 120 or feed.get("last_success_age_seconds") is None:
        alerts.append("feed_stale")
    elif feed["last_success_age_seconds"] > 300 or feed["cycle_error"]:
        alerts.append("feed_degraded")
    if (database.get("listing_oldest_seconds") or 0) > 600:
        alerts.append("listing_queue")
    return alerts


def storage_runway(rows, latest):
    result = {}
    seen = set()
    for key in ("root", "media_mount"):
        disk = latest.get(key) or {}
        device = disk.get("device")
        if device is None or device in seen:
            continue
        seen.add(device)
        for previous in reversed(rows):
            elapsed = latest["at"]-previous["at"]
            if elapsed < 6*DAY:
                continue
            if elapsed > 8*DAY:
                break
            older = previous.get(key) or {}
            if older.get("device") != device or older.get("total") != disk.get("total"):
                continue
            growth = older["free"] - disk["free"]
            if growth > 0:
                result[key] = round(disk["free"] * elapsed / (growth * DAY), 1)
            break
    return result


def summarize(rows, now):
    active = [row for row in rows if now-24*3600 <= row["at"] <= now]
    if not active or now-active[-1]["at"] > 2*INTERVAL:
        return {"recommendation": "unknown", "latest": None}
    latest = active[-1]
    window = active[-31:]
    root = latest.get("root") or {}
    media = latest.get("media_mount") or {}
    urgent_disk = any(disk.get("total", 0) > 0 and
                      (disk["free"] < 5*GIB or disk["free"] / disk["total"] <= .10)
                      for disk in (root, media))
    runway = storage_runway(rows, latest)
    watch_disk = any(disk.get("total", 0) > 0 and
                     (disk["free"] < 10*GIB or disk["free"] / disk["total"] <= .20)
                     for disk in (root, media))
    if urgent_disk:
        recommendation = "inspect_storage"
    elif watch_disk or any(days <= 14 for days in runway.values()):
        recommendation = "plan_storage"
    elif sustained(window, "cpu", 85) or sustained(window, "ram", 90):
        recommendation = "inspect_compute"
    elif (len(window) < 24 or window[-1]["at"]-window[0]["at"] < 2*3600
          or any(b["at"]-a["at"] > 2*INTERVAL for a, b in zip(window, window[1:]))
          or any(latest.get(key) is None for key in ("cpu", "ram", "root"))):
        recommendation = "unknown"
    else:
        recommendation = "observe"
    storage = storage_samples(active, now)
    return {"recommendation": recommendation, "latest": latest, "samples_24h": len(active),
            "cpu_peak_24h": max((row["cpu"] for row in active if row.get("cpu") is not None), default=None),
            "ram_peak_24h": max((row["ram"] for row in active if row.get("ram") is not None), default=None),
            "storage_measured_at": storage[-1]["at"] if storage else None,
            "storage_latest": storage[-1]["storage"] if storage else None,
            "ai_last_24h_at_storage_sample": storage[-1].get("ai_last_24h") if storage else None,
            "storage_delta_24h": storage_delta(rows, now),
            "component_alerts": component_alerts(latest), "storage_runway_days": runway}


def database_query(sql):
    return json.loads(command("/usr/bin/docker", "exec", "-i", "supabase-db", "psql",
                              "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres", sql=sql))


def collect(rows, now):
    previous = rows[-1] if rows else {}
    counters = probe(cpu_counters)
    prior_counters = previous.get("cpu_counters")
    database = probe(lambda: database_query(SQL))
    media = "/opt/supabase/volumes/storage"
    row = dict(at=now, cpu_counters=counters,
               cpu=cpu_percent(prior_counters, counters)
               if counters and prior_counters and 0 < now-previous["at"] <= 2*INTERVAL else None,
               ram=probe(ram_percent), root=probe(lambda: filesystem("/")),
               media_mount=probe(lambda: filesystem(media)), services=probe(runtime_rows),
               container_stats=probe(container_stats), database=database)
    entries = storage_samples(rows, now)
    hour = datetime.datetime.fromtimestamp(now, datetime.timezone.utc).hour
    if not entries or (now-entries[-1]["at"] >= 22*3600 and hour in (7, 8)):
        row["ai_last_24h"] = probe(lambda: database_query(AI_SQL))
        docker_root = probe(lambda: command("/usr/bin/docker", "info", "--format", "{{.DockerRootDir}}"))
        row["storage"] = dict(media=probe(lambda: disk_usage(media)),
                              journal=probe(lambda: disk_usage("/var/log/journal")),
                              docker_logs=probe(lambda: disk_usage(docker_root + "/containers"))
                              if docker_root and re.fullmatch(r"/[A-Za-z0-9_./-]{1,250}", docker_root)
                              and ".." not in Path(docker_root).parts else None,
                              database=database.get("database_bytes") if isinstance(database, dict) else None)
    return row


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in ("sample", "report"):
        return 2
    try:
        now = int(time.time())
        if sys.argv[1] == "report":
            print(json.dumps(summarize(read_history(HISTORY), now), allow_nan=False))
        else:
            os.umask(0o077)
            with HISTORY.with_suffix(".lock").open("a") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                rows = read_history(HISTORY, since=now-2*DAY)
                store_sample(HISTORY, collect(rows, now), now)
        return 0
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error):
        print("Flipbase-Betriebsmessung nicht verfügbar.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
