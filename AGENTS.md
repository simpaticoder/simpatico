# AGENTS.md — Simpatico: Working Outline

> **Read this first.** This is the plan, the map, and the handoff. It is not user
> documentation (that is `README.md`, `CONFIGURATION.md`, `DEPLOY.md`); it is the
> mutable outline that lets the next session — on any device — pick up without
> re-deriving the project. Update it at the end of every session.

## 0. Update protocol (the quine)

This file is meant to reproduce itself. If it is lost or stale, rebuild it by:

1. `git log --oneline -20` and `git status --short` — what happened, what is open.
2. `node --test test/` — the current ground truth.
3. `ls lab` and the front matter of `lab/**/*.md` — what experiments exist.
4. Fill §1–§5 from `README.md` and the lab pages; write §6–§8 from the last session.

At the **end** of every session:

1. Rewrite §6 (Where we are) and §7 (Next up). Do not append; replace.
2. Append one entry to §8 (Session log), newest first, 3–5 bullets.
3. In §3, change only the **status**, **contract**, or **test** line of pieces the work touched.
4. Tick/untick and add/remove items in §5. Leave unchecked boxes for undone work.
5. Link any new file under the piece it belongs to.
6. Leave §1–§2 alone unless the *idea* or *architecture* actually changed. If it did, say why in the log.

Rule of thumb: **§6 + §7 alone must be enough to resume; §1–§5 enough to orient; §8 is evidence, not memory.**

### Bootstrap (fresh device)

```bash
git clone git@github.com:simpaticoder/simpatico.git
cd simpatico
mise install          # node 26, pnpm
pnpm install
node --test test/     # ground truth
node reflector.js     # http://localhost:8080/
```

Then open `/lab/stree/resource.md` and `/lab/stree/resource.md?module=branch`.

---

## 1. The idea (stable)

**One line.** Simpatico is a small, secure, buildless http/ws server plus a set of
isomorphic vanilla-JS primitives for building append-only, multi-history
applications — and a workshop for finding out what those applications want to be.

**What we are building toward.** A full multi-user *screensensornet* system,
narrowed for now to **messaging**: a shell that shares at least one resource and
provides connectivity and routing, plus an **app** layer where a characteristic
application — chess is the working example — is a reduction over the messages of
a relationship. The concrete goal is that app, built, hosted, and shared using
simpatico primitives.

**The durable object is a relationship, not an app.** A relationship is the
ordered list of every message two participants have exchanged since first
meeting. Its breadth, depth, and quality are what actually define a participant
and most affect success. Apps do not own that history; they are reductions over
it — lenses that make a relationship legible and playable. The product is the
relationship; the app is a view of it.

**Four commitments.**

- **The browser is the target platform.** An important decision, not a law. Revisit it later; do not design it away.
- **The server process is deliberately small and privacy-preserving.** Little persistent state: active client sockets and a mechanical message loop. The server is explicitly *not* modelled by simpatico's own data structures — that would be confusing and would grow the trusted core.
- **The only verb is *add*.** State is a reduction; history is the source of truth. See [adding](/lab/adding.md) and [ui](/lab/ui.md).
- **Relationships are the asset.** Breadth, depth, and quality of relationships matter more than any single app. Do not optimize for engagement or content; optimize for the history two participants build together.

**Process is the unit of compute organization.** A process is what you create at
a command line, a tab, an app, a rented VPS. Simpatico applications should be
understandable in those terms: one browser tab is one process, the reflector is
another, a peer is another. The messaging target is a set of processes that can
find and talk to each other.

**Non-goals (for now).** A framework, a build step, a database, a general-purpose
OS, an nginx replacement, a virtual-host manager, comprehensive standards
compliance.

---

## 2. Architecture (the outline)

### Layers

