# ZooSchem map check: python3 check_model.py [<map dir>] [--coverage] [--clear <id> ...]   (map dir default: docs/architecture-map/ in the current project)
# Checks the map's model files (zooschem.json "model") against what the viewer needs, then reports what an update
# must handle: answers typed into the map, code links whose code is gone, code files that are not on the map,
# and edits made in the map. Exits with 1 when the model has errors (build.py would fail or draw it wrong).
#   --coverage       list every source file that no box links to, with its names
#   --clear <id>...  remove the answers to these boxes from edits.json, once applied to the model
import argparse
import collections
import difflib
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import build  # noqa: E402

HOLDS = {
    "world": {"actor", "system", "external"},
    "system": {"container"},
    "container": {"component"},
    "component": {"class", "flow", "machine", "start", "ref"},
    "class": {"method"},
    "flow": {"start", "action", "decision", "end", "ref"},
    "machine": {"init", "state", "end"},
}
KINDS = {"world"}.union(*HOLDS.values())
STRUCTURE = {"world", "actor", "external", "system", "container", "component", "class", "method"}
BOXES = {"actor", "external", "system", "container", "component", "class", "flow", "machine"}
FIELDS = {"id", "parent", "kind", "title", "sub", "text", "attrs", "code", "target", "seq", "doc", "docAt", "from",
          "why", "ask"}
EDGE_TYPES = {"use", "compose", "event", "flow", "transition"}
ID = re.compile(r"^[A-Za-z0-9_][\w.:/-]*$")
CROWDED = 12


class Report:
    def __init__(self):
        self.errors, self.warnings = [], []

    def error(self, where, text):
        self.errors.append("%s: %s" % (where, text))

    def warn(self, where, text):
        self.warnings.append("%s: %s" % (where, text))


def check_node(d, by_id, rep, ctx):
    i, kind = d["id"], d.get("kind")
    for f in sorted(set(d) - FIELDS):
        rep.warn(i, "unknown field %r (the viewer ignores it)" % f)
    if kind not in KINDS:
        return rep.error(i, "kind %r is not one of %s" % (kind, ", ".join(sorted(KINDS))))
    if not isinstance(d.get("title", ""), str) or (not d.get("title") and kind not in ("end", "init", "ref")):
        rep.error(i, "needs a title")
    p = d.get("parent")
    if p and p in by_id and kind not in HOLDS.get(by_id[p].get("kind"), ()):
        rep.error(i, "a %s can't be inside a %s (it holds %s)" % (
            kind, by_id[p].get("kind"), ", ".join(sorted(HOLDS.get(by_id[p].get("kind"), ()))) or "nothing"))
    if "attrs" in d and (kind != "class" or not isinstance(d["attrs"], list) or not all(isinstance(a, str) for a in d["attrs"])):
        rep.error(i, "attrs: a list of strings, on classes only")
    if "seq" in d and (kind != "action" or not isinstance(d["seq"], list) or not all(isinstance(s, str) for s in d["seq"])):
        rep.error(i, "seq: a list of strings, on action steps only")
    if kind == "ref":
        t = by_id.get(d.get("target"))
        if not t or t.get("kind") not in ("flow", "machine"):
            rep.error(i, "a ref needs a target: the id of a flow or machine")
    elif "target" in d:
        rep.error(i, "target is for ref nodes only")
    code = d.get("code")
    if code is not None:
        if not isinstance(code, str):
            rep.error(i, "code: a key string")
        elif ctx["code"] is not None and code not in ctx["code"]:
            near = difflib.get_close_matches(code, ctx["keys"], 3, 0.75)
            rep.warn(i, "code key %r is not in the source%s" % (code, "; close: " + ", ".join(near) if near else ""))
            ctx["stale"].append(i)
    if "doc" in d:
        if not ctx["docs"]:
            rep.error(i, "doc: zooschem.json has no docs.root")
        elif not os.path.isfile(os.path.join(ctx["docs"], str(d["doc"]))):
            rep.error(i, "doc %r is not a file in %s" % (d["doc"], ctx["docs"]))
    if "docAt" in d and "doc" not in d:
        rep.error(i, "docAt without doc")
    if d.get("from") not in (None, "inferred", "answer"):
        rep.error(i, "from: \"inferred\" or \"answer\"")
    if d.get("from") == "inferred" and not d.get("why"):
        rep.error(i, "from inferred needs why: the evidence")
    ask = d.get("ask")
    if ask is not None:
        if not isinstance(ask, dict) or not isinstance(ask.get("q"), str) or not ask["q"].strip():
            rep.error(i, "ask: {\"q\": question, \"guess\": best guess, \"conflict\": true if a document and the code disagree}")
        elif not isinstance(ask.get("guess", ""), str) or not isinstance(ask.get("conflict", False), bool):
            rep.error(i, "ask: guess is a string, conflict true or false")
    if kind in BOXES and not d.get("text"):
        ctx["no_text"].append(i)


