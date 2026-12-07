import argparse
import base64
import codecs
import html
import json
import os
import re
import subprocess
import sys
import urllib.parse

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
import languages  # noqa: E402

DEFAULT_MAP = os.path.join("docs", "architecture-map")


def utf8_output():
    """Prints UTF-8. On Windows, output to a pipe (how Claude Code runs these tools) is otherwise in the ANSI code
    page, which can't encode → or most titles and paths, and print() fails."""
    for stream in (sys.stdout, sys.stderr):
        if stream is not None and hasattr(stream, "reconfigure") and codecs.lookup(stream.encoding).name != "utf-8":
            stream.reconfigure(encoding="utf-8", errors="backslashreplace")


def relative(path, start):
    """path relative to start, or None when they're on different Windows drives, where no relative path exists."""
    try:
        return os.path.relpath(path, start)
    except ValueError:
        return None


def url_root(path):
    """A folder as {root} in a link: absolute, with forward slashes and percent-encoded, and on Windows with a slash
    before the drive (/C:/…), as file:// and vscode://file links need."""
    path = os.path.abspath(path).replace(os.sep, "/")
    return urllib.parse.quote(path if path.startswith("/") else "/" + path, safe="/:")


def add_map_argument(parser, help_text="folder with zooschem.json"):
    """The map folder, as an optional first argument (see map_dir_of for the default)."""
    parser.add_argument("map_dir", nargs="?", help=help_text + " (default: docs/architecture-map/ in the current project)")


def default_map_dir():
    """docs/architecture-map/ at the root of the current git repository (the current folder outside git)."""
    try:
        top = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        top = ""
    return os.path.join(top or os.getcwd(), DEFAULT_MAP)


def map_dir_of(parser, given):
    """The map folder to use: the one given, or default_map_dir(). Stops with a message when that folder holds
    no zooschem.json."""
    path = given or default_map_dir()
    if not os.path.isfile(os.path.join(path, "zooschem.json")):
        parser.error("no zooschem.json in %s; give the map folder" % path)
    return path


def read(path):
    with open(path, encoding="utf-8-sig") as f:
        return f.read()


def inline_fonts(css_path):
    folder = os.path.dirname(css_path)

    def data_uri(m):
        with open(os.path.join(folder, m.group(1)), "rb") as f:
            return "url(data:font/woff2;base64," + base64.b64encode(f.read()).decode() + ")"
    return re.sub(r"url\(([\w.-]+\.woff2)\)", data_uri, read(css_path))


def script_json(value):
    """JSON that is safe inside a <script>: "</" can't close it."""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")


def source_links(map_dir, source):
    """Every type and function in the source (languages.py): (code, files, anchors, url). "root" scans a folder
    of any supported languages (keys map to [file index, line]); "file" is one file (keys map to a line), where
    "anchors" adds keys by pattern and "sections" names lines for the link's #fragment."""
    code, anchors, files, url = {}, {}, [], source.get("url", "")
    if source.get("root"):
        root = os.path.normpath(os.path.join(map_dir, source["root"]))
        code, files = languages.scan(root, source.get("include"), source.get("exclude"))
        url = url.replace("{root}", url_root(root))
    elif source.get("file"):
        path = os.path.join(map_dir, source["file"])
        code = languages.scan_file(path)
        special = list((source.get("anchors") or {}).items())
        sections = list((source.get("sections") or {}).items())
        for n, line in enumerate(read(path).rstrip("\n").split("\n"), 1):
            for key, pattern in special:
                if key not in code and re.search(pattern, line):
                    code[key] = n
            for anchor, pattern in sections:
                if re.search(pattern, line):
                    anchors[str(n)] = anchor
    return code, files, anchors, url


FLOW_KINDS = {"flow", "machine", "start", "ref"}
RANK = {"class": 0, "component": 1, "container": 2, "external": 3, "actor": 3, "system": 4}
CALL = re.compile(r"^(.+?) > (.+?): (.+)$")
CALL_NAME = re.compile(r"^([A-Za-z_]\w*)\s*\(")


def model_files(config):
    model = config.get("model")
    return [model] if isinstance(model, str) else list(model or [])


