---
title: RNG
date: 2026-11-25
description: A tiny deterministic random number library, written in litmd. Synthetic and self-contained, used to exercise the ideation to finalization to export path.
---

# RNG
2026

A synthetic library to test the litmd library workflow. Nothing here is clever:
it is the smallest thing that is still a real library — pure functions, no
dependencies, deterministic, and easy to assert against.

See:
[litmd](/test/lit.md),
[viz](/lab/viz.md),
[assets](/lab/assets.md).

_________________________________________________________
# Ideation

The seed is the whole idea. Keep an integer, mix it, hand back a float in
`[0, 1)`. The classic mulberry32 mix is small enough to hold in your head and
good enough to look random.

The first version ran inline, so it printed as it executed:

```js
const make = (seed = 1) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const random = make(7);
log([random(), random(), random()]);
```

Two things fall out of that experiment:

1. The raw float is the primitive; everything else (`int`, `pick`, `shuffle`)
   should be a helper built on top of a `random` function.
2. A `random` function is a *value* we can pass around, which makes the helpers
   pure and trivially testable — hand them a fixed sequence and they are done.

_________________________________________________________
# Finalization

The library, as a litmd `@module`. The leading `///` is litmd's "do not run
this block inline" signal, so the page displays it without executing it. A
server compiles the same URL with `?module=rng` to get the JavaScript.

```js
/// @module rng
/**
 * A tiny deterministic random library.
 *
 * `make(seed)` returns a function yielding floats in [0, 1). The helpers below
 * take that function so they stay pure and reproducible: the same seed gives
 * the same sequence, in the browser and in Node.
 */

/** Build a seeded random function yielding floats in [0, 1). */
export function make(seed = 1) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An integer in [min, max], inclusive. */
export function int(random, min, max) {
  return min + Math.floor(random() * (max - min + 1));
}

/** One element of a non-empty array. */
export function pick(random, array) {
  return array[int(random, 0, array.length - 1)];
}

/** A new array: the same elements, in shuffled order (Fisher-Yates). */
export function shuffle(random, array) {
  const result = array.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = int(random, 0, i);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
```

_________________________________________________________
# Tests

Canonical for the finalized code above. The `@module` body is a real ES module,
so the tests compare a hand-built sequence against the exported functions.

```js
///
// rng(node) — run with: node --test test/rng.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { compileMarkdownModule } from '../lib/litmd-modules.js';

const markdown = readFileSync(new URL('./rng.md', import.meta.url), 'utf8');
const { code } = compileMarkdownModule(markdown, 'rng');

const rng = await import('data:text/javascript,' + encodeURIComponent(code));

test('make() is deterministic for a seed', () => {
  const a = rng.make(42), b = rng.make(42);
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
});

test('floats stay in [0, 1)', () => {
  const random = rng.make(1);
  for (let i = 0; i < 1000; i++) {
    const value = random();
    assert.ok(value >= 0 && value < 1, `out of range: ${value}`);
  }
});

test('int() is inclusive at both ends', () => {
  const random = rng.make(2);
  const seen = new Set();
  for (let i = 0; i < 1000; i++) seen.add(rng.int(random, 1, 6));
  assert.deepEqual([...seen].sort((x, y) => x - y), [1, 2, 3, 4, 5, 6]);
});

test('pick() returns a member', () => {
  const random = rng.make(3);
  for (let i = 0; i < 100; i++) {
    assert.ok(['a', 'b', 'c'].includes(rng.pick(random, ['a', 'b', 'c'])));
  }
});

test('shuffle() permutes without mutating', () => {
  const random = rng.make(4);
  const source = [1, 2, 3, 4, 5];
  const shuffled = rng.shuffle(random, source);
  assert.deepEqual(source, [1, 2, 3, 4, 5], 'source untouched');
  assert.deepEqual(shuffled.slice().sort((a, b) => a - b), source);
});

test('shuffle() is deterministic for a seed', () => {
  assert.deepEqual(
    rng.shuffle(rng.make(9), [1, 2, 3, 4, 5]),
    rng.shuffle(rng.make(9), [1, 2, 3, 4, 5]),
  );
});
```
