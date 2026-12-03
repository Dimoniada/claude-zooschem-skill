# ZooSchem source scanner: finds the types and functions in source files, with their lines, so map boxes can
# link to code. Used by build.py and by the skill's outline script. Pattern-based, not a compiler: it strips
# comments and strings, tracks which type each line is inside, and records declarations.
#
# Keys: "Type.member" for members (nested types join with dots: "Outer.Inner.member"), the bare name for free
# functions and types. Namespaces and packages are left out. A key found in more than one file is kept as
# "relative/path:key" in each, unless exactly one of those files defines it (a C++ method body in a .cpp, its
# declaration in a header): then that definition keeps the plain key.
import fnmatch
import os
import re

LANGUAGES = {
    ".swift": "swift", ".kt": "kotlin", ".kts": "kotlin", ".java": "java", ".cs": "csharp",
    ".ts": "js", ".tsx": "js", ".js": "js", ".jsx": "js", ".mjs": "js", ".cjs": "js",
    ".py": "python", ".go": "go", ".rs": "rust", ".lua": "lua",
    ".c": "c", ".h": "cpp", ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp", ".hpp": "cpp", ".hh": "cpp", ".hxx": "cpp",
}
SKIP_DIRS = {"node_modules", "build", "dist", "out", "target", "vendor", "Pods", "DerivedData", "venv",
             "__pycache__", "coverage"}

# Words that can stand where a declared name would, but start a statement. Only words that never name a
# method in any of the languages (delete, select and match do, in Java and C#).
KEYWORDS = {"if", "for", "while", "switch", "catch", "return", "new", "throw", "else", "case", "do", "try",
            "sizeof", "typeof", "await", "yield", "assert", "synchronized", "using", "lock", "foreach", "when",
            "elif", "super", "this", "base"}
# Words that can stand before "(" without naming a function: C types in function-pointer fields and casts.
NOT_NAMES = KEYWORDS | {"int", "char", "void", "double", "float", "long", "short", "unsigned", "signed", "bool",
                        "auto", "struct", "enum", "union", "const", "static", "inline", "decltype", "alignof",
                        "static_assert", "noexcept"}

MODS = (r"(?:(?:public|private|protected|internal|fileprivate|open|static|final|abstract|sealed|override|virtual|"
        r"inline|async|readonly|extern|const|constexpr|explicit|friend|mutating|nonmutating|convenience|required|"
        r"dynamic|lazy|partial|unsafe|default|native|synchronized|strictfp|suspend|operator|infix|tailrec|"
        r"external|data|enum|inner|annotation|value|indirect|non-sealed|new)\s+)*")
ATTRS = r"(?:@[\w.]+(?:\([^)]*\))?\s+)*"