def read_model(map_dir, files):
    """The nodes and edges of the model files, in order."""
    nodes, edges = [], []
    for name in files:
        data = json.loads(read(os.path.join(map_dir, name)))
        nodes += data.get("nodes", [])
        edges += data.get("edges", [])
    return nodes, edges


def sibling_ends(a, b, parent):
    """The ancestors of a and b (or a and b themselves) that share a parent, or None if one holds the other."""
    up = []
    while a:
        up.append(a)
        a = parent.get(a)
    index, below = {x: i for i, x in enumerate(up)}, None
    while b and b not in index:
        below, b = b, parent.get(b)
    if not b or below is None or index[b] == 0:
        return None
    return up[index[b] - 1], below


def walk(n):
    yield n
    for k in n.get("children", []) + n.get("flows", []):
        yield from walk(k)


def lifelines(lines, by_id, titles):
    """A step's seq lines as the viewer's lifelines: "A > B: call(x)" is a message from A to B, linked to B's
    method of that name when B is a class; "ref <id>" is a frame that links to another mechanism."""
    parts, index, msgs = [], {}, []

    def part(name):
        if name not in index:
            index[name] = len(parts)
            parts.append({"title": name, "id": titles[name]["id"] if name in titles else None})
        return index[name]
    for line in lines:
        if line.startswith("ref "):
            target = by_id.get(line[4:].strip())
            if not target:
                raise ValueError("no mechanism " + line[4:].strip())
            msgs.append({"ref": target["id"], "label": target.get("title", "")})
            continue
        m = CALL.match(line)
        if not m:
            raise ValueError("not 'A > B: message' or 'ref <id>': " + line)
        a, b, label = (x.strip() for x in m.groups())
        name, receiver, method = CALL_NAME.match(label), titles.get(b), None
        if name and receiver and receiver["kind"] == "class":
            method = next((k["id"] for k in receiver.get("children", [])
                           if k.get("title", "").startswith(name.group(1) + "(")), None)
        msgs.append({"from": part(a), "to": part(b), "label": label, "method": method,
                     "mono": bool(name) or label.find(" = ") > 0})
    return {"parts": parts, "msgs": msgs} if msgs else None


def load_model(map_dir, files):
    """The flat model files (nodes naming their parent, and edges) as the nested tree the viewer reads. An edge
    between boxes with different parents is drawn between their ancestors that share one."""
    nodes, edges = read_model(map_dir, files)
    by_id, parent, root = {}, {}, None
    for d in nodes:
        if d["id"] in by_id:
            raise ValueError("model: two nodes are " + d["id"])
        by_id[d["id"]] = {k: v for k, v in d.items() if k != "parent"}
        parent[d["id"]] = d.get("parent")
    for d in nodes:
        n, p = by_id[d["id"]], d.get("parent")
        if not p:
            if root:
                raise ValueError("model: only the world has no parent, not " + d["id"])
            root = n
        elif p not in by_id:
            raise ValueError("model: %s: no parent %s" % (d["id"], p))
        else:
            holder = by_id[p]
            holder.setdefault("flows" if holder["kind"] == "component" and n["kind"] in FLOW_KINDS else "children", []).append(n)
        if n["kind"] == "ref" and not n.get("title") and n.get("target") in by_id:
            n["title"] = by_id[n["target"]].get("title", "")
    if not root:
        raise ValueError("model: no world (a node without a parent)")
    drawn = set()
    for e in edges:
        ends = sibling_ends(e["from"], e["to"], parent) if e["from"] in by_id and e["to"] in by_id else None
        if not ends:
            raise ValueError("model: edge %s > %s: both must be boxes, neither inside the other" % (e["from"], e["to"]))
        holder = parent[ends[0]]
        key = (ends, e.get("type", "use"), e.get("lens"))
        if key not in drawn:
            drawn.add(key)
            by_id[holder].setdefault("edges", []).append(dict(e, **{"from": ends[0], "to": ends[1]}))
    titles = {}
    for n in walk(root):
        rank = RANK.get(n["kind"])
        if rank is not None and n.get("title") and (n["title"] not in titles or RANK[titles[n["title"]]["kind"]] > rank):
            titles[n["title"]] = n
    for n in walk(root):
        if isinstance(n.get("seq"), list):
            try:
                n["seq"] = lifelines(n["seq"], by_id, titles)
            except ValueError as e:
                raise ValueError("model: %s: seq: %s" % (n["id"], e))
    return root


