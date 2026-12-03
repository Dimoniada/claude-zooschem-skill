# Tests for serve.py: one server per map, stopping by address, the stop guard, and no address for a broken map.
# Starts real servers on port 8785 (inside the 8770-8789 range --list and --stop look at); skipped when it's taken.
#   python3 tests/test_serve.py
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import serve  # noqa: E402

PORT = 8785
URL = f"http://127.0.0.1:{PORT}/"


def run(*args):
    p = subprocess.run([sys.executable, os.path.join(ROOT, "serve.py")] + list(args), capture_output=True, text=True, timeout=30)
    return p.returncode, p.stdout + p.stderr


def post_stop(headers):
    req = urllib.request.Request(URL + ".zooschem/stop", data=b"", method="POST", headers=headers)
    try:
        return urllib.request.urlopen(req, timeout=2).status
    except urllib.error.HTTPError as e:
        return e.code


class Serve(unittest.TestCase):
    def setUp(self):
        if serve.probe(PORT)[0] != "free":
            self.skipTest(f"port {PORT} is taken")
        self.tmp = tempfile.mkdtemp()
        self.map = os.path.join(self.tmp, "map")
        shutil.copytree(os.path.join(ROOT, "examples", "minimal"), self.map)
        self.procs = []

    def tearDown(self):
        for p in self.procs:
            if p.poll() is None:
                p.kill()
            p.wait()
            p.stdout.close()
        shutil.rmtree(self.tmp)

    def start(self):
        p = subprocess.Popen([sys.executable, os.path.join(ROOT, "serve.py"), self.map, "--port", str(PORT)],
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        self.procs.append(p)
        return p, p.stdout.readline()

    def test_a_second_server_for_the_same_map_replaces_the_first(self):
        first, line = self.start()
        self.assertTrue(line.startswith("Serving at " + URL), line)
        second, line = self.start()
        self.assertTrue(line.startswith("Serving at " + URL + " (replaced"), line)
        self.assertEqual(first.wait(timeout=5), 0)
        self.assertIsNone(second.poll())

    def test_stop_by_address_and_the_guard_against_web_pages(self):
        proc, _ = self.start()
        self.assertEqual(post_stop({}), 403)  # no X-ZooSchem header
        self.assertEqual(post_stop({"X-ZooSchem": "1", "Origin": "https://example.com"}), 403)
        self.assertIsNone(proc.poll())
        code, out = run("--stop", URL)
        self.assertEqual(code, 0, out)
        self.assertIn("Stopped " + URL, out)
        self.assertEqual(proc.wait(timeout=5), 0)

    def test_stop_rejects_what_is_not_a_server_address(self):
        for arg in ("127.0.0.1:abc", "docs/architecture-map", URL):
            code, out = run("--stop", arg)
            self.assertEqual(code, 1, out)
            self.assertIn("is not a running map server", out)
            self.assertNotIn("Traceback", out)

    def test_a_map_that_does_not_build_gets_no_address(self):
        with open(os.path.join(self.map, "zooschem.json"), "w", encoding="utf-8") as f:
            f.write('{"id": "broken", "title": "Broken", "model": "model.json"}')
        with open(os.path.join(self.map, "model.json"), "w", encoding="utf-8") as f:
            f.write('{"nodes": [ broken')
        proc, line = self.start()
        self.assertNotEqual(proc.wait(timeout=10), 0)
        self.assertNotIn("Serving at", line + proc.stdout.read())
        self.assertEqual(serve.probe(PORT)[0], "free")


if __name__ == "__main__":
    unittest.main()
