---
title: Git UI
date: 2026-02-20
description: A browser page that calls the typed git service over the terminal. Connect by address and secret, browse refs and commits, scout a move (state tree + delta), and dispatch raw ops through the JSON convention.
---

# Git UI

The browser face of module two. It connects to the [terminal](/lab/git/terminal.md)
by address, builds a [git service](/lab/git/service.md) on the terminal's
`exec`/`onMessage`, and exposes the read surface — refs, commits, the state tree,
and the "scout a move" delta — plus a raw `dispatch` box for anything else.

It is deliberately read-first. The one write it offers is "branch here", which
creates a ref through `update-ref` (a plumbing write); everything else goes
through the `dispatch` box, where the JSON convention is explicit.

See:
[service](/lab/git/service.md),
[terminal client](/lab/git/terminal-client.md),
[correspondence](/lab/git/correspondence.md).

______________________________________________________________________
# The module

```js
/// @module git-ui
import { connect } from './terminal-client.md?module=terminal-client';
import { createGit, createTerminalRunner } from './service.md?module=git-service';

/** Tiny DOM helper. */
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

const short = (oid) => (oid ? oid.slice(0, 8) : '');
const when = (seconds) =>
  new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ');

export const mountGitUI = (root, {url, address = '', secret = '', repo = '.'} = {}) => {
  const state = {session: null, git: null, refs: [], commits: [], selected: null};

  const addressInput = el('input', {size: '44', placeholder: 'terminal public key (address)', value: address});
  const secretInput = el('input', {size: '44', placeholder: 'secret', value: secret});
  const repoInput = el('input', {size: '16', placeholder: 'repo (relative to root)', value: repo});
  const connectBtn = el('button', {text: 'connect'});
  const statusEl = el('div', {class: 'git-status'});

  const refsEl = el('div', {class: 'git-refs'});
  const commitsEl = el('div', {class: 'git-commits'});
  const detailEl = el('div', {class: 'git-detail'});

  const opsInput = el('textarea', {rows: '2', placeholder: '{"op":"lsTree","rev":"HEAD"}'});
  const opsBtn = el('button', {text: 'dispatch'});
  const opsOut = el('pre', {class: 'git-ops-out'});

  root.append(el('div', {class: 'git-ui'},
    el('div', {class: 'git-bar'}, addressInput, secretInput, repoInput, connectBtn),
    statusEl,
    el('div', {class: 'git-cols'},
      el('div', {class: 'git-col'},
        el('h4', {text: 'refs'}), refsEl,
        el('h4', {text: 'commits'}), commitsEl),
      el('div', {class: 'git-col'},
        el('h4', {text: 'detail'}), detailEl)),
    el('div', {class: 'git-ops'},
      el('h4', {text: 'dispatch — the JSON convention'}), opsInput, opsBtn, opsOut),
  ));

  const status = (text, ok) => {
    statusEl.textContent = text;
    statusEl.className = 'git-status' + (ok ? ' ok' : '');
  };
  const clear = (node) => { while (node.firstChild) node.removeChild(node.firstChild); };

  const renderRefs = () => {
    clear(refsEl);
    for (const ref of state.refs) {
      refsEl.append(el('div', {
        class: 'git-ref' + (ref.head ? ' head' : ''),
        onclick: () => select(ref.oid),
      },
        el('span', {class: 'git-name', text: ref.name}), ' ',
        el('span', {class: 'git-oid', text: short(ref.oid)})));
    }
  };

  const renderCommits = () => {
    clear(commitsEl);
    for (const commit of state.commits) {
      commitsEl.append(el('div', {
        class: 'git-commit' + (commit.oid === state.selected ? ' sel' : ''),
        onclick: () => select(commit.oid),
      },
        el('span', {class: 'git-oid', text: short(commit.oid)}), ' ',
        el('span', {class: 'git-subject', text: commit.subject}), ' ',
        el('span', {class: 'git-meta', text: `${commit.author} · ${when(commit.timestamp)}`})));
    }
  };

  const renderDetail = (meta, tree, delta, from) => {
    clear(detailEl);
    detailEl.append(el('div', {class: 'git-detail-meta'},
      el('div', {}, el('b', {text: 'commit '}), el('code', {text: meta.oid})),
      el('div', {}, el('b', {text: 'subject '}), meta.subject),
      el('div', {}, el('b', {text: 'author '}), `${meta.author} <${meta.email}>`),
      el('div', {}, el('b', {text: 'date '}), when(meta.timestamp)),
      el('div', {}, el('b', {text: 'parents '}), meta.parents.map(short).join(' ') || '—'),
    ));

    if (delta) {
      detailEl.append(el('div', {class: 'git-scout'},
        el('b', {text: `scout ${short(from)} → ${short(meta.oid)} (${delta.length} changes)`}),
        el('div', {class: 'git-delta'}, ...delta.map((change) =>
          el('div', {class: 'git-change'},
            el('span', {class: 'git-tag', text: change.status}), ' ',
            el('span', {class: 'git-path', text: change.path})))),
      ));
    }

    detailEl.append(el('div', {class: 'git-tree'},
      el('b', {text: `state tree — ${tree.length} paths`}),
      el('div', {class: 'git-entries'}, ...tree.map((entry) =>
        el('div', {class: 'git-entry'},
          el('span', {class: 'git-mode', text: entry.mode}), ' ',
          el('span', {class: 'git-path', text: entry.path}), ' ',
          el('span', {class: 'git-size', text: entry.size == null ? '' : entry.size + 'B'})))),
    ));

    const branchName = el('input', {size: '18', placeholder: 'new-branch-name'});
    detailEl.append(el('div', {class: 'git-branch'},
      el('b', {text: 'branch here (writes)'}), ' ', branchName,
      el('button', {text: 'create', onclick: async () => {
        const name = branchName.value.trim();
        if (!name || !state.git) return;
        try {
          await state.git.updateRef({ref: `refs/heads/${name}`, oid: meta.oid});
          state.refs = await state.git.forEachRef();
          renderRefs();
          status(`created refs/heads/${name} at ${short(meta.oid)}`, true);
        } catch (error) {
          status('branch failed: ' + error.message, false);
        }
      }}),
    ));
  };

  const select = async (oid) => {
    if (!state.git) return;
    const from = state.selected;
    try {
      const [meta, tree] = await Promise.all([
        state.git.show({rev: oid}),
        state.git.lsTree({rev: oid}),
      ]);
      const delta = from && from !== oid
        ? await state.git.diffNameStatus({from, to: oid})
        : null;
      state.selected = oid;
      renderCommits();
      renderDetail(meta, tree, delta, from);
    } catch (error) {
      status('select failed: ' + error.message, false);
    }
  };

  connectBtn.addEventListener('click', async () => {
    connectBtn.disabled = true;
    status('connecting…', false);
    try {
      state.session = await connect({
        url,
        address: addressInput.value.trim(),
        secret: secretInput.value,
      });
      state.git = createGit({
        run: createTerminalRunner(state.session),
        repo: repoInput.value.trim() || '.',
      });
      state.refs = await state.git.forEachRef();
      state.commits = await state.git.log({all: true, limit: 200});
      status('connected as ' + state.session.publicKey, true);
      renderRefs();
      renderCommits();
      if (state.commits[0]) await select(state.commits[0].oid);
    } catch (error) {
      status('failed: ' + error.message, false);
      connectBtn.disabled = false;
    }
  });

  opsBtn.addEventListener('click', async () => {
    if (!state.git) return;
    let request;
    try { request = JSON.parse(opsInput.value); }
    catch (error) { opsOut.textContent = 'invalid JSON: ' + error.message; return; }
    opsOut.textContent = JSON.stringify(await state.git.dispatch(request), null, 2);
  });

  return state;
};
```

