# ZooSchem

A zoomable map of a software system that you read and edit in the browser. Zoom in and each box opens into its next level: context, systems, containers, components, then classes and methods (Structure) or mechanisms, block schemas and lifelines (Behavior). One self-contained HTML page: d3, ELK and the IBM Plex fonts are inside it (from [`vendor/`](vendor/README.md)), so it works offline and makes no network requests. A page is about 2.8 MB.

## Build a map

```bash
python3 build.py examples/minimal --out dist
```

This writes `dist/library-map.html` (the page body, ready to publish) and `dist/preview.html` (a full document: open it from disk or from a local server). Without `--out`, both land in the map folder.

## Make a map with Claude Code

The repository is also a Claude Code plugin with four commands. `/zooschem:get` makes a map from a codebase and its documents, then updates it later. `/zooschem:set` makes the code match the changes you make in the map (see [Change the code from the map](#change-the-code-from-the-map)). `/zooschem:list` and `/zooschem:stop` list and stop the running map servers (see [Local server](#local-server)). Install it once, from a Claude Code session in a terminal:

```
/plugin marketplace add Dimoniada/claude-zooschem-skill
/plugin install zooschem@zooschem
```

To work on the plugin itself, add your clone instead: `/plugin marketplace add <path to the clone>`. Claude Code keeps its own copy of an installed plugin. After changing the repository, raise `version` in `.claude-plugin/plugin.json`, then:

```
claude plugin marketplace update zooschem
claude plugin update zooschem@zooschem
```

New sessions get the new version; in a running session, `/reload-plugins` loads it.

- **First run:** `/zooschem:get [code folder…] [--docs <documents folder>…] [--out <map folder>]`. Code and documents may each be spread over several folders. The code defaults to the current project's root, and the map folder to `docs/architecture-map/` in the code's repository. Several code folders become one `source.root` (their common folder) with an `include` pattern per folder; several documents folders become one `docs.root`, their common folder. The run writes `zooschem.json`, which records the code folder, the documents and the link template, so later runs need only the map. Then it reads the documents and the code, writes `model.json` level by level, checks it and builds the page. Each box says where it came from: the code (a source link), a document (a linked section), or inferred, with the evidence. What the sources leave open becomes a question on the map, drawn with a best guess. The run ends with a report of what it covers and the open questions.
- **Answer the questions** in the map: a box's **?** badge, or the Questions menu. Serve the map with `serve.py`, so the answers land in `edits.json`. You can also answer in the chat.
- **Later runs:** `/zooschem:get [map folder]` applies the answers (the map folder is optional: by default `docs/architecture-map/` in the current project) and fixes source links whose code was renamed or deleted. It also places code that no box links to yet, and refreshes mechanisms whose code changed. Ids never change, so layout, bookmarks and edits survive.

The skill is in `skills/get/`. Its scripts need only Python 3.9 or later on macOS, Linux or Windows, and you can run them yourself (on Windows, where `python3` is often missing or opens the Microsoft Store, type `python` or `py -3` instead):

- `python3 scripts/outline.py <code or map folder> [--docs <folder>] [--folder <path>]` lists what the code holds. Without `--folder` it shows the folders with their sizes, which folder uses which (its code names declarations found only in the other), entry points, build files and document headings. With `--folder` it lists every type and function with its line and the key a box's `code` uses.
- `python3 scripts/check_model.py [map folder] [--coverage] [--clear <id>…]` checks the model (like `build.py` and `serve.py`, it defaults to `docs/architecture-map/` at the root of the git repository it runs in):
  - what holds what
  - fields, code keys and document paths
  - refs and lifelines
  - flows: a start, a decision's ways out, steps no arrow reaches
  - crowded boxes

  It then lists answers typed into the map, code files no box links to (`--coverage` lists every one) and edits made in the map. `--clear` removes answers that are already applied. It exits with 1 when there are errors.

## Change the code from the map

Edit the map, then let `/zooschem:set` make the code match it. These edits ask for code changes:
- boxes you add, rename or delete
- a new kind, attributes, a ref's target, or a step's lifelines
- arrows you add or delete
- a **Change for code** note, written in a box's card in Edit mode, such as "Refuse a loan when the reader has an overdue book"

Each pending change puts a purple **✎** badge on its box, and the **✎** menu in the header lists them all. Places, sizes, colors and descriptions are only map edits; they stay in `edits.json` and never touch the code.

```
/zooschem:set [map folder] [--dry-run] [--undo] [change numbers]
```

1. `scripts/changes.py <map>` lists the changes with their ids, before and after, and where their code is.
2. The agent plans every change: the files, the callers, the tests, and the questions where a change is ambiguous or clashes with the code. It waits for your OK.
3. **Safety net.**
   - In a git repository it makes a new branch, `zooschem/set-<date-time>`, and asks first if the files it will touch have uncommitted work.
   - It always backs up the files it will touch, plus the map's own files, to `<map>/.zooschem/backups/<date-time>/`. That folder is ignored by git.
   - Without git it only suggests `git init` and never runs it.
4. It changes the code, builds it and runs the tests.
5. **Fold into the map.** `scripts/absorb.py <map> <ids>` folds the changes it made into the model and takes them out of `edits.json`, so their badges go. Ids stay the same, so a new box keeps its place, size, colors, bookmarks and answers. A rename carries over to the lifelines that name the box.
6. `scripts/safety.py finish <map>` writes `change.patch`, and the agent reports what it did. Nothing is committed unless you ask.

- `--dry-run` writes the patch, then puts every file back.
- `--undo` (`scripts/safety.py undo <map>`) puts back the files of the last change. It refuses if one of them changed since, unless `--force`.
- `scripts/safety.py list <map>` lists the changes made.

The edits must be in `edits.json`, which is where the map saves them when served with `serve.py`. A page opened from disk keeps its edits in that browser, where the scripts can't read them.

## Import Mermaid and PlantUML

```bash
python3 scripts/import_diagram.py docs/architecture.md docs/architecture-map
python3 scripts/import_diagram.py docs/payments.puml docs/architecture-map --parent payments
```

This reads every diagram in a `.mmd` or `.puml` file, or the ```` ```mermaid ```` and ```` ```plantuml ```` blocks of a Markdown file. It writes them into the map as `imported-<file>.json` and lists that file in `zooschem.json`; a map folder without `zooschem.json` gets one.

| Diagram | Becomes |
|---|---|
| C4: Mermaid `C4Context`, `C4Container`, `C4Component`, and C4-PlantUML | Actors, systems, externals, containers and components, with their arrows. `System_Boundary` and `Container_Boundary` set what holds what. |
| Class diagrams | Classes with attributes and methods, and arrows marked "extends", "implements" or as ownership. Namespaces and packages become components. |
| Mermaid flowcharts, PlantUML activity diagrams | A block schema. Rounded shapes start and end it, and `{…}` is a decision. Branches and loops (`if`, `while`, `repeat`, `fork`) become decisions and labelled arrows. |
| State diagrams | A state machine. |
| Sequence diagrams | A block schema with one step that holds the lifelines, or that step alone with `--parent` naming a block schema. Replies (dashed arrows) are left out. |

- **Ids.** C4 aliases become ids, so an element already on the map is reused: a container diagram finds the system that a context diagram made.
- **Where diagrams go.** A flow, class, state or sequence diagram goes into the component named by `--parent`, or into the map's only component. On an empty map it gets a scaffold (world, system, container, component).
- **Sources.** Every imported box cites its diagram and line as its document.
- **Skipped diagrams.** A diagram with nowhere to go is skipped with a note. Lines the importer doesn't understand are listed; styling lines are ignored.
- **Re-importing** a file needs `--force` and replaces its earlier import, including any edits to it.

## A map folder

| File | What it holds |
|---|---|
| `zooschem.json` | The map's id, default settings, the model to load and an optional source: a folder of code, or one file. |
| `model.json` | The boxes as flat JSON, one node per line, each naming its parent, plus the edges: what `/zooschem:get` writes. Named by `"model"` (a file or a list of files). The format is in [`skills/get/references/model.md`](skills/get/references/model.md). |
| `model.js` | The same as a script: sets `window.ZOOSCHEM_MODEL` to the tree of `world`, `actor`, `system`, `external`, `container`, `component`, `class`, `method`, `flow` and step nodes. Used when there is no `"model"`; see `examples/minimal/model.js`. |
| More scripts | Optional, listed in `scripts`, run after the model to add to it (for example a Behavior layer). |
| `edits.json` | Optional: the edits and answers saved by `serve.py`, built into the page. |

`zooschem.json`:

```json
{
  "id": "library-map",
  "title": "Library map",
  "accent": "Library",
  "subtitle": "A lending library from context to methods",
  "reveal": 14,
  "scripts": ["model.js"],
  "source": {
    "name": "library",
    "root": "../src",
    "exclude": ["**/test/**"],
    "url": "https://github.com/acme/library/blob/main/src/{path}#L{line}",
    "exists": "Exists in the code today",
    "missing": "Not written yet"
  }
}
```

- `id` names the browser storage for edits (`<id>-edits`), so two maps don't share them.
- `model` names the flat JSON model files (`"model.json"`, or a list), and `scripts` the scripts that run after them. Without `model`, `scripts` defaults to `["model.js"]`.
- `title`, `accent` (the part of the title shown in the accent color), `subtitle`, `reveal`, `grab` and `flight` are defaults; the Map settings card overrides them.
- `mouse` is optional: `{ "back": 4, "forward": 5 }` sets which mouse buttons go Back and Forward by default (3 middle, 4 and 5 the side buttons, 0 none). Without it, the side buttons do it.
- `source` is optional. With it, a node's `code` key links to a line of code; see [Source links](#source-links).

## Source links

`build.py` finds every type and function in the source with `languages.py` and gives each a key. A node's `code` names one of those keys, and its card then shows the file and line, linked to `url`. Methods and steps without a key say what `missing` says.

- **A folder:** `root` (relative to the map folder, or absolute) is scanned for Swift, Kotlin, Java, C#, TypeScript and JavaScript, Python, Go, Rust, Lua, C and C++ (`.h` is read as C++). Build, dependency and hidden folders are skipped (`node_modules`, `build`, `target`, `vendor`, `.git`…). `include` and `exclude` are optional lists of path patterns such as `"**/test/**"`.
- **One file:** `file` instead of `root`. `anchors` adds keys for other lines by pattern, and `sections` names lines for the link's `#fragment`, for example to link into the sections of a single-page prototype.
- **Keys:** `Type.member` for members, nested types joined by dots (`Engine.Clock.now`), the bare name for free functions and types. Namespaces and packages are left out. A name found in more than one file keeps its path (`net/server.go:helper`), unless exactly one file defines it: a C or C++ body then wins over its declaration in a header. Overloads share one key, which links to the first.
- **`url`:** `{path}` (relative to `root`) and `{line}` are filled in, and `{root}` becomes the folder's absolute path (with forward slashes, percent-encoded, and `/C:/…` on Windows), for links into a local editor: `vscode://file{root}/{path}:{line}` opens VS Code on any system, and `idea://open?file={root}/{path}&line={line}` opens IntelliJ IDEA on macOS (IntelliJ doesn't register `idea://` on Windows or Linux). A `url` without them gets `#L<line>` added, or the section name.

The scanner reads patterns, not a compiler's view, so a few declarations are out of reach: methods of anonymous classes, C++ templates spread over several lines, and local functions written as `const f = …` inside other functions, which it lists as free functions.

## Map settings

In **Edit**, **Map settings** opens a card with:

- **Title**, **Part of the title in the accent color** and **Subtitle**: the header.
- **A box opens when its text reaches N px**: how large a box's own text grows before the box opens into its next level (8–30 px, default 14). Its text fades over the next 8 px. Larger values keep each level readable longer.
- **Box edge to grab**: while editing, a press this close to a box's border (6–40 px, default 14) selects and moves the box; further inside, dragging moves the map, so a box that fills the screen doesn't block panning. Small boxes move from anywhere.
- **The longest move takes N s**: how long the longest animated move lasts (0–6 s in 0.2 s steps, default 2.4): following a link, Back, Forward, flying into a box, Fit and the + and − keys. Shorter moves take proportionally less, and 0 moves at once. A link to a place out of view zooms out until both places show, moves, and zooms in.
- **Ruler width**: drag the level ruler's right edge while editing (56–320 px; names wrap when it's narrow), and double-click it to go back to automatic, which fits the longest level name. Saved with the map like the other settings; `"ruler": <px>` in `zooschem.json` sets a default.
- **Mouse button for Back** and **for Forward**: none, the middle button, or side button 4 or 5 (default 4 and 5). Giving one the other's button sets the other to none.

