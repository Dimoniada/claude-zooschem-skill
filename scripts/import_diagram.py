# ZooSchem diagram import: python3 import_diagram.py <diagram file> <map folder> [--parent <id>] [--force]
# Reads Mermaid and PlantUML diagrams (a .mmd or .puml file, or the ```mermaid and ```plantuml blocks of a Markdown
# file) and writes them into the map as one more model file, imported-<file name>.json, listed in zooschem.json:
#   C4 (Mermaid C4Context/C4Container/C4Component, C4-PlantUML): actors, systems, externals, containers,
#     components and their arrows. Aliases become ids, so boxes already on the map are reused, not repeated.
#   class diagrams: classes with attributes and methods, and their arrows; namespaces and packages: components
#   flowcharts (Mermaid) and activity diagrams (PlantUML): a block schema
#   state diagrams: a state machine
#   sequence diagrams: a block schema with one step that holds the lifelines (or that step alone, into a flow)
# --parent names the box a diagram goes into: a component for class (or a container, with namespaces), flow,
# state and sequence diagrams. A map without boxes gets a scaffold: world, system, container, component.
import argparse
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import build  # noqa: E402

ID = re.compile(r"^[A-Za-z0-9_][\w.:/-]*$")
IGNORED = re.compile(r"^(classDef|class \w+(,\w+)* \w+;?$|style|linkStyle|click|direction|skinparam|!|hide|show|"
                     r"autonumber|activate|deactivate|note|end note|Note|rect|box|end box|legend|endlegend|"
                     r"caption|header|footer|scale|left to right|top to bottom|LAYOUT_|SHOW_|HIDE_|Update\w+Style|"
                     r"Add\w+Tag|Set\w+|UpdateLayoutConfig)", re.I)


def slug(text):
    return re.sub(r"[^A-Za-z0-9]+", "-", text).strip("-").lower() or "x"


def ident(text):
    """text as an id segment: kept if it already is one."""
    return text if ID.match(text) and "/" not in text else slug(text)


def unquote(s):
    s = s.strip()
    return s[1:-1] if len(s) > 1 and s[0] == s[-1] == '"' else s


# ------------------------------------------------------------------ reading diagrams

def diagrams(path):
    """(language, line number of the first line, lines, the Markdown heading above it) for each diagram in a file."""
    with open(path, encoding="utf-8") as f:
        text = f.read().split("\n")
    ext, out = os.path.splitext(path)[1].lower(), []
    if ext in (".md", ".markdown"):
        heading, i = None, 0
        while i < len(text):
            h = re.match(r"#{1,6}\s+(.*)", text[i])
            if h:
                heading = h.group(1).strip()
            fence = re.match(r"\s*(```|~~~)\s*(mermaid|plantuml|puml)\b", text[i])
            if fence:
                j = i + 1
                while j < len(text) and not text[j].strip().startswith(fence.group(1)):
                    j += 1
                out.append(("mermaid" if fence.group(2) == "mermaid" else "plantuml", i + 2, text[i + 1:j], heading))
                i = j
            i += 1
    elif ext in (".mmd", ".mermaid"):
        out.append(("mermaid", 1, text, None))
    else:
        block, first = None, 1
        for n, line in enumerate(text, 1):
            if re.match(r"\s*@start\w+", line):
                block, first = [], n + 1
            elif re.match(r"\s*@end\w+", line) and block is not None:
                out.append(("plantuml", first, block, None))
                block = None
            elif block is not None:
                block.append(line)
        if not out:
            out.append(("plantuml", 1, text, None))
    return out


