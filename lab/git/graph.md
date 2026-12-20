---
title: Git Graph (STree View)
date: 2026-02-20
description: Module three — the commit graph as an stree. A commit-order/lane layout with merge edges, drawn in SVG, panned and zoomed with d3. Target nodes with WASD, zoom geometrically and semantically, and toggle between input (deltas) and state (listings).
---

# Git Graph (STree View)

Module three draws the commit graph as an [stree](/test/stree.md). The
[service](/lab/git/service.md) provides the commits; the
[reducer](/lab/git/reducer.md) defines what a node *means*; this module turns
that into a picture you can move around in.

It has two halves:

- **`git-graph`** — the model: build the stree from git, lay it out, move the
  selection. Pure (dependencies injected), so it is node-testable.
- **`git-graph-ui`** — the browser view: SVG rendering with **d3** for pan/zoom,
  WASD targeting, and the input/state toggle.

See:
[service](/lab/git/service.md),
[reducer](/lab/git/reducer.md),
[correspondence](/lab/git/correspondence.md),
[stree map](/lab/stree/map.md).

______________________________________________________________________
# What a node is

A node is a commit. Its **value** is the *input* — `{oid, delta, parents,
subject, …}`, where `delta` is the change from the first parent. Its **residue**
is the *state* — the listing (paths, modes, oids) at that commit. Merges are
linearized onto the first parent; the second parent stays in `value.parents`
and is drawn as a dashed edge.

That is the toggle: **input** shows the deltas (what changed), **state** shows
the listing (what is).

______________________________________________________________________
# The model