Settings are saved with the map's other edits, undo like any edit, and **Defaults** returns to the values in `zooschem.json`.

## Keys on macOS, Windows and Linux

The keys are the same physical keys everywhere, and the map labels them for the system it runs on: in the help card, the button tips, the bookmark menu and the edit bar.

| Action | macOS | Windows and Linux |
| --- | --- | --- |
| Back, Forward | ⌘[ ⌘] (or ⌫ for Back) | Alt+← Alt+→ (or Backspace for Back) |
| Set or clear bookmark 1–9 | ⌃⇧1–9 | Ctrl+Shift+1–9 |
| Fly to bookmark 1–9 | ⌃1–9 | Ctrl+1–9 |
| Undo, redo (editing) | ⌘Z, ⇧⌘Z | Ctrl+Z, Ctrl+Y (or Ctrl+Shift+Z) |
| Save (editing) | ⌘S | Ctrl+S |
| Delete the selection (editing) | ⌫ | Backspace or Delete |

The bookmark keys use Control on the Mac too, because ⌘1–9 switch browser tabs there. On Windows and Linux, Ctrl+1–9 normally switch browser tabs; the map takes them while it has the focus.

## Back, Forward and mouse buttons

Every deliberate move remembers where you were: following a link (a ref frame, a lifeline head, a search result), flying into a box, a level on the ruler, Fit and one level up. **Back** returns there, and **Forward** goes ahead again until the next move; scrolling and dragging aren't steps of their own. Back keeps the last 49 moves, because browsers keep 50 history entries per tab and Back must not outrun them. Each of these steps is also an entry in the browser's own history, so whatever the browser treats as Back and Forward moves through the map: mouse side buttons 4 and 5, ⌘[ and ⌘] (Alt+← and Alt+→), trackpad swipes and the browser's Back button. In a frame that may not use the history, the map handles these buttons and keys itself. **Map settings** can assign other buttons; like the other settings, that choice is saved with the map and applies to everyone who opens it.