# What opens a type scope. Group "name"; "ns" marks a namespace, which scopes braces but not keys; "ext" (a
# Swift extension, a Rust impl) scopes methods under a type declared elsewhere.
TYPE = {
    "swift": re.compile(r"^\s*" + ATTRS + MODS + r"(?:(?P<ext>extension)|class|struct|enum|protocol|actor)\s+(?!func\b|var\b|let\b)(?P<name>[A-Za-z_][\w.]*)"),
    "kotlin": re.compile(r"^\s*" + ATTRS + MODS + r"(?:class|interface|object)\s+(?P<name>\w+)"),
    "java": re.compile(r"^\s*" + ATTRS + MODS + r"(?:class|interface|enum|record|@interface)\s+(?P<name>\w+)"),
    "csharp": re.compile(r"^\s*(?:\[[^\]]*\]\s*)*" + MODS + r"(?:(?P<ns>namespace)|class|interface|struct|enum|record)\s+(?P<name>[\w.]+)"),
    "js": re.compile(r"^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:declare\s+)?(?:class|interface)\s+(?P<name>\w+)"),
    "rust": re.compile(r"^\s*(?:pub(?:\([^)]*\))?\s+)?(?:unsafe\s+)?(?:(?P<ext>impl)(?:<[^>{]*>)?\s+(?:[\w:<>, ]+?\s+for\s+)?(?P<impl>[\w:]+)|trait\s+(?P<name>\w+))"),
    "cpp": re.compile(r"^\s*(?:template\s*<[^>]*>\s*)?(?:typedef\s+)?(?:(?P<ns>namespace)|class|struct|union)\s+(?:\w+\s+)*?(?P<name>\w+)\s*(?:final\s*)?(?::[^;{]*)?\{?\s*$"),
    "c": re.compile(r"^\s*(?:typedef\s+)?(?:struct|union|enum)\s+(?P<name>\w+)\s*\{"),
}
# Types recorded as symbols without opening a scope that holds methods.
PLAIN_TYPE = {
    "go": re.compile(r"^type\s+(?P<name>\w+)\s+(?:struct|interface)\b"),
    "rust": re.compile(r"^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum)\s+(?P<name>\w+)"),
}
# Functions introduced by a keyword: safe at any depth.
KEYWORD_FUNC = {
    "swift": re.compile(r"^\s*" + ATTRS + MODS + r"(?:class\s+|static\s+)?(?:func\s+(?P<name>[A-Za-z_]\w*|[^\s(<]+)|(?P<init>init|deinit)\b)"),
    "kotlin": re.compile(r"^\s*" + ATTRS + MODS + r"fun\s+(?:<[^>]*>\s*)?(?:(?P<owner>[\w.]+)\.)?(?P<name>\w+)\s*\("),
    "js": re.compile(r"^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*(?P<name>[A-Za-z_$][\w$]*)\s*\("
                     r"|^\s*(?:export\s+)?(?:const|let|var)\s+(?P<arrow>[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)"),
    "go": re.compile(r"^func\s+(?:\(\s*\w*\s*\*?\s*(?P<owner>\w+)(?:\[[^\]]*\])?\s*\)\s*)?(?P<name>\w+)\s*[\[(]"),
    "rust": re.compile(r"^\s*(?:pub(?:\([^)]*\))?\s+)?(?:(?:const|async|unsafe|extern(?:\s+\"[^\"]*\")?)\s+)*fn\s+(?P<name>\w+)"),
}
# Functions without a keyword: only directly in a type's body (or at file level for C and C++), so calls inside
# function bodies are never taken for declarations.
MEMBER_FUNC = {
    "java": re.compile(r"^\s*" + ATTRS + MODS + r"(?:<[^>]+>\s+)?(?:(?P<type>[\w$.\[\]<>,?]+(?:<[^()]*>)?(?:\[\])*)\s+)?(?P<name>[A-Za-z_$][\w$]*)\s*\("),
    "csharp": re.compile(r"^\s*(?:\[[^\]]*\]\s*)*" + MODS + r"(?:(?P<type>[\w.\[\]<>,?]+(?:<[^()]*>)?)\s+)?(?P<name>[A-Za-z_]\w*)\s*(?:<[^>()]*>)?\s*\("),
    "js": re.compile(r"^\s*(?:(?:public|private|protected|static|async|readonly|override|abstract|get|set)\s+)*\*?\s*(?P<name>[A-Za-z_$#][\w$]*)\s*(?:<[^>()]*>)?\s*\([^)]*\)?\s*(?::\s*[^{=;]+)?\s*\{?\s*$"),
    "c": re.compile(r"^(?P<type>[A-Za-z_][\w\s\*]*?[\s\*])(?P<name>[A-Za-z_]\w*)\s*\("),
    "cpp": re.compile(r"^\s*(?:template\s*<[^>]*>\s*)?(?:(?:virtual|static|inline|explicit|constexpr|friend|extern)\s+)*"
                      r"(?P<type>[\w:<>,\*&\s~]*?[\s\*&])?(?:(?P<owner>[\w:]+)::)?(?P<name>~?[A-Za-z_]\w*)\s*\("),
}
# Old C style: the return type on its own line, the name at the start of the next.
BARE_TYPE = re.compile(r"[A-Za-z_][\w\s\*]*")
C_SPLIT = re.compile(r"^(?P<name>[A-Za-z_]\w*)\s*\(")
LUA_FUNC = re.compile(r"^\s*(?:local\s+)?function\s+(?P<name>[\w.:]+)\s*\(|^\s*(?:local\s+)?(?P<assigned>[\w.]+)\s*=\s*function\s*\(")
PY_CLASS = re.compile(r"^(?P<indent>\s*)class\s+(?P<name>\w+)")
PY_FUNC = re.compile(r"^(?P<indent>\s*)(?:async\s+)?def\s+(?P<name>\w+)\s*\(")


