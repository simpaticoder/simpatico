---
title: Git ↔ STree Correspondence
date: 2026-02-20
description: A precise mapping between git's object database and refs and the simpatico stree, drawn up before any code. The two systems share one shape — an immutable append-only log, a set of mutable references, and a materialized view — so most git operations are either "append a node" or "move a reference."
---

# Git ↔ STree Correspondence

Before writing the git tool, we draw up how git's model and `stree`'s model line
up operation for operation. The point of doing this first is that it decides the
data shapes: what a node's `value` is, what the reducer is, what a "branch" is,
and what "navigate to a node" can possibly mean.

See:
[stree](/test/stree.md),
[stree map](/lab/stree/map.md),
[adding](/lab/adding.md),
[combine](/test/combine.md).

______________________________________________________________________
# The shared shape

Git and `stree` were invented for different reasons, but they are the same
machine:

> **An immutable, append-only log; a set of mutable references; a materialized view.**

| role | git | stree |
|------|-----|-------|
| immutable log | object database (`blob`/`tree`/`commit`) | `nodes[]` |
| identity | content hash (sha) | `id` (insertion order) + reference |
| linkage | `commit.parent` | `node.parent` |
| references | refs (`HEAD`, `refs/heads/*`) | `branches[]` (branch leaves) |
| cursor | `HEAD` | the "current" node |
| materialized view | tree listing at a commit (`ls-tree`) | `residue` |
| audit trail | reflog | `nodes[]` order |
| serialization | packfile | `toArray()` / `serializeToString()` |

The shared role is **a mutable reference into an immutable log**: a pointer that
selects a position and advances as the log grows. For `stree`, `branches[]` is
the *complete* set of leaves, so it is also literally a **frontier** — every
maximal node, one per lineage. For git, refs are only *named references*: a ref
may point at an interior commit (a tag on an old commit, a branch that is
behind), commits may be reachable by no ref at all (dangling, reflog-only,
stashes), and several refs may name the same commit. So refs are a side table of
names over a *subset* of positions — not the frontier. "Frontier" is the special
case where the references happen to cover every leaf, which `stree` gives us for
free and git does not.

Nothing in either system is ever edited in place. Git "deletes" a branch by
moving a ref; the commits remain. `stree` "undoes" nothing; it appends. A
`reset` is not a rewind in the log, it is a move of a reference. That single
shared discipline is what makes a faithful correspondence possible — and it is
the same claim made in [adding](/lab/adding.md), where the log is the truth and
the view is a cache.

## Aside: naming this subset

The frontier is a small but load-bearing subset of an STree: the maximal nodes,
exactly `branches[]`, the nodes with no children. It deserves a careful name
because nearly every operation is stated relative to it — `addLeaf` targets it,
`residues()` reads it, and "where can the structure still grow?" is a question
about it.

Candidate names, and what each one notices:

- **frontier** — the advancing edge of something being settled or explored.
  Emphasizes *growth* and *direction*: the tree moves forward here. Slightly
  expansive in tone.
- **boundary** — the topological edge between the realized tree and what is not
  yet in it. Emphasizes *inside/outside*: everything behind it is fixed, nothing
  ahead of it exists yet. Neutral and geometric.
- **degrees of freedom** — the mechanical reading. Each leaf is an independent
  direction the system may move next, and the size of the subset is how much
  unresolved state there is. Emphasizes *choice* and *count*.
- **leaves**, **tips**, **heads** — graph and version-control vernacular. Precise
  but overloaded; `HEAD` already means something specific in git.
- **open ends**, **growth points**, **active set** — operational phrasings, fine
  in prose, weak as nouns.

We use **frontier** for the subset, and read it through the other two lenses when
precision helps: it is the **boundary** in the geometric picture (the edge of
what exists) and the **degrees of freedom** in the mechanical picture (the
independent directions still available). The three names are one set seen from
three angles.

## Self-description and the next invocation

There is a property we would like the frontier to have, and which git does not
give us. In an ideal world a frontier node would be *self-describing enough to
set up the next invocation*: given only the node, you could construct the
operation that extends it. An STree node is close to this. It is a handle to its
whole path — `residue(node)` and `nodePath(node)` are derivable from it — and
`add(value, node)` is the next move, needing nothing but the node. Its `value` is
also arbitrary: it can carry whatever the next step requires, including a
function (hence `stringifyWithFunctions`).

