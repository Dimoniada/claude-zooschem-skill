import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import languages as L  # noqa: E402

SRC = os.path.join(HERE, "languages", "src")

EXPECTED = {
    "Report.java": ["Report@6", "Report.Report@9", "Report.run@15", "Report.build@22", "Report.counts@26",
                    "Report.delete@31", "Report.Sink@35", "Report.Sink.write@36(decl)", "Report.Row@39", "Report.Row@39",
                    "Report.Row.label@40"],
    "Router.cs": ["Router@3", "Router.Router@5", "Router.HandleAsync@7", "Router.Compute@13", "IRouter@18",
                  "IRouter.HandleAsync@20(decl)"],
    "Sampler.kt": ["Sampler@3", "Sampler.color@4", "Sampler.create@10", "Sampler.Cache@13", "Sampler.Cache.clear@14",
                   "Sampler.scaled@18", "Registry@20", "Registry.load@21"],
    "Tracker.swift": ["WindowTracker@4", "WindowTracker.init@8", "WindowTracker.bind@13", "WindowTracker.place@17",
                      "WindowTracker.Snapshot@19", "WindowTracker.Snapshot.describe@20", "WindowTracker.pause@25",
                      "freeHelper@28"],
    "buffer.c": ["grow_to@4", "buffer_append@10", "buffer_free@16"],
    "buffer.h": ["Buffer@3", "buffer_append@8(decl)", "buffer_free@9(decl)"],
    "engine.cpp": ["Engine.Engine@5", "Engine.~Engine@7", "Engine.tick@9", "Engine.Clock.now@16", "update@18"],
    "engine.hpp": ["Engine@4", "Engine.Engine@6(decl)", "Engine.~Engine@7(decl)", "Engine.tick@8(decl)", "Engine.fps@9",
                   "Engine.Clock@12", "Engine.Clock.now@13(decl)"],
    "model.py": ["Model@7", "Model.__init__@10", "Model.load@13", "Model.Node@16", "Model.Node.walk@17", "build@23"],
    "tab.lua": ["shapes@3", "M.place@7", "M.raise@11", "M.hide@14", "bind@16"],
    "viewer.ts": ["Viewer@1", "Viewer.constructor@4", "Viewer.load@8", "Viewer.draw@13", "render@21", "inner@22",
                  "flyTo@25", "helper@26"],
    "geo/shape.rs": ["Circle@1", "Shape@5", "Shape.area@6", "Circle.area@10", "Circle.new@17", "Circle.grow@18",
                     "helper@21"],
    "net/server.go": ["Server@3", "Handler@7", "NewServer@11", "Server.Start@15", "Server.loop@20", "Map@22"],
}


def found(rel):
    syms = L.symbols(L.read_text(os.path.join(SRC, rel)), L.language_of(rel))
    return ["%s@%d%s" % (k, n, "" if d else "(decl)") for k, n, d in syms]


class Symbols(unittest.TestCase):
    def test_every_sample_file_is_expected(self):
        self.assertEqual(sorted(L.source_files(SRC)), sorted(EXPECTED))

    def test_each_language(self):
        for rel, want in EXPECTED.items():
            with self.subTest(file=rel):
                self.assertEqual(found(rel), want)


class Keys(unittest.TestCase):
    def setUp(self):
        self.code, self.files = L.scan(SRC)

    def at(self, key):
        v = self.code.get(key)
        return v and (self.files[v[0]], v[1])

    def test_a_definition_beats_a_declaration_in_another_file(self):
        self.assertEqual(self.at("buffer_append"), ("buffer.c", 10))
        self.assertEqual(self.at("Engine.tick"), ("engine.cpp", 9))
        self.assertEqual(self.at("Engine.Clock.now"), ("engine.cpp", 16))

    def test_a_declaration_alone_still_links(self):
        self.assertEqual(self.at("Buffer"), ("buffer.h", 3))
        self.assertEqual(self.at("Engine.fps"), ("engine.hpp", 9))

    def test_the_same_name_in_two_files_keeps_its_path(self):
        self.assertNotIn("helper", self.code)
        self.assertEqual(self.at("viewer.ts:helper"), ("viewer.ts", 26))
        self.assertEqual(self.at("geo/shape.rs:helper"), ("geo/shape.rs", 21))

    def test_an_extension_does_not_split_its_type(self):
        self.assertEqual(self.at("WindowTracker"), ("Tracker.swift", 4))
        self.assertEqual(self.at("Circle"), ("geo/shape.rs", 1))

    def test_build_and_hidden_folders_are_skipped(self):
        self.assertTrue(all(not part.startswith(".") and part not in L.SKIP_DIRS
                            for rel in self.files for part in rel.split("/")[:-1]))


class Patterns(unittest.TestCase):
    def test_patterns_match_case_as_written_on_every_system(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, "src", "Generated"))
            for rel in ("src/Latest.java", "src/LoanTest.java", "src/Generated/Api.java"):
                open(os.path.join(d, *rel.split("/")), "w").close()
            self.assertEqual(sorted(L.source_files(d, exclude=["**/*Test.*", "**/generated/**"])),
                             ["src/Generated/Api.java", "src/Latest.java"])
            self.assertEqual(L.source_files(d, include=["src/generated/**"]), [])


if __name__ == "__main__":
    unittest.main(verbosity=1)
