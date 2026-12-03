# ZooSchem outline: what a codebase holds, for making its map.
#   python3 outline.py <code folder | map folder> [--docs <folder>]... [--folder <path>] [--limit 60]
# Without --folder: languages, folders with their counts, which folder uses which (its code names types and
# functions defined only in the other), entry points, build files and documents with their headings.
# With --folder: every type and function in the files under that path, with its line, as the map's code keys.
# A map folder (one with zooschem.json) supplies the code folder, include/exclude and the documents folder.
import argparse
import collections
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import languages  # noqa: E402

BUILD_FILES = {"package.json", "pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts",
               "Cargo.toml", "go.mod", "CMakeLists.txt", "Makefile", "meson.build", "Package.swift", "Podfile",
               "pyproject.toml", "setup.py", "requirements.txt", "Dockerfile", "docker-compose.yml",
               "docker-compose.yaml", "compose.yaml", "Procfile", "serverless.yml", "app.yaml", "Gemfile"}
BUILD_EXT = (".csproj", ".sln", ".xcodeproj", ".tf", ".vcxproj")
DOC_EXT = (".md", ".markdown", ".txt", ".adoc", ".rst")
WORD = re.compile(r"[A-Za-z_]\w*")
COMMON = {"main", "init", "test", "run", "get", "set", "start", "stop", "new", "create", "update", "delete", "close",
          "open", "read", "write", "load", "save", "error", "value", "name", "data", "self", "this", "type", "list"}


def options():
    p = argparse.ArgumentParser(description="Outline a codebase for a ZooSchem map.")
    p.add_argument("target", help="the code folder, or a map folder with zooschem.json")
    p.add_argument("--docs", action="append", default=[], help="a documents folder (more than one allowed)")
    p.add_argument("--folder", help="list the types and functions under this path (relative to the code folder)")
    p.add_argument("--include", action="append", help="only paths matching this pattern")
    p.add_argument("--exclude", action="append", help="skip paths matching this pattern")
    p.add_argument("--limit", type=int, default=60, help="the most folders to list (deeper ones are merged)")
    o = p.parse_args()
    config_path = os.path.join(o.target, "zooschem.json")
    if os.path.exists(config_path):
        with open(config_path, encoding="utf-8") as f:
            config = json.load(f)
        source, docs = config.get("source") or {}, config.get("docs") or {}
        if not source.get("root"):
            sys.exit("outline: zooschem.json has no source.root")
        o.root = os.path.normpath(os.path.join(o.target, source["root"]))
        o.include, o.exclude = o.include or source.get("include"), o.exclude or source.get("exclude")
        if docs.get("root") and not o.docs:
            o.docs = [os.path.normpath(os.path.join(o.target, docs["root"]))]
    else:
        o.root = os.path.normpath(o.target)
    return o


def declarations(root, files):
    """file -> [(key, line)], definitions only where a file has both (a header's declaration and its body)."""
    out = {}
    for rel in files:
        best = {}
        for key, line, definition in languages.symbols(languages.read_text(os.path.join(root, rel)), languages.language_of(rel)):
            if key not in best or (definition and not best[key][1]):
                best[key] = (line, definition)
        out[rel] = sorted(((k, v[0]) for k, v in best.items()), key=lambda kv: kv[1])
    return out


def folder_of(rel, depth):
    parts = rel.split("/")[:-1]
    return "/".join(parts[:depth]) if depth is not None else "/".join(parts)


def grouping(files, limit):
    """The deepest folder depth at which the folders holding code number no more than limit."""
    depth = max((rel.count("/") for rel in files), default=0)
    while depth > 0 and len({folder_of(r, depth) for r in files}) > limit:
        depth -= 1
    return depth


def code_words(root, rel):
    """The identifiers in a file's code, without comments and strings."""
    lang, text = languages.language_of(rel), languages.read_text(os.path.join(root, rel))
    if lang in ("python", "lua"):
        mark = "#" if lang == "python" else "--"
        text = "\n".join(re.sub(r"(\"[^\"]*\"|'[^']*')", '""', line).split(mark)[0] for line in text.split("\n"))
    else:
        strip = languages.Stripper(lang)
        text = "\n".join(strip(line) for line in text.split("\n"))
    return set(WORD.findall(text))


def telling(name):
    """A name that, found in other code, most likely means this declaration: Capitalized, camelCase, snake_case or
    long. Short lowercase words (path, walk, part) are mostly local variables elsewhere."""
    return (len(name) >= 4 and name.lower() not in COMMON
            and (name != name.lower() or "_" in name.strip("_") or any(c.isdigit() for c in name) or len(name) >= 9))


def uses(root, files, decls, depth):
    """folder -> Counter of the other folders whose names its code uses, with examples of the names."""
    owner = collections.defaultdict(set)
    for rel, keys in decls.items():
        for key, _ in keys:
            name = key.split(".")[0].split(":")[-1]
            if telling(name):
                owner[name].add(folder_of(rel, depth))
    unique = {name: next(iter(fs)) for name, fs in owner.items() if len(fs) == 1}
    found = collections.defaultdict(lambda: collections.defaultdict(set))
    for rel in files:
        here = folder_of(rel, depth)
        for word in code_words(root, rel) & unique.keys():
            if unique[word] != here:
                found[here][unique[word]].add(word)
    return found


def entry_points(root, files, decls):
    out = []
    for rel in files:
        for key, line in decls[rel]:
            if key.split(".")[-1] == "main":
                out.append("%s:%d %s" % (rel, line, key))
        if rel.endswith(".py") and "__main__" in languages.read_text(os.path.join(root, rel)):
            out.append(rel + " (runs as a script)")
    return out