______________________________________________________________________
# Try it

Paste the terminal **address** and **secret**, set the repo (relative to the
terminal's root; `.` is the root), and connect. Then click a ref or a commit:
the right pane shows its metadata, the state tree, and — once you have selected
two — the **scout** delta between them.

```css
.git-ui { font-family: monospace; max-width: 80rem; }
.git-bar { display: flex; gap: .5rem; flex-wrap: wrap; margin: .3rem 0; }
.git-ui input, .git-ui textarea, .git-ui button { font-family: monospace; padding: .25rem; }
.git-status { min-height: 1.2em; color: #b00; }
.git-status.ok { color: #070; }
.git-cols { display: flex; gap: 1rem; align-items: flex-start; }
.git-col { flex: 1 1 50%; min-width: 0; }
.git-refs, .git-commits, .git-entries { max-height: 16rem; overflow: auto; border: 1px solid #ccc; }
.git-ref, .git-commit, .git-entry { padding: .1rem .3rem; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.git-ref:hover, .git-commit:hover { background: #eef; }
.git-commit.sel { background: #dde; }
.git-ref.head .git-name { font-weight: bold; }
.git-oid { color: #777; }
.git-meta { color: #999; }
.git-detail-meta div, .git-branch { margin: .15rem 0; }
.git-delta, .git-entries { margin: .3rem 0; }
.git-change, .git-entry { white-space: nowrap; }
.git-tag { color: #b60; font-weight: bold; }
.git-mode, .git-size { color: #999; }
.git-ops-out { background: #111; color: #eee; padding: .5rem; max-height: 14rem; overflow: auto; }
```

```html
<div id="git-demo"></div>
```

```js
import { mountGitUI } from './ui.md?module=git-ui';

mountGitUI(document.getElementById('git-demo'));
```

______________________________________________________________________
# Notes

- The service runs entirely over the terminal: each op is one `exec` of `git`,
  parsed in the browser. Nothing here spawns a process directly.
- It is read-first on purpose. "Branch here" is the only direct write; use the
  `dispatch` box for the rest (`commitTree`, `mergeTree`, `updateRef`, …), where
  the request and response are visible.
- The scout is the [correspondence](/lab/git/correspondence.md)'s navigation
  move: select a commit, and the delta from the previous selection shows what
  changes — `ls-tree` plus `diff --name-status`, no worktree involved.