Git nodes do not have this property. A commit records its tree, parents, author,
and message — its *content* — but not its *context*: not the ref(s) that point at
it, not whether `HEAD` is attached or detached, not the index, not the worktree,
not the operation in flight (a merge, rebase, or bisect leaves `.git` in a mode
that no object describes), and not config or remotes. From a commit sha you can
build a child commit, but you cannot reconstruct the next *invocation* —
`commit`, `branch`, and `checkout` all depend on state that lives outside the
log.

That gap is exactly why git needs refs, `HEAD`, the index, and the `.git/*` mode
files as separate structures, and why our model needs a reference side table and
an explicit cursor. The log is self-describing about content and silent about
context.

______________________________________________________________________
# The two trees

"Map a git repository tree to an in-memory tree" hides a fork in the road. Git
has at least two trees, and `stree` can model both, but they map differently.

1. **Commit tree — the commit graph.** Nodes are commits; edges are parents;
   a ref is a name on a node. Residue = the state at that commit.
2. **State tree — the path listing.** Nodes are path components; edges are
   containment. Residue = the file/directory *listing* (names, modes, oids) at a
   commit. It is read from git **tree objects**, never from the filesystem.

They compose: a **commit node's value points at a state tree**, and selecting a
commit selects which listing is current. The **commit tree is the subject of
this tool** — it is what "branch state" and "navigate to any node" refer to, and
what the stree visualization draws. The **state tree is necessary** — you cannot
talk about a commit without naming its files — but it is rendered with a
conventional tree view (expand/collapse directories, list files), not the stree
machinery.

The **index is out of scope** — we never stage, and we never track uncommitted
work. The **worktree is never touched**: history is built from objects, and
navigation *scouts* a target node's state from the object database rather than
materializing it (see *Scouting a move*, below). The tool reads git objects and
writes git objects, and every write goes through plumbing rather than porcelain.

A note on "head": the **commit tree** is the whole graph, **`HEAD`** is one
cursor in it, and **heads** (`refs/heads/*`) are the branch names on it. Three
different things that share a word.

______________________________________________________________________
# Scope and limits: metadata, never contents

The tool is deliberately blind to file contents. It shows directories and
filenames, and file metadata only when it is cheap to obtain. It never reads,
transports, or displays a blob's bytes.

Allowed — cheap metadata:

- paths and names (`git ls-tree -r`, `--name-only`)
- entry type and mode: `040000` tree, `100644` blob, `100755` executable,
  `120000` symlink, `160000` gitlink/submodule
- object id (sha) — an opaque name, not a body
- blob size, via `git ls-tree -l` (the size is in the object header; no content
  read)
- commit metadata: parents, author, committer, dates, message (`git log
  --format=...`)
- change *names*: `git diff --name-status`, `git log --name-status`
- ref names and oids (`git for-each-ref`)

Forbidden — contents:

- `git cat-file blob`, `git show <commit>:<path>`, `git show <blob>`
- `git diff` without `--name-status`/`--name-only` (the default emits patch text)
- `git log -p`, `git blame`, `git grep`
- any read of a worktree file's *contents*
- any use of the index (staging)

Two consequences for the model. First, a commit node's residue is a *listing*,
not a working directory: `residue(node)` is the set of paths with their modes and
oids, and the reducer folds listings (apply a name-status delta), never blob
bytes. Second, the tool's *writes* never stage into the index or mutate the
working directory: everything that does — `add`, `rm`, `mv`, porcelain `commit`,
`reset --hard`, `clean`, `stash` — is off the table for writing, and every write
goes through plumbing instead. Navigation is the one extra read: it *scouts* the
target node with `ls-tree` — a listing from the object database, never contents;
see *Scouting a move*, below.

______________________________________________________________________
# Master table: git operation ↔ stree operation

Plumbing is given where it clarifies the mechanism. "Append" means a new
immutable node; "move" means relocating a reference (a branch leaf or a ref).

## Read state

| git | plumbing | stree |
|-----|----------|-------|
| `git init` | create `.git` | `stree(root)` |
| `git rev-parse HEAD` | resolve ref | current node / `getLeaf()` |
| `git rev-parse <ref>` | resolve ref | `nodeByNumber(-i)` (branch leaf) |
| `git for-each-ref` | list refs | `branches[]` |
| `git rev-list --all` | all commits | `nodes[]` |
| `git log` | walk parents | walk `node.parent` / `nodePath(node)` |
| `git log --graph` | the DAG | the tree itself; `formatSTree` |
| `git show <c>` | commit + `--name-status` | `residue(node)` (fold root→node) |
| `git cat-file -t/-s <o>` | object type/size | `node.value` |
| `git ls-tree -r -l <c>` | paths + modes + sizes | descendants of the state-tree node |
| `git diff --name-status A B` | two trees | `residue(A)` vs `residue(B)` |
| `git merge-base A B` | common ancestor | nearest shared node on two `nodePath`s |
| `git describe` | nearest tag | reverse walk with a predicate |
| `git reflog` | ref movements | `nodes[]` in `id` order |

