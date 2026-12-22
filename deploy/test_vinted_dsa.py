"""Offline-Prüfung mit einem kleinen, verschachtelten EU-Archiv."""
import csv
from datetime import date
import io
from pathlib import Path
import runpy
import unittest
import zipfile

module = runpy.run_path(str(Path(__file__).with_name("import-vinted-dsa.py")))


def archive(name, content):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as data:
        data.writestr(name, content)
    return out.getvalue()


class VintedDsaTest(unittest.TestCase):
    def test_multiple_measures_and_content(self):
        csv_file = io.StringIO()
        writer = csv.writer(csv_file)
        writer.writerow(module["FIELDS"])
        for uid, item, account in [("1", "PRODUCT", "TERMINATED"), ("2", "TEXT", "SUSPENDED")]:
            writer.writerow([uid, "Vinted UAB", "DECISION_ACCOUNT_" + account,
                             '["DECISION_VISIBILITY_CONTENT_REMOVED"]',
                             '["CONTENT_TYPE_' + item + '"]', "AUTOMATED_DECISION_FULLY", "FRAUD"])
        data = archive("part.zip", archive("daily.csv", csv_file.getvalue()))
        rows = list(module["entries"](data))
        summary = module["summarize"](date.today(), 1, rows)
        self.assertEqual((summary["bans"], summary["products"], summary["automated_bans"],
                          summary["total"], summary["top_count"]), (1, 1, 1, 2, 1))
        for invalid in [[], rows + rows, [("3", "Other", *rows[0][2:])]]:
            with self.assertRaises(ValueError):
                module["summarize"](date.today(), 1, invalid)

    def test_missing_day(self):
        page = 'value="40"> Vinted UAB</option>' + ''.join(
            f'<td header="Date">2026-12-0{i}</td><a href="download-file/{i}/full"></a></tr>'
            for i in [3, 1])
        with self.assertRaises(ValueError):
            module["archives"](page, 2)


if __name__ == "__main__":
    unittest.main()
