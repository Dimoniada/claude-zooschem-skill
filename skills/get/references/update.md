# Update run

The map exists. Bring it up to date with the code, the documents and the answers typed into it, keeping every id.

1. **Read the map**: `zooschem.json` (source, docs, model files) and the model files.
2. **Run `check_model.py <map> --coverage`.** It lists:
   - answers to apply
   - code keys no longer in the source, with close matches
   - code files that no box links to
   - edits the user made in the map
3. **Apply each answer** the way it says.
   - Change titles, texts, steps and edges as the answer requires. If it confirms your guess, the box stays as it is.
   - Set `"from": "answer"`, which replaces `inferred` and `why`; keep `code` and `doc` if they are still true. Remove `ask`.
   - If an answer is unclear or opens a new question, write the new question into `ask`.
   - Apply answers the user gives in chat the same way.
   - Then run `check_model.py <map> --clear <id> …` with every id whose answer you used. This removes those answers from `edits.json`, so they don't sit under a new question later.
4. **Fix stale code links.** Each one points at a class or method that was renamed, moved or deleted.
   - Find it: the close matches, a grep for the old name, `git log -S<name>`.
   - Renamed or moved: update `code` and `title`, and keep the id.
   - Deleted: remove the node, its children, the edges to it, `seq` lines naming it and refs to it. If it is still planned, keep it without `code` instead; the card then says it is not in the code yet.
5. **Place new code.** For each file no box links to, decide one of these:
   - It belongs to a mapped component: add its classes and methods.
   - It is a new component: add it, with its edges and its Behavior.
   - It isn't worth mapping (tests, generated code, trivial helpers): say so in the report. If a whole folder never belongs, add it to `source.exclude`.
6. **Changed behavior.** When the code under a mechanism changed, re-read it and update the steps and lifelines.
   - Find the date of the last update with `git log -1 --format=%cI -- <map>/model.json`, or the file's modified time.
   - Then list what changed since: `git log --since=<date> --name-only -- <source root>`.
7. **Documents.** Re-read the cited sections of documents that are newer than the model. A new disagreement with the code becomes a conflict question.
8. **Leave the user's edits alone.** `edits.json` holds what the user did in the map: layout, titles, texts, colors, added boxes and arrows. These apply over the model by id.
   - Never edit `edits.json` yourself; `--clear` is the one exception.
   - A box the user retitled shows their title. Change the model's title only when the code changed.
   - Boxes and arrows the user added are planned changes for `/zooschem:set`. Leave them, and mention them in the report.
9. **Keep the ids.** Never rename or renumber them. New nodes get new ids.
10. **Check, build and report.** Run `check_model.py` until it shows no errors, then `build.py`. Report:
    - what was added, removed and updated
    - the answers applied
    - new questions
    - edits waiting for `/zooschem:set`
