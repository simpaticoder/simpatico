---
title: STree Animator
date: 2026-02-21
description: Module one — animation as an append-only stree of operations. A scene is a residue; an operation is a delta; a path through the stree is a timeline; and the whole thing is scrubbed and branched like a git history.
---

# STree Animator

Animation is where the [always-be-adding](/lab/adding.md) discipline and the
[stree](/test/stree.md) meet without friction. An animator is exactly a
multiverse: at every moment you may **add an operation** — *move here*, *change
color*, *rotate* — and the scene reacts. The scene is not stored. It is the
**residue** of the operations that led to it.

This is the [git app](/lab/git/app.md) with the same skeleton:

| git app | animator |
|---------|----------|
| repository listing (`path -> entry`) | **scene** (`id -> props`) |
| commit (node value = delta + parents) | **operation** (node value = op + timing) |
| `reduce(listing, value) = applyDelta` | `reduce(scene, op) = applyOp` |
| change objects folded into a trail | operations folded into a node |
| a trail is one commit | a trail is one keyframe step |
| operate mode gates writes | operate mode gates edits |
| branches are alternate histories | branches are alternate animations |
| read-only graph navigation | the playhead |

The one thing the animator adds that git does not have is **time**. It is
already in the model: an operation carries a `duration`, so a path through the
stree *is* a timeline, and the playhead is just a position along it. Time is not
special state; it is another field on the operation you add.

See:
[adding](/lab/adding.md),
[stree](/test/stree.md),
[git app](/lab/git/app.md),
[git reducer](/lab/git/reducer.md),
[svg](/lab/svg/svg.md).

______________________________________________________________________
# The operation

Two layers, exactly as in [adding](/lab/adding.md):

- an **operation** is intent: `move`, `rotate`, `scale`, `color`, `create`,
  `delete`, `wait`, `set`;
- an **effect** expands one operation into **measurements** — one per attribute —
  and the **scene** is the reduction of those measurements, later wins.

Relative operations (`move by (dx,dy)`, `rotate by 30`) read the current scene to
resolve themselves, so `effect` takes the scene as well as the operation. It is
still pure: same scene, same operation, same measurements.

The second half of the module is **time**. A path through the stree is an
ordered list of operations, and each carries a duration; concatenating them gives
a **timeline**. The scene at any instant is an interpolation between two
residues: numbers tween, colors tween, everything else holds and then switches.
Entities that appear fade in and entities that disappear fade out, so `create`
and `delete` animate for free. Both halves are one module because both are pure
functions over a scene.

