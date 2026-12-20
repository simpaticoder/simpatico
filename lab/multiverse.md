---
title: The Multiverse
date: 2026-02-17
description: An stree is alternate histories, not application state. This lab treats each inbound message as a ball dropped into a pachinko of handlers that eventually relaxes into a new state, and asks when a set of histories can be summed without loss. The answer — only when each contribution has its own address — turns the thing into a graded algebra.
---

# The Multiverse
2026

An [stree](/test/stree.md) is not application state. It is **alternate
histories, alternate paths between connected states**. A node is a state on
some path; the residue is the reduction from root to that node; the branches are
the set of resting states. Whatever triggered a change, and however it did so,
is secondary — what the structure records is that *this* state is reachable
from *that* one.

[The Add-Only UI](/lab/ui.md) modeled the degenerate case: a *linear* log, which
is an stree with no branch points. One history. This lab is about the thing that
one history is a line through.

See:
[stree](/test/stree.md),
[adding](/lab/adding.md),
[ui](/lab/ui.md),
[combine](/test/combine.md),
[event](/lab/event.md),
[litmd](/test/lit.md).

______________________________________________________________________
# Histories, not state

Start with the picture that already exists. A message arrives; it is added to a
parent; the residue is computed root-to-node. Branch by adding to an earlier
node instead of the latest one. Two histories now share a prefix and disagree
about the future.

```js
import { stree } from '/lib/simpatico.js';

const h = stree({});
const a = h.add({move: 'left'});
const b = h.add({move: 'down'}, a);   // one continuation of a
const c = h.add({move: 'right'}, a);  // a different one

assertEquals({move: 'left'}, a.residue, 'the first leg comes to rest');
assertEquals({move: 'down'}, b.residue, 'one branch continues');
assertEquals({move: 'right'}, c.residue, 'the other branches away');
assertEquals([{move: 'down'}, {move: 'right'}], h.residues(), 'the frontier is the set of rests');
assertEquals([h.root, a, c], h.nodePath(c), 'and the branch remembers the prefix it shares');
```

There is a **strict total order** on the nodes — insertion order, the id — but
otherwise the branches do not talk to each other. `a` is on both paths; past
that fact, `b` and `c` are strangers. That independence is what will let us add
them.

______________________________________________________________________
# The ball and the pegs

Here is the reading that makes the machine feel like something. A new inbound
message is a **ball** in a pachinko or *The Incredible Machine* board. It is
dropped at a parent. If it lands on a handler, the handler returns results —
pegs — and `combine` folds them back in; any result that is itself a message is
another peg. The ball bounces until nothing comes back, and then it **relaxes**
into a new state, its input spent. That resting state is the leaf's residue. The
frontier is every place the balls have come to rest.

The cleanest case is one peg and one bounce:

```js
import { stree } from '/lib/simpatico.js';

const inc = {handle: (core) => [{n: core.n + 1}]};
const g = stree({n: 0, handlers: {inc}});
const leaf = g.add({handler: 'inc'});

assertEquals(1, leaf.residue.n, 'the handler fires and the ball rests');
assertEquals(1, g.residues().length, 'the frontier holds one resting state');
assert(leaf.msgs === undefined, 'no further message came back, so the cascade is over');
```

