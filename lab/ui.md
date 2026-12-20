---
title: The Add-Only UI
date: 2026-02-16
description: Guidelines for a user interface whose only verb is add, derived from the append-only boundary. A node is a measurement set, a message is an append addressed to a node, and a comment is a node about a node — so a post-it note is a rendering, not a data shape.
---

# The Add-Only UI
2026

What does a user interface look like when the only verb is **add**? This page
sketches a small set of guidelines, each one forced by a boundary we already
accepted, and each one probed by an executable test. It is a lab, not a spec —
the point is to find out which guidelines *hold* under the discipline, and
which ones quietly smuggle editing back in.

The question that keeps the whole exercise honest is the one about comments:

> How do you add a comment to a node?

If the answer is "open a comment mode and edit a field," then we have
reintroduced `UPDATE`, and the append-only claim in [adding](/lab/adding.md)
was decoration. If the answer is "add something," we have stayed in bounds. The
intuition that a comment *looks like a post-it note* turns out to be right — but
only if we are careful about what a post-it note is. This page tries to earn
that.

See:
[home](/),
[adding](/lab/adding.md),
[event](/lab/event.md),
[rules](/blog/rules.md),
[litmd](/test/lit.md).

______________________________________________________________________
# Boundary conditions

The guidelines are not free-floating taste. They are what is left standing
after the constraints are imposed. Take the following as given; the rest of the
page is a consequence.

| #  | condition                                                    | set in |
|----|--------------------------------------------------------------|--------|
| B1 | the only verb is **add**; nothing is edited or removed in place | [adding](/lab/adding.md) |
| B2 | state is a **reduction**; the materialized view is a cache    | [adding](/lab/adding.md) |
| B3 | the UI and the store share **one vocabulary**                 | [adding](/lab/adding.md) |
| B4 | minimal: vanilla JS, no dependencies, built-in fonts          | [rules](/blog/rules.md) |
| B5 | the **document is the program**; prose and proof together     | [litmd](/test/lit.md) |
| B6 | many low-level inputs **combine** into one high-level operation | [adding](/lab/adding.md) |

B1 and B2 are the load-bearing ones. B3 means that whatever we invent for the
screen must also be what the server appends. B6 means the screen is allowed to
be noisy in the middle of a gesture — but what it commits is one statement of
intent.

______________________________________________________________________
# The guidelines

**G1. A control is a verb.** Every affordance the user can touch appends exactly
one operation. A control that cannot be expressed as an append is not a
control; it is a missing operation. There is no "save," because the append
*is* the save.

**G2. The screen is a reduction.** Nothing on the screen is authoritative.
Every widget re-derives itself from the folded log, and holds in its own memory
only the *uncommitted* part of a gesture — the drag that has not been released,
the text that has not been committed. If the screen can be rebuilt by replaying
the log, it is correct.

**G3. Messages are addressed to nodes.** The stable handle is the node id. An
operation is a message *about* a node, not a mutation *of* it. This is what
lets one node be discussed while it stays unchanged.

**G4. Compose by adding.** You never nest a widget into a node and you never
attach a field to one. To say something about a node you **add another node**
whose subject is the first. A comment is a node about a node.

**G5. Looks are derived; absence is an entry.** Appearance is a table lookup
from `kind` to a skin, not a branch in every renderer. And because removal is
itself only a measurement, the UI must be able to show things that are *no
longer in the view but still in the log* — tombstones, ghosts, orphaned notes.

Each of these is testable. The tests below pin them down one at a time, and the
board at the end puts them all on one surface.

______________________________________________________________________
# The vocabulary

The whole vocabulary is three op types the log already has — `create`, `set`,
`delete` — plus one idea: a **comment is a node**. No new machinery.

