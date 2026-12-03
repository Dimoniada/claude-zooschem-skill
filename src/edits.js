// ZooSchem saved edits: what they may hold, and how two saves of them merge. Saved edits come from the shared
// store, so other people's saves too, and are checked field by field before the viewer uses them. Kept apart
// from the viewer so tests/edits.html can check them on their own.
window.ZooSchemEdits = (function () {
  "use strict";

  // Map settings that are numbers: [lowest, highest, step]. The ruler is 0 (automatic) or a width in RULER;
  // mouse buttons go by their usual numbers (3 middle, 4 and 5 the side buttons, 0 none).
  var SETTINGS = { reveal: [8, 30, 1], grab: [6, 40, 1], flight: [0, 6, 0.2] };
  var RULER = [56, 320], MOUSE = [0, 3, 4, 5], HEX = /^#[0-9a-f]{6}$/i;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function str(v, max) { return typeof v === "string" ? v.slice(0, max) : undefined; }
  function obj(v) { return !!v && typeof v === "object"; }
  // A number setting kept to its range and step (rounded on the step so 1.2 stays 1.2, not 1.2000000000000002).
  function number(k, v) { var r = SETTINGS[k]; return clamp(+(Math.round(v / r[2]) * r[2]).toFixed(3), r[0], r[1]); }

  function empty() {
    return { v: 1, settings: {}, boxes: { s: {}, b: {} }, bends: { s: {}, b: {} }, labels: { s: {}, b: {} }, notes: {}, text: {},
             nodes: {}, edges: {}, removed: {}, props: {}, seq: {}, answers: {}, changes: {} };
  }

  // rules: isNode(id) for the model's elements, kinds and edgeKinds (the kinds that may be added), code (the
  // source links by name) and noteSide (how far an arrow's note may move aside).
  function clean(d, rules) {
    var e = empty();
    if (!obj(d)) return e;
    function known(id) { return rules.isNode(id) || own(e.nodes, id); }
    function each(map, fn) { if (obj(map)) Object.keys(map).forEach(function (k) { if (k !== "__proto__") fn(k, map[k]); }); }
    each(d.nodes, function (id, o) {
      if (!/^u-[a-z]+-[a-z0-9]+$/.test(id) || !obj(o) || !own(rules.kinds, o.kind) || typeof o.parent !== "string") return;
      e.nodes[id] = { kind: o.kind, parent: o.parent, title: str(o.title, 200) || "", text: str(o.text, 2000) || "", sub: str(o.sub, 80), target: str(o.target, 200) };
    });
    each(d.edges, function (id, o) {
      if (!/^u-arrow-[a-z0-9]+$/.test(id) || !obj(o) || typeof o.owner !== "string" || typeof o.from !== "string" || typeof o.to !== "string") return;
      e.edges[id] = { owner: o.owner, from: o.from, to: o.to, type: own(rules.edgeKinds, o.type) ? o.type : "flow", lens: o.lens === "s" || o.lens === "b" ? o.lens : undefined, label: str(o.label, 120) || "" };
    });
    each(d.removed, function (k, v) { if (v === true && k.length < 400) e.removed[k] = true; });
    each(d.props, function (k, o) {
      var c = {};
      if (!obj(o) || k.length > 400) return;
      if (own(rules.kinds, o.kind)) c.kind = o.kind;
      if (typeof o.sub === "string") c.sub = o.sub.slice(0, 80);
      if (Array.isArray(o.attrs)) c.attrs = o.attrs.filter(function (a) { return typeof a === "string"; }).slice(0, 30).map(function (a) { return a.slice(0, 120); });
      if (o.code === "" || (typeof o.code === "string" && own(rules.code, o.code))) c.code = o.code;
      if (typeof o.target === "string") c.target = o.target.slice(0, 200);
      ["fill", "stroke", "ink", "color"].forEach(function (f) { if (typeof o[f] === "string" && HEX.test(o[f])) c[f] = o[f]; });
      if (own(rules.edgeKinds, o.type)) c.type = o.type;
      if (Object.keys(c).length) e.props[k] = c;
    });
    each(d.seq, function (id, o) {
      if (!known(id) || !obj(o) || !Array.isArray(o.msgs)) return;
      e.seq[id] = { msgs: o.msgs.slice(0, 40).map(function (m) {
        return m && typeof m.ref === "string" ? { ref: m.ref } : { from: str(m && m.from, 80) || "", to: str(m && m.to, 80) || "", label: str(m && m.label, 120) || "" };
      }) };
    });
    ["s", "b"].forEach(function (l) {
      each(d.boxes && d.boxes[l], function (id, o) {
        var c = {};
        if (!known(id) || !obj(o)) return;
        ["x", "y", "w", "h", "ox", "oy"].forEach(function (k) { if (Number.isFinite(o[k])) c[k] = o[k]; });
        if (Object.keys(c).length) e.boxes[l][id] = c;
      });
      each(d.labels && d.labels[l], function (k, o) {
        if (obj(o) && Number.isFinite(o.t) && Number.isFinite(o.d)) e.labels[l][k] = { t: clamp(o.t, 0, 1), d: clamp(o.d, -rules.noteSide, rules.noteSide) };
      });
      each(d.bends && d.bends[l], function (k, list) {
        var pts = Array.isArray(list) ? list.filter(function (p) { return Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]); }) : [];
        if (pts.length) e.bends[l][k] = pts.map(function (p) { return [p[0], p[1]]; });
      });
    });
    each(d.notes, function (k, v) { if (known(k.split("#")[0]) && typeof v === "string") e.notes[k] = v.slice(0, 120); });
    each(d.text, function (id, tx) {
      var c = {};
      if (!known(id) || !obj(tx)) return;
      if (typeof tx.title === "string") c.title = tx.title.slice(0, 200);
      if (typeof tx.text === "string") c.text = tx.text.slice(0, 2000);
      if (Object.keys(c).length) e.text[id] = c;
    });
    each(d.answers, function (id, v) { if (known(id) && typeof v === "string" && v.trim()) e.answers[id] = v.slice(0, 2000); });
    // A box's "Change for code" note: what /zooschem:set should change in the code there.
    each(d.changes, function (id, v) { if (known(id) && typeof v === "string" && v.trim()) e.changes[id] = v.slice(0, 2000); });
    var s = obj(d.settings) ? d.settings : {};
    ["title", "accent", "subtitle"].forEach(function (k) { if (typeof s[k] === "string") e.settings[k] = s[k].slice(0, 200); });
    Object.keys(SETTINGS).forEach(function (k) { if (Number.isFinite(s[k])) e.settings[k] = number(k, s[k]); });
    if (Number.isFinite(s.ruler)) e.settings.ruler = s.ruler ? clamp(Math.round(s.ruler), RULER[0], RULER[1]) : 0;
    ["mouseBack", "mouseForward"].forEach(function (k) { if (MOUSE.indexOf(s[k]) >= 0) e.settings[k] = s[k]; });
    return e;
  }

  // Three edit sets merged: the changes from base to mine, put on top of latest. Something mine left as it was
  // in base comes from latest; something mine changed or removed is mine. A box's place and size, an arrow's
  // note place, an added element or arrow and a step's lifelines change as a whole; colors, kinds, titles and
  // other properties merge one by one.
  var WHOLE = { boxes: 3, labels: 3, nodes: 2, edges: 2, seq: 2 };
  function plain(v) { return obj(v) && !Array.isArray(v); }
  function canon(v) {
    return JSON.stringify(v, function (k, x) {
      return plain(x) ? Object.keys(x).sort().reduce(function (o, key) { o[key] = x[key]; return o; }, {}) : x;
    });
  }
  function merge(base, mine, latest, path) {
    path = path || [];
    if (canon(base) === canon(mine)) return latest;
    if (WHOLE[path[0]] === path.length || !plain(mine) || !plain(latest)) return mine;
    // Added on both sides since Edit (no base): still merged one by one, so neither side's other properties are lost.
    if (!plain(base)) base = {};
    var out = {};
    Object.keys(Object.assign({}, base, mine, latest)).forEach(function (k) {
      var v = merge(base[k], mine[k], latest[k], path.concat(k));
      if (v !== undefined) out[k] = v;
    });
    return out;
  }

  return { SETTINGS: SETTINGS, RULER: RULER, MOUSE: MOUSE, HEX: HEX, number: number, empty: empty, clean: clean, merge: merge };
})();
