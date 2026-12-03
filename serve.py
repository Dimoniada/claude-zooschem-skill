# ZooSchem local server.
#   python3 serve.py [<map dir>] [--port 8770]   serve a map (map dir default: docs/architecture-map/ in the current project)
#   python3 serve.py --list [<map dir>]          list the running map servers; "*" marks the one for this map
#   python3 serve.py --stop [<url>] [<map dir>]  stop the server at <url>, or the one for this map
# Serves the map at http://127.0.0.1:<port>/, built fresh on every load, and keeps its edits and answers in
# <map dir>/edits.json instead of the browser, where /zooschem:get and /zooschem:set can read them and git can
# keep them. Only this machine can connect, and only the page itself may write: a write must come from the
# page's own address with the X-ZooSchem header, which other websites can't send without the server's consent.
# The same header guards stopping a server, so a web page can't shut one down.
# Starting a server for a map that is already served stops the earlier one and takes its port; a port held by
# anything else moves the new server to the next free one. Its first line is the address: "Serving at <url>".
# Map servers live on ports 8770-8789 (the first port and PORT_TRIES), which is where --list and --stop look.
import argparse
import errno
import http.server
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
import build  # noqa: E402

MAX_EDITS = 4 * 1024 * 1024
FIRST_PORT, PORT_TRIES = 8770, 20
INFO, STOP = "/.zooschem/server", "/.zooschem/stop"


def same_folder(a, b):
    return os.path.realpath(a) == os.path.realpath(b)


def probe(port):
    """What listens on 127.0.0.1:<port>: ("free", None), ("map", its info) for a ZooSchem map server, or ("other", None)."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}{INFO}", timeout=1) as r:
            info = json.loads(r.read().decode("utf-8"))
            return ("map", info) if isinstance(info, dict) and info.get("map") else ("other", None)
    except urllib.error.HTTPError:
        return "other", None
    except (urllib.error.URLError, OSError, ValueError) as e:
        return ("free", None) if isinstance(getattr(e, "reason", e), ConnectionRefusedError) else ("other", None)


def running():
    """The map servers on this machine's map ports, as their info dicts, by port."""
    found = []
    for port in range(FIRST_PORT, FIRST_PORT + PORT_TRIES):
        state, info = probe(port)
        if state == "map":
            found.append(info)
    return found


def stop(info):
    """Asks a map server to stop, then waits (up to 5 s) until its port is free. True when it is."""
    req = urllib.request.Request(f"http://127.0.0.1:{info['port']}{STOP}", data=b"", method="POST", headers={"X-ZooSchem": "1"})
    try:
        urllib.request.urlopen(req, timeout=2).close()
    except (urllib.error.URLError, OSError):
        pass
    for _ in range(50):
        if probe(info["port"])[0] == "free":
            return True
        time.sleep(0.1)
    return False


def line(info, current):
    mark = "*" if current and same_folder(info["map"], current) else " "
    return f"{mark} {info['url']}  {info['title']}  {info['map']}"


def make_handler(map_dir, port, info):
    edits_path = os.path.join(map_dir, "edits.json")
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
    origins = {"http://" + h for h in hosts}
    info_json = json.dumps(info, ensure_ascii=False).encode("utf-8")

    class Handler(http.server.BaseHTTPRequestHandler):
        def send(self, status, body=b"", kind="application/json"):
            self.send_response(status)
            self.send_header("Content-Type", kind + "; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-ZooSchem-Store", "file")
            self.end_headers()
            self.wfile.write(body)

        def allowed(self):
            return self.headers.get("Host", "") in hosts

        def from_here(self):
            """Sent by this machine's tools or the page itself: the X-ZooSchem header, and no other site's Origin."""
            origin = self.headers.get("Origin")
            return self.allowed() and self.headers.get("X-ZooSchem") == "1" and (origin is None or origin in origins)

        def do_GET(self):
            if not self.allowed():
                return self.send(403, b'{"error":"wrong host"}')
            path = self.path.split("?")[0]
            if path in ("/", "/index.html", "/preview.html"):
                try:
                    _, page, _ = build.render(map_dir)
                except Exception as e:  # show a broken model in the page, not as a dropped connection
                    return self.send(500, ("<pre>Build failed: %s</pre>" % e).encode(), "text/html")
                return self.send(200, build.document(page).encode(), "text/html")
            if path == "/edits.json":
                if not os.path.exists(edits_path):
                    return self.send(200, b"null")
                with open(edits_path, "rb") as f:
                    return self.send(200, f.read())
            if path == INFO:
                return self.send(200, info_json)
            self.send(404, b'{"error":"not found"}')

        def do_POST(self):
            if self.path.split("?")[0] != STOP or not self.from_here():
                return self.send(403, b'{"error":"not allowed"}')
            self.send(200, b'{"ok":true}')
            threading.Thread(target=self.server.shutdown, daemon=True).start()

        def do_PUT(self):
            if self.path.split("?")[0] != "/edits.json" or not self.allowed():
                return self.send(403, b'{"error":"not allowed"}')
            if self.headers.get("Origin") not in origins or self.headers.get("X-ZooSchem") != "1":
                return self.send(403, b'{"error":"only the map page may save"}')
            size = int(self.headers.get("Content-Length") or 0)
            if size <= 0 or size > MAX_EDITS:
                return self.send(413, b'{"error":"too large"}')
            try:
                data = json.loads(self.rfile.read(size).decode("utf-8"))
            except ValueError:
                return self.send(400, b'{"error":"not JSON"}')
            if not isinstance(data, dict):
                return self.send(400, b'{"error":"not an object"}')
            tmp = edits_path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=1, sort_keys=True)
                f.write("\n")
            os.replace(tmp, edits_path)
            self.send(200, b'{"ok":true}')

        def log_message(self, fmt, *args):
            if args and str(args[0]).startswith("PUT"):
                sys.stderr.write("saved edits.json\n")

    return Handler