def clean(lang, lines, first):
    """The diagram's lines without comments, blanks and its title, numbered: ([(line, text)], title)."""
    out, title, comment = [], None, False
    if lang == "mermaid" and lines and lines[0].strip() == "---":
        end = next((i for i in range(1, len(lines)) if lines[i].strip() == "---"), 0)
        for line in lines[1:end]:
            m = re.match(r"\s*title:\s*(.+)", line)
            title = unquote(m.group(1)) if m else title
        lines, first = lines[end + 1:], first + end + 1
    for n, raw in enumerate(lines, first):
        s = raw.strip()
        if lang == "plantuml":
            if comment or s.startswith("/'"):
                comment = "'/" not in s
                continue
            if s.startswith("'"):
                continue
        elif s.startswith("%%"):
            continue
        m = re.match(r"title\s*:?\s+(.+)$", s)
        if re.match(r"@(start|end)\w+", s):
            continue
        if m and title is None:
            title = unquote(m.group(1))
        elif s:
            out.append((n, s))
    return out, title


C4_MACRO = re.compile(r"^(Person|System|Container|Component|Rel|BiRel|Enterprise_Boundary|Boundary)\w*\s*\(")


def kind_of(lang, lines):
    if not lines:
        return None
    if lang == "mermaid":
        first = lines[0][1]
        for word, kind in (("C4", "c4"), ("flowchart", "flow"), ("graph", "flow"), ("sequenceDiagram", "seq"),
                           ("stateDiagram", "state"), ("classDiagram", "class")):
            if first.startswith(word):
                return kind
        return None
    texts = [s for _, s in lines]
    if any(C4_MACRO.match(s) for s in texts):
        return "c4"
    if any(s in ("start", "stop") or s.startswith("if (") or re.match(r"^:.*[;|<>\]}/]$", s) for s in texts):
        return "flow"
    if any("[*]" in s or re.match(r"state\s", s) for s in texts):
        return "state"
    if any(re.match(r"(abstract\s+class|abstract|class|interface|enum)\s", s) or re.search(r"<\|--|--\|>|\*--|o--|\.\.\|>", s)
           for s in texts):
        return "class"
    return "seq"


# ------------------------------------------------------------------ the boxes being made

class Model:
    def __init__(self, existing, source):
        self.existing, self.source = existing, source
        self.nodes, self.edges, self.by_id, self.reused, self.skipped, self.lang = [], [], {}, set(), [], None

    def get(self, i):
        return self.by_id.get(i) or self.existing.get(i)

    def kind(self, i):
        return (self.get(i) or {}).get("kind")

    def unique(self, base):
        i, n = base, 2
        while self.get(i):
            i, n = "%s-%d" % (base, n), n + 1
        return i

    def add(self, i, parent, kind, title, line, **more):
        """Adds a box, unless one with this id exists: then that one is used."""
        if self.get(i):
            if i in self.existing:
                self.reused.add(i)
            return i
        d = {"id": i, "parent": parent, "kind": kind, "title": title}
        d.update({k: v for k, v in more.items() if v})
        d.update(self.source(line))
        if not parent:
            del d["parent"]
        self.nodes.append(d)
        self.by_id[i] = d
        return i

    def edge(self, a, b, label=None, kind=None, lens=None):
        e = {"from": a, "to": b}
        for k, v in (("label", label), ("type", kind), ("lens", lens)):
            if v:
                e[k] = v
        self.edges.append(e)

    def skip(self, n, s):
        if not IGNORED.match(s):
            self.skipped.append((n, s))

    def world(self, title):
        roots = [d["id"] for d in list(self.existing.values()) + self.nodes if not d.get("parent")]
        return roots[0] if roots else self.add("world", None, "world", title, 0, sub="Context")

    def of_kind(self, kind):
        return [d["id"] for d in list(self.existing.values()) + self.nodes if d.get("kind") == kind]


class Skip(Exception):
    pass


def holder(m, parent, kinds, title):
    """The box a diagram goes into: --parent if it is one of kinds, else the map's only component, else a scaffold
    on an empty map."""
    if parent:
        if m.kind(parent) not in kinds:
            raise Skip("--parent %s is %s; this diagram goes into a %s" % (
                parent, "a " + m.kind(parent) if m.kind(parent) else "not on the map", " or ".join(kinds)))
        return parent
    found = m.of_kind("component")
    if len(found) == 1:
        return found[0]
    if m.existing or m.nodes:
        raise Skip("which component does it go into? --parent <id>%s" % (
            " (for example " + ", ".join(found[:6]) + ")" if found else ""))
    world = m.world(title)
    system = m.add("system", world, "system", title, 0, sub="Internal system")
    container = m.add("system.app", system, "container", "Application", 0, sub="Container")
    return m.add("system.app.main", container, "component", "Main", 0, sub="Component")


