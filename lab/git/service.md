---
title: Git Service
date: 2026-02-20
description: Module two — git as a typed service. Transport-agnostic operations that build argv (never a shell), parse structured JSON, and run over the terminal or locally. Reads the object database and refs; writes through plumbing only; never touches contents.
---

# Git Service

Module two turns the [terminal](/lab/git/terminal.md) into a **typed git
service**. The terminal carries argv and streams bytes; this layer decides *which*
git commands exist, builds their arguments, and parses their output into JSON.

It is **transport-agnostic**: every operation takes a `run(args, options)`
function. Over the terminal that's an `exec` round-trip; in a test it's a local
`spawn`. The parsers are pure, so they run in the browser.

See:
[correspondence](/lab/git/correspondence.md),
[reducer](/lab/git/reducer.md),
[terminal](/lab/git/terminal.md).

______________________________________________________________________
# The rules it obeys

- **Argv, never a shell.** Each op is an array of arguments handed to `run`; the
  terminal spawns them with `shell: false`.
- **Object database and refs only.** No worktree, no index. Writes go through
  plumbing (`hash-object`, `mktree`, `commit-tree`, `update-ref`,
  `merge-tree`).
- **Metadata, never contents.** `ls-tree` and `cat-file -t/-s` read names, modes,
  oids, and sizes. No blob bytes are read or returned.
- **Structured output.** Every op returns plain JSON, so the same result feeds
  the reducer, the visualization, and the UI.

______________________________________________________________________
# The JSON convention

A request names an operation and its arguments; a response is `ok` with a
result, or an error.

```json
{ "op": "lsTree", "rev": "HEAD", "recursive": true }
```

```json
{ "ok": true, "result": [ { "mode": "100644", "type": "blob", "oid": "…", "size": 6, "path": "hello.txt" } ] }
```

```json
{ "ok": false, "error": { "message": "git rev-parse … failed (128): …", "code": 128 } }
```

______________________________________________________________________
# The module

The leading `///` means litmd renders this without executing it; the reflector
compiles it at `service.md?module=git-service`.

