---
title: Always Be Adding
date: 2026-02-14
description: A lab sketching an append-only API for both UI and database operations. The UI combines low-level HCI inputs into one high-level operation; the server appends it; the operation is effected by appending rows. If a relation is a log of measurements, then the state of a row is only ever a reduction.
---

# Always Be Adding
2026

Most applications model state as a set of rows they are allowed to *edit*. An
`UPDATE` is a small act of forgetting: the old value is overwritten, and the
fact that it ever held is gone. This lab explores the opposite discipline, in
which the only verb is **add**. Nothing is ever changed in place. State is what
you get when you *reduce* everything that was ever added.

The idea has two levels, and they have the same shape:

1. **UI.** A user generates a flood of low-level HCI inputs — `pointermove`,
   `keydown`, focus changes, dozens of them a second. The UI *combines* that
   stream into a single high-level **operation input**: one declarative
   statement of intent, such as `{type: 'move', entity: 't3', to: {x: 120, y: 44}}`.
   The operation is what gets appended.
2. **Database.** The app server appends the operation to a durable log. The
   operation is *effected* by appending new rows. A row is a **measurement**,
   and the state of an entity is a reduction over every measurement about it —
   usually cached in a materialized view.

This page is the first rung: it sketches **UI state** this way. The database
half is the same picture at rest, and is sketched at the end.

See:
[home](/),
[event](/lab/event.md),
[input](/lab/input.md),
[viz](/lab/viz.md),
[litmd](/test/lit.md).

______________________________________________________________________
# The claim

If you accept one global convention, a lot of machinery falls out for free.

> **Every relation is a log of measurements.**

A *measurement* is a row that records an observation: this entity, this
attribute, this value. You never edit a measurement and you never remove one.
To "change" an entity you take a new measurement. To "delete" it you record a
measurement that says so. The relation is append-only; the log *is* the truth.

The current state of a row is therefore not stored, it is **derived**: fold the
measurements in order and the last one wins. Because that fold is expensive to
run on every read, we cache it — in a **materialized view**. The view is a
cache, never the source of truth, and it can always be rebuilt by replaying the
log.

That single move buys several things at once:

- **History is free.** The previous value is still there, as an earlier row.
- **Undo is an append.** You don't remove the last operation; you append a
  compensating one. The log only grows.
- **Sync is a tail.** Two replicas that share a prefix of the log only need to
  exchange the measurements after it.
- **The UI and the DB agree.** The same operation that a gesture produces is
  the operation the server appends. There is no translation layer where intent
  gets lost.

______________________________________________________________________
# The pipeline

The whole system is one direction of flow:

```
  HCI inputs            operation            log                 view
  (many, noisy)  ──combine──▶  (one, intent)  ──append──▶  (immutable)  ──reduce──▶  (cached)
```

Read left to right: raw events are *combined* into an operation; the operation
is *appended*; the append is *effected* as measurements; the measurements are
*reduced* into a view. Read right to left and you have the audit trail, the
undo stack, and the replay log.

| stage      | input            | output         | verb      |
|------------|------------------|----------------|-----------|
| combine    | many HCI inputs  | one operation  | fold      |
| append     | one operation    | a longer log   | add       |
| effect     | one operation    | many rows      | add       |
| reduce     | many rows        | a view         | fold      |
| materialize| many rows        | a cached view  | fold tail |

______________________________________________________________________
# The core

Here is the whole thing as a small library. It is pure: no DOM, no network, no
storage. That is the point — the append-only discipline is a data shape, and
the browser and the database are both just clients of it.

The block begins with `/// @module adding`, so litmd renders it but does not
execute it here. The reflector compiles it into a real ES module, served at
`adding.md?module=adding`, which the demo and the tests below import. Edit the
markdown, not a `.js` file.

