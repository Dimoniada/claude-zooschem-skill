# ZooSchem changes for code: python3 changes.py <map dir>
# Lists the edits made in the map that ask the code to change, the same ones the viewer marks with ✎:
# added and removed boxes and arrows, new titles, kinds, attributes, link targets and lifelines, and "Change for
# code" notes. Each comes with what it was, what it is now, where it sits and where its code is, so a plan can
# be made from it. Places, sizes, colors and descriptions are edits of the map only and are not listed.
import argparse
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import build  # noqa: E402

ADDED_ID = re.compile(r"^u-[a-z]+-[a-z0-9]+$")


class Map:
    """A map folder: its config, its model files with their nodes and edges, its edits and its code links."""

    def __init__(self, map_dir):
        self.dir = map_dir
        with open(os.path.join(map_dir, "zooschem.json"), encoding="utf-8") as f:
            self.config = json.load(f)
        self.files = build.model_files(self.config)
        if not self.files:
            sys.exit("zooschem.json names no model files: /zooschem:set works on maps made by /zooschem:get (model.json)")
        self.data = {}
        for name in self.files:
            path = os.path.join(map_dir, name)
            self.data[name] = {"nodes": [], "edges": []}
            if os.path.exists(path):
                with open(path, encoding="utf-8") as f:
                    self.data[name] = json.load(f)
        self.by_id, self.file_of = {}, {}
        for name, data in self.data.items():
            data.setdefault("nodes", [])
            data.setdefault("edges", [])
            for d in data["nodes"]:
                self.by_id[d["id"]], self.file_of[d["id"]] = d, name
        self.edits_path = os.path.join(map_dir, "edits.json")
        self.edits = {}
        if os.path.exists(self.edits_path):
            with open(self.edits_path, encoding="utf-8") as f:
                self.edits = json.load(f) or {}
        for part in ("nodes", "edges", "removed", "props", "seq", "text", "changes", "answers", "notes"):
            self.edits.setdefault(part, {})
        self.added = {k: v for k, v in self.edits["nodes"].items() if ADDED_ID.match(k) and isinstance(v, dict)}
        source = self.config.get("source") or {}
        self.code, self.code_files = build.source_links(map_dir, source)[:2] if source else ({}, [])
        self.code_root = os.path.abspath(os.path.join(map_dir, source["root"])) if source.get("root") else None

    def node(self, i):
        return self.by_id.get(i) or self.added.get(i)

    def parent(self, i):
        return (self.node(i) or {}).get("parent")

    def title(self, i):
        d = self.node(i) or {}
        return (self.edits["text"].get(i) or {}).get("title", d.get("title", i))

    def path(self, i):
        out, p = [], self.parent(i)
        while p:
            out.insert(0, self.title(p))
            p = self.parent(p)
        return " › ".join(out[1:] if len(out) > 1 else out)

    def removed(self, i):
        while i:
            if self.edits["removed"].get(i) is True:
                return True
            i = self.parent(i)
        return False

    def where(self, key):
        """A code key's file and line, as 'path:line'."""
        v = self.code.get(key)
        if v is None:
            return None
        return "%s:%d" % (self.code_files[v[0]], v[1]) if isinstance(v, list) else "%s:%d" % ((self.config.get("source") or {}).get("file", "?"), v)

    def kids(self, i):
        return [d["id"] for d in self.by_id.values() if d.get("parent") == i] + [k for k, d in self.added.items() if d.get("parent") == i]

    def save_edits(self):
        tmp = self.edits_path + ".tmp"
        clean = {k: v for k, v in self.edits.items() if v not in ({}, None) or k in ("v",)}
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(clean, f, ensure_ascii=False, indent=1, sort_keys=True)
            f.write("\n")
        os.replace(tmp, self.edits_path)

    def save_model(self):
        for name, data in self.data.items():
            with open(os.path.join(self.dir, name), "w", encoding="utf-8") as f:
                f.write(model_text(data))


def model_text(data):
    """A model file as /zooschem:get writes it: one node and one edge per line."""
    rows = lambda items: ",\n".join(json.dumps(x, ensure_ascii=False) for x in items)
    return '{\n"nodes": [\n' + rows(data["nodes"]) + '\n],\n"edges": [\n' + rows(data["edges"]) + "\n]\n}\n"


def seq_lines(spec):
    """A lifeline edit's messages as seq lines."""
    out = []
    for m in (spec or {}).get("msgs", []):
        if m.get("ref"):
            out.append("ref " + m["ref"])
        elif m.get("from") and m.get("to"):
            out.append("%s > %s: %s" % (m["from"].strip(), m["to"].strip(), (m.get("label") or "").strip() or "calls"))
    return out


def drawn_key(m, e):
    """The key the viewer gives a model edge where it is drawn (between the boxes that share a parent)."""
    parent = {i: m.parent(i) for i in list(m.by_id) + list(m.added)}
    ends = build.sibling_ends(e["from"], e["to"], parent)
    if not ends:
        return None
    return parent[ends[0]] + "#" + (e.get("id") or ends[0] + ">" + ends[1] + ("|" + e["label"] if e.get("label") else ""))


