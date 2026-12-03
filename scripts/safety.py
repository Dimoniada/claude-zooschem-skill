# ZooSchem safety net for /zooschem:set: backups, a patch and undo, with or without git.
#   python3 safety.py begin <map dir> [--dry-run] <file> ...   back up the files the change will touch
#   python3 safety.py add <map dir> <file> ...                  back up more files into the open change
#   python3 safety.py finish <map dir>                          write change.patch; on a dry run, put every file back
#   python3 safety.py undo <map dir> [<name>] [--force]         put the files back as they were before the change
#   python3 safety.py list <map dir>
# A change's backups live in <map>/.zooschem/backups/<date-time>/: the files as they were, manifest.json and
# change.patch. The map's own files (zooschem.json, the model files, edits.json) are always backed up too, since
# /zooschem:set folds the change into them. A file that didn't exist is deleted again by undo. Undo refuses to
# overwrite a file that changed after finish, unless --force.
import argparse
import datetime
import difflib
import hashlib
import json
import os
import shutil
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import build  # noqa: E402


def folder(map_dir):
    return os.path.join(map_dir, ".zooschem", "backups")


def changes_in(map_dir):
    """(name, manifest) of every change, oldest first."""
    out, base = [], folder(map_dir)
    for name in sorted(os.listdir(base)) if os.path.isdir(base) else []:
        path = os.path.join(base, name, "manifest.json")
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                out.append((name, json.load(f)))
    return out