```js
/// @module adding

// ---------------------------------------------------------------------------
// 1. The log. Append-only: the only verb is `append`.
// ---------------------------------------------------------------------------

/** A fresh, empty log. */
export const emptyLog = () => [];

/** Append operations to a log and return the new log. The old log is untouched. */
export const append = (log, ...ops) => [...log, ...ops];

// ---------------------------------------------------------------------------
// 2. Operations. The high-level unit of intent the UI appends.
// ---------------------------------------------------------------------------

/** Build an operation: a named intent plus its fields. */
export const op = (type, fields = {}) => ({type, ...fields});

// ---------------------------------------------------------------------------
// 3. Measurements. The rows of a relation. A row is a fact, not a cell to edit.
// ---------------------------------------------------------------------------

/** Build a measurement row. */
export const measure = (entity, attr, value) => ({
  type: 'measure', entity, attr, value,
});

// ---------------------------------------------------------------------------
// 4. Effect. An operation is carried out by *appending* measurements.
// ---------------------------------------------------------------------------

/** Expand one operation into the measurements that record it. */
export const effect = (operation) => {
  switch (operation.type) {
    case 'create':
      return [
        measure(operation.entity, 'created', true),
        ...Object.entries(operation.attrs ?? {})
          .map(([attr, value]) => measure(operation.entity, attr, value)),
      ];
    case 'move':
      return [
        measure(operation.entity, 'x', operation.to.x),
        measure(operation.entity, 'y', operation.to.y),
      ];
    case 'set':
      return [measure(operation.entity, operation.attr, operation.value)];
    case 'delete':
      return [measure(operation.entity, 'deleted', true)];
    default:
      return [];
  }
};

// ---------------------------------------------------------------------------
// 5. Reduce. The state of an entity is a fold over every measurement about it.
// ---------------------------------------------------------------------------

/** The initial (empty) view. */
export const emptyView = () => ({entities: {}});

/** Fold one measurement into the view. Later measurements win. */
export const reduce = (view, m) => ({
  entities: {
    ...view.entities,
    [m.entity]: {...(view.entities[m.entity] ?? {}), [m.attr]: m.value},
  },
});

/** Reduce a whole log of measurements into a view. */
export const materialize = (measurements, initial = emptyView()) =>
  measurements.reduce(reduce, initial);

// ---------------------------------------------------------------------------
// 6. Materialized view. A cache of the fold, so appending only folds the tail.
// ---------------------------------------------------------------------------

/** Wrap a reduced view with the number of measurements it has consumed. */
export const materialized = (measurements = []) => ({
  view: materialize(measurements),
  seen: measurements.length,
});

/** Advance a materialized view over only the measurements it has not seen. */
export const sync = (mv, measurements) => ({
  view: measurements.slice(mv.seen).reduce(reduce, mv.view),
  seen: measurements.length,
});

// ---------------------------------------------------------------------------
// 7. The gesture combiner. Many low-level inputs become one operation.
// ---------------------------------------------------------------------------

/** Fold a stream of low-level HCI inputs into high-level operations. */
export const gesture = () => {
  let active = null;
  return {
    /** Feed one input. Returns an operation when a gesture completes, else null. */
    input(evt) {
      switch (evt.type) {
        case 'pointerdown':
          active = {entity: evt.entity, from: evt.point, to: evt.point};
          return null;
        case 'pointermove':
          if (active) active.to = evt.point;
          return null;
        case 'pointerup': {
          if (!active) return null;
          if (evt.point) active.to = evt.point;
          const {entity, to} = active;
          active = null;
          return op('move', {entity, to});
        }
        case 'keydown':
          return evt.key === 'Delete' && evt.entity
            ? op('delete', {entity: evt.entity})
            : null;
        default:
          return null;
      }
    },
    get dragging() {
      return active;
    },
  };
};

// ---------------------------------------------------------------------------
// 8. The pipeline. Inputs in, an appended log and a reduced view out.
// ---------------------------------------------------------------------------

/** Wire the combiner, the log, the effect, and the materialized view together. */
export const pipeline = () => {
  let log = emptyLog();
  let rows = [];
  let mv = materialized(rows);
  const combiner = gesture();

  const commit = (operation) => {
    log = append(log, operation);
    rows = append(rows, ...effect(operation));
    mv = sync(mv, rows);
    return operation;
  };

  return {
    input(evt) {
      const operation = combiner.input(evt);
      if (operation) commit(operation);
      return operation;
    },
    operate(operation) {
      return commit(operation);
    },
    snapshot() {
      return {log, rows, view: mv.view, dragging: combiner.dragging};
    },
  };
};

// ---------------------------------------------------------------------------
// 9. Reads.
// ---------------------------------------------------------------------------

/** The entities that exist and have not been deleted. */
export const live = (view) =>
  Object.entries(view.entities)
    .filter(([, e]) => e.created && !e.deleted)
    .map(([id, e]) => ({id, ...e}));
```

______________________________________________________________________
# Appending is not editing

The first property to check is that `append` never touches the log it was
given. The old log is a value; appending produces a new one. Nothing that has
been added can be un-added.