# ------------------------------------------------------------------ C4

def args_of(inner):
    out, cur, quoted = [], "", False
    for ch in inner:
        if ch == '"':
            quoted = not quoted
        elif ch == "," and not quoted:
            out.append(cur.strip())
            cur = ""
        else:
            cur += ch
    out.append(cur.strip())
    return [a for a in out if not a.startswith("$")]


def c4(m, lines, parent, title):
    world, stack = m.world(title), []

    def enclosing(kind):
        for k, i in reversed(stack):
            if k == kind:
                return i
        if parent and m.kind(parent) == kind:
            return parent
        found = m.of_kind(kind)
        if len(found) == 1:
            return found[0]
        if kind == "system":
            return m.add("system", world, "system", title, 0, sub="Internal system")
        return None

    for n, s in lines:
        if s.startswith("}"):
            if stack:
                stack.pop()
            continue
        mm = re.match(r"(\w+)\s*\((.*)\)\s*(\{)?\s*$", s)
        if not mm:
            if not re.match(r"^C4\w+$", s):
                m.skip(n, s)
            continue
        macro, a, opens = mm.group(1), args_of(mm.group(2)), mm.group(3)
        alias = ident(a[0]) if a and a[0] else None
        label = a[1] if len(a) > 1 else (a[0] if a else "")
        ext = "_Ext" in macro
        if macro.startswith(("Rel", "BiRel")):
            if len(a) >= 2:
                ends = (ident(a[1]), ident(a[0])) if "Back" in macro else (ident(a[0]), ident(a[1]))
                text = a[2] if len(a) > 2 else ""
                m.edge(ends[0], ends[1], (text + (" · " + a[3] if len(a) > 3 and a[3] else "")) or None)
            continue
        if macro in ("System_Boundary", "Container_Boundary"):
            kind = "system" if macro == "System_Boundary" else "container"
            up = world if kind == "system" else enclosing("system")
            i = m.add(alias, up, kind, label, n, sub="Internal system" if kind == "system" else "Container")
            stack.append((kind, i))
            continue
        if opens:
            stack.append(("boundary", alias))
        if macro.startswith("Person"):
            m.add(alias, world, "actor", label, n, sub="Person", text=a[2] if len(a) > 2 else None)
        elif macro.startswith("System"):
            m.add(alias, world, "external" if ext else "system", label, n,
                  sub="External system" if ext else "Internal system", text=a[2] if len(a) > 2 else None)
        elif macro.startswith(("Container", "Component")):
            kind = "container" if macro.startswith("Container") else "component"
            tech, text = (a[2] if len(a) > 2 else ""), (a[3] if len(a) > 3 else None)
            up = None if ext else enclosing("system" if kind == "container" else "container")
            if up is None and not ext:
                m.skipped.append((n, s + "  (which container? Container_Boundary or --parent)"))
            elif up is None:
                m.add(alias, world, "external", label, n, sub="External" + (" · " + tech if tech else ""), text=text)
            else:
                m.add(alias, up, kind, label, n, sub=kind.capitalize() + (" · " + tech if tech else ""), text=text)
        elif not opens:
            m.skip(n, s)


# ------------------------------------------------------------------ class diagrams

CLASS_REL = re.compile(r'^([\w.~<>]+)\s*(?:"[^"]*"\s*)?(<\|--|--\|>|<\|\.\.|\.\.\|>|\*--|--\*|o--|--o|<--|-->|<-|->|<\.\.|\.\.>|--|\.\.)'
                       r'\s*(?:"[^"]*"\s*)?([\w.~<>]+)\s*(?::\s*(.*))?$')
