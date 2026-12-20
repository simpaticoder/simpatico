---
title: Operate (Two-Ended Tool)
date: 2026-02-20
description: The operate UI — a field of change objects and a mouse-dragged free end. Colliding with an object adds it to the trail; releasing commits the whole trail as one node relative to the target. Gated by operate mode.
---

# Operate (Two-Ended Tool)

The two-ended tool from the [demo](/lab/git/demo.md). One end is anchored to the
selected node (the **target**, shown in the header); the other is a mouse-dragged
**free end** (the orange `⊕`) swept across a field of **change objects**. Each
collision appends to the **trail**; releasing commits the whole trail as **one
commit** relative to the target — which is how you **add a node**.

It uses the pure [trail model](/lab/git/trail.md) for the fold and the writes,
and it only runs when operate mode is on.

See:
[trail](/lab/git/trail.md),
[app](/lab/git/app.md),
[demo](/lab/git/demo.md).

______________________________________________________________________
# The interaction

- **The field** holds change objects — editable instances of a primitive
  (`create-file`, `append-line`, `delete-file`, `rename-file`). **Clicking** an
  object adds it to the trail too, so the tool works with or without dragging.
- **The free end** is the draggable `⊕`. Entering an object appends its change
  to the trail; leaving and re-entering appends it **again**.
- **Release commits.** The trail is applied to the target's listing (its
  residue), the authored files are hashed, the tree is written, the commit is
  made with the target as parent, and the named ref is moved — **one node per
  trail**.

______________________________________________________________________
# The module

```js
/// @module git-operate
import { change, describeChange, trailToCommit } from './trail.md?module=git-trail';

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

/** The editable parameters of each change kind. */
const PARAMS = {
  'create-file': ['file', 'text'],
  'append-line': ['file', 'text'],
  'delete-file': ['file'],
  'rename-file': ['from', 'to'],
  'mkdir': ['dir'],
};

/** A residue (path -> "mode:oid") as a base listing (path -> {mode, oid}). */
export const listingFromResidue = (residue) =>
  Object.fromEntries(Object.entries(residue || {}).map(([path, entry]) => {
    const [mode, oid] = String(entry).split(':');
    return [path, {mode, oid}];
  }));

const intersects = (a, b) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

const shortOid = (oid) => (oid ? oid.slice(0, 8) : '');

export const mountOperate = (root, {
  git,
  target,                       // () => the selected stree node
  ref = 'refs/heads/trail',
  message = 'trail',
  author = {name: 'Simpatico', email: 'hello@simpatico.io'},
  onCommitted = () => {},
} = {}) => {
  const getGit = () => (typeof git === 'function' ? git() : git);

  const state = {
    cards: [
      change('create-file', {file: 'notes/hello.txt', text: 'hello'}),
      change('append-line', {file: 'notes/hello.txt', text: 'again'}),
      change('delete-file', {file: 'notes/hello.txt'}),
    ],
    trail: [],
    working: {},          // authored content, carried across commits
    dragging: false,
    overlapping: new Set(),
  };

  const targetEl = el('span', {class: 'op-target', text: '(none)'});
  const field = el('div', {class: 'op-field'});
  const handle = el('div', {class: 'op-handle', text: '⊕', title: 'the free end — drag me'});
  field.append(handle);
  const trailEl = el('div', {class: 'op-trail'});
  const statusEl = el('div', {class: 'op-status'});
  const refInput = el('input', {size: '16', value: ref});
  const msgInput = el('input', {size: '12', value: message});
  const commitBtn = el('button', {text: 'commit'});
  const resetBtn = el('button', {text: 'clear'});

  root.append(el('div', {class: 'op'},
    el('div', {class: 'op-bar'},
      el('b', {text: 'operate'}), ' target: ', targetEl,
      ' ref ', refInput, ' msg ', msgInput, ' ', commitBtn, ' ', resetBtn),
    el('div', {class: 'op-hint'},
      'Drag the ⊕ over a change object to add it to the trail (or click an object). ',
      'Release — or click commit — to write the whole trail as one node.'),
    el('div', {class: 'op-main'},
      field,
      el('div', {class: 'op-side'}, el('b', {text: 'trail'}), trailEl, statusEl))));

  const status = (text, ok) => {
    statusEl.textContent = text;
    statusEl.className = 'op-status' + (ok ? ' ok' : '');
  };

  const refreshTarget = () => {
    const node = target();
    targetEl.textContent = node
      ? `${shortOid(node.value.oid)} ${node.value.subject || ''}`
      : '(none — select a commit)';
  };

  const addToTrail = (card) => {
    state.trail.push({...card});
    renderTrail();
  };

  const renderCards = () => {
    for (const card of [...field.querySelectorAll('.op-card')]) card.remove();
    state.cards.forEach((card, index) => {
      const cardEl = el('div', {class: 'op-card', 'data-index': String(index), title: 'click or drag the ⊕ over me'},
        el('b', {text: card.kind}));
      for (const key of PARAMS[card.kind] ?? []) {
        const input = el('input', {size: '9', value: card[key] ?? '', placeholder: key});
        input.addEventListener('input', () => { card[key] = input.value; });
        input.addEventListener('click', (event) => event.stopPropagation());
        cardEl.append(' ', input);
      }
      cardEl.addEventListener('click', () => addToTrail(card));
      field.append(cardEl);
    });
  };

  const renderTrail = () => {
    for (const row of [...trailEl.querySelectorAll('.op-row')]) row.remove();
    if (!state.trail.length) {
      trailEl.append(el('div', {class: 'op-row op-empty', text: '(drag the ⊕ over an object, or click one)'}));
      return;
    }
    state.trail.forEach((hit, index) => {
      trailEl.append(el('div', {class: 'op-row'}, `${index + 1}. ${describeChange(hit)}`));
    });
  };

  const moveHandle = (event) => {
    const rect = field.getBoundingClientRect();
    handle.style.left = `${event.clientX - rect.left - 12}px`;
    handle.style.top = `${event.clientY - rect.top - 12}px`;
  };

  const collide = () => {
    const handleRect = handle.getBoundingClientRect();
    for (const cardEl of field.querySelectorAll('.op-card')) {
      const index = Number(cardEl.dataset.index);
      const key = String(index);
      const over = intersects(handleRect, cardEl.getBoundingClientRect());
      if (over && !state.overlapping.has(key)) {
        state.overlapping.add(key);
        addToTrail(state.cards[index]); // a hit adds a copy
      } else if (!over) {
        state.overlapping.delete(key);
      }
    }
  };

  const commitTrail = async () => {
    if (!state.trail.length) { status('the trail is empty — collide with an object first', false); return; }
    const node = target();
    if (!node) { status('no target selected — pick a commit first', false); return; }

    status('committing…', false);
    const changes = state.trail;
    try {
      const result = await trailToCommit(getGit(), {
        base: listingFromResidue(node.residue),
        contents: state.working,
        changes,
        parents: [node.value.oid],
        message: msgInput.value || 'trail',
        author,
        ref: refInput.value.trim() || undefined,
      });
      state.working = result.contents;
      state.trail = [];
      state.overlapping.clear();
      renderTrail();
      status(`committed ${changes.length} change(s) as ${shortOid(result.commit)}`, true);
      onCommitted(result);
    } catch (error) {
      status('commit failed: ' + error.message, false);
    }
  };

  handle.addEventListener('pointerdown', (event) => {
    state.dragging = true;
    state.overlapping.clear();
    handle.setPointerCapture(event.pointerId);
    moveHandle(event);
  });
  handle.addEventListener('pointermove', (event) => {
    if (!state.dragging) return;
    moveHandle(event);
    collide();
  });
  handle.addEventListener('pointerup', () => {
    state.dragging = false;
    commitTrail();
  });
  commitBtn.addEventListener('click', commitTrail);
  resetBtn.addEventListener('click', () => {
    state.trail = [];
    state.overlapping.clear();
    renderTrail();
  });

  renderCards();
  renderTrail();
  refreshTarget();
  return {state, refreshTarget};
};
```

