import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location(
    "report", Path(__file__).resolve().parents[1] / "deploy/report-flipbase-operations.py")
report = importlib.util.module_from_spec(spec)


class ReportTests(unittest.TestCase):
    def load(self):
        spec.loader.exec_module(report)

    def test_cpu_uses_deltas_and_excludes_guest(self):
        self.load()
        self.assertEqual(report.cpu_percent([10, 0, 0, 90, 0], [30, 0, 0, 170, 0]), 20)
        self.assertIsNone(report.cpu_percent([10, 0, 0, 90, 0], [1, 0, 0, 0, 0]))

    def test_peak_alone_does_not_trigger_upgrade_and_gap_is_visible(self):
        self.load()
        now = 100000
        def rows(values):
            return [dict(at=now - (len(values)-1-i)*300, cpu=value, ram=value,
                         root=dict(total=100*2**30, free=50*2**30))
                    for i, value in enumerate(values)]
        self.assertEqual(report.summarize(rows([50]*30+[98]), now)["recommendation"], "observe")
        self.assertEqual(report.summarize(rows([92]*31), now)["recommendation"], "inspect_compute")
        self.assertEqual(report.summarize(rows([92]*31), now+1200)["recommendation"], "unknown")
        self.assertEqual(report.summarize(rows([92]), now)["recommendation"], "unknown")

    def test_low_disk_wins_even_with_short_history(self):
        self.load()
        rows = [dict(at=1, root=dict(total=100*2**30, free=4*2**30))]
        self.assertEqual(report.summarize(rows, 1)["recommendation"], "inspect_storage")

    def test_feed_and_queue_diagnostics_are_not_upgrade_recommendations(self):
        self.load()
        source = dict(services={"worker": "running", "broker": "running", "vinted_feed": "running"},
                      database={"listing_oldest_seconds": 700, "feed": {"heartbeat_age_seconds": 140,
                                "last_success_age_seconds": None, "cycle_error": False}})
        self.assertEqual(self.alerts(source), ["feed_stale", "listing_queue"])
        self.assertEqual(self.alerts({}), ["runtime_unknown", "database_unknown"])

    def alerts(self, source):
        return report.component_alerts(source)

    def test_growth_warns_before_critical_space_and_deduplicates_mounts(self):
        self.load()
        now = 9*86400
        before = dict(at=now-7*86400, root=dict(total=100*2**30, free=70*2**30, device=1),
                      media_mount=dict(total=100*2**30, free=70*2**30, device=1))
        after = dict(at=now, root=dict(total=100*2**30, free=25*2**30, device=1),
                     media_mount=dict(total=100*2**30, free=25*2**30, device=1))
        result = report.summarize([before, after], now)
        self.assertEqual(result["recommendation"], "plan_storage")
        self.assertEqual(result["storage_runway_days"], {"root": 3.9})

    def test_container_stats_accept_only_fixed_groups_and_numeric_values(self):
        self.load()
        from unittest.mock import patch
        output = ("flipbase-marketplace-worker|123.42%|17.55%\n"
                  "flipbase-sniper|--|99.00%\n"
                  "supabase-db|0.02%|21.03%\n"
                  "private-customer-container|999.00%|91.02%")
        with patch.object(report, "command", return_value=output):
            values = report.container_stats()
        self.assertEqual(values["worker"], {"cpu_percent": 123.42, "ram_limit_percent": 17.55})
        self.assertEqual(values["vinted_feed"], {"cpu_percent": None, "ram_limit_percent": 99.0})
        self.assertNotIn("private-customer-container", str(values))

    def test_sample_store_keeps_one_row_per_timestamp_and_reads_recent_window(self):
        self.load()
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / "samples.sqlite"
            report.store_sample(file, {"at": 200, "cpu": 10}, 200)
            report.store_sample(file, {"at": 300, "cpu": 20}, 300)
            report.store_sample(file, {"at": 300, "cpu": 30}, 300)
            self.assertEqual(report.read_history(file, since=250), [{"at": 300, "cpu": 30}])
            self.assertEqual(len(report.read_history(file)), 2)
            self.assertEqual(file.stat().st_mode & 0o777, 0o600)

    def test_daily_storage_delta_and_fixed_retention(self):
        self.load()
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / "samples.sqlite"
            now = 40*86400
            old = dict(at=0)
            yesterday = dict(at=now-86400, storage=dict(media=100, logs=None))
            today = dict(at=now, storage=dict(media=130, logs=20))
            self.assertEqual(report.storage_delta([old, yesterday, today], now),
                             dict(media=30, logs=None))
            for row in (old, yesterday, today):
                report.store_sample(file, row, now)
            self.assertEqual(report.read_history(file), [yesterday, today])
            self.assertEqual(file.stat().st_mode & 0o777, 0o600)


if __name__ == "__main__":
    unittest.main()