def build_files(root):
    out = []
    for folder, dirs, names in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d not in languages.SKIP_DIRS and not d.startswith("."))
        for name in sorted(names + [d for d in dirs if d.endswith(BUILD_EXT)]):
            if name in BUILD_FILES or name.endswith(BUILD_EXT):
                out.append(os.path.relpath(os.path.join(folder, name), root).replace(os.sep, "/"))
    return out


def documents(root, doc_roots):
    """(path, headings) for README-like files at the code root and every document under the docs folders."""
    found = [(root, os.path.join(root, f)) for f in sorted(os.listdir(root))
             if f.lower().endswith(DOC_EXT) and os.path.isfile(os.path.join(root, f))]
    for d in doc_roots:
        for folder, dirs, names in os.walk(d):
            dirs[:] = sorted(x for x in dirs if x not in languages.SKIP_DIRS and not x.startswith("."))
            found += [(d, os.path.join(folder, n)) for n in sorted(names) if n.lower().endswith(DOC_EXT)]
    out, seen = [], set()
    for base, path in found:
        if os.path.realpath(path) in seen:
            continue
        seen.add(os.path.realpath(path))
        heads = [re.sub(r"^[#=]+\s*", "", line).strip() for line in languages.read_text(path).split("\n")
                 if re.match(r"^(#{1,3}|={1,3}) \S", line)]
        out.append((os.path.relpath(path, base).replace(os.sep, "/"), base, heads))
    return out


def overview(o, files, decls):
    langs = collections.Counter(languages.language_of(r) for r in files)
    total = sum(len(v) for v in decls.values())
    print("Outline of %s: %d source files (%s), %d types and functions" % (
        o.root, len(files), ", ".join("%s %d" % kv for kv in langs.most_common()), total))
    depth = grouping(files, o.limit)
    folders = collections.OrderedDict()
    for rel in files:
        f = folders.setdefault(folder_of(rel, depth) or ".", [0, 0, 0])
        f[0] += 1
        for key, _ in decls[rel]:
            f[1 if "." not in key.split(":")[-1] else 2] += 1
    print("\nFolders%s: files, top-level names (types and free functions), members" % (
        " (merged to depth %d)" % depth if depth < max(r.count("/") for r in files) else ""))
    for name, (n, top, members) in folders.items():
        print("  %-60s %4d %5d %6d" % (name + "/", n, top, members))
    found = uses(o.root, files, decls, depth)
    if found:
        print("\nUses: a folder's code names types or functions defined only in another folder")
        for here in sorted(found):
            row = sorted(found[here].items(), key=lambda kv: -len(kv[1]))
            print("  %s/ -> %s%s" % (here or ".", "; ".join(
                "%s/ (%d: %s)" % (there or ".", len(ws), ", ".join(sorted(ws)[:3])) for there, ws in row[:6]),
                "; and %d more folders" % (len(row) - 6) if len(row) > 6 else ""))
    entries = entry_points(o.root, files, decls)
    if entries:
        print("\nEntry points:\n  " + "\n  ".join(entries[:40]))
    builds = build_files(o.root)
    if builds:
        print("\nBuild and deploy files:\n  " + "\n  ".join(builds[:60]))
    docs = documents(o.root, o.docs)
    if docs:
        print("\nDocuments (path relative to its folder: headings):")
        for path, base, heads in docs[:80]:
            shown = "; ".join(heads[:14]) + (" …" if len(heads) > 14 else "")
            print("  %s [%s]: %s" % (path, base, shown or "(no headings)"))
    print("\nNext: --folder <path> lists a folder's types and functions with their lines (the map's code keys).")


def detail(o, files, decls):
    prefix = o.folder.strip("/") + "/" if o.folder.strip("/") not in ("", ".") else ""
    chosen = [r for r in files if r.startswith(prefix)]
    if not chosen:
        sys.exit("outline: no source files under " + o.folder)
    # The keys build.py gives these lines: a name defined in several files keeps its path ("a/b.go:helper").
    code, all_files = languages.scan(o.root, o.include, o.exclude)
    key_of = {(all_files[i], line): key for key, (i, line) in code.items()}
    print("Code keys under %s, as a node's \"code\" names them: Type :line { member:line, … }" % (prefix or "."))
    for rel in chosen:
        print(rel)
        lines, rows = dict(decls[rel]), collections.OrderedDict()
        for key, line in decls[rel]:
            owner = key.rsplit(".", 1)[0] if "." in key else None
            real = key_of.get((rel, line), key)
            if owner in lines:
                rows.setdefault(owner, []).append("%s:%d" % (key[len(owner) + 1:], line) + (" (key %s)" % real if real != key else ""))
            else:
                rows.setdefault(key, [])
        for key, members in rows.items():
            real = key_of.get((rel, lines[key]), key) if key in lines else key
            print("  %s :%d%s" % (real, lines.get(key, 0), ("  { " + ", ".join(members) + " }") if members else ""))


def main():
    o = options()
    if not os.path.isdir(o.root):
        sys.exit("outline: no folder " + o.root)
    files = languages.source_files(o.root, o.include, o.exclude)
    if not files:
        sys.exit("outline: no source files in a supported language under " + o.root)
    decls = declarations(o.root, files)
    detail(o, files, decls) if o.folder else overview(o, files, decls)


if __name__ == "__main__":
    main()
