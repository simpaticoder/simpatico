---
title: Git App
date: 2026-02-20
description: Module four — the single-user application. One connection shared across refs, commits, the graph, and detail, with an operate-mode toggle (read-only by default). The shell the two-ended operate tool will live in.
---

# Git App

Module four is the application: the three modules under one roof and one
selection. It connects once, builds a [git service](/lab/git/service.md) on that
session, and shares it across the ref list, the commit list, the
[graph](/lab/git/graph.md), and the detail panel — so clicking a ref, a commit,
or a node moves the same cursor everywhere.

It is **read-only by default**. An **operate mode** toggle gates anything that
writes; the two-ended trail tool will live behind it.

See:
[service](/lab/git/service.md),
[graph](/lab/git/graph.md),
[terminal client](/lab/git/terminal-client.md),
[demo](/lab/git/demo.md).

______________________________________________________________________
# The module

```js
/// @module git-app
import * as d3 from '/lib/d3.esm.js';
import { connect } from './terminal-client.md?module=terminal-client';
import { createGit, createTerminalRunner } from './service.md?module=git-service';
import { stree } from '/lib/stree.js';
import { reduce, DELETE } from './reducer.md?module=git-reducer';
import { buildCommitTree, layoutStree, moveSelection, shortOid, shortRef }
  from './graph.md?module=git-graph';
import { renderStree } from './graph.md?module=git-graph-ui';
import { mountOperate } from './operate.md?module=git-operate';

const SVG_NS = 'http://www.w3.org/2000/svg';

const svgEl = (tag, attrs = {}, text) => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
};

const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'value') node.value = value;
    else if (key === 'checked') node.checked = value;
    else if (key === 'disabled') node.disabled = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
    else node.setAttribute(key, value);
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
};

const when = (seconds) =>
  new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ');

/** Connect and build a git client on the terminal session. */
export const connectGit = async ({url, address, secret, repo = '.'} = {}) => {
  const session = await connect({url, address, secret});
  return {session, git: createGit({run: createTerminalRunner(session), repo})};
};

/**
 * Wrap a session so every command it runs is echoed to `write` — including the
 * git calls the UI makes, not just what is typed into the terminal panel.
 */
export const tapSession = (session, write) => ({
  ...session,
  exec(cmd, args = [], options = {}) {
    write(`\n$ ${cmd} ${args.join(' ')}\n`);
    const id = session.exec(cmd, args, options);
    const off = session.onMessage((message) => {
      if (message.id !== id) return;
      if (message.type === 'stdout' || message.type === 'stderr') write(message.data);
      else if (message.type === 'exit') { write(`[exit ${message.code}]\n`); off(); }
      else if (message.type === 'error') { write(`[error: ${message.message}]\n`); off(); }
      else if (message.type === 'denied') { write(`[denied: ${message.reason}]\n`); off(); }
    });
    return id;
  },
});

export const mountApp = (root, {url, address = '', secret = '', repo = '.'} = {}) => {
  const state = {
    session: null, git: null, refs: [], commits: [], tree: null, layout: null,
    nodesByOid: null, refsByOid: null, selected: null,
    show: 'oid', side: 'input', operate: false,
  };

  const addressInput = el('input', {size: '36', placeholder: 'terminal public key (address)', value: address});
  const secretInput = el('input', {size: '36', placeholder: 'secret', value: secret});
  const repoInput = el('input', {size: '10', placeholder: 'repo', value: repo});
  const limitInput = el('input', {size: '5', value: '120'});
  const connectBtn = el('button', {text: 'connect'});

  const operateToggle = el('input', {type: 'checkbox'});
  const operateLabel = el('label', {class: 'app-operate', title: 'writes to the repository'},
    operateToggle, ' operate (writes)');

  const statusEl = el('div', {class: 'app-status'});
  const refsEl = el('div', {class: 'app-refs'});
  const commitsEl = el('div', {class: 'app-commits'});
  const detailEl = el('div', {class: 'app-detail'});

  const showSelect = el('select', {},
    el('option', {value: 'oid', text: 'labels: oid'}),
    el('option', {value: 'subject', text: 'labels: subject'}),
    el('option', {value: 'none', text: 'labels: none'}));
  const fitBtn = el('button', {text: 'fit'});
  const zoomIn = el('button', {text: '+'});
  const zoomOut = el('button', {text: '−'});
  const sideToggle = el('button', {text: 'show: input'});

  const zoomGroup = svgEl('g', {});
  const svg = svgEl('svg', {class: 'app-svg', tabindex: '0'});
  svg.append(zoomGroup);

  const operateEl = el('div', {class: 'app-operate'});
  operateEl.hidden = true;
  let operateMounted = false;
  let operateApi = null;

  const termOut = el('pre', {class: 'app-term-out'});
  const termCmd = el('input', {size: '46', placeholder: 'git status   (runs in the cwd / repo)'});
  const termCwd = el('input', {size: '12', placeholder: 'cwd = repo'});
  const termRunBtn = el('button', {text: 'run'});
  const termEl = el('details', {class: 'app-term'},
    el('summary', {text: 'terminal'}),
    el('div', {class: 'app-term-bar'}, termCmd, termCwd, termRunBtn),
    termOut);

  root.append(el('div', {class: 'app'},
    el('div', {class: 'app-bar'},
      addressInput, secretInput, repoInput, limitInput, connectBtn, operateLabel),
    statusEl,
    el('div', {class: 'app-toolbar'}, showSelect, fitBtn, zoomIn, zoomOut, sideToggle),
    el('div', {class: 'app-main'},
      el('div', {class: 'app-side'},
        el('h4', {text: 'refs'}), refsEl,
        el('h4', {text: 'commits'}), commitsEl),
      svg,
      detailEl),
    operateEl,
    termEl));

  const zoom = d3.zoom().scaleExtent([0.15, 4]).on('zoom', (event) => {
    zoomGroup.setAttribute('transform', event.transform);
  });
  d3.select(svg).call(zoom).on('dblclick.zoom', null);

  const status = (text, ok) => {
    statusEl.textContent = text;
    statusEl.className = 'app-status' + (ok ? ' ok' : '');
  };
  const clear = (node) => { while (node.firstChild) node.removeChild(node.firstChild); };

  const termWrite = (text) => {
    termOut.textContent += text;
    if (termOut.textContent.length > 200000) termOut.textContent = termOut.textContent.slice(-100000);
    termOut.scrollTop = termOut.scrollHeight;
  };
  const runTerm = () => {
    if (!state.session) { termWrite('not connected\n'); return; }
    const line = termCmd.value.trim();
    if (!line) return;
    const [cmd, ...args] = line.split(/\s+/);
    // The tapped session echoes the command and its output.
    state.session.exec(cmd, args, {
      cwd: termCwd.value.trim() || repoInput.value.trim() || '.',
    });
  };
  termRunBtn.addEventListener('click', runTerm);
  termCmd.addEventListener('keydown', (event) => { if (event.key === 'Enter') runTerm(); });

  const fit = () => {
    if (!state.layout) return;
    const viewHeight = svg.clientHeight || 480;
    const scale = Math.max(0.2, Math.min(1, viewHeight / state.layout.height));
    d3.select(svg).call(zoom.transform, d3.zoomIdentity.scale(scale));
  };

  const renderRefs = () => {
    clear(refsEl);
    for (const ref of state.refs) {
      refsEl.append(el('div', {
        class: 'app-ref' + (ref.head ? ' head' : ''),
        onclick: () => selectOid(ref.oid),
      },
        el('span', {class: 'app-name', text: shortRef(ref.name)}), ' ',
        el('span', {class: 'app-oid', text: shortOid(ref.oid)})));
    }
  };

  const renderCommits = () => {
    clear(commitsEl);
    for (const commit of state.commits) {
      commitsEl.append(el('div', {
        class: 'app-commit' + (state.selected?.value.oid === commit.oid ? ' sel' : ''),
        onclick: () => selectOid(commit.oid),
      },
        el('span', {class: 'app-oid', text: shortOid(commit.oid)}), ' ',
        el('span', {class: 'app-subject', text: commit.subject}), ' ',
        el('span', {class: 'app-meta', text: `${commit.author} · ${when(commit.timestamp)}`})));
    }
  };

  const renderDetail = () => {
    clear(detailEl);
    const node = state.selected;
    if (!node) { detailEl.append(el('div', {text: 'no commit selected'})); return; }

    detailEl.append(el('div', {class: 'app-meta-block'},
      el('div', {}, el('b', {text: 'commit '}), el('code', {text: node.value.oid})),
      el('div', {}, el('b', {text: 'subject '}), node.value.subject || ''),
      el('div', {}, el('b', {text: 'author '}), node.value.author || ''),
      el('div', {}, el('b', {text: 'parents '}),
        (node.value.parents || []).map(shortOid).join(' ') || '—'),
      el('div', {}, el('b', {text: 'lane '}), String(node.branchIndex),
        ' · ', el('b', {text: 'id '}), String(node.id)),
    ));

    const refs = state.refsByOid?.get(node.value.oid) || [];
    if (refs.length) {
      detailEl.append(el('div', {class: 'app-refs-line'},
        el('b', {text: 'refs '}), refs.map((ref) => shortRef(ref.name)).join(', ')));
    }

    if (state.side === 'input') {
      const paths = Object.keys(node.value.delta || {});
      detailEl.append(el('div', {class: 'app-section'},
        el('b', {text: `input — ${paths.length} changes`}),
        el('div', {class: 'app-list'}, ...paths.map((path) =>
          el('div', {}, el('span', {class: 'app-path', text: path}))))));
    } else {
      const residue = node.residue || {};
      const paths = Object.keys(residue);
      detailEl.append(el('div', {class: 'app-section'},
        el('b', {text: `state — ${paths.length} paths`}),
        el('div', {class: 'app-list'}, ...paths.map((path) =>
          el('div', {}, el('span', {class: 'app-path', text: path}), ' ',
            el('span', {class: 'app-oid', text: String(residue[path]).slice(0, 20)}))))));
    }

    // The one direct write, gated by operate mode. The trail tool comes next.
    const branchName = el('input', {size: '16', placeholder: 'new-branch-name'});
    const branchBtn = el('button', {text: 'branch here', disabled: !state.operate, onclick: async () => {
      const name = branchName.value.trim();
      if (!name || !state.git || !state.operate) return;
      try {
        await state.git.updateRef({ref: `refs/heads/${name}`, oid: node.value.oid});
        state.refs = await state.git.forEachRef();
        indexRefs();
        renderRefs();
        status(`created refs/heads/${name} at ${shortOid(node.value.oid)}`, true);
      } catch (error) { status('branch failed: ' + error.message, false); }
    }});
    detailEl.append(el('div', {class: 'app-operate-panel'},
      el('b', {text: 'operate '}),
      state.operate
        ? el('span', {}, branchName, branchBtn)
        : el('span', {class: 'app-hint', text: 'enable operate mode to write'})));
  };

  const indexRefs = () => {
    state.refsByOid = new Map();
    for (const ref of state.refs) {
      if (!state.refsByOid.has(ref.oid)) state.refsByOid.set(ref.oid, []);
      state.refsByOid.get(ref.oid).push(ref);
    }
  };

  const draw = () => {
    if (!state.tree) return;
    renderStree(zoomGroup, state.tree, state.layout, {
      selected: state.selected,
      show: state.show,
      refsByOid: state.refsByOid,
      onSelect: (node) => selectNode(node),
    });
    renderDetail();
  };

  const selectNode = (node) => {
    state.selected = node;
    draw();
    renderCommits();
    operateApi?.refreshTarget();
  };
  const selectOid = (oid) => {
    const node = state.nodesByOid?.get(oid);
    if (node) selectNode(node);
  };

  const move = (key) => {
    if (!state.tree) return;
    selectNode(moveSelection(state.tree, state.selected, key));
  };

  const refresh = async () => {
    const limit = Number(limitInput.value) || 120;
    const {tree, nodesByOid, commits} = await buildCommitTree(state.git, {
      stree, reduce, DELETE, rev: 'HEAD', all: true, limit,
    });
    state.tree = tree;
    state.nodesByOid = nodesByOid;
    state.commits = commits.slice().reverse(); // newest first
    state.layout = layoutStree(tree, {nodesByOid});
    state.refs = await state.git.forEachRef();
    indexRefs();
    if (!state.selected || !nodesByOid.has(state.selected.value.oid)) {
      state.selected = tree.nodes.at(-1) ?? null;
    }
    renderRefs();
    renderCommits();
    draw();
    operateApi?.refreshTarget();
    return tree;
  };

  connectBtn.addEventListener('click', async () => {
    connectBtn.disabled = true;
    status('connecting…', false);
    try {
      const session = await connect({
        url, address: addressInput.value.trim(), secret: secretInput.value,
      });
      // Tap the session so the terminal reflects everything the UI runs.
      state.session = tapSession(session, termWrite);
      state.git = createGit({
        run: createTerminalRunner(state.session),
        repo: repoInput.value.trim() || '.',
      });
      status('building…', false);
      const tree = await refresh();
      fit();
      svg.focus();
      status(`connected · ${tree.nodes.length} commits · ${state.layout.lanes.size} rows · ${state.refs.length} refs`, true);
    } catch (error) {
      const hint = /not a git repository/.test(error.message)
        ? ' — set the repo field to a git repository (e.g. simpatico-scratch)' : '';
      status('failed: ' + error.message + hint, false);
      connectBtn.disabled = false;
    }
  });

  operateToggle.addEventListener('change', () => {
    state.operate = operateToggle.checked;
    operateEl.hidden = !state.operate;
    if (state.operate && !operateMounted) {
      operateApi = mountOperate(operateEl, {
        git: () => state.git,
        target: () => state.selected,
        onCommitted: async () => { await refresh(); },
      });
      operateMounted = true;
    }
    renderDetail();
    status(state.operate ? 'operate mode ON — writes are enabled' : 'operate mode off — read only',
      !state.operate);
  });
  showSelect.addEventListener('change', () => { state.show = showSelect.value; draw(); });
  fitBtn.addEventListener('click', fit);
  zoomIn.addEventListener('click', () => d3.select(svg).transition().duration(150).call(zoom.scaleBy, 1.3));
  zoomOut.addEventListener('click', () => d3.select(svg).transition().duration(150).call(zoom.scaleBy, 1 / 1.3));
  sideToggle.addEventListener('click', () => {
    state.side = state.side === 'input' ? 'state' : 'input';
    sideToggle.textContent = 'show: ' + state.side;
    renderDetail();
  });

  svg.addEventListener('keydown', (event) => {
    const key = {ArrowUp: 'w', ArrowDown: 's', ArrowLeft: 'a', ArrowRight: 'd'}[event.key]
      || event.key;
    if ('wasd'.includes(key.toLowerCase())) {
      event.preventDefault();
      move(key);
    }
  });

  return state;
};
```

