---
title: Build-and-Explore Demo
date: 2026-02-20
description: A demo mode that builds up a repository with simple, tool-authored changes so the commit-tree tool can be explored, plus the two-ended interaction model that drives it — the stree anchored at one end, a mouse-dragged selector at the other.
---

# Build-and-Explore Demo

To explore the commit-tree tool we need history worth walking. Rather than point
it at a real repository, the demo *builds* one from simple, tool-authored
changes — and in doing so exercises the whole read / navigate / operate loop on a
corpus we control.

See:
[correspondence](/lab/git/correspondence.md),
[adding](/lab/adding.md),
[input](/lab/input.md),
[event](/lab/event.md),
[stree map](/lab/stree/map.md).

______________________________________________________________________
# Change primitives

Each primitive is a small operation the tool can *author* and apply. Every one is
safe under the metadata-only limit from the [correspondence], and none touches
the filesystem: the tool composes git **objects** in memory and writes them with
plumbing.

| primitive | effect (git objects) | role |
|-----------|----------------------|------|
| `create-file {file, text}` | a new blob (the text) in a new tree | change object |
| `append-line {file, text}` | a new blob = the tool's copy of the file plus the line | change object |
| `delete-file {file}` | a new tree without the entry | change object |
| `rename-file {from, to}` | a new tree with the entry renamed | change object |
| `mkdir {dir}` | a new tree with a subtree | change object |
| `branch {name}` | `update-ref` | control, not a collision |

There is no `commit` primitive: a collision *is* a commit (below).

The tool keeps, in memory, the file contents *it authored*; `append-line` is a
string operation on that copy, not a read of the worktree. A trail applies its
primitives in order, then writes one blob per changed file, one tree, one commit
(`commit-tree` with the target as parent), and moves the reference — the
plumbing surface from the [correspondence]. `branch {name}` is a control, not a
collision: it names the cursor's node without committing.

This is what keeps the metadata-only rule honest: the tool only ever holds
content it wrote. The moment it would need to read a file to proceed, the scope
has been violated — so the demo is a tripwire as much as a playground.

These are operations in the [adding] sense — many collisions combined into one
declarative intent, appended to a log, effected by object writes.

______________________________________________________________________
# The two-ended tool

The UI is a single tool with two ends.

- **The stree end** is anchored to a node in the commit tree — the *target*. It
  is the cursor. Moving it is navigation (read / navigate).
- **The free end** is dragged with the mouse across a field of *change objects*.
  The drag leaves a **trail**, and the trail may collide with the same object
  more than once. A collision applies its primitive **immediately** — there is no
  staging step. When the drag ends, the whole trail collapses into **one commit**:
  the ordered sequence of collisions is the operation, appended as a single node.

The picture is a probe: one end holds a position in history, the other sweeps a
trail of changes, and when the trail is released the whole sweep is committed
relative to the target.

## Two input channels, one operation

The design follows [input] and [adding]: many low-level HCI events are *combined*
into one high-level operation.

| channel | device | granularity | role |
|---------|--------|-------------|------|
| structural | keyboard **WASD** | discrete, one node | move the target through the commit tree |
| continuous | mouse drag | analog, free | sweep the free end; collisions build the trail |

WASD maps to the graph, not to a grid: `W` / `S` walk toward and away from the
root (parent ↔ child), `A` / `D` move between sibling branches. The mouse drag is
the noisy stream; each collision appends its primitive to the in-flight trail,
and the trail is committed as one node when the drag ends. Until then the
committed tree stays put while the free end moves — exactly as a drag in
[adding] updates only the in-flight gesture. A single click is a trail of length
one.

______________________________________________________________________
# Why a demo, and why this shape

- **A corpus we control.** Building the repo from primitives gives known history
  and known change names, so the visualization can be checked against ground
  truth.
- **It exercises every phase.** Append (operate) → commit (operate) → walk
  (navigate) → list the state tree (read).
- **It keeps the limit honest.** Because every change is tool-authored, the demo
  never needs to read existing content, and because it writes objects rather
  than files, it never needs a worktree. Navigation scouts state with `ls-tree`,
  so the worktree is never touched at all.
- **It is the smallest end-to-end slice.** Two ends, one operation, one node:
  the whole tool in miniature.

______________________________________________________________________
# Decisions

1. **A change object is a primitive instance** — a concrete operation (type and
   params) drawn as a target. Colliding invokes it once; the trail is the ordered
   sequence of invocations.
2. **A collision commits immediately.** There is no staging area; the primitive
   is applied at once, and the trail is committed as one node when the drag ends.
   A lone collision is a trail of length one.
3. **The free end is a trail.** It may collide with the same object more than
   once; the collisions are ordered and collapse into **one commit**.
4. **Reset re-derives, never deletes.** The stree is a view of git, so a reset is
   re-reading the repository (or starting a fresh one); no nodes are removed.
   Undoing repo changes is a git-level ref move, and git keeps the old objects.
