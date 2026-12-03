# Tests for /zooschem:set's scripts: changes.py, absorb.py and safety.py, on a small project made for each test.
#   python3 tests/test_set.py
import json
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import changes  # noqa: E402

CODE = '''class BookService:
    def lend(self, book_id):
        return self.count_loans() < 3

    def give_back(self, book_id):
        pass

    def count_loans(self):
        return 0

    def legacy_export(self):
        return []
'''
NODES = [
    {"id": "world", "kind": "world", "title": "W"},
    {"id": "sys", "parent": "world", "kind": "system", "title": "Library"},
    {"id": "app", "parent": "sys", "kind": "container", "title": "App"},
    {"id": "app.books", "parent": "app", "kind": "component", "title": "Books"},
    {"id": "app.books.Service", "parent": "app.books", "kind": "class", "title": "BookService", "code": "BookService"},
    {"id": "app.books.Service.lend", "parent": "app.books.Service", "kind": "method", "title": "lend(book_id)", "code": "BookService.lend"},
    {"id": "app.books.Service.give_back", "parent": "app.books.Service", "kind": "method", "title": "give_back(book_id)", "code": "BookService.give_back"},
    {"id": "app.books.Service.count", "parent": "app.books.Service", "kind": "method", "title": "count_loans()", "code": "BookService.count_loans"},
    {"id": "app.books.Service.legacy", "parent": "app.books.Service", "kind": "method", "title": "legacy_export()", "code": "BookService.legacy_export"},
    {"id": "app.books.Repo", "parent": "app.books", "kind": "class", "title": "BookRepository"},
    {"id": "app.books.flow", "parent": "app.books", "kind": "flow", "title": "Lend"},
    {"id": "app.books.flow.start", "parent": "app.books.flow", "kind": "start", "title": "Asked"},
    {"id": "app.books.flow.check", "parent": "app.books.flow", "kind": "action", "title": "Check", "seq": ["BookService > BookService: count_loans()"]},
]
EDGES = [{"from": "app.books.Service", "to": "app.books.Repo", "label": "stores in", "lens": "s"},
         {"from": "app.books.flow.start", "to": "app.books.flow.check", "type": "flow"}]
EDITS = {
    "v": 1,
    "text": {"app.books.Service.give_back": {"title": "return_book(book_id)"}, "app.books.Service": {"title": "LoanService"}},
    "nodes": {"u-method-ab12": {"kind": "method", "parent": "app.books.Service", "title": "overdue()", "text": "Late books."}},
    "changes": {"app.books.Service.lend": "Refuse readers with overdue books."},
    "removed": {"app.books.Service.legacy": True, "app.books#app.books.Service>app.books.Repo|stores in": True},
    "edges": {"u-arrow-cd34": {"owner": "app.books", "from": "app.books.Repo", "to": "app.books.Service", "type": "use", "lens": "s", "label": "notifies"}},
    "seq": {"app.books.flow.check": {"msgs": [{"from": "BookService", "to": "BookService", "label": "count_loans()"},
                                              {"from": "BookService", "to": "BookService", "label": "overdue()"}]}},
    "boxes": {"s": {"u-method-ab12": {"x": 1, "y": 2}, "app.books.Service.legacy": {"x": 5, "y": 5}}, "b": {}},
    "props": {"app.books.Service": {"fill": "#ffeecc"}},
}


def script(name, *args):
    p = subprocess.run([sys.executable, os.path.join(ROOT, "scripts", name)] + list(args), capture_output=True, text=True)
    return p.returncode, p.stdout + p.stderr


