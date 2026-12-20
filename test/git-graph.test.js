// test/git-graph.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { compileMarkdownModule } from "../lib/litmd-modules.js";
import { stree } from "../lib/stree.js";

async function loadModule(path, name) {
  const markdown = readFileSync(new URL(path, import.meta.url), "utf8");
  const { code } = compileMarkdownModule(markdown, name, {
    sourcePath: path, sourceUrl: `/__litmd__/${path}`, sourceContent: markdown,
  });
  return import("data:text/javascript," + encodeURIComponent(code));
}

const graph = await loadModule("../lab/git/graph.md", "git-graph");
const svc = await loadModule("../lab/git/service.md", "git-service");
const { reduce, DELETE } = await loadModule("../lab/git/reducer.md", "git-reducer");

// ---------------------------------------------------------------------------
// A repository with a fork, built from plumbing.
// ---------------------------------------------------------------------------

const dir = mkdtempSync(join(tmpdir(), "git-graph-"));
const run = svc.createLocalRunner();
await run(["init", "-q", "-b", "main"], { cwd: dir });
const git = svc.createGit({ run, repo: dir });

const at = (day) => ({ name: "Test", email: "test@example.com", date: `2020-01-0${day}T00:00:00Z` });

async function commit(files, parents, message, day) {
  const entries = [];
  for (const [name, content] of Object.entries(files)) {
    const oid = await git.hashObject({ content });
    entries.push({ mode: "100644", type: "blob", oid, name });
  }
  const tree = await git.mktree({ entries });
  return git.commitTree({ tree, parents, message, author: at(day), committer: at(day) });
}

const base = await commit({ "a.txt": "base\n" }, [], "base", 1);
const m1 = await commit({ "a.txt": "main1\n" }, [base], "main1", 2);
const m2 = await commit({ "a.txt": "main2\n", "b.txt": "new\n" }, [m1], "main2", 3);
const f1 = await commit({ "a.txt": "feature\n" }, [base], "feature", 4);

// A real merge: two parents. Linearized onto the first (m2); f1 is metadata.
const mergedTree = await git.mktree({ entries: [
  { mode: "100644", type: "blob", oid: await git.hashObject({ content: "main2\n" }), name: "a.txt" },
  { mode: "100644", type: "blob", oid: await git.hashObject({ content: "new\n" }), name: "b.txt" },
] });
const m3 = await git.commitTree({ tree: mergedTree, parents: [m2, f1], message: "merge", author: at(5), committer: at(5) });

await git.updateRef({ ref: "refs/heads/main", oid: m3 });
await git.updateRef({ ref: "refs/heads/feature", oid: f1 });

test.after(() => rmSync(dir, { recursive: true, force: true }));

const built = await graph.buildCommitTree(git, { stree, reduce, DELETE, all: true, limit: 20 });

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

test("every reachable commit becomes one node", () => {
  assert.equal(built.tree.nodes.length, 6); // root + 5 commits
  for (const oid of [base, m1, m2, f1, m3]) {
    assert.ok(built.nodesByOid.has(oid), `node for ${oid}`);
  }
});

test("a node's residue is the state listing at that commit", async () => {
  const listing = await git.lsTree({ rev: m2 });
  const expected = Object.fromEntries(listing.map((e) => [e.path, `${e.mode}:${e.oid}`]));
  assert.deepEqual(built.nodesByOid.get(m2).residue, expected);
});

test("a node's value carries the delta, parents, and message", () => {
  const node = built.nodesByOid.get(m2);
  assert.equal(node.value.subject, "main2");
  assert.deepEqual(node.value.parents, [m1]);
  assert.ok("b.txt" in node.value.delta, "the new file is in the delta");
  assert.ok("a.txt" in node.value.delta, "the changed file is in the delta");
});

test("a fork becomes a second stree branch", () => {
  assert.equal(built.tree.branches.length, 2);
  assert.equal(built.tree.branches[0].value.oid, m3, "main tip (after merge)");
  assert.equal(built.tree.branches[1].value.oid, f1, "feature tip");
});

// ---------------------------------------------------------------------------
// Layout and selection
// ---------------------------------------------------------------------------

test("layout is left-aligned per lane, with the first commit at the upper-left", () => {
  const layout = graph.layoutStree(built.tree, {nodesByOid: built.nodesByOid});
  const graphNodes = built.tree.nodes.filter((n) => n !== built.tree.root);
  assert.equal(layout.positions.size, graphNodes.length, "the stree root is not drawn");
  assert.ok(layout.width > 0 && layout.height > 0);

  // the first commit is the unique upper-left node
  const firstPos = layout.positions.get(built.nodesByOid.get(base));
  for (const position of layout.positions.values()) {
    assert.ok(position.x >= firstPos.x && position.y >= firstPos.y);
  }

  // every row begins at the left edge
  for (const laneNodes of layout.lanes.values()) {
    assert.equal(layout.positions.get(laneNodes[0]).x, firstPos.x, "a new row starts at the left");
  }

  // within a lane, later commits are further right
  const m1x = layout.positions.get(built.nodesByOid.get(m1)).x;
  const m2x = layout.positions.get(built.nodesByOid.get(m2)).x;
  assert.ok(m2x > m1x, "later commits in a lane are further right");

  // the fork sits in a different lane
  assert.notEqual(
    layout.positions.get(built.nodesByOid.get(m2)).y,
    layout.positions.get(built.nodesByOid.get(f1)).y,
  );
});

test("layout draws parent edges and dashed merge edges", () => {
  const layout = graph.layoutStree(built.tree, {nodesByOid: built.nodesByOid});
  const parents = layout.edges.filter((e) => e.kind === "parent");
  const merges = layout.edges.filter((e) => e.kind === "merge");
  const graphNodes = built.tree.nodes.filter((n) => n !== built.tree.root);
  assert.equal(parents.length, graphNodes.length - 1, "one parent edge per commit after the first");
  assert.equal(merges.length, 1, "the merge contributes one secondary-parent edge");
  assert.equal(merges[0].from, built.nodesByOid.get(f1));
  assert.equal(merges[0].to, built.nodesByOid.get(m3));
});

test("shortRef trims ref prefixes for labels", () => {
  assert.equal(graph.shortRef("refs/heads/main"), "main");
  assert.equal(graph.shortRef("refs/tags/v1.0"), "v1.0");
  assert.equal(graph.shortRef("refs/remotes/origin/main"), "origin/main");
  assert.equal(graph.shortRef("HEAD"), "HEAD");
});

test("WASD moves spatially: A/D within a row, W/S between rows", () => {
  const { tree, nodesByOid } = built;
  const nBase = nodesByOid.get(base);
  const nM1 = nodesByOid.get(m1);
  const nM2 = nodesByOid.get(m2);
  const nM3 = nodesByOid.get(m3);
  const nF1 = nodesByOid.get(f1);

  // within a row: A left, D right
  assert.equal(graph.moveSelection(tree, nM1, "a"), nBase, "A = left");
  assert.equal(graph.moveSelection(tree, nM1, "d"), nM2, "D = right");
  assert.equal(graph.moveSelection(tree, nM3, "d"), nM3, "nothing to the right");

  // between rows: S down, W up (nearest column)
  assert.equal(graph.moveSelection(tree, nM1, "s"), nF1, "S = down a row");
  assert.equal(graph.moveSelection(tree, nF1, "w"), nBase, "W = up a row");
  assert.equal(graph.moveSelection(tree, nM1, "w"), nM1, "no row above");
  assert.equal(graph.moveSelection(tree, nF1, "s"), nF1, "no row below");
});
