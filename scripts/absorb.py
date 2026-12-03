# ZooSchem absorb: python3 absorb.py <map dir> (<id> ... | --all)
# Once /zooschem:set has made changes in the code, folds them into the model and takes them out of edits.json, so
# the map shows them as they now are and their ✎ badges go. The ids are those changes.py lists: a box's id for
# its changes (added, renamed, kind, attributes, link target, lifelines, note, removed), an arrow's id or key.
# Ids stay as they are, so an added box keeps its place, size, colors, bookmarks and answers. Places, sizes and
# colors stay in edits.json; a removed box's edits go with it.
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from changes import Map, pending, seq_lines, drawn_key  # noqa: E402

FIELDS = ("kind", "sub", "attrs", "target", "code")
LAYOUT = ("boxes", "bends", "labels")


def subtree_end(nodes, i):
    """The index after a node's last descendant in a file's node list (where a new child goes)."""
    at = next(k for k, d in enumerate(nodes) if d["id"] == i)
    inside = {i}
    k = at + 1
    while k < len(nodes) and nodes[k].get("parent") in inside:
        inside.add(nodes[k]["id"])
        k += 1
    return k


def rename_line(line, renamed):
    head, sep, rest = line.partition(": ")
    if " > " not in head:
        return line
    a, b = head.split(" > ", 1)
    return "%s > %s%s%s" % (renamed.get(a, a), renamed.get(b, b), sep, rest)


def drop_keys(m, ids):
    """Removes every edit of these boxes (they are gone from the model), arrows inside them included."""
    e = m.edits
    for part in ("text", "props", "seq", "changes", "answers", "removed", "nodes"):
        for i in ids:
            e[part].pop(i, None)
    prefixes = tuple(i + "#" for i in ids)
    for part in ("props", "notes", "removed"):
        for k in [k for k in e[part] if k.startswith(prefixes)]:
            del e[part][k]
    for part in LAYOUT:
        for lens in (e.get(part) or {}).values():
            for k in [k for k in lens if k in ids or k.startswith(prefixes)]:
                del lens[k]