```js
/// @module anim

/** A tombstone, matching combine's DELETE. */
export const DELETE = Symbol.for('DeleteProperty');

/** The default operation duration, in milliseconds. */
export const DURATION = 500;

/** An empty scene: a flat map from entity id to its properties. */
export const emptyScene = () => ({});

/** An operation: a named intent plus its fields. `duration`/`ease` are timing. */
export const op = (type, fields = {}) => ({type, ...fields});

/** A measurement: one observation about one attribute of one entity. */
export const measure = (entity, attr, value) => ({entity, attr, value});

/** Apply one measurement to a scene. Pure; the later measurement wins. */
export const reduce = (scene, m) => {
  if (m.attr === 'deleted') {
    if (!m.value) return scene;
    const {[m.entity]: _gone, ...rest} = scene;
    return rest;
  }
  return {...scene, [m.entity]: {...(scene[m.entity] ?? {}), [m.attr]: m.value}};
};

const prop = (scene, entity, name, fallback) =>
  scene[entity]?.[name] ?? fallback;

/**
 * Expand one operation into the measurements that record it, given the scene it
 * applies to. Pure. Relative operations resolve against `scene`.
 */
export const effect = (operation, scene = {}) => {
  const e = operation.entity;
  switch (operation.type) {
    case 'create': {
      const attrs = {type: operation.shape ?? 'rect', ...(operation.attrs ?? {})};
      return [
        measure(e, 'created', true),
        ...Object.entries(attrs).map(([k, v]) => measure(e, k, v)),
      ];
    }
    case 'move': {
      const from = {x: prop(scene, e, 'x', 0), y: prop(scene, e, 'y', 0)};
      const to = operation.to
        ?? {x: from.x + (operation.dx ?? 0), y: from.y + (operation.dy ?? 0)};
      return [measure(e, 'x', to.x), measure(e, 'y', to.y)];
    }
    case 'rotate': {
      const from = prop(scene, e, 'rotate', 0);
      return [measure(e, 'rotate', operation.to ?? from + (operation.by ?? 0))];
    }
    case 'scale': {
      const from = prop(scene, e, 'scale', 1);
      return [measure(e, 'scale', operation.to ?? from * (operation.by ?? 1))];
    }
    case 'color':
      return [measure(e, 'fill', operation.fill ?? operation.value)];
    case 'set':
      return [measure(e, operation.attr, operation.value)];
    case 'delete':
      return [measure(e, 'deleted', true)];
    case 'wait':
      return []; // time passes with no state change
    default:
      throw new Error(`unknown operation: ${operation.type}`);
  }
};

/** The stree reducer: fold one operation into a scene. Pure. */
export const applyOp = (scene, operation) =>
  effect(operation, scene).reduce(reduce, scene);

/** Human description of one operation, for the UI. */
export const describeOp = (o) => {
  switch (o.type) {
    case 'create': return `create ${o.entity}`;
    case 'move': return o.to
      ? `move ${o.entity} → (${o.to.x},${o.to.y})`
      : `move ${o.entity} by (${o.dx ?? 0},${o.dy ?? 0})`;
    case 'rotate': return `rotate ${o.entity} ${o.by ?? o.to}°`;
    case 'scale': return `scale ${o.entity} ${o.by ?? o.to}×`;
    case 'color': return `color ${o.entity} ${o.fill}`;
    case 'set': return `set ${o.entity}.${o.attr} = ${o.value}`;
    case 'delete': return `delete ${o.entity}`;
    case 'wait': return `wait ${o.duration}ms`;
    default: return o.type;
  }
};

// ---------------------------------------------------------------------------
// time
// ---------------------------------------------------------------------------

const lerp = (a, b, t) => a + (b - a) * t;

const parseHex = (hex) => {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
};

const isHex = (v) => typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v);

const lerpColor = (a, b, t) => {
  const ca = parseHex(a), cb = parseHex(b);
  const to = (x) => Math.round(x).toString(16).padStart(2, '0');
  return `#${to(lerp(ca[0], cb[0], t))}${to(lerp(ca[1], cb[1], t))}${to(lerp(ca[2], cb[2], t))}`;
};

/** Interpolate a single attribute: numbers and colors tween, the rest switch. */
export const interpolateValue = (a, b, t) => {
  if (a === undefined) return b; // an attribute that was not set simply appears
  if (b === undefined) return a;
  if (typeof a === 'number' && typeof b === 'number') return lerp(a, b, t);
  if (isHex(a) && isHex(b)) return lerpColor(a, b, t);
  return t < 1 ? a : b;
};

/** Interpolate a whole scene. Arriving entities fade in, leaving ones fade out. */
export const interpolate = (from, to, t) => {
  const scene = {};
  const ids = new Set([...Object.keys(from), ...Object.keys(to)]);
  for (const id of ids) {
    const a = from[id], b = to[id];
    if (a && !b) {
      scene[id] = {...a, opacity: (a.opacity ?? 1) * (1 - t)};
    } else if (!a && b) {
      scene[id] = {...b, opacity: (b.opacity ?? 1) * t};
    } else {
      const props = {};
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        props[key] = interpolateValue(a[key], b[key], t);
      }
      scene[id] = props;
    }
  }
  return scene;
};

/** Named easing curves. `ease(name, t)` never throws — unknown names are linear. */
export const EASE = {
  linear: (t) => t,
  in: (t) => t * t,
  out: (t) => t * (2 - t),
  inout: (t) => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t),
};

export const ease = (name, t) => (EASE[name] ?? EASE.linear)(t);

const residueOf = (node) => (node.residue !== undefined ? node.residue : node.value);

/**
 * Build the timeline of a node path (root .. node): one segment per operation,
 * with the residues at each end. This is the whole animation.
 */
export const timeline = (path) => {
  const segments = [];
  let start = 0;
  for (let i = 1; i < path.length; i++) {
    const operation = path[i].value;
    const duration = operation.duration ?? DURATION;
    segments.push({
      operation, start, duration,
      from: residueOf(path[i - 1]),
      to: residueOf(path[i]),
    });
    start += duration;
  }
  return {segments, total: start};
};