```js
/// @module git-graph

/** Short oid for labels. */
export const shortOid = (oid) => (oid ? oid.slice(0, 8) : '');

/** Trim a ref name for display: refs/heads/x -> x, refs/tags/x -> x, … */
export const shortRef = (name) =>
  String(name).replace(/^refs\/(heads|remotes|tags)\//, '');

/**
 * Build the commit tree as an stree.
 *
 * `stree`, `reduce`, and `DELETE` are injected so this stays free of imports:
 * the browser passes them from the live modules, a test passes them directly.
 *
 * @param {object} git  a git service client (see service.md)
 * @param {object} deps {stree, reduce, DELETE}
 * @param {object} [options] {rev, all, limit}
 * @returns {Promise<{tree, nodesByOid, commits}>}
 */
export const buildCommitTree = async (
  git,
  {stree, reduce, DELETE, rev = 'HEAD', all = false, limit = 40} = {},
) => {
  if (!stree || !reduce) throw new Error('buildCommitTree needs stree and reduce');

  const commits = await git.log({rev, all, limit}); // newest first
  const byOid = new Map(commits.map((commit) => [commit.oid, commit]));

  // Order so that HEAD's first-parent chain is laid out first: it becomes lane
  // 0, the top row. Then the other branches. Parents always precede children,
  // so a node's first parent is already in the tree when it is added.
  let headOid = commits[0]?.oid ?? null;
  try { headOid = await git.revParse({rev}); } catch { /* keep the fallback */ }

  const chain = [];
  const onChain = new Set();
  for (let cursor = byOid.get(headOid); cursor && !onChain.has(cursor.oid);) {
    chain.push(cursor);
    onChain.add(cursor.oid);
    cursor = cursor.parents[0] ? byOid.get(cursor.parents[0]) : null;
  }
  chain.reverse(); // oldest first

  const ordered = [];
  const placed = new Set();
  const visiting = new Set();
  const place = (commit) => {
    if (!commit || placed.has(commit.oid) || visiting.has(commit.oid)) return;
    visiting.add(commit.oid);
    place(commit.parents[0] ? byOid.get(commit.parents[0]) : null);
    visiting.delete(commit.oid);
    placed.add(commit.oid);
    ordered.push(commit);
  };
  for (const commit of chain) place(commit);
  for (const commit of commits) place(commit);

  const tree = stree({}, (listing, value) => reduce(listing, value));
  const nodesByOid = new Map();

  for (const commit of ordered) {
    const listing = await git.lsTree({rev: commit.oid});
    const current = Object.fromEntries(
      listing.map((entry) => [entry.path, `${entry.mode}:${entry.oid}`]),
    );

    const parentNode = commit.parents[0] ? nodesByOid.get(commit.parents[0]) : null;
    const base = parentNode ? parentNode.residue : {};

    const delta = {};
    for (const [path, entry] of Object.entries(current)) {
      if (base[path] !== entry) delta[path] = entry;
    }
    if (DELETE) {
      for (const path of Object.keys(base)) {
        if (!(path in current)) delta[path] = DELETE;
      }
    }

    const node = tree.add({
      oid: commit.oid,
      delta,
      parents: commit.parents,
      subject: commit.subject,
      author: commit.author,
      timestamp: commit.timestamp,
    }, parentNode ?? tree.root);

    nodesByOid.set(commit.oid, node);
  }

  return {tree, nodesByOid, commits: ordered};
};

/**
 * Position every node: **x = position within its lane, y = lane**. Every lane
 * is left-aligned (its first node sits at `pad`), so a new row always begins
 * at the left edge, and the root is the unique upper-left node.
 *
 * Edges are the stree parent (solid) plus, when `nodesByOid` is given, the
 * secondary parents of a merge (dashed) — so merges are visible even though
 * the fold is linearized onto the first parent.
 */
export const layoutStree = (tree, {nodesByOid = null, stepX = 56, stepY = 54, pad = 28} = {}) => {
  // The stree root is the empty starting state, not a commit: it is not drawn
  // or navigated, so the first commit sits at the upper-left of row 0.
  const graphNodes = tree.nodes.filter((node) => node !== tree.root);

  const lanes = new Map();
  for (const node of graphNodes) {
    if (!lanes.has(node.branchIndex)) lanes.set(node.branchIndex, []);
    lanes.get(node.branchIndex).push(node);
  }

  const positions = new Map();
  for (const [branchIndex, laneNodes] of lanes) {
    laneNodes.forEach((node, index) => {
      positions.set(node, {x: pad + index * stepX, y: pad + branchIndex * stepY});
    });
  }

  const edges = [];
  for (const node of graphNodes) {
    if (node.parent && positions.has(node.parent)) {
      edges.push({from: node.parent, to: node, kind: 'parent'});
    }
    if (nodesByOid) {
      for (const oid of (node.value.parents || []).slice(1)) {
        const parent = nodesByOid.get(oid);
        if (parent && positions.has(parent)) edges.push({from: parent, to: node, kind: 'merge'});
      }
    }
  }

  const xs = [...positions.values()].map((p) => p.x);
  const ys = [...positions.values()].map((p) => p.y);
  return {
    positions, edges, lanes,
    width: (xs.length ? Math.max(...xs) : pad) + pad,
    height: (ys.length ? Math.max(...ys) : pad) + pad,
  };
};

/** The nodes whose parent is `node`. */
export const childrenOf = (tree, node) =>
  tree.nodes.filter((candidate) => candidate.parent === node);

/**
 * Spatial WASD selection over the layout: **W up a row, S down a row, A left,
 * D right** (rows are lanes, columns are position within a lane). Moving to an
 * adjacent row picks the node closest in column.
 * @returns {object} the next node (unchanged if the move is impossible)
 */
export const moveSelection = (tree, node, key) => {
  const nodes = tree.nodes.filter((candidate) => candidate !== tree.root);
  if (!node || node === tree.root) node = nodes.at(-1) ?? tree.root;

  const lanes = new Map();
  for (const candidate of nodes) {
    if (!lanes.has(candidate.branchIndex)) lanes.set(candidate.branchIndex, []);
    lanes.get(candidate.branchIndex).push(candidate);
  }
  const lane = lanes.get(node.branchIndex);
  const index = lane.indexOf(node);

  const closestIn = (laneNodes) => {
    if (!laneNodes || !laneNodes.length) return null;
    let best = laneNodes[0];
    let bestDistance = Infinity;
    laneNodes.forEach((candidate, i) => {
      const distance = Math.abs(i - index);
      if (distance < bestDistance) { bestDistance = distance; best = candidate; }
    });
    return best;
  };

  switch (key.toLowerCase()) {
    case 'a': return lane[index - 1] ?? node;
    case 'd': return lane[index + 1] ?? node;
    case 'w': return closestIn(lanes.get(node.branchIndex - 1)) ?? node;
    case 's': return closestIn(lanes.get(node.branchIndex + 1)) ?? node;
    default: return node;
  }
};
```

______________________________________________________________________
# The view

SVG rendering with **d3** for pan/zoom. The layout is the custom one above —
commit order across, lanes down — and d3 handles the viewport transform, so the
whole graph can be fit, panned, and zoomed.

