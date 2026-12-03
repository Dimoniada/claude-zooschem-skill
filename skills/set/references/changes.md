# From map changes to code changes

What each change in `changes.py` asks of the code, and what to check before planning it.

| Change | In the code |
|---|---|
| **Added** method | A new method in the class's file, next to its siblings (`its siblings' code` shows where). Its title is the signature; its description and any note say what it does. Plan its callers too, if a note or a lifeline names them. |
| **Added** class | A new type in the component's folder, in its own file if the language and project do that. Add its attributes and methods if they were added inside it. |
| **Added** component or container | A new package, module or folder, or a new deployable unit. This is large: plan its skeleton and confirm it before writing much. |
| **Added** step in a flow | New logic inside the method the flow's steps link to, at the place the arrows show. Check that the decision branches match. |
| **Added** flow, machine, trigger or ref | New behavior: a handler, job, state enum and transitions, or a call into another mechanism. Confirm what triggers it. |
| **Renamed** class or method | Rename the declaration and every use: callers, imports, tests, reflection and configuration strings, documentation comments. Search for the old name across the whole code root. If it is part of a public API, ask about keeping the old name as a deprecated alias. |
| **Renamed** step or box without code | Nothing in the code, unless its link names a method whose name should follow; then propose renaming it. |
| **Kind changed** | For example a class that becomes an interface, or an action that becomes a decision. Plan the change in the code that matches it, and ask when it isn't obvious. |
| **Attributes changed** | Add, remove or retype fields. Update constructors, serialization, database mappings and tests. |
| **Links elsewhere** (a ref's target) | The step now hands over to another mechanism: change the call. |
| **Lifelines changed** | The calls inside a step, in order. `was` and `now` show them line by line: add, remove or reorder the calls in the step's method. |
| **Change for code** (a note) | Read the note and the code at the box. Turn it into a concrete plan, and ask if it is unclear. |
| **Removed** box | Delete the class or method and its uses, or the step's logic. If something still uses it, list those uses in the plan and ask. A removed box takes everything inside it along. |
| **Arrow added** | A new dependency or call between the two boxes (`label` says which). Plan where the call goes. For an arrow between two steps, plan a new path in the flow. |
| **Arrow removed** | Remove that dependency or call (the `model edges` line shows which model edges it stands for), or the path between the two steps. |

When the plan is done, every change has one of three things: a code change with its files, "nothing in the code" with the reason, or a question.