class Stripper:
    """Removes comments and the contents of strings, line by line, so braces and names in them don't count."""

    def __init__(self, lang):
        self.lang, self.block, self.multi = lang, False, None
        self.char_quotes = lang in ("swift", "kotlin", "java", "csharp", "rust", "c", "cpp", "go")

    def __call__(self, line):
        out, i, n = [], 0, len(line)
        while i < n:
            if self.block:
                end = line.find("*/", i)
                if end < 0:
                    return "".join(out)
                self.block, i = False, end + 2
                continue
            if self.multi:
                end = line.find(self.multi, i)
                if end < 0:
                    return "".join(out)
                i, self.multi = end + len(self.multi), None
                out.append('""')
                continue
            ch, two = line[i], line[i:i + 2]
            if two == "//":
                break
            if two == "/*":
                self.block, i = True, i + 2
                continue
            if line.startswith('"""', i) and self.lang in ("swift", "kotlin", "java", "csharp"):
                self.multi, i = '"""', i + 3
                continue
            if ch == "`" and self.lang in ("js", "go"):
                self.multi, i = "`", i + 1
                continue
            if ch == '"' or (ch == "'" and not self.char_quotes):
                j = i + 1
                while j < n and line[j] != ch:
                    j += 2 if line[j] == "\\" else 1
                out.append(ch + ch)
                i = j + 1
                continue
            if ch == "'":
                m = re.match(r"'(?:\\.[^']{0,8}|[^'\\])'", line[i:])
                if m:
                    out.append("''")
                    i += m.end()
                    continue
            out.append(ch)
            i += 1
        return "".join(out)


def symbols(text, lang):
    """The declarations in one file's text: a list of (key, line, is_definition)."""
    if lang == "python":
        return _python(text)
    if lang == "lua":
        return _lua(text)
    strip = Stripper(lang)
    found, scopes, depth, pending, waiting, namespaces, prev = [], [], 0, None, None, set(), ""
    for n, raw in enumerate(text.split("\n"), 1):
        code = strip(raw)
        s = code.strip()
        if not s or s.startswith("#"):
            continue
        chain = [name for name, _, ns in scopes if not ns]
        member_level = depth == (scopes[-1][1] if scopes else 0)
        tm = TYPE.get(lang) and TYPE[lang].match(code)
        if tm and not s.endswith(";"):
            gd = tm.groupdict()
            name = re.sub(r"<.*", "", (gd.get("name") or gd.get("impl") or "").split("::")[-1].split(".")[-1])
            if name:
                if not gd.get("ns") and not gd.get("ext"):
                    found.append((".".join(chain + [name]), n, True))
                if gd.get("ns"):
                    namespaces.add(name)
                pending = (name, bool(gd.get("ns")))
        elif lang in PLAIN_TYPE:
            pm = PLAIN_TYPE[lang].match(code)
            if pm:
                found.append((".".join(chain + [pm.group("name")]), n, True))
        fn = _function(lang, code, s, chain, member_level, prev, namespaces)
        prev = s
        if fn:
            owner, name, definition = fn
            if definition is None:
                waiting = (owner, name, n)
            else:
                found.append((".".join(owner + [name]), n, definition))
        for ch in code:
            if ch == "{":
                depth += 1
                if pending:
                    scopes.append((pending[0], depth, pending[1]))
                    pending = None
                if waiting:
                    found.append((".".join(waiting[0] + [waiting[1]]), waiting[2], True))
                    waiting = None
            elif ch == "}":
                while scopes and scopes[-1][1] >= depth:
                    scopes.pop()
                depth = max(0, depth - 1)
            elif ch == ";":
                if waiting:
                    found.append((".".join(waiting[0] + [waiting[1]]), waiting[2], False))
                    waiting = None
                pending = None
    return found


