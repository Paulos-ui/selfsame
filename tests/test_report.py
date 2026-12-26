import contextlib
import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("report", Path(__file__).parents[1] / "experiments/clone/report.py")
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)


class Report(unittest.TestCase):
    def verdict(self, source, clone, separate):
        with tempfile.TemporaryDirectory() as t:
            d = Path(t, "app")
            d.mkdir()
            for name, (value, kernel) in {"source": source, "clone": clone, "separate": separate}.items():
                (d / f"{name}.tsv").write_text(f"id\t{value}\nkernel urandom\t{kernel}\n")
            with contextlib.redirect_stdout(io.StringIO()):
                code = report.main(t)
            return code, json.loads(Path(t, "report.json").read_text())["verdict"]

    def test_repeat_is_proven(self):
        self.assertEqual(self.verdict(("a", 1), ("a", 2), ("b", 3)), (0, "PROVEN"))

    def test_no_repeat_is_not_proven(self):
        self.assertEqual(self.verdict(("a", 1), ("b", 2), ("c", 3)), (0, "NOT PROVEN"))

    def test_kernel_repeat_is_invalid(self):
        self.assertEqual(self.verdict(("a", 1), ("a", 1), ("b", 3)), (1, "INVALID"))

    def test_separate_machine_repeat_is_invalid(self):
        self.assertEqual(self.verdict(("a", 1), ("a", 2), ("a", 3)), (1, "INVALID"))

    def test_empty_value_is_refused(self):
        with self.assertRaises(ValueError):
            self.verdict(("a", 1), ("", 2), ("b", 3))


if __name__ == "__main__":
    unittest.main()
