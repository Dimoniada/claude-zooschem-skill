---
name: list
description: List the ZooSchem map servers running on this machine with their addresses; a star marks the one for the current project's map.
argument-hint: "[map folder]"
---

# /zooschem:list

Lists the map servers that `serve.py` runs on this machine: their address, the map's title and its folder.

`ZS` is the plugin root, two folders above this skill's base directory (`<base>/../..`); resolve it to an absolute path once. On Windows, if `python3` isn't found or opens the Microsoft Store, run the command with `python` (or `py -3`).

Read the arguments: $ARGUMENTS

1. Run `python3 ZS/serve.py --list [map folder]` in the current project. The map folder is optional: without it the current map is `docs/architecture-map/` in this project (its git root, or the current folder outside git).
2. Show its output as it is, in a code block. Each line is `<mark> <address>  <title>  <map folder>`; the mark `*` is the server for the current map, the one this project and this chat work on.
3. Say in one line what the star means. If no line has a star, say that no server shows this project's map and that `/zooschem:get` starts one. If nothing is running, say so.

Only servers started by the current `serve.py` answer the listing; it looks at ports 8770–8789, where map servers start.