## Bookmarks

Up to nine numbered bookmarks, each on a box: anything with a card, including classes, methods, steps and ref frames.

- **⌃⇧1–9** (Ctrl+Shift+1–9 on Windows and Linux) bookmarks the box under the pointer with that number. Over a blue link, it bookmarks the box the link points to; with the pointer off the map, the selected box, else the box in view. The same keys on the same box remove it. A number already on another box moves here, and a box keeps one number, so a new number renumbers it. A short note says what happened.
- **⌃1–9** (Ctrl+1–9) flies to that bookmark with the same zoom-out, move, zoom-in as a link, switching lens when needed, and selects the box. Back returns from it.
- The **bookmark menu** next to Forward lists them all, with the lens for those in the other lens. It flies to one, removes one (×), and bookmarks the selected box or the box in view with the next free number.
- A box's card has a **Bookmark** row of 1–9 that does the same as the keys.

Each bookmarked box shows a badge with its number on its top-left corner, the same size at every zoom, so the overview shows where they all are; the minimap shows them as dots. Bookmarks keep the box, not the view, so they follow the box when it moves or the map is rebuilt; a deleted box's bookmark disappears, and comes back if the delete is undone. They are kept in this browser for this map (`<id>-bookmarks` in browser storage), not saved with the map; a private window starts without them.