def _function(lang, code, s, chain, member_level, prev, namespaces):
    """A function declared on this line: (owner chain, name, is_definition), or None. is_definition is None for
    a C or C++ signature whose body, if it has one, opens on a later line."""
    if lang in KEYWORD_FUNC:
        m = KEYWORD_FUNC[lang].match(code)
        if m:
            gd = m.groupdict()
            name = gd.get("name") or gd.get("init") or gd.get("arrow")
            owner = list(chain)
            if gd.get("owner"):
                owner = [gd["owner"].split(".")[-1]]
            return owner, name, True
    if lang not in MEMBER_FUNC or not member_level:
        return None
    m = MEMBER_FUNC[lang].match(code)
    if not m and lang in ("c", "cpp") and BARE_TYPE.fullmatch(prev) and prev.split()[-1] not in KEYWORDS:
        m = C_SPLIT.match(code)
    if not m or m.group("name") in NOT_NAMES:
        return None
    gd, name = m.groupdict(), m.group("name")
    head = code[:code.find("(")]
    last = head.split()[-1] if head.split() else ""
    if "=" in head or "." in last:
        return None
    typ = gd.get("type") or (prev if m.re is C_SPLIT else None)
    if typ and typ.strip().split()[-1].split(".")[-1] in KEYWORDS:
        return None
    if lang == "js":
        return (chain, name, True) if chain else None
    if lang in ("java", "csharp"):
        if not chain or (not typ and name != chain[-1]):
            return None
        return chain, name, not s.endswith(";") or "=>" in s
    owner = list(chain)
    if gd.get("owner"):
        owner = [p for p in gd["owner"].split("::") if p and p not in namespaces]
    elif not typ and not chain:
        return None
    after = code[code.find("("):]
    if "{" in after:
        return owner, name, True
    if s.endswith(";"):
        return owner, name, False
    return owner, name, None


def _lua(text):
    found = []
    for n, line in enumerate(text.split("\n"), 1):
        m = LUA_FUNC.match(line)
        if m:
            found.append(((m.group("name") or m.group("assigned")).replace(":", "."), n, True))
    return found


def _python(text):
    found, classes, defs, multi = [], [], [], None
    for n, line in enumerate(text.split("\n"), 1):
        stripped = line.strip()
        if multi:
            if multi in stripped:
                multi = None
            continue
        if not stripped or stripped.startswith("#"):
            continue
        for q in ('"""', "'''"):
            if stripped.startswith(q) and stripped.count(q) == 1:
                multi = q
        if multi:
            continue
        indent = len(line) - len(line.lstrip())
        while classes and classes[-1][1] >= indent:
            classes.pop()
        while defs and defs[-1] >= indent:
            defs.pop()
        m = PY_CLASS.match(line) or PY_FUNC.match(line)
        if m and not (defs and (not classes or defs[-1] > classes[-1][1])):
            found.append((".".join([c for c, _ in classes] + [m.group("name")]), n, True))
        if m and m.re is PY_CLASS:
            classes.append((m.group("name"), indent))
        elif m:
            defs.append(indent)
    return found


def language_of(path):
    return LANGUAGES.get(os.path.splitext(path)[1].lower())


def source_files(root, include=None, exclude=None):
    """Relative paths of the source files under root, sorted; build, dependency and hidden folders are skipped."""
    out = []
    for folder, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not d.startswith("."))
        for f in sorted(files):
            rel = os.path.relpath(os.path.join(folder, f), root).replace(os.sep, "/")
            if not language_of(f):
                continue
            if include and not any(fnmatch.fnmatch(rel, p) for p in include):
                continue
            if exclude and any(fnmatch.fnmatch(rel, p) for p in exclude):
                continue
            out.append(rel)
    return out


def read_text(path):
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


def scan(root, include=None, exclude=None):
    """Every declaration under root: (code, files), code mapping each key to [index into files, line]."""
    files = source_files(root, include, exclude)
    seen = {}
    for i, rel in enumerate(files):
        for key, line, definition in symbols(read_text(os.path.join(root, rel)), language_of(rel)):
            here = seen.setdefault(key, {}).get(i)
            if here is None or (definition and not here[1]):
                seen[key][i] = (line, definition)
    code = {}
    for key, spots in seen.items():
        defining = [i for i, (_, d) in spots.items() if d]
        if len(spots) == 1 or len(defining) == 1:
            i = defining[0] if defining else next(iter(spots))
            code[key] = [i, spots[i][0]]
        else:
            for i, (line, _) in spots.items():
                code[files[i] + ":" + key] = [i, line]
    return code, files


def scan_file(path, lang=None):
    """The declarations of one file: key -> line, a definition winning over a declaration."""
    out = {}
    for key, line, definition in symbols(read_text(path), lang or language_of(path) or "lua"):
        if key not in out or (definition and not out[key][1]):
            out[key] = (line, definition)
    return {k: v[0] for k, v in out.items()}
