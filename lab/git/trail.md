---
title: Trail (Change Objects)
date: 2026-02-20
description: The operate model — change objects, a trail of collisions, and the pure fold from a base listing to a new state, plus the git-backed tree/commit writes. One commit per trail; the same object may be hit more than once.
---

# Trail (Change Objects)

This is the operate half of the git tool, kept pure where it can be. A **trail**
is an ordered list of **change objects** — the things the free end of the
two-ended tool collides with. The trail folds over the tool's working state, and
then becomes one commit.

The rules, from the [demo](/lab/git/demo.md):

- a **collision commits immediately** — there is no staging step;
- the **trail is one commit**, however many objects it hits;
- the **same object may be hit more than once** (hit "append a line" twice, get
  two lines);
- the tool only ever writes **content it authored** — it never reads a file it
  did not write.

See:
[demo](/lab/git/demo.md),
[service](/lab/git/service.md),
[adding](/lab/adding.md).

______________________________________________________________________
# The state

The tool carries two maps:

- **`listing`** — the tree so far: `path -> {mode, oid}`. The base is the
  parent commit's `ls-tree` output; changes add to it.
- **`contents`** — the text the tool has authored: `path -> string`. Only these
  files are hashed when the trail commits; every other path keeps its base oid.

That split is what keeps the metadata-only rule honest: the tool holds content
it wrote, and everything else stays an opaque `oid`.

______________________________________________________________________
# The module

```js
/// @module git-trail

/** A change object: a kind plus its fields. */
export const change = (kind, fields = {}) => ({kind, ...fields});

/** A trail builder: an ordered list of collisions (an object may be hit twice). */
export const trail = (changes = []) => {
  const list = [...changes];
  return {
    hit(next) { list.push(next); return this; },
    get changes() { return list; },
    get length() { return list.length; },
  };
};

/**
 * Apply one change to the working state. Pure: returns a new state.
 * @param {{listing: object, contents: object}} state
 * @param {object} change
 */
export const applyChange = (state, change) => {
  const listing = {...state.listing};
  const contents = {...state.contents};
  switch (change.kind) {
    case 'create-file':
      contents[change.file] = change.text ?? '';
      listing[change.file] = {mode: change.mode ?? '100644', oid: null};
      break;
    case 'append-line': {
      const existing = contents[change.file] ?? '';
      const separator = existing && !existing.endsWith('\n') ? '\n' : '';
      contents[change.file] = `${existing}${separator}${change.text ?? ''}\n`;
      listing[change.file] = {mode: change.mode ?? '100644', oid: null};
      break;
    }
    case 'delete-file':
      delete contents[change.file];
      delete listing[change.file];
      break;
    case 'rename-file':
      if (listing[change.from]) { listing[change.to] = listing[change.from]; delete listing[change.from]; }
      if (contents[change.from] !== undefined) {
        contents[change.to] = contents[change.from];
        delete contents[change.from];
      }
      break;
    case 'mkdir':
      break; // git trees are implicit; an empty directory is not representable
    default:
      throw new Error(`unknown change kind: ${change.kind}`);
  }
  return {listing, contents};
};

/** Fold a trail over a state. */
export const applyTrail = (state, changes) => changes.reduce(applyChange, state);

/**
 * The state a trail produces from a base listing and the tool's working set.
 * `contents` carries across trails, so appending to a file the tool authored in
 * an earlier trail still has its text (the tool never reads it back from git).
 */
export const trailState = (baseListing, changes, contents = {}) =>
  applyTrail({listing: {...baseListing}, contents: {...contents}}, changes);

/** Human description of one change, for the UI. */
export const describeChange = (change) => {
  switch (change.kind) {
    case 'create-file': return `create ${change.file}`;
    case 'append-line': return `append to ${change.file}`;
    case 'delete-file': return `delete ${change.file}`;
    case 'rename-file': return `rename ${change.from} → ${change.to}`;
    case 'mkdir': return `mkdir ${change.dir}`;
    default: return change.kind;
  }
};

/** The name-status delta between a base listing and a state's listing. */
export const diffState = (base, state) => {
  const changes = [];
  const paths = new Set([...Object.keys(base), ...Object.keys(state.listing)]);
  for (const path of paths) {
    const inBase = path in base;
    const inState = path in state.listing;
    if (inBase === inState && base[path]?.oid === state.listing[path]?.oid) continue;
    if (!inBase) changes.push({status: 'A', path});
    else if (!inState) changes.push({status: 'D', path});
    else changes.push({status: 'M', path});
  }
  return changes;
};

/** Normalize `git ls-tree` output into a listing: path -> {mode, oid}. */
export const listingFromLsTree = (entries) =>
  Object.fromEntries(entries.map((entry) => [entry.path, {mode: entry.mode, oid: entry.oid}]));

/**
 * Write a tree from a flat listing (path -> {mode, oid}), recursing into
 * directories with `mktree`. Returns the root tree oid.
 */
export const writeTree = async (git, listing) => {
  const root = {};
  for (const [path, entry] of Object.entries(listing)) {
    const parts = path.split('/');
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      node[parts[i]] = node[parts[i]] ?? {children: {}};
      node = node[parts[i]].children;
    }
    node[parts.at(-1)] = {entry};
  }

  const write = async (node) => {
    const entries = [];
    for (const [name, value] of Object.entries(node)) {
      if (value.entry) {
        const mode = value.entry.mode;
        const type = mode === '160000' ? 'commit' : 'blob';
        entries.push({mode, type, oid: value.entry.oid, name});
      } else {
        const oid = await write(value.children);
        entries.push({mode: '040000', type: 'tree', oid, name});
      }
    }
    return git.mktree({entries});
  };

  return write(root);
};

/**
 * Turn a trail into a commit: apply it to the base listing, hash the authored
 * files, write the tree, commit, and (optionally) move a ref.
 *
 * @param {object} git  a git service client
 * @param {object} options {base, contents, changes, parents, message, author, ref}
 * @returns {Promise<{commit, tree, listing, contents}>}
 *   `contents` is the updated working set — carry it into the next trail.
 */
export const trailToCommit = async (git, {
  base = {}, contents = {}, changes = [], parents = [], message = 'trail', author, ref,
} = {}) => {
  const state = trailState(base, changes, contents);

  const listing = {...state.listing};
  for (const [path, content] of Object.entries(state.contents)) {
    const oid = await git.hashObject({content});
    listing[path] = {mode: listing[path]?.mode ?? '100644', oid};
  }

  const tree = await writeTree(git, listing);
  const commit = await git.commitTree({tree, parents, message, author, committer: author});
  if (ref) await git.updateRef({ref, oid: commit});
  return {commit, tree, listing, contents: state.contents};
};
```