The "empty input" is the algebra's **identity**: once the ball rests, the next
`combine` is against nothing. The hypothesis is that *every* message is such a
ball — that a cascade is just a longer fall. That is not yet true in general.
Chained messages (`[{handler: …}, …]`) currently exhibit the re-entrance and
time-travel artefacts documented in [stree](/lab/stree/stree.md#step-25-re-entrance):
the ball bounces more times than the naive count, because the recursive
`combine` re-processes pegs it has already passed. The picture is right; the
physics is unfinished.

______________________________________________________________________
# Adding histories together

The branches do not interact — so the natural operation on them is simply to
**add them up**. The whole multiverse is what you get when you combine the
residues on the frontier.

```js
import { stree } from '/lib/simpatico.js';
import { sum, at } from './multiverse.md?module=multiverse';

// Each contribution remembers where it came from.
const lossless = stree({});
lossless.add(at('row_a', {v: 1}));
lossless.add(at('row_b', {v: 2}), lossless.root);

assertEquals(
  {row_a: {v: 1}, row_b: {v: 2}},
  sum(lossless),
  'disjoint addresses sum without loss',
);

// The same address is not a sum; it is a collision.
const lossy = stree({});
lossy.add({x: 'one'});
lossy.add({x: 'two'}, lossy.root);

assertEquals({x: 'two'}, sum(lossy), 'the same address folds — the earlier value is gone');
```

That is the whole requirement, and it is the point of this lab:

> **Branches are summable without loss exactly when each row has its own
> address** — a name, a number, a path, a reference, a GUID.

When the rows are disjoint, the sum is a **direct sum**: disjoint keys are
independent, so adding them is just union, and nothing cancels. When they
overlap, the fold **contracts** — and contraction loses information for strings,
booleans, and functions (it only happens to be lossless for numbers, where the
fold is addition). The address is what makes a row a *basis element* rather than
an increment to someone else's slot.

And the order matters. `combine` is not commutative; the path supplies the
order, and swapping two contributions changes the answer:

```js
import { combine } from '/lib/simpatico.js';

assertEquals({x: '2'}, combine({x: '1'}, {x: '2'}));
assertEquals({x: '1'}, combine({x: '2'}, {x: '1'}));
assert(
  JSON.stringify(combine({x: '1'}, {x: '2'})) !==
    JSON.stringify(combine({x: '2'}, {x: '1'})),
  'order carries meaning: combine is not commutative',
);
```

______________________________________________________________________
# module: multiverse

The summation helper is small enough to be one function, plus a way to name a
contribution and a way to ask whether two contributions collide.

```js
/// @module multiverse
import { combine } from '/lib/simpatico.js';

/** Fold a frontier — the residues of every branch — into one value. */
export const sum = (stree) => stree.residues().reduce((a, b) => combine(a, b));

/** A contribution placed at its own address. */
export const at = (address, value) => ({[address]: value});

/** The addresses a value mentions — its support. */
export const addresses = (value) =>
  value && typeof value === 'object' ? Object.keys(value) : [];

/** Do two values occupy disjoint addresses? */
export const disjoint = (a, b) => {
  const seen = new Set(addresses(a));
  return addresses(b).every((key) => !seen.has(key));
};
```

______________________________________________________________________
# The algebra under the sum

Once every row has its own address, two things happen at once:

- contributions at the **same** address fold together — the **contracting** part;
- contributions at **different** addresses coexist — the **expanding** part.

and the path is ordered. That is the shape of a **graded algebra**, and the
resemblance to geometric algebra is not a coincidence. Geometric algebra has
grades: a scalar (grade 0), a vector (grade 1), a bivector (grade 2), up to the
pseudoscalar. The geometric product of a grade-`k` and a grade-`l` element lands
in grades `|k−l|, |k−l|+2, …, k+l` — so multiplying two vectors gives a scalar
**and** a bivector, contracting and expanding in one operation. Reversion flips
the sign of each grade, and Hodge duality swaps grade `k` with grade `n−k`, so
the pseudoscalar duals back to the scalar and the definitions close the loop.

| geometric algebra | here |
|---|---|
| grades `0…n` | nesting depth of an address |
| a basis blade `e_{i1} ∧ … ∧ e_{ik}` | a row at a unique address |
| direct sum `⊕` | summing disjoint branches — lossless |
| inner product (contraction) | the same address: `combine` folds (numbers add, strings replace) |
| wedge (expansion) | distinct addresses coexist |
| a multivector | a residue / the summary |
| the algebra identity | the empty input; the rested state |

Note the correction to what I said when this came up. The wedge is **not** the
strict total order. Its antisymmetry `a ∧ b = −b ∧ a` is about *orientation*, not
time. Order enters in two more honest ways:

1. The exterior algebra is built from **ordered words** — the tensor algebra
   `v1 ⊗ v2 ⊗ …` — and the wedge is its *antisymmetrization*. The tensor product
   is non-commutative, and so is `combine`. In that sense stree is closer to the
   tensor algebra than to the exterior algebra.
2. The canonical basis of the grade-`k` part is the set of **strictly increasing**
   `k`-subsets of an ordered basis; you order the factors to choose one
   representative, and reordering them costs a sign (the Koszul sign). So the
   total order is a *gauge* that fixes the representative up to sign.

The exterior algebra is what you get once you decide that swapping two **disjoint**
factors has no effect except a sign — the cleanest way to say that, for
independent rows, their order carries no information. And disjointness is
exactly what makes the sum lossless. The two conditions are the same condition.

______________________________________________________________________
# The summary

The frontier is a *set* of resting states. A **summary** is meant to be a single
value for the whole multiverse — the fold of that set — and the `stree` API says
so: "the result of reducing `residues()` with `summarize()`." Right now it
does not deliver that, and it is worth being precise about how.

The constructor takes `summarize(summary, node)` and folds it in on every
`add()`:

```js
/// lib/stree.js, current form (a sketch — this fence does not execute)
function stree(value, reducer, summarize) {
  let summary;
  if (summarize) summary = summarize(null, root);      // (1) seed at construction
  // ...
  function add(value, parent) {
    const node = {value, parent, /* ..., */ summary};  // (2) node captures it here
    // ...
    if (summarize) summary = summarize(summary, node); // (3) fold runs here
    node.id = nodes.length;                            // (4) id assigned *after*
    nodes.push(node);
    return node;
  }
  return {/* ..., */ summary};                         // (5) returned by value
}
```

Three defects fall out of the ordering, each one observed:

1. **The returned `summary` is a snapshot.** It is read at (5), during
   construction, so it never advances. With a `tag` summarizer that keys by
   node id, after two `add()`s it is still `{"n0": {}}` — just the root.
2. **A node's summary lags by one.** It is captured at (2), *before* the fold at
   (3) folds that node in. So `node.summary` describes the state the ball was in,
   not the one it landed in.
3. **`node.id` is undefined inside the summarizer.** The fold (3) runs before
   the id is assigned (4), so the key comes out `"nundefined"` and cannot
   distinguish one node from another.

There is a semantic problem underneath the plumbing, too: *which set* do you
fold? `residues()` is the frontier — the live leaves. `nodes` is every state
ever visited. They differ, because a node's residue contains all of its
ancestors, so folding node residues counts a shared prefix once per descendant
(fine for strings, double the number for numbers).

Disjoint addresses resolve the semantic problem as well as the lossless-sum one.
If each contribution sits at its own address, and folding the same
`(address, value)` twice is idempotent — which it is, because a repeated key
just replaces itself — then:

```
fold over nodes  ==  fold over the frontier  ==  the union of contributions
```

A value's address is its identity, so how many times, and in what order, it is
folded stops mattering. That is precisely the "summable without loss" condition
of the previous section. The practical consequence: with addressed rows, the
summary can be maintained **incrementally**, by folding in only the new node's
*own* contribution rather than its whole residue.

A fix, then, has two parts. Make the value live — expose `summary` as a getter
over `residues().reduce(summarize)`, or return a function — and if it stays
incremental, assign `node.id` *before* the fold and fold the node's own value,
not the node. Keep the no-summarizer case returning `undefined`, as
[stree](/test/stree.md) currently asserts.

______________________________________________________________________
# Open questions

- **Which fold is the summary?** If addressed rows make all-nodes and frontier
  folds agree, the distinction is a performance question, not a semantic one —
  but only under the disjointness discipline. Without it, they genuinely differ.
- **The cascade.** The pachinko model wants chained pegs to relax cleanly; the
  re-entrance artefacts say they do not yet. This is the real work behind the
  picture.
- **GUIDs cost.** Naming every row is what buys lossless sums, and it is also
  what makes the structure grow. When is a collision the *intended* operation
  (a counter) and when is it a bug (a lost string)? The type of the fold decides.
- **Is the sum the product?** Summing the frontier is the *additive* view. A
  geometric algebra also has a *product* that mixes grades. Whether stree needs
  one — a way to combine two whole histories into a third — is open.