```js
/// @module ui-vocab
import { op, effect, materialize } from './adding.md?module=adding';

// ---------------------------------------------------------------------------
// Kinds. The vocabulary is a table, not a switch: one row per kind of thing a
// user can see. A new kind adds a row, not a branch in every renderer.
// ---------------------------------------------------------------------------

/** How each kind is drawn. `shape` is the only thing a renderer reads. */
export const SKIN = {
  card: {shape: 'card'},
  comment: {shape: 'note'},
  frame: {shape: 'rect'},
  label: {shape: 'text'},
};

/** The skin for a kind. Anything unforeseen falls back, never crashes. */
export const skinFor = (kind) => SKIN[kind] ?? SKIN.card;

// ---------------------------------------------------------------------------
// Messages. There is no new machinery: a message is one of the op types the
// log already has. `create` mints a node; `set` changes one attribute.
// ---------------------------------------------------------------------------

/** Mint a node of `kind` with `attrs`. The id is the UI's proposal, not its truth. */
export const mint = (id, kind, attrs = {}) =>
  op('create', {entity: id, attrs: {kind, ...attrs}});

/** Change one attribute of a node. Later measurements win; earlier ones stay. */
export const set = (id, attr, value) => op('set', {entity: id, attr, value});

/** A removal is a measurement, not an absence. */
export const remove = (id) => op('delete', {entity: id});

// ---------------------------------------------------------------------------
// Composition. A comment is a node addressed to a node. A reply is a comment
// addressed to a comment. Neither touches what it is about.
// ---------------------------------------------------------------------------

/** A comment: a `comment` node whose `subject` is the node it is about. */
export const comment = (id, subject, body, at = {x: 0, y: 0}) =>
  mint(id, 'comment', {subject, body, at});

/** A reply is the same move again, addressed to a comment. */
export const reply = (id, subject, body, at) => comment(id, subject, body, at);

// ---------------------------------------------------------------------------
// Reads. Everything below is a pure fold of the log; nothing is stored.
// ---------------------------------------------------------------------------

/** Fold a log of operations into a view by effecting, then reducing. */
export const viewOf = (ops) => materialize(ops.flatMap(effect));

/** Every node that exists and has not been removed, decorated with its skin. */
export const items = (view) =>
  Object.entries(view.entities)
    .filter(([, e]) => e.created && !e.deleted)
    .map(([id, e]) => ({id, ...e, skin: skinFor(e.kind)}));

/** The comments addressed to `nodeId`, in log order. */
export const commentsFor = (view, nodeId) =>
  items(view).filter((e) => e.kind === 'comment' && e.subject === nodeId);

/** Comments whose subject is no longer present: outlived, not deleted. */
export const orphans = (view) => {
  const ids = new Set(items(view).map((e) => e.id));
  return items(view).filter((e) => e.kind === 'comment' && !ids.has(e.subject));
};
```

______________________________________________________________________
# How to add a comment to a node

This is the crux, and it is worth being slow about.

The naive move is an inline editor: click the node, a text box appears, type,
blur — and somewhere a row goes from an empty comment to a full one. That is an
[`UPDATE`](/lab/adding.md), and it fails the first property we care about:
replay the log and the comment cannot be reconstructed, because the operation
that made it was never an addition. The node was edited, and the edit was
forgotten.

The add-only move is different in one way: **the comment is a node of its own.**
Minting it at the moment of composition and giving it a `subject` pointing at
the target appends a single `create`. The target node is not touched — not its
attributes, not a comment field, nothing. The relation between comment and
subject is exactly what a message addressed to a node means (G3, G4).

The post-it note then falls out for free. It is not a feature; it is the
rendering of a node whose `kind` is `comment`. `SKIN.comment.shape === 'note'`
is the entire definition of "looks like a post-it." The yellow square with a
slight tilt is what we draw for that shape, positioned by the note's `at`
measurement. The intuition was right; the discipline is only that we must not
special-case it in the data.