```
                 ┌──────────────────────────────────────────────┐
  application    │  a relationship with apps attached           │
                 │  chess · chat · git · a future shell         │
                 └───────────────▲──────────────────────────────┘
                                 │ app = reduce over messages
  app layer      relationship: ordered log of every message
                 exchanged since first meeting; append-only
                                 │
                 app protocol: select · create · attach · route
                                 │
  shell          messaging: identity · connectivity · routing
                                 │
  experiments    lab/stree · lab/anim · lab/git · lab/viz ·
  (lab/)         lab/input · lab/adding · lab/multiverse ·
                 lab/ui · lab/rng · lab/websocket
                                 │
  modules        core · combine · stree · friendly
  (lib/)         (+ svg, export, rng as adjacent resources)
                                 │
  platform       reflector.js · reflector-core.js · litmd ·
  (root + lib/)  secure sockets · terminal · index · ops
```

### One data flow, everywhere

```
HCI inputs ──combine──▶ operation ──add──▶ stree / log ──residue──▶ view
```

The same shape appears in the UI ([adding](/lab/adding.md)), in the server's
message routing, and in the test harness (a tree of assertions reduces to a
pass/fail total). The app layer adds the long-lived version:

```
message ──add──▶ relationship log ──reduce──▶ app state ──render──▶ view
                        ▲
                        │ control messages: select · create · attach
```

### The app layer (the layer above messaging)

A **relationship** is the ordered list of every message two participants have
exchanged since first meeting. It is append-only, and it is the durable object.
A participant can change devices; the relationship is what persists.

An **app** is a reduction over a relationship — or over the projection of it the
app declares. Chess is not a service: it is a reducer over moves. The same
relationship can carry chat, chess, and anything else; each message says which
app, if any, it belongs to.

Because the relationship log is the source of truth, apps are **retroactive**:
an app can be attached later and replay the messages it cares about. That is the
property that makes a relationship worth keeping.

The **app protocol** is itself made of messages appended to the relationship:

| step | question | recorded as |
|---|---|---|
| select | which app, which version? | proposal / acceptance |
| create | what is the reducer and its initial state? | app definition message |
| attach | which messages will it see? | filter / namespace message |
| route | which app does this message belong to? | envelope field |
| replay | can a late joiner rebuild the state? | replay from the log |

A first envelope sketch (not settled):

```js
{app: 'chess',     seq: 41, from: '<public key>', body: {move: {from: 'e2', to: 'e4'}}}
{app: '@protocol', seq: 42, from: '<public key>', body: {op: 'attach', app: 'chess', version: '1', since: 0}}
```

The `app` field is the namespace. Control messages use a reserved namespace
such as `@protocol`. Every message lives in the relationship; an app's reducer
ignores what it does not own.

The server routes; it need not understand apps. Clients reduce. That keeps the
trusted core small and makes the protocol a conversation rather than a
configuration file.

### The four libraries (`lib/simpatico.js`)

| module | role |
|---|---|
| `core` | utilities, assertion, function-safe serialization, `peek`, `mapObject` |
| `combine` | message/handler fold; `DELETE`, `h()` |
| `stree` | n-ary tree with cached residue; authoring + serialization format |
| `friendly` | runtime type patterns |

`svg`, `export`, and `rng` are adjacent resources, not part of the trusted core.

### The server's job

Resolve URL → file, serve or build litmd, compile `@module` resources, route ws
messages between key-addressed peers, watch files, drop privileges. Anything
more belongs in a client or an experiment.

### Platform concerns

| concern | current state | where |
|---|---|---|
| process + privilege model | bind privileged ports, then `initgroups → setgid → setuid`; runs as `runAsUser` | `reflector.js`, `CONFIGURATION.md` |
| TLS / SNI / ACME | per-host certs, Let's Encrypt webroot, cert reload | `reflector.js`, `ops/` |
| visibility | dot-segments and `private/` refused | `reflector-core.js`, `reflector.js` |
| security / privacy | CSP + privacy headers, no shell strings, allowlisted terminal exec | `reflector.js`, `bin/gitterm.js` |
| transport | plain ws + key-addressed encrypted secure socket | `lab/websocket/`, `lib/secure-socket.js` |
| message routing | ws peer registry; the mechanical loop | `reflector.js` |

