// test/git-trail.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { compileMarkdownModule } from "../lib/litmd-modules.js";

async function loadModule(path, name) {
  const markdown = readFileSync(new URL(path, import.meta.url), "utf8");
  const { code } = compileMarkdownModule(markdown, name, {
    sourcePath: path, sourceUrl: `/__litmd__/${path}`, sourceContent: markdown,
  });
  return import("data:text/javascript," + encodeURIComponent(code));
}

const trailMod = await loadModule("../lab/git/trail.md", "git-trail");
const svc = await loadModule("../lab/git/service.md", "git-service");
const { change, trail, trailState, applyTrail, describeChange, diffState } = trailMod;

// ---------------------------------------------------------------------------
// The pure fold
// ---------------------------------------------------------------------------

test("a trail folds collisions in order, repeats included", () => {
  const t = trail()
    .hit(change("create-file", { file: "a.txt", text: "one" }))
    .hit(change("append-line", { file: "a.txt", text: "two" }))
    .hit(change("append-line", { file: "a.txt", text: "three" }));

  const state = trailState({}, t.changes);
  assert.equal(state.contents["a.txt"], "one\ntwo\nthree\n");
  assert.equal(t.length, 3, "the same object can be hit more than once");
  assert.deepEqual(state.listing["a.txt"], { mode: "100644", oid: null });
});

test("applyTrail is pure", () => {
  const base = { listing: { "a.txt": { mode: "100644", oid: "x" } }, contents: {} };
  const after = applyTrail(base, [change("delete-file", { file: "a.txt" })]);
  assert.deepEqual(base.listing, { "a.txt": { mode: "100644", oid: "x" } }, "input untouched");
  assert.deepEqual(after.listing, {});
});

test("delete removes and rename moves the path (and its content)", () => {
  const state = trailState({}, [change("create-file", { file: "a.txt", text: "hi" })]);
  const renamed = trailState(
    state.listing,
    [change("rename-file", { from: "a.txt", to: "b.txt" })],
    state.contents,
  );
  assert.equal(renamed.listing["a.txt"], undefined);
  assert.equal(renamed.contents["b.txt"], "hi");
});

test("describeChange and diffState summarize a trail", () => {
  assert.equal(describeChange(change("create-file", { file: "a.txt" })), "create a.txt");
  assert.equal(describeChange(change("rename-file", { from: "a", to: "b" })), "rename a → b");

  const delta = diffState(
    { "a.txt": { mode: "100644", oid: "x" }, "gone.txt": { mode: "100644", oid: "y" } },
    { listing: { "a.txt": { mode: "100644", oid: "z" }, "new.txt": { mode: "100644", oid: "w" } } },
  ).sort((a, b) => a.path.localeCompare(b.path));
  assert.deepEqual(delta, [
    { status: "M", path: "a.txt" },
    { status: "D", path: "gone.txt" },
    { status: "A", path: "new.txt" },
  ]);
});

// ---------------------------------------------------------------------------
// Turning a trail into a commit
// ---------------------------------------------------------------------------

const dir = mkdtempSync(join(tmpdir(), "git-trail-"));
const run = svc.createLocalRunner();
await run(["init", "-q", "-b", "main"], { cwd: dir });
const git = svc.createGit({ run, repo: dir });
const AUTHOR = { name: "Test", email: "test@example.com", date: "2020-01-01T00:00:00Z" };

// The tool's working set carries across trails (it never reads files back).
let working = {};

test.after(() => rmSync(dir, { recursive: true, force: true }));

test("a trail becomes a commit with a nested tree", async () => {
  const { commit, contents } = await trailMod.trailToCommit(git, {
    base: {}, contents: working,
    changes: [
      change("create-file", { file: "a.txt", text: "hello" }),
      change("create-file", { file: "dir/b.txt", text: "world" }),
    ],
    parents: [], message: "first", author: AUTHOR, ref: "refs/heads/main",
  });
  working = contents;

  const entries = await git.lsTree({ rev: commit });
  assert.deepEqual(entries.map((e) => e.path).sort(), ["a.txt", "dir/b.txt"]);

  const a = entries.find((e) => e.path === "a.txt");
  const expected = await git.hashObject({ content: "hello" });
  assert.equal(a.oid, expected, "the authored content is what was committed");
  assert.equal(a.size, 5);
});

test("a second trail keeps the base listing and only rewrites what it touches", async () => {
  const parent = await git.revParse({ rev: "refs/heads/main" });
  const base = trailMod.listingFromLsTree(await git.lsTree({ rev: parent }));

  const { commit, contents } = await trailMod.trailToCommit(git, {
    base, contents: working,
    changes: [change("append-line", { file: "a.txt", text: "more" })],
    parents: [parent], message: "append", author: AUTHOR, ref: "refs/heads/main",
  });
  working = contents;

  const entries = await git.lsTree({ rev: commit });
  const a = entries.find((e) => e.path === "a.txt");
  const b = entries.find((e) => e.path === "dir/b.txt");
  const bBefore = (await git.lsTree({ rev: parent })).find((e) => e.path === "dir/b.txt");

  assert.equal(a.oid, await git.hashObject({ content: "hello\nmore\n" }), "a.txt updated");
  assert.equal(b.oid, bBefore.oid, "the untouched file keeps its base oid");
});

test("delete and rename are reflected in the committed tree", async () => {
  const parent = await git.revParse({ rev: "refs/heads/main" });
  const base = trailMod.listingFromLsTree(await git.lsTree({ rev: parent }));

  const { commit, contents } = await trailMod.trailToCommit(git, {
    base, contents: working,
    changes: [
      change("delete-file", { file: "dir/b.txt" }),
      change("rename-file", { from: "a.txt", to: "c.txt" }),
    ],
    parents: [parent], message: "tidy", author: AUTHOR, ref: "refs/heads/main",
  });
  working = contents;

  const paths = (await git.lsTree({ rev: commit })).map((e) => e.path);
  assert.deepEqual(paths, ["c.txt"]);
});
