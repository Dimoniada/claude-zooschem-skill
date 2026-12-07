---
name: stop
description: Stop a ZooSchem map server, the one at the address given or, without one, the server for the current project's map.
argument-hint: "[http://127.0.0.1:<port>/]"
---

# /zooschem:stop

Stops one map server that `serve.py` runs on this machine.

`ZS` is the plugin root, two folders above this skill's base directory (`<base>/../..`); resolve it to an absolute path once. On Windows, if `python3` isn't found or opens the Microsoft Store, run the command with `python` (or `py -3`).

Read the arguments: $ARGUMENTS

1. Run `python3 ZS/serve.py --stop [address]` in the current project.
   - With an address (`http://127.0.0.1:8771/`, or just `127.0.0.1:8771`): it stops exactly that server. It refuses an address where no map server runs, so nothing else on that port is touched.
   - Without one: it stops the server for the current map, `docs/architecture-map/` in this project (its git root, or the current folder outside git).
2. Report its lines: `Stopped <address>  <title>  <map folder>` for each server it stopped. When it stops nothing (exit status 1), relay its message and the list of running servers it prints, with the `*` on the current map's server if there is one.

The open map page can't save answers or edits once its server stops; `/zooschem:get` starts a new one.