---

## 3. The pieces

Status: `idea` (prose only) · `proto` (works, rough/uncommitted) · `module`
(tested, stable-ish) · `prod` (deployed/relied on). "Test" lists the check that
would catch a regression, not necessarily an existing file.

### 3.1 Platform

| piece | path | status | contract | test |
|---|---|---|---|---|
| reflector | `reflector.js` | prod | URL→file, TLS/SNI, gzip/cache, watch, ws routes, privilege drop | `test/reflector.test.js`, `test/reflector-core.test.js` |
| core helpers | `reflector-core.js` | module | config merge, candidate resolution, headers, ACME names, SVG design store | `test/reflector-core.test.js` |
| event generators | `reflector-generators.js` | module | file/http/ws/cert events merged into the message stream | used by reflector tests |
| litmd | `lib/litmd.js` | prod | md→html, front matter, fences, inline execute, source maps | `test/litmd.test.js`; render a page and assert fences |
| litmd modules | `lib/litmd-modules.js` | module | extract/compile `@module`, content types, source maps | `test/litmd-modules.test.js` |
| litmd import | `lib/litmd-import.js` | module | compile and import `.md?module=` from Node | used by `test/rng.test.js` |
| source maps | `lib/litmd-sourcemap.js` | module | generated line → markdown line, embedded source | `test/litmd-modules.test.js` |
| secure socket | `lib/secure-socket.js`, `lab/websocket/SecureWebSocketServer.js` | proto/module | key-addressed, encrypted, paired ws | `test/secure-socket.test.js` |
| secure terminal | `bin/gitterm.js`, `lab/git/terminal.md` | proto | allowlisted exec over the secure socket; argv only; **not mounted by the reflector** — run standalone or in tests | `test/terminal.test.js`, `test/git-over-terminal.test.js` |
| dynamic index | `lib/index.js` | module | directory index + RSS from front matter | `test/index.test.js` |
| export | `lib/export.js` | proto | compile a litmd `@module` to a standalone file | none yet; add a round-trip check |
| blog generator | `lib/blog.js` | legacy | writes static `index.md` (superseded by `lib/index.js`) | retire or fix; see §5 |
| ops | `ops/` | prod | provision, deploy, systemd, certbot, tmux/zellij | manual + dry runs |

### 3.2 Modules

| piece | path | status | contract | test |
|---|---|---|---|---|
| core | `lib/core.js` | module | logs, assert/assertThrows, function-safe stringify/parse, `peek`, `mapObject` | `test/core.md` (browser) |
| combine | `lib/combine.js` | module | fold a value through handlers; `DELETE`, `h()`; termini | `test/combine.md` (browser) |
| stree | `lib/stree.js` | module | add/branch, cached residue, `toArray`/`fromArray`, `serializeToString`, `formatSTree` | `test/stree.md` (browser), `test/stree-resource.test.js` |
| friendly | `lib/friendly.js` | module | runtime type patterns and validation | `test/friendly.md` (browser) |
| svg | `lib/svg.js` | module | `elt`, `scatter`, scene helpers | used by lab/svg pages; `test/svg-designs.test.js` covers the design store |
| rng | `lab/rng.md` `@module rng` | proto | deterministic mulberry32 helpers | `test/rng.test.js` |

### 3.3 Experiments