REL_MEANING = {"<|--": (1, "extends"), "--|>": (0, "extends"), "<|..": (1, "implements"), "..|>": (0, "implements"),
               "*--": (0, "compose"), "--*": (1, "compose"), "o--": (0, "compose"), "--o": (1, "compose"),
               "-->": (0, None), "->": (0, None), "<--": (1, None), "<-": (1, None), "..>": (0, None), "<..": (1, None),
               "--": (0, None), "..": (0, None)}


def member(text):
    text = re.sub(r"\{(static|abstract|classifier|field|method)\}\s*", "", text.strip())
    return re.sub(r"^[+\-#~]\s*", "", text).rstrip("$*").strip()


def classes(m, lines, parent, title):
    where = holder(m, parent, ["component", "container"] if parent and m.kind(parent) == "container" else ["component"], title)
    stack, ids = [], {}

    def owner():
        for k, i in reversed(stack):
            if k == "ns":
                return i
        if m.kind(where) != "component":
            return m.add(where + ".classes", where, "component", "Classes", 0, sub="Component")
        return where

    def cls(name, n, sub="class"):
        name = name.strip()
        key = re.sub(r"[~<].*", "", name)
        if key not in ids:
            shown = re.sub(r"~(.*?)~", r"<\1>", name)
            ids[key] = m.add(owner() + "." + ident(key), owner(), "class", shown, n, sub=sub)
        return ids[key]

    for n, s in lines:
        if s.startswith("classDiagram"):
            continue
        if s.startswith("}"):
            if stack:
                stack.pop()
            continue
        if stack and stack[-1][0] == "class":
            node = m.get(stack[-1][1])
            if s.startswith("<<"):
                node["sub"] = s.strip("<> ")
            elif "(" in s:
                t = member(s)
                m.add(m.unique(node["id"] + "." + ident(re.sub(r"\(.*", "", t))), node["id"], "method", t, n)
            elif not re.match(r"^[-.=_]{2,}$", s):
                node.setdefault("attrs", []).append(member(s))
            continue
        ns = re.match(r'^(namespace|package)\s+"?([\w. -]+?)"?\s*(<<\w+>>)?\s*\{$', s)
        if ns:
            name = ns.group(2).strip()
            if m.kind(where) == "component" and name.lower() in (where.lower(), m.get(where)["title"].lower()):
                stack.append(("ns", where))
                continue
            up = where if m.kind(where) == "container" else m.get(where)["parent"]
            stack.append(("ns", m.add(up + "." + ident(name), up, "component", name, n, sub="Component")))
            continue
        decl = re.match(r'^(abstract\s+class|abstract|class|interface|enum|annotation)\s+(?:"([^"]+)"\s+as\s+)?([\w.~<>]+)'
                        r'(?:\s*<<(\w+)>>)?[^{]*?(\{)?\s*$', s)
        if decl:
            word = decl.group(1).split()[0]
            i = cls(decl.group(3), n, decl.group(4) or {"abstract": "abstract class"}.get(word, word))
            if decl.group(2):
                m.get(i)["title"] = decl.group(2)
            if decl.group(5):
                stack.append(("class", i))
            continue
        note = re.match(r"^<<(\w+)>>\s+([\w.]+)$", s)
        if note:
            m.get(cls(note.group(2), n))["sub"] = note.group(1)
            continue
        one = re.match(r"^([\w.~]+)\s*:\s*(.+)$", s)
        rel = CLASS_REL.match(re.sub(r"-(up|down|left|right|u|d|l|r)-", "--", re.sub(r"\[[^\]]*\]", "", s)))
        if rel:
            a, b = cls(rel.group(1), n), cls(rel.group(3), n)
            flip, meaning = REL_MEANING[rel.group(2)]
            a, b = (b, a) if flip else (a, b)
            label = " · ".join(x for x in (meaning if meaning in ("extends", "implements") else None, rel.group(4)) if x)
            m.edge(a, b, label or None, "compose" if meaning == "compose" else None, "s")
        elif one:
            i, t = cls(one.group(1), n), member(one.group(2))
            if "(" in t:
                m.add(m.unique(i + "." + ident(re.sub(r"\(.*", "", t))), i, "method", t, n)
            else:
                m.get(i).setdefault("attrs", []).append(t)
        else:
            m.skip(n, s)


