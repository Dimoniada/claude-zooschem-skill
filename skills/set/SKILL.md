---
name: set
description: Make the code match the changes made in a ZooSchem map. Plans first and waits for your OK, works on a git branch or with backups, runs the tests, then updates the map.
argument-hint: "[map folder] [--dry-run] [--undo] [change numbers or ids…]"
---

# /zooschem:set

Makes the code match the changes the user made in a ZooSchem map. The viewer marks each with a ✎ badge and lists them in its Changes menu. `changes.py` lists the same ones, with what each was before and where its code is.

**Tools.** `ZS` is the plugin root, two folders above this skill's base directory (`<base>/../..`); resolve it to an absolute path once. On Windows, if `python3` isn't found or opens the Microsoft Store, run the same commands with `python` (or `py -3`).

| Command | What it does |
|---|---|
| `python3 ZS/scripts/changes.py <map>` | The changes for code, numbered, with their ids, before and after, and code locations |
| `python3 ZS/scripts/safety.py begin <map> [--dry-run] <file>…` | Backs up the files you will touch, and the map's own files |
| `python3 ZS/scripts/safety.py add <map> <file>…` | Backs up more files once you find you need them |
| `python3 ZS/scripts/safety.py finish <map>` | Writes `change.patch`; on a dry run it also puts every file back |
| `python3 ZS/scripts/safety.py undo <map> [<name>]` / `list <map>` | Puts the files back / lists the changes made |
| `python3 ZS/scripts/absorb.py <map> <id>…` | Folds changes that are now in the code into the model and takes them out of `edits.json` |
| `python3 ZS/scripts/outline.py <map> --folder <path>`, `check_model.py <map>`, `ZS/build.py <map>` | As in `/zooschem:get` |

## Arguments

Read them: $ARGUMENTS

- The map folder: the one given, or `docs/architecture-map/` in the current project.
- `--undo`: run `safety.py undo <map>` and report which files are back. If the change made a git branch, also offer to switch back to the previous branch and delete it, and ask before deleting it. Then stop.
- `--dry-run`: do everything below except leave the code as it was. Skip the OK in step 2, since nothing changes.
- Change numbers or ids: only those changes; otherwise all of them.

The changes must be in `<map>/edits.json`. That is where the map saves them when served with `serve.py`. Edits made in a page opened from disk stay in that browser; if `edits.json` is missing, say so and stop.

## Steps

1. **Read the changes.** Run `changes.py <map>`, then read `zooschem.json` (`source.root` is the code) and the code around each change.
2. **Plan, then wait for the OK.** For each change, say what you'll do in the code, as in [references/changes.md](references/changes.md): the files, the functions, the callers and tests to update or add. Where a change is ambiguous or risky, give your proposal and ask, one question per change. Show the plan and wait for the user's OK. Don't touch code before it.
3. **Make it safe.**
   - In a git repository with commits:
     - Run `git status --porcelain -- <files you'll touch>`. If those files have uncommitted work, ask whether to commit or stash it first, or go on with it.
     - Then create a branch with `git switch -c zooschem/set-<yyyymmdd-hhmm>`.
   - Without git, or in a repository with no commits, skip the branch. Mention once that `git init` would give a branch next time, but never run it yourself.
   - Either way, run `safety.py begin <map> [--dry-run] <files you'll touch>`. Run `safety.py add` for any file you find you need later.
4. **Change the code.** Make the plan's changes in the project's own style: update every caller of what you rename or remove, add or update tests, and keep the edits to what the changes need.
5. **Check the code.** Build and run the tests, with the project's own commands from its README, build files or CI configuration. Fix failures your change caused. Report failures that were already there; don't fix them.
6. **Fold the changes into the map.**
   - Run `absorb.py <map> <ids of the changes made>`. It does not take the changes you skipped.
   - Give boxes for new code their `code` keys: run `outline.py <map> --folder <path>` and edit the model file the box is in. Also set `code` on renamed boxes whose key changed.
   - Run `check_model.py <map>` until it shows no errors, then `build.py <map>`.
7. **Finish** with `safety.py finish <map>`. It writes the patch and, on a dry run, puts every file back.
8. **Report.**
   - For each change, what you did and where (`file:line`), or why you skipped it.
   - The test result.
   - The branch name, or the backup folder, and the patch path.
   - How to undo it: `/zooschem:set --undo`. With git: `git switch -` and `git branch -D <branch>`, or `git restore`.
   - Don't commit anything unless the user asks.

## Rules

- The map is the request; the code is the truth about everything else. When a change conflicts with the code (a rename that clashes with an existing name, or removing something still in use), stop and ask in the plan.
- Do only what the changes ask. Layout, colors and descriptions are map edits and stay in `edits.json`. Don't refactor beyond the changes.
- A change you can't make, or the user declines, stays in the map: don't pass its id to `absorb.py`.