class Set(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = self.tmp.name
        self.code, self.map = os.path.join(d, "lib", "books.py"), os.path.join(d, "map")
        os.makedirs(os.path.dirname(self.code))
        os.makedirs(self.map)
        self.write(self.code, CODE)
        self.write(os.path.join(self.map, "zooschem.json"), json.dumps({"id": "t", "model": "model.json", "source": {"root": "../lib"}}))
        self.write(os.path.join(self.map, "model.json"), changes.model_text({"nodes": NODES, "edges": EDGES}))
        self.write(os.path.join(self.map, "edits.json"), json.dumps(EDITS))

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, path, text):
        with open(path, "w") as f:
            f.write(text)

    def read(self, path):
        with open(path) as f:
            return f.read()

    def model(self):
        return {d["id"]: d for d in json.loads(self.read(os.path.join(self.map, "model.json")))["nodes"]}

    def test_changes_lists_what_the_viewer_marks(self):
        found = {(c["id"], c["what"]) for c in changes.pending(changes.Map(self.map))}
        self.assertEqual(found, {
            ("app.books.Service", "renamed"), ("app.books.Service.lend", "note"), ("app.books.Service.give_back", "renamed"),
            ("app.books.Service.legacy", "removed"), ("u-method-ab12", "added"), ("app.books.flow.check", "lifelines"),
            ("u-arrow-cd34", "arrow added"), ("app.books#app.books.Service>app.books.Repo|stores in", "arrow removed")})
        added = next(c for c in changes.pending(changes.Map(self.map)) if c["id"] == "u-method-ab12")
        self.assertEqual(added["near"][0], "books.py:2")

    def test_absorb_folds_changes_into_the_model(self):
        code, out = script("absorb.py", self.map, "--all")
        self.assertEqual(code, 0, out)
        m = self.model()
        self.assertEqual(m["app.books.Service"]["title"], "LoanService")
        self.assertEqual(m["u-method-ab12"]["parent"], "app.books.Service")
        self.assertNotIn("app.books.Service.legacy", m)
        self.assertEqual(m["app.books.flow.check"]["seq"], ["LoanService > LoanService: count_loans()", "LoanService > LoanService: overdue()"])
        model = json.loads(self.read(os.path.join(self.map, "model.json")))
        self.assertEqual([(e.get("id"), e["from"], e["to"]) for e in model["edges"] if e.get("lens") == "s"],
                         [("u-arrow-cd34", "app.books.Repo", "app.books.Service")])
        order = [d["id"] for d in model["nodes"]]
        self.assertLess(order.index("u-method-ab12"), order.index("app.books.Repo"))
        edits = json.loads(self.read(os.path.join(self.map, "edits.json")))
        self.assertEqual(edits["boxes"], {"s": {"u-method-ab12": {"x": 1, "y": 2}}, "b": {}})
        self.assertEqual(edits["props"], {"app.books.Service": {"fill": "#ffeecc"}})
        for part in ("nodes", "text", "changes", "removed", "edges", "seq"):
            self.assertNotIn(part, edits)
        self.assertEqual(changes.pending(changes.Map(self.map)), [])

    def test_absorb_only_what_was_made(self):
        script("absorb.py", self.map, "app.books.Service.give_back")
        left = {c["id"] for c in changes.pending(changes.Map(self.map))}
        self.assertNotIn("app.books.Service.give_back", left)
        self.assertIn("u-method-ab12", left)
        self.assertEqual(self.model()["app.books.Service.give_back"]["title"], "return_book(book_id)")
        self.assertEqual(script("absorb.py", self.map, "nope")[0], 1)

    def test_safety_patch_and_undo(self):
        script("safety.py", "begin", self.map, self.code)
        self.write(self.code, CODE.replace("give_back", "return_book"))
        script("absorb.py", self.map, "--all")
        code, out = script("safety.py", "finish", self.map)
        self.assertEqual(code, 0, out)
        backups = os.path.join(self.map, ".zooschem", "backups")
        patch = self.read(os.path.join(backups, os.listdir(backups)[0], "change.patch"))
        self.assertIn("-    def give_back(self, book_id):\n+    def return_book(self, book_id):", patch)
        self.assertIn("b/map/model.json", patch)
        self.write(self.code, "changed later\n")
        self.assertEqual(script("safety.py", "undo", self.map)[0], 1)
        self.assertEqual(script("safety.py", "undo", self.map, "--force")[0], 0)
        self.assertEqual(self.read(self.code), CODE)
        self.assertEqual(json.loads(self.read(os.path.join(self.map, "edits.json"))), EDITS)
        self.assertEqual(self.read(os.path.join(self.map, ".zooschem", ".gitignore")), "*\n")

    def test_dry_run_leaves_the_code(self):
        script("safety.py", "begin", self.map, "--dry-run", self.code, os.path.join(os.path.dirname(self.code), "new.py"))
        self.write(self.code, CODE + "# more\n")
        self.write(os.path.join(os.path.dirname(self.code), "new.py"), "x = 1\n")
        code, out = script("safety.py", "finish", self.map)
        self.assertEqual(code, 0, out)
        self.assertEqual(self.read(self.code), CODE)
        self.assertFalse(os.path.exists(os.path.join(os.path.dirname(self.code), "new.py")))
        self.assertIn("dry run", out)


if __name__ == "__main__":
    unittest.main()