# ------------------------------------------------------------------ flows

def mechanism(m, parent, kind, title, n):
    where = holder(m, parent, ["component"], title)
    return m.add(m.unique(where + "." + slug(title)), where, kind, title, n, sub="Block schema" if kind == "flow" else "State machine")


FLOW_ARROW = re.compile(r"\s*(<?(?:-{2,}|={2,}|-\.+-)(?:>|o|x)?)\s*(?:\|([^|]*)\|)?\s*")


def flowchart(m, lines, parent, title):
    flow = mechanism(m, parent, "flow", title, lines[0][0])
    shapes, order, links = {}, [], []

    def node(token, n):
        mm = re.match(r"^([\w.-]+)\s*(.*)$", token.strip())
        if not mm:
            return None
        key, rest = mm.group(1), re.sub(r":::\w+$", "", mm.group(2)).strip()
        if key not in shapes:
            shapes[key] = [None, key, n]
            order.append(key)
        if rest:
            shape = "end" if rest.startswith(("([", "((")) else "decision" if rest.startswith("{") and not rest.startswith("{{") else "action"
            shapes[key][:2] = [shape, unquote(re.sub(r"^[\[\(\{>/\\]+|[\]\)\}/\\]+$", "", rest))]
        return key

    for n, s in lines[1:]:
        if re.match(r"^(subgraph|end$|direction)", s):
            continue
        s = re.sub(r"(--|==|-\.)\s+([^-=.>|][^>|]*?)\s+(-->|==>|\.->|---|===)", r"\3|\2|", s.rstrip(";"))
        parts = FLOW_ARROW.split(s)
        groups = [[node(t, n) for t in parts[i].split("&")] for i in range(0, len(parts), 3)]
        if any(None in g for g in groups):
            m.skip(n, s)
            continue
        for i in range(len(groups) - 1):
            label = parts[3 * i + 2]
            for a in groups[i]:
                for b in groups[i + 1]:
                    links.append((a, b, label.strip() if label else None))
    ins = {b for _, b, _ in links}
    outs = {a for a, _, _ in links}
    # A rounded terminal shape starts the flow when nothing leads to it and ends it when nothing leaves it.
    kinds = {}
    for key in order:
        kind = shapes[key][0] or "action"
        if kind == "end":
            kind = "start" if key not in ins else "end" if key not in outs else "action"
        kinds[key] = kind
    if "start" not in kinds.values():
        first = next((k for k in order if k not in ins and kinds[k] == "action"), None)
        if first:
            kinds[first] = "start"
    ids = {key: m.add(flow + "." + ident(key), flow, kinds[key], shapes[key][1], shapes[key][2]) for key in order}
    for a, b, label in links:
        m.edge(ids[a], ids[b], label, "flow")


