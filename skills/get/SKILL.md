---
name: get
description: Make a zoomable C4 and UML map of a codebase from its code and docs, from context down to methods, block schemas and lifelines. Run it on the map again to update it.
argument-hint: "[code folder…] [--docs <documents folder>…] [--out <map folder>]  |  [map folder]"
---

# /zooschem:get

Makes a ZooSchem map from a codebase and its documents, or brings an existing map up to date. A map is a folder holding `zooschem.json` and `model.json`. ZooSchem builds it into one offline HTML page that opens level by level as you zoom in.

**Tools.** `ZS` is the plugin root, two folders above this skill's base directory (`<base>/../..`); resolve it to an absolute path once. Every tool is standard-library Python 3.9+ and runs on macOS, Linux and Windows. On Windows, if `python3` isn't found or opens the Microsoft Store, run the same commands with `python` (or `py -3`):

| Command | What it does |
|---|---|
| `python3 ZS/scripts/outline.py <code or map folder> [--docs <folder>] [--folder <path>]` | What the code holds: folders, who uses whom, entry points, build files, documents; with `--folder`, every type and function with its line and code key |
| `python3 ZS/scripts/check_model.py [map folder] [--coverage] [--clear <id>…]` | Checks the model, then lists answers to apply, stale code links, unmapped code and edits made in the map |
| `python3 ZS/scripts/import_diagram.py <diagram file> <map folder> [--parent <id>] [--force]` | Imports Mermaid and PlantUML diagrams (`.mmd`, `.puml`, or the diagram blocks of a `.md`) as one more model file: C4 into actors, systems, containers and components; class diagrams into classes; flowcharts and activity diagrams into block schemas; state diagrams into state machines; sequence diagrams into lifelines |
| `python3 ZS/build.py [map folder]` | Writes `<id>.html` (to publish) and `preview.html` (to open) |
| `python3 ZS/serve.py [map folder] [--port 8770]` | Serves the map; answers and edits save to `<map>/edits.json`. An earlier server for this same map is stopped and its port reused; a port held by anything else moves it to the next free one. Other maps' servers keep running. Its first line is the address. (`--list` and `--stop [url]` are what `/zooschem:list` and `/zooschem:stop` run.) |

`check_model.py`, `build.py` and `serve.py` take the map folder as an optional first argument. Without it they use `docs/architecture-map/` at the root of the git repository they're run in (the current folder outside git), and stop with a message if it holds no `zooschem.json`. Pass the folder whenever the map lives somewhere else.

**Sources first.** Code is the truth about what exists and what calls what; documents give intent and names. Every box says where it came from: `code`, `doc`, or `from: "inferred"` with `why`. Ask only what the sources leave open, ask it on the map (`ask`, with your best guess), and never stop to wait for an answer. Don't invent boxes or steps to fill a level.

## Which run

Read the arguments: $ARGUMENTS