______________________________________________________________________
# Try it

Connect, then click a ref, a commit, or a graph node — the same cursor moves in
all three. Toggle **operate (writes)** to enable "branch here"; it is off by
default.

```css
.app { font-family: monospace; max-width: 100rem; }
.app-bar, .app-toolbar { display: flex; gap: .5rem; flex-wrap: wrap; align-items: center; margin: .3rem 0; }
.app-operate { color: #a33; }
.app-status { min-height: 1.2em; color: #b00; }
.app-status.ok { color: #070; }
.app-main { display: flex; gap: 1rem; align-items: flex-start; }
.app-side { flex: 0 0 22rem; max-height: 38rem; display: flex; flex-direction: column; }
.app-refs, .app-commits { border: 1px solid #ccd; overflow: auto; }
.app-refs { max-height: 10rem; }
.app-commits { flex: 1 1 auto; }
.app-ref, .app-commit { padding: .1rem .3rem; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.app-ref:hover, .app-commit:hover { background: #eef; }
.app-commit.sel { background: #dde; }
.app-ref.head .app-name { font-weight: bold; }
.app-svg { flex: 1 1 auto; height: 38rem; border: 1px solid #ccd; background: #fbfbfe; border-radius: 4px; }
.app-detail { flex: 0 0 24rem; max-height: 38rem; overflow: auto; }
.app-list { border: 1px solid #ddd; max-height: 16rem; overflow: auto; }
.app-path { color: #246; }
.app-oid, .app-meta { color: #999; }
.app-operate-panel { margin-top: .5rem; padding-top: .3rem; border-top: 1px solid #ddd; }
.app-hint { color: #999; }
.app-term { margin-top: .5rem; }
.app-term-bar { display: flex; gap: .4rem; margin: .3rem 0; }
.app-term-out { background: #111; color: #eee; padding: .5rem; height: 10rem; overflow: auto; white-space: pre-wrap; margin: 0; }
```

```html
<div id="app-demo"></div>
```

```js
import { mountApp } from './app.md?module=git-app';

// The terminal root here is /home/josh/proj/simpaticoder, so the repos are
// subdirectories: simpatico-scratch (the throwaway) and simpatico (this one).
mountApp(document.getElementById('app-demo'), {repo: 'simpatico-scratch'});
```

______________________________________________________________________
# Notes

- **One session.** `connectGit` registers once and builds one `git` client; the
  ref list, commit list, graph, and detail all read from it. Selecting anywhere
  moves one cursor.
- **Read-only by default.** The **operate (writes)** toggle gates the only
  write here ("branch here", an `update-ref`). The trail tool will live behind
  the same toggle.
- **Next:** the two-ended operate tool — change objects, a mouse-dragged trail,
  a collision that commits immediately, one commit per trail.
