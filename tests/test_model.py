import json
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import build  # noqa: E402

NODES = [
    {"id": "world", "kind": "world", "title": "W", "text": "t"},
    {"id": "user", "parent": "world", "kind": "actor", "title": "User", "text": "t"},
    {"id": "app", "parent": "world", "kind": "system", "title": "App", "text": "t"},
    {"id": "api", "parent": "app", "kind": "container", "title": "API", "text": "t"},
    {"id": "web", "parent": "app", "kind": "container", "title": "Web", "text": "t"},
    {"id": "api.books", "parent": "api", "kind": "component", "title": "Books", "text": "t"},
    {"id": "web.ui", "parent": "web", "kind": "component", "title": "UI", "text": "t"},
    {"id": "api.books.Service", "parent": "api.books", "kind": "class", "title": "BookService", "text": "t"},
    {"id": "api.books.Service.lend", "parent": "api.books.Service", "kind": "method", "title": "lend(id)"},
    {"id": "web.ui.Page", "parent": "web.ui", "kind": "class", "title": "Page", "text": "t"},
    {"id": "api.books.lend", "parent": "api.books", "kind": "flow", "title": "Lend", "text": "t"},
    {"id": "api.books.lend.start", "parent": "api.books.lend", "kind": "start", "title": "Asked"},
    {"id": "api.books.lend.do", "parent": "api.books.lend", "kind": "action", "title": "Lend it",
     "seq": ["Page > BookService: lend(id)", "BookService > Database: save", "ref api.books.lend"]},
    {"id": "api.books.toLend", "parent": "api.books", "kind": "ref", "target": "api.books.lend"},
]
EDGES = [
    {"from": "web.ui.Page", "to": "api.books.Service", "label": "calls"},
    {"from": "web.ui", "to": "api.books", "label": "second, dropped"},
    {"from": "user", "to": "web.ui.Page", "label": "clicks"},
    {"from": "api.books.lend.start", "to": "api.books.lend.do", "type": "flow"},
]


def write_map(folder, nodes, edges, edits=None):
    with open(os.path.join(folder, "zooschem.json"), "w", encoding="utf-8") as f:
        json.dump({"id": "t", "model": "model.json"}, f)
    with open(os.path.join(folder, "model.json"), "w", encoding="utf-8") as f:
        json.dump({"nodes": nodes, "edges": edges}, f)
    if edits is not None:
        with open(os.path.join(folder, "edits.json"), "w", encoding="utf-8") as f:
            json.dump(edits, f)


def find(n, i):
    return next(k for k in build.walk(n) if k["id"] == i)


class LoadModel(unittest.TestCase):
    def load(self, nodes=NODES, edges=EDGES):
        with tempfile.TemporaryDirectory() as d:
            write_map(d, nodes, edges)
            return build.load_model(d, ["model.json"])

    def test_tree_and_lists(self):
        root = self.load()
        books = find(root, "api.books")
        self.assertEqual([k["id"] for k in books["children"]], ["api.books.Service"])
        self.assertEqual([k["id"] for k in books["flows"]], ["api.books.lend", "api.books.toLend"])
        self.assertNotIn("parent", books)

    def test_edges_lift_to_siblings_once(self):
        root = self.load()
        self.assertEqual([(e["from"], e["to"], e["label"]) for e in find(root, "app")["edges"]], [("web", "api", "calls")])
        self.assertEqual([(e["from"], e["to"]) for e in root["edges"]], [("user", "app")])
        self.assertEqual(len(find(root, "api.books.lend")["edges"]), 1)

    def test_lifelines_and_refs(self):
        root = self.load()
        seq = find(root, "api.books.lend.do")["seq"]
        self.assertEqual(seq["parts"], [{"title": "Page", "id": "web.ui.Page"}, {"title": "BookService", "id": "api.books.Service"},
                                        {"title": "Database", "id": None}])
        self.assertEqual(seq["msgs"][0]["method"], "api.books.Service.lend")
        self.assertTrue(seq["msgs"][0]["mono"])
        self.assertEqual(seq["msgs"][2], {"ref": "api.books.lend", "label": "Lend"})
        self.assertEqual(find(root, "api.books.toLend")["title"], "Lend")

    def test_broken_models_fail(self):
        with self.assertRaises(ValueError):
            self.load(NODES, EDGES + [{"from": "api", "to": "api.books"}])
        with self.assertRaises(ValueError):
            self.load(NODES + [{"id": "x", "parent": "nowhere", "kind": "class", "title": "X"}], EDGES)
        bad = [dict(n, seq=["no arrow here"]) if n["id"] == "api.books.lend.do" else n for n in NODES]
        with self.assertRaises(ValueError):
            self.load(bad, EDGES)