```js
import {
  emptyLog, append, op, measure, effect,
} from './adding.md?module=adding';

const log0 = emptyLog();
const log1 = append(log0, op('create', {entity: 'a', attrs: {x: 1, y: 2}}));

assertEquals(0, log0.length, 'the empty log is not mutated by append');
assertEquals(1, log1.length, 'append returns a longer log');
assert(log0 !== log1, 'append returns a new value, not the same array');
```

______________________________________________________________________
# An operation is effected by adding rows

An operation is intent. It is not itself a row. The server *effects* it by
appending the measurements that record what happened. A `create` of one entity
with two attributes becomes three rows; a `move` becomes two, one per axis.

```js
import {op, measure, effect} from './adding.md?module=adding';

assertEquals(
  [
    measure('a', 'created', true),
    measure('a', 'x', 1),
    measure('a', 'y', 2),
  ],
  effect(op('create', {entity: 'a', attrs: {x: 1, y: 2}})),
  'a create effects one row per attribute, plus existence',
);

assertEquals(
  [measure('a', 'x', 9), measure('a', 'y', 4)],
  effect(op('move', {entity: 'a', to: {x: 9, y: 4}})),
  'a move effects one row per axis',
);
```

______________________________________________________________________
# The state of a row is a reduction

Now the payoff. Fold the rows and the entity appears. Fold them again with an
extra measurement and the entity changes — but the earlier row is still in the
log, untouched. The view is a *reading* of the log, not a copy of it.

```js
import {materialize, measure} from './adding.md?module=adding';

const rows = [
  measure('a', 'x', 1),
  measure('a', 'x', 99),
];

assertEquals(
  {entities: {a: {x: 99}}},
  materialize(rows),
  'the later measurement wins',
);
assertEquals(2, rows.length, 'but the earlier measurement is still there');
```

Undo falls out of this without any new mechanism. To undo a move, you do not
remove the row — you append a measurement that restores the old value. The log
grows; the view folds back to where it was.

```js
import {append, materialize, measure} from './adding.md?module=adding';

const before = [measure('a', 'x', 1)];
const moved = append(before, measure('a', 'x', 99));
const undone = append(moved, measure('a', 'x', 1));

assertEquals({entities: {a: {x: 1}}}, materialize(undone), 'undo restores the value');
assertEquals(3, undone.length, 'undo is an append, not a delete');
assertEquals(1, before.length, 'and the original log is still intact');
```

______________________________________________________________________
# The view is a cache

A materialized view remembers how far into the log it has folded. Appending
only requires folding the *tail*. This is what makes the append-only model
practical: reads are cheap because the expensive part — the fold — is cached,
and writes are cheap because they only touch the cache's tail.

```js
import {
  materialized, sync, append, measure,
} from './adding.md?module=adding';

const rows = [measure('a', 'x', 1)];
const mv0 = materialized(rows);
assertEquals({entities: {a: {x: 1}}}, mv0.view);
assertEquals(1, mv0.seen, 'the cache knows how much it has folded');

const rows2 = append(rows, measure('a', 'x', 100));
const mv1 = sync(mv0, rows2);

assertEquals({entities: {a: {x: 100}}}, mv1.view, 'the tail is folded in');
assertEquals(2, mv1.seen, 'and the watermark advances');
assertEquals(1, mv0.seen, 'the old cache is untouched');
```

______________________________________________________________________
# Many inputs, one operation

This is the UI half of the claim. A drag is not one input; it is a `pointerdown`
followed by a stream of `pointermove`s and a final `pointerup`. The raw inputs
are low-level and noisy. The *combiner* listens for the shape of the gesture
and emits exactly one high-level operation when the gesture completes.

The moves in the middle produce **nothing** to append. They update only the
in-flight gesture, which is why dragging feels live while the committed view
stays put until you let go.

```js
import {gesture, op} from './adding.md?module=adding';

const g = gesture();

assertEquals(null, g.input({type: 'pointerdown', entity: 'a', point: {x: 0, y: 0}}));
assertEquals(null, g.input({type: 'pointermove', point: {x: 1, y: 1}}));
assertEquals(null, g.input({type: 'pointermove', point: {x: 2, y: 2}}));
assertEquals({entity: 'a', from: {x: 0, y: 0}, to: {x: 2, y: 2}}, g.dragging,
  'the in-flight gesture is visible but not yet an operation');

assertEquals(
  op('move', {entity: 'a', to: {x: 3, y: 3}}),
  g.input({type: 'pointerup', point: {x: 3, y: 3}}),
  'the release collapses the whole drag into one operation',
);
assertEquals(null, g.dragging, 'and the gesture is over');
```

