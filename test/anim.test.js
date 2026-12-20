// test/anim.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { compileMarkdownModule } from "../lib/litmd-modules.js";
import { stree } from "../lib/simpatico.js";

async function loadModule(path, name) {
  const markdown = readFileSync(new URL(path, import.meta.url), "utf8");
  const { code } = compileMarkdownModule(markdown, name, {
    sourcePath: path, sourceUrl: `/__litmd__/${path}`, sourceContent: markdown,
  });
  return import("data:text/javascript," + encodeURIComponent(code));
}

const anim = await loadModule("../lab/anim/anim.md", "anim");
const {
  op, effect, measure, reduce, applyOp, emptyScene, describeOp,
  timeline, sceneAt, interpolateValue, ease, DURATION,
} = anim;

const fold = (scene, ops) => ops.reduce(applyOp, scene);

// ---------------------------------------------------------------------------
// effect: operation -> measurements
// ---------------------------------------------------------------------------

test("an operation is effected into one measurement per attribute", () => {
  assert.deepEqual(
    effect(op("create", { entity: "t", shape: "circle", attrs: { x: 10, y: 20 } })),
    [
      measure("t", "created", true),
      measure("t", "type", "circle"),
      measure("t", "x", 10),
      measure("t", "y", 20),
    ],
  );
});

test("relative operations resolve against the scene they are applied to", () => {
  const scene = fold(emptyScene(), [op("create", { entity: "t", attrs: { x: 10, y: 20 } })]);
  assert.deepEqual(effect(op("move", { entity: "t", dx: 5, dy: -5 }), scene), [
    measure("t", "x", 15),
    measure("t", "y", 15),
  ]);
  assert.deepEqual(effect(op("rotate", { entity: "t", by: 90 }), scene), [measure("t", "rotate", 90)]);
  assert.deepEqual(effect(op("scale", { entity: "t", by: 2 }), scene), [measure("t", "scale", 2)]);
});

test("absolute operations ignore the scene", () => {
  assert.deepEqual(effect(op("move", { entity: "t", to: { x: 1, y: 2 } })), [
    measure("t", "x", 1),
    measure("t", "y", 2),
  ]);
  assert.deepEqual(effect(op("color", { entity: "t", fill: "#abc" })), [measure("t", "fill", "#abc")]);
  assert.deepEqual(effect(op("delete", { entity: "t" })), [measure("t", "deleted", true)]);
  assert.deepEqual(effect(op("wait", { duration: 250 })), []);
});

// ---------------------------------------------------------------------------
// the fold: scene is a residue
// ---------------------------------------------------------------------------

test("later measurements win and the scene is derived, never stored", () => {
  const scene = fold(emptyScene(), [
    op("create", { entity: "t", attrs: { x: 0, y: 0 } }),
    op("move", { entity: "t", to: { x: 9, y: 4 } }),
  ]);
  assert.deepEqual(scene, { t: { created: true, type: "rect", x: 9, y: 4 } });
});

test("applyOp is pure", () => {
  const before = fold(emptyScene(), [op("create", { entity: "t", attrs: { x: 0, y: 0 } })]);
  const snapshot = JSON.parse(JSON.stringify(before));
  applyOp(before, op("move", { entity: "t", to: { x: 99, y: 99 } }));
  assert.deepEqual(before, snapshot, "the input scene is untouched");
});

test("always-adding: undo is an append, not a delete", () => {
  const scene = fold(emptyScene(), [op("create", { entity: "t", attrs: { x: 0, y: 0 } })]);
  const moved = applyOp(scene, op("move", { entity: "t", to: { x: 100, y: 100 } }));
  const undone = applyOp(moved, op("move", { entity: "t", to: { x: 0, y: 0 } }));
  assert.deepEqual(undone, scene, "a compensating operation restores the scene");
  assert.deepEqual(moved, { t: { created: true, type: "rect", x: 100, y: 100 } },
    "and the intermediate scene is still reachable");
});

test("delete removes the entity from the derived scene", () => {
  const scene = fold(emptyScene(), [
    op("create", { entity: "t", attrs: { x: 0, y: 0 } }),
    op("delete", { entity: "t" }),
  ]);
  assert.deepEqual(scene, {});
});

test("reduce applies a single measurement", () => {
  assert.deepEqual(reduce({}, measure("t", "x", 1)), { t: { x: 1 } });
  assert.deepEqual(reduce({ t: { x: 1 } }, measure("t", "x", 2)), { t: { x: 2 } });
  assert.deepEqual(reduce({ t: { x: 1 } }, measure("t", "deleted", true)), {});
});