| experiment | path | question it answers | status | next |
|---|---|---|---|---|
| chat | `lab/chat/index.md` | e2e-encrypted p2p chat up to 4 peers; server routes by key, cannot read | proto | port to the `lib/secure-socket.js` contract; define the message envelope |
| stree | `lab/stree/` | n-ary tree + residue as a visualizable multiverse | module | resource variations + test trees (§4) |
| anim | `lab/anim/` | animation as an append-only stree; path = timeline | proto | share the git app skeleton; test first |
| git | `lab/git/` | git objects/refs mapped to stree; typed service; two-ended operate | proto (largest) | commit, then one end-to-end path |
| viz / input | `lab/viz.md`, `lab/input.md` | a field of falling objects; input gets meaning in a second layer | proto | keep as the canonical SVG toy |
| adding | `lab/adding.md` | append-only API for UI and database; log → measurements → view | idea/module | extract `@module adding` into tests |
| multiverse | `lab/multiverse.md` | stree as alternate histories; graded algebra of sums | idea | turn the claims into scenarios |
| ui | `lab/ui.md` | the add-only UI; node/measurement/comment | idea | derive from a real screen |
| assets | `lab/assets.md` | one `.md` can export js/css/html/svg | module | use it for every new asset |
| websocket | `lab/websocket/` | secure socket theory; fsm/protocol/stree variants; PoW | proto | pick one variant and delete the rest |
| angular | `lab/angular/` | a framework shell spike | parked | revisit only with a concrete need |

### 3.4 App layer

| piece | path | status | contract |
|---|---|---|---|
| relationship | not yet | idea | ordered, append-only log of every message between participants since first meeting; the durable object; identity survives devices |
| app | not yet | idea | a pure reduction over a relationship (or a declared projection), plus a view; chess = reduce over moves; no server logic |
| app protocol | not yet | idea | select → create → attach → route; control messages are appended to the relationship; namespaced envelopes; replay, upgrade, removal |
| chess | not yet | idea | the characteristic app: moves as messages, a reducer that validates turn and legality, a board view; the proving ground for the protocol |

### 3.5 The application target

| piece | path | status | contract |
|---|---|---|---|
| messaging shell v0 | not yet | idea | one shared shell resource + ws connectivity between two tabs + server routing; reload-safe addressing; carries the relationship envelope |

---

## 4. The stree resource (next build)

**Definition.** A litmd page whose `@module` blocks are *variations* of stree.
Each is served at `…/resource.md?module=<name>` and each exports a self-contained
`scenario` that doubles as an integration test. The page is the prose; the module
URL is the interface; the scenarios are the checklist.

**Contract.**

```js
export const scenario = {
  name: 'branch',
  ops: [...],              // stree authoring format: root first, number = parent index
  reducer: (a, b) => ...,  // function; travels with the module, not the serialized tree
  residues: [...],         // expected branch residues, in branch order
};
```

- Modules must not import anything, so the same file works as a `data:` URL in Node and as a direct import in the browser.
- `ops` and `residues` are plain data; the reducer may be a function.
- The harness compiles every module, builds from `ops`, asserts `residues`, then serializes and rebuilds and asserts again.

**Seed shipped:** `lab/stree/resource.md` + `test/stree-resource.test.js`
(linear, branch, trie, merge, replace). Grow by adding a module; do not edit the
harness.

**Acceptance.**

- [x] 5 variations covering linear, branch, concatenation, object merge, last-writer-wins.
- [x] Every variation is servable at `?module=` with the right content type.
- [x] A Node harness imports all variations and reduces results to one total.
- [ ] A handler-cascade variation (needs a dependency-injection or inline-reducer decision).
- [ ] A live page that renders each variation from its own module URL.
- [ ] The flat result list becomes a real tree once a flat list hurts.

**Integration test trees (the experiment).** Start flat: each variation is a
node, and the reduction is a pass/fail total. When that stops being enough,
nest by group (shape / reduction / serialization) and let the residue carry
`{passed, failed, failures}` so a failure is diagnosable by its path. Resist
building the tree before the flat version is annoying.

---

## 5. Roadmap (mutable)

### Now
- [x] Write this outline and the update protocol.
- [x] Seed the stree resource + integration test harness (§4).
- [ ] Write the app/relationship protocol in a lab page: envelope, selection, attachment, routing, replay.
- [ ] Commit the working tree in coherent chunks (it is large; see §6).
- [ ] Decide the fate of `lib/blog.js`: retire it in favour of `lib/index.js`, or fix it.

