// ZooSchem: a zoomable map viewer and editor. Lays every container out with ELK, then draws only what is on
// screen and large enough, revealing a box's contents as it grows (semantic zoom). Screen positions are computed
// in doubles every frame, so deep zoom stays sharp.
(function () {
  "use strict";

  var CONFIG = window.ZOOSCHEM_CONFIG || {};
  var MODEL = window.ZOOSCHEM_MODEL;
  // Source links: a key maps to a line of the one source file, or to [index into FILES, line] for a folder.
  var CODE = window.ZOOSCHEM_CODE || {};
  var FILES = window.ZOOSCHEM_FILES || [];
  var ANCHORS = window.ZOOSCHEM_ANCHORS || {};
  var BUILT_EDITS = window.ZOOSCHEM_EDITS || null;
  var SRC = CONFIG.source || {};
  var SRC_NAME = SRC.name || "source";
  var CODE_URL = SRC.url || "";
  var STORE_ID = CONFIG.id || "zooschem";
  // Shortcuts are written the Mac way. Elsewhere they read Ctrl, Alt and Shift (⌘ is Ctrl there), the browser's
  // Back and Forward are Alt+← and Alt+→, and redo is Ctrl+Y. The keys themselves work the same on both.
  var MAC = /mac|iphone|ipad|ipod/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "");
  var PC_KEYS = { "⌘[": "Alt+←", "⌘]": "Alt+→", "⇧⌘Z": "Ctrl+Y", "⌫": "Backspace" };
  function keyLabel(s) {
    return MAC ? s : s.replace(/⇧⌘Z|⌘\[|⌘\]|⌫|[⌃⌥⇧⌘]+/g, function (m, at) {
      if (PC_KEYS[m]) return PC_KEYS[m];
      var names = [/[⌃⌘]/.test(m) && "Ctrl", /⌥/.test(m) && "Alt", /⇧/.test(m) && "Shift"].filter(Boolean).join("+");
      return /[^\s,.;)]/.test(s.charAt(at + m.length)) ? names + "+" : names;
    });
  }
  if (!MAC) document.querySelectorAll("kbd, [title]").forEach(function (el) {
    if (el.tagName === "KBD") el.textContent = keyLabel(el.textContent);
    if (el.title) el.title = keyLabel(el.title);
  });
  // Map settings: defaults from zooschem.json, overridden by what is saved with the map's edits. Their ranges
  // and steps are in src/edits.js. Moves take up to `flight` seconds (0: at once); shorter ones take less.
  var EDITS = window.ZooSchemEdits, RANGE = EDITS.SETTINGS, RULER_MIN = EDITS.RULER[0], RULER_MAX = EDITS.RULER[1], FLIGHT = 2.4;
  var UNIT = { reveal: " px", grab: " px", flight: " s" };
  var BUTTON_INDEX = { 3: 1, 4: 3, 5: 4 };
  var MOUSE_CHOICES = [[0, "None"], [3, "Middle button"], [4, "Side button 4"], [5, "Side button 5"]];
  function buttonOr(v, fallback) { v = +v; return EDITS.MOUSE.indexOf(v) >= 0 ? v : fallback; }
  var DEFAULTS = {
    title: CONFIG.title || "ZooSchem map", accent: CONFIG.accent || "", subtitle: CONFIG.subtitle || "",
    reveal: EDITS.number("reveal", +CONFIG.reveal || 14),
    grab: EDITS.number("grab", +CONFIG.grab || 14),
    ruler: Math.round(+CONFIG.ruler) ? clamp(Math.round(+CONFIG.ruler), RULER_MIN, RULER_MAX) : 0,
    flight: CONFIG.flight === undefined ? FLIGHT : EDITS.number("flight", +CONFIG.flight || 0),
    mouseBack: buttonOr((CONFIG.mouse || {}).back, 4), mouseForward: buttonOr((CONFIG.mouse || {}).forward, 5)
  };

  var LEVEL_NAMES = {
    s: ["Context", "Containers", "Components", "Classes", "Methods"],
    b: ["Context", "Containers", "Components", "Major logic", "Block schemas", "Lifelines"]
  };
  var KIND_LABEL = {
    world: "Context", actor: "Actor", external: "External system", system: "Internal system", container: "Container",
    component: "Component", "class": "Class", method: "Method", flow: "Block schema", machine: "State machine",
    action: "Step", decision: "Decision", start: "Start", end: "End", state: "State", init: "Initial state", ref: "Link"
  };
  var STYLE = {
    actor: ["t-actor", "s-actor", 22, 1.4], external: ["t-ext", "s-ext", 10, 1.2], system: ["t-system", "s-system", 14, 2],
    container: ["t-container", "s-container", 12, 1.6], component: ["t-component", "s-component", 10, 1.4],
    "class": ["t-class", "s-class", 3, 1.4], method: ["t-method", "s-method", 6, 1.1],
    flow: ["t-flow", "s-flow", 12, 1.4], machine: ["t-machine", "s-machine", 12, 1.4]
  };
  var STEP = { action: 1, decision: 1, start: 1, end: 1, state: 1, init: 1, ref: 1 };
  var BOXW = { actor: 220, external: 230, system: 300, container: 340, component: 240, "class": 270, method: 250, flow: 280, machine: 280 };
  var S = { pad: 12, title: 16, sub: 10.5, body: 12.5, mono: 12, lh: 1.32 };
  var REV0 = 220, REV1 = 360, TXT0 = 14, TXT1 = 22;
  // Each level's zoom is at least this many times the one above it. Without it, a box that nearly fills its parent
  // (a system with one big container) gives two levels the same zoom: their ruler ticks overlap and levelGate has no
  // range to fade in. 2.25 = 1.5², so levelGate's fade (1.05× to 1.5× the tick) always fits before the next tick.
  var LEVEL_STEP = 2.25;

  var FT = '"IBM Plex Sans Condensed", "Arial Narrow", system-ui, sans-serif';
  var FB = '"IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif';
  var FM = '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace';
  function fnt(role, px) {
    px = Math.max(0.1, Math.round(px * 100) / 100);
    if (role === "title") return "600 " + px + "px " + FT;
    if (role === "mono") return "500 " + px + "px " + FM;
    if (role === "sub") return "500 " + px + "px " + FB;
    if (role === "bold") return "600 " + px + "px " + FB;
    return "400 " + px + "px " + FB;
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smooth(a, b, v) { var t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  // A box opens into its next level only once it is wide enough AND its own text has grown to a readable
  // TXT0 px, so the user reads that text before it fades; the fade ends at TXT1 px.
  function reveal(innerPx, textPx) { return Math.min(smooth(REV0, REV1, innerPx), smooth(TXT0, TXT1, textPx)); }
  // At a level's own zoom (its tick on the ruler) only that level shows: a box of depth d stays closed there and
  // opens once the zoom passes 1.05× that tick, fully by 1.5× (or halfway to the next level, if that is sooner).
  function levelGate(n) {
    var ks = levelK[lens], d = n.depth;
    if (!ks || d < 1 || d >= ks.length) return 1;
    var lo = ks[d - 1] * 1.05, hi = Math.min(ks[d - 1] * 1.5, Math.sqrt(ks[d - 1] * ks[d]));
    return hi > lo ? smooth(Math.log(lo), Math.log(hi), Math.log(t.k)) : 1;
  }

  // ------------------------------------------------------------------ model

  // Every element by id. Each knows its parent, its depth, the one lens it shows in (only, when it is not in both)
  // and what it was before any edits (_orig).
  var byId = {};
  function adopt(n, parent, inFlows) {
    n.parent = parent; n.depth = parent ? parent.depth + 1 : 0; n.L = {};
    n.only = !parent ? null : inFlows ? "b" : parent.only || (parent.kind === "component" ? "s" : null);
    n._orig = { title: n.title, text: n.text, kind: n.kind, sub: n.sub, attrs: n.attrs, code: n.code || null, target: n.target, seq: n.seq || null };
    n._seqJSON = n.seq ? JSON.stringify(n.seq) : "";
    byId[n.id] = n;
  }
  (function prep(n, parent, inFlows) {
    adopt(n, parent, inFlows);
    (n.children || []).forEach(function (c) { prep(c, n, false); });
    (n.flows || []).forEach(function (c) { prep(c, n, true); });
  })(MODEL, null, false);
  function allNodes() { return Object.keys(byId).map(function (id) { return byId[id]; }); }

  // Who uses what: classes, boxes and methods named in lifelines; mechanisms reached through ref links (see rebuildIndex).
  var usedIn = {}, reachedFrom = {};
  function addTo(map, id, n) { if (id && (map[id] = map[id] || []).indexOf(n) < 0) map[id].push(n); }
  function isMechanism(n) { return n.kind === "flow" || n.kind === "machine"; }
  function kindLabel(n) { return n.kind === "start" && n.parent && n.parent.kind === "component" ? "Trigger" : KIND_LABEL[n.kind] || n.kind; }

  function listOf(n, lens) {
    if (n.kind === "component") return (lens === "b" ? n.flows : n.children) || [];
    return n.children || [];
  }
  function kids(n, lens) { return listOf(n, lens).filter(function (k) { return !edits.removed[k.id]; }); }
  function baseKids(n, lens) { return listOf(n, lens).filter(function (k) { return !k._added; }); }
  function edgesOf(n, lens, ids) {
    return (n.edges || []).filter(function (e) {
      return (!e.lens || e.lens === lens) && ids[e.from] && ids[e.to];
    });
  }
  function inLens(n, l) { return !n.only || n.only === l; }
  function lensFor(n) { return inLens(n, lens) ? lens : n.only; }
  function codeAt(key) {
    var v = key && CODE[key];
    return !v ? null : typeof v === "number" ? { path: "", line: v } : { path: FILES[v[0]] || "", line: v[1] };
  }
  function codeLine(n) { return codeAt(n.code); }
  function codeText(at) { return at.path ? at.path + ":" + at.line : SRC_NAME + " · line " + at.line; }
  // The source's url either names its parts ({path}, {line}) or takes a #fragment: a section name, else L<line>.
  function codeHref(at) {
    if (!CODE_URL) return "";
    if (/\{(path|line)\}/.test(CODE_URL)) return CODE_URL.replace(/\{path\}/g, encodeURI(at.path)).replace(/\{line\}/g, at.line);
    return CODE_URL + "#" + (ANCHORS[at.line] || "L" + at.line);
  }

  // What can be added inside each kind of box (a component holds classes in Structure, mechanisms in Behavior).
  var PALETTE = {
    world: [["actor", "Actor"], ["system", "Internal system"], ["external", "External system"]],
    system: [["container", "Container"]],
    container: [["component", "Component"]],
    "component:s": [["class", "Class"]],
    "component:b": [["flow", "Block schema"], ["machine", "State machine"], ["start", "Trigger"], ["ref", "Link"]],
    "class": [["method", "Method"]],
    flow: [["start", "Start"], ["action", "Step"], ["decision", "Decision"], ["end", "End"], ["ref", "Link"]],
    machine: [["init", "Initial state"], ["state", "State"], ["end", "Final state"]]
  };
  // The Add row can offer fewer buttons than there are kinds: the context adds a Block, whose kind is picked in its card.
  var ADD_AS = { world: [["actor", "Block"]] };
  var ADD_LABEL = {};
  Object.keys(PALETTE).forEach(function (k) { PALETTE[k].forEach(function (e) { ADD_LABEL[e[0]] = ADD_LABEL[e[0]] || e[1]; }); });
  var NEW_TITLE = { actor: "New block", system: "New block", external: "New block", container: "New container",
    component: "New component", "class": "NewClass", method: "newMethod()", flow: "New block schema", machine: "New state machine",
    start: "Start", action: "New step", decision: "New decision?", state: "New state" };
  var HOLDS = { system: 1, container: 1, component: 1, "class": 1, flow: 1, machine: 1 };
  var FLOW_KINDS = { flow: 1, machine: 1, start: 1, ref: 1 };
  var CODE_KINDS = { method: 1, action: 1, decision: 1, state: 1, start: 1 };
  var EDGE_KIND = { use: "Uses or calls", compose: "Owns (composition)", event: "Event in a runtime story", flow: "Next step", transition: "Transition" };
  var HEX = EDITS.HEX;
  var COLOR_FIELDS = { fill: "Fill", stroke: "Border", ink: "Text" };
  function paletteFor(n, l) { return (n && PALETTE[n.kind === "component" ? "component:" + l : n.kind]) || []; }
  function accepts(n, kind, l) { return paletteFor(n, l).some(function (e) { return e[0] === kind; }); }
  function addPaletteFor(n, l) { return (n && ADD_AS[n.kind]) || paletteFor(n, l); }
  function addLabel(kind, into, l) { var e = addPaletteFor(into, l).filter(function (x) { return x[0] === kind; })[0]; return e ? e[1] : ADD_LABEL[kind] || kind; }
  // Kinds whose boxes say what they are in the label above the title.
  var TYPE_LABELED = { actor: 1, system: 1, external: 1, flow: 1, machine: 1 };
  function compOf(n) { for (var p = n; p; p = p.parent) if (p.kind === "component") return p; return null; }
  function titleOf(n) { return n.title || kindLabel(n); }

  // ------------------------------------------------------------------ text

  var mctx = document.createElement("canvas").getContext("2d");
  function tw(t, font) { mctx.font = font; return mctx.measureText(t).width; }
  function wrap(text, font, maxW) {
    if (!text) return [];
    mctx.font = font;
    var out = [];
    String(text).split("\n").forEach(function (para) {
      var line = "";
      para.split(/\s+/).forEach(function (word) {
        if (!word) return;
        var test = line ? line + " " + word : word;
        if (mctx.measureText(test).width <= maxW) { line = test; return; }
        if (line) out.push(line);
        // A word wider than the box breaks too, at a capital letter or bracket when one is near the end.
        while (word.length > 2 && mctx.measureText(word).width > maxW) {
          var cut = word.length - 1;
          while (cut > 1 && mctx.measureText(word.slice(0, cut)).width > maxW) cut--;
          for (var nice = cut; nice > cut / 2; nice--) if (/[A-Z(_.:,]/.test(word[nice])) { cut = nice; break; }
          out.push(word.slice(0, cut));
          word = word.slice(cut);
        }
        line = word;
      });
      if (line) out.push(line);
    });
    return out;
  }

  // A box's text laid out at its natural width, or at width w once it has been resized by hand.
  function measure(n, w) {
    var key = w || 0;
    if (!n._mc) n._mc = {};
    if (n._mc[key]) return n._mc[key];
    var m;
    if (n.kind === "ref") {
      var fr = fnt("bold", S.body), lim = w ? Math.max(30, w - 40) : 170;
      var rl = wrap(n.title + " ↗", fr, lim), subL = n.sub ? wrap(n.sub, fnt("body", S.sub), lim) : [];
      var rw = Math.max.apply(null, rl.map(function (l) { return tw(l, fr); }).concat(subL.map(function (l) { return tw(l, fnt("body", S.sub)); }), [60]));
      m = { w: w || rw + 40, h: rl.length * S.body * S.lh + subL.length * S.sub * S.lh + 30, lines: rl, subLines: subL, role: "bold" };
    } else if (STEP[n.kind]) {
      if (n.kind === "end" || n.kind === "init") m = { w: 24, h: 24, lines: [] };
      else {
        var f = fnt(n.kind === "start" ? "bold" : "body", S.body), dec = n.kind === "decision";
        var maxW = w ? Math.max(20, dec ? (w - 34) / 1.5 : w - 30) : dec ? 140 : 180;
        var lines = wrap(n.title, f, maxW);
        var widest = Math.max.apply(null, lines.map(function (l) { return tw(l, f); }).concat([36]));
        var th = lines.length * S.body * S.lh;
        if (dec) m = { w: w || Math.max(168, widest * 1.5 + 34), h: Math.max(80, th * 1.8 + 36), lines: lines, role: "body" };
        else m = { w: w || widest + 30, h: th + 22, lines: lines, role: n.kind === "start" ? "bold" : "body" };
      }
    } else {
      var bw = w || BOXW[n.kind] || 240, inner = bw - 2 * S.pad;
      var isMethod = n.kind === "method";
      var titleRole = isMethod ? "mono" : "title", titleSize = isMethod ? S.mono + 0.5 : S.title;
      var titleLines = wrap(n.title, fnt(titleRole, titleSize), inner);
      var subLines = n.sub ? wrap(n.sub.toUpperCase(), fnt("sub", S.sub), inner) : [];
      var attrLines = [];
      (n.attrs || []).forEach(function (a) { attrLines = attrLines.concat(wrap(a, fnt("mono", S.mono - 1), inner)); });
      var textLines = wrap(n.text, fnt("body", S.body), inner);
      var titleH = titleLines.length * titleSize * 1.18;
      var subH = subLines.length * S.sub * S.lh;
      var attrsH = attrLines.length ? attrLines.length * (S.mono - 1) * S.lh + 12 : 0;
      var headerH = S.pad + subH + (subH ? 4 : 0) + titleH + attrsH + 8;
      var textH = textLines.length * S.body * S.lh;
      m = { w: bw, inner: inner, titleRole: titleRole, titleSize: titleSize, titleLines: titleLines, subLines: subLines,
            attrLines: attrLines, textLines: textLines, titleH: titleH, subH: subH, attrsH: attrsH, headerH: headerH, textH: textH };
    }
    n._mc[key] = m;
    return m;
  }

  // ------------------------------------------------------------------ layout

  var elk = null;
  var ELK_OPTS = {
    "elk.algorithm": "layered",
    "elk.edgeRouting": "ORTHOGONAL",
    "elk.spacing.nodeNode": "34",
    "elk.layered.spacing.nodeNodeBetweenLayers": "52",
    "elk.spacing.edgeNode": "16",
    "elk.spacing.edgeEdge": "10",
    "elk.layered.spacing.edgeNodeBetweenLayers": "16",
    "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
    "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    "elk.separateConnectedComponents": "true",
    "elk.padding": "[top=16,left=16,bottom=16,right=16]"
  };

  function routePoints(re) {
    var pts = [];
    (re.sections || []).forEach(function (s) {
      pts.push(s.startPoint);
      (s.bendPoints || []).forEach(function (b) { pts.push(b); });
      pts.push(s.endPoint);
    });
    return pts;
  }

  function elkGraph(n, ks, es, lens, dir) {
    var opts = Object.assign({}, ELK_OPTS, { "elk.direction": dir });
    if (n.kind === "flow") opts["elk.layered.spacing.nodeNodeBetweenLayers"] = "34";
    return {
      id: n.id + "#" + lens + dir, layoutOptions: opts,
      children: ks.map(function (k) {
        var c = { id: k.id, width: k.L[lens].w, height: k.L[lens].h };
        if (k.kind === "start" || k.kind === "init") c.layoutOptions = { "elk.layered.layering.layerConstraint": "FIRST" };
        return c;
      }),
      edges: es.map(function (e, i) {
        return {
          id: "e" + i, sources: [e.from], targets: [e.to],
          labels: e.label ? [{ text: e.label, width: tw(e.label, fnt("body", 10.5)) + 10, height: 15,
                               layoutOptions: { "elk.edgeLabels.placement": "CENTER" } }] : []
        };
      })
    };
  }

  async function layoutChildren(n, ks, lens) {
    var ids = {};
    ks.forEach(function (k) { ids[k.id] = true; });
    var es = edgesOf(n, lens, ids);
    var pos = {}, routes = [], LW, LH;
    if (!es.length) {
      var list = n.kind === "class";
      var cols = list ? 1 : Math.max(1, Math.ceil(Math.sqrt(ks.length * 1.4)));
      var gap = list ? 14 : 30, pad = 16, x = pad, y = pad, rowH = 0, col = 0, maxX = 0;
      ks.forEach(function (k) {
        var b = k.L[lens];
        if (col === cols) { y += rowH + gap; x = pad; rowH = 0; col = 0; }
        pos[k.id] = { x: x, y: y };
        x += b.w + gap; rowH = Math.max(rowH, b.h); col++;
        maxX = Math.max(maxX, x - gap);
      });
      LW = maxX + pad; LH = y + rowH + pad;
    } else {
      // Upper levels try both directions and keep the one whose children look largest on a landscape screen.
      var dirs = n.kind === "flow" ? ["DOWN"] : n.kind === "world" || n.kind === "system" || n.kind === "container" || n.kind === "component" ? ["RIGHT", "DOWN"] : ["RIGHT"];
      var r = null, best = -1;
      for (var d = 0; d < dirs.length; d++) {
        var tried = await elk.layout(elkGraph(n, ks, es, lens, dirs[d]));
        var score = Math.min(1.6 / tried.width, 1 / tried.height);
        if (score > best) { best = score; r = tried; }
      }
      r.children.forEach(function (c) { pos[c.id] = { x: c.x, y: c.y }; });
      LW = r.width; LH = r.height;
      var byEdge = {};
      (r.edges || []).forEach(function (re) { byEdge[re.id] = re; });
      routes = es.map(function (e, i) {
        var re = byEdge["e" + i] || {}, lab = re.labels && re.labels[0];
        return { e: e, pts: routePoints(re), label: lab && lab.x !== undefined ? { x: lab.x, y: lab.y, w: lab.width, h: lab.height } : null };
      });
    }
    return { LW: LW, LH: LH, pos: pos, routes: routes };
  }

  // A step's lifelines in its own units: one column per participant, one row per message, gaps wide enough for the labels.
  var SQ = { pad: 10, top: 8, headH: 30, gap0: 26, row: 30, font: 11, minGap: 120 };
  var SEQW = 232;
  function seqLayout(n) {
    var parts = n.seq.parts, msgs = n.seq.msgs, i;
    var heads = parts.map(function (p) { return Math.max(86, tw(p.title, fnt(p.id && byId[p.id] && byId[p.id].kind === "class" ? "mono" : "bold", 11.5)) + 22); });
    var gaps = [];
    for (i = 0; i + 1 < parts.length; i++) gaps.push(Math.max(SQ.minGap, heads[i] / 2 + heads[i + 1] / 2 + 16));
    var tail = (heads.length ? heads[heads.length - 1] / 2 : 0) + SQ.pad, minW = 0;
    msgs.forEach(function (m) {
      if (m.ref) { minW = Math.max(minW, tw(m.label + " ↗", fnt("bold", SQ.font)) + 90); return; }
      var lw = tw(m.label, fnt(m.mono ? "mono" : "body", SQ.font));
      if (m.from === m.to) {
        if (m.from < gaps.length) gaps[m.from] = Math.max(gaps[m.from], lw + 44);
        else tail = Math.max(tail, lw + 44 + SQ.pad);
        return;
      }
      var lo = Math.min(m.from, m.to), hi = Math.max(m.from, m.to), have = 0, g;
      for (g = lo; g < hi; g++) have += gaps[g];
      if (lw + 28 > have) for (g = lo; g < hi; g++) gaps[g] += (lw + 28 - have) / (hi - lo);
    });
    var xs = heads.length ? [SQ.pad + heads[0] / 2] : [];
    for (i = 0; i < gaps.length; i++) xs.push(xs[i] + gaps[i]);
    var y0 = SQ.top + SQ.headH + SQ.gap0;
    return { LW: Math.max(xs.length ? xs[xs.length - 1] + tail : 0, minW, 120), LH: y0 + (msgs.length - 1) * SQ.row + 24, xs: xs, heads: heads,
             ys: msgs.map(function (m, j) { return y0 + j * SQ.row; }), pos: {}, routes: [] };
  }
  // The collapsed list of a box's children: each name wrapped to the box with a hanging indent,
  // as many names as the rows allow, then "+ N more".
  function previewKids(n, lens) {
    return kids(n, lens).filter(function (k) { return k.title && (n.kind !== "component" || lens === "s" || isMechanism(k)); });
  }
  function previewLines(n, lens, width, rows) {
    var font = fnt(n.kind === "class" ? "mono" : "body", S.body - 0.5), bullet = tw("▸ ", font), out = [];
    var items = previewKids(n, lens).map(function (k) { return wrap(k.title, font, width - bullet); });
    for (var i = 0; i < items.length; i++) {
      var room = rows - out.length - (i < items.length - 1 ? 1 : 0);
      if (items[i].length > room) break;
      items[i].forEach(function (l, j) { out.push({ text: j ? l : "▸ " + l, x: j ? bullet : 0 }); });
    }
    if (i < items.length) out.push({ text: "+ " + (items.length - i) + " more", x: 0 });
    return out;
  }

  // A step with lifelines at width w: its title on top, and the participants in a line, shown while the lifelines are too small.
  function seqText(n, b, w) {
    var inner = w - 2 * S.pad;
    b.headLines = wrap(n.title, fnt("bold", S.body), inner);
    b.headerH = S.pad + b.headLines.length * S.body * S.lh + 8;
    b.partLines = wrap(n.seq.parts.map(function (p) { return p.title; }).join(" → "), fnt("body", S.body - 1), inner);
    return b;
  }
  function seqBodyH(b) { return Math.max(b.content.LH * b.s, b.partLines.length * (S.body - 1) * S.lh + 6); }
  function layoutSeqStep(n, b) {
    seqText(n, b, SEQW);
    var c = seqLayout(n);
    b.w = SEQW; b.s = (SEQW - 2 * S.pad) / c.LW; b.ox = S.pad; b.oy = b.headerH; b.content = c;
    b.h = b.headerH + seqBodyH(b) + S.pad;
  }
  // The text of a box below its header: its description, and the init.lua line when it has one.
  function leafBody(n, m) { return m.textH + (codeLine(n) ? S.mono * 1.7 : 0); }
  // The least height a box needs at width w (its natural width when w is left out).
  function needHeight(n, w) {
    if (n.seq) return seqText(n, {}, w).headerH + 24;
    var m = measure(n, w);
    return STEP[n.kind] ? m.h : m.headerH + leafBody(n, m) + 2 + S.pad;
  }
  // Where the inside of a box starts: below its header (at the top for steps and the context).
  function topOf(n, b) { return n.seq ? b.headerH : STEP[n.kind] || n.kind === "world" ? 0 : measure(n, b.w).headerH; }
  // A box's automatic size and inner offsets, kept so its edits can be reset.
  function autoOf(n, b) { return { w: b.w, h: b.h, ox: b.ox, oy: b.oy, headerH: topOf(n, b) }; }

  async function layoutNode(n, lens) {
    var ks = baseKids(n, lens);
    for (var i = 0; i < ks.length; i++) await layoutNode(ks[i], lens);
    var b = {};
    if (n.seq) layoutSeqStep(n, b);
    else if (n.kind === "world") {
      b.content = await layoutChildren(n, ks, lens);
      b.w = b.content.LW; b.h = b.content.LH; b.s = 1; b.ox = 0; b.oy = 0;
    } else if (STEP[n.kind] || !ks.length) {
      b.w = measure(n).w; b.h = needHeight(n);
    } else {
      // The body takes the shape of the diagram inside; the collapsed list of children gets whatever rows fit.
      var m = measure(n), content = await layoutChildren(n, ks, lens);
      var bodyW = m.inner, rowH = S.body * S.lh, leafH = leafBody(n, m);
      var bodyH = Math.max(leafH + 8 + rowH * Math.min(ks.length, 2) + 2, Math.min(bodyW * content.LH / content.LW, bodyW * 1.5));
      var s = Math.min(bodyW / content.LW, bodyH / content.LH);
      b.preview = previewLines(n, lens, bodyW, Math.max(1, Math.floor((bodyH - leafH - 8) / rowH)));
      b.s = s; b.ox = S.pad + (bodyW - content.LW * s) / 2; b.oy = m.headerH + (bodyH - content.LH * s) / 2; b.content = content;
      b.w = m.w; b.h = m.headerH + bodyH + S.pad;
    }
    n.L[lens] = b;
    return b;
  }

  function assignWorld(n, lens, wx, wy, sc) {
    var b = n.L[lens];
    b.wx = wx; b.wy = wy; b.sc = sc; b.ww = b.w * sc; b.wh = b.h * sc;
    if (b.content) {
      var csc = sc * b.s, ox = wx + b.ox * sc, oy = wy + b.oy * sc;
      b.cx = ox; b.cy = oy; b.csc = csc;
      kids(n, lens).forEach(function (k) {
        var p = b.content.pos[k.id];
        if (p && k.L[lens]) assignWorld(k, lens, ox + p.x * csc, oy + p.y * csc, csc);
      });
    }
  }

  // ------------------------------------------------------------------ view state

  var canvas = document.getElementById("map");
  var ctx = canvas.getContext("2d");
  var stage = document.getElementById("stage");
  var mini = document.getElementById("mini");
  var mctx2 = mini.getContext("2d");
  // No line on the minimap is thinner than one pixel: the map's own drawing makes far-out lines half a pixel, which
  // there would wash every border and arrow out to grey.
  (function () {
    var lw = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, "lineWidth");
    if (lw && lw.get && lw.set) Object.defineProperty(mctx2, "lineWidth", {
      get: function () { return lw.get.call(mctx2); },
      set: function (v) { lw.set.call(mctx2, Math.max(1, v)); }
    });
  })();
  var MINI_SPAN = 5; // the minimap is this many screens wide, so its view marker is a fifth of its width
  var lens = "s";
  try { if (localStorage.getItem(STORE_ID + "-lens") === "b") lens = "b"; } catch (e) { /* storage blocked */ }
  var VW = 800, VH = 600, dpr = 1;
  var t = { k: 1, x: 0, y: 0 };
  var zoom = null, kFit = 1, kMin = 0.5, kMax = 1000;
  var levelK = { s: [], b: [] };
  var hits = [], hovered = null, hoverKey = null, selected = null, focus = null, focusLevel = 0;
  var bare = false; // true while the minimap is drawn: shapes, colors, arrows and the selection, but no text
  var C = {};
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var ready = false, queued = false;

  var TOKENS = ["bg", "ink", "muted", "line", "accent", "accent-ink", "ask", "ask-ink", "change", "change-ink", "mark", "mark-ink", "edge", "event",
    "t-actor", "s-actor", "t-ext", "s-ext", "t-system", "s-system", "t-container", "s-container", "t-component", "s-component",
    "t-class", "s-class", "t-method", "s-method", "t-flow", "s-flow", "t-machine", "s-machine",
    "t-step", "s-step", "t-decision", "s-decision", "t-state", "s-state", "t-ref", "s-ref"];
  function readColors() {
    var cs = getComputedStyle(document.documentElement);
    TOKENS.forEach(function (k) { C[k] = cs.getPropertyValue("--" + k).trim() || "#888"; });
  }

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () { queued = false; draw(); });
  }

  // ------------------------------------------------------------------ drawing helpers

  function rrect(x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // A source path that fits maxW at this size: it drops leading folders ("…/jiralite/App.java:7") until it fits, and
  // ends with the file name and line. Text drawn as greeking bars is already clamped to maxW, so it is left as is.
  function fitPath(text, role, size, maxW) {
    if (size < 3.6) return text;
    ctx.font = fnt(role, size);
    if (ctx.measureText(text).width <= maxW) return text;
    var parts = text.split("/");
    for (var i = 1; i < parts.length - 1; i++) {
      var shorter = "…/" + parts.slice(i).join("/");
      if (ctx.measureText(shorter).width <= maxW) return shorter;
    }
    return parts[parts.length - 1];
  }

  // Draws lines of text at a screen font size; tiny text becomes faint bars ("greeking") instead.
  function textLines(lines, x, y, role, size, lineH, color, align, maxW) {
    if (bare || !lines.length || size < 0.9) return;
    if (size < 3.6) {
      ctx.fillStyle = color;
      var a = ctx.globalAlpha;
      ctx.globalAlpha = a * 0.28;
      lines.forEach(function (l, i) {
        var w = Math.min(maxW, l.length * size * 0.52);
        var lx = align === "center" ? x - w / 2 : x;
        ctx.fillRect(lx, y + i * lineH + size * 0.25, w, Math.max(0.6, size * 0.55));
      });
      ctx.globalAlpha = a;
      return;
    }
    ctx.font = fnt(role, size);
    ctx.fillStyle = color;
    ctx.textAlign = align || "left";
    ctx.textBaseline = "top";
    lines.forEach(function (l, i) { ctx.fillText(l, x, y + i * lineH); });
    ctx.textAlign = "left";
  }

  // Lines centred on a point: each line's capital letters sit in the middle of its row, so the text looks centred in its shape.
  function centeredLines(lines, cx, cy, role, size, lh, color, maxW) {
    if (bare) return;
    var top = cy - lines.length * lh / 2;
    if (size < 3.6) { textLines(lines, cx, top + (lh - size) / 2, role, size, lh, color, "center", maxW); return; }
    ctx.font = fnt(role, size);
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    var cap = ctx.measureText("H").actualBoundingBoxAscent || size * 0.7;
    lines.forEach(function (l, i) { ctx.fillText(l, cx, top + (i + 0.5) * lh + cap / 2); });
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
  }

  // When a box's own title would be too small to read, its name alone is drawn on one line, fitted to the box.
  var LEGIBLE = 8, labelW = {};
  // A line's width per pixel of font size, remembered.
  function unitW(text, role) {
    var key = role + "|" + text;
    if (labelW[key] === undefined) labelW[key] = tw(text, fnt(role, 10)) / 10;
    return labelW[key];
  }
  function fitLabel(text, x, y, w, role, color, align) {
    if (bare) return;
    var size = Math.min(10.5, w / unitW(text, role));
    if (size < 6.5) {
      size = 6.5;
      ctx.font = fnt(role, size);
      while (text.length > 2 && ctx.measureText(text + "…").width > w) text = text.slice(0, -1);
      text += "…";
    }
    ctx.font = fnt(role, size);
    ctx.fillStyle = color;
    ctx.textAlign = align || "left";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x, y);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    return size;
  }

  // An element's colors: its kind's, or the ones picked for it by hand.
  function baseColors(n) {
    var k = n.kind;
    if (n.seq || k === "action") return { fill: C["t-step"], stroke: C["s-step"], ink: C.ink };
    if (k === "state") return { fill: C["t-state"], stroke: C["s-state"], ink: C.ink };
    if (k === "decision") return { fill: C["t-decision"], stroke: C["s-decision"], ink: C.ink };
    if (k === "start") return { fill: C.ink, stroke: C.ink, ink: C.bg };
    if (k === "end" || k === "init") return { fill: C.ink, stroke: C.ink, ink: C.ink };
    if (k === "ref") return { fill: C["t-ref"], stroke: C["s-ref"], ink: C["s-ref"] };
    var st = STYLE[k] || STYLE.component;
    return { fill: C[st[0]], stroke: C[st[1]], ink: C.ink };
  }
  function colorsOf(n) {
    var b = baseColors(n), p = edits.props[n.id];
    if (!p) return b;
    return { fill: p.fill || b.fill, stroke: p.stroke || b.stroke, ink: p.ink || b.ink, inkSet: !!p.ink };
  }
  var hexCtx = null;
  function toHex(col) {
    if (HEX.test(col)) return col.toLowerCase();
    if (!hexCtx) { var hc = document.createElement("canvas"); hc.width = hc.height = 1; hexCtx = hc.getContext("2d", { willReadFrequently: true }); }
    hexCtx.clearRect(0, 0, 1, 1);
    hexCtx.fillStyle = "#000000";
    hexCtx.fillStyle = col;
    hexCtx.fillRect(0, 0, 1, 1);
    var d = hexCtx.getImageData(0, 0, 1, 1).data;
    return "#" + [d[0], d[1], d[2]].map(function (v) { return ("0" + v.toString(16)).slice(-2); }).join("");
  }

  // A UML ref frame: a box with a "ref" tag in its corner. It is a link to another mechanism.
  function refFrame(x, y, w, h, f, strong, fill, stroke) {
    stroke = stroke || C["s-ref"];
    rrect(x, y, w, h, 3 * f);
    ctx.fillStyle = fill || C["t-ref"];
    ctx.fill();
    ctx.lineWidth = clamp((strong ? 2 : 1.2) * f, 0.5, strong ? 2.6 : 2);
    ctx.strokeStyle = stroke;
    ctx.stroke();
    var g = Math.min(f, 1.4), tw0 = Math.min(26 * g, w * 0.4), th0 = Math.min(13 * g, h * 0.6), cut = Math.min(4 * g, th0 / 2);
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x + tw0, y); ctx.lineTo(x + tw0, y + th0 - cut); ctx.lineTo(x + tw0 - cut, y + th0); ctx.lineTo(x, y + th0);
    ctx.closePath();
    ctx.fillStyle = stroke;
    ctx.fill();
    if (8.5 * g >= 3.6) textLines(["ref"], x + 4 * g, y + 1.5 * g, "mono", 8.5 * g, 9 * g, C.bg, "left", tw0);
  }

  // One line of text that may be a link: blue, underlined on hover, and clickable through the hit list.
  function linkText(text, x, y, role, size, color, align, key, target) {
    if (bare) return;
    if (size < 3.6) { textLines([text], x, y - size / 2, role, size, size, color, align, 1e9); return; }
    ctx.font = fnt(role, size);
    var w = ctx.measureText(text).width, left = align === "center" ? x - w / 2 : x;
    ctx.fillStyle = color;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(text, left, y);
    ctx.textBaseline = "top";
    if (!target) return;
    if (hoverKey === key) ctx.fillRect(left, y + size * 0.62, w, Math.max(0.7, size * 0.08));
    hits.push({ n: target, link: target, key: key, x: left - 3, y: y - size * 0.75, w: w + 6, h: size * 1.5 });
  }

  // The text of a box that has to fit its width: shrinks to fit, and becomes faint bars when tiny.
  function fittedText(text, cx, cy, maxW, role, size, color, key, target) {
    linkText(text, cx, cy, role, Math.min(size, maxW / unitW(text, role)), color, "center", key, target);
  }
  // The dot in a step's corner that says it exists in init.lua today.
  function codeDot(n, x, y, w, f) {
    if (!codeLine(n) || w <= 18) return;
    ctx.beginPath();
    ctx.arc(x + w - 7 * f, y + 7 * f, clamp(3 * f, 1.2, 5), 0, Math.PI * 2);
    ctx.fillStyle = C.accent;
    ctx.fill();
  }

  // The selected or hovered box's accent border; on the minimap (bare) a thin one, so it is not taken for the marker.
  function outline(n, drawPath) {
    if (n !== selected && n !== hovered) return;
    var a = ctx.globalAlpha;
    ctx.globalAlpha = Math.min(1, a + 0.2);
    drawPath();
    ctx.lineWidth = bare ? 1 : n === selected ? 2.5 : 1.6;
    ctx.strokeStyle = C.accent;
    ctx.setLineDash([]);
    ctx.stroke();
    ctx.globalAlpha = a;
  }

  // ------------------------------------------------------------------ drawing

  function drawBox(n, x, y, w, h, f, alpha) {
    var st = STYLE[n.kind] || STYLE.component, col = colorsOf(n);
    var r = st[2] * f;
    ctx.globalAlpha = alpha;
    rrect(x, y, w, h, r);
    ctx.fillStyle = col.fill;
    ctx.fill();
    ctx.lineWidth = clamp(st[3] * Math.sqrt(f), 0.5, 2.4);
    ctx.strokeStyle = col.stroke;
    if (n.kind === "external") ctx.setLineDash([clamp(6 * f, 2, 8), clamp(4 * f, 2, 6)]);
    ctx.stroke();
    ctx.setLineDash([]);
    outline(n, function () { rrect(x, y, w, h, r); });
    if (w < 10) return;
    var m = mFor(n);
    if (m.titleSize * f < LEGIBLE) {
      if (w >= 36) fitLabel(n.title, x + 6, y + Math.min(h / 2, 11), w - 12, m.titleRole, col.ink, "left");
      return;
    }
    var px = x + S.pad * f, cy = y + S.pad * f, maxW = m.inner * f;
    textLines(m.subLines, px, cy, "sub", S.sub * f, S.sub * S.lh * f, col.stroke, "left", maxW);
    cy += m.subH * f + (m.subH ? 4 * f : 0);
    textLines(m.titleLines, px, cy, m.titleRole, m.titleSize * f, m.titleSize * 1.18 * f, col.ink, "left", maxW);
    cy += m.titleH * f;
    if (m.attrLines.length) {
      ctx.fillStyle = col.stroke;
      ctx.globalAlpha = alpha * 0.5;
      ctx.fillRect(x, cy + 4 * f, w, Math.max(0.5, f * 0.8));
      ctx.globalAlpha = alpha;
      textLines(m.attrLines, px, cy + 9 * f, "mono", (S.mono - 1) * f, (S.mono - 1) * S.lh * f, C.muted, "left", maxW);
    }
    if (n.kind === "class" && kids(n, "s").length) {
      ctx.fillStyle = col.stroke;
      ctx.globalAlpha = alpha * 0.5;
      ctx.fillRect(x, y + (m.headerH - 3) * f, w, Math.max(0.5, f * 0.8));
      ctx.globalAlpha = alpha;
    }
  }

  function drawSummary(n, x, y, f, alpha, withPreview) {
    var m = mFor(n);
    if (alpha <= 0.01) return;
    ctx.globalAlpha = alpha;
    var px = x + S.pad * f, cy = y + m.headerH * f, maxW = m.inner * f, col = colorsOf(n);
    textLines(m.textLines, px, cy, "body", S.body * f, S.body * S.lh * f, col.inkSet ? col.ink : C.muted, "left", maxW);
    cy += m.textH * f;
    var at = codeLine(n);
    if (at) {
      cy += 5 * f;
      var codeSize = (S.mono - 0.5) * f;
      textLines([fitPath(codeText(at), "mono", codeSize, maxW)], px, cy, "mono", codeSize, S.mono * f, C.accent, "left", maxW);
      cy += S.mono * 1.2 * f;
    }
    if (withPreview) {
      var role = n.kind === "class" ? "mono" : "body", lh = S.body * S.lh * f;
      cy += 6 * f;
      (n.L[lens].preview || []).forEach(function (l, i) {
        textLines([l.text], px + l.x * f, cy + i * lh, role, (S.body - 0.5) * f, lh, col.ink, "left", maxW - l.x * f);
      });
    }
    ctx.globalAlpha = 1;
  }

  function drawStep(n, x, y, w, h, f, alpha) {
    var m = mFor(n), k = n.kind, col = colorsOf(n);
    ctx.globalAlpha = alpha;
    ctx.setLineDash([]);
    var path;
    if (k === "end" || k === "init") {
      path = function () { ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, w / 2, 0, Math.PI * 2); };
      path();
      if (k === "init") { ctx.fillStyle = col.fill; ctx.fill(); }
      else {
        ctx.lineWidth = clamp(1.6 * f, 0.6, 2.4); ctx.strokeStyle = col.stroke; ctx.stroke();
        ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, w * 0.3, 0, Math.PI * 2); ctx.fillStyle = col.fill; ctx.fill();
      }
    } else if (k === "decision") {
      path = function () {
        ctx.beginPath(); ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w, y + h / 2); ctx.lineTo(x + w / 2, y + h); ctx.lineTo(x, y + h / 2); ctx.closePath();
      };
      path(); ctx.fillStyle = col.fill; ctx.fill();
      ctx.lineWidth = clamp(1.3 * f, 0.5, 2); ctx.strokeStyle = col.stroke; ctx.stroke();
    } else if (k === "start") {
      path = function () { rrect(x, y, w, h, h / 2); };
      path(); ctx.fillStyle = col.fill; ctx.fill();
      if (edits.props[n.id] && edits.props[n.id].stroke) { ctx.lineWidth = clamp(1.3 * f, 0.5, 2); ctx.strokeStyle = col.stroke; ctx.stroke(); }
    } else if (k === "ref") {
      path = function () { rrect(x, y, w, h, 3 * f); };
      refFrame(x, y, w, h, f, n === hovered, col.fill, col.stroke);
      if (n === selected) outline(n, path);
      var rs = S.body * f, rlh = S.body * S.lh * f, sh = S.sub * S.lh * f;
      var tH = m.lines.length * rlh, uH = m.subLines.length * sh, ty = y + (h - tH - uH) / 2;
      if (rs < LEGIBLE) { if (w >= 30) fitLabel(n.title + " ↗", x + w / 2, y + h / 2, w * 0.86, "bold", col.ink, "center"); }
      else {
        centeredLines(m.lines, x + w / 2, ty + tH / 2, "bold", rs, rlh, col.ink, w * 0.9);
        centeredLines(m.subLines, x + w / 2, ty + tH + uH / 2, "body", S.sub * f, sh, C.muted, w * 0.9);
      }
      return;
    } else {
      var isState = k === "state";
      path = function () { rrect(x, y, w, h, (isState ? 14 : 7) * f); };
      path(); ctx.fillStyle = col.fill; ctx.fill();
      ctx.lineWidth = clamp(1.2 * f, 0.5, 2); ctx.strokeStyle = col.stroke; ctx.stroke();
    }
    outline(n, path);
    if (m.lines.length) {
      var size = S.body * f, lh = S.body * S.lh * f, ink = col.ink;
      if (size < LEGIBLE && w >= 30) fitLabel(n.title, x + w / 2, y + h / 2, w * (k === "decision" ? 0.62 : 0.88), m.role, ink, "center");
      else centeredLines(m.lines, x + w / 2, y + h / 2, m.role, size, lh, ink, w * 0.86);
    }
    codeDot(n, x, y, w, f);
  }

  function drawSeqStep(n, b, x, y, w, h, f, alpha, hit) {
    var col = colorsOf(n);
    ctx.globalAlpha = alpha;
    ctx.setLineDash([]);
    var path = function () { rrect(x, y, w, h, 7 * f); };
    path();
    ctx.fillStyle = col.fill;
    ctx.fill();
    ctx.lineWidth = clamp(1.2 * f, 0.5, 2);
    ctx.strokeStyle = col.stroke;
    ctx.stroke();
    outline(n, path);
    var size = S.body * f;
    if (size < LEGIBLE) { if (w >= 30) fitLabel(n.title, x + w / 2, y + Math.min(h / 2, b.headerH * f / 2), w * 0.88, "bold", col.ink, "center"); }
    else textLines(b.headLines, x + w / 2, y + S.pad * f, "bold", size, S.body * S.lh * f, col.ink, "center", w * 0.9);
    codeDot(n, x, y, w, f);
    if (w < 24) return;
    var rv = bare ? 1 : reveal((SEQW - 2 * S.pad) * f, (S.body - 1) * f);
    hit.rv = rv;
    if (rv < 0.5) {
      ctx.globalAlpha = alpha * (1 - 2 * rv);
      textLines(b.partLines, x + w / 2, y + (b.headerH + 2) * f, "body", (S.body - 1) * f, (S.body - 1) * S.lh * f, C.muted, "center", w * 0.9);
      ctx.globalAlpha = alpha;
    }
    if (rv > 0.002) drawSequence(n, b, alpha * rv);
  }

  function drawSequence(n, b, alpha) {
    var c = b.content, f = b.csc * t.k, ox = b.cx * t.k + t.x, oy = b.cy * t.k + t.y;
    if (ox > VW || oy > VH || ox + c.LW * f < 0 || oy + c.LH * f < 0) return;
    var parts = n.seq.parts, fs = SQ.font * f;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = C.edge;
    ctx.lineWidth = clamp(f, 0.4, 1.4);
    ctx.setLineDash([clamp(4 * f, 1, 6), clamp(3 * f, 1, 5)]);
    c.xs.forEach(function (lx) {
      ctx.beginPath();
      ctx.moveTo(ox + lx * f, oy + (SQ.top + SQ.headH) * f);
      ctx.lineTo(ox + lx * f, oy + (c.LH - 4) * f);
      ctx.stroke();
    });
    ctx.setLineDash([]);
    parts.forEach(function (p, i) {
      var node = p.id && byId[p.id] && !byId[p.id]._gone ? byId[p.id] : null, st = node ? STYLE[node.kind] || STYLE.component : STYLE.external;
      var hw = c.heads[i] * f, hx = ox + c.xs[i] * f - hw / 2, hy = oy + SQ.top * f, hh = SQ.headH * f, key = n.id + "|p" + i;
      rrect(hx, hy, hw, hh, 3 * f);
      ctx.fillStyle = node ? colorsOf(node).fill : C[st[0]];
      ctx.fill();
      ctx.lineWidth = clamp((hoverKey === key ? 2 : 1.1) * f, 0.5, 2.4);
      ctx.strokeStyle = node ? C["s-ref"] : C[st[1]];
      if (!node) ctx.setLineDash([clamp(4 * f, 1, 6), clamp(3 * f, 1, 4)]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (hw > 12) fittedText(p.title, hx + hw / 2, hy + hh / 2, hw - 10 * f, node && node.kind === "class" ? "mono" : "bold", 11.5 * f, node ? C["s-ref"] : C.ink, key, node);
      if (node) hits.push({ n: node, link: node, key: key, x: hx, y: hy, w: hw, h: hh });
    });
    n.seq.msgs.forEach(function (m, j) {
      var Y = oy + c.ys[j] * f, key = n.id + "|m" + j;
      if (m.ref) {
        var target = byId[m.ref], rx = ox + (SQ.pad / 2) * f, rw = (c.LW - SQ.pad) * f, rh = 22 * f, ry = Y - rh / 2;
        refFrame(rx, ry, rw, rh, f, hoverKey === key);
        var label = m.label + " ↗" + (target.parent ? "  ·  " + target.parent.title : "");
        fittedText(label, rx + rw / 2 + 8 * f, Y, rw - 70 * f, "bold", fs, C["s-ref"], key + "t", null);
        hits.push({ n: target, link: target, key: key, x: rx, y: ry, w: rw, h: rh });
        return;
      }
      var x1 = ox + c.xs[m.from] * f, x2 = ox + c.xs[m.to] * f, method = m.method ? byId[m.method] : null;
      ctx.strokeStyle = C.edge;
      ctx.lineWidth = clamp(1.1 * f, 0.5, 2);
      if (m.from === m.to) {
        var d = 22 * f, dy = 12 * f;
        ctx.beginPath();
        ctx.moveTo(x1, Y - dy / 2); ctx.lineTo(x1 + d, Y - dy / 2); ctx.lineTo(x1 + d, Y + dy / 2); ctx.lineTo(x1 + 3 * f, Y + dy / 2);
        ctx.stroke();
        arrowHead(x1 + f, Y + dy / 2, x1 + d, Y + dy / 2, clamp(6 * f, 2, 9), "filled", C.edge);
        linkText(m.label, x1 + d + 8 * f, Y, m.mono ? "mono" : "body", fs, method ? C["s-ref"] : C.ink, "left", key, method);
      } else {
        ctx.beginPath();
        ctx.moveTo(x1, Y); ctx.lineTo(x2, Y);
        ctx.stroke();
        arrowHead(x2, Y, x1, Y, clamp(7 * f, 2, 10), "filled", C.edge);
        linkText(m.label, (x1 + x2) / 2, Y - fs * 0.85, m.mono ? "mono" : "body", fs, method ? C["s-ref"] : C.ink, "center", key, method);
      }
    });
    ctx.globalAlpha = alpha;
  }

  function arrowHead(ex, ey, px, py, size, kind, color) {
    var ang = Math.atan2(ey - py, ex - px);
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - size * Math.cos(ang - 0.42), ey - size * Math.sin(ang - 0.42));
    if (kind === "open") { ctx.moveTo(ex, ey); }
    ctx.lineTo(ex - size * Math.cos(ang + 0.42), ey - size * Math.sin(ang + 0.42));
    if (kind === "open") { ctx.strokeStyle = color; ctx.stroke(); return; }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  function edgeColor(ep, type) { return ep.color || (type === "event" ? C.event : C.edge); }
  function polyline(sp) {
    ctx.beginPath();
    sp.forEach(function (p, i) { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
  }

  function drawEdges(owner, ox, oy, f, alpha) {
    routesOf(owner).forEach(function (r) {
      var pts = r.pts;
      if (pts.length < 2) return;
      var sp = pts.map(function (p) { return { x: ox + p.x * f, y: oy + p.y * f }; });
      var ep = edits.props[r.key] || {}, type = ep.type || r.e.type, col = edgeColor(ep, type);
      var lit = !bare && editing && (r.key === hoverEdgeKey || (selEdge && selEdge.key === r.key));
      var hitRec = editing && alpha > 0.3 ? { n: owner, key: r.key, e: r.e, sp: sp, bends: r.bends } : null;
      if (hitRec) edgeHits.push(hitRec);
      if (lit) {
        ctx.globalAlpha = 0.35;
        ctx.strokeStyle = C.accent;
        ctx.lineWidth = 7;
        ctx.setLineDash([]);
        polyline(sp);
        ctx.stroke();
      }
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = col;
      ctx.lineWidth = clamp(1.25 * f, 0.5, 2.2);
      ctx.setLineDash(type === "use" ? [clamp(5 * f, 1.5, 7), clamp(4 * f, 1.5, 5)] : []);
      polyline(sp);
      ctx.stroke();
      ctx.setLineDash([]);
      var n = pts.length, size = clamp(8 * f, 2.5, 11);
      var ex = sp[n - 1].x, ey = sp[n - 1].y, px = sp[n - 2].x, py = sp[n - 2].y;
      arrowHead(ex, ey, px, py, size, type === "use" ? "open" : "filled", col);
      if (lit) {
        // While an arrow is being dragged all its joints stay visible; straight ones merge only on release.
        var dragging = drag && drag.moved && drag.tg.edge && drag.tg.edge.key === r.key;
        ctx.globalAlpha = 1;
        for (var i = 1; r.bends && i < n - 1; i++) {
          if (!dragging && !isCorner(sp, i, JOIN)) continue;
          ctx.beginPath();
          ctx.arc(sp[i].x, sp[i].y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = C.bg;
          ctx.fill();
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = C.accent;
          ctx.stroke();
        }
        // A straight stretch slides when dragged; the dot in its middle pulls out a new corner instead.
        if (hitRec && !dragging) hitRec.mids = midHandles(sp);
        ((hitRec && hitRec.mids) || []).forEach(function (m) {
          ctx.beginPath();
          ctx.arc(m.x, m.y, 4, 0, Math.PI * 2);
          ctx.fillStyle = C.accent;
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = C.bg;
          ctx.stroke();
        });
        ctx.globalAlpha = alpha;
      }
      if (type === "compose") {
        var sx = sp[0].x, sy = sp[0].y, nx = sp[1].x, ny = sp[1].y;
        var ang = Math.atan2(ny - sy, nx - sx), d = size * 0.9;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + d * Math.cos(ang - 0.5), sy + d * Math.sin(ang - 0.5));
        ctx.lineTo(sx + 2 * d * Math.cos(ang), sy + 2 * d * Math.sin(ang));
        ctx.lineTo(sx + d * Math.cos(ang + 0.5), sy + d * Math.sin(ang + 0.5));
        ctx.closePath();
        ctx.fillStyle = col;
        ctx.fill();
      }
      var label = noteOf(r);
      if (label && !bare) {
        var fs = Math.min(10.5 * f, 13);
        if (fs < 4) return;
        var cx, cy, note = edits.labels[lens][r.key];
        if (note) { var np = pointOnRoute(pts, note.t, note.d); cx = ox + np.x * f; cy = oy + np.y * f; }
        else if (r.label) { cx = ox + (r.label.x + r.label.w / 2) * f; cy = oy + (r.label.y + r.label.h / 2) * f; }
        else { var mid = Math.floor((n - 1) / 2); cx = (sp[mid].x + sp[mid + 1].x) / 2; cy = (sp[mid].y + sp[mid + 1].y) / 2; }
        ctx.font = fnt("body", fs);
        var lw = ctx.measureText(label).width;
        ctx.globalAlpha = alpha * 0.86;
        ctx.fillStyle = C.bg;
        ctx.fillRect(cx - lw / 2 - fs * 0.3, cy - fs * 0.62, lw + fs * 0.6, fs * 1.3);
        ctx.globalAlpha = alpha;
        if (hitRec) {
          hitRec.note = { x: cx - lw / 2 - fs * 0.3, y: cy - fs * 0.62, w: lw + fs * 0.6, h: fs * 1.3 };
          if (lit) {
            ctx.setLineDash([3, 2]);
            ctx.lineWidth = 1;
            ctx.strokeStyle = C.accent;
            ctx.strokeRect(hitRec.note.x - 1.5, hitRec.note.y - 1.5, hitRec.note.w + 3, hitRec.note.h + 3);
            ctx.setLineDash([]);
          }
        }
        ctx.fillStyle = ep.color || (type === "event" ? C.event : C.muted);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, cx, cy);
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
      }
    });
  }

  function drawContent(n, alpha) {
    var b = n.L[lens], c = b.content;
    if (!c) return;
    var f = b.csc * t.k, ox = b.cx * t.k + t.x, oy = b.cy * t.k + t.y;
    if (ox > VW || oy > VH || ox + c.LW * f < 0 || oy + c.LH * f < 0) return;
    drawEdges(n, ox, oy, f, alpha);
    kids(n, lens).forEach(function (k) { drawNode(k, alpha); });
  }

  function drawNode(n, alpha) {
    var b = n.L[lens];
    if (!b || b.wx === undefined) return;
    var x = b.wx * t.k + t.x, y = b.wy * t.k + t.y, w = b.ww * t.k, h = b.wh * t.k;
    if (w < 1.2 || x > VW || y > VH || x + w < 0 || y + h < 0) return;
    var f = b.sc * t.k;
    var hit = { n: n, x: x, y: y, w: w, h: h, rv: 0 };
    hits.push(hit);
    if (n.seq) { drawSeqStep(n, b, x, y, w, h, f, alpha, hit); return; }
    if (STEP[n.kind]) { drawStep(n, x, y, w, h, f, alpha); return; }
    drawBox(n, x, y, w, h, f, alpha);
    if (w < 10) return;
    var m = mFor(n);
    if (b.content) {
      var rv = Math.min(reveal(m.inner * f, S.body * f), levelGate(n));
      hit.rv = rv;
      if (rv < 0.5) drawSummary(n, x, y, f, alpha * (1 - 2 * rv), true);
      if (rv > 0.002) drawContent(n, alpha * rv);
    } else drawSummary(n, x, y, f, alpha, false);
  }

  function draw() {
    if (!ready) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, VW, VH);
    hits = [];
    edgeHits = [];
    drawContent(MODEL, 1);
    ctx.globalAlpha = 1;
    drawEditOverlay();
    drawMarks();
    updateFocus();
    drawMini();
    updateRuler();
  }

  // ------------------------------------------------------------------ focus, breadcrumb, ruler

  function hitAt(px, py, boxesOnly) {
    for (var i = hits.length - 1; i >= 0; i--) {
      var h = hits[i];
      if (boxesOnly && h.link) continue;
      if (px >= h.x && px <= h.x + h.w && py >= h.y && py <= h.y + h.h) {
        if (h.n.kind === "decision") {
          var dx = Math.abs(px - (h.x + h.w / 2)) / (h.w / 2), dy = Math.abs(py - (h.y + h.h / 2)) / (h.h / 2);
          if (dx + dy > 1) continue;
        }
        return h;
      }
    }
    return null;
  }

  function updateFocus() {
    var cx = VW / 2, cy = VH / 2, best = null;
    hits.forEach(function (h) {
      if (h.link || (h.w < VW * 0.45 && h.h < VH * 0.45)) return;
      if (cx < h.x || cx > h.x + h.w || cy < h.y || cy > h.y + h.h) return;
      if (!best || h.n.depth > best.n.depth) best = h;
    });
    var newFocus = best ? best.n : MODEL;
    focusLevel = best ? clamp(best.rv >= 0.5 ? best.n.depth : best.n.depth - 1, 0, LEVEL_NAMES[lens].length - 1) : 0;
    if (newFocus !== focus) { focus = newFocus; renderCrumbs(); }
  }

  var crumbsEl = document.getElementById("crumbs");
  function pathOf(n) { var p = []; while (n) { p.unshift(n); n = n.parent; } return p; }
  function placeName(n) { return n.kind === "world" ? "Everything" : n.title; }
  // Where a box is, for a list: its two nearest parents.
  function whereOf(n) { return pathOf(n).slice(1, -1).map(function (a) { return a.title; }).slice(-2).join(" › "); }
  function renderCrumbs() {
    var p = pathOf(focus);
    crumbsEl.innerHTML = p.map(function (n, i) {
      var cur = i === p.length - 1;
      return (i ? '<span class="sep" aria-hidden="true">›</span>' : "") +
        '<button type="button" data-go="' + n.id + '"' + (cur ? ' aria-current="location"' : "") + ">" + esc(placeName(n)) + "</button>";
    }).join("");
    if (editing) renderPalette();
  }

  var track = document.getElementById("track"), marker = document.getElementById("marker"), readout = document.getElementById("readout");
  function rulerPos(k) { return clamp((Math.log(k) - Math.log(kMin)) / (Math.log(kMax) - Math.log(kMin)), 0, 1); }
  // The ruler's width is a map setting ("ruler", 0 = automatic: fits the longest level name). While editing, its
  // right edge can be dragged (names wrap when it is narrow) and double-clicked back to automatic.
  var appEl = document.querySelector(".app"), rulerEl = document.querySelector(".ruler"), grip = document.getElementById("ruler-grip");
  function rulerDefault() {
    var nm = document.querySelector(".tick .nm"), c = document.createElement("canvas").getContext("2d"), widest = 0;
    if (!nm) return 112;
    var cs = getComputedStyle(nm);
    c.font = cs.fontStyle + " " + cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
    ["s", "b"].forEach(function (l) { LEVEL_NAMES[l].forEach(function (name) { widest = Math.max(widest, c.measureText(name).width); }); });
    return Math.ceil(widest) + 46;
  }
  function setRulerWidth(w) { appEl.style.setProperty("--ruler-w", Math.round(clamp(w, RULER_MIN, RULER_MAX)) + "px"); }
  function applyRuler() { setRulerWidth(settingOf("ruler") || rulerDefault()); }
  grip.addEventListener("pointerdown", function (ev) {
    if (ev.button !== 0 || !editing) return;
    ev.preventDefault();
    var left = rulerEl.getBoundingClientRect().left, before = JSON.stringify(edits), width = null;
    document.body.classList.add("resizing-ruler");
    function move(e) { width = Math.round(clamp(e.clientX - left, RULER_MIN, RULER_MAX)); setRulerWidth(width); }
    function up() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.classList.remove("resizing-ruler");
      if (width !== null && width !== settingOf("ruler")) { setSetting("ruler", width); pushUndo(before); }
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  });
  grip.addEventListener("dblclick", function () {
    if (editing && settingOf("ruler")) undoable(function () { setSetting("ruler", 0); });
  });

  function buildRuler() {
    var names = LEVEL_NAMES[lens];
    track.querySelectorAll(".tick").forEach(function (el) { el.remove(); });
    levelK[lens].forEach(function (k, d) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "tick";
      b.dataset.level = d;
      b.style.top = (rulerPos(k) * 100).toFixed(2) + "%";
      b.innerHTML = '<span class="lv">L' + d + '</span><span class="nm">' + esc(names[d]) + "</span>";
      b.title = "Go to level " + d + ": " + names[d];
      track.appendChild(b);
    });
  }
  function updateRuler() {
    marker.style.top = (rulerPos(t.k) * 100).toFixed(2) + "%";
    var mag = t.k / kFit;
    readout.textContent = "×" + (mag < 10 ? mag.toFixed(1) : mag < 1000 ? Math.round(mag) : (mag / 1000).toFixed(mag < 10000 ? 1 : 0) + "k");
    track.querySelectorAll(".tick").forEach(function (el) { el.classList.toggle("is-current", +el.dataset.level === focusLevel); });
    document.getElementById("level-now").textContent = "L" + focusLevel + " · " + LEVEL_NAMES[lens][focusLevel];
  }

  function computeLevels() {
    var root = MODEL.L[lens];
    kFit = Math.min(VW / (root.ww * 1.06), VH / (root.wh * 1.06));
    var top = LEVEL_NAMES[lens].length - 1, widths = [];
    for (var i = 0; i <= top + 1; i++) widths.push([]);
    (function walk(n) {
      var b = n.L[lens];
      if (!b) return;
      if (n.depth >= 1 && n.depth <= top && b.content) widths[n.depth].push(b.ww);
      if (n.depth === top + 1) widths[top + 1].push(b.ww);
      kids(n, lens).forEach(walk);
    })(MODEL);
    function median(a) { a = a.slice().sort(function (p, q) { return p - q; }); return a.length ? a[Math.floor(a.length / 2)] : null; }
    var ks = [kFit];
    for (var d = 1; d <= top; d++) {
      var w = median(widths[d]);
      ks.push(Math.max(w ? 0.82 * Math.min(VW, VH * 1.4) / w : ks[d - 1] * 6, ks[d - 1] * LEVEL_STEP));
    }
    levelK[lens] = ks;
    var leaf = median(widths[top + 1]) || median(widths[top]);
    kMin = kFit * 0.55;
    kMax = Math.max(ks[top] * 6, leaf ? 0.9 * VW / leaf : ks[top] * 6);
    if (zoom) zoom.scaleExtent([kMin, kMax]);
  }

  // ------------------------------------------------------------------ minimap

  // The minimap is the view zoomed out: the middle of the screen in its middle, MINI_SPAN screens wide, so the
  // marker keeps one size and shows just what is on screen while the map zooms under it.
  // It is drawn by the map's own drawing functions, pointed at the minimap for the moment (ctx, the camera, the
  // screen size and the hit lists), so every box, step and arrow has the same shape and colors; bare leaves out
  // text and hover marks, and every level is drawn at once while it is big enough to see. While the minimap is
  // dragged it holds still (mini._hold, see miniPan), so the marker follows the pointer; it centres again on release.
  function drawMini() {
    var mw = mini.clientWidth, mh = mini.clientHeight;
    if (!mw) return;
    var md = window.devicePixelRatio || 1;
    if (mini.width !== Math.round(mw * md)) { mini.width = Math.round(mw * md); mini.height = Math.round(mh * md); }
    var vx = (VW / 2 - t.x) / t.k, vy = (VH / 2 - t.y) / t.k, mm = mini._hold;
    if (!mm) { var sc = mw * t.k / (VW * MINI_SPAN); mm = { s: sc, ox: mw / 2 - vx * sc, oy: mh / 2 - vy * sc }; }
    var s = mm.s, ox = mm.ox, oy = mm.oy, fw = VW / t.k * s, fh = VH / t.k * s;
    mctx2.setTransform(md, 0, 0, md, 0, 0);
    mctx2.clearRect(0, 0, mw, mh);
    var keep = { ctx: ctx, t: t, VW: VW, VH: VH, hits: hits, edgeHits: edgeHits };
    ctx = mctx2; t = { k: s, x: ox, y: oy }; VW = mw; VH = mh; hits = []; edgeHits = []; bare = true;
    try { miniContent(MODEL); } finally {
      ctx = keep.ctx; t = keep.t; VW = keep.VW; VH = keep.VH; hits = keep.hits; edgeHits = keep.edgeHits; bare = false;
    }
    mctx2.globalAlpha = 1;
    mctx2.setLineDash([]);
    mctx2.fillStyle = C.mark;
    for (var i = 1; i <= 9; i++) {
      var mn = marked(i), mb = onScreen(mn) ? mn.L[lens] : null;
      if (mb) { mctx2.beginPath(); mctx2.arc(ox + mb.wx * s, oy + mb.wy * s, 3, 0, 2 * Math.PI); mctx2.fill(); }
    }
    mctx2.strokeStyle = C.accent;
    mctx2.lineWidth = 1.5;
    mctx2.strokeRect(ox + vx * s - fw / 2, oy + vy * s - fh / 2, fw, fh);
    mini._map = mm;
  }
  // drawContent and drawNode for the minimap: the same culling and drawing, but every level open at once.
  function miniContent(n) {
    var b = n.L[lens], c = b.content;
    if (!c) return;
    var f = b.csc * t.k, ox = b.cx * t.k + t.x, oy = b.cy * t.k + t.y;
    if (ox > VW || oy > VH || ox + c.LW * f < 0 || oy + c.LH * f < 0) return;
    drawEdges(n, ox, oy, f, 1);
    kids(n, lens).forEach(function (k) {
      var kb = k.L[lens];
      if (!kb || kb.wx === undefined) return;
      var x = kb.wx * t.k + t.x, y = kb.wy * t.k + t.y, w = kb.ww * t.k, h = kb.wh * t.k, kf = kb.sc * t.k;
      if (w < 1.2 || x > VW || y > VH || x + w < 0 || y + h < 0) return;
      if (k.seq) drawSeqStep(k, kb, x, y, w, h, kf, 1, {});
      else if (STEP[k.kind]) drawStep(k, x, y, w, h, kf, 1);
      else { drawBox(k, x, y, w, h, kf, 1); miniContent(k); }
    });
  }

  // ------------------------------------------------------------------ camera

  function viewOf(n) {
    var b = n.L[lens], pad = n.kind === "world" ? 1.06 : 1.22;
    var k = clamp(Math.min(VW / (b.ww * pad), VH / (b.wh * pad)), kMin, kMax);
    var cx = b.wx + b.ww / 2, cy = b.wy + b.wh / 2;
    return d3.zoomIdentity.translate(VW / 2 - cx * k, VH / 2 - cy * k).scale(k);
  }
  // To a place out of view the camera climbs until both places show, crosses, and comes down. It follows d3's
  // smooth zoom path, whose rho sets how high it climbs; d3's default stays for moves within the view.
  function go(target, instant, done) {
    var sel = d3.select(canvas), f = settingOf("flight") / FLIGHT;
    if (instant || reduceMotion || !f) { sel.interrupt(); sel.call(zoom.transform, target); if (done) done(); return; }
    var w = Math.max(VW, VH), a = viewRect(t), b = viewRect(target), rho = Math.SQRT2;
    var p0 = [(VW / 2 - t.x) / t.k, (VH / 2 - t.y) / t.k, w / t.k], p1 = [(VW / 2 - target.x) / target.k, (VH / 2 - target.y) / target.k, w / target.k];
    var both = 1.1 * w * Math.max((Math.max(a[2], b[2]) - Math.min(a[0], b[0])) / VW, (Math.max(a[3], b[3]) - Math.min(a[1], b[1])) / VH);
    var path = d3.interpolateZoom(p0, p1);
    if (both > 1.15 * Math.max(p0[2], p1[2])) while (rho < 6 && highest(path) < both) path = d3.interpolateZoom.rho(rho += 0.1)(p0, p1);
    zoom.interpolate(d3.interpolateZoom.rho(rho));
    var tr = sel.interrupt().transition().duration(f * clamp(path.duration * 0.75, 380, FLIGHT * 1000)).ease(d3.easeCubicInOut).call(zoom.transform, target);
    if (done) tr.on("end", done);
  }
  function viewRect(v) { return [-v.x / v.k, -v.y / v.k, (VW - v.x) / v.k, (VH - v.y) / v.k]; }
  function highest(path) { for (var s = 0, w = 0; s <= 32; s++) w = Math.max(w, path(s / 32)[2]); return w; }
  // A move into the other lens first zooms out to the box around the view that both lenses show, switches there
  // (that box stays put while its inside changes), and goes on from it. With at (a function giving a view in the
  // other lens), the switch instead puts the camera over that view at the zoomed-out scale, so what follows is a
  // zoom in with no pan.
  function viaLens(l, then, instant, at) {
    if (l === lens || instant || reduceMotion || !ready) return withLens(l, then, at);
    var shared = focus || MODEL;
    while (!inLens(shared, l)) shared = shared.parent;
    var v = viewOf(shared);
    if (t.k > v.k * 1.05) go(v, false, function () { withLens(l, then, at); }); else withLens(l, then, at);
  }
  function flyTo(n, instant, quiet) {
    if (!quiet) remember();
    viaLens(lensFor(n), function () { go(viewOf(n), instant); }, instant);
  }
  // Every deliberate move (following a link, flying into a box, a level on the ruler, Fit, one level up)
  // remembers where you were, so Back can return there; Forward undoes a Back until the next move.
  // Browsers keep 50 history entries per tab, so Back keeps 49 moves: one more and Back would outrun the
  // browser's history and stop working while it still looked enabled.
  var TRAIL_MAX = 49, trail = [], ahead = [], lastJumpAt = 0, backBtn = document.getElementById("back"), fwdBtn = document.getElementById("forward");
  function updateBack() { backBtn.disabled = !trail.length; fwdBtn.disabled = !ahead.length; }
  function here() { return { lens: lens, k: t.k, x: t.x, y: t.y, sel: selected }; }
  function remember() {
    if (!ready) return;
    var h = here(), last = trail[trail.length - 1];
    if (last && last.lens === h.lens && last.sel === h.sel && Math.abs(last.k / h.k - 1) < 1e-3 &&
        Math.abs(last.x - h.x) < 1 && Math.abs(last.y - h.y) < 1) return;
    trail.push(h);
    if (trail.length > TRAIL_MAX) trail.shift();
    ahead = [];
    updateBack();
    if (useHistory) {
      try { history.pushState({ zs: ++histPos }, ""); } catch (e) { useHistory = false; }
    }
  }
  function viewFor(n) { return (STEP[n.kind] && !n.seq) || n.kind === "method" ? n.parent : n; }
  // The zoom at which a box with children is fully open: past its level's gate, wide enough and with readable text
  // (the same three things the drawing checks, see reveal and levelGate). 0 for a box with nothing inside.
  function openK(n) {
    var b = n.L[lens], ks = levelK[lens], d = n.depth, k = 0;
    if (!b || !b.content) return 0;
    if (ks && d >= 1 && d < ks.length) k = Math.min(ks[d - 1] * 1.5, Math.sqrt(ks[d - 1] * ks[d]));
    return Math.max(k, REV1 / (mFor(n).inner * b.sc), TXT1 / (S.body * b.sc)) * 1.02;
  }
  // Where a jump lands: the box viewFor names, framed. A step or method is drawn only inside its open parent, so
  // when the parent's frame is too far out for it to open (a big flow whose steps are small), the jump goes close
  // enough that it opens, centred on the target itself so it is in view.
  function jumpView(n) {
    var v = viewFor(n), view = viewOf(v);
    if (v === n) return view;
    var k = clamp(openK(v), kMin, kMax), b = n.L[lens];
    if (k <= view.k || !b || b.wx === undefined) return view;
    var cx = b.wx + b.ww / 2, cy = b.wy + b.wh / 2;
    return d3.zoomIdentity.translate(VW / 2 - cx * k, VH / 2 - cy * k).scale(k);
  }
  function jump(n) {
    if (!n || n._gone) return;
    lastJumpAt = Date.now();
    remember();
    viaLens(lensFor(n), function () { select(n); go(jumpView(n)); }, false, function () { return jumpView(n); });
  }
  function revisit(h) {
    viaLens(h.lens, function () {
      select(h.sel && inLens(h.sel, lens) ? h.sel : null);
      go(d3.zoomIdentity.translate(h.x, h.y).scale(clamp(h.k, kMin, kMax)));
    });
  }
  function back() {
    var h = trail.pop();
    if (h) ahead.push(here());
    updateBack();
    if (h) revisit(h);
  }
  function forward() {
    var h = ahead.pop();
    if (!h) return;
    trail.push(here());
    updateBack();
    revisit(h);
  }
  // Each remembered move is also an entry in the browser's own history, so whatever the browser treats as Back
  // and Forward (mouse side buttons, ⌘[ ⌘], trackpad swipes, its Back button) moves through the map. Where the
  // page may not use the history (some sandboxed frames), Back and Forward act directly.
  var useHistory = false, histPos = 0;
  try { history.replaceState({ zs: 0 }, ""); useHistory = true; } catch (e) { /* history not available here */ }
  window.addEventListener("popstate", function (ev) {
    if (!useHistory) return;
    var pos = ev.state && typeof ev.state.zs === "number" ? ev.state.zs : 0;
    while (histPos > pos) { histPos--; back(); }
    while (histPos < pos) { histPos++; forward(); }
  });
  function goBack() { if (useHistory && trail.length) history.back(); else back(); }
  function goForward() { if (useHistory && ahead.length) history.forward(); else forward(); }
  backBtn.addEventListener("click", goBack);
  fwdBtn.addEventListener("click", goForward);

  // Mouse buttons for Back and Forward, set in Map settings. Side buttons that keep their usual meaning are left
  // to the browser, whose history then moves the map; any other assignment is taken here, and the browser is kept
  // from using that button for its own history or for scrolling.
  function mouseAction(ev) {
    return ev.button === BUTTON_INDEX[settingOf("mouseBack")] ? goBack : ev.button === BUTTON_INDEX[settingOf("mouseForward")] ? goForward : null;
  }
  function takeMouse(ev) {
    var act = mouseAction(ev);
    if (useHistory && ((ev.button === 3 && act === goBack) || (ev.button === 4 && act === goForward))) return null;
    if (act || ev.button === 3 || ev.button === 4) ev.preventDefault();
    return act;
  }
  window.addEventListener("mousedown", takeMouse, true);
  window.addEventListener("auxclick", takeMouse, true);
  window.addEventListener("mouseup", function (ev) { var act = takeMouse(ev); if (act) act(); }, true);

  function goUp() { flyTo(focus && focus.parent ? focus.parent : MODEL); }

  // ------------------------------------------------------------------ bookmarks

  // Numbered bookmarks 1–9 on boxes, kept in this browser for this map. ⌃⇧ and a digit sets one on the box under
  // the pointer (a blue link: the box it points to; else the selected box, else the box in view); the same keys on
  // the same box clear it, and a number already elsewhere moves here. ⌃ and the digit flies to it.
  var MARKS_KEY = STORE_ID + "-bookmarks", marks = {}, pointer = null, noteTimer = 0;
  var marksBtn = document.getElementById("marks-btn"), marksMenu = document.getElementById("marks-menu"), noteEl = document.getElementById("note");
  try { marks = JSON.parse(localStorage.getItem(MARKS_KEY)) || {}; } catch (e) { /* storage blocked */ }
  function marked(i) { var n = byId[marks[i]]; return n && !n._gone ? n : null; }
  function markOf(n) { for (var i = 1; i <= 9; i++) if (marks[i] === n.id) return i; return 0; }
  function freeMark() { for (var i = 1; i <= 9; i++) if (!marked(i)) return i; return 0; }
  function saveMarks() {
    try { localStorage.setItem(MARKS_KEY, JSON.stringify(marks)); } catch (e) { /* kept for this visit only */ }
    if (!marksMenu.hidden) renderMarks();
    if (selected) renderPanel();
    schedule();
  }
  function setMark(i, n) {
    var was = marked(i), had = markOf(n);
    if (was === n) { delete marks[i]; note("Bookmark " + i + " removed"); return saveMarks(); }
    if (had) delete marks[had];
    marks[i] = n.id;
    note(was ? "Bookmark " + i + " moved here from " + titleOf(was) : had ? "Bookmark " + had + " is now " + i : "Bookmark " + i + ": " + titleOf(n));
    saveMarks();
  }
  function goMark(i) { var n = marked(i); showMarks(false); if (n) jump(n); else note("No bookmark " + i); }
  function markTarget() {
    var h = pointer && hitAt(pointer.x, pointer.y), n = h ? h.link || h.n : selected || focus;
    return n && n.kind !== "world" ? n : null;
  }
  function note(text) {
    noteEl.textContent = text;
    noteEl.hidden = false;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(function () { noteEl.hidden = true; }, 2200);
  }
  // A badge centred on x, y: a circle, or for a bookmark (ribbon) the header button's flag notched at the bottom,
  // with its text above the notch.
  function markBadge(c, x, y, r, text, fill, ink, ribbon) {
    var ty = y;
    c.beginPath();
    if (ribbon) {
      var w = r * 1.75, h = r * 2.4, top = y - h / 2, notch = h * 0.22;
      c.moveTo(x - w / 2, top);
      c.lineTo(x + w / 2, top);
      c.lineTo(x + w / 2, top + h);
      c.lineTo(x, top + h - notch);
      c.lineTo(x - w / 2, top + h);
      c.closePath();
      ty = top + (h - notch) / 2;
    } else c.arc(x, y, r, 0, 2 * Math.PI);
    c.fillStyle = fill;
    c.fill();
    c.lineWidth = 2;
    c.lineJoin = "round";
    c.strokeStyle = C.bg;
    c.stroke();
    c.fillStyle = ink;
    c.font = "600 " + Math.round(r * 1.3) + 'px "IBM Plex Mono", monospace';
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(String(text), x, ty + 0.5);
  }
  // A bookmark's badge sits on its box's top-left corner at one size at every zoom, so the overview shows them
  // all; a question's badge on the top-right corner, once the box is large enough to read. Badges that would
  // cover each other (nearby boxes, zoomed out) line up side by side.
  // Every badge fades by MARK_FADE for each level its box is away from the level in view (a box of depth d sits on
  // level d − 1), down to MARK_MIN, so marks on boxes deeper or shallower than what you look at stay quiet.
  var MARK_FADE = 0.25, MARK_MIN = 0.1;
  function markAlpha(n) { return clamp(1 - MARK_FADE * Math.abs(n.depth - 1 - focusLevel), MARK_MIN, 1); }
  function drawMarks() {
    var placed = [], alpha = ctx.globalAlpha;
    function place(x, y, step) {
      while (placed.some(function (p) { return Math.abs(p.x - x) < 18 && Math.abs(p.y - y) < 18; })) x += step;
      placed.push({ x: x, y: y });
      return x > -12 && y > -12 && x < VW + 12 && y < VH + 12 ? x : null;
    }
    for (var i = 1; i <= 9; i++) {
      var n = marked(i);
      if (!onScreen(n)) continue;
      var r = screenRect(n), x = place(r.x, r.y, 20);
      ctx.globalAlpha = alpha * markAlpha(n);
      if (x !== null) markBadge(ctx, x, r.y, 9, i, C.mark, C["mark-ink"], true);
    }
    pending.forEach(function (c) {
      if (!c.n || !onScreen(c.n)) return;
      var b = screenRect(c.n);
      if (b.w < 28 || b.h < 14) return;
      var cx = place(b.x + b.w, b.y + b.h, -20);
      ctx.globalAlpha = alpha * markAlpha(c.n);
      if (cx !== null) markBadge(ctx, cx, b.y + b.h, 8, "✎", C.change, C["change-ink"]);
    });
    asked.forEach(function (q) {
      if (!onScreen(q)) return;
      var b = screenRect(q);
      if (b.w < 28 || b.h < 14) return;
      var qx = place(b.x + b.w, b.y, -20), st = askState(q);
      if (qx === null) return;
      ctx.globalAlpha = alpha * markAlpha(q);
      if (st === "open") markBadge(ctx, qx, b.y, 8, ASK_MARK[st], C.ask, C["ask-ink"]);
      else if (st === "conflict") markBadge(ctx, qx, b.y, 8, ASK_MARK[st], C.accent, C["accent-ink"]);
      else markBadge(ctx, qx, b.y, 8, ASK_MARK[st], C.line, C.muted);
    });
    ctx.globalAlpha = alpha;
  }
  // The menu lists the bookmarks of both lenses and offers to bookmark the selected box or the box in view.
  function renderMarks() {
    var html = "", any = false;
    for (var i = 1; i <= 9; i++) {
      var n = marked(i);
      if (!n) continue;
      any = true;
      var where = whereOf(n) + (inLens(n, lens) ? "" : " · in " + (n.only === "b" ? "Behavior" : "Structure"));
      html += '<div class="mark-row"><button type="button" data-mark-go="' + i + '"><span class="mark-n mark">' + i + '</span><span class="r-title">' + esc(titleOf(n)) +
        '</span><span class="r-where">' + esc(where) + '</span></button><button type="button" class="mark-del" data-mark-del="' + i + '" title="Remove bookmark ' + i + '" aria-label="Remove bookmark ' + i + '">×</button></div>';
    }
    if (!any) html += '<p class="none">No bookmarks yet.</p>';
    var tg = selected || (focus && focus.kind !== "world" ? focus : null), free = freeMark();
    if (tg && !markOf(tg) && free) html += '<button type="button" class="mark-add" data-mark-add>Bookmark “' + esc(titleOf(tg)) + "” as " + free + "</button>";
    html += keyLabel('<p class="none">Point at a box and press <kbd>⌃⇧1</kbd>…<kbd>9</kbd> to bookmark it, the same again to remove it. <kbd>⌃1</kbd>…<kbd>9</kbd> flies there.</p>');
    marksMenu.innerHTML = html;
  }
  function showMarks(open) {
    if (open) renderMarks();
    marksMenu.hidden = !open;
    marksBtn.setAttribute("aria-expanded", String(open));
  }
  marksBtn.addEventListener("click", function () { showMarks(marksMenu.hidden); });
  document.addEventListener("mousedown", function (ev) { if (!ev.target.closest("#marks-wrap")) showMarks(false); });

  // ------------------------------------------------------------------ sources and questions

  // Where a box's content came from: its code link, plus from: "doc" (doc, docAt), "inferred" (why) or
  // "answer". And the question its sources left open: ask {q, guess, conflict}. Answers are saved with the
  // edits, so /zooschem:get can read them and update the map.
  var DOC_URL = (CONFIG.docs || {}).url || "";
  var ASK_MARK = { open: "?", conflict: "!", answered: "✓" };
  var asked = [], asksEl = document.getElementById("asks"), asksBtn = document.getElementById("asks-btn");
  var asksMenu = document.getElementById("asks-menu");
  function askOf(n) { return n && n.ask && typeof n.ask.q === "string" ? n.ask : null; }
  function answerOf(n) { return (edits.answers && edits.answers[n.id]) || ""; }
  function askState(n) { return answerOf(n) ? "answered" : askOf(n).conflict ? "conflict" : "open"; }
  function docHref(n) { return DOC_URL && n.doc ? DOC_URL.replace(/\{path\}/g, encodeURI(n.doc)) : ""; }
  function collectAsked() {
    asked = allNodes().filter(function (n) { return askOf(n) && !n._gone; });
    asksEl.hidden = !asked.length;
    var open = asked.filter(function (n) { return !answerOf(n); }).length;
    document.getElementById("asks-count").textContent = open;
    asksBtn.title = open + " open question" + (open === 1 ? "" : "s") + ", " + (asked.length - open) + " answered: places the sources didn't settle";
    if (!asksMenu.hidden) renderAsks();
  }
  // Conflicts first, then open questions, then the answered ones.
  function renderAsks() {
    var order = { conflict: 0, open: 1, answered: 2 };
    asksMenu.innerHTML = asked.slice().sort(function (a, b) { return order[askState(a)] - order[askState(b)]; }).map(function (n) {
      var st = askState(n), where = whereOf(n) + (inLens(n, lens) ? "" : " · in " + (n.only === "b" ? "Behavior" : "Structure"));
      return '<div class="mark-row"><button type="button" data-ask-go="' + esc(n.id) + '"><span class="mark-n ' + (st === "open" ? "ask" : st) + '">' + ASK_MARK[st] +
        '</span><span class="r-title">' + esc(askOf(n).q) + '</span><span class="r-where">' + esc(titleOf(n) + (where ? " · " + where : "")) + "</span></button></div>";
    }).join("") + '<p class="none">Answer in a box\'s card. <code>/zooschem:get</code> reads the answers and updates the map.</p>';
  }
  function showAsks(open) {
    if (open) renderAsks();
    asksMenu.hidden = !open;
    asksBtn.setAttribute("aria-expanded", String(open));
  }
  asksBtn.addEventListener("click", function () { showAsks(asksMenu.hidden); });
  document.addEventListener("mousedown", function (ev) { if (!ev.target.closest("#asks")) showAsks(false); });
  function askBox(n) {
    var a = askOf(n);
    if (!a) return "";
    var st = askState(n), answer = answerOf(n), canWrite = !!store.save && store.canWrite !== false;
    var label = { open: "Open question", conflict: "The sources disagree", answered: "Answered" }[st];
    return '<div class="ask-box ' + st + '"><p class="eyebrow">' + label + "</p><p>" + esc(a.q) + "</p>" +
      (a.guess ? '<p class="sub">Best guess: ' + esc(a.guess) + "</p>" : "") +
      (canWrite ? '<textarea data-answer="' + esc(n.id) + '" maxlength="2000" placeholder="Your answer">' + esc(answer) + "</textarea>" +
        '<p class="actions"><button type="button" class="primary" data-answer-save>Save answer</button></p>'
        : answer ? "<p>" + esc(answer) + "</p>" : "") + "</div>";
  }
  function fromLines(n) {
    var out = [];
    if (n.doc) {
      var label = "From docs: " + n.doc + (n.docAt ? " · " + n.docAt : ""), href = docHref(n);
      out.push(href ? '<a href="' + esc(href) + '" target="_blank" rel="noopener">' + esc(label) + "</a>" : "<span>" + esc(label) + "</span>");
    }
    if (n.from === "inferred") out.push("<span>Inferred" + (n.why ? ": " + esc(n.why) : "") + "</span>");
    else if (n.why) out.push("<span>" + esc(n.why) + "</span>");
    if (n.from === "answer") out.push("<span>From your answer</span>");
    return out.length ? '<p class="from">' + out.join("") + "</p>" : "";
  }
  // An answer is saved at once, Edit or not: put on top of what is saved now, like Save does.
  async function saveAnswer(id, text) {
    if (!store.save || store.canWrite === false) return note("Answers can't be saved here");
    try {
      var base = JSON.parse(savedJSON), mine = JSON.parse(savedJSON);
      if (text.trim()) mine.answers[id] = text; else delete mine.answers[id];
      var latest = EDITS.clean(await store.latest(), EDIT_RULES);
      var merged = JSON.stringify(EDITS.clean(EDITS.merge(base, mine, latest), EDIT_RULES));
      var data = JSON.parse(merged);
      data.savedAt = new Date().toISOString();
      await store.save(data);
      savedJSON = merged;
      if (editing) edits.answers = JSON.parse(merged).answers;
      else { edits = JSON.parse(merged); applyEdits(); }
      collectAsked();
      collectPending();
      renderPanel();
      schedule();
      note(text.trim() ? "Answer saved" : "Answer removed");
    } catch (e) {
      note("Couldn't save the answer (" + (e && (e.code || e.message) || "unknown error") + ")");
    }
  }

  // ------------------------------------------------------------------ changes for code

  // Edits that ask the code to change: added and removed boxes and arrows, new titles, kinds, attributes, link
  // targets and lifelines, and a box's "Change for code" note. /zooschem:set makes them in the code and folds
  // them into the model, which ends them here. Places, sizes, colors and descriptions stay edits of the map.
  var pending = [], changesEl = document.getElementById("changes"), changesBtn = document.getElementById("changes-btn");
  var changesMenu = document.getElementById("changes-menu");
  function changesOf(n) {
    if (n._gone) return [];
    var out = [], p = edits.props[n.id] || {};
    if (n._added) out.push("added");
    else {
      if ((edits.text[n.id] || {}).title !== undefined) out.push("renamed");
      if (p.kind) out.push("kind");
      if (p.attrs) out.push("attributes");
      if (p.target !== undefined) out.push("link target");
      if (edits.seq[n.id]) out.push("lifelines");
    }
    if (edits.changes[n.id]) out.push("note");
    return out;
  }
  var CHANGE_WORDS = { added: "Added", renamed: "Renamed", kind: "Kind changed", attributes: "Attributes changed",
    "link target": "Links elsewhere", lifelines: "Lifelines changed", note: "Change for code" };
  function collectPending() {
    pending = [];
    allNodes().forEach(function (n) {
      var what = changesOf(n);
      if (what.length) pending.push({ n: n, go: n, title: titleOf(n), what: what.map(function (w) { return CHANGE_WORDS[w]; }).join(", ") });
      else if (edits.removed[n.id] && !(n.parent && n.parent._gone)) pending.push({ n: null, go: n.parent, title: n.title, what: "Removed" });
    });
    Object.keys(edits.edges).forEach(function (k) {
      var d = edits.edges[k], a = byId[d.from], b = byId[d.to];
      if (a && b && !a._gone && !b._gone) pending.push({ n: null, go: byId[d.owner], title: titleOf(a) + " → " + titleOf(b), what: "Arrow added" + (d.label ? ": " + d.label : "") });
    });
    Object.keys(edits.removed).forEach(function (k) {
      var at = k.indexOf("#"), owner = at > 0 && byId[k.slice(0, at)], ends = at > 0 && /^([^>|]+)>([^|]+)/.exec(k.slice(at + 1));
      if (owner && ends && byId[ends[1]] && byId[ends[2]] && !owner._gone) pending.push({ n: null, go: owner, title: byId[ends[1]].title + " → " + byId[ends[2]].title, what: "Arrow removed" });
    });
    changesEl.hidden = !pending.length;
    document.getElementById("changes-count").textContent = pending.length;
    changesBtn.title = pending.length + " change" + (pending.length === 1 ? "" : "s") + " for the code: /zooschem:set makes them";
    if (!changesMenu.hidden) renderChanges();
  }
  function renderChanges() {
    changesMenu.innerHTML = pending.map(function (c, i) {
      var where = c.n ? whereOf(c.n) : c.go ? [whereOf(c.go).split(" › ").pop(), titleOf(c.go)].filter(Boolean).join(" › ") : "";
      return '<div class="mark-row"><button type="button" data-change-go="' + i + '"><span class="mark-n change">✎</span><span class="r-title">' + esc(c.title) +
        '</span><span class="r-where">' + esc(c.what + (where ? " · " + where : "")) + "</span></button></div>";
    }).join("") + '<p class="none">Saved with the map\'s edits. <code>/zooschem:set</code> makes them in the code, then they leave this list.</p>';
  }
  function showChanges(open) {
    if (open) renderChanges();
    changesMenu.hidden = !open;
    changesBtn.setAttribute("aria-expanded", String(open));
  }
  changesBtn.addEventListener("click", function () { showChanges(changesMenu.hidden); });
  document.addEventListener("mousedown", function (ev) { if (!ev.target.closest("#changes")) showChanges(false); });
  function changeBox(n) {
    var what = changesOf(n);
    if (!what.length || (editing && what.length === 1 && what[0] === "note")) return "";
    var listed = what.filter(function (w) { return w !== "note"; }).map(function (w) { return CHANGE_WORDS[w]; });
    return '<div class="change-box"><p class="eyebrow">Change for code</p>' + (listed.length ? '<p class="sub">' + esc(listed.join(", ")) + "</p>" : "") +
      (edits.changes[n.id] && !editing ? "<p>" + esc(edits.changes[n.id]) + "</p>" : "") + "</div>";
  }

  // ------------------------------------------------------------------ lens

  // The second lens is laid out after the first one is on screen; a switch before then waits for it.
  var laidOut = {}, lensReady = {};
  async function layoutLens(l) {
    await layoutNode(MODEL, l);
    captureAuto(l);
    laidOut[l] = true;
    applyEdits();
  }
  function withLens(l, then, at) {
    then = then || function () {};
    if (l === lens) return then();
    if (laidOut[l]) { setLens(l, true, at); return then(); }
    status.textContent = "Laying out " + (l === "b" ? "Behavior" : "Structure") + "…";
    status.hidden = false;
    lensReady[l].then(function () { status.hidden = true; withLens(l, then, at); });
  }

  // keepView keeps the box both lenses show at the same place and size on screen. at (see viaLens) moves the
  // camera, before anything is drawn in the new lens, to the middle of the view it gives, at the kept scale or at
  // that view's own if it is further out.
  function setLens(next, keepView, at) {
    if (next === lens) return;
    var anchor = focus || MODEL, before = null;
    while (anchor && !inLens(anchor, next)) anchor = anchor.parent;
    if (!anchor) anchor = MODEL;
    if (inLens(anchor, lens)) {
      var ob = anchor.L[lens];
      before = { x: ob.wx * t.k + t.x, y: ob.wy * t.k + t.y, w: ob.ww * t.k };
    }
    lens = next;
    try { localStorage.setItem(STORE_ID + "-lens", lens); } catch (e) { /* storage blocked */ }
    markLens();
    computeLevels();
    buildRuler();
    if (selected && !inLens(selected, lens)) select(null);
    if (editing) { if (placing) stopPlacing(); renderPalette(); }
    var v = viewOf(anchor);
    if (keepView && before) {
      var nb = anchor.L[lens], k = clamp(before.w / nb.ww, kMin, kMax);
      v = d3.zoomIdentity.translate(before.x - nb.wx * k, before.y - nb.wy * k).scale(k);
    }
    if (at) {
      var to = at(), tk = Math.min(v.k, to.k), cx = (VW / 2 - to.x) / to.k, cy = (VH / 2 - to.y) / to.k;
      v = d3.zoomIdentity.translate(VW / 2 - cx * tk, VH / 2 - cy * tk).scale(tk);
    }
    go(v, true);
  }
  function markLens() {
    document.querySelectorAll(".lens [data-lens]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.lens === lens)); });
  }

  // ------------------------------------------------------------------ details panel

  var panel = document.getElementById("panel");
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  function select(n) {
    selected = n;
    if (n) selEdge = null;
    renderPanel();
    if (editing) renderPalette();
    schedule();
  }

  // Map settings: the header title (with the part shown in the accent color), the subtitle, and the text size
  // at which a box opens into its next level. Edited in the card while editing; saved with the map's edits.
  var settingsOpen = false;
  function settingOf(k) { return edits.settings && edits.settings[k] !== undefined ? edits.settings[k] : DEFAULTS[k]; }
  function applySettings() {
    var title = settingOf("title"), accent = settingOf("accent"), at = accent ? title.indexOf(accent) : -1;
    var h1 = document.getElementById("map-title");
    h1.textContent = at < 0 ? title : title.slice(0, at);
    if (at >= 0) {
      var b = document.createElement("b");
      b.textContent = accent;
      h1.append(b, title.slice(at + accent.length));
    }
    // The header cuts a long subtitle off with "…"; the tooltip shows all of it.
    var subtitle = document.getElementById("map-subtitle");
    subtitle.textContent = subtitle.title = settingOf("subtitle");
    document.title = title;
    TXT0 = settingOf("reveal");
    TXT1 = TXT0 + 8;
    applyRuler();
  }
  function setSetting(k, v) {
    if (v === DEFAULTS[k]) delete edits.settings[k]; else edits.settings[k] = v;
    applySettings();
    schedule();
  }
  function settingsPanel() {
    function mouseField(label, k) {
      return '<label class="field"><span>' + label + '</span><select data-setting="' + k + '">' + MOUSE_CHOICES.map(function (c) {
        return '<option value="' + c[0] + '"' + (c[0] === settingOf(k) ? " selected" : "") + ">" + c[1] + "</option>";
      }).join("") + "</select></label>";
    }
    function text(label, k, max) {
      return '<label class="field"><span>' + label + '</span><input type="text" data-setting="' + k + '" maxlength="' + max + '" value="' + esc(settingOf(k)) + '"></label>';
    }
    function slider(label, k) {
      var r = RANGE[k];
      return '<label class="field"><span>' + label + ' <b id="' + k + '-out">' + settingOf(k) + UNIT[k] + "</b></span>" +
        '<input type="range" min="' + r[0] + '" max="' + r[1] + '" step="' + r[2] + '" data-setting="' + k + '" value="' + settingOf(k) + '"></label>';
    }
    return '<div class="drag-bar" data-drag-panel title="Drag to move">Map settings</div>' +
      text("Title", "title", 120) + text("Part of the title in the accent color", "accent", 60) + text("Subtitle", "subtitle", 200) +
      slider("A box opens when its text reaches", "reveal") +
      '<p class="hint">Larger keeps each level readable longer before the next one appears; smaller opens boxes sooner. The fade takes 8 px more.</p>' +
      slider("Box edge to grab:", "grab") +
      '<p class="hint">While editing, a press this close to a box\'s border selects and moves the box; further inside, dragging moves the map. Small boxes move from anywhere.</p>' +
      slider("The longest move takes", "flight") +
      '<p class="hint">Applies to links, Back, Forward, flying into a box and Fit. Shorter moves take proportionally less; 0 moves at once.</p>' +
      '<p class="hint">Ruler width: <b>' + (settingOf("ruler") ? settingOf("ruler") + " px" : "automatic") + "</b>. Drag the ruler's right edge to change it; double-click the edge for automatic, which fits the longest level name.</p>" +
      mouseField("Mouse button for Back", "mouseBack") + mouseField("Mouse button for Forward", "mouseForward") +
      '<p class="actions"><button type="button" data-settings-reset>Defaults</button><button type="button" data-close>Close</button></p>';
  }

  // The Map settings card can be dragged by its top bar; this browser remembers the place, kept inside the map
  // even when the window is smaller next time. Other cards stay where the stylesheet puts them.
  var POS_KEY = STORE_ID + "-settings-pos", panelPos = null;
  try {
    var storedPos = JSON.parse(localStorage.getItem(POS_KEY) || "null");
    if (storedPos && Number.isFinite(storedPos.x) && Number.isFinite(storedPos.y)) panelPos = { x: storedPos.x, y: storedPos.y };
  } catch (e) { /* storage blocked */ }
  function placePanel() {
    var s = panel.style, moved = editing && settingsOpen && panelPos;
    if (moved) {
      var area = document.getElementById("stage").getBoundingClientRect();
      s.left = clamp(panelPos.x, 0, Math.max(0, area.width - panel.offsetWidth)) + "px";
      s.top = clamp(panelPos.y, 0, Math.max(0, area.height - 40)) + "px";
    } else s.left = s.top = "";
    s.right = s.bottom = moved ? "auto" : "";
  }
  panel.addEventListener("pointerdown", function (ev) {
    if (ev.button !== 0 || !ev.target.closest("[data-drag-panel]")) return;
    ev.preventDefault();
    var area = panel.offsetParent.getBoundingClientRect(), box = panel.getBoundingClientRect();
    var dx = ev.clientX - box.left, dy = ev.clientY - box.top;
    document.body.classList.add("dragging-panel");
    function move(e) {
      panelPos = { x: clamp(e.clientX - dx - area.left, 0, Math.max(0, area.width - box.width)), y: clamp(e.clientY - dy - area.top, 0, Math.max(0, area.height - 40)) };
      placePanel();
    }
    function up() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.classList.remove("dragging-panel");
      if (panelPos) try { localStorage.setItem(POS_KEY, JSON.stringify(panelPos)); } catch (e) { /* storage blocked */ }
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  });

  function renderPanel() {
    var n = selected;
    if (n || selEdge) settingsOpen = false;
    document.body.classList.toggle("has-selection", !!n || (editing && (!!selEdge || settingsOpen)));
    placePanel();
    panel.classList.toggle("settings", editing && settingsOpen);
    if (editing && settingsOpen) { panel.innerHTML = settingsPanel(); return; }
    if (editing && selEdge) { panel.innerHTML = edgePanel(); return; }
    if (!n) { panel.innerHTML = ""; return; }
    var top = LEVEL_NAMES[lens].length - 1;
    var html = '<p class="eyebrow">' + esc(kindLabel(n)) + (n.depth ? " · L" + clamp(n.depth - 1, 0, top) : "") + "</p>";
    html += '<h2 class="' + (n.kind === "method" ? "mono" : "") + '">' + esc(titleOf(n)) + "</h2>";
    if (n.sub && (STEP[n.kind] === undefined || n.kind === "ref")) html += '<p class="sub">' + esc(n.kind === "ref" ? "In " + n.sub : n.sub) + "</p>";
    if (n.kind === "ref" && byId[n.target] && !byId[n.target]._gone) html += '<p class="actions"><button type="button" class="primary" data-select="' + n.target + '">Go to ' + esc(byId[n.target].title) + " ↗</button></p>";
    html += askBox(n);
    html += changeBox(n);
    if (editing) html += editForm(n);
    else if (n.text) html += "<p>" + esc(n.text) + "</p>";
    if (!editing && n.attrs && n.attrs.length) html += '<ul class="attrs">' + n.attrs.map(function (a) { return "<li>" + esc(a) + "</li>"; }).join("") + "</ul>";
    var at = codeLine(n);
    // <wbr> after each "/" lets a long path wrap at folder boundaries instead of widening the card.
    var where = at && esc(codeText(at)).replace(/\//g, "/<wbr>"), exists = SRC.exists ? "<span>" + esc(SRC.exists) + "</span>" : "";
    if (at) html += '<p class="code">' + (CODE_URL ? '<a href="' + esc(codeHref(at)) + '" target="_blank" rel="noopener">' + where + "</a>" : "<b>" + where + "</b>") + exists + "</p>";
    else if (SRC.missing && (n.kind === "method" || n.kind === "action" || n.kind === "decision")) html += '<p class="code"><span>' + esc(SRC.missing) + "</span></p>";
    html += fromLines(n);
    if (n.seq && !editing) {
      html += '<p class="eyebrow">Lifelines</p><ul class="list">' + n.seq.parts.map(function (p) {
        return p.id && byId[p.id] ? linkLi(p.id, p.title, byId[p.id].kind === "class") : '<li class="plain">' + esc(p.title) + "</li>";
      }).join("") + "</ul>";
      html += '<p class="eyebrow">Calls, in order</p><ol class="list calls">' + n.seq.msgs.map(function (m) {
        if (m.ref) return linkLi(m.ref, "ref " + m.label + " ↗", false);
        var text = n.seq.parts[m.to].title + " · " + m.label;
        return m.method ? linkLi(m.method, text, true) : '<li class="plain mono">' + esc(text) + "</li>";
      }).join("") + "</ol>";
    }
    html += crossRefs("Reached from", reachedFrom[n.id]);
    html += crossRefs(n.kind === "method" ? "Called in" : "In lifelines", usedIn[n.id]);
    var ks = previewKids(n, lens);
    if (ks.length) {
      var heading = { "class": "Methods", component: lens === "s" ? "Classes" : "Mechanisms", flow: "Steps", machine: "States" }[n.kind] || "Contains";
      html += '<p class="eyebrow">' + heading + '</p><ul class="list">' + ks.map(function (k) { return linkLi(k.id, titleOf(k), k.kind === "method"); }).join("") + "</ul>";
    }
    if (n.kind === "component" && kids(n, "b").length && kids(n, "s").length) {
      var other = lens === "s" ? "b" : "s", count = (other === "b" ? kids(n, "b").filter(isMechanism) : kids(n, "s")).length;
      html += '<p><button type="button" class="link" data-lens="' + other + '">' + (other === "b" ? "Show its " + count + " mechanisms in Behavior" : "Show its " + count + " classes in Structure") + "</button></p>";
    }
    var p = pathOf(n).slice(0, -1);
    if (p.length) html += '<p class="eyebrow">Part of</p><p class="path">' + p.map(function (a) { return '<button type="button" data-select="' + a.id + '">' + esc(placeName(a)) + "</button>"; }).join(" › ") + "</p>";
    html += '<p class="eyebrow">Bookmark</p><p class="mark-chips">' + [1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (i) {
      var on = marked(i), mine = on === n;
      return '<button type="button" data-mark-set="' + i + '" aria-pressed="' + mine + '"' + (on && !mine ? ' class="used"' : "") + ' title="' +
        esc(mine ? "Remove bookmark " + i : on ? "Bookmark " + i + " is on " + titleOf(on) + "; click to move it here" : "Bookmark this as " + i) + '">' + i + "</button>";
    }).join("") + "</p>";
    html += '<p class="actions"><button type="button" class="primary" data-go="' + n.id + '">Zoom to it</button><button type="button" data-close>Close</button></p>';
    panel.innerHTML = html;
  }

  function editForm(n) {
    var html = '<div class="edit-form">', kinds = kindOptions(n);
    if (n.kind !== "ref" && n.kind !== "init" && n.kind !== "end") {
      html += '<label class="field"><span>Title</span><input type="text" data-edit="title" maxlength="200" value="' + esc(n.title) + '"></label>';
      if (!STEP[n.kind]) html += '<label class="field"><span>Description</span><textarea rows="3" data-edit="text" maxlength="2000">' + esc(n.text || "") + "</textarea></label>";
    }
    if (!STEP[n.kind]) html += '<label class="field"><span>Label above the title</span><input type="text" data-prop="sub" maxlength="80" placeholder="No label" value="' + esc(n.sub || "") + '"></label>';
    if (kinds.length > 1) {
      html += '<label class="field"><span>Kind</span><select data-prop="kind">' + kinds.map(function (e) {
        return '<option value="' + e[0] + '"' + (e[0] === n.kind ? " selected" : "") + ">" + esc(e[1]) + "</option>";
      }).join("") + "</select></label>";
    }
    if (n.kind === "ref") html += targetField(n);
    if (n.kind === "class") html += '<label class="field"><span>Attributes, one per line</span><textarea rows="3" class="mono" spellcheck="false" data-prop="attrs" maxlength="3600">' + esc((n.attrs || []).join("\n")) + "</textarea></label>";
    if (CODE_KINDS[n.kind] && Object.keys(CODE).length) html += codeField(n);
    html += colorFields(n);
    if (n.kind === "action" || (n._orig.seq && n.kind === n._orig.kind)) html += callsEditor(n);
    if (edits.boxes[lens][n.id]) html += '<p class="actions"><button type="button" data-reset-box>Reset size and place</button></p>';
    else html += '<p class="hint">Drag it to move it, or drag its handles to resize it.</p>';
    if (n.kind !== "world") html += '<label class="field"><span>Change for code</span><textarea rows="2" data-change maxlength="2000" placeholder="What the code should do differently here, for /zooschem:set">' +
      esc(edits.changes[n.id] || "") + "</textarea></label>";
    html += '<p class="actions"><button type="button" class="danger" data-delete>Delete ' + esc(kindLabel(n).toLowerCase()) + "</button></p>";
    return html + "</div>";
  }
  // The kinds an element can switch to: the ones its parent takes. A box with things inside stays a box that holds them.
  function kindOptions(n) {
    if (!n.parent) return [];
    var list = paletteFor(n.parent, lensFor(n)), full = listOf(n, "s").length || listOf(n, "b").length;
    if (full) list = list.filter(function (e) { return !!HOLDS[e[0]] === !!HOLDS[n.kind]; });
    if (!list.some(function (e) { return e[0] === n.kind; })) list = [[n.kind, kindLabel(n)]].concat(list);
    return list;
  }
  function mechanisms() { return allNodes().filter(function (m) { return isMechanism(m) && !m._gone; }); }
  function defaultTarget(near) {
    var c = compOf(near), list = mechanisms(), other = list.filter(function (m) { return compOf(m) !== c; });
    return (other[0] || list[0] || {}).id;
  }
  function mechanismOptions(current) {
    var list = mechanisms();
    if (current && byId[current] && list.indexOf(byId[current]) < 0) list.unshift(byId[current]);
    return list.map(function (m) {
      var c = compOf(m);
      return '<option value="' + esc(m.id) + '"' + (m.id === current ? " selected" : "") + ">" + esc((c ? c.title + " · " : "") + m.title) + "</option>";
    }).join("");
  }
  function targetField(n) {
    return '<label class="field"><span>Links to</span><select data-prop="target">' + mechanismOptions(n.target) + "</select></label>";
  }
  function codeField(n) {
    return '<label class="field"><span>' + esc(SRC_NAME) + ' link</span><select data-prop="code"><option value="">None' + (SRC.missing ? ": " + esc(SRC.missing.charAt(0).toLowerCase() + SRC.missing.slice(1)) : "") + "</option>" +
      Object.keys(CODE).sort().map(function (k) {
        var at = codeAt(k);
        return '<option value="' + esc(k) + '"' + (k === n.code ? " selected" : "") + ">" + esc(at.path ? k + " · " + at.path + ":" + at.line : k + " · line " + at.line) + "</option>";
      }).join("") + "</select></label>";
  }
  var COLOR_SET = { init: ["fill"], end: ["fill", "stroke"] };
  function colorFields(n) {
    var p = edits.props[n.id] || {}, base = baseColors(n), set = COLOR_SET[n.kind] || ["fill", "stroke", "ink"];
    var custom = set.some(function (f) { return p[f]; });
    return '<div class="field"><span>Colors</span><div class="colors">' + set.map(function (f) {
      return '<label class="color"><input type="color" data-prop="' + f + '" value="' + toHex(p[f] || base[f]) + '"><em>' + COLOR_FIELDS[f] + "</em></label>";
    }).join("") + (custom ? '<button type="button" class="link" data-prop-clear>Default colors</button>' : "") + "</div></div>";
  }
  // The lifelines of a step as an ordered list of calls: from, to, what is called; or a ref to a mechanism.
  function seqSpecOf(n) { return JSON.parse(JSON.stringify(edits.seq[n.id] || specFromSeq(n.seq))); }
  function callsEditor(n) {
    var spec = seqSpecOf(n), last = spec.msgs.length - 1;
    var html = '<div class="field"><span>Lifelines: calls, in order</span><datalist id="lifeline-names">' +
      Object.keys(titleIndex).sort().map(function (tt) { return '<option value="' + esc(tt) + '">'; }).join("") + "</datalist>";
    html += '<ol class="calls-edit">' + spec.msgs.map(function (m, i) {
      var tools = '<span class="row-tools"><button type="button" data-call-move="' + i + '" data-dir="-1" title="Earlier"' + (i ? "" : " disabled") + ">↑</button>" +
        '<button type="button" data-call-move="' + i + '" data-dir="1" title="Later"' + (i < last ? "" : " disabled") + ">↓</button>" +
        '<button type="button" data-call-del="' + i + '" title="Remove this call">×</button></span>';
      if (m.ref !== undefined) {
        return '<li data-call="' + i + '" class="is-ref"><span class="ref-tag">ref</span><select data-f="ref">' + mechanismOptions(m.ref) + "</select>" + tools + "</li>";
      }
      return '<li data-call="' + i + '"><input type="text" data-f="from" list="lifeline-names" placeholder="From" spellcheck="false" value="' + esc(m.from) + '">' +
        '<span class="to" aria-hidden="true">→</span><input type="text" data-f="to" list="lifeline-names" placeholder="To" spellcheck="false" value="' + esc(m.to) + '">' + tools +
        '<input type="text" class="call-label mono" data-f="label" placeholder="What it calls, e.g. place()" spellcheck="false" value="' + esc(m.label) + '"></li>';
    }).join("") + "</ol>";
    return html + '<p class="row-add"><button type="button" class="link" data-call-add>Add a call</button><button type="button" class="link" data-ref-add>Add a ref</button></p></div>';
  }
  function edgePanel() {
    var r = routeByKey(selEdge.n, selEdge.key);
    if (!r) return "";
    var label = noteOf(r), ep = edits.props[selEdge.key] || {}, type = ep.type || r.e.type || "use";
    return '<p class="eyebrow">Arrow</p><h2>' + esc(titleOf(byId[r.e.from])) + " → " + esc(titleOf(byId[r.e.to])) + "</h2>" +
      '<div class="edit-form"><label class="field"><span>Note</span><input type="text" data-note maxlength="120" placeholder="No note" value="' + esc(label) + '"></label>' +
      '<p class="hint">' + (r.e.label ? "Clear it to remove the note." : "Type to add a note to this arrow.") + "</p>" +
      '<label class="field"><span>Kind</span><select data-eprop="type">' + Object.keys(EDGE_KIND).map(function (k) {
        return '<option value="' + k + '"' + (k === type ? " selected" : "") + ">" + esc(EDGE_KIND[k]) + "</option>";
      }).join("") + "</select></label>" +
      '<div class="field"><span>Color</span><div class="colors"><label class="color"><input type="color" data-eprop="color" value="' +
      toHex(edgeColor(ep, type)) + '"><em>Line and note</em></label>' +
      (ep.color ? '<button type="button" class="link" data-eprop-clear>Default color</button>' : "") + "</div></div>" +
      '<p class="actions"><button type="button" class="danger" data-delete-arrow>Delete arrow</button></p></div>' +
      "<p>Drag a straight stretch of the arrow to slide it sideways, or the dot in its middle to pull out a new bend; a slanted stretch bends where you grab it. Bends line up with their neighbours as you drag. Double-click a bend to remove it.</p>" +
      (label ? "<p>Drag its note to move it along the arrow or a little to the side; double-click the note to put it back.</p>" : "") +
      (r.bends || edits.labels[lens][selEdge.key] ? '<p class="actions">' + (r.bends ? '<button type="button" data-straighten>Straighten</button>' : "") +
        (edits.labels[lens][selEdge.key] ? '<button type="button" data-reset-note>Put the note back</button>' : "") + "</p>" : "");
  }

  function linkLi(id, text, mono) {
    return '<li><button type="button" data-select="' + id + '"><span class="' + (mono ? "mono" : "") + '">' + esc(text) + "</span></button></li>";
  }
  function crossRefs(heading, list) {
    if (!list || !list.length) return "";
    return '<p class="eyebrow">' + heading + '</p><ul class="list">' + list.map(function (r) {
      var where = r.kind === "ref" && r.parent.kind === "component" ? r.parent.title + " · major logic" : r.title + (r.parent ? " · " + r.parent.title : "");
      return linkLi(r.id, where, false);
    }).join("") + "</ul>";
  }

  document.addEventListener("click", function (ev) {
    var el = ev.target.closest("[data-select],[data-go],[data-lens],[data-close],.tick,[data-result],[data-reset-box],[data-straighten],[data-reset-note]," +
      "[data-add],[data-delete],[data-delete-arrow],[data-prop-clear],[data-eprop-clear],[data-call-add],[data-ref-add],[data-call-del],[data-call-move],[data-settings-reset]," +
      "[data-mark-set],[data-mark-go],[data-mark-del],[data-mark-add],[data-answer-save],[data-ask-go],[data-change-go]");
    if (!el) return;
    if (el.hasAttribute("data-answer-save")) {
      var answerField = el.closest(".ask-box").querySelector("[data-answer]");
      return answerField && saveAnswer(answerField.dataset.answer, answerField.value);
    }
    if (el.dataset.askGo) { showAsks(false); return jump(byId[el.dataset.askGo]); }
    if (el.dataset.changeGo) { var c = pending[+el.dataset.changeGo]; showChanges(false); return c && c.go && jump(c.go); }
    if (el.dataset.markSet) return selected && setMark(+el.dataset.markSet, selected);
    if (el.dataset.markGo) return goMark(+el.dataset.markGo);
    if (el.dataset.markDel) { delete marks[el.dataset.markDel]; return saveMarks(); }
    if (el.hasAttribute("data-mark-add")) { var tg = selected || focus, free = freeMark(); return tg && tg.kind !== "world" && free && setMark(free, tg); }
    if (el.hasAttribute("data-settings-reset")) return editing && undoable(function () { edits.settings = {}; applySettings(); renderPanel(); schedule(); });
    if (el.dataset.add) return editing && startPlacing(el.dataset.add, el.dataset.into ? byId[el.dataset.into] : null);
    if (el.hasAttribute("data-delete")) return editing && selected && deleteNode(selected);
    if (el.hasAttribute("data-delete-arrow")) return editing && selEdge && deleteArrow(selEdge);
    if (el.hasAttribute("data-prop-clear")) return editing && selected && clearColors(selected);
    if (el.hasAttribute("data-eprop-clear")) return editing && selEdge && clearEdgeColor();
    if (el.matches("[data-call-add],[data-ref-add],[data-call-del],[data-call-move]")) return editing && selected && editCalls(el);
    if (el.hasAttribute("data-reset-box")) return selected && dropEdit("boxes", selected.id);
    if (el.hasAttribute("data-straighten")) return selEdge && dropEdit("bends", selEdge.key);
    if (el.hasAttribute("data-reset-note")) return selEdge && dropEdit("labels", selEdge.key);
    if (el.dataset.select) jump(byId[el.dataset.select]);
    else if (el.dataset.go) flyTo(byId[el.dataset.go]);
    else if (el.dataset.lens) withLens(el.dataset.lens);
    else if (el.hasAttribute("data-close")) { settingsOpen = false; select(null); }
    else if (el.classList.contains("tick")) goLevel(+el.dataset.level);
    else if (el.dataset.result) pickResult(el.dataset.result);
  });

  function goLevel(d) {
    if (d === 0) return flyTo(MODEL);
    var cx = (VW / 2 - t.x) / t.k, cy = (VH / 2 - t.y) / t.k, best = null, bestD = Infinity;
    (function walk(n) {
      var b = n.L[lens];
      if (!b || b.wx === undefined) return;
      if (n.depth === d && b.content) {
        var dx = clamp(cx, b.wx, b.wx + b.ww) - cx, dy = clamp(cy, b.wy, b.wy + b.wh) - cy, dist = dx * dx + dy * dy;
        if (dist < bestD) { bestD = dist; best = n; }
      }
      kids(n, lens).forEach(walk);
    })(MODEL);
    if (best) flyTo(best);
  }

  // ------------------------------------------------------------------ search

  var search = document.getElementById("search"), results = document.getElementById("results");
  function searchable() {
    return allNodes().filter(function (n) {
      return n.kind !== "world" && n.kind !== "end" && n.kind !== "init" && n.kind !== "ref" && !n._gone;
    });
  }
  function runSearch() {
    var q = search.value.trim().toLowerCase();
    if (!q) { results.hidden = true; results.innerHTML = ""; return; }
    var found = searchable().filter(function (n) {
      return (n.title || "").toLowerCase().indexOf(q) >= 0 || (n.text || "").toLowerCase().indexOf(q) >= 0 || (n.sub || "").toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) {
      var at = (a.title || "").toLowerCase().indexOf(q) >= 0 ? 0 : 1, bt = (b.title || "").toLowerCase().indexOf(q) >= 0 ? 0 : 1;
      return at - bt || a.depth - b.depth;
    }).slice(0, 9);
    results.innerHTML = found.length ? found.map(function (n, i) {
      var where = whereOf(n);
      return '<button type="button" role="option" data-result="' + n.id + '"' + (i === 0 ? ' class="is-first"' : "") + '><span class="r-kind">' + esc(kindLabel(n)) +
        '</span><span class="r-title">' + esc(n.title) + '</span><span class="r-where">' + esc(where) + "</span></button>";
    }).join("") : '<p class="none">Nothing matches “' + esc(search.value.trim()) + "”</p>";
    results.hidden = false;
  }
  function pickResult(id) {
    var n = byId[id];
    results.hidden = true;
    search.blur();
    jump(n);
  }
  search.addEventListener("input", runSearch);
  search.addEventListener("keydown", function (ev) {
    if (ev.key === "Enter") { var first = results.querySelector("[data-result]"); if (first) pickResult(first.dataset.result); }
    if (ev.key === "Escape") { search.value = ""; runSearch(); search.blur(); }
  });
  document.addEventListener("mousedown", function (ev) { if (!ev.target.closest(".search")) results.hidden = true; });

  // ------------------------------------------------------------------ hand edits
  // Edits lie over the automatic layout and are saved apart from the model:
  //   boxes[lens][id]: {x, y} in the parent's diagram units, {w, h, ox, oy} in the box's own units;
  //   bends[lens][container id + "#" + arrow]: [[x, y], ...] in the container's diagram units;
  //   labels[lens][container id + "#" + arrow]: {t, d}, an arrow's note moved along it (t of its length) and aside (d);
  //   notes[container id + "#" + arrow]: an arrow's note reworded ("" removes it, one can be added to any arrow);
  //   text[id]: {title, text}.
  // Every box keeps its automatic layout (b.auto, content.autoPos), so edits can always be undone or reset.
  var edits = EDITS.empty(), routeCache = {};
  // An arrow's note sits at a point along the arrow (t: 0..1 of its length), moved at most NOTE_SIDE to its side.
  var NOTE_SIDE = 24;
  // What saved edits may refer to, for the checks in src/edits.js: the model's elements, the kinds that can be
  // added, the source links and how far a note moves aside.
  var EDIT_RULES = { isNode: function (id) { return Object.prototype.hasOwnProperty.call(byId, id); }, kinds: ADD_LABEL, edgeKinds: EDGE_KIND, code: CODE, noteSide: NOTE_SIDE };

  function captureAuto(l) {
    (function walk(n) {
      var b = n.L[l];
      b.auto = autoOf(n, b);
      if (b.content) b.content.autoPos = JSON.parse(JSON.stringify(b.content.pos));
      baseKids(n, l).forEach(walk);
    })(MODEL);
  }

  // The measurements a box is drawn with: at its own width once it has been resized.
  function mFor(n) {
    var b = n.L[lens];
    if (STEP[n.kind]) return b && b.custom ? measure(n, b.w) : measure(n);
    return measure(n, b && b.w);
  }

  // The space a box's children take, in its diagram units.
  function kidsExtent(n, l) {
    var c = n.L[l].content, e = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    if (!n.seq) kids(n, l).forEach(function (k) {
      var p = c.pos[k.id], kb = k.L[l];
      if (!p || !kb) return;
      e.x0 = Math.min(e.x0, p.x); e.y0 = Math.min(e.y0, p.y); e.x1 = Math.max(e.x1, p.x + kb.w); e.y1 = Math.max(e.y1, p.y + kb.h);
    });
    return e.x0 === Infinity ? { x0: 0, y0: 0, x1: c.LW, y1: c.LH } : e;
  }
  function headerOf(n, w) { return n.seq ? seqText(n, {}, w).headerH : measure(n, w).headerH; }

  // A box's size and inner layout, from its automatic layout, its edits and its current text.
  function restyle(n, l) {
    var b = n.L[l], a = b.auto, o = edits.boxes[l][n.id] || {};
    if (n.kind === "world") return;
    b.custom = o.w != null;
    if (n.seq) {
      b.w = b.custom ? o.w : a.w;
      seqText(n, b, b.w);
      b.ox = o.ox != null ? o.ox : a.ox;
      b.oy = Math.max(o.oy != null ? o.oy : a.oy + b.headerH - a.headerH, b.headerH);
      b.h = Math.max(o.h || 0, b.oy + seqBodyH(b) + S.pad);
      return;
    }
    if (STEP[n.kind]) {
      var sm = measure(n, b.custom ? o.w : 0);
      b.w = sm.w;
      b.h = Math.max(o.h || 0, sm.h);
      return;
    }
    var m = measure(n, b.custom ? o.w : a.w);
    b.w = m.w;
    if (!b.content) { b.h = Math.max(o.h || 0, needHeight(n, b.w)); return; }
    // A box always holds its children. One moved into room that is gone again (the box was reset, or a diagram
    // above it was) would stick out: then the inside shifts right or down and the box grows, as it does at the bottom.
    var e = kidsExtent(n, l), left = S.pad - e.x0 * b.s;
    b.ox = o.ox != null ? o.ox : a.ox;
    if (b.ox < left - 0.05) b.ox = left;
    if (b.ox + e.x1 * b.s + S.pad > b.w + 0.05) { b.w = b.ox + e.x1 * b.s + S.pad; m = measure(n, b.w); }
    var dh = m.headerH - a.headerH, top = m.headerH + 2 - e.y0 * b.s;
    if (o.oy != null) b.oy = Math.max(o.oy, top);
    else b.oy = a.oy + dh + e.y0 * b.s < m.headerH ? top : a.oy + dh;
    b.h = Math.max(o.h != null ? o.h : a.h + dh, b.oy + e.y1 * b.s + S.pad);
    b.preview = previewLines(n, l, b.w - 2 * S.pad, Math.max(1, Math.floor((b.h - m.headerH - S.pad - leafBody(n, m) - 8) / (S.body * S.lh))));
  }

  function applyText(n) {
    var o = n._orig, tx = edits.text[n.id] || {};
    var title = typeof tx.title === "string" ? tx.title : o.title, text = typeof tx.text === "string" ? tx.text : o.text;
    if (title === n.title && text === n.text) return;
    n.title = title; n.text = text; n._mc = null;
  }
  // A ref in a component's major logic is named after the mechanism it points to.
  function syncRefTitles() {
    allNodes().forEach(function (r) {
      var id = r.id, picked = r._added || id.indexOf(".logic.") > 0 || (edits.props[id] && edits.props[id].target !== undefined);
      if (r.kind === "ref" && picked && byId[r.target] && r.title !== byId[r.target].title) { r.title = byId[r.target].title; r._mc = null; }
    });
  }

  // Added elements are built from edits.nodes and kept while their entry is there, so their layout stays put.
  var addedById = {}, titleIndex = {};
  var RANK = { "class": 0, component: 1, container: 2, external: 3, actor: 3, system: 4 };
  function detachAdded(n) {
    if (!addedById[n.id]) return;
    delete addedById[n.id];
    delete byId[n.id];
    var list = n.parent[n._list], i = list ? list.indexOf(n) : -1;
    if (i >= 0) list.splice(i, 1);
    (n.children || []).concat(n.flows || []).forEach(function (c) { if (c._added) detachAdded(c); });
  }
  function makeAdded(id, d, p) {
    var inFlows = p.kind === "component" && !!FLOW_KINDS[d.kind];
    var n = { id: id, kind: d.kind, title: d.title || "", text: d.text || "", _added: true, _list: inFlows ? "flows" : "children", children: [], edges: [] };
    if (d.sub) n.sub = d.sub;
    if (d.target) n.target = d.target;
    if (d.kind === "component") n.flows = [];
    adopt(n, p, inFlows);
    (p[n._list] = p[n._list] || []).push(n);
    addedById[id] = n;
  }
  function applyStructure() {
    Object.keys(addedById).forEach(function (id) {
      var n = addedById[id], d = edits.nodes[id];
      if (n && (!d || d.parent !== n.parent.id || byId[d.parent] !== n.parent)) detachAdded(n);
    });
    var pending = Object.keys(edits.nodes).filter(function (id) { return !addedById[id]; }), grew = true;
    while (pending.length && grew) {
      grew = false;
      pending = pending.filter(function (id) {
        var d = edits.nodes[id], p = byId[d.parent];
        if (!p) return true;
        makeAdded(id, d, p);
        grew = true;
        return false;
      });
    }
    // Deleted elements stay in the model, marked gone with everything inside them.
    allNodes().forEach(function (n) { n._gone = undefined; });
    function gone(n) { if (n._gone === undefined) n._gone = !!edits.removed[n.id] || (n.parent ? gone(n.parent) : false); return n._gone; }
    allNodes().forEach(gone);
  }
  function applyKind(n) {
    var k = (edits.props[n.id] || {}).kind || n._orig.kind;
    if (k !== n.kind) { n.kind = k; n._relayout = true; n._mc = null; }
  }
  // Lifeline participants are named by title: a class first, then a component, container, system or actor.
  function buildTitleIndex() {
    titleIndex = {};
    allNodes().forEach(function (n) {
      var r = RANK[n.kind];
      if (r === undefined || n._gone || !n.title) return;
      if (!titleIndex[n.title] || RANK[titleIndex[n.title].kind] > r) titleIndex[n.title] = n;
    });
  }
  var CALL_NAME = /^([A-Za-z_]\w*)\s*\(/;
  function seqFromSpec(spec) {
    var parts = [], index = {}, msgs = [];
    function part(name) {
      if (index[name] === undefined) {
        index[name] = parts.length;
        var node = titleIndex[name];
        parts.push({ title: name, id: node ? node.id : null });
      }
      return index[name];
    }
    spec.msgs.forEach(function (m) {
      if (m.ref !== undefined) {
        var tg = byId[m.ref];
        if (tg && !tg._gone) msgs.push({ ref: tg.id, label: tg.title });
        return;
      }
      var a = (m.from || "").trim(), b = (m.to || "").trim();
      if (!a || !b) return;
      var from = part(a), to = part(b), label = m.label || "", nm = CALL_NAME.exec(label), method = null, rc = titleIndex[b];
      if (nm && rc && rc.kind === "class") kids(rc, "s").forEach(function (k) { if (!method && k.title.indexOf(nm[1] + "(") === 0) method = k.id; });
      msgs.push({ from: from, to: to, label: label, method: method, mono: !!nm || label.indexOf(" = ") > 0 });
    });
    return msgs.length ? { parts: parts, msgs: msgs } : null;
  }
  function specFromSeq(seq) {
    return { msgs: seq ? seq.msgs.map(function (m) {
      return m.ref ? { ref: m.ref } : { from: seq.parts[m.from].title, to: seq.parts[m.to].title, label: m.label };
    }) : [] };
  }
  function applyProps(n) {
    var o = n._orig, p = edits.props[n.id] || {};
    var target = p.target !== undefined ? p.target : o.target, sub = p.sub !== undefined ? p.sub : o.sub;
    if (n.kind === "ref" && target && byId[target]) { var cp = compOf(byId[target]); sub = cp ? cp.title : ""; }
    var attrs = p.attrs || o.attrs, code = p.code !== undefined ? p.code || null : o.code;
    if (sub !== n.sub || attrs !== n.attrs || code !== (n.code || null) || target !== n.target) {
      n.sub = sub; n.attrs = attrs; n.code = code; n.target = target; n._mc = null;
    }
    var spec = edits.seq[n.id], seq = spec ? seqFromSpec(spec) : o.seq;
    if (n.kind !== o.kind && n.kind !== "action") seq = null;
    var js = seq ? JSON.stringify(seq) : "";
    if (js !== n._seqJSON) { n.seq = seq; n._seqJSON = js; n._relayout = true; n._mc = null; }
  }
  function rebuildIndex() {
    usedIn = {}; reachedFrom = {};
    allNodes().forEach(function (n) {
      if (n._gone) return;
      if (n.kind === "ref") addTo(reachedFrom, n.target, n);
      if (!n.seq) return;
      n.seq.parts.forEach(function (q) { addTo(usedIn, q.id, n); });
      n.seq.msgs.forEach(function (m) { addTo(usedIn, m.method, n); addTo(reachedFrom, m.ref, n); });
    });
    collectAsked();
    collectPending();
  }

  // A box that can hold others but has nothing inside yet gets an empty diagram to put things in.
  // Its size in diagram units sets how large new things inside look: a class's methods fill its width.
  var INSIDE = { "class": { w: 290, h: 200 }, other: { w: 640, h: 400 } };
  function giveInside(n, b) {
    var m = measure(n, b.w), size = INSIDE[n.kind] || INSIDE.other, s0 = (b.w - 2 * S.pad) / size.w;
    b.content = { LW: size.w, LH: size.h, pos: {}, autoPos: {}, routes: [] };
    b.s = s0; b.ox = S.pad; b.oy = m.headerH + 4;
    b.h = Math.max(b.h || 0, b.oy + size.h * s0 + S.pad);
    b.auto = autoOf(n, b);
  }
  // A layout for an added element, or one whose kind or lifelines changed. A box that keeps its kind of
  // contents keeps its diagram.
  function layoutFresh(n, l) {
    var old = n.L[l], b = {}, pb = n.parent.L[l];
    if (!pb.content) giveInside(n.parent, pb);
    if (n.seq) layoutSeqStep(n, b);
    else if (HOLDS[n.kind] && old && old.content && !old.content.xs) b = old;
    else {
      b.w = measure(n).w; b.h = needHeight(n);
      if (!STEP[n.kind] && (HOLDS[n.kind] || kids(n, l).length)) giveInside(n, b);
    }
    if (!b.auto) b.auto = autoOf(n, b);
    n.L[l] = b;
  }
  // The inside of a box, in its diagram units: where its children may go.
  function areaOf(p, l) {
    if (p.kind === "world") return null;
    var b = p.L[l], top = topOf(p, b);
    return { x0: (S.pad - b.ox) / b.s, y0: (top + 2 - b.oy) / b.s, x1: (b.w - S.pad - b.ox) / b.s, y1: (b.h - S.pad - b.oy) / b.s };
  }
  // A box of size b at (x, y), kept inside area a when there is one.
  function clampInto(a, b, x, y) {
    return a ? { x: clamp(x, a.x0, Math.max(a.x0, a.x1 - b.w)), y: clamp(y, a.y0, Math.max(a.y0, a.y1 - b.h)) } : { x: x, y: y };
  }
  // A box's place saved by hand, if it has one.
  function savedPos(l, id) { var o = edits.boxes[l][id]; return o && o.x != null ? { x: o.x, y: o.y } : null; }
  // Where an element goes when it has no place of its own, or when the place asked for (want) is taken:
  // the free spot inside its parent nearest to that place (the top left by default), else below the rest.
  function freeSpot(p, k, l, want) {
    var c = p.L[l].content, kb = k.L[l], g = 14, rects = [];
    kids(p, l).forEach(function (o) {
      var q = c.pos[o.id];
      if (o !== k && q && o.L[l]) rects.push({ x: q.x, y: q.y, w: o.L[l].w, h: o.L[l].h });
    });
    function free(x, y) {
      return rects.every(function (r) { return x + kb.w + g <= r.x || x >= r.x + r.w + g || y + kb.h + g <= r.y || y >= r.y + r.h + g; });
    }
    var a = areaOf(p, l);
    if (want && free(want.x, want.y)) return want;
    if (!rects.length) return want || (a ? { x: a.x0 + g, y: a.y0 + g } : { x: 0, y: 0 });
    var e = rects.reduce(function (e, r) {
      return { x0: Math.min(e.x0, r.x), y0: Math.min(e.y0, r.y), x1: Math.max(e.x1, r.x + r.w), y1: Math.max(e.y1, r.y + r.h) };
    }, { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    // The context has no edge: look around everything there, with room for the new box on every side.
    var box = a || { x0: e.x0 - kb.w - 4 * g, y0: e.y0 - kb.h - 4 * g, x1: e.x1 + kb.w + 4 * g, y1: e.y1 + kb.h + 4 * g };
    var aim = want || { x: box.x0, y: box.y0 }, best = null, bestD = Infinity, step = Math.max(6, (box.x1 - box.x0) / 40);
    for (var y = box.y0 + g; y + kb.h <= box.y1 - g; y += step) {
      for (var x = box.x0 + g; x + kb.w <= box.x1 - g; x += step) {
        var d = (x - aim.x) * (x - aim.x) + (y - aim.y) * (y - aim.y);
        if (d < bestD && free(x, y)) { bestD = d; best = { x: x, y: y }; }
      }
    }
    return best || { x: Math.max(box.x0 + g, e.x0), y: e.y1 + 2 * g };
  }

  function applyEdits() {
    applySettings();
    applyStructure();
    allNodes().forEach(applyKind);
    allNodes().forEach(function (n) { if (n.kind !== "ref") applyText(n); });
    buildTitleIndex();
    allNodes().forEach(applyProps);
    syncRefTitles();
    rebuildIndex();
    ["s", "b"].forEach(function (l) {
      if (!laidOut[l]) return;
      // Added elements and steps whose lifelines changed get a layout of their own, parents first.
      allNodes().forEach(function (n) {
        if (!n._gone && inLens(n, l) && n.parent && n.parent.L[l] && (!n.L[l] || n._relayout)) layoutFresh(n, l);
      });
      (function place(n) {
        var c = n.L[l].content;
        if (c) kids(n, l).forEach(function (k) {
          if (!k.L[l]) return;
          c.pos[k.id] = savedPos(l, k.id) || c.autoPos[k.id] || (c.autoPos[k.id] = freeSpot(n, k, l));
          place(k);
        });
      })(MODEL);
      (function fit(n) { kids(n, l).forEach(function (k) { if (k.L[l]) fit(k); }); restyle(n, l); })(MODEL);
      assignWorld(MODEL, l, 0, 0, 1);
    });
    allNodes().forEach(function (n) { n._relayout = false; });
    routeCache = {};
    if (selected && (byId[selected.id] !== selected || selected._gone)) selected = null;
    if (ready) { computeLevels(); buildRuler(); schedule(); }
  }

  // After one box changed: its place, its own fit and its parents' fit, then world positions.
  function refreshNode(n) {
    ["s", "b"].forEach(function (l) {
      if (!laidOut[l] || !inLens(n, l) || !n.L[l]) return;
      var p = n.parent;
      if (p && p.L[l] && p.L[l].content) p.L[l].content.pos[n.id] = savedPos(l, n.id) || p.L[l].content.autoPos[n.id];
      restyle(n, l);
      for (var q = p; q; q = q.parent) if (q.L[l]) restyle(q, l);
      assignWorld(MODEL, l, 0, 0, 1);
    });
    routeCache = {};
    schedule();
  }

  // ------------------------------------------------------------------ arrows after edits

  // An arrow's note as drawn: reworded by hand, or as in the model.
  function noteOf(r) { var o = edits.notes[r.key]; return typeof o === "string" ? o : r.e.label || ""; }
  function edgeKey(e) { return e.id || e.from + ">" + e.to + (e.label ? "|" + e.label : ""); }
  function kidRect(c, id) { var p = c.pos[id], k = byId[id].L[lens]; return { x: p.x, y: p.y, w: k.w, h: k.h }; }
  function center(r) { return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }
  function shifted(c, id) {
    var k = byId[id].L[lens], p = c.pos[id], ap = c.autoPos[id];
    if (!ap || !k.auto) return true;
    return p.x !== ap.x || p.y !== ap.y || k.w !== k.auto.w || k.h !== k.auto.h;
  }
  // The arrows of a diagram as drawn now: bent by hand, re-routed around moved boxes, or as laid out.
  function routesOf(n) {
    var key = lens + "|" + n.id;
    if (routeCache[key]) return routeCache[key];
    var c = n.L[lens].content, bends = edits.bends[lens], gone = edits.removed;
    var list = c.routes.filter(function (r) { return !gone[n.id + "#" + edgeKey(r.e)] && !gone[r.e.from] && !gone[r.e.to]; });
    Object.keys(edits.edges).forEach(function (id) {
      var d = edits.edges[id];
      if (d.owner !== n.id || (d.lens && d.lens !== lens) || !c.pos[d.from] || !c.pos[d.to] || gone[d.from] || gone[d.to]) return;
      if (!byId[d.from] || !byId[d.to] || !byId[d.from].L[lens] || !byId[d.to].L[lens]) return;
      list.push({ e: { id: id, from: d.from, to: d.to, label: d.label, type: d.type }, pts: [], label: null, added: true });
    });
    return (routeCache[key] = list.map(function (r) {
      var k = n.id + "#" + edgeKey(r.e), bp = bends[k];
      if (!bp && !r.added && !shifted(c, r.e.from) && !shifted(c, r.e.to)) return { e: r.e, pts: r.pts, label: r.label, key: k, bends: null };
      var A = kidRect(c, r.e.from), B = kidRect(c, r.e.to);
      if (!bp) return { e: r.e, pts: autoRoute(A, B), label: null, key: k, bends: null };
      var pts = bp.map(function (p) { return { x: p[0], y: p[1] }; });
      return { e: r.e, pts: [anchorFor(A, pts[0])].concat(pts, [anchorFor(B, pts[pts.length - 1])]), label: null, key: k, bends: bp };
    }));
  }
  // Where an arrow meets a box, given its nearest bend: straight onto the facing side when the bend is
  // level with the box, otherwise on the line towards the box's centre.
  function anchorFor(R, p) {
    var inX = p.x >= R.x && p.x <= R.x + R.w, inY = p.y >= R.y && p.y <= R.y + R.h;
    if (inX && !inY) return { x: p.x, y: p.y < R.y ? R.y : R.y + R.h };
    if (inY && !inX) return { x: p.x < R.x ? R.x : R.x + R.w, y: p.y };
    return edgePoint(R, p);
  }
  // Where the line from a box's centre towards p leaves the box.
  function edgePoint(R, p) {
    var c = center(R), dx = p.x - c.x, dy = p.y - c.y;
    if (!dx && !dy) return { x: c.x, y: R.y };
    var k = Math.min(dx ? R.w / 2 / Math.abs(dx) : Infinity, dy ? R.h / 2 / Math.abs(dy) : Infinity);
    return { x: c.x + dx * k, y: c.y + dy * k };
  }
  // A plain orthogonal route between two boxes: straight where they overlap, otherwise one elbow.
  function autoRoute(A, B) {
    var a = center(A), b = center(B);
    var gapY = b.y > a.y ? B.y - (A.y + A.h) : A.y - (B.y + B.h), gapX = b.x > a.x ? B.x - (A.x + A.w) : A.x - (B.x + B.w);
    if (gapY <= 0 && gapX <= 0) return [edgePoint(A, b), edgePoint(B, a)];
    if (gapY >= gapX) {
      var sy = b.y > a.y ? A.y + A.h : A.y, ey = b.y > a.y ? B.y : B.y + B.h;
      var lo = Math.max(A.x, B.x), hi = Math.min(A.x + A.w, B.x + B.w);
      if (hi - lo > 12) return [{ x: (lo + hi) / 2, y: sy }, { x: (lo + hi) / 2, y: ey }];
      var my = (sy + ey) / 2;
      return [{ x: a.x, y: sy }, { x: a.x, y: my }, { x: b.x, y: my }, { x: b.x, y: ey }];
    }
    var sx = b.x > a.x ? A.x + A.w : A.x, ex = b.x > a.x ? B.x : B.x + B.w;
    var y0 = Math.max(A.y, B.y), y1 = Math.min(A.y + A.h, B.y + B.h);
    if (y1 - y0 > 12) return [{ x: sx, y: (y0 + y1) / 2 }, { x: ex, y: (y0 + y1) / 2 }];
    var mx = (sx + ex) / 2;
    return [{ x: sx, y: a.y }, { x: mx, y: a.y }, { x: mx, y: b.y }, { x: ex, y: b.y }];
  }

  // ------------------------------------------------------------------ edit mode

  // savedJSON: the latest saved edits, kept current while editing too. editBase: the edits when Edit was pressed.
  var editing = false, savedJSON = JSON.stringify(edits), editBase = savedJSON, undoStack = [], redoStack = [];
  var drag = null, dragEndedAt = 0, hoverEdgeKey = null, selEdge = null, edgeHits = [], textBefore = null, textArmed = false;
  var nudgeBefore = null, nudgeTimer = null;
  var editBtn = document.getElementById("edit"), editBar = document.getElementById("edit-bar"), editNote = document.getElementById("ed-note");
  var HINT = keyLabel("Add from the row below. Drag boxes, handles and arrows; ⌫ deletes the selection.");
  var LOCAL_KEY = STORE_ID + "-edits";
  // save(data) writes the whole layout; latest() reads what is saved now, which may be newer than this page's copy.
  var store = { kind: "none", loaded: false, canWrite: null, save: null, latest: null, note: "" };

  // Saved edits arriving: from the shared store (live, also other people's saves), this browser, or its other tabs.
  function incoming(data) {
    var clean = EDITS.clean(data, EDIT_RULES);
    savedJSON = JSON.stringify(clean);
    if (editing) return;
    edits = clean;
    applyEdits();
    if (ready) renderPanel();
  }

  // Where saved edits come from: inside a Claude artifact its shared database; served by serve.py the map
  // folder's edits.json; anywhere else this browser's storage. Edits built into the page (edits.json at build
  // time) are the start when nothing is saved yet.
  async function fileStore() {
    if (location.protocol.indexOf("http") !== 0) return null;
    try {
      var r = await fetch("edits.json", { cache: "no-store" });
      return r.ok && r.headers.get("X-ZooSchem-Store") === "file" ? { first: await r.json() } : null;
    } catch (e) { return null; }
  }
  async function initStore() {
    var host = window.claude && window.claude.use ? window.claude : null, db = null, user = null, file = null;
    if (host) {
      try { db = await host.use("db"); user = await host.use("user"); } catch (e) { db = null; }
    } else file = await fileStore();
    if (db) {
      store.kind = "db";
      store.canWrite = (user ? await user.can("data.write") : null) !== false;
      var ref = db.doc("layout/main");
      store.save = function (data) { return ref.set(data); };
      store.latest = function () {
        return ref.get().then(function (snap) { return snap.exists ? snap.data() : null; }, function () { return JSON.parse(savedJSON); });
      };
      var timer = setTimeout(function () {
        if (store.loaded) return;
        store.loaded = true;
        store.note = "The saved layout can't be reached yet; saving now may replace it.";
        updateEditButton();
      }, 10000);
      ref.onSnapshot(function (snap) {
        if (!snap.metadata.fromCache) { clearTimeout(timer); store.note = ""; }
        store.loaded = true;
        incoming(snap.exists ? snap.data() : BUILT_EDITS);
        updateEditButton();
      }, function () {
        clearTimeout(timer);
        store.loaded = true;
        store.canWrite = false;
        updateEditButton();
      });
    } else if (file) {
      store.kind = "file";
      store.canWrite = true;
      store.loaded = true;
      store.note = "Saved to edits.json in the map folder.";
      var fetchSaved = function () { return fetch("edits.json", { cache: "no-store" }).then(function (r) { return r.json(); }); };
      store.save = function (data) {
        return fetch("edits.json", { method: "PUT", headers: { "Content-Type": "application/json", "X-ZooSchem": "1" }, body: JSON.stringify(data) })
          .then(function (r) { if (!r.ok) throw new Error("the server said " + r.status); });
      };
      store.latest = fetchSaved;
      incoming(file.first || BUILT_EDITS);
      // A save made elsewhere (another tab, a /zooschem command) shows when the page is looked at again.
      document.addEventListener("visibilitychange", function () {
        if (!document.hidden) fetchSaved().then(function (d) { if (d && JSON.stringify(EDITS.clean(d, EDIT_RULES)) !== savedJSON) incoming(d); }, function () {});
      });
    } else {
      store.kind = "local";
      store.canWrite = true;
      store.loaded = true;
      store.note = "Saved in this browser only.";
      var read = function () { try { return JSON.parse(localStorage.getItem(LOCAL_KEY) || "null"); } catch (e) { return null; } };
      var raw = read();
      if (raw || BUILT_EDITS) incoming(raw || BUILT_EDITS);
      store.save = function (data) {
        return new Promise(function (resolve, reject) {
          try { localStorage.setItem(LOCAL_KEY, JSON.stringify(data)); resolve(); } catch (e) { reject(e); }
        });
      };
      store.latest = function () { return Promise.resolve(read()); };
      // A save in another tab of this browser shows here too.
      window.addEventListener("storage", function (ev) { if (ev.key === LOCAL_KEY) incoming(read()); });
    }
    updateEditButton();
  }

  function updateEditButton() {
    editBtn.hidden = store.kind === "none" || store.canWrite === false;
    editBtn.disabled = !editing && !(store.loaded && ready);
    editBtn.textContent = editing ? "Save" : "Edit";
    editBtn.classList.toggle("primary", editing);
    editNote.textContent = store.note ? store.note + " " + HINT : HINT;
  }
  function updateEditBar() {
    document.getElementById("ed-undo").disabled = !undoStack.length;
    document.getElementById("ed-redo").disabled = !redoStack.length;
  }

  function pushUndo(before) {
    if (before === JSON.stringify(edits)) return;
    undoStack.push(before);
    if (undoStack.length > 100) undoStack.shift();
    redoStack = [];
    updateEditBar();
  }
  // Runs a change to the edits as one undo step.
  function undoable(change) { var before = JSON.stringify(edits); change(); pushUndo(before); }
  function restoreEdits(json) { edits = JSON.parse(json); applyEdits(); renderPanel(); renderPalette(); updateEditBar(); }
  function undo() { if (undoStack.length) { redoStack.push(JSON.stringify(edits)); restoreEdits(undoStack.pop()); } }
  function redo() { if (redoStack.length) { undoStack.push(JSON.stringify(edits)); restoreEdits(redoStack.pop()); } }

  function enterEdit() {
    if (editing || !store.loaded || store.canWrite === false) return;
    editing = true;
    editBase = JSON.stringify(edits);
    undoStack = []; redoStack = [];
    document.body.classList.add("editing");
    editBar.hidden = false;
    updateEditButton(); updateEditBar(); renderPanel(); renderPalette(); schedule();
  }
  function exitEdit() {
    editing = false;
    settingsOpen = false;
    drag = null; selEdge = null; hoverEdgeKey = null; placing = null;
    renderPalette();
    document.body.classList.remove("editing");
    editBar.hidden = true;
    canvas.style.cursor = "";
    if (JSON.stringify(edits) !== savedJSON) { edits = JSON.parse(savedJSON); applyEdits(); }
    updateEditButton(); renderPanel(); schedule();
  }
  // Save puts this page's changes since Edit on top of what is saved now, so a save made meanwhile in another
  // tab or on another device stays. Where both changed the same thing, this page's change wins.
  async function saveEdits() {
    var body = JSON.stringify(edits);
    if (body === editBase) return exitEdit();
    editBtn.disabled = true;
    editBtn.textContent = "Saving…";
    try {
      var latest = EDITS.clean(await store.latest(), EDIT_RULES);
      var merged = JSON.stringify(EDITS.clean(EDITS.merge(JSON.parse(editBase), JSON.parse(body), latest), EDIT_RULES));
      var data = JSON.parse(merged);
      data.savedAt = new Date().toISOString();
      await store.save(data);
      savedJSON = merged;
      exitEdit();
    } catch (e) {
      editBtn.disabled = false;
      editBtn.textContent = "Save";
      editNote.textContent = "Couldn't save (" + (e && (e.code || e.message) || "unknown error") + "). Your edits are still here.";
    }
  }
  // The diagram in view: the deepest box around the centre of the screen whose inside can be edited.
  function diagramInView() {
    for (var n = focus || MODEL; n; n = n.parent) if (n.L[lens] && n.L[lens].content && !n.seq) return n;
    return MODEL;
  }
  function dropKeys(map, prefix) { Object.keys(map).forEach(function (k) { if (k.indexOf(prefix) === 0) delete map[k]; }); }
  function resetDiagram() {
    var c = diagramInView();
    undoable(function () {
      kids(c, lens).forEach(function (k) { delete edits.boxes[lens][k.id]; });
      dropKeys(edits.bends[lens], c.id + "#");
      dropKeys(edits.labels[lens], c.id + "#");
    });
    applyEdits();
    renderPanel();
  }
  // Puts one thing back to its automatic layout: a box's place and size ("boxes"), an arrow's bends or its note's place.
  function dropEdit(part, key) {
    undoable(function () { delete edits[part][lens][key]; });
    applyEdits();
    renderPanel();
  }

  // ------------------------------------------------------------------ adding and deleting
  // The bar offers what fits inside the diagram in view and inside the selected box. A kind is placed where
  // you click: inside the deepest box there that takes it. An arrow joins two boxes of the same diagram.

  var addEl = document.getElementById("ed-add"), placing = null;
  // The diagram in view, then the selected box's own diagram (to add next to it) and the selected box itself.
  function addGroups() {
    var g = [], dv = diagramInView();
    [dv, selected && selected.parent, selected].forEach(function (n) {
      if (n && g.indexOf(n) < 0 && !n._gone && (n === dv || onScreen(n)) && paletteFor(n, lens).length) g.push(n);
    });
    return g;
  }
  function renderPalette() {
    if (!editing) { addEl.innerHTML = ""; return; }
    var html = addGroups().map(function (into) {
      return '<span class="ed-group"><span class="ed-where" title="' + esc(into.kind === "world" ? "Add to the context" : "Add to " + into.title) + '">' +
        esc(into.kind === "world" ? "Add" : "Add to " + into.title) + "</span>" + addPaletteFor(into, lens).map(function (e) {
          var on = !!placing && placing.kind === e[0] && placing.into === into;
          return '<button type="button" data-add="' + e[0] + '" data-into="' + esc(into.id) + '" aria-pressed="' + on + '">' + esc(e[1]) + "</button>";
        }).join("") + "</span>";
    }).join("");
    html += '<span class="ed-group"><button type="button" data-add="arrow" aria-pressed="' + !!(placing && placing.kind === "arrow") +
      '" title="Click a box, then the box it points to">Arrow</button></span>';
    addEl.innerHTML = html;
  }
  function startPlacing(kind, into) {
    if (placing && placing.kind === kind && placing.into === into) return stopPlacing();
    placing = { kind: kind, into: into || null, from: null, mouse: null };
    selEdge = null;
    hoverEdgeKey = null;
    editNote.textContent = kind === "arrow" ? "Click the box the arrow starts at. Esc stops." :
      "Click where the new " + addLabel(kind, into, lens).toLowerCase() + " goes. Esc stops.";
    canvas.style.cursor = "crosshair";
    renderPalette();
    renderPanel();
    schedule();
  }
  function stopPlacing() {
    if (!placing) return;
    placing = null;
    updateEditButton();
    canvas.style.cursor = "";
    renderPalette();
    schedule();
  }
  function uid() { return Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36); }
  function placeAt(p) {
    dragEndedAt = Date.now();
    var kind = placing.kind, h = hitAt(p.x, p.y, true), into = null;
    if (kind === "arrow") return arrowAt(h ? h.n : null);
    for (var n = h ? h.n : MODEL; n && !into; n = n.parent) if (accepts(n, kind, lens)) into = n;
    if (!into) into = placing.into;
    if (!into || !accepts(into, kind, lens) || !into.L[lens]) return;
    var b = into.L[lens];
    createNode(kind, into, b.content && b.csc ? toContent(into, p.x, p.y) : null);
  }
  function createNode(kind, into, pt) {
    var id = "u-" + kind + "-" + uid();
    var d = { kind: kind, parent: into.id, title: kind === "start" && into.kind === "component" ? "New trigger" : NEW_TITLE[kind] || "", text: "" };
    if (TYPE_LABELED[kind]) d.sub = KIND_LABEL[kind];
    if (kind === "ref") d.target = defaultTarget(into);
    stopPlacing();
    undoable(function () {
      edits.nodes[id] = d;
      applyEdits();
      // Centred where it was clicked, inside the box, moved to the nearest free spot.
      var n = byId[id], b = n && n.L[lens];
      if (!b || !pt) return;
      setBox(n, freeSpot(into, n, lens, clampInto(areaOf(into, lens), b, pt.x - b.w / 2, pt.y - b.h / 2)));
      applyEdits();
    });
    select(byId[id] || null);
    var field = panel.querySelector('[data-edit="title"]');
    if (field) { field.focus(); field.select(); }
  }
  function arrowAt(n) {
    if (!n || n.kind === "world") return;
    if (!placing.from) {
      placing.from = n;
      editNote.textContent = "Now click the box it points to. Esc stops.";
      return schedule();
    }
    // The two ends are the boxes, one inside each, that sit side by side in the same diagram.
    var pa = pathOf(placing.from), pb = pathOf(n), i = 0;
    while (i < pa.length && i < pb.length && pa[i] === pb[i]) i++;
    if (i >= pa.length || i >= pb.length) {
      editNote.textContent = "An arrow joins two boxes of the same diagram. Click another box, or Esc.";
      return;
    }
    createArrow(pa[i - 1], pa[i], pb[i]);
  }
  function createArrow(owner, a, b) {
    var id = "u-arrow-" + uid(), d = { owner: owner.id, from: a.id, to: b.id, label: "" };
    d.type = owner.kind === "machine" ? "transition" : owner.kind === "flow" || (owner.kind === "component" && lens === "b") ? "flow" : "use";
    // Arrows in the context and the system show in both lenses, like the boxes there.
    if (owner.kind !== "world" && owner.kind !== "system" && !owner.only) d.lens = lens;
    stopPlacing();
    undoable(function () { edits.edges[id] = d; });
    applyEdits();
    selected = null;
    selEdge = { n: owner, key: owner.id + "#" + id };
    renderPanel();
    renderPalette();
  }
  function dropArrowEdits(key) {
    ["bends", "labels"].forEach(function (part) { delete edits[part].s[key]; delete edits[part].b[key]; });
    delete edits.notes[key];
    delete edits.props[key];
  }
  // An added element leaves no trace: its entry, its edits, what was added inside it and the arrows to it.
  function removeAdded(id) {
    Object.keys(edits.nodes).forEach(function (k) { if (edits.nodes[k] && edits.nodes[k].parent === id) removeAdded(k); });
    delete edits.nodes[id];
    ["text", "props", "seq", "changes"].forEach(function (part) { delete edits[part][id]; });
    ["s", "b"].forEach(function (l) {
      delete edits.boxes[l][id];
      dropKeys(edits.bends[l], id + "#");
      dropKeys(edits.labels[l], id + "#");
    });
    ["notes", "props", "removed"].forEach(function (part) { dropKeys(edits[part], id + "#"); });
    Object.keys(edits.edges).forEach(function (k) {
      var d = edits.edges[k];
      if (d.owner === id || d.from === id || d.to === id) { delete edits.edges[k]; dropArrowEdits(d.owner + "#" + k); }
    });
  }
  function deleteNode(n) {
    if (!n || n.kind === "world") return;
    undoable(function () { if (n._added) removeAdded(n.id); else edits.removed[n.id] = true; });
    selected = null;
    selEdge = null;
    applyEdits();
    renderPanel();
    renderPalette();
  }
  function deleteArrow(sel) {
    var key = sel.key, rest = key.slice(sel.n.id.length + 1);
    undoable(function () {
      if (edits.edges[rest]) delete edits.edges[rest]; else edits.removed[key] = true;
      dropArrowEdits(key);
    });
    selEdge = null;
    hoverEdgeKey = null;
    applyEdits();
    renderPanel();
  }

  // Property edits from the card. Colors only repaint; the rest can change sizes, so the layout follows.
  function setProp(n, field, v) {
    var p = edits.props[n.id] || {}, o = n._orig, same;
    if (field === "attrs") same = JSON.stringify(v) === JSON.stringify(o.attrs || []);
    else if (COLOR_FIELDS[field]) same = v == null;
    else if (field === "code") same = v === (o.code || "");
    else same = v === (o[field] == null ? "" : o[field]);
    if (same || v == null) delete p[field]; else p[field] = v;
    if (field === "kind" && v === "ref" && !(n.target && byId[n.target])) p.target = defaultTarget(n);
    // A label that names the kind follows the kind.
    if (field === "kind" && n.sub && n.sub === KIND_LABEL[n.kind] && TYPE_LABELED[v]) {
      if (KIND_LABEL[v] === (o.sub == null ? "" : o.sub)) delete p.sub; else p.sub = KIND_LABEL[v];
    }
    if (Object.keys(p).length) edits.props[n.id] = p; else delete edits.props[n.id];
    if (COLOR_FIELDS[field]) schedule(); else applyEdits();
  }
  function clearColors(n) {
    var p = edits.props[n.id];
    if (!p) return;
    undoable(function () {
      Object.keys(COLOR_FIELDS).forEach(function (f) { delete p[f]; });
      if (!Object.keys(p).length) delete edits.props[n.id];
    });
    renderPanel();
    schedule();
  }
  function setEdgeProp(field, v) {
    var key = selEdge.key, r = routeByKey(selEdge.n, key), p = edits.props[key] || {};
    if (v == null || (field === "type" && r && v === r.e.type)) delete p[field]; else p[field] = v;
    if (Object.keys(p).length) edits.props[key] = p; else delete edits.props[key];
    schedule();
  }
  function clearEdgeColor() {
    undoable(function () { setEdgeProp("color", null); });
    renderPanel();
  }
  function setSeq(n, spec) {
    if (JSON.stringify(spec) === JSON.stringify(specFromSeq(n._orig.seq))) delete edits.seq[n.id]; else edits.seq[n.id] = spec;
    applyEdits();
  }
  function editCalls(el) {
    var n = selected, spec = seqSpecOf(n), focusRow = -1;
    if (el.hasAttribute("data-call-add")) {
      var prev = spec.msgs.filter(function (m) { return m.ref === undefined; }).pop();
      spec.msgs.push({ from: prev ? prev.from : "", to: "", label: "" });
      focusRow = spec.msgs.length - 1;
    } else if (el.hasAttribute("data-ref-add")) {
      var tg = defaultTarget(n);
      if (!tg) return;
      spec.msgs.push({ ref: tg });
    } else if (el.hasAttribute("data-call-del")) spec.msgs.splice(+el.dataset.callDel, 1);
    else {
      var i = +el.dataset.callMove, j = i + (+el.dataset.dir);
      if (j < 0 || j >= spec.msgs.length) return;
      var tmp = spec.msgs[i]; spec.msgs[i] = spec.msgs[j]; spec.msgs[j] = tmp;
    }
    undoable(function () { setSeq(n, spec); });
    renderPanel();
    if (focusRow >= 0) {
      var f = panel.querySelector('[data-call="' + focusRow + '"] [data-f="' + (spec.msgs[focusRow].from ? "to" : "from") + '"]');
      if (f) f.focus();
    }
  }

  // ------------------------------------------------------------------ edit gestures

  var DIRS = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
  var CURSOR = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", ne: "nesw-resize", sw: "nesw-resize", nw: "nwse-resize", se: "nwse-resize" };
  function local(ev) { var r = canvas.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; }
  function screenRect(n) { var b = n.L[lens]; return { x: b.wx * t.k + t.x, y: b.wy * t.k + t.y, w: b.ww * t.k, h: b.wh * t.k }; }
  function handlesOf(r) {
    return DIRS.map(function (d) {
      return { d: d, x: r.x + (/w/.test(d) ? 0 : /e/.test(d) ? r.w : r.w / 2), y: r.y + (/n/.test(d) ? 0 : /s/.test(d) ? r.h : r.h / 2) };
    });
  }
  function resizable(n) { return !!n && n.kind !== "world" && n.kind !== "init" && n.kind !== "end"; }
  function onScreen(n) { return !!n && !n._gone && inLens(n, lens) && !!n.L[lens] && n.L[lens].wx !== undefined; }
  function nearSegment(sp, px, py, tol) {
    for (var i = 0; i + 1 < sp.length; i++) {
      var a = sp[i], b = sp[i + 1], dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
      var u = len ? clamp(((px - a.x) * dx + (py - a.y) * dy) / len, 0, 1) : 0;
      if (Math.hypot(px - (a.x + u * dx), py - (a.y + u * dy)) <= tol) return i;
    }
    return -1;
  }

  // What a press at this point would grab: a handle of the selected box, a bend, an arrow, or a box.
  function editTargetAt(px, py) {
    var i, j;
    if (resizable(selected) && onScreen(selected)) {
      var r = screenRect(selected);
      if (r.w >= 12 && r.h >= 8) {
        var hs = handlesOf(r);
        for (i = 0; i < hs.length; i++) if (Math.abs(px - hs[i].x) <= 6 && Math.abs(py - hs[i].y) <= 6) return { kind: "resize", node: selected, dir: hs[i].d };
      }
    }
    // A note is drawn over the arrow and its joints, so a press inside it takes the note.
    for (j = edgeHits.length - 1; j >= 0; j--) {
      var nr = edgeHits[j].note;
      if (nr && px >= nr.x && px <= nr.x + nr.w && py >= nr.y && py <= nr.y + nr.h) {
        return { kind: "note", edge: edgeHits[j], grab: { x: px - (nr.x + nr.w / 2), y: py - (nr.y + nr.h / 2) } };
      }
    }
    for (j = edgeHits.length - 1; j >= 0; j--) {
      var eh = edgeHits[j];
      if (!eh.bends || !(eh.key === hoverEdgeKey || (selEdge && selEdge.key === eh.key))) continue;
      for (i = 1; i < eh.sp.length - 1; i++) {
        if (isCorner(eh.sp, i, JOIN) && Math.hypot(px - eh.sp[i].x, py - eh.sp[i].y) <= 7) return { kind: "bend", edge: eh, index: i - 1 };
      }
    }
    for (j = edgeHits.length - 1; j >= 0; j--) {
      var mids = edgeHits[j].mids || [];
      for (i = 0; i < mids.length; i++) if (Math.hypot(px - mids[i].x, py - mids[i].y) <= 7) return { kind: "mid", edge: edgeHits[j], seg: mids[i].seg };
    }
    for (j = edgeHits.length - 1; j >= 0; j--) {
      var seg = nearSegment(edgeHits[j].sp, px, py, 5);
      if (seg >= 0) return { kind: "edge", edge: edgeHits[j], seg: seg };
    }
    // A box is grabbed only near its border (Map settings: grab), or anywhere when it is small. Further inside,
    // a press moves the map, so a box that fills the screen never stands in the way.
    var h = hitAt(px, py, true), g = settingOf("grab");
    for (var n = h && h.n; n && n.parent; n = n.parent) {
      if (!onScreen(n)) continue;
      var r = screenRect(n);
      if (r.w < 3 * g || r.h < 3 * g || px - r.x < g || r.x + r.w - px < g || py - r.y < g || r.y + r.h - py < g) return { kind: "move", node: n };
    }
    return null;
  }

  function toContent(n, px, py) {
    var b = n.L[lens], f = b.csc * t.k;
    return { x: (px - (b.cx * t.k + t.x)) / f, y: (py - (b.cy * t.k + t.y)) / f };
  }
  function setBox(n, patch) {
    var all = edits.boxes[lens], o = all[n.id] || {};
    Object.keys(patch).forEach(function (k) { if (patch[k] == null) delete o[k]; else o[k] = Math.round(patch[k] * 100) / 100; });
    if (Object.keys(o).length) all[n.id] = o; else delete all[n.id];
  }
  function moveBy(d, dx, dy) { setBox(d.node, clampInto(d.area, d.node.L[lens], d.start.x + dx, d.start.y + dy)); }
  // Resizing keeps a box's children where they are on screen and inside the box, and the box inside its parent.
  function resizeBy(d, dx, dy) {
    var n = d.node, dir = d.dir, s0 = d.start, a = d.area, k = d.kids;
    var w = s0.w + (/e/.test(dir) ? dx : /w/.test(dir) ? -dx : 0), h = s0.h + (/s/.test(dir) ? dy : /n/.test(dir) ? -dy : 0);
    var minW = STEP[n.kind] && !n.seq ? (n.kind === "decision" ? 90 : 50) : 100, maxW = Infinity, maxH = Infinity;
    if (k && /e/.test(dir)) minW = Math.max(minW, k.x1 + S.pad);
    if (k && /w/.test(dir)) minW = Math.max(minW, s0.w - (k.x0 - S.pad));
    if (a && /e/.test(dir)) maxW = a.x1 - s0.x;
    if (a && /w/.test(dir)) maxW = s0.x + s0.w - a.x0;
    w = clamp(w, minW, Math.max(minW, maxW));
    var minH = needHeight(n, w);
    if (k && /s/.test(dir)) minH = Math.max(minH, k.y1 + S.pad);
    if (k && /n/.test(dir)) minH = Math.max(minH, s0.h - (k.y0 - headerOf(n, w) - 2));
    if (a && /s/.test(dir)) maxH = a.y1 - s0.y;
    if (a && /n/.test(dir)) maxH = s0.y + s0.h - a.y0;
    h = clamp(h, minH, Math.max(minH, maxH));
    var x = /w/.test(dir) ? s0.x + s0.w - w : s0.x, y = /n/.test(dir) ? s0.y + s0.h - h : s0.y;
    var patch = { x: x, y: y, w: w, h: h };
    if (k) { patch.ox = s0.ox + (s0.x - x); patch.oy = s0.oy + (s0.y - y); }
    setBox(n, patch);
  }
  // Arrow geometry while editing. SNAP is how close, in screen pixels, a dragged run or bend has to come
  // to its neighbours' line to jump onto it; JOIN is under a pixel: points closer or straighter than that are one.
  var SNAP = 8, JOIN = 0.75;
  function routeByKey(n, key) { return routesOf(n).filter(function (x) { return x.key === key; })[0]; }
  function screenUnit(n) { return n.L[lens].csc * t.k; }
  function collinear(p, q, s, eps) {
    if (Math.abs(p.x - q.x) < eps && Math.abs(q.x - s.x) < eps) return true;
    if (Math.abs(p.y - q.y) < eps && Math.abs(q.y - s.y) < eps) return true;
    var len = Math.hypot(s.x - p.x, s.y - p.y);
    return len > 0 && Math.abs((q.x - p.x) * (s.y - p.y) - (q.y - p.y) * (s.x - p.x)) / len < eps &&
      (q.x - p.x) * (s.x - q.x) + (q.y - p.y) * (s.y - q.y) >= 0;
  }
  // A joint worth a handle: where the arrow really turns.
  function isCorner(pts, i, eps) {
    var a = pts[i - 1], b = pts[i], c = pts[i + 1];
    return Math.hypot(b.x - a.x, b.y - a.y) >= eps && Math.hypot(c.x - b.x, c.y - b.y) >= eps && !collinear(a, b, c, eps);
  }
  // The straight line an arrow's segment lies on: the points lo..hi share x (axis "x") or y (axis "y").
  function runAt(pts, seg, eps) {
    var a = pts[seg], b = pts[seg + 1], axis = Math.abs(a.x - b.x) < eps ? "x" : Math.abs(a.y - b.y) < eps ? "y" : null;
    if (!axis) return null;
    var v = a[axis], lo = seg, hi = seg + 1;
    while (lo > 0 && Math.abs(pts[lo - 1][axis] - v) < eps) lo--;
    while (hi < pts.length - 1 && Math.abs(pts[hi + 1][axis] - v) < eps) hi++;
    return { axis: axis, lo: lo, hi: hi };
  }
  // The middle of each straight run long enough to grab, on screen: where a new corner can be pulled out.
  function midHandles(sp) {
    var out = [];
    for (var s = 0; s < sp.length - 1; s++) {
      var run = runAt(sp, s, JOIN);
      if (!run) continue;
      var a = sp[run.lo], b = sp[run.hi];
      if (Math.hypot(b.x - a.x, b.y - a.y) >= 28) out.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, seg: run.lo });
      s = run.hi - 1;
    }
    return out;
  }
  // Grabbing an arrow turns its corners into bends. A straight run then slides sideways as a whole (a straight
  // arrow without bends gets one to slide by), and the dot in its middle becomes a new bend dragged freely; a
  // slanted segment gets a new bend where it was grabbed.
  function startBend(tg) {
    var n = tg.edge.n, pts = routeByKey(n, tg.edge.key).pts, c = n.L[lens].content;
    var bends = pts.slice(1, -1).map(function (p) { return [p.x, p.y]; });
    var run = runAt(pts, tg.seg, JOIN / screenUnit(n));
    // A run that ends on a box gets a short fixed lead there (about 20 px), so the arrow keeps leaving the box
    // where it did: a lone bend level with the box would pull the arrow's end along and only slide it.
    if (run && tg.kind === "mid") {
      var a = pts[run.lo], b = pts[run.hi], len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      var ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, lead = Math.min(len / 4, 20 / screenUnit(n)), inner = [];
      if (run.lo === 0) inner.push({ x: a.x + ux * lead, y: a.y + uy * lead });
      inner.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      if (run.hi === pts.length - 1) inner.push({ x: b.x - ux * lead, y: b.y - uy * lead });
      edits.bends[lens][tg.edge.key] = pts.slice(1, run.lo + 1).concat(inner, pts.slice(run.hi, -1)).map(function (p) { return [p.x, p.y]; });
      tg.kind = "bend";
      tg.index = run.lo + (run.lo === 0 ? 1 : 0);
      return;
    }
    if (run) {
      var idx = [], key = run.axis;
      for (var i = Math.max(run.lo, 1); i <= Math.min(run.hi, pts.length - 2); i++) idx.push(i - 1);
      if (!idx.length) {
        var a = pts[tg.seg], b = pts[tg.seg + 1];
        bends.splice(tg.seg, 0, [(a.x + b.x) / 2, (a.y + b.y) / 2]);
        idx = [tg.seg];
      }
      // It snaps to the line of the points just beyond it, or, where it reaches a box, to the box's centre.
      var snaps = [
        run.lo > 0 ? pts[run.lo - 1][key] : center(kidRect(c, tg.edge.e.from))[key],
        run.hi < pts.length - 1 ? pts[run.hi + 1][key] : center(kidRect(c, tg.edge.e.to))[key]
      ];
      edits.bends[lens][tg.edge.key] = bends;
      tg.kind = "run";
      tg.idx = idx;
      tg.axis = key === "x" ? 0 : 1;
      tg.snaps = snaps;
      return;
    }
    bends.splice(tg.seg, 0, [0, 0]);
    edits.bends[lens][tg.edge.key] = bends;
    tg.kind = "bend";
    tg.index = tg.seg;
  }
  function segLengths(pts) {
    var out = [];
    for (var i = 0; i + 1 < pts.length; i++) out.push(Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y));
    return out;
  }
  function pointOnRoute(pts, t, d) {
    var ls = segLengths(pts), total = ls.reduce(function (a, b) { return a + b; }, 0), want = clamp(t, 0, 1) * total;
    for (var i = 0; i < ls.length; i++) {
      if (want <= ls[i] || i === ls.length - 1) {
        var a = pts[i], b = pts[i + 1], l = ls[i] || 1, u = clamp(want / l, 0, 1);
        return { x: a.x + (b.x - a.x) * u - (b.y - a.y) / l * d, y: a.y + (b.y - a.y) * u + (b.x - a.x) / l * d };
      }
      want -= ls[i];
    }
    return pts[0];
  }
  // The place along an arrow nearest to q, and how far q is to its side.
  function placeOnRoute(pts, q) {
    var ls = segLengths(pts), total = ls.reduce(function (a, b) { return a + b; }, 0) || 1, best = null, run = 0;
    for (var i = 0; i < ls.length; i++) {
      var a = pts[i], b = pts[i + 1], l = ls[i];
      var u = l ? clamp(((q.x - a.x) * (b.x - a.x) + (q.y - a.y) * (b.y - a.y)) / (l * l), 0, 1) : 0;
      var px = a.x + (b.x - a.x) * u, py = a.y + (b.y - a.y) * u, dist = Math.hypot(q.x - px, q.y - py);
      if (!best || dist < best.dist) best = { dist: dist, t: (run + u * l) / total, d: l ? ((q.x - px) * -(b.y - a.y) + (q.y - py) * (b.x - a.x)) / l : 0 };
      run += l;
    }
    return best;
  }
  // A dragged note follows the pointer along its arrow; it moves only a little aside and snaps back onto the line.
  function noteTo(tg, p) {
    var n = tg.edge.n, u = screenUnit(n), pts = routeByKey(n, tg.edge.key).pts;
    var place = placeOnRoute(pts, toContent(n, p.x - tg.grab.x, p.y - tg.grab.y));
    var d = clamp(place.d, -NOTE_SIDE, NOTE_SIDE);
    if (Math.abs(d) < 4 / u) d = 0;
    edits.labels[lens][tg.edge.key] = { t: Math.round(place.t * 10000) / 10000, d: Math.round(d * 100) / 100 };
    schedule();
  }
  function snapped(v, targets, snap) {
    var best = v, gap = snap;
    targets.forEach(function (s) { if (Math.abs(v - s) < gap) { gap = Math.abs(v - s); best = s; } });
    return best;
  }
  // A dragged bend snaps into line with its neighbours, so straight runs are easy to make.
  function bendTo(tg, p) {
    var n = tg.edge.n, c = n.L[lens].content, arr = edits.bends[lens][tg.edge.key], i = tg.index;
    var q = toContent(n, p.x, p.y), snap = SNAP / screenUnit(n);
    var prev = i > 0 ? { x: arr[i - 1][0], y: arr[i - 1][1] } : center(kidRect(c, tg.edge.e.from));
    var next = i < arr.length - 1 ? { x: arr[i + 1][0], y: arr[i + 1][1] } : center(kidRect(c, tg.edge.e.to));
    q.x = snapped(q.x, [prev.x, next.x], snap);
    q.y = snapped(q.y, [prev.y, next.y], snap);
    arr[i] = [Math.round(q.x * 100) / 100, Math.round(q.y * 100) / 100];
    routeCache = {};
    schedule();
  }
  function runTo(tg, p) {
    var n = tg.edge.n, q = toContent(n, p.x, p.y), arr = edits.bends[lens][tg.edge.key];
    var v = Math.round(snapped(tg.axis ? q.y : q.x, tg.snaps, SNAP / screenUnit(n)) * 100) / 100;
    tg.idx.forEach(function (i) { arr[i][tg.axis] = v; });
    routeCache = {};
    schedule();
  }
  // After an arrow was dragged: joints that sit on top of each other or in a straight line go away.
  // One joint stays if the whole arrow is straight, to keep it where it was put; it shows no handle.
  function simplifyBends(n, key) {
    var arr = edits.bends[lens][key], eps = JOIN / screenUnit(n);
    while (arr && arr.length > 1) {
      routeCache = {};
      var pts = routeByKey(n, key).pts, cut = -1;
      for (var i = 1; i < pts.length - 1 && cut < 0; i++) if (!isCorner(pts, i, eps)) cut = i - 1;
      if (cut < 0) break;
      arr.splice(cut, 1);
    }
    routeCache = {};
  }
  function nudge(n, dxs, dys) {
    if (!nudgeBefore) nudgeBefore = JSON.stringify(edits);
    var b = n.L[lens], pos = n.parent.L[lens].content.pos[n.id], u = b.sc * t.k;
    moveBy({ node: n, start: { x: pos.x, y: pos.y }, area: areaOf(n.parent, lens) }, dxs / u, dys / u);
    refreshNode(n);
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(function () { pushUndo(nudgeBefore); nudgeBefore = null; applyEdits(); }, 600);
  }

  // A dashed frame around a box on screen; the dash stays set for what is drawn next.
  function dashedFrame(r, lw) {
    ctx.globalAlpha = 1;
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = lw;
    ctx.strokeStyle = C.accent;
    ctx.strokeRect(r.x - 3.5, r.y - 3.5, r.w + 7, r.h + 7);
  }
  function drawEditOverlay() {
    var n = selected;
    if (editing && placing && placing.from && onScreen(placing.from)) {
      var fr = screenRect(placing.from);
      dashedFrame(fr, 1.5);
      if (placing.mouse) {
        ctx.beginPath();
        ctx.moveTo(fr.x + fr.w / 2, fr.y + fr.h / 2);
        ctx.lineTo(placing.mouse.x, placing.mouse.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    if (!editing || !n || n.kind === "world" || !onScreen(n)) return;
    var r = screenRect(n);
    if (r.w < 4 || r.x > VW || r.y > VH || r.x + r.w < 0 || r.y + r.h < 0) return;
    dashedFrame(r, 1.2);
    ctx.setLineDash([]);
    if (!resizable(n) || r.w < 12 || r.h < 8) return;
    handlesOf(r).forEach(function (hd) {
      ctx.fillStyle = C.bg;
      ctx.fillRect(hd.x - 4, hd.y - 4, 8, 8);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = C.accent;
      ctx.strokeRect(hd.x - 4, hd.y - 4, 8, 8);
    });
  }

  canvas.addEventListener("mousedown", function (ev) {
    if (!editing || ev.button) return;
    if (placing) { ev.preventDefault(); placeAt(local(ev)); return; }
    var p = local(ev), tg = editTargetAt(p.x, p.y);
    if (!tg) return;
    ev.preventDefault();
    var d = { tg: tg, x0: p.x, y0: p.y, before: JSON.stringify(edits), moved: false };
    if (tg.kind === "move" || tg.kind === "resize") {
      var n = tg.node, b = n.L[lens], pos = n.parent.L[lens].content.pos[n.id];
      d.node = n; d.dir = tg.dir;
      d.start = { x: pos.x, y: pos.y, w: b.w, h: b.h, ox: b.ox, oy: b.oy };
      d.unit = b.sc * t.k;
      d.area = areaOf(n.parent, lens);
      if (b.content) {
        var e = kidsExtent(n, lens);
        d.kids = { x0: b.ox + e.x0 * b.s, y0: b.oy + e.y0 * b.s, x1: b.ox + e.x1 * b.s, y1: b.oy + e.y1 * b.s };
      }
      selEdge = null;
      if (selected !== n) select(n);
      if (tg.kind === "move") canvas.style.cursor = "grabbing";
    } else {
      selEdge = { n: tg.edge.n, key: tg.edge.key };
      if (selected) select(null); else renderPanel();
    }
    drag = d;
  });
  window.addEventListener("mousemove", function (ev) {
    if (!drag) return;
    var p = local(ev), dx = p.x - drag.x0, dy = p.y - drag.y0, tg = drag.tg;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    drag.moved = true;
    if (tg.kind === "move") { moveBy(drag, dx / drag.unit, dy / drag.unit); refreshNode(drag.node); }
    else if (tg.kind === "resize") { resizeBy(drag, dx / drag.unit, dy / drag.unit); refreshNode(drag.node); }
    else if (tg.kind === "note") noteTo(tg, p);
    else {
      if (tg.kind === "edge" || tg.kind === "mid") startBend(tg);
      if (tg.kind === "run") runTo(tg, p); else bendTo(tg, p);
    }
  });
  window.addEventListener("mouseup", function () {
    if (!drag) return;
    var d = drag;
    drag = null;
    if (!d.moved) return;
    dragEndedAt = Date.now();
    if (d.tg.edge && d.tg.kind !== "note") simplifyBends(d.tg.edge.n, d.tg.edge.key);
    pushUndo(d.before);
    applyEdits();
    if (selEdge) renderPanel();
  });
  window.addEventListener("beforeunload", function (ev) {
    if (editing && JSON.stringify(edits) !== editBase) { ev.preventDefault(); ev.returnValue = ""; }
  });

  // The panel's text fields edit the selected box's title and description, live.
  // A field's edits are one undo step from when it is entered until another field is.
  function armField(ev) {
    if (ev.target.closest("[data-edit],[data-note],[data-prop],[data-eprop],[data-f],[data-setting],[data-change]")) { textBefore = JSON.stringify(edits); textArmed = false; }
  }
  function armed() { if (!textArmed && textBefore) { textArmed = true; pushUndo(textBefore); } }
  panel.addEventListener("focusin", armField);
  panel.addEventListener("mousedown", armField);
  panel.addEventListener("change", function (ev) { if (editing && ev.target.type === "color") renderPanel(); });
  panel.addEventListener("input", function (ev) {
    var el = ev.target, n = selected;
    if (!editing) return;
    if (selEdge && el.dataset.eprop) {
      setEdgeProp(el.dataset.eprop, el.value);
      if (el.tagName === "SELECT") renderPanel();
    } else if (selEdge && el.hasAttribute("data-note")) {
      var r = routeByKey(selEdge.n, selEdge.key);
      if (el.value === (r.e.label || "")) delete edits.notes[selEdge.key]; else edits.notes[selEdge.key] = el.value;
      schedule();
    } else if (n && el.dataset.prop) {
      var v = el.value;
      if (el.dataset.prop === "attrs") v = v.split("\n").map(function (a) { return a.trim(); }).filter(Boolean);
      setProp(n, el.dataset.prop, v);
      if (el.tagName === "SELECT") { renderPanel(); renderPalette(); }
    } else if (n && el.dataset.f) {
      var i = +el.closest("[data-call]").dataset.call, spec = seqSpecOf(n);
      if (el.dataset.f === "ref") spec.msgs[i] = { ref: el.value }; else spec.msgs[i][el.dataset.f] = el.value;
      setSeq(n, spec);
    } else if (n && el.dataset.edit) {
      var field = el.dataset.edit, tx = edits.text[n.id] || {};
      if (el.value === (n._orig[field] || "")) delete tx[field]; else tx[field] = el.value;
      if (Object.keys(tx).length) edits.text[n.id] = tx; else delete edits.text[n.id];
      applyText(n);
      syncRefTitles();
      refreshNode(n);
      collectPending();
    } else if (n && el.hasAttribute("data-change")) {
      if (el.value.trim()) edits.changes[n.id] = el.value; else delete edits.changes[n.id];
      collectPending();
      schedule();
    } else if (settingsOpen && el.dataset.setting) {
      var key = el.dataset.setting, val = RANGE[key] ? EDITS.number(key, +el.value) : el.value;
      if (key === "mouseBack" || key === "mouseForward") {
        var other = key === "mouseBack" ? "mouseForward" : "mouseBack";
        val = +val;
        // One button never does both: taking the other action's button sets that one to none.
        if (val && settingOf(other) === val) { setSetting(other, 0); panel.querySelector('[data-setting="' + other + '"]').value = "0"; }
      }
      setSetting(key, val);
      if (RANGE[key]) document.getElementById(key + "-out").textContent = val + UNIT[key];
    } else return;
    armed();
  });

  editBtn.addEventListener("click", function () { if (editing) saveEdits(); else enterEdit(); });
  document.getElementById("ed-undo").addEventListener("click", undo);
  document.getElementById("ed-redo").addEventListener("click", redo);
  document.getElementById("ed-reset").addEventListener("click", resetDiagram);
  document.getElementById("ed-cancel").addEventListener("click", exitEdit);
  document.getElementById("ed-settings").addEventListener("click", function () {
    selected = null; selEdge = null; settingsOpen = !settingsOpen;
    renderPanel(); schedule();
  });

  // ------------------------------------------------------------------ input on the canvas

  canvas.addEventListener("click", function (ev) {
    var p = local(ev);
    if (editing) {
      if (Date.now() - dragEndedAt < 300) return;
      var tg = editTargetAt(p.x, p.y);
      if (tg && tg.edge) { selEdge = { n: tg.edge.n, key: tg.edge.key }; selected = null; renderPanel(); schedule(); return; }
      selEdge = null;
      if (tg && tg.kind === "resize") return;
      return select(tg && tg.kind === "move" ? tg.node : null);
    }
    if (Date.now() - lastJumpAt < 450) return;
    var h = hitAt(p.x, p.y);
    if (h && h.link) jump(h.link);
    else if (h && h.n.kind === "ref") jump(byId[h.n.target]);
    else select(h ? h.n : null);
  });
  canvas.addEventListener("dblclick", function (ev) {
    var p = local(ev);
    if (editing) {
      var tg = editTargetAt(p.x, p.y);
      if (!tg) return;
      if (tg.kind === "move") {
        select(tg.node);
        var field = panel.querySelector("[data-edit]");
        if (field) { field.focus(); field.select(); }
      } else if (tg.kind === "note") dropEdit("labels", tg.edge.key);
      else if (tg.kind === "edge" || tg.kind === "mid") dropEdit("bends", tg.edge.key);
      else if (tg.kind === "bend") {
        undoable(function () {
          var arr = edits.bends[lens][tg.edge.key];
          arr.splice(tg.index, 1);
          if (!arr.length) delete edits.bends[lens][tg.edge.key];
          else simplifyBends(tg.edge.n, tg.edge.key);
        });
        applyEdits();
        renderPanel();
      }
      return;
    }
    if (Date.now() - lastJumpAt < 700) return;
    var h = hitAt(p.x, p.y);
    if (h && (h.link || h.n.kind === "ref")) return;
    if (h) flyTo(h.n); else goUp();
  });
  canvas.addEventListener("mousemove", function (ev) {
    var p = pointer = local(ev);
    if (editing) {
      if (drag) return;
      if (placing) {
        var hp = hitAt(p.x, p.y, true), hn = hp ? hp.n : null;
        placing.mouse = p;
        canvas.style.cursor = "crosshair";
        if (hn !== hovered || hoverEdgeKey || placing.from) { hovered = hn; hoverEdgeKey = null; hoverKey = null; schedule(); }
        return;
      }
      var tg = editTargetAt(p.x, p.y);
      var run = tg && tg.kind === "edge" ? runAt(tg.edge.sp, tg.seg, JOIN) : null;
      canvas.style.cursor = !tg ? "" : tg.kind === "resize" ? CURSOR[tg.dir] : tg.kind === "move" || tg.kind === "bend" || tg.kind === "mid" ? "grab" : tg.kind === "note" ? "move" :
        run ? (run.axis === "x" ? "ew-resize" : "ns-resize") : "crosshair";
      var hk = tg && tg.edge ? tg.edge.key : null, hn = tg && tg.kind === "move" ? tg.node : null;
      if (hk !== hoverEdgeKey || hn !== hovered || hoverKey) { hoverEdgeKey = hk; hovered = hn; hoverKey = null; schedule(); }
      return;
    }
    var h = hitAt(p.x, p.y), n = h && !h.link ? h.n : null, key = h && h.link ? h.key : null;
    if (n !== hovered || key !== hoverKey) { hovered = n; hoverKey = key; canvas.style.cursor = h ? "pointer" : ""; schedule(); }
  });
  canvas.addEventListener("mouseleave", function () {
    pointer = null;
    if (hovered || hoverKey || hoverEdgeKey) { hovered = null; hoverKey = null; hoverEdgeKey = null; schedule(); }
  });
  // Pressing on the minimap centres the view there at once, and dragging keeps moving it: the zoom stays as it is,
  // with no flight (a flight to a far place would zoom out and back in). The minimap holds still until the pointer
  // is let go, or it would move under the pointer with every step and the view would run away.
  function miniPan(ev) {
    var r = mini.getBoundingClientRect(), mm = mini._map;
    if (!mm) return;
    var wx = (ev.clientX - r.left - mm.ox) / mm.s, wy = (ev.clientY - r.top - mm.oy) / mm.s;
    go(d3.zoomIdentity.translate(VW / 2 - wx * t.k, VH / 2 - wy * t.k).scale(t.k), true);
  }
  mini.addEventListener("pointerdown", function (ev) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    mini.setPointerCapture(ev.pointerId);
    mini._hold = mini._map;
    miniPan(ev);
  });
  mini.addEventListener("pointermove", function (ev) { if (mini.hasPointerCapture(ev.pointerId)) miniPan(ev); });
  mini.addEventListener("lostpointercapture", function () { mini._hold = null; schedule(); });
  document.addEventListener("keydown", function (ev) {
    if (ev.target.closest && ev.target.closest("input, textarea, select")) return;
    // The browsers' own Back and Forward keys, which many mouse utilities send for the side buttons.
    if ((ev.metaKey && ev.key === "[") || (ev.altKey && ev.key === "ArrowLeft")) { ev.preventDefault(); goBack(); return; }
    if ((ev.metaKey && ev.key === "]") || (ev.altKey && ev.key === "ArrowRight")) { ev.preventDefault(); goForward(); return; }
    var digit = /^(?:Digit|Numpad)([1-9])$/.exec(ev.code);
    if (digit && ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      ev.preventDefault();
      if (!ev.shiftKey) return goMark(+digit[1]);
      var target = markTarget();
      return target ? setMark(+digit[1], target) : note("Point at a box to bookmark it");
    }
    if (ev.key === "Escape" && !marksMenu.hidden) return showMarks(false);
    if (ev.key === "Escape" && !asksMenu.hidden) return showAsks(false);
    if (ev.key === "Escape" && !changesMenu.hidden) return showChanges(false);
    if (editing) {
      var mod = ev.metaKey || ev.ctrlKey, key = ev.key.toLowerCase();
      if (mod && key === "z") { ev.preventDefault(); if (ev.shiftKey) redo(); else undo(); return; }
      if (mod && key === "y") { ev.preventDefault(); redo(); return; }
      if (mod && key === "s") { ev.preventDefault(); saveEdits(); return; }
      if (ev.key === "Escape") { if (placing) stopPlacing(); else { selEdge = null; settingsOpen = false; select(null); } return; }
      if (ev.key === "Backspace" || ev.key === "Delete") {
        ev.preventDefault();
        if (selEdge) deleteArrow(selEdge); else if (selected) deleteNode(selected);
        return;
      }
      if (/^Arrow/.test(ev.key) && selected && selected.kind !== "world" && onScreen(selected)) {
        ev.preventDefault();
        var step = ev.shiftKey ? 10 : 1;
        nudge(selected, ev.key === "ArrowLeft" ? -step : ev.key === "ArrowRight" ? step : 0, ev.key === "ArrowUp" ? -step : ev.key === "ArrowDown" ? step : 0);
        return;
      }
    }
    if (ev.ctrlKey || ev.metaKey) return; // ⌃0, ⌘− or Ctrl+− belong to the browser, not to Fit or zoom
    if (ev.key === "/") { ev.preventDefault(); search.focus(); }
    else if (ev.key === "Escape") { if (helpEl.hidden === false) toggleHelp(false); else if (selected) select(null); else goUp(); }
    else if (ev.key === "Backspace") { ev.preventDefault(); goBack(); }
    else if (ev.key === "0") flyTo(MODEL);
    else if (ev.key === "+" || ev.key === "=") zoomBy(2);
    else if (ev.key === "-") zoomBy(0.5);
    else if (ev.key === "Enter" && selected) flyTo(selected);
  });
  function zoomBy(f) { d3.select(canvas).transition().duration(reduceMotion ? 0 : 250 * settingOf("flight") / FLIGHT).call(zoom.scaleBy, f); }
  document.getElementById("fit").addEventListener("click", function () { flyTo(MODEL); });
  var helpEl = document.getElementById("help"), helpBtn = document.getElementById("help-btn");
  function toggleHelp(open) { helpEl.hidden = !open; helpBtn.setAttribute("aria-expanded", String(open)); }
  helpBtn.addEventListener("click", function () { toggleHelp(helpEl.hidden); });

  // ------------------------------------------------------------------ size and theme

  function sizeCanvas() {
    var r = stage.getBoundingClientRect();
    VW = Math.max(1, r.width); VH = Math.max(1, r.height);
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(VW * dpr); canvas.height = Math.round(VH * dpr);
  }
  function resize() {
    var cx = (VW / 2 - t.x) / t.k, cy = (VH / 2 - t.y) / t.k;
    sizeCanvas();
    if (!ready) return;
    computeLevels();
    buildRuler();
    zoom.extent([[0, 0], [VW, VH]]);
    d3.select(canvas).call(zoom.transform, d3.zoomIdentity.translate(VW / 2 - cx * t.k, VH / 2 - cy * t.k).scale(clamp(t.k, kMin, kMax)));
  }
  new ResizeObserver(function () { resize(); schedule(); }).observe(stage);
  function themeChanged() { readColors(); schedule(); }
  if (window.matchMedia) window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", themeChanged);
  new MutationObserver(themeChanged).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  // ------------------------------------------------------------------ start

  var status = document.getElementById("status");
  function fail(msg) { status.hidden = false; status.textContent = msg; }

  async function start() {
    applySettings();
    document.querySelectorAll(".src-name").forEach(function (el) { el.textContent = SRC_NAME; });
    if (!Object.keys(CODE).length) document.querySelectorAll(".src-only").forEach(function (el) { el.setAttribute("hidden", ""); });
    if (!window.d3 || !window.ELK) return fail("This page is missing its drawing libraries. Build it again with build.py.");
    elk = new window.ELK();
    initStore();
    try {
      await Promise.race([
        Promise.all([document.fonts.load(fnt("title", 16)), document.fonts.load(fnt("body", 12)), document.fonts.load(fnt("mono", 12)), document.fonts.load(fnt("bold", 12))]),
        new Promise(function (r) { setTimeout(r, 2500); })
      ]);
    } catch (e) { /* fall back to system fonts */ }
    try {
      await layoutLens(lens);
    } catch (e) {
      return fail("Laying out the map failed: " + (e && e.message ? e.message : e));
    }
    readColors();
    markLens();
    sizeCanvas();
    computeLevels();
    zoom = d3.zoom()
      .scaleExtent([kMin, kMax])
      .extent([[0, 0], [VW, VH]])
      .clickDistance(4)
      .wheelDelta(function (ev) { return -ev.deltaY * (ev.deltaMode === 1 ? 0.05 : ev.deltaMode ? 1 : 0.0025) * (ev.ctrlKey ? 4 : 1); })
      .filter(function (ev) {
        if (ev.type === "wheel") return true;
        if (ev.button) return false;
        if (editing && ev.type === "mousedown") { if (placing) return false; var p = local(ev); if (editTargetAt(p.x, p.y)) return false; }
        return !ev.ctrlKey;
      })
      .on("zoom", function (ev) { t = ev.transform; schedule(); });
    d3.select(canvas).call(zoom).on("dblclick.zoom", null);
    buildRuler();
    applyRuler();
    ready = true;
    status.hidden = true;
    renderPanel();
    updateEditButton();
    go(viewOf(MODEL), true);
    var other = lens === "s" ? "b" : "s";
    lensReady[other] = layoutLens(other).catch(function (e) { fail("Laying out the map failed: " + (e && e.message ? e.message : e)); });
    var initial = location.hash ? byId[decodeURIComponent(location.hash.slice(1))] : null;
    if (initial) withLens(lensFor(initial), function () { select(initial); setTimeout(function () { flyTo(initial); }, 300); });
    window.zooschem = {
      settings: function () { return { title: settingOf("title"), accent: settingOf("accent"), subtitle: settingOf("subtitle"), reveal: settingOf("reveal"), grab: settingOf("grab"), flight: settingOf("flight"), mouseBack: settingOf("mouseBack"), mouseForward: settingOf("mouseForward") }; },
      editTarget: function (x, y) { var tg = editTargetAt(x, y); return tg ? { kind: tg.kind, node: tg.node && tg.node.id } : null; },
      settingsOpen: function () { return settingsOpen; },
      flyTo: function (id, instant) { flyTo(byId[id], instant); }, setLens: function (l) { withLens(l); }, select: function (id) { select(byId[id]); },
      jump: function (id) { jump(byId[id]); }, back: goBack, marks: function () { return JSON.parse(JSON.stringify(marks)); }, trail: function () { return trail.length; },
      forward: goForward, ahead: function () { return ahead.length; }, usesHistory: function () { return useHistory; }, mouse: function () { return { back: settingOf("mouseBack"), forward: settingOf("mouseForward") }; },
      editing: function () { return editing; }, edits: function () { return JSON.parse(JSON.stringify(edits)); },
      store: function () { return { kind: store.kind, loaded: store.loaded, canWrite: store.canWrite, note: store.note }; },
      rect: function (id) { var n = byId[id]; return onScreen(n) ? screenRect(n) : null; },
      arrows: function () { return edgeHits.map(function (e) { return { key: e.key, sp: e.sp, note: e.note }; }); },
      node: function (id) { var n = byId[id]; return n ? { kind: n.kind, title: n.title, sub: n.sub, gone: !!n._gone, seq: n.seq, parent: n.parent && n.parent.id, L: !!n.L[lens] } : null; },
      selectedId: function () { return selected && selected.id; },
      redraw: function () { draw(); },
      added: function () { return Object.keys(addedById); },
      state: function () { return { lens: lens, k: t.k, kFit: kFit, kMin: kMin, kMax: kMax, focus: focus && focus.id, level: focusLevel, hits: hits.length, levels: levelK[lens].slice(), laidOut: Object.keys(laidOut) }; }
    };
  }
  start();
})();
