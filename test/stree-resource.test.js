// Integration test tree for the stree resource (lab/stree/resource.md).
//
// Every @module in the page is a variation. Each exports a scenario; this
// harness builds the tree, checks its branch residues, serializes it, rebuilds
// it, and checks again. Results are themselves reduced through an stree, so the
// first version of the "tree" is a single branch with one node per variation.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { extractModules } from "../lib/litmd-modules.js";
import { importLitmdModule } from "../lib/litmd-import.js";
import { stree, fromArray, fromString } from "../lib/stree.js";

const RESOURCE = new URL("../lab/stree/resource.md", import.meta.url);
const markdown = readFileSync(RESOURCE, "utf8");
const names = [...extractModules(markdown).keys()];

const count = (a, b) => ({
  passed: a.passed + (b.passed || 0),
  failed: a.failed + (b.failed || 0),
  failures: a.failures.concat(b.failures || []),
});

test("stree resource: every scenario builds, matches, and round-trips", async () => {
  const totals = stree({ passed: 0, failed: 0, failures: [] }, count);

  for (const name of names) {
    try {
      const { scenario } = await importLitmdModule(RESOURCE, name);
      assert.ok(scenario, `${name} must export a scenario`);
      assert.equal(scenario.name, name, `${name} scenario.name`);

      const built = fromArray(scenario.ops, scenario.reducer);
      assert.deepEqual(built.residues(), scenario.residues, `${name} residues`);

      const rebuilt = fromString(built.serializeToString(), scenario.reducer);
      assert.deepEqual(rebuilt.residues(), scenario.residues, `${name} round-trip residues`);
      assert.deepEqual(rebuilt.toArray(), built.toArray(), `${name} round-trip shape`);

      totals.add({ passed: 1, failed: 0 });
    } catch (error) {
      totals.add({ passed: 0, failed: 1, failures: [`${name}: ${error.message}`] });
    }
  }

  const result = totals.residue();
  assert.deepEqual(result.failures, [], "every variation should pass");
  assert.equal(result.failed, 0);
  assert.equal(result.passed, names.length);
});