```js
/// @module git-graph-ui
import * as d3 from '/lib/d3.esm.js';
import { connect } from './terminal-client.md?module=terminal-client';
import { createGit, createTerminalRunner } from './service.md?module=git-service';
import { stree } from '/lib/stree.js';
import { reduce, DELETE } from './reducer.md?module=git-reducer';
import { buildCommitTree, layoutStree, moveSelection, shortOid, shortRef }
  from './graph.md?module=git-graph';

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
    else if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
    else node.setAttribute(key, value);
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
};

/** A smooth horizontal S-curve from parent to child. */
const curve = (from, to) => {
  const mid = (from.x + to.x) / 2;
  return `M${from.x},${from.y} C${mid},${from.y} ${mid},${to.y} ${to.x},${to.y}`;
};

/** Draw the tree into an SVG `<g>`. */
export const renderStree = (group, tree, layout, {
  selected = null, onSelect = () => {}, show = 'oid', refsByOid = null,
} = {}) => {
  while (group.firstChild) group.removeChild(group.firstChild);

  for (const edge of layout.edges) {
    group.append(svgEl('path', {
      d: curve(layout.positions.get(edge.from), layout.positions.get(edge.to)),
      fill: 'none',
      stroke: edge.kind === 'merge' ? '#b58ac9' : '#b7bcc8',
      'stroke-width': edge.kind === 'merge' ? 1.2 : 1.6,
      ...(edge.kind === 'merge' ? {'stroke-dasharray': '5 4'} : {}),
    }));
  }

  const circles = new Map();

  for (const node of tree.nodes) {
    if (!layout.positions.has(node)) continue; // the root is not drawn
    const {x, y} = layout.positions.get(node);
    const isMerge = (node.value.parents || []).length > 1;
    const fill = node === selected ? '#e07b39' : (isMerge ? '#8a6fb0' : '#4a90d9');
    const wrapper = svgEl('g', {transform: `translate(${x},${y})`, style: 'cursor:pointer'});

    if (node === selected) {
      wrapper.append(svgEl('circle', {r: 15, fill: '#e07b39', opacity: 0.18}));
    }
    const circle = svgEl('circle', {
      r: node === selected ? 9 : 7, fill, stroke: '#fff', 'stroke-width': 2,
    });
    circle.dataset.base = fill;
    circles.set(node, circle);
    wrapper.append(circle);

    if (show !== 'none' && node.value.oid) {
      const label = show === 'subject'
        ? (node.value.subject || '').slice(0, 14)
        : node.value.oid.slice(0, 7);
      wrapper.append(svgEl('text', {
        y: 22, 'text-anchor': 'middle', 'font-size': 9,
        fill: node === selected ? '#a34a00' : '#666',
      }, label));
    }

    // Hover highlights the node and every ancestor (its whole path to root).
    wrapper.addEventListener('mouseenter', () => {
      for (let ancestor = node; ancestor; ancestor = ancestor.parent) {
        const dot = circles.get(ancestor);
        if (dot) { dot.setAttribute('fill', '#f0a020'); dot.setAttribute('stroke', '#7a4a00'); }
      }
    });
    wrapper.addEventListener('mouseleave', () => {
      for (const dot of circles.values()) {
        dot.setAttribute('fill', dot.dataset.base);
        dot.setAttribute('stroke', '#fff');
      }
    });

    wrapper.addEventListener('click', () => onSelect(node));
    group.append(wrapper);
  }

  // Branch/ref names label the row they belong to: left of, and just above,
  // the lane's tip (a lane's tip is its last node, and its refs name the row).
  if (refsByOid) {
    for (const [, laneNodes] of layout.lanes) {
      const tip = laneNodes.at(-1);
      const refs = refsByOid.get(tip.value.oid);
      if (!refs || !refs.length) continue;

      const {y} = layout.positions.get(tip);
      const isHead = refs.some((ref) => ref.head);
      const text = refs.map((ref) => (ref.head ? '● ' : '') + shortRef(ref.name)).join('  ');

      group.append(svgEl('text', {
        x: 6, y: y - 11, 'font-size': 10, 'text-anchor': 'start',
        fill: isHead ? '#1f7a1f' : '#4a5568',
        'font-weight': isHead ? 'bold' : 'normal',
      }, text));
    }
  }
};

export const mountGraphUI = (root, {url, address = '', secret = '', repo = '.'} = {}) => {
  const state = {
    session: null, git: null, tree: null, layout: null, refsByOid: null,
    selected: null, show: 'oid', side: 'input',
  };

  const addressInput = el('input', {size: '40', placeholder: 'terminal public key (address)', value: address});
  const secretInput = el('input', {size: '40', placeholder: 'secret', value: secret});
  const repoInput = el('input', {size: '10', placeholder: 'repo', value: repo});
  const limitInput = el('input', {size: '5', value: '40'});
  const connectBtn = el('button', {text: 'connect & build'});
  const statusEl = el('div', {class: 'graph-status'});

  const showSelect = el('select', {},
    el('option', {value: 'oid', text: 'labels: oid'}),
    el('option', {value: 'subject', text: 'labels: subject'}),
    el('option', {value: 'none', text: 'labels: none'}));
  const fitBtn = el('button', {text: 'fit'});
  const zoomIn = el('button', {text: '+'});
  const zoomOut = el('button', {text: '−'});
  const sideToggle = el('button', {text: 'show: input'});
  const legend = el('span', {class: 'graph-legend'},
    el('span', {class: 'graph-dot parent'}), ' parent',
    ' ', el('span', {class: 'graph-dot merge'}), ' merge');

  const zoomGroup = svgEl('g', {});
  const svg = svgEl('svg', {class: 'graph-svg', tabindex: '0'});
  svg.append(zoomGroup);
  const detailEl = el('div', {class: 'graph-detail'});

  root.append(el('div', {class: 'graph-ui'},
    el('div', {class: 'graph-bar'}, addressInput, secretInput, repoInput, limitInput, connectBtn),
    statusEl,
    el('div', {class: 'graph-toolbar'}, showSelect, fitBtn, zoomIn, zoomOut, sideToggle, legend),
    el('div', {class: 'graph-main'}, svg, detailEl)));

  // d3.zoom: wheel to zoom, drag to pan.
  const zoom = d3.zoom().scaleExtent([0.15, 4]).on('zoom', (event) => {
    zoomGroup.setAttribute('transform', event.transform);
  });
  d3.select(svg).call(zoom).on('dblclick.zoom', null);

  const fit = () => {
    if (!state.layout) return;
    const viewHeight = svg.clientHeight || 480;
    // Fit vertically, keep nodes near natural size, and pin the first commit
    // to the upper-left (no centering).
    const scale = Math.max(0.2, Math.min(1, viewHeight / state.layout.height));
    d3.select(svg).call(zoom.transform, d3.zoomIdentity.scale(scale));
  };

  const status = (text, ok) => {
    statusEl.textContent = text;
    statusEl.className = 'graph-status' + (ok ? ' ok' : '');
  };

  const renderDetail = () => {
    detailEl.replaceChildren();
    const node = state.selected;
    if (!node) { detailEl.append(el('div', {text: 'no node selected'})); return; }

    detailEl.append(el('div', {class: 'graph-meta'},
      el('div', {}, el('b', {text: 'commit '}), el('code', {text: node.value.oid})),
      el('div', {}, el('b', {text: 'subject '}), node.value.subject || ''),
      el('div', {}, el('b', {text: 'parents '}),
        (node.value.parents || []).map(shortOid).join(' ') || '—'),
      el('div', {}, el('b', {text: 'lane '}), String(node.branchIndex),
        ' · ', el('b', {text: 'id '}), String(node.id)),
    ));

    const refs = state.refsByOid?.get(node.value.oid) || [];
    if (refs.length) {
      detailEl.append(el('div', {class: 'graph-refs'},
        el('b', {text: 'refs '}), refs.map((ref) => shortRef(ref.name)).join(', ')));
    }

    if (state.side === 'input') {
      const paths = Object.keys(node.value.delta || {});
      detailEl.append(el('div', {class: 'graph-section'},
        el('b', {text: `input — ${paths.length} changes`}),
        el('div', {class: 'graph-list'}, ...paths.map((path) =>
          el('div', {}, el('span', {class: 'graph-path', text: path}))))));
    } else {
      const residue = node.residue || {};
      const paths = Object.keys(residue);
      detailEl.append(el('div', {class: 'graph-section'},
        el('b', {text: `state — ${paths.length} paths`}),
        el('div', {class: 'graph-list'}, ...paths.map((path) =>
          el('div', {}, el('span', {class: 'graph-path', text: path}), ' ',
            el('span', {class: 'graph-oid', text: String(residue[path]).slice(0, 20)}))))));
    }
  };

  const draw = () => {
    if (!state.tree) return;
    renderStree(zoomGroup, state.tree, state.layout, {
      selected: state.selected,
      show: state.show,
      refsByOid: state.refsByOid,
      onSelect: (node) => { state.selected = node; draw(); renderDetail(); },
    });
    renderDetail();
  };

  const move = (key) => {
    if (!state.tree) return;
    state.selected = moveSelection(state.tree, state.selected, key);
    draw();
  };

  connectBtn.addEventListener('click', async () => {
    connectBtn.disabled = true;
    status('connecting…', false);
    try {
      state.session = await connect({
        url, address: addressInput.value.trim(), secret: secretInput.value,
      });
      state.git = createGit({
        run: createTerminalRunner(state.session),
        repo: repoInput.value.trim() || '.',
      });
      const limit = Number(limitInput.value) || 40;
      status(`building ${limit} commits…`, false);
      const {tree, nodesByOid} = await buildCommitTree(state.git, {
        stree, reduce, DELETE, rev: 'HEAD', all: true, limit,
      });
      state.tree = tree;
      state.layout = layoutStree(tree, {nodesByOid});
      state.selected = tree.nodes.at(-1) ?? tree.root;

      // Refs are the branch/tag names; index them by the commit they point at.
      state.refsByOid = new Map();
      for (const ref of await state.git.forEachRef()) {
        if (!state.refsByOid.has(ref.oid)) state.refsByOid.set(ref.oid, []);
        state.refsByOid.get(ref.oid).push(ref);
      }
      status(`built ${tree.nodes.length} nodes · ${tree.branches.length} branches · ${state.layout.edges.length} edges`, true);
      draw();
      fit();
      svg.focus();
    } catch (error) {
      status('failed: ' + error.message, false);
      connectBtn.disabled = false;
    }
  });

  showSelect.addEventListener('change', () => { state.show = showSelect.value; draw(); });
  fitBtn.addEventListener('click', fit);
  zoomIn.addEventListener('click', () => d3.select(svg).transition().duration(150).call(zoom.scaleBy, 1.3));
  zoomOut.addEventListener('click', () => d3.select(svg).transition().duration(150).call(zoom.scaleBy, 1 / 1.3));
  sideToggle.addEventListener('click', () => {
    state.side = state.side === 'input' ? 'state' : 'input';
    sideToggle.textContent = 'show: ' + state.side;
    renderDetail();
  });

  svg.addEventListener('keydown', (event) => {
    const key = {ArrowUp: 'w', ArrowDown: 's', ArrowLeft: 'a', ArrowRight: 'd'}[event.key]
      || event.key;
    if ('wasd'.includes(key.toLowerCase())) {
      event.preventDefault();
      move(key);
    }
  });

  return state;
};
```