A keystroke is already high-level enough to append directly, so the combiner
passes it through. The point is not that every input needs a gesture, but that
the combiner is the single place where "what the user did" is decided.

```js
import {gesture, op} from './adding.md?module=adding';

const g = gesture();
assertEquals(
  op('delete', {entity: 'a'}),
  g.input({type: 'keydown', key: 'Delete', entity: 'a'}),
  'Delete is already an operation',
);
assertEquals(null, g.input({type: 'keydown', key: 'x', entity: 'a'}),
  'a key that means nothing here appends nothing');
```

______________________________________________________________________
# Persisting the log

The board so far lives in memory: reload the page and the log is gone. To keep
the discipline honest, the log has to survive the browser too, so we store it in
**IndexedDB**. It gives us the three things the append-only model wants and the
simpler stores cannot:

- **A real sequence number.** `autoIncrement` plus `keyPath: 'seq'` makes each
  append an O(1) insert and hands every operation a monotonic id. Because the
  key generator is transactional, that id is a *total order* shared by every
  tab — one history, not one per window.
- **Transactions.** An operation lands atomically, and the measurements it is
  later effected as can land in the same transaction.
- **Room.** Hundreds of megabytes, against the ~5 MB ceiling of `localStorage`
  — which would also force us to rewrite the whole log on every append.

The layout is three object stores:

| store  | key          | holds                                                   |
|--------|--------------|---------------------------------------------------------|
| `ops`  | `seq` (auto) | `{seq, ts, actor, op}` — the durable log                 |
| `view` | `id`         | `{id: 'view', seq, effectVersion, view}` — a checkpoint  |
| `meta` | `key`        | reserved for bookkeeping (a future server watermark)     |

Two deliberate choices. First, **we persist operations, not measurements**: the
rows are re-derived by `effect` whenever the log is folded, so storing them
would be redundant. The module notes exactly where a `measurements` store would
go if we ever needed to index rows without replaying. Second, the `view` row is
a **checkpoint**, not the truth: it records the `seq` it covers and the
`effectVersion` that produced it, so a change to `effect` invalidates it and the
log replays from the start.