```js
/// @module git-service

// ---------------------------------------------------------------------------
// Parsers (pure)
// ---------------------------------------------------------------------------

/** `git for-each-ref` -> [{name, oid, type, head}]. */
export const parseRefs = (stdout) =>
  stdout.split('\n').filter(Boolean).map((line) => {
    const [name, oid, type, head] = line.split('\t');
    return {name, oid, type, head: head === '*'};
  });

/** `git log --format=%H%x09%P%x09%T%x09%an%x09%ae%x09%at%x09%s` -> commits. */
export const parseLog = (stdout) =>
  stdout.split('\n').filter(Boolean).map((line) => {
    const [oid, parents, tree, author, email, timestamp, subject] = line.split('\t');
    return {
      oid, tree, author, email,
      parents: parents ? parents.split(' ').filter(Boolean) : [],
      timestamp: Number(timestamp),
      subject,
    };
  });

/** `git ls-tree -z -r -l` -> [{mode, type, oid, size, path}]. */
export const parseLsTree = (stdout) =>
  stdout.split('\0').filter(Boolean).map((record) => {
    const [meta, ...rest] = record.split('\t');
    const [mode, type, oid, size] = meta.split(/\s+/);
    return {
      mode, type, oid,
      size: size === '-' || size === undefined ? null : Number(size),
      path: rest.join('\t'),
    };
  });

/** `git diff --name-status` -> [{status, path, from?}]. */
export const parseNameStatus = (stdout) =>
  stdout.split('\n').filter(Boolean).map((line) => {
    const parts = line.split('\t');
    const status = parts[0];
    if (status.startsWith('R') || status.startsWith('C')) {
      return {status, from: parts[1], path: parts[2]};
    }
    return {status, path: parts[1]};
  });

/** `git merge-tree --write-tree` -> {tree, conflicts}. */
export const parseMergeTree = (stdout) => {
  const lines = stdout.split('\n');
  const conflicts = [];
  for (const line of lines.slice(1)) {
    const match = /^CONFLICT \([^)]*\):.*\bin (.+)$/.exec(line);
    if (match) conflicts.push(match[1].trim());
  }
  return {tree: (lines[0] || '').trim(), conflicts};
};

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

const LOG_FORMAT = '%H%x09%P%x09%T%x09%an%x09%ae%x09%at%x09%s';

/**
 * Build a typed git client.
 *
 * @param {object} options
 * @param {(args: string[], options?: object) => Promise<{code, stdout, stderr}>} options.run
 *   runs `git <args>`; `options` may carry `cwd`, `input`, `env`
 * @param {string} [options.repo]  the working directory for every command
 */
export const createGit = ({run, repo = '.'} = {}) => {
  if (typeof run !== 'function') throw new Error('createGit needs a run(args, options) function');

  const git = async (args, options = {}) => {
    const {code, stdout, stderr} = await run(args, {cwd: repo, ...options});
    if (code !== 0) {
      const error = new Error(
        `git ${args.join(' ')} failed (${code}): ${(stderr || '').trim()}`,
      );
      error.code = code;
      error.stderr = stderr;
      throw error;
    }
    return stdout;
  };

  const ops = {
    /** Resolve a ref or revision to an oid. */
    revParse: async ({rev}) => (await git(['rev-parse', '--verify', rev])).trim(),

    /** Every ref, with its oid and type. */
    forEachRef: async () =>
      parseRefs(await git([
        'for-each-ref',
        '--format=%(refname)%09%(objectname)%09%(objecttype)%09%(HEAD)',
      ])),

    /** Commit metadata, newest first. */
    log: async ({rev = 'HEAD', limit = 50, all = false} = {}) => {
      const args = ['log', `--format=${LOG_FORMAT}`, '-n', String(limit)];
      if (all) args.push('--all');
      else args.push(rev);
      return parseLog(await git(args));
    },

    /** One commit's metadata. */
    show: async ({rev = 'HEAD'} = {}) =>
      parseLog(await git(['show', '-s', `--format=${LOG_FORMAT}`, rev]))[0],

    /** The state tree at a commit: paths, modes, oids, sizes. No bytes. */
    lsTree: async ({rev = 'HEAD', path = null, recursive = true, long = true} = {}) => {
      const args = ['ls-tree', '-z'];
      if (recursive) args.push('-r');
      if (long) args.push('-l');
      args.push(rev);
      if (path) args.push('--', path);
      return parseLsTree(await git(args));
    },

    /** Object type, without reading its body. */
    catFileType: async ({oid}) => (await git(['cat-file', '-t', oid])).trim(),

    /** Object size, from the header, without reading its body. */
    catFileSize: async ({oid}) => Number((await git(['cat-file', '-s', oid])).trim()),

    /** Changed names between two commits. */
    diffNameStatus: async ({from, to}) =>
      parseNameStatus(await git(['diff', '--name-status', from, to])),

    /** The merge base of two commits. */
    mergeBase: async ({a, b}) => (await git(['merge-base', a, b])).trim(),

    // -- writes (plumbing only) -------------------------------------------

    /** Write a blob; returns its oid. */
    hashObject: async ({content}) =>
      (await git(['hash-object', '-w', '--stdin'], {input: content})).trim(),

    /** Write a tree from `{mode, type, oid, name}` entries; returns its oid. */
    mktree: async ({entries}) => {
      const input = entries
        .map((e) => `${e.mode} ${e.type} ${e.oid}\t${e.name}`)
        .join('\n') + '\n';
      return (await git(['mktree'], {input})).trim();
    },

    /** Write a commit; returns its oid. */
    commitTree: async ({tree, parents = [], message = '', author = {}, committer = {}}) => {
      const args = ['commit-tree', tree];
      for (const parent of parents) args.push('-p', parent);
      args.push('-m', message);
      const env = {};
      for (const [key, value] of [
        ['GIT_AUTHOR_NAME', author.name], ['GIT_AUTHOR_EMAIL', author.email],
        ['GIT_AUTHOR_DATE', author.date],
        ['GIT_COMMITTER_NAME', committer.name], ['GIT_COMMITTER_EMAIL', committer.email],
        ['GIT_COMMITTER_DATE', committer.date],
      ]) {
        if (value) env[key] = value;
      }
      return (await git(args, {env})).trim();
    },

    /** Point a ref at an oid, or delete it. */
    updateRef: async ({ref, oid, delete: remove = false}) => {
      if (remove) await git(['update-ref', '-d', ref]);
      else await git(['update-ref', ref, oid]);
      return {ref, oid: remove ? null : oid};
    },

    /**
     * Merge two commits into a tree, with no worktree or index. `merge-tree`
     * exits 1 when the merge has conflicts — the tree is still written — so 0
     * and 1 are both success, and only 2 (or spawn failure) is an error.
     */
    mergeTree: async ({a, b}) => {
      const {code, stdout, stderr} = await run(['merge-tree', '--write-tree', a, b], {cwd: repo});
      if (code > 1) {
        const error = new Error(
          `git merge-tree failed (${code}): ${(stderr || '').trim()}`,
        );
        error.code = code;
        throw error;
      }
      return parseMergeTree(stdout);
    },
  };

  return {
    git,
    ...ops,
    /** The JSON convention: `{op, ...args}` -> `{ok, result}` / `{ok, error}`. */
    async dispatch(request) {
      const {op, ...args} = request ?? {};
      const operation = ops[op];
      if (!operation) return {ok: false, error: {message: `unknown op: ${op}`}};
      try {
        return {ok: true, result: await operation(args)};
      } catch (error) {
        return {ok: false, error: {message: error.message, code: error.code}};
      }
    },
  };
};

// ---------------------------------------------------------------------------
// Runners
// ---------------------------------------------------------------------------

/**
 * Run git locally with `spawn` (Node). No shell.
 * @returns {(args: string[], options?: object) => Promise<{code, stdout, stderr}>}
 */
export const createLocalRunner = ({git: binary = 'git'} = {}) => async (args, {cwd, input, env} = {}) => {
  const {spawn} = await import('node:child_process');
  return await new Promise((resolve) => {
    const child = spawn(binary, args, {
      cwd,
      env: env ? {...process.env, ...env} : process.env,
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    if (input !== undefined) child.stdin.end(input);
    child.on('error', (error) => resolve({code: -1, stdout, stderr: stderr + error.message}));
    child.on('close', (code) => resolve({code, stdout, stderr}));
  });
};

/**
 * Run git through a terminal session. The session must expose
 * `exec(cmd, args, options) -> id` and `onMessage(handler) -> unsubscribe`.
 */
export const createTerminalRunner = (session, {cmd = 'git'} = {}) =>
  (args, {cwd, input, env} = {}) => new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let off = () => {};
    const id = session.exec(cmd, args, {cwd, input, env});
    off = session.onMessage((message) => {
      if (message.id !== id) return;
      switch (message.type) {
        case 'stdout': stdout += message.data; break;
        case 'stderr': stderr += message.data; break;
        case 'exit': off(); resolve({code: message.code, stdout, stderr}); break;
        case 'denied': off(); resolve({code: 1, stdout, stderr: stderr + (message.reason || 'denied')}); break;
        case 'error': off(); resolve({code: -1, stdout, stderr: stderr + message.message}); break;
      }
    });
  });
```