def render(map_dir):
    """The page body for a map folder: (map id, page, a one-line summary)."""
    config = json.loads(read(os.path.join(map_dir, "zooschem.json")))
    map_id = config.get("id", "zooschem")
    assert re.fullmatch(r"[a-z0-9-]+", map_id), "id: lowercase letters, digits and dashes only"
    files = model_files(config)
    scripts = ["window.ZOOSCHEM_MODEL = " + script_json(load_model(map_dir, files)) + ";"] if files else []
    scripts += [read(os.path.join(map_dir, s)) for s in config.get("scripts", [] if files else ["model.js"])]
    scripts = "\n".join(scripts)
    source = config.get("source") or {}
    code, files, anchors, url = source_links(map_dir, source)

    public = {k: v for k, v in config.items() if k not in ("scripts", "model")}
    docs = config.get("docs") or {}
    if docs.get("url"):
        docs_root = os.path.normpath(os.path.join(map_dir, docs.get("root", ".")))
        public["docs"] = {"url": docs["url"].replace("{root}", url_root(docs_root))}
    if "source" in public:
        public["source"] = {k: v for k, v in source.items() if k in ("name", "exists", "missing")}
        public["source"]["url"] = url
    edits_path = os.path.join(map_dir, "edits.json")
    edits = json.loads(read(edits_path)) if os.path.exists(edits_path) else None

    vendor = os.path.join(ROOT, "vendor")
    template = read(os.path.join(ROOT, "src", "template.html"))
    fills = {
        "TITLE": html.escape(config.get("title", "ZooSchem map")),
        "FONTS": inline_fonts(os.path.join(vendor, "fonts", "fonts.css")),
        "STYLE": read(os.path.join(ROOT, "src", "style.css")),
        "D3": read(os.path.join(vendor, "d3.min.js")),
        "ELK": read(os.path.join(vendor, "elk.bundled.js")),
        "CONFIG": "window.ZOOSCHEM_CONFIG = " + script_json(public) + ";",
        "MODEL": scripts,
        "CODE": "window.ZOOSCHEM_CODE = " + script_json(dict(sorted(code.items()))) + ";\n"
                "window.ZOOSCHEM_FILES = " + script_json(files) + ";\n"
                "window.ZOOSCHEM_ANCHORS = " + script_json(anchors) + ";\n"
                "window.ZOOSCHEM_EDITS = " + script_json(edits) + ";",
        "VIEWER": read(os.path.join(ROOT, "src", "edits.js")) + "\n" + read(os.path.join(ROOT, "src", "viewer.js")),
    }
    for key, value in fills.items():
        assert "</script" not in value.lower(), key + " contains </script"
        assert template.count("{{" + key + "}}") == 1, "placeholder " + key
    assert sorted(re.findall(r"\{\{([A-Z0-9]+)\}\}", template)) == sorted(fills), "placeholders and fills differ"
    page = re.sub(r"\{\{([A-Z0-9]+)\}\}", lambda m: fills[m.group(1)], template)
    where = f" in {len(files)} files" if files else ""
    saved = "; edits.json included" if edits is not None else ""
    return map_id, page, f"{map_id}: {len(code)} source links{where}{saved}; page {len(page.encode())} bytes"


def document(page):
    """The page as a full HTML document, for opening from disk or a local server."""
    return ('<!doctype html>\n<html lang="en">\n<meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n' + page + "</html>\n")


def main():
    utf8_output()
    parser = argparse.ArgumentParser(description="Build a ZooSchem map page.")
    add_map_argument(parser, "folder with zooschem.json and the map's scripts")
    parser.add_argument("--out", help="folder for the built pages (default: the map folder)")
    opts = parser.parse_args()
    map_dir = map_dir_of(parser, opts.map_dir)
    out_dir = opts.out or map_dir
    map_id, page, summary = render(map_dir)
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, map_id + ".html"), "w", encoding="utf-8") as f:
        f.write(page)
    with open(os.path.join(out_dir, "preview.html"), "w", encoding="utf-8") as f:
        f.write(document(page))
    print(summary)


if __name__ == "__main__":
    main()
