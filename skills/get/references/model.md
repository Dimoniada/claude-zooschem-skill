# model.json

```json
{
  "nodes": [
    {"id": "world", "kind": "world", "title": "Library", "sub": "Context", "text": "A lending library and its readers."},
    {"id": "reader", "parent": "world", "kind": "actor", "title": "Reader", "text": "Borrows and returns books."}
  ],
  "edges": [
    {"from": "reader", "to": "library", "label": "borrows books"}
  ]
}
```

Write one node per line, in reading order: a box shows its children in the order they are listed, where the layout allows. `build.py` turns the flat list into the tree the viewer reads, and `check_model.py` checks it.

## Nodes

| Field | Meaning |
|---|---|
| `id` | Unique and permanent: letters, digits and `_ . : / -`. Layout, bookmarks, answers and the user's edits are kept by id, so an id never changes once the map exists, even when the thing is renamed (change `title` and `code` instead). |
| `parent` | The id of the box it sits in. Only the world has none. |
| `kind` | See the table below. |
| `title` | What the box shows. Classes and methods as in the code: `BookService`, `lend(bookId, readerId)`, `find(id) -> Book?`. Other boxes: a short noun phrase. Steps: an imperative ("Record the loan"). Decisions: a question ("Book free?"). |
| `sub` | The small label above the title: `Container · Spring Boot`, `Component`, `class`, `interface`, `enum`, `struct`, `file`. |
| `text` | One or two sentences on what it is for, in the reader's terms. Don't restate the title. |
| `attrs` | Classes only: the key fields, as `"name: Type"`. |
| `code` | A code key from `outline.py --folder`: `Type`, `Type.member`, or a free function's name. The card then links to that file and line. |
| `target` | A `ref`'s target: the id of a flow or machine. Its title defaults to the target's. |
| `seq` | Action steps only: lifelines, see below. |
| `doc`, `docAt`, `from`, `why`, `ask` | Sources and questions: see [sources.md](sources.md). |

## Kinds, and what holds what

- Structure: world → `actor`, `system`, `external`; system → `container`; container → `component`; component → `class`; class → `method`.
- Behavior: component → `flow`, `machine`, `start`, `ref`; flow → `start`, `action`, `decision`, `end`, `ref`; machine → `init`, `state`, `end`.

A component shows its classes in the Structure lens and its mechanisms in the Behavior lens. Everything above components shows in both lenses.

| Kind | What it is |
|---|---|
| `world` | The context: exactly one, the whole picture. |
| `actor` | A person or role that uses the system, or another system that calls into it. |
| `system` | The system being mapped; usually one. |
| `external` | A system that isn't mapped: a payment provider, the OS, a hosted database, a third-party API. |
| `container` | A unit that runs or ships on its own: an app, service, web front end, CLI, worker, database, or a library released by itself. |
| `component` | Related code inside a container: a package, module, folder or feature. |
| `class` | A type: class, interface, struct, enum, protocol, trait or record. In C, and code without classes, a source file or a struct together with the functions that work on it. |
| `method` | A member function, or a free function under its file's or struct's class. |
| `flow` | A mechanism drawn as a block schema: what happens, step by step, once something starts it. |
| `machine` | A mechanism drawn as a state machine: the states something moves through. |
| `start` | In a flow, where it begins. In a component's Behavior view, a trigger that starts one of its mechanisms ("Every minute", "User presses Save"). |
| `ref` | A link to a mechanism elsewhere: in a component's Behavior view, or as a step that hands over to another mechanism. |
| `action` | A step that does something. |
| `decision` | A choice; its outgoing edges are labelled ("yes", "no", the cases). |
| `end` | Where a flow ends; it may be untitled. |
| `init`, `state` | A state machine's starting point and its states. |

## Edges

```json
{"from": "api.books.BookService", "to": "api.books.BookRepository", "label": "loads and saves books", "type": "use", "lens": "s"}
```

- `type`:
  - `use`: uses or calls; the default.
  - `compose`: owns.
  - `event`: sends an event or message, asynchronously.
  - `flow`: the next step, in flows and in a component's Behavior view.
  - `transition`: between a machine's states.
- `lens`: `"s"` shows the edge only in Structure, `"b"` only in Behavior, and no lens shows it in both. Use `"s"` for edges between classes. Flow and transition edges sit inside Behavior boxes and need no lens.
- `label`: a short verb phrase, such as "calls", "reads books" or "publishes LoanCreated". Add the protocol between containers: "REST/JSON", "SQL".
- An edge is drawn between the boxes that sit side by side on the way from one end to the other. A class in one container that uses a class in another becomes an arrow between the two containers, and nothing is drawn inside them. Write each level's own arrows with that level's labels. Arrows between the same pair (same type and lens) are drawn once, with the first label, so list the edges you write on purpose before any you derive.