## Sources, questions and markers

A map made from code and documents says where each part came from, and asks where its sources didn't settle something. Any box or step can carry:

| Field | Meaning | Shown in its card |
|---|---|---|
| `code` | A source link (see [Source links](#source-links)) | The file and line, linked |
| `doc`, `docAt` | The document it came from, relative to `docs.root`, and where in it (`"§4.2 Tab placement"`) | "From docs: …", linked through `docs.url` |
| `from: "inferred"`, `why` | Worked out, not read directly; `why` gives the evidence | "Inferred: …" |
| `from: "answer"` | Taken from an answer to an earlier question | "From your answer" |
| `ask: { q, guess, conflict }` | A question the sources left open, with the best guess; `conflict: true` when a document and the code disagree | A question box with an answer field |

`zooschem.json` names the documents' folder and their link: `"docs": { "root": "../docs", "url": "https://github.com/acme/library/blob/main/docs/{path}" }` (`{root}` works as for code).

A box with a question shows a badge on its top-right corner once it is large enough to read: amber **?** for open, red **!** for a conflict, grey **✓** once answered. The **Questions** button in the header (shown when the map has any) counts the open ones and lists them all, conflicts first; a row flies to its box. You answer in the box's card, without Edit: **Save answer** stores it with the edits, where `/zooschem:get` reads it, updates the map, and removes the question.

## Local server

```bash
python3 serve.py examples/minimal
```

Serves the map at `http://127.0.0.1:8770/` (`--port` to start elsewhere), built fresh on every load, and keeps its edits and answers in `edits.json` in the map folder instead of the browser. `/zooschem:get` and `/zooschem:set` read that file, and git can keep it next to the code. `build.py` puts `edits.json` into the pages it writes, so a published page shows the same layout; a page's own saved edits, once it has any, come first.

If a server for the same map folder is already running, it stops that one and takes its port, so the page always runs the current code. A port held by anything else (another map's server included) moves it to the next free one, up to 20 tries. Its first line is the map's address: `Serving at <url>`.

```bash
python3 serve.py --list            # the running map servers; * marks the one for this project's map
python3 serve.py --stop            # stop the server for this project's map
python3 serve.py --stop http://127.0.0.1:8771/   # stop exactly that server
```

`/zooschem:list` and `/zooschem:stop [url]` run these from Claude. Both look at ports 8770–8789, where map servers start, and see only servers started by this version of `serve.py`. `--stop` refuses an address where no map server runs, so it never touches anything else on that port.

Only this machine can connect, and only the map page itself can save: a save must come from the page's own address with the `X-ZooSchem` header, which other websites can't send. The same header guards stopping a server, so no web page can shut one down. The server writes no other file.

## Where edits are saved

In a Claude artifact with the `db` capability, edits go to the artifact's shared database (`layout/main`) and reach everyone who opens the page. Served by `serve.py`, they go to the map folder's `edits.json`. Anywhere else, they stay in that browser's local storage. Wherever they are saved, edits built into the page (from `edits.json`) are where a page starts.

Saved edits may come from other people, so the page checks them field by field before using them, and **Save** merges this page's changes since Edit into what is saved now: a box's place and size, an added element or arrow and a step's lifelines as a whole; titles, colors, kinds and other properties one by one; where both changed the same thing, this page wins. Both live in `src/edits.js`, which also holds the ranges and steps of the number settings. `build.py` puts it in the page ahead of `src/viewer.js`.

## Tests

- `python3 tests/test_languages.py` checks the source scanner on one sample per language in `tests/languages/src`, each with traps: braces and fake functions in comments and strings, calls inside bodies, nested types, constructors, extensions, C++ bodies outside their class.
- `python3 tests/test_set.py` runs `/zooschem:set`'s scripts on a small project made for each test. It checks the changes listed, the model and `edits.json` after `absorb.py`, the patch, undo (and its refusal when a file changed since), and a dry run that leaves the code as it was.
- `python3 tests/test_import.py` imports the Mermaid and PlantUML samples in `tests/diagrams` (C4 in both languages, a flowchart, an activity diagram with branches and loops, sequences, states, classes) and checks what they become.
- `python3 tests/test_model.py` checks flat models: the tree `build.py` makes, edges drawn between the boxes that share a parent, lifelines from `seq` lines, and `check_model.py`'s errors, answers and `--clear`.
- `python3 tests/test_serve.py` starts real servers on ports 8785–8786 (skipped when they're taken): a second server for the same map replaces the first, a port another program holds (listening, or only bound on all addresses) is passed over, a proxy set in the environment isn't used for these local calls, `--stop <url>` stops exactly that one and refuses anything that isn't a map server's address, a stop request without the `X-ZooSchem` header or from another site's page is refused, and a map that doesn't build gets no address.
- `python3 tests/test_bom.py` checks that files saved with a UTF-8 byte order mark, as PowerShell 5.1 and older Windows editors save them, read like any other: the map's JSON files, source files, documents and diagrams.
- `python3 -m unittest discover -s tests` runs them all. GitHub Actions runs them on Linux, macOS and Windows.
- Open `tests/edits.html` in a browser; no build or server is needed. It checks `src/edits.js`, meaning what saved edits may hold and how two saves merge. Its heading and tab title say PASS or FAIL, and each check is listed below.

The libraries and fonts in `vendor/` are listed there with their versions, sources, hashes and licenses.

## License

ZooSchem is released under the [MIT License](LICENSE). The libraries and fonts in `vendor/` keep their own licenses, listed in [`vendor/README.md`](vendor/README.md).