______________________________________________________________________
# Try it

Enable **operate** in the app, pick a target commit (it shows in the header),
then either drag the orange `⊕` across the change objects or click them. The
trail builds up; **release** (or **commit**) writes it as one new node.

```css
.op { font-family: monospace; margin-top: .5rem; }
.op-bar { display: flex; gap: .4rem; align-items: center; margin-bottom: .2rem; flex-wrap: wrap; }
.op-target { color: #246; font-weight: bold; }
.op-hint { color: #777; margin-bottom: .3rem; }
.op-main { display: flex; gap: 1rem; align-items: flex-start; }
.op-field { position: relative; flex: 1 1 auto; min-height: 12rem; border: 1px dashed #aab; background: #fbfbff; }
.op-card { display: inline-block; margin: .35rem; padding: .25rem .4rem; border: 1px solid #ccd; background: #fff; border-radius: 4px; cursor: pointer; }
.op-card:hover { background: #eef; }
.op-card input { font-family: monospace; padding: .1rem; }
.op-handle { position: absolute; left: 8px; top: 8px; width: 24px; height: 24px; border-radius: 50%;
  background: #e07b39; color: #fff; text-align: center; line-height: 24px; cursor: grab;
  touch-action: none; user-select: none; z-index: 5; box-shadow: 0 1px 3px rgba(0,0,0,.3); }
.op-side { flex: 0 0 20rem; }
.op-trail { border: 1px solid #dde; min-height: 6rem; max-height: 12rem; overflow: auto; padding: .2rem .4rem; }
.op-row { white-space: nowrap; }
.op-empty { color: #999; }
.op-status { min-height: 1.2em; color: #b00; }
.op-status.ok { color: #070; }
```

______________________________________________________________________
# Notes

- **A hit is a copy.** Entering (or clicking) an object pushes `{...card}` onto
  the trail, so the same object hit twice contributes twice — and later edits to
  the card don't rewrite history already in the trail.
- **The target is the parent.** The commit's parent is the selected node, and
  its base is that node's residue (the state listing). Committing onto an older
  node therefore starts a new line, exactly like a reset-then-commit.
- **The ref is explicit.** `ref` names where the commit lands (default
  `refs/heads/trail`, so it won't clobber your branch).
- **`working` persists.** The authored content carries across commits in the
  panel, so an `append-line` after an earlier commit still has its text.