## Navigate (to any node)

Navigation is a **model** operation — a cursor move. It runs no git command of
its own; the target's state is *scouted* with `ls-tree` (see *Scouting a move*,
below), never materialized.

| git | mechanism | stree |
|-----|-----------|-------|
| (move the cursor) | model only — no git command | set the current node |
| `git rev-parse <ref>` | resolve a name to a node | side table `Map<name, node>` |
| `git switch <branch>` | set cursor to that ref's node | cursor = `refs[name]` |
| detached `HEAD` (concept) | cursor = node, no name | cursor = node, no label |
| `git branch <b>` | `update-ref` (no worktree) | fork: new branch at the node |
| `git reset --soft <c>` | `update-ref` only | move the branch leaf |
| `git tag <t>` | `update-ref` | a name bound to a node (side table) |

## Operate (plumbing only)

| git (plumbing) | stree |
|----------------|-------|
| `git hash-object -w --stdin` | `add(blobValue)` — a new blob node |
| `git mktree` | `addAll(entries, treeNode)` — a listing node |
| `git commit-tree <tree> -p <parent>` | `add(commitValue, parentNode)` |
| `git update-ref refs/heads/X <oid>` | point the name; move the branch leaf |
| `git merge` | `commit-tree` with a second `-p` (see *merge*, above) |
| `git cherry-pick` / `revert` | rebuild the tree in memory, then `commit-tree` |
| `git clone` | `fromArray` / `fromString` |
| `git fetch` / `git push` | object transfer (`fetch-pack` / `send-pack`) |
| `git gc` | compact `nodes[]`, drop unreachable |

Porcelain that assumes an index or worktree — `add`, `rm`, `mv`, `commit` (as a
convenience), `checkout`, `restore`, `reset --hard`, `clean`, `stash` — is not
used.

______________________________________________________________________
# Operating without a worktree

Porcelain is a convenience layer over plumbing, and most of its convenience
assumes an index and a working directory. Since we want neither, we use the
plumbing directly — and it turns out to be a *better* fit for the append-only
model:

- `git hash-object -w` writes a blob and returns its oid — a pure `add`.
- `git mktree` writes a tree from `mode type oid name` entries — another `add`,
  one level up.
- `git commit-tree` writes a commit from a tree, parent(s), and a message — the
  `add(value, parent)` that grows the commit tree.
- `git update-ref` moves a name — a reference move, and nothing else.

A commit is therefore three appends and a reference move, with no worktree and
no index anywhere in the picture. This is why the correspondence is so clean:
plumbing *is* the stree model, expressed in git's vocabulary. (This holds for
*writes*. Navigation is a read-only scout, next.)

______________________________________________________________________
# Scouting a move: navigation via `ls-tree`

Navigation is a model cursor move, and the state at the target is *scouted* from
the object database rather than materialized on disk. We chose the `ls-tree`
way: before (or instead of) moving the cursor, ask git what the target looks
like.

```
git ls-tree -r -l <target>                 # paths, modes, sizes
git diff --name-status <current> <target>  # what changes between them
```

Both read objects only. The worktree is never touched, the index is never
touched, and no content is ever read — the scout returns names, modes, and sizes,
exactly the listing the residue already models. It is a **preview of a move**,
and it keeps navigation pure: nothing on disk changes, so the move can be taken
or abandoned freely.

This is the event pattern again. Navigation emits a `navigate` event; a scout
subscribes and fills in the target's listing and delta for whoever is watching —
the visualization, the file browser, an external tool. One operation, many
consumers, no side effects.

Materializing the worktree (`checkout`, `checkout-index`) is therefore *not* on
the table. We get the filesystem information that matters — what the tree at that
node contains — without writing a byte of it.

______________________________________________________________________
# The mechanics, precisely

- **node = object.** `add(value)` writes one immutable value; the returned node
  is the reference. In git terms, `add` is `hash-object -w` plus linkage.
- **parent = parent.** `add(value, parent)` is `commit-tree` against `parent`.
- **residue = listing.** If each commit node's `value` is a *name-status delta*
  from its parent, then `residue(node)` — the fold from root to node — is the
  state tree at that commit: paths, modes, and oids, never blob bytes. This
  mirrors packfiles, which also store deltas and reconstruct by walking a chain.
  If instead the value is a full tree oid, the reducer is "replace" and the
  residue is that tree's listing.