def write_manifest(map_dir, name, manifest):
    with open(os.path.join(folder(map_dir), name, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)


def digest(path):
    if not os.path.exists(path):
        return None
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def map_files(map_dir):
    with open(os.path.join(map_dir, "zooschem.json"), encoding="utf-8") as f:
        config = json.load(f)
    return [os.path.join(map_dir, n) for n in ["zooschem.json", "edits.json"] + build.model_files(config)]


def back_up(map_dir, name, manifest, paths):
    known = {f["path"] for f in manifest["files"]}
    for path in paths:
        path = os.path.abspath(path)
        if path in known:
            continue
        known.add(path)
        entry = {"path": path, "existed": os.path.isfile(path), "copy": "files/%04d" % len(manifest["files"])}
        if entry["existed"]:
            target = os.path.join(folder(map_dir), name, entry["copy"])
            os.makedirs(os.path.dirname(target), exist_ok=True)
            shutil.copy2(path, target)
        manifest["files"].append(entry)


def open_change(map_dir):
    found = [(n, m) for n, m in changes_in(map_dir) if not m.get("finished")]
    return found[-1] if found else (None, None)


def begin(map_dir, paths, dry_run):
    name, _ = open_change(map_dir)
    if name:
        sys.exit("safety: change %s is still open; finish or undo it first" % name)
    name = base = datetime.datetime.now().strftime("%Y-%m-%d-%H%M%S")
    n = 2
    while os.path.exists(os.path.join(folder(map_dir), name)):
        name, n = "%s-%d" % (base, n), n + 1
    os.makedirs(os.path.join(folder(map_dir), name))
    ignore = os.path.join(map_dir, ".zooschem", ".gitignore")
    if not os.path.exists(ignore):
        with open(ignore, "w") as f:
            f.write("*\n")
    manifest = {"started": datetime.datetime.now().isoformat(timespec="seconds"), "dry_run": dry_run, "finished": False, "files": []}
    back_up(map_dir, name, manifest, map_files(map_dir) + paths)
    write_manifest(map_dir, name, manifest)
    print("Backed up %d files to %s%s" % (sum(f["existed"] for f in manifest["files"]), os.path.abspath(os.path.join(folder(map_dir), name)),
                                          " (dry run: finish puts them back)" if dry_run else ""))


def add(map_dir, paths):
    name, manifest = open_change(map_dir)
    if not name:
        sys.exit("safety: no open change; begin one first")
    before = len(manifest["files"])
    back_up(map_dir, name, manifest, paths)
    write_manifest(map_dir, name, manifest)
    print("Backed up %d more files into %s" % (len(manifest["files"]) - before, name))


def text_of(path):
    if not path or not os.path.exists(path):
        return []
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read().splitlines(keepends=True)


def restore(map_dir, name, manifest):
    for f in manifest["files"]:
        if f["existed"]:
            os.makedirs(os.path.dirname(f["path"]), exist_ok=True)
            shutil.copy2(os.path.join(folder(map_dir), name, f["copy"]), f["path"])
        elif os.path.exists(f["path"]):
            os.remove(f["path"])


def finish(map_dir):
    name, manifest = open_change(map_dir)
    if not name:
        sys.exit("safety: no open change to finish")
    root = os.path.commonpath([os.path.dirname(f["path"]) for f in manifest["files"]])
    patch, changed = [], []
    for f in manifest["files"]:
        rel = os.path.relpath(f["path"], root).replace(os.sep, "/")
        old = text_of(os.path.join(folder(map_dir), name, f["copy"]) if f["existed"] else None)
        new = text_of(f["path"])
        diff = list(difflib.unified_diff(old, new, "a/" + rel if f["existed"] else "/dev/null",
                                         "b/" + rel if os.path.exists(f["path"]) else "/dev/null"))
        if diff:
            changed.append(rel)
            patch += [line if line.endswith("\n") else line + "\n\\ No newline at end of file\n" for line in diff]
    path = os.path.abspath(os.path.join(folder(map_dir), name, "change.patch"))
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("# ZooSchem change %s; paths are relative to %s\n" % (name, root))
        fh.writelines(patch)
    manifest["finished"], manifest["root"], manifest["changed"] = True, root, changed
    manifest["after"] = {f["path"]: digest(f["path"]) for f in manifest["files"]}
    if manifest.get("dry_run"):
        restore(map_dir, name, manifest)
        manifest["undone"] = True
    write_manifest(map_dir, name, manifest)
    print("%d files changed; the patch is %s%s" % (len(changed), path, "; dry run, so every file is back as it was" if manifest.get("dry_run") else ""))
    for rel in changed:
        print("  " + rel)


def undo(map_dir, wanted, force):
    found = [(n, m) for n, m in changes_in(map_dir) if not m.get("undone") and (wanted is None or n == wanted)]
    if not found:
        sys.exit("safety: no change to undo" + (" named " + wanted if wanted else ""))
    name, manifest = found[-1]
    moved = [f["path"] for f in manifest["files"] if manifest.get("finished") and digest(f["path"]) != manifest["after"].get(f["path"])]
    if moved and not force:
        sys.exit("safety: these files changed after the change was made; --force puts them back anyway:\n  " + "\n  ".join(moved))
    restore(map_dir, name, manifest)
    manifest["undone"], manifest["finished"] = True, True
    write_manifest(map_dir, name, manifest)
    print("Undid change %s: %d files put back as they were" % (name, len(manifest["files"])))


def list_changes(map_dir):
    for name, m in changes_in(map_dir):
        state = "undone" if m.get("undone") else "made" if m.get("finished") else "open"
        print("%s  %s%s  %d files%s" % (name, state, ", dry run" if m.get("dry_run") else "", len(m["files"]),
                                        "  " + ", ".join(m.get("changed", [])[:6]) if m.get("changed") else ""))


def main():
    p = argparse.ArgumentParser(description="Backups, a patch and undo for /zooschem:set.")
    p.add_argument("action", choices=["begin", "add", "finish", "undo", "list"])
    p.add_argument("map_dir")
    p.add_argument("rest", nargs="*", help="begin, add: files the change will touch; undo: a change's name")
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--force", action="store_true")
    o = p.parse_intermixed_args()
    if o.action == "begin":
        begin(o.map_dir, o.rest, o.dry_run)
    elif o.action == "add":
        add(o.map_dir, o.rest)
    elif o.action == "finish":
        finish(o.map_dir)
    elif o.action == "undo":
        undo(o.map_dir, o.rest[0] if o.rest else None, o.force)
    else:
        list_changes(o.map_dir)


if __name__ == "__main__":
    main()