def activity(m, lines, parent, title):
    flow = mechanism(m, parent, "flow", title, lines[0][0])
    prev, frames, count = [], [], [0]

    def step(kind, text, n):
        count[0] += 1
        i = m.add("%s.s%d" % (flow, count[0]), flow, kind, text, n)
        for a, label in prev:
            m.edge(a, i, label, "flow")
        for f in frames:
            if f.get("target") is None and f["kind"] == "repeat":
                f["target"] = i
        return i

    buffer = None
    for n, s in lines:
        if buffer is not None:
            buffer = (buffer[0], buffer[1] + " " + s)
            s = buffer[1]
            if not re.search(r"[;|<>\]}/]$", s):
                continue
            n, buffer = buffer[0], None
        if s.startswith(":"):
            if not re.search(r"[;|<>\]}/]$", s):
                buffer = (n, s)
                continue
            prev = [(step("action", s[1:-1].strip(), n), None)]
            continue
        cond = re.match(r"^(if|elseif|while|else if)\s*\((.*?)\)\s*(?:then|is)?\s*(?:\((.*?)\))?\s*$", s)
        word = s.split(" ")[0].split("(")[0]
        if s == "start":
            prev = [(step("start", "Start", n), None)]
        elif s in ("stop", "end", "kill", "detach"):
            step("end", "", n)
            prev = []
        elif cond and cond.group(1) == "if":
            d = step("decision", cond.group(2), n)
            frames.append({"kind": "if", "cur": d, "ends": [], "else": False})
            prev = [(d, cond.group(3) or "yes")]
        elif cond and cond.group(1) in ("elseif", "else if") and frames:
            f = frames[-1]
            f["ends"] += prev
            prev = [(f["cur"], "no")]
            d = step("decision", cond.group(2), n)
            f["cur"], prev = d, [(d, cond.group(3) or "yes")]
        elif word == "else" and frames:
            f = frames[-1]
            f["ends"] += prev
            f["else"] = True
            label = re.match(r"^else\s*\((.*?)\)", s)
            prev = [(f["cur"], label.group(1) if label else "no")]
        elif word == "endif" and frames:
            f = frames.pop()
            prev = f["ends"] + prev + ([] if f["else"] else [(f["cur"], "no")])
        elif cond and cond.group(1) == "while":
            d = step("decision", cond.group(2), n)
            frames.append({"kind": "while", "cur": d})
            prev = [(d, cond.group(3) or "yes")]
        elif word == "endwhile" and frames:
            f = frames.pop()
            for a, label in prev:
                m.edge(a, f["cur"], label, "flow")
            label = re.match(r"^endwhile\s*\((.*?)\)", s)
            prev = [(f["cur"], label.group(1) if label else "no")]
        elif s == "repeat":
            frames.append({"kind": "repeat", "target": None})
        elif s.startswith("repeat while") and frames:
            f = frames.pop()
            c = re.match(r"^repeat while\s*\((.*?)\)\s*(?:is\s*\((.*?)\))?(?:\s*not\s*\((.*?)\))?", s)
            d = step("decision", c.group(1) if c else "Again?", n)
            if f.get("target"):
                m.edge(d, f["target"], (c and c.group(2)) or "yes", "flow")
            prev = [(d, (c and c.group(3)) or "no")]
        elif s in ("fork", "split"):
            frames.append({"kind": "fork", "origin": prev, "ends": []})
        elif s in ("fork again", "split again") and frames:
            frames[-1]["ends"] += prev
            prev = frames[-1]["origin"]
        elif s.startswith(("end fork", "end merge", "end split")) and frames:
            f = frames.pop()
            prev = f["ends"] + prev
        elif not re.match(r"^(\|.*\||partition|group|end group|\}|detach|floating|backward|endnote|end note)", s):
            m.skip(n, s)


def states(m, lines, parent, title):
    machine = mechanism(m, parent, "machine", title, lines[0][0])
    names = {}

    def state(token, n):
        token = token.strip()
        if token == "[*]":
            return None
        key = ident(token)
        if key not in names:
            names[key] = m.add(machine + "." + key, machine, "state", token, n)
        return names[key]

    for n, s in lines:
        if s.startswith(("stateDiagram", "}", "--", "||", "note", "end note")) or s.startswith("direction"):
            continue
        s = re.sub(r"-(up|down|left|right|u|d|l|r)-", "--", re.sub(r"\[#[^\]]*\]", "", s))
        t = re.match(r"^(\[\*\]|[\w.]+)\s*-+>\s*(\[\*\]|[\w.]+)\s*(?::\s*(.*))?$", s)
        named = re.match(r'^state\s+"([^"]+)"\s+as\s+([\w.]+)', s) or re.match(r'^state\s+([\w.]+)\s+as\s+"([^"]+)"', s)
        desc = re.match(r"^(?:state\s+)?([\w.]+)\s*:\s*(.+)$", s)
        if t:
            a = state(t.group(1), n) if t.group(1) != "[*]" else m.add(machine + ".init", machine, "init", "", n)
            b = state(t.group(2), n) if t.group(2) != "[*]" else m.add(machine + ".end", machine, "end", "", n)
            m.edge(a, b, t.group(3), "transition")
        elif named:
            title_, key = (named.group(1), named.group(2)) if s.split()[1].startswith('"') else (named.group(2), named.group(1))
            m.get(state(key, n))["title"] = title_
        elif desc:
            node = m.get(state(desc.group(1), n))
            node["text"] = (node.get("text", "") + " " + desc.group(2)).strip()
        elif re.match(r"^state\s+([\w.]+)", s):
            state(re.match(r"^state\s+([\w.]+)", s).group(1), n)
        else:
            m.skip(n, s)