def check_edges(edges, by_id, parent, rep):
    out = collections.defaultdict(list)
    for e in edges:
        where = "edge %s > %s" % (e.get("from"), e.get("to"))
        if e.get("from") not in by_id or e.get("to") not in by_id:
            rep.error(where, "both ends must be node ids")
            continue
        if e.get("type", "use") not in EDGE_TYPES:
            rep.error(where, "type %r is not one of %s" % (e.get("type"), ", ".join(sorted(EDGE_TYPES))))
        if e.get("lens") not in (None, "s", "b"):
            rep.error(where, "lens: \"s\" (Structure), \"b\" (Behavior) or none for both")
        if not build.sibling_ends(e["from"], e["to"], parent):
            rep.error(where, "one end is inside the other")
        out[e["from"]].append(e)
    return out


def check_flows(nodes, by_id, outgoing, rep):
    incoming = collections.Counter(e["to"] for es in outgoing.values() for e in es)
    kids = collections.defaultdict(list)
    for d in nodes:
        kids[d.get("parent")].append(d)
    for d in nodes:
        if d.get("kind") not in ("flow", "machine"):
            continue
        steps = kids[d["id"]]
        if not steps:
            rep.warn(d["id"], "a mechanism without steps")
        elif d["kind"] == "flow" and not any(s.get("kind") == "start" for s in steps):
            rep.warn(d["id"], "a block schema without a start")
        for s in steps:
            if s.get("kind") == "decision" and len(outgoing[s["id"]]) < 2:
                rep.warn(s["id"], "a decision with fewer than two ways out")
            if s.get("kind") not in ("start", "init") and not incoming[s["id"]]:
                rep.warn(s["id"], "no arrow leads to this step")
    for p, ks in kids.items():
        lenses = [[k for k in ks if k.get("kind") in STRUCTURE], [k for k in ks if k.get("kind") not in STRUCTURE]]
        for shown in lenses if by_id.get(p, {}).get("kind") == "component" else [ks]:
            if len(shown) > CROWDED:
                rep.warn(p or "world", "%d boxes inside; group them into more levels or leave the minor ones out" % len(shown))


def load_edits(map_dir):
    path = os.path.join(map_dir, "edits.json")
    if not os.path.exists(path):
        return path, None
    with open(path, encoding="utf-8") as f:
        return path, json.load(f)


def clear_answers(edits, path, ids):
    """Removes the answers to these boxes from edits.json, written the way serve.py writes it."""
    answers = (edits or {}).get("answers") or {}
    gone = [i for i in ids if i in answers]
    for i in gone:
        del answers[i]
    if gone:
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(edits, f, ensure_ascii=False, indent=1, sort_keys=True)
            f.write("\n")
        os.replace(tmp, path)
    missing = sorted(set(ids) - set(gone))
    print("Cleared %d answers from edits.json%s\n" % (len(gone), "; none to clear for " + ", ".join(missing) if missing else ""))


def answers_report(edits, by_id):
    answers = (edits or {}).get("answers") or {}
    waiting = [(i, by_id[i]["ask"].get("q", ""), a) for i, a in sorted(answers.items()) if (by_id.get(i) or {}).get("ask")]
    left = sorted(i for i in answers if not (by_id.get(i) or {}).get("ask"))
    if waiting:
        print("\nAnswers to apply (%d): change the map as each says, set \"from\": \"answer\", remove \"ask\", "
              "then --clear their ids" % len(waiting))
        for i, q, a in waiting:
            print("  %s\n    Q: %s\n    A: %s" % (i, q, a.replace("\n", "\n       ")))
    if left:
        print("\nAnswers in edits.json whose box has no question now (applied, or the box is gone; --clear removes "
              "them): " + ", ".join(left))


def coverage_report(ctx, nodes, full):
    if not ctx["files"]:
        return
    linked = {ctx["code"][d["code"]][0] for d in nodes if d.get("code") in ctx["code"]}
    names = collections.defaultdict(list)
    for key, (fi, _) in ctx["code"].items():
        if fi not in linked and "." not in key.split(":")[-1]:
            names[ctx["files"][fi]].append(key.split(":")[-1])
    missing = [f for i, f in enumerate(ctx["files"]) if i not in linked]
    print("\nCode files no box links to: %d of %d%s" % (len(missing), len(ctx["files"]),
                                                          "" if full or not missing else " (--coverage lists them)"))
    folders = collections.OrderedDict()
    for f in missing:
        folders.setdefault(f.rsplit("/", 1)[0] if "/" in f else ".", []).append(f)
    for folder, fs in list(folders.items())[: None if full else 12]:
        if full:
            for f in fs:
                print("  %s: %s" % (f, ", ".join(sorted(names[f])[:12]) or "(no top-level names)"))
        else:
            print("  %s/ %d files" % (folder, len(fs)))
    if not full and len(folders) > 12:
        print("  … %d more folders" % (len(folders) - 12))