/** The scene at a moment, interpolated across the timeline. */
export const sceneAt = (tl, time) => {
  if (!tl.segments.length) return {};
  const t = Math.max(0, Math.min(time, tl.total));
  for (const seg of tl.segments) {
    const end = seg.start + seg.duration;
    if (t <= end) {
      const local = seg.duration ? (t - seg.start) / seg.duration : 1;
      return interpolate(seg.from, seg.to, ease(seg.operation.ease, local));
    }
  }
  return tl.segments.at(-1).to;
};
```

______________________________________________________________________
# Time is a path

A path through the stree is an ordered list of operations, and each carries a
duration. Concatenating them gives a **timeline**: one segment per operation,
with the residue before and after as its endpoints. The scene at any instant is
an interpolation between two residues.

Numbers interpolate; colors interpolate; everything else holds and then switches.
Entities that appear fade in, and entities that disappear fade out — so a
`create` and a `delete` animate for free, without any special operation. And a
`wait` operation is simply an operation with an empty effect and a duration: it
adds time without touching the scene, which is how a hold is authored.

Because time lives on the operation, the playhead is not a mode — it is a
position on the path, and scrubbing is just `sceneAt`.

______________________________________________________________________
# Verification: the fold

The core is pure, so it runs here in the browser. An operation effects one
measurement per attribute; the scene is their reduction; and because it is
always-adding, a compensating operation restores a scene without erasing the
operation that moved it.

```js
import {
  op, effect, measure, applyOp, emptyScene, describeOp,
  timeline, sceneAt, interpolateValue, ease,
} from './anim.md?module=anim';

// An operation is intent; its effect is rows. A create is one row per attribute.
assertEquals(
  [
    measure('t', 'created', true),
    measure('t', 'type', 'circle'),
    measure('t', 'x', 10),
    measure('t', 'y', 20),
  ],
  effect(op('create', {entity: 't', shape: 'circle', attrs: {x: 10, y: 20}})),
  'a create effects one row per attribute, plus existence',
);

// A relative move resolves against the scene it is applied to.
const start = effect(op('create', {entity: 't', attrs: {x: 10, y: 20}}))
  .reduce((s, m) => ({...s, [m.entity]: {...(s[m.entity] ?? {}), [m.attr]: m.value}}), {});
assertEquals(
  [measure('t', 'x', 15), measure('t', 'y', 25)],
  effect(op('move', {entity: 't', dx: 5, dy: 5}), start),
  'a relative move reads the current position',
);

// The fold: later measurements win, and the scene is derived, never stored.
const scene = applyOp(applyOp(emptyScene(), op('create', {entity: 't', attrs: {x: 0, y: 0}})),
  op('move', {entity: 't', to: {x: 9, y: 4}}));
assertEquals({t: {created: true, type: 'rect', x: 9, y: 4}}, scene);

// Always-adding: undo is an append, not a delete.
const moved = applyOp(scene, op('move', {entity: 't', to: {x: 100, y: 100}}));
const undone = applyOp(moved, op('move', {entity: 't', to: {x: 9, y: 4}}));
assertEquals(scene, undone, 'a compensating operation restores the scene');
assertEquals({t: {created: true, type: 'rect', x: 100, y: 100}}, moved,
  'and the intermediate scene is still reachable');

// Delete removes the entity from the derived scene.
assertEquals({}, applyOp(scene, op('delete', {entity: 't'})));

// Interpolation: numbers tween, colors tween, discrete attributes switch.
assertEquals(5, interpolateValue(0, 10, 0.5));
assertEquals('#808080', interpolateValue('#000000', '#ffffff', 0.5));
assertEquals('a', interpolateValue('a', 'b', 0.5), 'discrete holds mid-tween');
assertEquals('b', interpolateValue('a', 'b', 1));
assertEquals(0.25, ease('in', 0.5), 'easing is a pure curve');

// A timeline is built from a path; the scene at a time is an interpolation.
const path = [
  {residue: {t: {x: 0}}},
  {value: op('move', {entity: 't', to: {x: 10}, duration: 100}), residue: {t: {x: 10}}},
];
const tl = timeline(path);
assertEquals(100, tl.total);
assertEquals({t: {x: 0}}, sceneAt(tl, 0));
assertEquals({t: {x: 10}}, sceneAt(tl, 100));
assertEquals({t: {x: 5}}, sceneAt(tl, 50));
```

The `wait` operation has no effect but does consume time, which is how a hold is
added without touching the scene.

```js
import {op, effect, timeline, sceneAt, describeOp} from './anim.md?module=anim';

assertEquals([], effect(op('wait', {duration: 250})), 'a wait effects nothing');
assertEquals('wait 250ms', describeOp(op('wait', {duration: 250})));
assertEquals('move t by (3,4)', describeOp(op('move', {entity: 't', dx: 3, dy: 4})));

