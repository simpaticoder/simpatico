// test/rng.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { compileMarkdownModule } from "../lib/litmd-modules.js";

// The library source lives in litmd. Extract the `@module rng` fence and load
// it as a real ES module. This is the "export" path in miniature: the markdown
// is the source of truth, the compiled code is the artifact.
const markdown = readFileSync(new URL("../lab/rng.md", import.meta.url), "utf8");
const { code } = compileMarkdownModule(markdown, "rng", {
  sourcePath: "lab/rng.md",
  sourceUrl: "/__litmd__/lab/rng.md",
  sourceContent: markdown,
});

const rng = await import("data:text/javascript," + encodeURIComponent(code));

test("make() is deterministic for a seed", () => {
  const a = rng.make(42);
  const b = rng.make(42);
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
});

test("different seeds diverge", () => {
  assert.notDeepEqual([rng.make(1)(), rng.make(1)()], [rng.make(2)(), rng.make(2)()]);
});

test("floats stay in [0, 1)", () => {
  const random = rng.make(1);
  for (let i = 0; i < 1000; i++) {
    const value = random();
    assert.ok(value >= 0 && value < 1, `out of range: ${value}`);
  }
});

test("int() is inclusive at both ends", () => {
  const random = rng.make(2);
  const seen = new Set();
  for (let i = 0; i < 1000; i++) seen.add(rng.int(random, 1, 6));
  assert.deepEqual([...seen].sort((x, y) => x - y), [1, 2, 3, 4, 5, 6]);
});

test("pick() returns a member", () => {
  const random = rng.make(3);
  const items = ["a", "b", "c"];
  for (let i = 0; i < 100; i++) {
    assert.ok(items.includes(rng.pick(random, items)));
  }
});

test("shuffle() permutes without mutating", () => {
  const random = rng.make(4);
  const source = [1, 2, 3, 4, 5];
  const shuffled = rng.shuffle(random, source);
  assert.deepEqual(source, [1, 2, 3, 4, 5], "source untouched");
  assert.deepEqual(shuffled.slice().sort((a, b) => a - b), source);
});

test("shuffle() is deterministic for a seed", () => {
  assert.deepEqual(
    rng.shuffle(rng.make(9), [1, 2, 3, 4, 5]),
    rng.shuffle(rng.make(9), [1, 2, 3, 4, 5]),
  );
});