```js
import { effect } from './adding.md?module=adding';
import { mint, comment, viewOf, items } from './ui.md?module=ui-vocab';

const card = mint('n1', 'card', {at: {x: 10, y: 10}, label: 'start'});
const note = comment('c1', 'n1', 'why here?', {x: 64, y: 30});

assertEquals(4, effect(card).length, 'a create effects one row per attribute, plus existence');
assertEquals(5, effect(note).length, 'and a comment is no different');

const view = viewOf([card, note]);
assertEquals('n1', view.entities.c1.subject, 'the comment points at the node');
assertEquals('why here?', view.entities.c1.body, 'and carries its text');
assertEquals(
  {created: true, kind: 'card', at: {x: 10, y: 10}, label: 'start'},
  view.entities.n1,
  'while the node it is about is byte-for-byte what it was',
);
assert(!('comment' in view.entities.n1), 'there is no comment field on the node');
```

Because every comment is a distinct node, many of them coexist without fighting
over one field. Two comments are two appends; the later one does not overwrite
the earlier, because they were never the same row.

```js
import { mint, comment, viewOf, commentsFor } from './ui.md?module=ui-vocab';

const view = viewOf([
  mint('n1', 'card', {at: {x: 0, y: 0}}),
  comment('c1', 'n1', 'one'),
  comment('c2', 'n1', 'two'),
]);
assertEquals(['c1', 'c2'], commentsFor(view, 'n1').map((c) => c.id),
  'both comments exist; neither overwrote the other');
```

A reply is the same move once more, addressed to the comment instead of the
node. Threads are therefore not a feature either — they are edges, and depth is
a fold over them.

```js
import { mint, comment, reply, viewOf, commentsFor } from './ui.md?module=ui-vocab';

const view = viewOf([
  mint('n1', 'card', {at: {x: 0, y: 0}}),
  comment('c1', 'n1', 'top'),
  reply('c2', 'c1', 'because'),
]);
assertEquals('c1', view.entities.c2.subject, 'a reply points at a comment');
assertEquals(1, commentsFor(view, 'c1').length, 'which makes it a child of that comment');
assertEquals(['c1'], commentsFor(view, 'n1').map((c) => c.id), 'and not of the node');
```

______________________________________________________________________
# What removal does to a comment

Here is where G5 earns its keep. Because a removal is only a measurement, a
node can vanish from the view while the comments about it stay in the log. The
view no longer contains the node; the notes are now **orphans** — attached to
something that is, as far as the reduction is concerned, not there.

The UI has a choice. It can keep the orphan floating where it last was, which
is honest but visually odd. It can dim it, which is legible but a small lie. It
can group orphans into a margin. What it must *not* do is delete them, because
the log did not. And undo is just the append that says `deleted: false` — the
note re-attaches not because the UI remembered it, but because it was never
detached.

```js
import { mint, comment, remove, set, viewOf, items, orphans } from './ui.md?module=ui-vocab';

const before = [
  mint('n1', 'card', {at: {x: 0, y: 0}}),
  comment('c1', 'n1', 'note'),
];
const removed = [...before, remove('n1')];
const view = viewOf(removed);

assertEquals(undefined, items(view).find((e) => e.id === 'n1'), 'the node is gone from the view');
assertEquals(['c1'], orphans(view).map((e) => e.id), 'but its comment outlives it');
assertEquals('note', view.entities.c1.body, 'and is intact');

const undone = viewOf([...removed, set('n1', 'deleted', false)]);
assertEquals([], orphans(undone).map((e) => e.id), 'undo is an append; the note re-attaches');
assert(items(undone).some((e) => e.id === 'n1'), 'and the node is back');
```

One more property, and it is the reason G5 insists on a table rather than a
switch. A kind we have never seen must not break the renderer; it must fall back
to something drawable. That is what makes adding a kind a *row*, not a code
change in every view.

```js
import { skinFor } from './ui.md?module=ui-vocab';

assertEquals('note', skinFor('comment').shape, 'a comment is drawn as a note');
assertEquals('card', skinFor('card').shape);
assertEquals('card', skinFor('something-new').shape, 'an unknown kind falls back, never crashes');
```

______________________________________________________________________
# A board