SEQ_PART = re.compile(r'^(participant|actor|boundary|control|entity|database|collections|queue)\s+("[^"]+"|[\w.]+)'
                      r'(?:\s+as\s+(.+?))?\s*$')
SEQ_MSG = re.compile(r'^("[^"]+"|[\w.]+)\s*(<?<?-{1,2}(?:\[[^\]]*\])?-?(?:>>?|x|\)|o|\\\\|//)?)\s*[+\-*!]?\s*("[^"]+"|[\w.]+)\s*(?::\s*(.*))?$')


def sequence(m, lines, parent, title):
    names, calls = {}, []
    for n, s in lines:
        if s.startswith("sequenceDiagram"):
            continue
        p = SEQ_PART.match(s)
        if p:
            a, b = p.group(2), p.group(3)
            if b and m.lang == "plantuml":
                b = re.match(r'"[^"]+"|\S+', b).group(0)
            # Mermaid: "participant A as Alice" (the alias first); PlantUML: "participant Alice as A", or a quoted name.
            if b and (m.lang == "mermaid" or b.startswith('"')):
                names[unquote(a)] = unquote(b)
            else:
                names[unquote(b or a)] = unquote(a)
            continue
        msg = SEQ_MSG.match(s)
        if msg and re.search(r"[<>x)]", msg.group(2)):
            arrow = re.sub(r"\[[^\]]*\]", "", msg.group(2))
            if arrow.count("-") >= 2:
                continue
            a, b = unquote(msg.group(1)), unquote(msg.group(3))
            if arrow.startswith("<"):
                a, b = b, a
            calls.append("%s > %s: %s" % (names.get(a, a), names.get(b, b), (msg.group(4) or "").strip() or "calls"))
        elif not re.match(r"^(alt|else|end|loop|opt|par|and|critical|break|group|ref|return|==|\.\.\.|\|\|\||destroy|create)\b", s):
            m.skip(n, s)
    if not calls:
        return
    n = lines[0][0]
    if parent and m.kind(parent) == "flow":
        m.add(m.unique(parent + "." + slug(title)), parent, "action", title, n, seq=calls)
        return
    flow = mechanism(m, parent, "flow", title, n)
    start = m.add(flow + ".start", flow, "start", calls[0].split(": ", 1)[1], n)
    act = m.add(flow + ".calls", flow, "action", title, n, seq=calls)
    end = m.add(flow + ".end", flow, "end", "", n)
    m.edge(start, act, None, "flow")
    m.edge(act, end, None, "flow")


PARSERS = {"c4": c4, "class": classes, "flow": None, "state": states, "seq": sequence}


# ------------------------------------------------------------------ the map

