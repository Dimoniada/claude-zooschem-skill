# What goes on each level

The viewer's levels are fixed. Structure: Context, Containers, Components, Classes, Methods. Behavior: Context, Containers, Components, then Major logic (a component's mechanisms), Block schemas (their steps) and Lifelines (who calls whom inside a step). Fill each level from the code; leave a level thin rather than padding it.

## Structure

**Context (inside the world).**
- Actors: who uses the system. Look in the documents, auth roles, the API's clients and the CLI's usage.
- The system itself.
- Externals: what it calls out to, found in HTTP clients and their base URLs, SDK imports, database drivers, queues, and OS services. Configuration files and environment variable names name them too.
- Edges: actor → system ("places orders"), and system → external, saying what for ("charges cards").

**Containers (inside the system).**
- Each unit that runs or ships on its own gets one: a build module with a `main`, an app in `package.json`, a Dockerfile, a Go `main` package, an Xcode or Gradle target.
- Data stores the system owns are containers too (database, cache, queue), with a sub such as `Container · PostgreSQL`.
- A library's repository has the library as its container, plus any example app or CLI.
- Edges: who calls whom, with the protocol.

**Components (inside a container).**
- Groups of code with one job: usually packages or folders.
- The outline's Uses lines give the arrows between them, and the names in each line suggest the labels.
- Merge tiny folders into one component. Split a huge folder by feature.
- Aim for 3–9 per container.

**Classes (inside a component, Structure lens).**
- The types that carry the design: the public API, the core logic, the main entities of the data model, and interfaces with their main implementations. Leave out DTO swarms, generated code and trivial helpers, or show one representative.
- Edges among classes of the same component get `"lens": "s"`.
- One big file of functions (a 3,000-line script) is a component of its own. Group its functions into a few classes by job, following the file's section comments where it has them. Title each class by its job ("Camera"), with `sub: "section of viewer.js"`, `from: "inferred"` and a `why` naming the section. Its methods keep their own code keys.

**Methods (inside a class).**
- Entry points, methods named in lifelines, and methods that hold the logic.
- Use the code's signature in the title, shortened if long: `lend(bookId, readerId)`.

## Behavior

**Major logic (a component in the Behavior lens).**
- Its mechanisms: `flow` for step-by-step logic, `machine` for something with a lifecycle (status, connection, mode).
- What starts them: `start` nodes such as "POST /loans", "Every minute", "App launch" or "Message on loans.created".
- `ref` nodes for mechanisms in other components that it hands over to, or is started from.
- Connect these with `flow` edges, labelled with what passes ("loan created").
- Pick 1–5 mechanisms per component: request handlers end to end, scheduled jobs, event handlers, startup, the core algorithm. A component that only holds data or helpers can have none.

**Block schemas (inside a flow).**
- 4–15 steps: start → actions and decisions → end. A step is one meaningful action, not one line of code.
- A decision marks a branch that changes the outcome: validation fails, cache hit, retry. Label its edges.
- An error path gets one "fails" branch to an end, unless the error handling is the point.
- Link each step to the method that does it (`code`).
- A step that hands over to another component's mechanism is a `ref` step.

**State machines (inside a machine).**
- States come from enums and the code that switches them; transitions are labelled with their events.

**Lifelines (on an action step).**
- Use `seq` when two or more objects work together inside the step.
- Participants are class titles. Use a container or external title when the call crosses out of the code, such as "Database" or "Stripe".

## Reading the code

- Start at the entry points the outline lists and follow the calls. Grep for callers ("who calls X"), for registrations (routes, handlers, listeners, dependency injection wiring), and for configuration.
- For each class: its role (name, public methods, fields), and who uses it (Uses lines, grep).
- Read enough to be right about what you draw, not every file. Something you worked out without reading it directly is `from: "inferred"` with `why`.
- A key missing from `outline.py --folder` can't be linked: leave `code` out rather than guess. The scanner reads patterns, so a few declarations are out of its reach: methods of anonymous classes, C++ templates spread over several lines, and local `const f = …` functions.

## Languages

| Language | Components | Classes, methods and keys |
|---|---|---|
| Java, Kotlin | Packages | Annotations mark roles and entry points: `@RestController`, `@Service`, `@Repository`, `@Component`, `@Scheduled`, `@KafkaListener`, `@EventListener`. Kotlin top-level functions are free functions. |
| C# | Namespaces or folders | Classes as usual. Controllers, hosted services and DI registration (`AddScoped`…) mark roles. |
| TypeScript, JavaScript | Folders or features | Routes (Express, Fastify, Next.js pages), stores and React components. A file of free functions can be a class titled by the file (`sub: "module"`), with its functions as methods; their keys are the bare function names. |
| Python | Packages or modules | Classes as usual. A module of functions can be a class titled by the module (`sub: "module"`). |
| Go | Packages | Structs and interfaces are classes, their methods keyed `Type.Method`. Free functions go under a class for their file or package. |
| Rust | Workspace crates are containers when built on their own; modules are components | Structs, enums and traits are classes; `impl` methods are keyed `Type.method`. |
| Swift | Targets are containers; folders or groups are components | Classes, structs, enums, protocols; methods from extensions are keyed under their type. |
| C | Folders or libraries | No classes. Either a struct with the functions that take it (`buffer_append(Buffer*)` belongs to `Buffer`), or a source file (title the file name, `sub: "file"`). Methods are the functions, keyed by their bare names. Public functions are declared in headers; `static` ones are private to their file, so leave most of them out. |
| C++ | Folders or namespaces | Classes as usual. A method defined outside its class (`Engine::tick`) is keyed `Engine.tick`; namespaces are left out of keys. |
| Lua | Modules | A module table is a class, its functions keyed `M.name` as the outline shows. |