______________________________________________________________________
# Verification: the parsers

The parsers are pure, so they run here in the browser.

```js
import {parseRefs, parseLog, parseLsTree, parseNameStatus, parseMergeTree}
  from './service.md?module=git-service';

assertEquals(
  [
    {name: 'refs/heads/main', oid: 'abc', type: 'commit', head: true},
    {name: 'refs/tags/v1', oid: 'def', type: 'tag', head: false},
  ],
  parseRefs('refs/heads/main\tabc\tcommit\t*\nrefs/tags/v1\tdef\ttag\t'),
);

assertEquals(
  [{
    oid: 'c1', tree: 't1', author: 'A', email: 'a@e',
    parents: ['p1', 'p2'], timestamp: 100, subject: 'hello',
  }],
  parseLog('c1\tp1 p2\tt1\tA\ta@e\t100\thello'),
);

assertEquals(
  [
    {mode: '100644', type: 'blob', oid: 'b1', size: 6, path: 'hello.txt'},
    {mode: '040000', type: 'tree', oid: 't1', size: null, path: 'sub'},
  ],
  parseLsTree('100644 blob b1 6\thello.txt\x00040000 tree t1 -\tsub\x00'),
);

assertEquals(
  [{status: 'M', path: 'a.txt'}, {status: 'R100', from: 'b.txt', path: 'c.txt'}],
  parseNameStatus('M\ta.txt\nR100\tb.txt\tc.txt'),
);

assertEquals(
  {tree: 'merged', conflicts: ['a.txt']},
  parseMergeTree('merged\nAuto-merging a.txt\nCONFLICT (content): Merge conflict in a.txt'),
);
```

______________________________________________________________________
# Using it

Locally (a test, or a server-side job):

```js
///
import {createLocalRunner, createGit} from './service.md?module=git-service';

const git = createGit({run: createLocalRunner(), repo: '/path/to/repo'});
const refs = await git.forEachRef();
const tree = await git.lsTree({rev: 'HEAD'});
```

Over the terminal (a browser, or the CLI), the same client runs on the session's
`exec`/`onMessage`:

```js
///
import {createTerminalRunner, createGit} from './service.md?module=git-service';

const git = createGit({run: createTerminalRunner(session), repo: 'repo-name'});
const result = await git.dispatch({op: 'log', rev: 'HEAD', limit: 20});
```

A commit built entirely from plumbing — no worktree, no index:

```js
///
const blob  = await git.hashObject({content: 'hello\n'});
const tree  = await git.mktree({entries: [{mode: '100644', type: 'blob', oid: blob, name: 'hello.txt'}]});
const commit = await git.commitTree({tree, parents: [], message: 'first'});
await git.updateRef({ref: 'refs/heads/main', oid: commit});
```

The node-side behavior — every operation against a real repository built from
scratch with plumbing — is covered in `test/git-service.test.js`.
