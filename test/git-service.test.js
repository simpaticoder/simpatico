// test/git-service.test.js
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
    sourcePath: path,
    sourceUrl: `/__litmd__/${path}`,
    sourceContent: markdown,
  });
  return import("data:text/javascript," + encodeURIComponent(code));
}

const svc = await loadModule("../lab/git/service.md", "git-service");
const { reduce, DELETE } = await loadModule("../lab/git/reducer.md", "git-reducer");

// ---------------------------------------------------------------------------
// A repository built entirely from plumbing — no worktree, no index.
// ---------------------------------------------------------------------------

const dir = mkdtempSync(join(tmpdir(), "git-service-"));
const run = svc.createLocalRunner();
await run(["init", "-q", "-b", "main"], { cwd: dir });
const git = svc.createGit({ run, repo: dir });

const AUTHOR = { name: "Test", email: "test@example.com", date: "2020-01-01T00:00:00Z" };

async function writeBlob(content) {
  return git.hashObject({ content });
}

async function writeTree(files) {
  // files: {name: content}
  const entries = [];
  for (const [name, content] of Object.entries(files)) {
    const oid = await writeBlob(content);
    entries.push({ mode: "100644", type: "blob", oid, name });
  }
  return git.mktree({ entries });
}

async function commit(files, parents, message) {
  const tree = await writeTree(files);
  return git.commitTree({ tree, parents, message, author: AUTHOR, committer: AUTHOR });
}

const base = await commit({ "hello.txt": "base\n" }, [], "base");
const main1 = await commit({ "hello.txt": "main\n" }, [base], "main change");
const feat1 = await commit({ "hello.txt": "feature\n" }, [base], "feature change");
await git.updateRef({ ref: "refs/heads/main", oid: main1 });
await git.updateRef({ ref: "refs/heads/feature", oid: feat1 });

test.after(() => rmSync(dir, { recursive: true, force: true }));

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

test("revParse resolves a ref to its oid", async () => {
  assert.equal(await git.revParse({ rev: "refs/heads/main" }), main1);
  assert.equal(await git.revParse({ rev: "refs/heads/feature" }), feat1);
});

test("forEachRef lists refs with oids and marks HEAD", async () => {
  const refs = await git.forEachRef();
  const main = refs.find((r) => r.name === "refs/heads/main");
  const feature = refs.find((r) => r.name === "refs/heads/feature");
  assert.equal(main.oid, main1);
  assert.equal(feature.oid, feat1);
  assert.ok(main.head, "main is HEAD");
});

test("log returns commits newest first with parents", async () => {
  const commits = await git.log({ rev: "refs/heads/main" });
  assert.equal(commits.length, 2);
  assert.equal(commits[0].oid, main1);
  assert.equal(commits[0].subject, "main change");
  assert.deepEqual(commits[0].parents, [base]);
  assert.equal(commits[1].oid, base);
});

test("show returns one commit's metadata", async () => {
  const commitMeta = await git.show({ rev: main1 });
  assert.equal(commitMeta.oid, main1);
  assert.equal(commitMeta.author, "Test");
  assert.equal(commitMeta.email, "test@example.com");
  assert.equal(commitMeta.timestamp, 1577836800);
});

test("lsTree returns paths, modes, oids, and sizes — never bytes", async () => {
  const entries = await git.lsTree({ rev: main1 });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].path, "hello.txt");
  assert.equal(entries[0].mode, "100644");
  assert.equal(entries[0].type, "blob");
  assert.equal(entries[0].size, 5); // "main\n"
  assert.match(entries[0].oid, /^[0-9a-f]{40}$/);
});

test("catFileType/catFileSize read the header, not the body", async () => {
  const entries = await git.lsTree({ rev: main1 });
  const { oid } = entries[0];
  assert.equal(await git.catFileType({ oid }), "blob");
  assert.equal(await git.catFileSize({ oid }), 5);
});

test("diffNameStatus reports changed names", async () => {
  const diff = await git.diffNameStatus({ from: base, to: main1 });
  assert.deepEqual(diff, [{ status: "M", path: "hello.txt" }]);
});

test("mergeBase finds the common ancestor", async () => {
  assert.equal(await git.mergeBase({ a: main1, b: feat1 }), base);
});

// ---------------------------------------------------------------------------
// Writes (plumbing) and the JSON convention
// ---------------------------------------------------------------------------

test("a commit built from plumbing is readable back", async () => {
  const refs = await git.forEachRef();
  assert.ok(refs.some((r) => r.name === "refs/heads/main" && r.oid === main1));
  assert.ok(refs.some((r) => r.name === "refs/heads/feature" && r.oid === feat1));
});

test("mergeTree merges without a worktree and reports conflicts", async () => {
  const { tree, conflicts } = await git.mergeTree({ a: main1, b: feat1 });
  assert.match(tree, /^[0-9a-f]{40}$/);
  assert.deepEqual(conflicts, ["hello.txt"]);
});

test("dispatch wraps results and errors in the JSON convention", async () => {
  const ok = await git.dispatch({ op: "lsTree", rev: main1 });
  assert.equal(ok.ok, true);
  assert.equal(ok.result[0].path, "hello.txt");

  const bad = await git.dispatch({ op: "nope" });
  assert.equal(bad.ok, false);
  assert.match(bad.error.message, /unknown op/);
});

test("the terminal runner resolves on a denied reply instead of hanging", async () => {
  const session = {
    handlers: new Set(),
    onMessage(handler) { this.handlers.add(handler); return () => this.handlers.delete(handler); },
    exec() {
      const id = "exec-1";
      queueMicrotask(() => {
        for (const handler of this.handlers) {
          handler({ type: "denied", id, reason: "not authorized" });
        }
      });
      return id;
    },
  };
  const run = svc.createTerminalRunner(session);
  const result = await run(["status"], { cwd: "." });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /not authorized/);
});

// ---------------------------------------------------------------------------
// Integration: build the commit tree as an stree with the delta reducer
// ---------------------------------------------------------------------------

test("the commit tree folds into a state listing via the reducer", async () => {
  const commits = (await git.log({ rev: "refs/heads/main", limit: 100 })).reverse();
  const s = stree({}, (listing, value) => reduce(listing, value));

  let node = null;
  for (const c of commits) {
    const delta = {};
    if (c.parents.length) {
      for (const change of await git.diffNameStatus({ from: c.parents[0], to: c.oid })) {
        if (change.status === "D") { delta[change.path] = DELETE; continue; }
        const [entry] = await git.lsTree({ rev: c.oid, path: change.path });
        if (entry) delta[change.path] = `${entry.mode}:${entry.oid}`;
      }
    } else {
      for (const entry of await git.lsTree({ rev: c.oid })) {
        delta[entry.path] = `${entry.mode}:${entry.oid}`;
      }
    }
    node = s.add({ oid: c.oid, delta, parents: c.parents });
  }

  const tip = await git.lsTree({ rev: "refs/heads/main" });
  const expected = Object.fromEntries(tip.map((e) => [e.path, `${e.mode}:${e.oid}`]));
  assert.deepEqual(node.residue, expected, "the tip residue is the state listing");
  assert.equal(node.value.oid, main1);
});