- A folder holding `zooschem.json`: an **update run** of that map. Follow [references/update.md](references/update.md).
- No arguments: the map folder is optional and defaults to `docs/architecture-map/` in the current project (its git root, or the current folder outside git). If that folder holds a `zooschem.json`, it is an **update run** of it; otherwise a **first run** of the project's root into it.
- A diagram file (`.mmd`, `.puml`, or a `.md` holding diagrams): **import** it into the map (given with `--out`, or the default), as in step 3 below, then check and build.
- Otherwise a **first run**. The arguments name:
  - the code folders: one or more, for code spread over several modules (default: the current project's root);
  - the documents folders after `--docs`: one or more, for documents spread over several places. A folder given without `--docs` that holds documents but no source code is a documents folder too;
  - an optional `--out` (default `<repo root>/docs/architecture-map/`). If `--out` already holds a `zooschem.json`, it is an update run.

  Don't ask for what has a default; say in the report what you chose.

## First run

1. **Set up the map folder.** Write `zooschem.json`, with paths relative to the map folder:
   ```json
   {
     "id": "acme-map",
     "title": "Acme map", "accent": "Acme", "subtitle": "One line: what the system does",
     "model": "model.json",
     "source": {
       "name": "acme", "root": "../..",
       "exclude": ["**/test/**", "**/tests/**", "**/*Test.*", "**/*Tests.*", "**/*_test.*", "**/*.test.*", "**/*.spec.*", "**/generated/**"],
       "url": "idea://open?file={root}/{path}&line={line}",
       "exists": "In the code", "missing": "Not in the code yet"
     },
     "docs": { "root": "../../docs", "url": "file://{root}/{path}" }
   }
   ```
   - `id`: lowercase letters, digits and dashes.
   - `url` (code links): `idea://open?file={root}/{path}&line={line}` if the project has `.idea/` and you are on macOS (IntelliJ registers `idea://` only there); `vscode://file{root}/{path}:{line}` if it has `.vscode/`; otherwise, with a GitHub remote, `https://github.com/<owner>/<repo>/blob/<branch>/<root's path in the repo>/{path}#L{line}`. Otherwise leave it out, and cards show the file and line unlinked.
   - Several code folders: `source.root` is their closest common folder, and `source.include` lists one pattern per code folder, relative to that root (`["billing/src/**", "web/src/**"]`). One code folder is the root itself, with no `include`.
   - Several documents folders: `docs.root` is their closest common folder, so each `doc` path is relative to it (`billing/docs/adr-3.md`). The inventory then lists every document under that folder.
   - Leave tests out unless the user asks for them: they double the map and say little about the design. Leave out `docs` when there are no documents beyond a README at the code root (outline reads that one anyway, but `doc` needs `docs.root`: point it at the code root then).
2. **Inventory.** Run `outline.py <map folder>` (it reads the source and docs from `zooschem.json`) and read it whole. Folders and their sizes, the Uses lines, entry points, build files (each deployable unit is a container) and document headings set your first picture.
3. **Read the documents** that describe the system (README, architecture notes, ADRs, design docs) before the code. Note the names they use, the parts they describe, and the claims to check against the code.
   - Diagrams are sources too: ```` ```mermaid ```` and ```` ```plantuml ```` blocks, and `.mmd` or `.puml` files. Import the ones that describe this system with `import_diagram.py` as a start. Do C4 diagrams first, so that later diagrams find their containers and components. Pass `--parent` when the importer asks which component a flow, class, state or sequence diagram goes into.
   - Imported boxes cite their diagram (`doc`, `docAt`) and are yours to edit: add text and code links, and fix what the code contradicts. Where the code disagrees, the code wins and the box gets a conflict question.
   - The imported file is listed in `zooschem.json` next to `model.json`. Re-importing a file needs `--force` and replaces your edits to it, so don't re-import once you've edited it.
4. **Structure lens**, top-down, following [references/levels.md](references/levels.md). For each folder you map, run `outline.py <map> --folder <path>` for its code keys, and read the files that matter: entry points, public types, wiring and configuration. Write nodes into `model.json` as you go, in the format of [references/model.md](references/model.md).
5. **Behavior lens**, also in [references/levels.md](references/levels.md). For each component: its mechanisms (what it does when something happens), their steps, and lifelines where several objects work together on one step.
6. **Sources and questions** on every node as you write it, per [references/sources.md](references/sources.md).
7. **Check.** Run `check_model.py <map>` until it reports no errors. Then fix the warnings that matter: code keys not found (take the close match, or drop `code`), decisions with one way out, crowded boxes (group them), boxes without text.
8. **Build** with `build.py <map>`, then report.

Size the map to the code, not to a quota. A box holds 3–9 others where it can, 12 at most. A small tool may have one container with three components; a large system needs more components, not deeper nesting, because the levels are fixed. Show the methods a reader needs: entry points, methods named in lifelines, methods that hold the core logic. Leave out getters, setters and boilerplate.

**Large codebases.** Map Structure down to components first and run the check. Then fill in classes and Behavior one container at a time. When the model passes about 1,500 lines, split it: `"model": ["model.json", "model-api.json"]`. Each file has its own `nodes` and `edges`; ids are unique across all files, and a node's parent may sit in another file.

## Report

Keep it short:
- **Where the map is**: serve it, then give its address. Run `python3 ZS/serve.py <map folder>` in the background and read its first line, `Serving at <url>`. It replaces any earlier server for this map (so the page runs the current code), and otherwise takes 8770 or the next free port. Give that URL as the map's address, and mention `/zooschem:list` (the running map servers) and `/zooschem:stop` (stops this one): answers and edits made there save to `edits.json` next to the map. Also give the absolute path of `preview.html`, which opens from disk in any browser without a server, though answers and edits made there stay in that browser.
- **What it covers**: the counts from `check_model.py`, and what you left out on purpose (tests, generated code, minor folders).
- **Open questions**: conflicts first, each with its box and your guess. Tell the user they can answer in the map (a box's **?** badge, or the Questions menu) or here in chat, and that `/zooschem:get` then applies the answers (`/zooschem:get <map folder>` when the map isn't at the default `docs/architecture-map/`).
- **Warnings you kept**, and why.

Don't commit anything unless the user asks.
