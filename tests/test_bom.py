import json
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import import_diagram  # noqa: E402
import languages  # noqa: E402


def run(script, *args):
    p = subprocess.run([sys.executable, os.path.join(ROOT, script)] + list(args), capture_output=True, encoding="utf-8")
    return p.returncode, p.stdout + p.stderr


class ByteOrderMark(unittest.TestCase):
    """Files that start with a UTF-8 byte order mark, as PowerShell 5.1's Set-Content -Encoding utf8 and older
    Notepad and Visual Studio save them on Windows, read like any other."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.map = os.path.join(self.tmp.name, "map")
        self.save("src/App.java", "public class App {\n    void run() {}\n}\n")
        self.save("src/README.md", "# Shop\n\nSells books.\n")
        self.save("docs/flow.puml", "@startuml\nAlice -> Bob: hello\n@enduml\n")
        self.save("map/zooschem.json", json.dumps({"id": "shop", "title": "Shop", "model": "model.json",
                                                   "source": {"root": "../src"}, "docs": {"root": "../docs"}}))
        self.save("map/model.json", json.dumps({"nodes": [{"id": "world", "kind": "world", "title": "Shop",
                                                           "text": "Sells books.", "code": "App"}], "edges": []}))
        self.save("map/edits.json", json.dumps({"answers": {}}))

    def tearDown(self):
        self.tmp.cleanup()

    def save(self, rel, text):
        path = os.path.join(self.tmp.name, *rel.split("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8-sig") as f:
            f.write(text)

    def test_the_map_files(self):
        for script in ("scripts/check_model.py", "build.py", "scripts/changes.py"):
            with self.subTest(script=script):
                code, out = run(script, self.map)
                self.assertEqual(code, 0, out)
                self.assertNotIn("Traceback", out)
        self.assertTrue(os.path.isfile(os.path.join(self.map, "preview.html")))

    def test_source_files_and_documents(self):
        code, files = languages.scan(os.path.join(self.tmp.name, "src"))
        self.assertEqual(code.get("App"), [files.index("App.java"), 1])
        code, out = run("scripts/outline.py", self.map)
        self.assertEqual(code, 0, out)
        self.assertIn("README.md [", out)
        self.assertIn("]: Shop", out)

    def test_a_diagram_file(self):
        found = import_diagram.diagrams(os.path.join(self.tmp.name, "docs", "flow.puml"))
        self.assertEqual([(lang, first) for lang, first, _, _ in found], [("plantuml", 2)])

    def test_the_safety_backups(self):
        app = os.path.join(self.tmp.name, "src", "App.java")
        code, out = run("scripts/safety.py", "begin", self.map, "--dry-run", app)
        self.assertEqual(code, 0, out)
        code, out = run("scripts/safety.py", "finish", self.map)
        self.assertEqual(code, 0, out)


if __name__ == "__main__":
    unittest.main()