def main():
    p = argparse.ArgumentParser(description="Import Mermaid and PlantUML diagrams into a ZooSchem map.")
    p.add_argument("diagram", help="a .mmd, .puml or .md file")
    p.add_argument("map_dir", help="the map folder (made if missing)")
    p.add_argument("--parent", help="the box the diagram goes into")
    p.add_argument("--force", action="store_true", help="replace this file's earlier import")
    o = p.parse_args()
    found = diagrams(o.diagram)
    if not found:
        sys.exit("import: no Mermaid or PlantUML diagram in " + o.diagram)
    os.makedirs(o.map_dir, exist_ok=True)
    config_path = os.path.join(o.map_dir, "zooschem.json")
    stem = os.path.splitext(os.path.basename(o.diagram))[0]
    out_name = "imported-%s.json" % slug(stem)
    if os.path.exists(config_path):
        with open(config_path, encoding="utf-8") as f:
            config = json.load(f)
        if config.get("scripts") and not config.get("model"):
            sys.exit("import: this map's model is a script (%s); import adds JSON model files" % ", ".join(config["scripts"]))
    else:
        folder = os.path.dirname(os.path.abspath(o.diagram))
        near = os.path.relpath(folder, os.path.abspath(o.map_dir))
        folder = near if near.count("..") <= 2 else folder
        config = {"id": slug(os.path.basename(os.path.abspath(o.map_dir))), "title": stem, "model": [],
                  "docs": {"root": folder.replace(os.sep, "/"), "url": "file://{root}/{path}"}}
    listed = build.model_files(config)
    files = [f for f in listed if f != out_name]
    if os.path.exists(os.path.join(o.map_dir, out_name)) and not o.force:
        sys.exit("import: %s exists (an earlier import, maybe edited since); --force replaces it" % out_name)
    existing = {d["id"]: d for d in build.read_model(o.map_dir, [f for f in files if os.path.exists(os.path.join(o.map_dir, f))])[0]}

    docs = config.get("docs") or {}
    docs_root = os.path.normpath(os.path.join(o.map_dir, docs["root"])) if docs.get("root") else None
    rel = os.path.relpath(os.path.abspath(o.diagram), docs_root).replace(os.sep, "/") if docs_root else ".."
    where = {"at": ""}

    def source(line):
        if not line:
            return {}
        if not rel.startswith(".."):
            return {"doc": rel, "docAt": "%sline %d" % (where["at"], line)}
        return {"from": "inferred", "why": "Drawn in %s, line %d" % (os.path.basename(o.diagram), line)}

    m, used = Model(existing, source), set()
    for lang, first, raw, heading in found:
        lines, title = clean(lang, raw, first)
        kind = kind_of(lang, lines)
        name = title or heading or stem
        if name in used:
            name += " (%s)" % {"c4": "C4", "class": "classes", "flow": "steps", "state": "states", "seq": "calls"}.get(kind, first)
        used.add(name)
        where["at"] = (title or heading) + ", " if (title or heading) else ""
        before = (len(m.nodes), len(m.edges), len(m.skipped))
        m.lang, note = lang, ""
        try:
            if kind == "flow":
                (flowchart if lang == "mermaid" else activity)(m, lines, o.parent, name)
            elif kind:
                PARSERS[kind](m, lines, o.parent, name)
        except Skip as e:
            note = " — skipped: %s" % e
        print("line %d: %s %s%s → %d boxes, %d arrows%s" % (
            first, lang, {"c4": "C4", "class": "class diagram", "flow": "flowchart" if lang == "mermaid" else "activity diagram",
                          "state": "state diagram", "seq": "sequence diagram", None: "diagram of an unknown type, skipped"}[kind],
            note, len(m.nodes) - before[0], len(m.edges) - before[1],
            "; %d lines not understood" % (len(m.skipped) - before[2]) if len(m.skipped) > before[2] else ""))
    if m.reused:
        print("Already on the map, reused: " + ", ".join(sorted(m.reused)))
    for n, s in m.skipped[:8]:
        print("  not understood, line %d: %s" % (n, s))
    if not m.nodes and not m.edges:
        sys.exit("import: nothing to add")
    with open(os.path.join(o.map_dir, out_name), "w", encoding="utf-8") as f:
        f.write('{\n"nodes": [\n' + ",\n".join(json.dumps(d, ensure_ascii=False) for d in m.nodes) + '\n],\n"edges": [\n' +
                ",\n".join(json.dumps(e, ensure_ascii=False) for e in m.edges) + "\n]\n}\n")
    config["model"] = listed if out_name in listed else listed + [out_name]
    with open(config_path, "w", encoding="utf-8") as f:
        json.dump(config, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print("Wrote %s (%d boxes, %d arrows) and listed it in zooschem.json. Next: check_model.py %s" % (
        out_name, len(m.nodes), len(m.edges), o.map_dir))


if __name__ == "__main__":
    main()