______________________________________________________________________
# Try it

Paste the terminal **address** and **secret**, set the repo, and build. History
reads left-to-right; lanes separate branches; dashed edges are merge parents.
Drag to pan, wheel or `+`/`−` to zoom, `fit` to recenter. Move the selection
with **WASD**/arrows and toggle the detail panel between **input** and **state**.

```css
.graph-ui { font-family: monospace; max-width: 96rem; }
.graph-bar, .graph-toolbar { display: flex; gap: .5rem; flex-wrap: wrap; align-items: center; margin: .3rem 0; }
.graph-status { min-height: 1.2em; color: #b00; }
.graph-status.ok { color: #070; }
.graph-main { display: flex; gap: 1rem; align-items: flex-start; }
.graph-svg { flex: 1 1 auto; height: 34rem; border: 1px solid #ccd; background: #fbfbfe; border-radius: 4px; }
.graph-detail { flex: 0 0 22rem; max-height: 34rem; overflow: auto; }
.graph-list { border: 1px solid #ddd; max-height: 18rem; overflow: auto; }
.graph-path { color: #246; }
.graph-oid { color: #999; }
.graph-legend { color: #777; display: inline-flex; align-items: center; gap: .25rem; }
.graph-dot { width: .7rem; height: .7rem; border-radius: 50%; display: inline-block; }
.graph-dot.parent { background: #4a90d9; }
.graph-dot.merge { background: #8a6fb0; }
```

```html
<div id="graph-demo"></div>
```

```js
import { mountGraphUI } from './graph.md?module=git-graph-ui';

mountGraphUI(document.getElementById('graph-demo'));
```

______________________________________________________________________
# Notes

- **Layout.** x is commit order (`node.id`), y is the branch lane
  (`branchIndex`). That is the difference from `formatSTree`, whose per-branch x
  made a linear history collapse into a thin centered row. d3 handles the
  viewport; the layout is custom.
- **Merges.** The fold is linearized onto the first parent, but
  `value.parents[1..]` are drawn as dashed edges — so a merge is visible even
  though the residue only follows one line.
- **Labels.** Each node shows its short oid (7 chars) by default; the selector
  switches to subject or none, and the detail panel shows the full oid.
- **Branch names.** Each row is labelled to the left of and just above its lane,
  with the ref(s) pointing at that lane's tip; the current branch (HEAD) is bold
  green. A row whose tip has no ref is left unlabelled.
- The **two-ended tool** from the [demo](/lab/git/demo.md) — a free end dragged
  to collide with change objects, one commit per trail — is the natural next
  layer on top of this view.