### Next
- [ ] Messaging shell v0: one shared shell resource, two tabs, server-routed messages. Write the envelope down before code.
- [ ] Chess as the characteristic app: reducer over moves + board view. Build it after the protocol page exists, not before.
- [ ] Secure socket: document the address/pairing contract and prove one end-to-end path (browser ↔ terminal already tested).
- [ ] Choose one websocket variant in `lab/websocket/` and delete the others.
- [ ] Add a handler-cascade scenario to the stree resource.
- [ ] Replace Showdown (TODO #7) after a gap analysis; do not start until the resource work is stable.

### Later
- [ ] Multi-domain hosting story (proxy vs reflector) — document the boundary.
- [ ] Interior link check (TODO #2).
- [ ] Obsidian support (TODO #3).
- [ ] Auto-index for directories without one (TODO #6; `lib/index.js` covers part).
- [ ] Host and share the characteristic app (chess, or whichever app wins) on a real relationship.

### Parked
- [ ] Angular shell (`lab/angular/`) — only with a concrete need.
- [ ] stree re-entrance timeline fix (`lab/stree/stree.md` §2.5) — write failing tests first.

---

## 6. Where we are (rewrite every session)

**2026-12-20.**

- The reflector is back to being app-agnostic: no terminal mounting, no `/__svg/*` design endpoints. Those features live in lab code and tests only. `reflector.js` differs from `HEAD` only by the index trailing-slash redirect.
- `node --test test/` → **210 passing, 0 failing** (the 10 `svg-designs` tests went with the removed endpoints; one boundary test added).
- The working tree is committed and clean: 10 commits on `master` on top of `e4a86b2`, grouped by piece (reflector index redirect, friendly comment, litmd import/export + rng, secure socket, terminal, git lab, anim, stree resource, svg designs, docs). Nothing is untracked.
- The platform is mature: http/https/ws, litmd, `@module` compile + source maps, dynamic index, privilege drop, certs. All exercised by Node tests.
- The browser-facing libraries (`core`, `combine`, `stree`, `friendly`) are stable and are tested by litmd pages (`test/*.md`), not by `node --test`.
- New and uncommitted: the secure socket + terminal (`lib/secure-socket.js`, `bin/gitterm.js`), the git lab (`lab/git/`, 6 test files), the anim lab, `lab/rng.md`, `lab/adding.md`, `lab/ui.md`, `lab/multiverse.md`, SVG designs, `lib/export.js`, `lib/litmd-import.js`.
- `lab/chat/index.md` is the closest thing to the messaging target. It already uses a key-addressed encrypted client; the newer `lib/secure-socket.js` + server contract should absorb or replace that client.
- The plan now has the right layers: platform → modules → experiments → shell → relationship/app. The app protocol exists as responsibilities, not yet as a wire format.
- The working tree is large and uncommitted. Commit it before it grows further; that is housekeeping, not the design work.

---

## 7. Next up (rewrite every session)

1. **Write the app/relationship protocol** (one page: envelope, select, create, attach, route, replay). Decide what an app may see and how peers agree on a version. This is the missing design, not a coding task.
2. **Commit the tree** in reviewable chunks: (a) litmd import/export + rng, (b) secure socket + terminal, (c) SVG designs, (d) git lab, (e) anim lab, (f) docs.
3. **Run the server** and confirm the new resource page renders and its modules load: `node reflector.js`, open `/lab/stree/resource.md`, then `/lab/stree/resource.md?module=branch`.
4. **Write the messaging envelope** (one page: address, connect, route, deliver, disconnect) before writing the shell. The envelope must carry the app namespace from step 1.
5. **Pick one platform concern to harden** — the secure socket contract is the best candidate because chat and terminal both depend on it.

---

## 8. Session log (append-only, newest first)

### 2026-12-20 — committed the tree; hardened the reflector boundary
- Committed every outstanding file in 10 named commits; `git status` is clean and `master` is ahead of `origin/master` only by unpushed commits.
- Added a boundary test (`test/terminal.test.js`): `reflector.js` and `reflector-core.js` must not contain `terminal`, `gitterm`, or `__svg`. Re-adding the mount now fails the suite.
- Corrected `lab/git/terminal.md` and `terminal-client.md`: they no longer claim the reflector hosts the terminal or reads `enableTerminal`; running it is a manual, local act.
- Verified against a live server on :8099: `/__svg/list` → 404, send to an unregistered key → `RECIPIENT_NOT_AVAILABLE`; `DEFAULT_CONFIG` has no terminal keys and `ops/` never starts `gitterm`.

### 2026-12-20 — reflector reverted to app-agnostic
- Removed the secure-terminal mounting (`enableTerminal`, `setupTerminal`, the peer-route branch, remote-address capture) and the SVG design endpoints (`/__svg/list`, `/__svg/save`, helpers in `reflector-core.js`) from the reflector. `reflector-core.js` is back to `HEAD`.
- Kept the lab pieces that do not need the reflector: `bin/gitterm.js`, `lab/git/terminal.md`, `lib/secure-socket.js`, and their tests — they run standalone.
- Deleted `test/svg-designs.test.js`, which asserted the removed endpoints. `lab/svg/designs/{index,edit}.html` still fetch `/__svg/*` and are now inert; delete or rework them.
- Suite: 210 passing (209 before the boundary test).

### 2026-12-20 — the app layer
- Corrected the model: an **app** is a reduction over the messages of a **relationship**; chess = reduce over moves. The relationship is the ordered log of every message exchanged since first meeting, and it is the durable object.
- Added the app protocol (select · create · attach · route · replay) as the missing design; it is itself messages in the relationship, not server configuration.
- Recorded the social premise: breadth, depth, and quality of relationships matter more than any single app.

### 2026-12-20 — the outline itself
- Added `AGENTS.md` as the living plan; defined the update protocol and the rebuild recipe.
- Recorded the idea, architecture, pieces, roadmap, and open questions.
- Seeded `lab/stree/resource.md` and `test/stree-resource.test.js`: five stree variations, each a scenario, all reduced to one pass/fail total.
- Noted the uncommitted working tree as the first action next session.

---

## 9. Open questions

- Is `stree` the right primitive for *message routing*, or is routing a key→socket map that merely *records* into an stree? Is a relationship the trivially linear stree?
- Is an app a pure reducer + view, or a process with a lifecycle? Can it hold state the log does not?
- Where does app code come from — a module URL, a message, a capability? How do peers agree on a version and detect a divergent reduction?
- Which messages does an app see: all of them, a prefix, a tagged subset, or a declared projection? Can two apps read the same relationship at once?
- Are relationships strictly 1:1 or n-party? What identifies one across devices, and who stores it if the server is minimal?
- What is the minimal shared "shell resource" — an HTML fragment, a JS module, or a litmd page?
- Peer addressing: public key only, or key + process/tab id? What happens on reload, and to undelivered messages?
- Does the browser target survive contact with mobile and background tabs?
- What does "visibility" mean concretely: per-file ACLs, unlisted URLs, or capability URLs?
- Is "quality of relationship" deliberately unmeasured, or can it be defined without turning into engagement metrics?
- When does a variation graduate from a lab `@module` to `lib/`?
- Can the integration test tree be the same `stree` primitive, or does testing need a simpler structure?

---

## 10. Conventions

- **Buildless.** Edit `.md`, not generated `.js`. `@module` resources are compiled on demand; source maps point back to the markdown.
- **Tests.** `node --test test/` for headless code; litmd pages (`test/*.md`, and the executable blocks in `lab/**/*.md`) are in-browser checks. New platform code gets a `*.test.js`; new library code gets both when it must run headless.
- **Core stays small.** `lib/simpatico.js` is dependency-free and isomorphic. No Node builtins there.
- **No shell strings.** argv arrays only (see the git service and terminal).
- **Protected paths.** Dot-prefixed segments and `private/` are refused. Do not put secrets under the document root.
- **Commits.** Small, named for the piece. If work stays uncommitted, say so in §6.
- **Docs.** README/CONFIGURATION/DEPLOY are for users; this file is the plan. Lab pages are the reasoning — link them, do not duplicate them.