def pending(m):
    """Every change for code, in model order: dicts with id, what, and the details the plan needs."""
    out, props = [], m.edits["props"]
    for i in list(m.by_id) + list(m.added):
        if m.removed(m.parent(i)):
            continue
        d, p = m.node(i), props.get(i) or {}
        base = {"id": i, "kind": p.get("kind", d.get("kind")), "title": m.title(i), "in": m.path(i)}
        if m.edits["removed"].get(i) is True:
            out.append(dict(base, what="removed", code=m.where(d.get("code")), inside=[k for k in m.kids(i)]))
            continue
        if i in m.added:
            near = [m.where(m.by_id[k].get("code")) for k in m.kids(d["parent"]) if k in m.by_id and m.by_id[k].get("code")]
            out.append(dict(base, what="added", text=(m.edits["text"].get(i) or {}).get("text", d.get("text", "")),
                            parent=d["parent"], parent_code=m.where((m.node(d["parent"]) or {}).get("code")),
                            near=[x for x in near if x][:4], attrs=p.get("attrs"), seq=seq_lines(m.edits["seq"].get(i)) or None,
                            note=m.edits["changes"].get(i)))
            continue
        code = m.where(d.get("code"))
        title = (m.edits["text"].get(i) or {}).get("title")
        if title is not None and title != d.get("title"):
            out.append(dict(base, what="renamed", before=d.get("title"), after=title, code=code))
        for field in ("kind", "attrs", "target"):
            if field in p and p[field] != d.get(field):
                out.append(dict(base, what=field, before=d.get(field), after=p[field], code=code))
        if i in m.edits["seq"]:
            before = d.get("seq") or []
            after = seq_lines(m.edits["seq"][i])
            if after != before:
                out.append(dict(base, what="lifelines", before=before, after=after, code=code))
        if m.edits["changes"].get(i):
            out.append(dict(base, what="note", note=m.edits["changes"][i], code=code))
    for k, e in m.edits["edges"].items():
        if isinstance(e, dict) and m.node(e.get("from")) and m.node(e.get("to")) and not m.removed(e["from"]) and not m.removed(e["to"]):
            out.append({"id": k, "what": "arrow added", "title": "%s → %s" % (m.title(e["from"]), m.title(e["to"])),
                        "label": e.get("label") or "", "type": e.get("type", "use"), "from": e["from"], "to": e["to"],
                        "in": m.title(e["owner"]) if m.node(e.get("owner")) else ""})
    model_edges = [e for data in m.data.values() for e in data["edges"]]
    for k in m.edits["removed"]:
        if "#" not in k:
            continue
        hits = [e for e in model_edges if drawn_key(m, e) == k]
        if hits:
            out.append({"id": k, "what": "arrow removed", "title": "%s → %s" % (m.title(hits[0]["from"]), m.title(hits[0]["to"])),
                        "label": hits[0].get("label", ""), "edges": [(e["from"], e["to"]) for e in hits], "in": m.title(k.split("#")[0])})
    return out


WORDS = {"added": "Added", "removed": "Removed", "renamed": "Renamed", "kind": "Kind changed", "attrs": "Attributes changed",
         "target": "Links elsewhere", "lifelines": "Lifelines changed", "note": "Change for code",
         "arrow added": "Arrow added", "arrow removed": "Arrow removed"}


def describe(c):
    lines = ["%s: %s (%s)%s" % (WORDS[c["what"]], c["title"], c["id"], " · " + c["kind"] if c.get("kind") else "")]
    if c.get("in"):
        lines.append("in " + c["in"])
    for key, label in (("before", "was"), ("after", "now"), ("text", "description"), ("note", "note"), ("label", "label"),
                       ("code", "code"), ("parent_code", "parent's code"), ("near", "its siblings' code"),
                       ("attrs", "attributes"), ("seq", "lifelines"), ("inside", "with what is inside"), ("edges", "model edges")):
        v = c.get(key)
        if v in (None, "", []):
            continue
        if isinstance(v, list):
            v = "; ".join(" > ".join(x) if isinstance(x, (list, tuple)) else str(x) for x in v)
        lines.append("%s: %s" % (label, v))
    return lines


def main():
    p = argparse.ArgumentParser(description="List the changes for code made in a ZooSchem map.")
    p.add_argument("map_dir")
    o = p.parse_args()
    m = Map(o.map_dir)
    if not os.path.exists(m.edits_path):
        sys.exit("No edits.json in %s. Edits are saved there when the map is served with serve.py; a page opened from disk "
                 "keeps them in that browser." % o.map_dir)
    found = pending(m)
    print("Changes for code in %s: %d%s" % (o.map_dir, len(found), "" if found else " (nothing to do)"))
    if m.code_root:
        print("Code root: " + m.code_root)
    for n, c in enumerate(found, 1):
        first, *rest = describe(c)
        print("\n%d. %s" % (n, first))
        for line in rest:
            print("   " + line)


if __name__ == "__main__":
    main()