______________________________________________________________________
# Verification: the pure fold

The state fold is pure, so it runs here in the browser.

```js
import {change, trail, applyTrail, trailState, describeChange, diffState}
  from './trail.md?module=git-trail';

// A trail is an ordered list; hitting the same object twice appends twice.
const t = trail()
  .hit(change('create-file', {file: 'a.txt', text: 'one'}))
  .hit(change('append-line', {file: 'a.txt', text: 'two'}))
  .hit(change('append-line', {file: 'a.txt', text: 'three'}));

const state = trailState({}, t.changes);
assertEquals('one\ntwo\nthree\n', state.contents['a.txt'], 'three collisions, one file');
assertEquals(3, t.length, 'the trail remembers every hit');
assertEquals([{mode: '100644', oid: null}], [state.listing['a.txt']]);

// delete and rename are pure too
const deleted = trailState(state.listing, [change('delete-file', {file: 'a.txt'})]);
assertEquals({}, deleted.listing, 'a delete removes the path');

const renamed = trailState(
  state.listing,
  [change('rename-file', {from: 'a.txt', to: 'b.txt'})],
  state.contents,
);
assertEquals(undefined, renamed.listing['a.txt']);
assertEquals('one\ntwo\nthree\n', renamed.contents['b.txt'], 'content follows the rename');

assertEquals(['create a.txt', 'append to a.txt'], [
  describeChange(change('create-file', {file: 'a.txt'})),
  describeChange(change('append-line', {file: 'a.txt'})),
]);

// diffing a base against a state gives the name-status delta
const delta = diffState(
  {'a.txt': {mode: '100644', oid: 'x'}, 'gone.txt': {mode: '100644', oid: 'y'}},
  {listing: {'a.txt': {mode: '100644', oid: 'z'}, 'new.txt': {mode: '100644', oid: 'w'}}},
);
assertEquals(
  [{status: 'A', path: 'new.txt'}, {status: 'D', path: 'gone.txt'}, {status: 'M', path: 'a.txt'}].sort((a, b) => a.path.localeCompare(b.path)),
  delta.sort((a, b) => a.path.localeCompare(b.path)),
);
```

______________________________________________________________________
# Turning a trail into a commit

`writeTree` builds nested trees from a flat listing; `trailToCommit` hashes the
authored files, writes the tree, commits, and moves a ref. Both run over the
[service](/lab/git/service.md), so they work locally or through the terminal.

```js
///
const base = listingFromLsTree(await git.lsTree({rev: parentOid}));
const {commit} = await trailToCommit(git, {
  base,
  changes: [
    change('create-file', {file: 'notes/hello.txt', text: 'hi'}),
    change('append-line', {file: 'notes/hello.txt', text: 'again'}),
  ],
  parents: [parentOid],
  message: 'add a note',
  author: {name: 'Simpatico', email: 'hello@simpatico.io'},
  ref: 'refs/heads/main',
});
```

The node-side behavior — a real trail built into a real commit against a temp
repository, with the base listing preserved — is covered in
`test/git-trail.test.js`.