def absorb(m, ids):
    """Folds the changes of these ids into the model; returns what was done, line by line."""
    done, e = [], m.edits
    wanted = set(ids)
    unknown = wanted - {c["id"] for c in pending(m)}
    if unknown:
        sys.exit("absorb: no change for code has the id %s (changes.py lists them)" % ", ".join(sorted(unknown)))
    first = m.files[0]
    # Added boxes, parents before children: each becomes a model node with the same id, next to its parent.
    added = [i for i in m.added if i in wanted]
    for i in sorted(added, key=lambda i: m.path(i).count("›")):
        d, p, tx = m.added[i], e["props"].get(i) or {}, e["text"].get(i) or {}
        if d["parent"] in m.added:
            sys.exit("absorb: %s is inside %s, which is still only in the map; absorb that one too" % (i, d["parent"]))
        node = {"id": i, "parent": d["parent"], "kind": p.get("kind", d["kind"]), "title": tx.get("title", d.get("title", ""))}
        for k in ("sub", "target"):
            if d.get(k) or p.get(k):
                node[k] = p.get(k, d.get(k))
        if tx.get("text", d.get("text")):
            node["text"] = tx.get("text", d.get("text"))
        if p.get("attrs"):
            node["attrs"] = p["attrs"]
        if p.get("code"):
            node["code"] = p["code"]
        if e["seq"].get(i):
            node["seq"] = seq_lines(e["seq"][i])
        name = m.file_of.get(d["parent"], first)
        nodes = m.data[name]["nodes"]
        nodes.insert(subtree_end(nodes, d["parent"]) if d["parent"] in m.file_of else len(nodes), node)
        m.by_id[i], m.file_of[i] = node, name
        del e["nodes"][i]
        for part in ("text", "seq", "changes"):
            e[part].pop(i, None)
        keep = {k: v for k, v in p.items() if k not in FIELDS}
        if keep:
            e["props"][i] = keep
        else:
            e["props"].pop(i, None)
        done.append("added %s to %s" % (i, name))
    m.added = {k: v for k, v in m.added.items() if k not in wanted}
    # Changes to model boxes: their new title, kind, attributes, target and lifelines go into the model.
    renamed = {}
    for i in [i for i in wanted if i in m.by_id and i not in added and e["removed"].get(i) is not True]:
        node, p, tx = m.by_id[i], e["props"].get(i) or {}, e["text"].get(i) or {}
        if "title" in tx and tx["title"] != node.get("title"):
            renamed[node.get("title")] = tx["title"]
        for k in ("title", "text"):
            if k in tx:
                node[k] = tx.pop(k)
        if not tx:
            e["text"].pop(i, None)
        for k in FIELDS:
            if k in p:
                v = p.pop(k)
                if v in ("", None, []):
                    node.pop(k, None)
                else:
                    node[k] = v
        if not p:
            e["props"].pop(i, None)
        if i in e["seq"]:
            node["seq"] = seq_lines(e["seq"].pop(i))
            if not node["seq"]:
                del node["seq"]
        e["changes"].pop(i, None)
        done.append("updated " + i)
    # Lifelines name their boxes by title, so they follow a rename.
    if renamed:
        for data in m.data.values():
            for d in data["nodes"]:
                if d.get("seq"):
                    d["seq"] = [rename_line(line, renamed) for line in d["seq"]]
    # Removed boxes leave the model with everything inside them and every edge to them.
    for i in [i for i in wanted if "#" not in i and e["removed"].get(i) is True]:
        gone, grew = {i}, True
        while grew:
            more = {d["id"] for d in m.by_id.values() if d.get("parent") in gone} - gone
            grew, gone = bool(more), gone | more
        for data in m.data.values():
            data["nodes"] = [d for d in data["nodes"] if d["id"] not in gone]
            data["edges"] = [x for x in data["edges"] if x["from"] not in gone and x["to"] not in gone]
        refs = sorted(d["id"] for d in m.by_id.values() if d.get("target") in gone and d["id"] not in gone)
        for g in gone:
            m.by_id.pop(g, None)
        drop_keys(m, gone)
        done.append("removed %s (%d boxes)%s" % (i, len(gone), "; these refs point at it now: " + ", ".join(refs) if refs else ""))
    # Arrows: an added one joins the model with its id (so its bends stay); a removed one takes its model edges along.
    for k in [k for k in wanted if k in e["edges"]]:
        a = e["edges"].pop(k)
        edge = {"id": k, "from": a["from"], "to": a["to"]}
        for f in ("label", "type", "lens"):
            if a.get(f):
                edge[f] = a[f]
        m.data[m.file_of.get(a["from"], first)]["edges"].append(edge)
        done.append("added arrow " + k)
    for k in [k for k in wanted if "#" in k and k in e["removed"]]:
        for data in m.data.values():
            data["edges"] = [x for x in data["edges"] if drawn_key(m, x) != k]
        del e["removed"][k]
        for part in LAYOUT:
            for lens in (e.get(part) or {}).values():
                lens.pop(k, None)
        e["notes"].pop(k, None)
        done.append("removed arrow " + k)
    return done


def main():
    p = argparse.ArgumentParser(description="Fold changes made in the code into a ZooSchem map's model.")
    p.add_argument("map_dir")
    p.add_argument("ids", nargs="*", help="the changes made, by id (as changes.py lists them)")
    p.add_argument("--all", action="store_true", help="every change for code")
    o = p.parse_args()
    m = Map(o.map_dir)
    ids = sorted({c["id"] for c in pending(m)}) if o.all else o.ids
    if not ids:
        sys.exit("absorb: name the changes made (their ids), or --all")
    for line in absorb(m, ids):
        print(line)
    m.save_model()
    m.save_edits()
    left = len(pending(Map(o.map_dir)))
    print("Changes for code still in the map: %d. Next: give new boxes their code keys, then check_model.py and build.py." % left)


if __name__ == "__main__":
    main()