```js
/// @module adding-store
import {emptyView, reduce, effect} from './adding.md?module=adding';

// Bump when the meaning of `effect`/`reduce` changes. A checkpoint tagged with
// an older version is ignored and the log is replayed from the beginning.
const EFFECT_VERSION = 1;

// A per-tab identity, stored with every operation so appends from different
// tabs can be told apart (and, later, attributed to a session or user).
const ACTOR = Math.random().toString(36).slice(2, 10);

const CHANNEL = 'adding';

const STORES = ['ops', 'view', 'meta'];

// NOTE: We persist operations, not measurements. The measurement rows are
// re-derived from operations by `effect` every time the log is folded. If the
// derivation ever needs to be durable — to index or query rows without
// replaying the whole log — this is where a `measurements` object store would
// go, written in the *same* transaction as the operation it was effected from:
//
//   db.createObjectStore('measurements', {keyPath: ['seq', 'attr']});
//   store.put({seq, entity, attr, value});   // one row per effect(...)
//
const promisify = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const finished = (transaction) => new Promise((resolve, reject) => {
  transaction.oncomplete = () => resolve();
  transaction.onerror = () => reject(transaction.error);
  transaction.onabort = () => reject(transaction.error);
});

const openDatabase = (name) => new Promise((resolve, reject) => {
  const request = indexedDB.open(name, 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    if (!db.objectStoreNames.contains('ops')) {
      // autoIncrement + keyPath:'seq' makes each append an O(1) insert and
      // gives the log a total order that is consistent across tabs.
      db.createObjectStore('ops', {keyPath: 'seq', autoIncrement: true});
    }
    if (!db.objectStoreNames.contains('view')) {
      db.createObjectStore('view', {keyPath: 'id'});
    }
    if (!db.objectStoreNames.contains('meta')) {
      // Reserved for bookkeeping such as a future server watermark
      // (`lastShippedSeq`), so adding it later needs no schema change.
      db.createObjectStore('meta', {keyPath: 'key'});
    }
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

/** Open (or create) the durable log. */
export async function openLog({name = 'adding', onRemote, onReset} = {}) {
  const db = await openDatabase(name);
  const channel = typeof BroadcastChannel === 'undefined'
    ? null
    : new BroadcastChannel(`${CHANNEL}:${name}`);

  if (channel) {
    channel.onmessage = (event) => {
      const message = event.data;
      if (!message || message.actor === ACTOR) return;
      if (message.reset) onReset?.();
      else onRemote?.(message.seq);
    };
  }

  // Ask the browser not to evict us under storage pressure. Best effort.
  try { await navigator.storage?.persist?.(); } catch {}

  const append = (op) => new Promise((resolve, reject) => {
    const transaction = db.transaction('ops', 'readwrite', {durability: 'strict'});
    const request = transaction.objectStore('ops').add({ts: Date.now(), actor: ACTOR, op});
    let seq;
    request.onsuccess = () => { seq = request.result; };
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => {
      channel?.postMessage({actor: ACTOR, seq});
      resolve(seq);
    };
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });

  const since = (seq) => {
    const transaction = db.transaction('ops', 'readonly');
    const range = IDBKeyRange.lowerBound(seq, true);   // strictly after `seq`
    return promisify(transaction.objectStore('ops').getAll(range));
  };

  const checkpoint = async () =>
    (await promisify(db.transaction('view', 'readonly').objectStore('view').get('view'))) ?? null;

  const save = (view, seq) => {
    const transaction = db.transaction('view', 'readwrite', {durability: 'relaxed'});
    transaction.objectStore('view').put({id: 'view', seq, effectVersion: EFFECT_VERSION, view});
    return finished(transaction);
  };

  const clear = async () => {
    const transaction = db.transaction(STORES, 'readwrite');
    for (const store of STORES) transaction.objectStore(store).clear();
    await finished(transaction);
    channel?.postMessage({actor: ACTOR, reset: true});
  };

  return {
    append,
    since,
    checkpoint,
    save,
    clear,
    close: () => { channel?.close(); db.close(); },
  };
}

/**
 * Fold the durable log into a view: seed from the checkpoint, replay the tail.
 * Returns the whole history too, so a caller can display it.
 */
export async function hydrate(log) {
  const cp = await log.checkpoint();
  const records = await log.since(0);
  const from = cp?.effectVersion === EFFECT_VERSION ? cp.seq : 0;

  let view = from ? cp.view : emptyView();
  for (const record of records) {
    if (record.seq <= from) continue;
    for (const m of effect(record.op)) view = reduce(view, m);
  }

  const seq = records.length ? records[records.length - 1].seq : 0;
  return {view, seq, records};
}
```

Reloading is then a single fold: seed from the checkpoint, replay only the
tail. This is `sync` from the in-memory lab, made durable.

Two tabs on the same board share the log. Every append broadcasts its `seq` on
a `BroadcastChannel`, and a tab that hears one folds the tail it hasn't seen.
No conflict resolution is needed, because IndexedDB already gave the operations
a total order — the same reason the sequence number was worth having.

The store is exercised the same way the rest of the lab is. The test uses its
own database name so it never touches the board's log.

```js
import {openLog, hydrate} from './adding.md?module=adding-store';
import {op} from './adding.md?module=adding';

// (`log` is taken by the core import, so the store binding is named `store`.)
const store = await openLog({name: 'adding-test'});
await store.clear();

const first = await store.append(op('create', {entity: 'a', attrs: {x: 1, y: 2}}));
const second = await store.append(op('move', {entity: 'a', to: {x: 9, y: 4}}));
assert(second > first, 'each append gets a larger sequence number');

const records = await store.since(0);
assertEquals(2, records.length, 'the log holds both operations');
assertEquals('create', records[0].op.type, 'and returns them in order');

const {view, seq} = await hydrate(store);
assertEquals({entities: {a: {created: true, x: 9, y: 4}}}, view, 'the log folds into the view');
assertEquals(second, seq, 'hydration reports the last sequence number');

await store.clear();
assertEquals(0, (await store.since(0)).length, 'clearing empties the log');
store.close();
```

Open the board below and drag a token; then **reload the page**. The tokens come
back, because they were never in the page — they were in the log.

______________________________________________________________________
# A sketch of UI state

Here is the whole pipeline running against a real board — and, now, a real
store. Drag a token: the moves stream in, one operation is appended on release,
the rows appear, and the view reduces. Press **Delete** to append a `delete`
operation; note that the token does not vanish from the log, only from the
*view*. Then **reload the page**: the tokens come back.