const path = [
  {residue: {t: {x: 0}}},
  {value: op('move', {entity: 't', to: {x: 10}, duration: 100}), residue: {t: {x: 10}}},
  {value: op('wait', {duration: 200}), residue: {t: {x: 10}}},
];
const tl = timeline(path);
assertEquals(300, tl.total, 'time includes the wait');
assertEquals({t: {x: 10}}, sceneAt(tl, 250), 'the scene holds during the wait');
```

______________________________________________________________________
# The stage

The stage is the git app's operate panel, re-aimed at a scene. Click a shape to
**target** it, then click an operation card to **add** it — one node per click,
branching from whatever node is active. Drag a shape (with operate on) and the
gesture collapses into one `move` on release, exactly the
[two-ended tool](/lab/git/operate.md).

The timeline strip is the path. Click any operation to move the playhead *and*
the branch point: the next operation you add branches from there, so alternate
animations are just alternate branches.

```js
/// @module anim-stage
import { stree } from '/lib/simpatico.js';
import {
  op, applyOp, timeline, sceneAt, describeOp, DURATION,
} from './anim.md?module=anim';

const SVG_NS = 'http://www.w3.org/2000/svg';

const svgEl = (tag, attrs = {}, text) => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
};

const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'value') node.value = value;
    else if (key === 'checked') node.checked = value;
    else if (key === 'disabled') node.disabled = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
    else node.setAttribute(key, value);
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
};

const initialScene = () => ({
  a: {type: 'rect', x: 90, y: 95, w: 72, h: 72, rotate: 0, scale: 1, fill: '#5b8def'},
  b: {type: 'circle', x: 250, y: 95, r: 40, rotate: 0, scale: 1, fill: '#e0709a'},
  c: {type: 'rect', x: 170, y: 220, w: 96, h: 52, rotate: 0, scale: 1, fill: '#4fb286'},
});