// ---------------------------------------------------------------------------
// interpolation and time
// ---------------------------------------------------------------------------

test("numbers and colors tween; discrete attributes switch", () => {
  assert.equal(interpolateValue(0, 10, 0.5), 5);
  assert.equal(interpolateValue("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(interpolateValue("a", "b", 0.5), "a");
  assert.equal(interpolateValue("a", "b", 1), "b");
  assert.equal(interpolateValue(undefined, 7, 0.5), 7, "a missing attribute appears");
  assert.equal(interpolateValue(7, undefined, 0.5), 7, "and does not vanish");
});

test("easing is a pure curve", () => {
  assert.equal(ease("linear", 0.5), 0.5);
  assert.equal(ease("in", 0.5), 0.25);
  assert.equal(ease("nope", 0.5), 0.5, "unknown names fall back to linear");
});

test("a timeline concatenates durations and interpolates the scene", () => {
  const path = [
    { residue: { t: { x: 0 } } },
    { value: op("move", { entity: "t", to: { x: 10 }, duration: 100 }), residue: { t: { x: 10 } } },
  ];
  const tl = timeline(path);
  assert.equal(tl.total, 100);
  assert.deepEqual(sceneAt(tl, 0), { t: { x: 0 } });
  assert.deepEqual(sceneAt(tl, 50), { t: { x: 5 } });
  assert.deepEqual(sceneAt(tl, 100), { t: { x: 10 } });
  assert.deepEqual(sceneAt(tl, 999), { t: { x: 10 } }, "clamped past the end");
});

test("a wait consumes time without changing the scene", () => {
  const path = [
    { residue: { t: { x: 0 } } },
    { value: op("move", { entity: "t", to: { x: 10 }, duration: 100 }), residue: { t: { x: 10 } } },
    { value: op("wait", { duration: 200 }), residue: { t: { x: 10 } } },
  ];
  const tl = timeline(path);
  assert.equal(tl.total, 300);
  assert.deepEqual(sceneAt(tl, 250), { t: { x: 10 } }, "the scene holds during the wait");
});

test("the default duration is used when an operation omits one", () => {
  const tl = timeline([
    { residue: {} },
    { value: op("wait", {}), residue: {} },
  ]);
  assert.equal(tl.total, DURATION);
});

// ---------------------------------------------------------------------------
// stree integration
// ---------------------------------------------------------------------------

test("the stree residue is the scene at a node", () => {
  const tree = stree({ t: { x: 0, y: 0 } }, applyOp);
  const a = tree.add(op("move", { entity: "t", to: { x: 10, y: 0 } }));
  const b = tree.add(op("move", { entity: "t", to: { x: 10, y: 20 } }));

  assert.deepEqual(tree.residue(a), { t: { x: 10, y: 0 } });
  assert.deepEqual(tree.residue(b), { t: { x: 10, y: 20 } });
});

test("branching creates alternate animations from a shared prefix", () => {
  const tree = stree({ t: { x: 0, y: 0 } }, applyOp);
  const root = tree.root;
  tree.add(op("move", { entity: "t", to: { x: 10, y: 0 } }));
  // branch from the root: a different first move
  const other = tree.add(op("move", { entity: "t", to: { x: 0, y: 50 } }), root);

  assert.equal(tree.branches.length, 2, "two live branches");
  assert.deepEqual(tree.residue(other), { t: { x: 0, y: 50 } });
  assert.deepEqual(tree.residue(tree.branches[0]), { t: { x: 10, y: 0 } },
    "the first branch is still reachable");
});

test("a path through the stree is a timeline", () => {
  const tree = stree({ t: { x: 0, y: 0 } }, applyOp);
  tree.add(op("move", { entity: "t", to: { x: 100, y: 0 }, duration: 1000, ease: "in" }));
  const tl = timeline(tree.nodePath());
  assert.equal(tl.total, 1000);
  // ease("in", 0.5) = 0.25, so the scene is a quarter of the way
  assert.deepEqual(sceneAt(tl, 500), { t: { x: 25, y: 0 } });
});

test("describeOp names each operation", () => {
  assert.equal(describeOp(op("move", { entity: "t", dx: 3, dy: 4 })), "move t by (3,4)");
  assert.equal(describeOp(op("wait", { duration: 250 })), "wait 250ms");
  assert.equal(describeOp(op("delete", { entity: "t" })), "delete t");
});