Watch the three panels. The **operations** panel is the intent. The
**measurements** panel is the rows the operations were effected as (in memory,
for display only — they are not persisted). The **view** panel is the reduction
— the only panel that is allowed to look "current", and the only one that is a
cache.

```html
<div id="adding-wrap">
  <div id="adding-board" class="adding-board" tabindex="0"
       aria-label="Append-only board. Drag tokens; press Delete to delete one."></div>
  <div class="adding-controls">
    <button id="adding-add">+ token</button>
    <button id="adding-reset">reset</button>
    <span id="adding-status" class="adding-status" aria-live="polite"></span>
  </div>
  <p class="adding-hint">
    Drag a token to append one <code>move</code> operation. Select it and press
    <strong>Delete</strong> to append a <code>delete</code>. The dashed ring is
    the uncommitted gesture.
  </p>
  <div class="adding-panels">
    <div class="adding-panel">
      <h4>operations <span class="adding-count" id="adding-op-count">0</span></h4>
      <ol id="adding-ops"></ol>
    </div>
    <div class="adding-panel">
      <h4>measurements <span class="adding-count" id="adding-measure-count">0</span></h4>
      <ol id="adding-measures"></ol>
    </div>
    <div class="adding-panel">
      <h4>view <span class="adding-count" id="adding-view-count">0</span></h4>
      <pre id="adding-view"></pre>
    </div>
  </div>
</div>
```

```css
#adding-wrap { max-width: 720px; font-family: sans-serif; font-size: 14px; }
.adding-board {
  position: relative;
  height: 260px;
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
.adding-board:focus { box-shadow: 0 0 0 3px rgba(91, 141, 239, .35); }
.adding-token {
  position: absolute;
  width: 26px; height: 26px;
  margin: -13px 0 0 -13px;
  border-radius: 50%;
  box-shadow: 0 1px 3px rgba(0, 0, 0, .25);
  cursor: grab;
}
.adding-token.adding-selected { box-shadow: 0 0 0 3px #fff, 0 0 0 5px #5b8def; }
.adding-ghost {
  position: absolute;
  width: 26px; height: 26px;
  margin: -13px 0 0 -13px;
  border-radius: 50%;
  border: 2px dashed #5b8def;
  pointer-events: none;
}
.adding-controls { display: flex; align-items: center; gap: 8px; margin: 10px 0; }
.adding-controls button {
  padding: 6px 12px;
  border: 1px solid #c9d6ea;
  border-radius: 6px;
  background: #f4f8ff;
  color: #2b3a55;
  cursor: pointer;
}
.adding-controls button:hover { background: #e7f0ff; }
.adding-status { color: #7a8aa5; font-style: italic; }
.adding-hint { color: #55637d; margin: 6px 0 12px; }
.adding-panels { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; }
@media (max-width: 620px) { .adding-panels { grid-template-columns: 1fr; } }
.adding-panel {
  border: 1px solid #dbe4f2;
  border-radius: 6px;
  background: #fdfeff;
  padding: 6px 8px;
  min-width: 0;
}
.adding-panel h4 { margin: 0 0 6px; font-size: 12px; color: #55637d; text-transform: uppercase; letter-spacing: .04em; }
.adding-count { color: #9aa8bf; font-weight: normal; }
.adding-panel ol, .adding-panel pre {
  margin: 0;
  padding: 0;
  list-style: none;
  font-family: monospace;
  font-size: 11px;
  line-height: 1.5;
  color: #3c4a63;
  height: 180px;
  overflow: auto;
}
.adding-panel pre { white-space: pre; }
.adding-i { color: #b3bfd2; }
```