The board below puts the guidelines on one surface. Click a card to select it,
then **+ note** to append a comment — it appears as a post-it, because that is
what a `comment` node is drawn as. Press **+ card** to add a node, and
**remove** to append a removal: the card becomes a dashed tombstone, and any
notes about it become orphans that keep their place. **Reply** is the same
button: with a note selected, **+ note** addresses the note instead of the card.

Everything here is in memory for the sketch — the durable store is
[adding](/lab/adding.md)'s. The status line counts *appends*, which is the only
number that only ever goes up.

```html
<div id="ui-wrap">
  <div id="ui-board" class="ui-board" tabindex="0"
       aria-label="Add-only board. Click a card, then add a note."></div>
  <div class="ui-controls">
    <button id="ui-note">+ note</button>
    <button id="ui-card">+ card</button>
    <button id="ui-remove">remove</button>
    <button id="ui-reset">reset</button>
    <span id="ui-status" class="ui-status" aria-live="polite"></span>
  </div>
  <p class="ui-hint">
    Click a card, then <strong>+ note</strong> to append a comment. With a note
    selected, <strong>+ note</strong> replies to the note. <strong>remove</strong>
    appends a removal; the notes about a removed card become orphans.
  </p>
</div>
```

```css
#ui-wrap { max-width: 720px; font-family: sans-serif; font-size: 14px; }
.ui-board {
  position: relative;
  height: 320px;
  border: 1px solid #c9d6ea;
  border-radius: 8px;
  background-color: #f8fbff;
  background-image:
    linear-gradient(#e8effa 1px, transparent 1px),
    linear-gradient(90deg, #e8effa 1px, transparent 1px);
  background-size: 24px 24px;
  overflow: hidden;
  outline: none;
  touch-action: none;
}
.ui-item { position: absolute; cursor: pointer; user-select: none; }
.ui-card {
  width: 64px; padding: 10px 8px;
  border: 1px solid #b9cdf0;
  border-radius: 8px;
  background: #eef4ff;
  color: #2b3a55;
  text-align: center;
  box-shadow: 0 1px 3px rgba(0, 0, 0, .12);
}
.ui-selected.ui-card { box-shadow: 0 0 0 3px #fff, 0 0 0 5px #5b8def; }
.ui-note {
  width: 96px; min-height: 64px; padding: 8px;
  background: #fff6b7;
  border: 1px solid #e7d566;
  color: #5b4a13;
  font-size: 12px; line-height: 1.3;
  box-shadow: 2px 3px 6px rgba(0, 0, 0, .18);
  transform: rotate(-2deg);
}
.ui-selected.ui-note { box-shadow: 0 0 0 3px #fff, 0 0 0 5px #d9a441; }
.ui-tombstone, .ui-card.ui-tombstone {
  width: 64px; padding: 10px 8px;
  border: 1px dashed #c2ccdd;
  border-radius: 8px;
  background: transparent;
  color: #9aa8bf;
  text-align: center;
}
.ui-controls { display: flex; align-items: center; gap: 8px; margin: 10px 0; }
.ui-controls button {
  padding: 6px 12px;
  border: 1px solid #c9d6ea;
  border-radius: 6px;
  background: #f4f8ff;
  color: #2b3a55;
  cursor: pointer;
}
.ui-controls button:hover { background: #e7f0ff; }
.ui-status { color: #7a8aa5; font-style: italic; }
.ui-hint { color: #55637d; margin: 6px 0 12px; }
```