## Lifelines (`seq`)

Put them on an action step where several objects work together. List the calls in order:

```json
"seq": [
  "LoanController > BookService: lend(bookId, readerId)",
  "BookService > BookRepository: find(bookId)",
  "BookService > Loan: Loan(book, reader)",
  "ref api.notify.send"
]
```

- `"A > B: message"`: A and B are box titles. A class title wins over a component, container, external, actor or system of the same name. A title that matches no box becomes a plain lifeline, which suits "User" or "OS". A message `name(…)` sent to a class links to that class's method whose title starts with `name(`.
- `"ref <id>"`: a frame that links to another flow or machine.
- Keep to the calls that explain the step, usually 3–10 lines.

## Ids

Make them readable and derive them from the place. Container `api`, component `api.books`, class `api.books.BookService`, method `api.books.BookService.lend`. Mechanisms go under their component (`api.books.lend`), steps under their mechanism (`api.books.lend.check`). Give an overload a suffix: `…lend-2`.

## A small complete example

```json
{
  "nodes": [
    {"id": "world", "kind": "world", "title": "Library", "sub": "Context", "text": "A lending library and its readers."},
    {"id": "reader", "parent": "world", "kind": "actor", "title": "Reader", "text": "Borrows and returns books.", "doc": "README.md", "docAt": "Who uses it"},
    {"id": "library", "parent": "world", "kind": "system", "title": "Library", "sub": "Internal system", "text": "Lends books to readers."},
    {"id": "mail", "parent": "world", "kind": "external", "title": "Mail service", "text": "Sends loan reminders.", "from": "inferred", "why": "MailClient posts to api.mailer.example"},
    {"id": "api", "parent": "library", "kind": "container", "title": "API", "sub": "Container · Spring Boot", "text": "Serves books and loans over HTTP.", "code": "LibraryApplication"},
    {"id": "api.books", "parent": "api", "kind": "component", "title": "Books", "sub": "Component", "text": "Lists books and lends them."},
    {"id": "api.books.BookService", "parent": "api.books", "kind": "class", "title": "BookService", "sub": "class", "text": "The lending rules.", "attrs": ["repo: BookRepository", "maxLoans: int"], "code": "BookService"},
    {"id": "api.books.BookService.lend", "parent": "api.books.BookService", "kind": "method", "title": "lend(bookId, readerId)", "text": "Lends a free book under the loan limit.", "code": "BookService.lend"},
    {"id": "api.books.BookRepository", "parent": "api.books", "kind": "class", "title": "BookRepository", "sub": "interface", "text": "Stores books and loans.", "code": "BookRepository"},
    {"id": "api.books.onLoan", "parent": "api.books", "kind": "start", "title": "POST /loans"},
    {"id": "api.books.lend", "parent": "api.books", "kind": "flow", "title": "Lend a book", "sub": "Block schema", "text": "From a request to a loan."},
    {"id": "api.books.lend.start", "parent": "api.books.lend", "kind": "start", "title": "Reader asks for a book"},
    {"id": "api.books.lend.free", "parent": "api.books.lend", "kind": "decision", "title": "Free and under the limit?", "code": "BookService.lend",
     "ask": {"q": "Is the loan limit per reader or per branch?", "guess": "Per reader"}},
    {"id": "api.books.lend.save", "parent": "api.books.lend", "kind": "action", "title": "Record the loan", "code": "BookService.lend",
     "seq": ["BookService > BookRepository: find(bookId)", "BookService > BookRepository: save(book)"]},
    {"id": "api.books.lend.end", "parent": "api.books.lend", "kind": "end"}
  ],
  "edges": [
    {"from": "reader", "to": "library", "label": "borrows books"},
    {"from": "library", "to": "mail", "label": "sends reminders"},
    {"from": "api.books.BookService", "to": "api.books.BookRepository", "label": "loads and saves", "lens": "s"},
    {"from": "api.books.onLoan", "to": "api.books.lend", "type": "flow"},
    {"from": "api.books.lend.start", "to": "api.books.lend.free", "type": "flow"},
    {"from": "api.books.lend.free", "to": "api.books.lend.save", "type": "flow", "label": "yes"},
    {"from": "api.books.lend.free", "to": "api.books.lend.end", "type": "flow", "label": "no"},
    {"from": "api.books.lend.save", "to": "api.books.lend.end", "type": "flow"}
  ]
}
```