```js
import {op, live, gesture, pipeline, emptyView, reduce, effect} from './adding.md?module=adding';
import {openLog, hydrate} from './adding.md?module=adding-store';

const board = document.getElementById('adding-board');
const opsEl = document.getElementById('adding-ops');
const measuresEl = document.getElementById('adding-measures');
const viewEl = document.getElementById('adding-view');
const statusEl = document.getElementById('adding-status');
const opCount = document.getElementById('adding-op-count');
const measureCount = document.getElementById('adding-measure-count');
const viewCount = document.getElementById('adding-view-count');

// The session is the pipeline, made durable. It keeps the log and the rows in
// memory *for display only*; the operations themselves live in IndexedDB.
async function makeSession() {
  const ops = [];
  const rows = [];
  let view = emptyView();
  let seq = 0;
  const combiner = gesture();

  const absorb = (record) => {
    ops.push(record.op);
    for (const m of effect(record.op)) { rows.push(m); view = reduce(view, m); }
    seq = record.seq;
  };

  try {
    const log = await openLog({
      onRemote: () => refresh(),
      onReset: () => {
        ops.length = 0; rows.length = 0; view = emptyView(); seq = 0; render();
      },
    });

    const {view: hydrated, seq: at, records} = await hydrate(log);
    view = hydrated;
    seq = at;
    for (const record of records) {
      ops.push(record.op);
      for (const m of effect(record.op)) rows.push(m);
    }

    async function refresh() {
      const tail = await log.since(seq);
      if (!tail.length) return;
      for (const record of tail) absorb(record);
      await log.save(view, seq);
      render();
    }

    return {
      persisted: true,
      async input(evt) {
        const operation = combiner.input(evt);
        if (operation) await this.operate(operation);
      },
      async operate(operation) {
        const s = await log.append(operation);
        absorb({seq: s, op: operation});
        await log.save(view, seq);
        render();
      },
      snapshot: () => ({log: ops, rows, view, dragging: combiner.dragging}),
      async reset() {
        await log.clear();
        ops.length = 0; rows.length = 0; view = emptyView(); seq = 0;
      },
    };
  } catch (err) {
    console.warn('IndexedDB unavailable; keeping the log in memory.', err);
    let mem = pipeline();
    return {
      persisted: false,
      async input(evt) { mem.input(evt); render(); },
      async operate(operation) { mem.operate(operation); render(); },
      snapshot: () => mem.snapshot(),
      async reset() { mem = pipeline(); },
    };
  }
}

const session = await makeSession();

// Seed the token counter from the log so a reload never reuses an id.
function seedCounter(operations) {
  let max = -1;
  for (const o of operations) {
    if (typeof o.entity === 'string' && /^t\d+$/.test(o.entity)) {
      max = Math.max(max, Number(o.entity.slice(1)));
    }
  }
  return max + 1;
}

let nextId = seedCounter(session.snapshot().log);
let selected = null;
let dragging = null;

const COLORS = ['#5b8def', '#e0709a', '#4fb286', '#d9a441', '#9b6dd6'];
const colorFor = (id) =>
  COLORS[[...id].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % COLORS.length];

const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'}[c]));

const localPoint = (event) => {
  const rect = board.getBoundingClientRect();
  return {x: Math.round(event.clientX - rect.left), y: Math.round(event.clientY - rect.top)};
};

function render() {
  const {log, rows, view, dragging: drag} = session.snapshot();

  board.querySelectorAll('.adding-token, .adding-ghost').forEach((el) => el.remove());

  for (const entity of live(view)) {
    const el = document.createElement('div');
    el.className = 'adding-token' + (entity.id === selected ? ' adding-selected' : '');
    el.dataset.id = entity.id;
    el.style.left = entity.x + 'px';
    el.style.top = entity.y + 'px';
    el.style.background = entity.color;
    board.appendChild(el);
  }

  if (drag) {
    const ghost = document.createElement('div');
    ghost.className = 'adding-ghost';
    ghost.style.left = drag.to.x + 'px';
    ghost.style.top = drag.to.y + 'px';
    board.appendChild(ghost);
  }

  const rowHtml = (items) => items
    .map((it, i) => `<li><span class="adding-i">${i}</span> ${esc(JSON.stringify(it))}</li>`)
    .join('');

  opsEl.innerHTML = rowHtml(log);
  measuresEl.innerHTML = rowHtml(rows);
  viewEl.textContent = JSON.stringify(live(view), null, 2);
  opCount.textContent = log.length;
  measureCount.textContent = rows.length;
  viewCount.textContent = live(view).length;
  statusEl.textContent = [
    session.persisted ? 'persisted to IndexedDB' : 'in-memory (IndexedDB unavailable)',
    drag ? 'dragging (uncommitted)' : '',
  ].filter(Boolean).join(' · ');
}

async function addToken() {
  const id = 't' + (nextId++);
  const rect = board.getBoundingClientRect();
  const x = 40 + Math.round(Math.random() * Math.max(1, rect.width - 80));
  const y = 40 + Math.round(Math.random() * Math.max(1, rect.height - 80));
  await session.operate(op('create', {entity: id, attrs: {x, y, color: colorFor(id)}}));
  selected = id;
  render();
}

board.addEventListener('pointerdown', (event) => {
  const token = event.target.closest('.adding-token');
  if (!token) return;
  board.focus();
  selected = token.dataset.id;
  dragging = selected;
  board.setPointerCapture(event.pointerId);
  session.input({type: 'pointerdown', entity: selected, point: localPoint(event)});
  render();
});

board.addEventListener('pointermove', (event) => {
  if (!dragging) return;
  session.input({type: 'pointermove', point: localPoint(event)});
  render();
});

board.addEventListener('pointerup', (event) => {
  if (!dragging) return;
  session.input({type: 'pointerup', point: localPoint(event)});
  dragging = null;
  render();
});

board.addEventListener('keydown', (event) => {
  if (event.key !== 'Delete' && event.key !== 'Backspace') return;
  if (!selected) return;
  event.preventDefault();
  session.input({type: 'keydown', key: 'Delete', entity: selected});
  selected = null;
  render();
});

document.getElementById('adding-add').addEventListener('click', () => {
  addToken();
  board.focus();
});

document.getElementById('adding-reset').addEventListener('click', async () => {
  if (!confirm('Delete the entire log? This cannot be undone.')) return;
  await session.reset();
  nextId = 0;
  selected = null;
  dragging = null;
  render();
});

// Seed a fresh log; a reload restores whatever was already there.
if (live(session.snapshot().view).length === 0) {
  await addToken();
  await addToken();
  await addToken();
}
render();
```