def edits_report(map_dir):
    """The changes for code made in the map, as changes.py lists them and the viewer marks them with ✎."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import changes
    found = changes.pending(changes.Map(map_dir))
    if found:
        counts = collections.Counter(changes.WORDS[c["what"]].lower() for c in found)
        print("\nChanges for code made in the map, waiting for /zooschem:set (changes.py lists them): " +
              ", ".join("%d %s" % (n, w) for w, n in counts.most_common()))


def main():
    p = argparse.ArgumentParser(description="Check a ZooSchem map's model.")
    build.add_map_argument(p)
    p.add_argument("--coverage", action="store_true", help="list every code file no box links to")
    p.add_argument("--clear", nargs="+", default=[], metavar="ID", help="remove the answers to these boxes from edits.json")
    o = p.parse_args()
    o.map_dir = build.map_dir_of(p, o.map_dir)
    with open(os.path.join(o.map_dir, "zooschem.json"), encoding="utf-8") as f:
        config = json.load(f)
    files = build.model_files(config)
    if not files:
        sys.exit("check: zooschem.json names no model files (\"model\": \"model.json\")")
    rep = Report()
    nodes, edges = [], []
    for name in files:
        try:
            more = build.read_model(o.map_dir, [name])
        except (OSError, ValueError) as e:
            rep.error(name, str(e))
            continue
        nodes += more[0]
        edges += more[1]
    by_id, parent = {}, {}
    for d in nodes:
        i = d.get("id")
        if not isinstance(i, str) or not ID.match(i):
            rep.error(repr(i), "an id is letters, digits and _ . : / - (and permanent: edits are kept by id)")
            continue
        if i in by_id:
            rep.error(i, "two nodes have this id")
        by_id[i], parent[i] = d, d.get("parent")
    roots = [d for d in by_id.values() if not d.get("parent")]
    if len(roots) != 1 or roots[0].get("kind") != "world":
        rep.error("model", "exactly one node has no parent, the world (found %s)" % ([d["id"] for d in roots] or "none"))
    for d in by_id.values():
        if d.get("parent") and d["parent"] not in by_id:
            rep.error(d["id"], "no parent %r" % d["parent"])

    source = config.get("source") or {}
    code, src_files = (build.source_links(o.map_dir, source)[:2]) if source else (None, [])
    docs = config.get("docs") or {}
    ctx = {"code": code, "keys": list(code or ()), "files": src_files, "stale": [], "no_text": [],
           "docs": os.path.normpath(os.path.join(o.map_dir, docs["root"])) if docs.get("root") else None}
    for d in by_id.values():
        check_node(d, by_id, rep, ctx)
    outgoing = check_edges(edges, by_id, parent, rep)
    check_flows(list(by_id.values()), by_id, outgoing, rep)
    if not rep.errors:
        try:
            tree = build.load_model(o.map_dir, files)
            plain = sorted({q["title"] for n in build.walk(tree) if isinstance(n.get("seq"), dict)
                            for q in n["seq"]["parts"] if not q["id"]})
            if plain:
                rep.warn("lifelines", "no box has these titles, so they show as plain lifelines: " + ", ".join(plain))
        except ValueError as e:
            rep.error("build", str(e))
    if ctx["no_text"]:
        rep.warn("text", "%d boxes have no text: %s" % (len(ctx["no_text"]), ", ".join(ctx["no_text"][:10]) + (" …" if len(ctx["no_text"]) > 10 else "")))

    kinds = collections.Counter(d.get("kind") for d in by_id.values())
    s = sum(n for k, n in kinds.items() if k in STRUCTURE)
    asks = [d["ask"] for d in by_id.values() if isinstance(d.get("ask"), dict)]
    path, edits = load_edits(o.map_dir)
    if o.clear:
        clear_answers(edits, path, o.clear)
    answered = set(((edits or {}).get("answers") or {}))
    print("Map %s: %d boxes (Structure %d, Behavior %d), %d arrows" % (config.get("id"), len(by_id), s, len(by_id) - s, len(edges)))
    print("Sources: %d link to code, %d to documents, %d inferred, %d from answers" % (
        sum(1 for d in by_id.values() if d.get("code")), sum(1 for d in by_id.values() if d.get("doc")),
        sum(1 for d in by_id.values() if d.get("from") == "inferred"), sum(1 for d in by_id.values() if d.get("from") == "answer")))
    print("Questions: %d open, %d of them conflicts; %d answered in the map" % (
        sum(1 for d in by_id.values() if d.get("ask") and d["id"] not in answered),
        sum(1 for a in asks if a.get("conflict")), sum(1 for d in by_id.values() if d.get("ask") and d["id"] in answered)))
    print("Kinds: " + ", ".join("%s %d" % kv for kv in sorted(kinds.items(), key=lambda kv: str(kv[0]))))
    for title, items in (("ERRORS", rep.errors), ("Warnings", rep.warnings)):
        if items:
            print("\n%s (%d)" % (title, len(items)))
            for line in items:
                print("  " + line)
    answers_report(edits, by_id)
    coverage_report(ctx, list(by_id.values()), o.coverage)
    if edits:
        edits_report(o.map_dir)
    sys.exit(1 if rep.errors else 0)


if __name__ == "__main__":
    main()
