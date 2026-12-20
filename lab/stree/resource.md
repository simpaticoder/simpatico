---
title: STree Resource
date: 2026-12-20
description: A litmd resource defining useful variations of stree, each exported as a module URL and each carrying a scenario that doubles as an integration test.
---

# STree Resource

2026

This page is both prose and a **resource**. Every `js` block below starts with
`/// @module <name>`; the reflector compiles it on demand and serves it at
`resource.md?module=<name>`. The page displays the code but does not execute it
inline.

The point is not one canonical tree. It is a set of **variations** — shapes and
reductions that recur in the labs — each kept next to a machine-checkable
`scenario`. Add a variation by adding a module; the test harness picks it up
without being edited.

See:
[stree](/test/stree.md),
[map](/lab/stree/map.md),
[combine](/test/combine.md),
[assets](/lab/assets.md),
[adding](/lab/adding.md).

______________________________________________________________________
# The scenario contract

Each module exports one `scenario`:

```js
///
export const scenario = {
  name: 'branch',
  ops: [...],              // root first; a number is a parent node index
  reducer: (a, b) => ...,  // a function; it travels with the module, not the tree
  residues: [...],         // expected branch residues, in branch order
};
```

`ops` and `residues` are plain data, so the tree can be serialized and rebuilt.
The reducer may be a function because it is supplied by the module, not carried
in the serialized tree. The harness builds from `ops`, asserts `residues`, then
serializes, rebuilds, and asserts the same residues and shape.

The modules import nothing. That is what lets the same file be imported as a
`data:` URL in Node and directly by the browser.

______________________________________________________________________
# Variations

## Linear: a log

A tree with one branch is a log. Each value adds to the accumulated residue.

```js
/// @module linear
export const scenario = {
  name: 'linear',
  ops: [{n: 0}, {n: 1}, {n: 2}, {n: 3}],
  reducer: (a, b) => ({n: a.n + b.n}),
  residues: [{n: 6}],
};
```

## Branch: two histories share a prefix

Adding to an earlier node forks the tree. The two branches share `root → do`
and disagree after it.

```js
/// @module branch
export const scenario = {
  name: 'branch',
  // nodes: 0 root, 1 do, 2 re (child of do), 3 mi (child of do), 4 sol (child of re)
  ops: [{a: ''}, {a: 'do'}, {a: 're'}, 1, {a: 'mi'}, 2, {a: 'sol'}],
  reducer: (a, b) => ({a: a.a + b.a}),
  residues: [{a: 'doresol'}, {a: 'domi'}],
};
```

## Trie: reduction is concatenation

The same reducer over word fragments. A trailing empty value would let the next
value branch off the last node; leaving it out keeps the example compact.

```js
/// @module trie
export const scenario = {
  name: 'trie',
  // he → y | re → tic ; and a separate rmit from the root
  ops: [{a: ''}, {a: 'he'}, {a: 'y'}, 1, {a: 're'}, 2, {a: 'tic'}, 0, {a: 'rmit'}],
  reducer: (a, b) => ({a: a.a + b.a}),
  residues: [{a: 'heytic'}, {a: 'here'}, {a: 'rmit'}],
};
```

## Merge: object patches

A shallow merge is enough to show the combine-shaped case: each node is a patch,
and the residue is the object accumulated along the path.

```js
/// @module merge
export const scenario = {
  name: 'merge',
  ops: [
    {name: '', age: 0},
    {name: 'alice', age: 20},
    0, {name: 'bob', age: 30},
    1, {role: 'admin'},
  ],
  reducer: (a, b) => ({...a, ...b}),
  residues: [
    {name: 'alice', age: 20, role: 'admin'},
    {name: 'bob', age: 30},
  ],
};
```

## Replace: last writer wins

Without branching this is an ordinary mutable field; with branching it is one
value per history. The reducer never needs to know that `red` came first.

```js
/// @module replace
export const scenario = {
  name: 'replace',
  ops: [{color: 'none'}, {color: 'red'}, {color: 'green'}, 1, {color: 'blue'}],
  reducer: (a, b) => ({...a, ...b}),
  residues: [{color: 'green'}, {color: 'blue'}],
};
```

______________________________________________________________________
# Live

One variation, imported from its own module URL and rendered with the same
visualizer the [stree lab](/lab/stree/stree.md) uses.

```html
<div id="resource-demo"></div>
```
```js
import {scenario} from './resource.md?module=branch';
import {fromArray} from '/lib/simpatico.js';
import * as svg from '/lib/svg.js';
import {renderStree} from './stree-visualization.js';

const s = fromArray(scenario.ops, scenario.reducer);
renderStree(s, svg.elt('resource-demo'));
```

______________________________________________________________________
# Importing

From a page or module beside this one:

```js
///
import {scenario as branch} from '/lab/stree/resource.md?module=branch';
```

From Node, use `lib/litmd-import.js` (see `test/stree-resource.test.js`):

```js
///
import {importLitmdModule} from '../lib/litmd-import.js';

const {scenario} = await importLitmdModule(new URL('./resource.md', import.meta.url), 'branch');
```

______________________________________________________________________
# Integration test tree

`test/stree-resource.test.js` compiles every module, runs every scenario, and
reduces the results into one `{passed, failed, failures}` total. That is the
first rung of an **integration test tree**: each variation is a node, and the
residue is the aggregate. Nest by group only when the flat list stops being
enough; a failure should be diagnosable by its path, not by reading a wall of
assertions.

Next variations to consider: a handler cascade (needs a reducer-injection
decision), a re-entrance case (known hard; see the stree lab), and a scenario
that deliberately fails so the harness itself is tested.