______________________________________________________________________
# What the demo shows

If the module compiled and the board is live, the pipeline really is a fold over
inputs. We can drive it without the DOM at all and check what a drag leaves
behind.

A `create` with three attributes effects **four** rows (`created`, `x`, `y`,
`color`), and a `move` effects two. So this little session has two operations
but six measurements. The row count and the operation count are different
numbers because one operation is many rows.

```js
import {pipeline, op, live} from './adding.md?module=adding';

const p = pipeline();
p.operate(op('create', {entity: 't', attrs: {x: 0, y: 0, color: 'red'}}));
p.input({type: 'pointerdown', entity: 't', point: {x: 0, y: 0}});
for (let i = 1; i <= 5; i++) p.input({type: 'pointermove', point: {x: i, y: i}});
p.input({type: 'pointerup', point: {x: 6, y: 6}});

const snap = p.snapshot();
assertEquals(2, snap.log.length, 'a create and one move were appended');
assertEquals('move', snap.log[1].type, 'five moves collapsed into one operation');
assertEquals(6, snap.rows.length, '4 rows for the create + 2 for the move');
assertEquals(
  {id: 't', created: true, x: 6, y: 6, color: 'red'},
  live(snap.view)[0],
  'the view reduced to the final position',
);
```

The mismatch between the log length and the row length is the whole reason the
two layers are worth separating. **The operation log is what the user did. The
measurement log is what the world now holds.** They have different lengths, and
neither one can be derived from the other without the `effect` rule.

______________________________________________________________________
# Where this goes

The UI half is only half. The same shape is meant to run all the way down:

1. **The client log ships.** The operation the gesture produced is the request
   body. The UI does not send a diff or a mutated object; it sends *what the
   user did*. This is now real on the client: the log is durable in IndexedDB
   and shared across tabs. The remaining piece is to ship it — optimistic local
   appends let the view update before the server agrees, and a rejected
   operation is simply not in the server's log.
2. **The server appends.** The server's durable log is the operation log. It
   effects each operation into measurements and stores them. `INSERT` is the
   only statement it needs.
3. **The view is materialized.** The reduction runs in the database, in a
   materialized view refreshed from the tail. The application reads the view,
   not the log, and never writes a row in place.
4. **Undo, replay, and sync are the same operation.** Compensating operations,
   point-in-time reads, and replica catch-up are all "fold some suffix of the
   log". No special cases.

What is left to explore: how to bound the log (the checkpoint is already a
snapshot, so compaction only has to persist it before dropping the prefix it
covers), how to name measurements so the reduction is order-independent when it
can be, how to keep the materialized view from becoming a second source of
truth, how the client and server agree on the `effect` rule that both must
share, and where a server watermark (`lastShippedSeq`) belongs in `meta` once
there is a server to acknowledge anything. But the seed is here: **always be
adding.**
