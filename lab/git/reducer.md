---
title: Git ↔ STree Reducer
date: 2026-02-20
description: Settling open questions #1 (merge) and #2 (node value) with a concrete reducer. A commit node holds a delta, its residue is a listing, and a merge is a first parent plus a delta git resolved with merge-tree — never a naive combine of two residues.
---

# Git ↔ STree Reducer

This settles the two open questions from the
[correspondence](/lab/git/correspondence.md) that gate the code: what a node's
`value` is (#2), and how a merge is represented (#1). The short answers:

- **#2:** a commit node's value is a **delta**; its residue is a **listing**.
- **#1:** a merge node has one stree parent (the first parent) and a value that is
  the **resolved delta**, computed by git with `merge-tree`. The second parent is
  metadata, kept for the graph but never folded.

See:
[correspondence](/lab/git/correspondence.md),
[combine](/test/combine.md),
[stree](/test/stree.md),
[demo](/lab/git/demo.md).

______________________________________________________________________
# Listings and deltas

A **listing** is a flat map from path to entry. An entry is an opaque string —
`"100644:<oid>"` — so that two listings can be compared without ever touching
blob contents. A **delta** is a flat map from path to entry (set it) or `DELETE`
(remove it). Applying a delta to a listing is pure.

The reducer, as a litmd `@module`. `DELETE` is `Symbol.for('DeleteProperty')`,
the same tombstone [combine](/test/combine.md) already understands, so the two
interoperate.

```js
/// @module git-reducer

/** A tombstone: remove this path. Matches combine's DELETE. */
export const DELETE = Symbol.for('DeleteProperty');

/**
 * Apply one delta to a listing. Pure: returns a new listing.
 * @param {Object<string,string>} listing  path -> entry
 * @param {Object<string,string|symbol>} delta  path -> entry | DELETE
 */
export const applyDelta = (listing, delta) => {
  const out = {...listing};
  for (const [path, change] of Object.entries(delta)) {
    if (change === DELETE) delete out[path];
    else out[path] = change;
  }
  return out;
};

/** Fold a sequence of deltas into a listing, from the empty listing. */
export const applyAll = (deltas) => deltas.reduce(applyDelta, {});

/**
 * The stree reducer: fold one commit node's value into a listing. The value
 * carries its own delta, plus the commit oid (for the dedupe index) and the
 * parent oids (for the graph).
 * @param {Object<string,string>} listing
 * @param {{oid: string|null, delta: Object, parents?: string[]}} value
 */
export const reduce = (listing, value) => applyDelta(listing, value.delta ?? {});

/**
 * A metadata-only three-way merge of listings. Correct when only one side
 * changed a path; reports `<conflict>` when both changed it differently. This
 * is the decision git makes before it ever looks at content.
 */
export const threeWay = (base, a, b) => {
  const out = {};
  const paths = new Set([
    ...Object.keys(base), ...Object.keys(a), ...Object.keys(b),
  ]);
  for (const path of paths) {
    const bp = base[path], ap = a[path], bpp = b[path];
    let value;
    if (ap === bpp) value = ap;        // both agree (including both absent)
    else if (ap === bp) value = bpp;   // only b changed
    else if (bpp === bp) value = ap;   // only a changed
    else value = '<conflict>';         // both changed, differently
    if (value !== undefined) out[path] = value;
  }
  return out;
};
```

Deltas compose into a listing, and a tombstone removes a path.

```js
import {applyAll, DELETE} from './reducer.md?module=git-reducer';

const d1 = {'a.txt': '100644:aaa', 'b.txt': '100644:bbb'};
const d2 = {'a.txt': '100644:aaa2', 'c.txt': '100644:ccc'};
const d3 = {'b.txt': DELETE};

assertEquals(
  {'a.txt': '100644:aaa2', 'b.txt': '100644:bbb', 'c.txt': '100644:ccc'},
  applyAll([d1, d2]),
  'deltas compose into a listing',
);
assertEquals(
  {'a.txt': '100644:aaa2', 'c.txt': '100644:ccc'},
  applyAll([d1, d2, d3]),
  'a DELETE tombstone removes a path',
);
```

______________________________________________________________________
# #2 — Node value: delta or snapshot?

Two candidates.

| | value | reducer | residue | cost |
|---|-------|---------|---------|------|
| **snapshot** | the full listing | replace (`b`) | the value | redundant; O(tree) per node |
| **delta** | the change from the parent | `reduce` (`applyDelta`) | the listing | small; mirrors packfiles |

The **delta** wins, for four reasons:

1. It is what git already does — packfiles store deltas and rebuild by walking a
   chain, exactly a fold from root to node.
2. The merge representation falls out of it (next section): a merge is just
   another delta.
3. It keeps each node O(changed paths), not O(tree).
4. It makes `residue` *do* work, which is the point of an stree: the state at a
   commit is derived, not stored.

And `combine` already implements the reducer, provided entries are atomic
(strings, not numbers — `combine` *adds* numbers). The tombstone is the same
symbol.

```js
import {combine, DELETE as combineDelete} from '/lib/simpatico.js';
import {applyDelta, applyAll, DELETE} from './reducer.md?module=git-reducer';

const d1 = {'a.txt': '100644:aaa', 'b.txt': '100644:bbb'};
const d2 = {'a.txt': '100644:aaa2', 'c.txt': '100644:ccc'};
const listing = applyAll([d1, d2]);

assertEquals(DELETE, combineDelete, 'one tombstone symbol, two libraries');
assertEquals(
  applyDelta(listing, {'b.txt': DELETE}),
  combine(listing, {'b.txt': DELETE}),
  'combine applies a delta just like applyDelta',
);
```

The node value is therefore `{oid, delta, parents}`: the delta drives the fold,
the oid keys the dedupe index, and the parents carry the graph. The reducer is
`reduce(listing, value) = applyDelta(listing, value.delta)`. It can be either
the purpose-built `applyDelta` (explicit, and immune to `combine`'s numeric
quirks) or `combine` (the house idiom); we start with `applyDelta` and treat
`combine` as the compatible alternative.

```js
import {reduce, applyDelta} from './reducer.md?module=git-reducer';

const value = {oid: 'abc123', delta: {'a.txt': '100644:aaa2'}, parents: ['def456']};
const listing = {'a.txt': '100644:aaa', 'b.txt': '100644:bbb'};

assertEquals(applyDelta(listing, value.delta), reduce(listing, value));
assertEquals(
  {'a.txt': '100644:aaa2', 'b.txt': '100644:bbb'},
  reduce(listing, value),
  'the fold applies the value\'s delta and ignores oid and parents',
);
```

______________________________________________________________________
# #1 — Merge: first parent plus a resolved delta

An stree node has one parent, so a merge cannot be folded from two residues. The
move is the one the brief named: *take the residue of one branch and put it on
another* — but put the **resolved delta**, not the raw residue.

A merge node is:

- **parent** = the first parent, `A`;
- **value** = the delta from `A`'s tree to the merged tree;
- **metadata** = `{parents: [A, B], base}`, kept so the DAG is visible, never
  folded.

Git computes the delta without a worktree or an index:

```
git merge-tree --write-tree <A> <B>       # prints the merged tree oid (+ conflicts)
git diff-tree -r --name-status <A> <merged>   # the delta to store
```

The fold is then ordinary and linear: `residue(merge) = applyDelta(residue(A),
mergeDelta)`.

```js
import {applyDelta} from './reducer.md?module=git-reducer';

// A's state, and the delta git resolved from `merge-tree` (B's change to q).
const residueA = {'p': '100644:a', 'q': '100644:q'};
const mergeDelta = {'q': '100644:q2'};

assertEquals(
  {'p': '100644:a', 'q': '100644:q2'},
  applyDelta(residueA, mergeDelta),
  "the merge residue is A's state with the resolved delta applied",
);
```

The second parent `B` is not on the fold path, and does not need to be: `B`'s
changes are already baked into `mergeDelta`.

______________________________________________________________________
# Does combining residues match git?

You hoped `combine(residueA, residueB)` might *be* the merge. It is close, and
where it fails is instructive. `combine` is a two-way overlay: `b` wins on every
shared path. A merge is three-way, and the third thing — the **merge base** — is
exactly what tells you which side actually changed a path.

Here `A` changed `p` and `B` did not. Git keeps `A`'s change. `combine` has no
base, so it cannot tell "unchanged" from "changed," and lets `B` win — silently
dropping `A`'s edit.

```js
import {combine} from '/lib/simpatico.js';
import {applyDelta, threeWay} from './reducer.md?module=git-reducer';

const base = {'p': '100644:base'};
const A = applyDelta(base, {'p': '100644:a'}); // A changed p
const B = base;                                // B did not

assertEquals(A, threeWay(base, A, B), 'three-way takes the changed side');

assertEquals(
  {'p': '100644:base'},
  combine(A, B),
  "combine lets B win and drops A's change",
);
```

When both sides change the same path, three-way reports a conflict. Resolving it
means reading content — which we never do — so git resolves it, not us.

```js
import {applyDelta, threeWay} from './reducer.md?module=git-reducer';

const base = {'p': '100644:base'};
const A = applyDelta(base, {'p': '100644:a'});
const B = applyDelta(base, {'p': '100644:b'});

assertEquals({'p': '<conflict>'}, threeWay(base, A, B),
  'both sides changed p: a conflict we cannot resolve without content');
```

So: **combining residues is not the merge.** Two-way `combine` matches git only
in the easy cases (disjoint changes, fast-forward) and diverges the moment one
side changes a path the other merely left alone. The base is not optional, and
with the base you are doing a three-way merge — which is content-sensitive and
which git already performs. The division of labor is therefore:

- **git** computes the merge and hands back a tree (`merge-tree`);
- **the tool** stores the result as a delta;
- **the reducer** replays deltas, deterministically.

This is also why "put the residue of one branch on another" is right only if
"the residue" means *the resolved delta*. Put the raw residue and you get a
union, not a merge.

______________________________________________________________________
# Recommendation

- **Node value:** `{oid, delta, parents}`, where the delta is
  `path -> entry | DELETE` with atomic string entries.
- **Reducer:** `reduce(listing, value) = applyDelta(listing, value.delta)`;
  `combine` is a compatible alternative.
- **Residue:** the full listing at the commit — names, modes, oids, no bytes.
- **Merge:** one stree parent (first parent), value = git-resolved delta,
  second parent and base as metadata.
- **Merge computation:** `git merge-tree --write-tree`, no worktree, no index.