class CheckModel(unittest.TestCase):
    def run_check(self, folder, *args):
        p = subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "check_model.py"), folder] + list(args),
                           capture_output=True, encoding="utf-8")
        return p.returncode, p.stdout

    def test_clean_map_passes(self):
        with tempfile.TemporaryDirectory() as d:
            write_map(d, NODES, EDGES)
            code, out = self.run_check(d)
            self.assertEqual(code, 0, out)
            self.assertNotIn("ERRORS", out)

    def test_wrong_nesting_and_ref_fail(self):
        nodes = NODES + [{"id": "m", "parent": "api", "kind": "method", "title": "m()"},
                         {"id": "r", "parent": "api.books", "kind": "ref", "target": "api.books.Service"}]
        with tempfile.TemporaryDirectory() as d:
            write_map(d, nodes, EDGES)
            code, out = self.run_check(d)
            self.assertEqual(code, 1)
            self.assertIn("m: a method can't be inside a container", out)
            self.assertIn("r: a ref needs a target", out)

    def test_answers_listed_then_cleared(self):
        nodes = [dict(n, ask={"q": "Why?", "guess": "Because"}) if n["id"] == "api" else n for n in NODES]
        with tempfile.TemporaryDirectory() as d:
            write_map(d, nodes, EDGES, {"answers": {"api": "It serves books", "user": "old"}, "boxes": {"s": {"api": {"x": 1}}}})
            _, out = self.run_check(d)
            self.assertIn("Answers to apply (1)", out)
            self.assertIn("A: It serves books", out)
            self.assertIn("no question now", out)
            self.run_check(d, "--clear", "user")
            with open(os.path.join(d, "edits.json"), encoding="utf-8") as f:
                edits = json.load(f)
            self.assertEqual(edits["answers"], {"api": "It serves books"})
            self.assertEqual(edits["boxes"], {"s": {"api": {"x": 1}}})

    def test_text_beyond_the_console_code_page_prints(self):
        nodes = [dict(n, ask={"q": "Карта → 地図?", "guess": "✓"}) if n["id"] == "api" else n for n in NODES]
        with tempfile.TemporaryDirectory() as d:
            write_map(d, nodes, EDGES, {"answers": {"api": "Да → はい"}})
            code, out = self.run_check(d)
            self.assertEqual(code, 0, out)
            self.assertIn("Q: Карта → 地図?", out)
            self.assertIn("A: Да → はい", out)


class Links(unittest.TestCase):
    def test_no_relative_path_across_drives(self):
        self.assertEqual(build.relative(os.path.join("a", "b"), "a"), "b")
        if os.name == "nt":
            self.assertIsNone(build.relative("D:\\docs\\a.md", "C:\\map"))

    def test_root_is_absolute_with_forward_slashes(self):
        if os.name == "nt":
            self.assertEqual(build.url_root("C:\\Users\\A B\\#1"), "/C:/Users/A%20B/%231")
        else:
            self.assertEqual(build.url_root("/home/a b/#1"), "/home/a%20b/%231")
        here = build.url_root("relative")
        self.assertTrue(here.startswith("/") and here.endswith("/relative") and "\\" not in here, here)

    def test_editor_and_file_links(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, "src"))
            with open(os.path.join(d, "src", "app.py"), "w", encoding="utf-8") as f:
                f.write("def main():\n    pass\n")
            os.makedirs(os.path.join(d, "map"))
            write_map(os.path.join(d, "map"), NODES, EDGES)
            config = {"id": "t", "model": "model.json",
                      "source": {"root": "../src", "url": "vscode://file{root}/{path}:{line}"},
                      "docs": {"root": "..", "url": "file://{root}/{path}"}}
            with open(os.path.join(d, "map", "zooschem.json"), "w", encoding="utf-8") as f:
                json.dump(config, f)
            page = build.render(os.path.join(d, "map"))[1]
            src, top = build.url_root(os.path.join(d, "src")), build.url_root(d)
            self.assertIn('"url":"vscode://file%s/{path}:{line}"' % src, page)
            self.assertIn('"url":"file://%s/{path}"' % top, page)
            self.assertRegex(src, r"^/([A-Za-z]:/)?")


if __name__ == "__main__":
    unittest.main()