def list_servers(current):
    servers = running()
    if not servers:
        print("No map servers are running.")
    for info in servers:
        print(line(info, current))


def stop_servers(url, current):
    """Stops the server at <url>, or with no url every server for the current map. Exit status 1 when nothing stopped."""
    servers = running()
    now = "Running now:\n" + ("\n".join(line(i, current) for i in servers) or "  none")
    if url:
        parts = urllib.parse.urlsplit(url if "://" in url else "http://" + url)
        try:
            port = parts.port if parts.hostname in ("127.0.0.1", "localhost") else None
        except ValueError:  # a port that isn't a number, "127.0.0.1:abc"
            port = None
        state, info = probe(port) if port else ("other", None)  # any port: a server started with --port elsewhere too
        targets = [info] if state == "map" else []
        if not targets:
            sys.exit(f"{url} is not a running map server (give its address, http://127.0.0.1:<port>/). {now}")
    else:
        targets = [i for i in servers if current and same_folder(i["map"], current)]
        if not targets:
            sys.exit(f"No map server for {current or 'this project'}. {now}")
    for info in targets:
        print(("Stopped " if stop(info) else "Couldn't stop ") + f"{info['url']}  {info['title']}  {info['map']}")


def main():
    parser = argparse.ArgumentParser(description="Serve a ZooSchem map and keep its edits in the map folder; list or stop map servers.")
    build.add_map_argument(parser)
    parser.add_argument("--port", type=int, default=FIRST_PORT, help=f"the first port to try (default {FIRST_PORT})")
    parser.add_argument("--list", action="store_true", help="list the running map servers; * marks the one for this map")
    parser.add_argument("--stop", nargs="?", const="", metavar="URL", help="stop the map server at URL, or the one for this map")
    opts = parser.parse_args()
    if opts.list or opts.stop is not None:
        current = opts.map_dir or build.default_map_dir()
        current = current if os.path.isfile(os.path.join(current, "zooschem.json")) else None
        return list_servers(current) if opts.list else stop_servers(opts.stop, current)

    map_dir = os.path.abspath(build.map_dir_of(parser, opts.map_dir))
    edits = os.path.join(map_dir, "edits.json")
    with open(os.path.join(map_dir, "zooschem.json"), encoding="utf-8") as f:
        title = json.load(f).get("title") or os.path.basename(map_dir)
    _, _, summary = build.render(map_dir)  # before any port is taken: a map that doesn't build gets no address
    server, port, replaced = None, opts.port, False
    for port in range(opts.port, opts.port + PORT_TRIES):
        state, info = probe(port)
        if state == "map" and same_folder(info["map"], map_dir):
            replaced = stop(info)  # an earlier server for this map: stop it and take its port
            state = "free" if replaced else state
        if state != "free":
            continue
        try:
            me = {"url": f"http://127.0.0.1:{port}/", "port": port, "pid": os.getpid(), "map": map_dir, "title": title}
            server = http.server.ThreadingHTTPServer(("127.0.0.1", port), make_handler(map_dir, port, me))
        except OSError as e:
            if e.errno != errno.EADDRINUSE:
                raise
            continue
        break
    if server is None:
        sys.exit(f"serve: ports {opts.port}-{opts.port + PORT_TRIES - 1} are all taken; pass another --port")
    note = " (replaced the earlier server for this map)" if replaced else f" (port {opts.port} was taken)" if port != opts.port else ""
    print(f"Serving at http://127.0.0.1:{port}/{note} — edits go to {edits}", flush=True)
    print(summary, flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
