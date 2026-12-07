import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import serve  # noqa: E402

PORT, NEXT = 8785, 8786
URL, NEXT_URL = f"http://127.0.0.1:{PORT}/", f"http://127.0.0.1:{NEXT}/"


def run(*args, env=None):
    p = subprocess.run([sys.executable, os.path.join(ROOT, "serve.py")] + list(args), capture_output=True,
                       encoding="utf-8", timeout=60, env=env)
    return p.returncode, p.stdout + p.stderr


def answer_with_a_banner(holder):
    """Plays a program on the port that isn't a web server: it greets its caller with a line that isn't HTTP."""
    holder.settimeout(10)
    try:
        conn, _ = holder.accept()
    except OSError:
        return
    with conn:
        conn.sendall(b"SSH-2.0-not-http\r\n")


def post_stop(headers):
    req = urllib.request.Request(URL + ".zooschem/stop", data=b"", method="POST", headers=headers)
    try:
        return urllib.request.urlopen(req, timeout=2).status
    except urllib.error.HTTPError as e:
        return e.code


class Serve(unittest.TestCase):
    def setUp(self):
        for port in (PORT, NEXT):
            if serve.probe(port)[0] != "free":
                self.skipTest(f"port {port} is taken")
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
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8")
        self.procs.append(p)
        return p, p.stdout.readline()

    def test_a_map_saved_with_a_byte_order_mark_is_served(self):
        path = os.path.join(self.map, "zooschem.json")
        with open(path, encoding="utf-8") as f:
            text = f.read()
        with open(path, "w", encoding="utf-8-sig") as f:
            f.write(text)
        _, line = self.start()
        self.assertTrue(line.startswith("Serving at " + URL), line)

    def test_a_free_port_is_seen_at_once(self):
        start = time.monotonic()
        self.assertEqual(serve.probe(PORT), ("free", None))
        self.assertLess(time.monotonic() - start, 0.5)

    def test_a_port_another_program_holds_is_passed_over(self):
        for host, listens in (("127.0.0.1", True), ("0.0.0.0", False)):
            with self.subTest(held_on=host), socket.socket() as holder:
                holder.bind((host, PORT))
                if listens:
                    holder.listen()
                    threading.Thread(target=answer_with_a_banner, args=(holder,), daemon=True).start()
                proc, line = self.start()
                self.assertTrue(line.startswith(f"Serving at {NEXT_URL} (port {PORT} was taken)"), line)
                proc.kill()
                proc.wait()

    def test_a_proxy_in_the_environment_is_not_used(self):
        self.start()
        env = {k: v for k, v in os.environ.items() if k.lower() not in ("http_proxy", "no_proxy")}
        env["HTTP_PROXY"] = "http://127.0.0.1:9"
        code, out = run("--list", self.map, env=env)
        self.assertEqual(code, 0, out)
        self.assertIn("* " + URL, out)

    def test_a_second_server_for_the_same_map_replaces_the_first(self):
        first, line = self.start()
        self.assertTrue(line.startswith("Serving at " + URL), line)
        second, line = self.start()
        self.assertTrue(line.startswith("Serving at " + URL + " (replaced"), line)
        self.assertEqual(first.wait(timeout=5), 0)
        self.assertIsNone(second.poll())

    def test_stop_by_address_and_the_guard_against_web_pages(self):
        proc, _ = self.start()
        self.assertEqual(post_stop({}), 403)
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