- **branches[] = tips.** Each entry is the leaf of one structural branch, i.e.
  one commit line, and the entries together are the complete frontier.
  `addLeaf(value, node)` commits to the end of the branch that `node` is on —
  this is `git commit` on the branch you are standing on, addressed by any of
  its nodes. Git refs are the *named* version of this: a subset of positions,
  kept in a side table, since several names may share one position and some
  positions may have no name.
- **nodeByNumber(-i) = a ref.** Negative indices resolve to branch leaves, so
  `-1`, `-2`, … address tips the way refs do.
- **nodePath = log; toArray = pack.** `nodePath(node)` is the ancestry chain
  (`git log`), and `toArray()` is the serialization (`git clone` / packfile).

______________________________________________________________________
# Where the shapes differ

Five impedance mismatches, each with a decision to make.

1. **Merge is multi-parent; stree is single-parent.** Git history is a DAG;
   `stree` is a tree. A merge commit has ≥2 parents and no single fold defines
   its residue. Options: (a) *linearize on the first parent* and record the
   other parents inside the node's value; (b) *extend stree* with multi-parent
   nodes whose residue reduces over all parent residues; (c) treat a merge as a
   `combine` of the branch residues. This is the single biggest decision.

2. **Refs are names; branches are structure.** `branches[]` is derived from the
   *shape* of the tree (every fork starts a branch). Git refs are *names* that
   can point at any commit, many to one (a tag and a branch and `HEAD` can all
   name the same node). So refs live in a **side table** `Map<name, node>`, and
   `branches[]` is the set of distinct tips. `formatSTree`'s rows are lineages,
   not ref names. (Resolved in *Branch naming*, below.)

3. **HEAD is a cursor, not a leaf.** `lastNode` is "most recently added," which
   is not "where I am." Navigation needs an explicit cursor independent of both
   `lastNode` and `branches[]` — which is also exactly what detached HEAD is.

4. **Content addressing.** Git dedupes by hash: two identical blobs are one
   object. `stree` keys by insertion id, so identical values become distinct
   nodes unless we add a hash→node index. A `Map<sha, node>` gives us dedupe
   and O(1) lookup, and makes `nodeByNumber` a fallback rather than the identity.

5. **Index and worktree are extra layers — and out of scope.** Git normally
   carries three trees (HEAD, index, worktree); we use only the object database
   and refs. Skipping the other two is not a loss: it is what lets every write be
   a plumbing append (`hash-object`, `mktree`, `commit-tree`, `update-ref`)
   instead of a porcelain command that mutates the filesystem. This is the
   [adding](/lab/adding.md) pattern applied to git.

______________________________________________________________________
# Branch naming: git needs a name, stree does not

This is impedance #2 made concrete, and it has a clean resolution.

An STree branch has no name. `branchIndex` is *derived from shape*: the first
child continues its parent's branch, every later child starts a new one. A
branch is identified by that integer and by its leaf node; `addLeaf(value, node)`
addresses it through any node on it. Nothing in the structure is a string.

Git refs are the opposite: a name is the only handle a human uses, it must be
unique within its namespace and satisfy `git check-ref-format`, and it is
entirely external to the commit objects. The same commit can be named by a
branch, a tag, and `HEAD` at once; it can also be named by nothing (dangling).

## Names are a side table

The bridge is one map, owned by git, never by the stree:

```
refs: Map<string, node>          // name -> a position in the log
```

- **Read:** for each `for-each-ref` entry, `refs[name] = nodeForOid(oid)`.
- **Commit on branch X:** `n = add(value, refs['X'])`, then `refs['X'] = n`.
- **Create branch X at node n:** `refs['X'] = n`. No stree change.
- **Delete or rename:** drop or move the key. The nodes remain — append-only.
- **Detached HEAD:** the cursor points at a node with no name. Legal, and the
  *default* for a freshly navigated cursor.

Two refs at one node, a ref at an interior node, a node with no ref — all fall
out of `Map<name, node>`. A `branchIndex` is not needed to name a branch. If we
ever want a name attached to a *lineage* rather than a position, `branchIndex`
is a stable lineage id (extending a branch keeps its index), so
`Map<name, branchIndex>` is the alternative — but `Map<name, node>` is the
faithful one, because git refs move to arbitrary positions.

## Names are minted lazily, never by navigation

The important discipline: **navigation must not create refs.** Moving the cursor
through the commit tree is a read; it must not write names into the repository
as a side effect. A name is created only by an operation that asks for one.

So the cursor is anonymous (detached) by default, and a name is supplied at the
moment git demands one:

| operation | needs a name? |
|-----------|---------------|
| read, navigate, diff, log | no |
| commit (detached) | no — git commits fine with no branch |
| create / point a branch (`update-ref`) | yes |
| push / set upstream | yes |

When a name is required and none exists, the options are to **prompt** the user
or to **mint** one from the fork point (e.g. `simpatico/<short-sha>`, or a slug
of the first commit message), sanitized to `check-ref-format` and checked for
collisions. Prompting is the honest default; minting is a convenience.

The stree stays name-free throughout. Names are a *labeling* on top of it —
exactly the side table called for in impedance #2, and exactly the [adding]
discipline: the log (nodes) is the truth, and the name is a mutable reference
that can be added, moved, or dropped without rewriting anything.

______________________________________________________________________
# Mapping to the three phases

The phases in the original brief line up with the table above.

| phase | question | git | stree |
|-------|----------|-----|-------|
| **read** | what is the state? | `log`, `for-each-ref`, `ls-tree` | build the tree, compute `residues()` |
| **navigate** | where am I? | `rev-parse`; `ls-tree` to scout | move the cursor; scout the target |
| **operate** | how do I change it? | `hash-object`, `mktree`, `commit-tree`, `update-ref` | `add` nodes, fork branches, move leaves |

______________________________________________________________________
# Executable check

The claim "residue = state, fork = new branch, branches = tips" is testable
without touching a repository. Build a tiny commit graph as an `stree` whose
reducer applies each commit's delta, then read the state back. (The values here
are abstract state, not listings; the shape is what matters.)

```js
import {stree} from '/lib/simpatico.js';

// A commit is a delta plus a message. The reducer is "apply the delta".
const apply = (state, commit) => ({...state, ...commit.changes});
const s = stree({}, apply);

// main: init -> add b -> add c
const c0 = s.add({changes: {a: 1}, msg: 'init'});
const c1 = s.add({changes: {b: 2}, msg: 'add b'});
const c2 = s.add({changes: {c: 3}, msg: 'add c'});

// fork from c1 (a non-leaf => a new branch), like `git switch -c feature c1`
const c3 = s.add({changes: {d: 4}, msg: 'add d'}, c1);

// residue(node) is the state at that commit
assertEquals({a: 1, b: 2, c: 3}, c2.residue, 'main tip state');
assertEquals({a: 1, b: 2, d: 4}, c3.residue, 'feature tip state');

// the older node is untouched: appending never rewrites the past
assertEquals({a: 1, b: 2}, c1.residue, 'c1 still reads as it did');

// branches[] is the set of tips; the ref names live beside the tree
assertEquals(
  ['add c', 'add d'],
  s.branches.map((n) => n.value.msg),
  'one leaf per structural branch',
);

// nodeByNumber(-i) addresses a tip the way a ref does
assertEquals(c3, s.nodeByNumber(-1), 'the second branch leaf');
```

The merge mismatch is visible here too: there is no way to give a node two
parents. Resolving that is the first open question below.

______________________________________________________________________
# Content addressing (resolved)

Yes — but it does not make the tree *isomorphic* to the object database, and it
is not mainly about saving memory. It is required for correctness once we walk
more than one ref.

`main` and `feature` share a prefix of history. Walking both, we reach the same
commits twice. Without an index we would add two nodes for one commit, and the
tree would be wrong. So the reader keeps:

```
nodes: Map<oid, node>     // commit oid -> stree node
```

- **Lookup.** A ref's oid, or a parent's oid, resolves to a node in O(1) —
  `git rev-parse` becomes a map get.
- **Dedupe.** A commit already in the map is reused, never re-added. Its parent
  is the same wherever it is reached from, so reuse is consistent.
- **Storage.** The oid lives in the node's value (`{oid, delta, parents}`),
  because the value is a delta, not the object.

What it does *not* buy is isomorphism. Git's commit graph is a DAG; our tree is a
tree, because a merge is linearized onto its first parent (the second parent
lives in metadata). The map gives a faithful *homomorphism* — every commit one
node, shared history shared — not a bijection. That is as close as a tree comes
to a DAG, and it is enough.

Blobs and trees need no index here: the state tree is a listing folded from
deltas, not a graph of tree objects. If we ever expose the full object graph, the
same `Map<oid, node>` extends to it unchanged.

______________________________________________________________________
# Where this leaves us

Everything above is settled: the **commit tree is primary**, the **state tree is
a listing**, **contents and the index are out of scope**, the **worktree is
never touched**, **navigation scouts with `ls-tree`**, a **node holds a delta**,
and a **merge is a first parent plus a git-resolved delta**.

The three litmd modules follow: the secure terminal, the typed git service, and
the stree visualization.