```js
import { mint, comment, remove, viewOf, items } from './ui.md?module=ui-vocab';

if (!window.__addOnlyUiMounted) {
  window.__addOnlyUiMounted = true;

  const board = document.getElementById('ui-board');
  const statusEl = document.getElementById('ui-status');
  const noteBtn = document.getElementById('ui-note');
  const cardBtn = document.getElementById('ui-card');
  const removeBtn = document.getElementById('ui-remove');
  const resetBtn = document.getElementById('ui-reset');

  let ops = [];
  let next = 1;
  let selected = null;

  const view = () => viewOf(ops);
  const mintId = (prefix) => prefix + (next++);
  const append = (o) => { ops = [...ops, o]; render(); };

  function addCard() {
    const id = mintId('n');
    const rect = board.getBoundingClientRect();
    const x = 20 + Math.round(Math.random() * Math.max(1, rect.width - 110));
    const y = 20 + Math.round(Math.random() * Math.max(1, rect.height - 110));
    append(mint(id, 'card', {at: {x, y}, label: id}));
    selected = id;
  }

  function addNote() {
    if (!selected) { statusEl.textContent = 'select a card or note first'; return; }
    const subject = view().entities[selected];
    if (!subject || subject.deleted) { statusEl.textContent = 'that subject is gone'; return; }
    const id = mintId('c');
    const at = {x: (subject.at?.x ?? 0) + 60, y: (subject.at?.y ?? 0) - 20};
    append(comment(id, selected, 'note ' + id, at));
  }

  function removeSelected() {
    if (!selected) { statusEl.textContent = 'select something to remove'; return; }
    append(remove(selected));
    selected = null;
  }

  function render() {
    const v = view();
    const live = items(v);

    // Draw removed nodes as dashed tombstones first, so notes sit on top.
    board.innerHTML = '';
    for (const [id, e] of Object.entries(v.entities)) {
      if (!e.created || !e.deleted) continue;
      const tomb = document.createElement('div');
      tomb.className = 'ui-tombstone';
      tomb.style.left = (e.at?.x ?? 0) + 'px';
      tomb.style.top = (e.at?.y ?? 0) + 'px';
      tomb.textContent = id;
      board.appendChild(tomb);
    }

    for (const e of live) {
      const el = document.createElement('div');
      el.className = 'ui-item ui-' + e.skin.shape + (e.id === selected ? ' ui-selected' : '');
      el.style.left = (e.at?.x ?? 0) + 'px';
      el.style.top = (e.at?.y ?? 0) + 'px';
      el.dataset.id = e.id;
      el.textContent = e.kind === 'comment' ? (e.body ?? '') : (e.label ?? e.id);
      board.appendChild(el);
    }

    const cards = live.filter((e) => e.kind === 'card').length;
    const notes = live.filter((e) => e.kind === 'comment').length;
    statusEl.textContent = `${ops.length} appends · ${cards} cards · ${notes} notes · select: ${selected ?? 'none'}`;
  }

  board.addEventListener('click', (event) => {
    const item = event.target.closest('.ui-item');
    selected = item ? item.dataset.id : null;
    render();
  });
  noteBtn.addEventListener('click', addNote);
  cardBtn.addEventListener('click', addCard);
  removeBtn.addEventListener('click', removeSelected);
  resetBtn.addEventListener('click', () => { ops = []; next = 1; selected = null; render(); });

  addCard();
  addCard();
  render();
}
```

______________________________________________________________________
# Open questions

The guidelines hold, but the sketch leaves several things deliberately
unsettled.

- **Does a comment need to be a node?** It could be an attribute if we accepted
  one comment per attribute — but a single-valued attribute under "later wins"
  loses the earlier comment, which is exactly the forgetting we are avoiding.
  Making it a node is what lets comments accumulate. The cost is that ids
  multiply.
- **Where does a note live?** Positioning by an `at` measurement keeps notes
  free, but then a note does not follow its subject when the subject moves.
  Deriving the position from `subject.at` plus an offset makes it follow — at
  the cost of a rule about what to draw when the subject is gone.
- **Can you edit a comment?** This is the good tension. Because the comment is
  its own node, editing *it* is appending to *its* log: a `set` of its `body`.
  The `subject` edge never changes, so the node it is about is still untouched.
  Append-only does not mean you cannot fix a typo; it means the fix is a new
  measurement, and the typo remains in the history.
- **Density.** Many notes overlap. A note layer, a margin, or a simple
  repulsion rule is future work; the log does not care.
- **One vocabulary.** The `SKIN` table should probably live in the shared
  schema rather than the view, so that two clients agree on what a `comment`
  *is* and not just on how each one happens to draw it. That is the B3 claim,
  pushed one level up.
