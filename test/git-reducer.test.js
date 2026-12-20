// test/git-reducer.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { compileMarkdownModule } from "../lib/litmd-modules.js";
import { combine, DELETE as combineDelete } from "../lib/simpatico.js";

// The reducer lives in litmd. Extract the `@module git-reducer` fence and load
// it as a real ES module — the "export" path in miniature.
const markdown = readFileSync(new URL("../lab/git/reducer.md", import.meta.url), "utf8");
const { code } = compileMarkdownModule(markdown, "git-reducer", {
  sourcePath: "lab/git/reducer.md",
  sourceUrl: "/__litmd__/lab/git/reducer.md",
  sourceContent: markdown,
});

const { applyDelta, applyAll, threeWay, reduce, DELETE } = await import(
  "data:text/javascript," + encodeURIComponent(code)
);

test("applyDelta sets and preserves entries", () => {
  const listing = { "a.txt": "100644:aaa", "b.txt": "100644:bbb" };
  assert.deepEqual(applyDelta(listing, { "a.txt": "100644:aaa2" }), {
    "a.txt": "100644:aaa2",
    "b.txt": "100644:bbb",
  });
});

test("applyDelta does not mutate its input", () => {
  const listing = { "a.txt": "100644:aaa" };
  applyDelta(listing, { "b.txt": "100644:bbb" });
  assert.deepEqual(listing, { "a.txt": "100644:aaa" });
});

test("applyDelta removes paths on DELETE", () => {
  const listing = { "a.txt": "100644:aaa", "b.txt": "100644:bbb" };
  assert.deepEqual(applyDelta(listing, { "b.txt": DELETE }), {
    "a.txt": "100644:aaa",
  });
});

test("applyAll folds deltas from the empty listing", () => {
  const d1 = { "a.txt": "100644:aaa", "b.txt": "100644:bbb" };
  const d2 = { "a.txt": "100644:aaa2", "c.txt": "100644:ccc" };
  assert.deepEqual(applyAll([d1, d2]), {
    "a.txt": "100644:aaa2",
    "b.txt": "100644:bbb",
    "c.txt": "100644:ccc",
  });
});

test("DELETE is combine's tombstone", () => {
  assert.equal(DELETE, combineDelete);
});

test("combine applies a delta identically", () => {
  const listing = { "a.txt": "100644:aaa", "b.txt": "100644:bbb" };
  const delta = { "b.txt": DELETE, "c.txt": "100644:ccc" };
  assert.deepEqual(combine(listing, delta), applyDelta(listing, delta));
});

test("threeWay takes the changed side", () => {
  const base = { p: "100644:base" };
  const a = applyDelta(base, { p: "100644:a" });
  assert.deepEqual(threeWay(base, a, base), a, "only a changed");
  assert.deepEqual(threeWay(base, base, a), a, "only b changed");
});

test("threeWay honours deletions", () => {
  const base = { p: "100644:base", q: "100644:q" };
  const a = applyDelta(base, { p: DELETE });
  assert.deepEqual(threeWay(base, a, base), { q: "100644:q" }, "a deleted p, b did not");
});

test("threeWay reports conflicts; combine does not", () => {
  const base = { p: "100644:base" };
  const a = applyDelta(base, { p: "100644:a" });
  const b = applyDelta(base, { p: "100644:b" });
  assert.deepEqual(threeWay(base, a, b), { p: "<conflict>" });
  // two-way combine silently picks b, which is not a merge.
  assert.deepEqual(combine(a, b), { p: "100644:b" });
});

test("reduce folds a node value's delta and ignores oid/parents", () => {
  const listing = { "a.txt": "100644:aaa", "b.txt": "100644:bbb" };
  const value = {
    oid: "abc123",
    delta: { "a.txt": "100644:aaa2" },
    parents: ["def456"],
  };
  assert.deepEqual(reduce(listing, value), {
    "a.txt": "100644:aaa2",
    "b.txt": "100644:bbb",
  });
  assert.deepEqual(reduce(listing, value), applyDelta(listing, value.delta));
});

test("reduce tolerates a root value with no delta", () => {
  assert.deepEqual(reduce({ "a.txt": "100644:aaa" }, { oid: null }), {
    "a.txt": "100644:aaa",
  });
});

test("merge residue is the first parent's state plus the resolved delta", () => {
  const residueA = { p: "100644:a", q: "100644:q" };
  const mergeDelta = { q: "100644:q2" };
  assert.deepEqual(applyDelta(residueA, mergeDelta), {
    p: "100644:a",
    q: "100644:q2",
  });
});