export const mountStage = (root, {width = 460, height = 320} = {}) => {
  const tree = stree(initialScene(), applyOp);
  let active = tree.root;       // playhead node / branch point
  let playhead = 0;             // milliseconds into the active path
  let playing = false;
  let raf = 0;
  let drag = null;              // {entity, x, y} live preview
  let selected = 'a';
  let operate = false;

  const sceneLayer = svgEl('g', {});
  const stage = svgEl('svg', {class: 'an-stage', viewBox: `0 0 ${width} ${height}`, tabindex: '0'});
  stage.append(sceneLayer);

  const timelineEl = el('div', {class: 'an-timeline'});
  const statusEl = el('div', {class: 'an-status'});
  const operateToggle = el('input', {type: 'checkbox'});
  const operateLabel = el('label', {class: 'an-operate'},
    operateToggle, ' operate (writes)');
  const playBtn = el('button', {text: '▶ play'});
  const scrubber = el('input', {type: 'range', min: '0', max: '0', value: '0', class: 'an-scrub'});
  const durInput = el('input', {size: '4', value: String(DURATION), title: 'duration (ms)'});

  // --- operation cards -----------------------------------------------------
  const num = (value, size = '3') => el('input', {size, value: String(value)});
  const card = (label, fields, build) => {
    const inputs = fields.map(([name, value, size]) => [name, num(value, size)]);
    const btn = el('button', {class: 'an-card', text: label});
    btn.addEventListener('click', () => {
      if (!operate) { status('enable operate to add operations', false); return; }
      const params = Object.fromEntries(inputs.map(([name, input]) => [name, Number(input.value)]));
      add(build(selected, params));
    });
    return el('span', {class: 'an-card-wrap'}, btn,
      ...inputs.flatMap(([name, input]) => [el('span', {class: 'an-field', text: name}), input]));
  };

  const palette = el('div', {class: 'an-palette'},
    card('move', [['dx', 30], ['dy', 0]], (e, p) => op('move', {entity: e, dx: p.dx, dy: p.dy})),
    card('rotate', [['by', 45]], (e, p) => op('rotate', {entity: e, by: p.by})),
    card('scale', [['by', 1.5]], (e, p) => op('scale', {entity: e, by: p.by})),
    card('color', [['n', 0]], (e, p) => op('color', {entity: e, fill: ['#e0a039', '#9b6dd6', '#2fb6b0'][p.n % 3]})),
    card('wait', [['ms', 300]], (e, p) => op('wait', {duration: p.ms})),
    card('create', [['x', 60], ['y', 60]], (e, p) => op('create', {
      entity: `e${tree.nodes.length}`, shape: 'circle',
      attrs: {x: p.x, y: p.y, r: 28, fill: '#d9a441'},
    })),
    card('delete', [], (e) => op('delete', {entity: e})),
  );

  const toolbar = el('div', {class: 'an-bar'},
    el('b', {text: 'operate'}), operateLabel,
    playBtn, scrubber, el('span', {class: 'an-field', text: 'dur'}), durInput);

  root.append(el('div', {class: 'an'},
    toolbar,
    el('div', {class: 'an-main'},
      el('div', {}, stage, statusEl),
      el('div', {class: 'an-side'},
        el('b', {text: 'add an operation to'}), ' ', el('span', {class: 'an-target', text: 'a'}),
        palette,
        el('b', {text: 'timeline (click to branch here)'}),
        timelineEl))));

  // --- the loop ------------------------------------------------------------
  const path = () => tree.nodePath(active);
  const currentTimeline = () => timeline(path());

  const status = (text, ok = true) => {
    statusEl.textContent = text;
    statusEl.className = 'an-status' + (ok ? '' : ' bad');
  };

  const add = (operation) => {
    operation.duration = operation.duration ?? (Number(durInput.value) || DURATION);
    active = tree.add(operation, active);
    playhead = currentTimeline().total;
    render();
  };

  const drawScene = (scene) => {
    while (sceneLayer.firstChild) sceneLayer.removeChild(sceneLayer.firstChild);
    for (const [id, p] of Object.entries(scene)) {
      const g = svgEl('g', {
        'data-id': id,
        transform: `translate(${p.x ?? 0},${p.y ?? 0}) rotate(${p.rotate ?? 0}) scale(${p.scale ?? 1})`,
        opacity: p.opacity ?? 1,
      });
      let shape;
      if (p.type === 'circle') {
        shape = svgEl('circle', {r: p.r ?? 30, fill: p.fill ?? '#888'});
      } else {
        shape = svgEl('rect', {
          x: -(p.w ?? 60) / 2, y: -(p.h ?? 60) / 2,
          width: p.w ?? 60, height: p.h ?? 60, rx: 6, fill: p.fill ?? '#888',
        });
      }
      if (id === selected) { shape.setAttribute('stroke', '#111'); shape.setAttribute('stroke-width', '2'); }
      g.append(shape);
      if (p.text) g.append(svgEl('text', {y: 5, 'text-anchor': 'middle', 'font-size': 14, fill: '#fff'}, p.text));
      sceneLayer.append(g);
    }
  };

  const drawTimeline = (nodes, tl) => {
    while (timelineEl.firstChild) timelineEl.removeChild(timelineEl.firstChild);
    nodes.slice(1).forEach((node, i) => {
      const seg = tl.segments[i];
      const chip = el('span', {
        class: 'an-chip' + (node === active ? ' active' : ''),
        style: `flex-grow:${Math.max(1, seg.duration)}`,
        title: describeOp(node.value),
        text: describeOp(node.value),
      });
      chip.addEventListener('click', () => { active = node; playhead = seg.start + seg.duration; render(); });
      timelineEl.append(chip);
    });
    if (nodes.length <= 1) timelineEl.append(el('span', {class: 'an-empty', text: '(add an operation)'}));
    scrubber.max = String(tl.total);
    scrubber.value = String(Math.min(playhead, tl.total));
  };

  const render = () => {
    const nodes = path();
    const tl = currentTimeline();
    const scene = sceneAt(tl, playhead);
    if (drag && scene[drag.entity]) {
      scene[drag.entity] = {...scene[drag.entity], x: drag.x, y: drag.y};
    }
    drawScene(scene);
    drawTimeline(nodes, tl);
    root.querySelector('.an-target').textContent = selected;
    palette.querySelectorAll('button').forEach((b) => { b.disabled = !operate; });
    status(`${tree.nodes.length} nodes · ${tree.branches.length} branch(es) · ${Math.round(playhead)}/${tl.total}ms`);
  };

  // --- scrubbing and playing ----------------------------------------------
  const stop = () => { playing = false; cancelAnimationFrame(raf); playBtn.textContent = '▶ play'; };
  const play = () => {
    if (playing) { stop(); return; }
    const tl = currentTimeline();
    if (!tl.total) return;
    if (playhead >= tl.total) playhead = 0;
    playing = true;
    playBtn.textContent = '⏸ pause';
    const t0 = performance.now() - playhead;
    const step = (now) => {
      const current = currentTimeline();
      playhead = now - t0;
      if (playhead >= current.total) { playhead = current.total; render(); stop(); return; }
      render();
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  };
  playBtn.addEventListener('click', play);
  scrubber.addEventListener('input', () => {
    stop();
    playhead = Number(scrubber.value);
    render();
  });

  // --- targeting and the drag gesture -------------------------------------
  const pointOf = (event) => {
    const pt = stage.createSVGPoint();
    pt.x = event.clientX; pt.y = event.clientY;
    return pt.matrixTransform(stage.getScreenCTM().inverse());
  };

  stage.addEventListener('pointerdown', (event) => {
    const group = event.target.closest('[data-id]');
    if (!group) return;
    selected = group.dataset.id;
    if (operate) {
      const p = pointOf(event);
      drag = {entity: selected, x: p.x, y: p.y};
      stage.setPointerCapture(event.pointerId);
    }
    render();
  });
  stage.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const p = pointOf(event);
    drag.x = p.x; drag.y = p.y;
    render();
  });
  stage.addEventListener('pointerup', () => {
    if (!drag) return;
    const {entity, x, y} = drag;
    drag = null;
    add(op('move', {entity, to: {x: Math.round(x), y: Math.round(y)}}));
  });

  operateToggle.addEventListener('change', () => {
    operate = operateToggle.checked;
    if (!operate) { drag = null; stop(); }
    render();
  });

  render();
  return {tree, state: () => ({active, playhead, selected, operate})};
};
```

______________________________________________________________________
# Try it

Click a shape to target it. Turn on **operate (writes)**, then click operation
cards (or drag a shape) to add nodes. The strip is the timeline; click a chip to
move the playhead and the branch point, then add another operation to start an
alternate animation. **play** scrubs the path.

```css
.an { font-family: monospace; max-width: 60rem; }
.an-bar { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; margin: .3rem 0; }
.an-operate { color: #a33; }
.an-main { display: flex; gap: 1rem; align-items: flex-start; }
.an-stage { flex: 0 0 auto; width: 30rem; height: 21rem; border: 1px solid #ccd; background: #fbfbfe; border-radius: 4px; touch-action: none; }
.an-side { flex: 1 1 auto; min-width: 18rem; }
.an-target { color: #246; font-weight: bold; }
.an-palette { display: flex; flex-wrap: wrap; gap: .3rem; margin: .4rem 0; }
.an-card-wrap { display: inline-flex; align-items: center; gap: .15rem; border: 1px solid #dde; border-radius: 4px; padding: .1rem .2rem; }
.an-card { font-family: monospace; cursor: pointer; }
.an-card:disabled { opacity: .4; cursor: not-allowed; }
.an-field { color: #999; font-size: .8em; }
.an-card-wrap input { width: 2.4rem; font-family: monospace; }
.an-timeline { display: flex; gap: 2px; min-height: 1.6rem; border: 1px solid #dde; padding: 2px; overflow: hidden; }
.an-chip { background: #eef; border-radius: 3px; padding: 0 .3rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; font-size: .85em; line-height: 1.4rem; }
.an-chip.active { background: #d7e4ff; font-weight: bold; }
.an-empty { color: #999; }
.an-status { min-height: 1.2em; color: #070; margin-top: .2rem; }
.an-status.bad { color: #b00; }
.an-scrub { flex: 1 1 8rem; }
```

```html
<div id="anim-demo"></div>
```

```js
import { mountStage } from './anim.md?module=anim-stage';

mountStage(document.getElementById('anim-demo'));
```

______________________________________________________________________
# Notes

- **The scene is a residue.** Nothing in the animator stores a scene. It is the
  fold of the operations on the path from the root, exactly like a git listing.
- **One click, one node.** An operation card adds one stree node; a drag
  collapses to one `move` on release. This is the operate panel of the
  [git app](/lab/git/app.md) with shapes instead of change objects.
- **Time is a field, not a mode.** `duration` rides on the operation, so a path
  is a timeline. `wait` is the operation that adds time without changing state.
- **Branches are alternate animations.** Selecting a chip moves the branch
  point; the next operation forks the tree. The stree was always a multiverse;
  here it is the feature.
- **Read-only by default.** The **operate (writes)** toggle gates every edit;
  scrubbing and playback are always live.
- **Next:** the free-end two-ended tool (drag `⊕` across operation objects,
  release to fold a trail into one node), a stree graph beside the timeline,
  and persisting the operation log with [always-be-adding](/lab/adding.md)'s
  IndexedDB store so an animation survives a reload.
