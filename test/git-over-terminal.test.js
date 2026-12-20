// test/git-over-terminal.test.js
//
// End-to-end through the transport: a terminal agent hosted by a minimal
// key-addressed socket, a client that registers and addresses it, and the git
// service running on the session's exec/onMessage. This is the path the browser
// UI takes, minus the DOM.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";

import { compileMarkdownModule } from "../lib/litmd-modules.js";
import SecureWebSocketServer from "../lab/websocket/SecureWebSocketServer.js";
import { connectSecure } from "../lib/secure-socket.js";

async function loadModule(path, name) {
  const markdown = readFileSync(new URL(path, import.meta.url), "utf8");
  const { code } = compileMarkdownModule(markdown, name, {
    sourcePath: path, sourceUrl: `/__litmd__/${path}`, sourceContent: markdown,
  });
  return import("data:text/javascript," + encodeURIComponent(code));
}

const terminal = await loadModule("../lab/git/terminal.md", "terminal");
const svc = await loadModule("../lab/git/service.md", "git-service");

// A repository built with plumbing (no worktree, no index).
const repo = mkdtempSync(join(tmpdir(), "git-over-terminal-"));
const localRun = svc.createLocalRunner();
await localRun(["init", "-q", "-b", "main"], { cwd: repo });
const localGit = svc.createGit({ run: localRun, repo });
const AUTHOR = { name: "Test", email: "test@example.com", date: "2020-01-01T00:00:00Z" };
const blob = await localGit.hashObject({ content: "hello\n" });
const tree = await localGit.mktree({ entries: [{ mode: "100644", type: "blob", oid: blob, name: "hello.txt" }] });
const commit = await localGit.commitTree({ tree, parents: [], message: "first", author: AUTHOR, committer: AUTHOR });
await localGit.updateRef({ ref: "refs/heads/main", oid: commit });

test.after(() => rmSync(repo, { recursive: true, force: true }));

// A client session: register, pair, then multiplex exec replies by id.
async function openSession(url, address, secret) {
  const handlers = new Set();
  const emit = (message) => { for (const handler of handlers) handler(message); };

  const client = await connectSecure({
    url, timeout: 5000,
    onMessage: (envelope) => {
      if (envelope.error) { emit({ type: "router-error", error: envelope.error }); return; }
      if (envelope.from !== address || !envelope.message) return;
      emit(envelope.message);
    },
  });

  const session = {
    publicKey: client.publicKey,
    onMessage(handler) { handlers.add(handler); return () => handlers.delete(handler); },
    exec(cmd, args = [], options = {}) {
      const id = options.id ?? crypto.randomUUID();
      client.send(address, { type: "exec", id, cmd, args, ...options });
      return id;
    },
    close() { client.close(); },
  };

  await new Promise((resolve, reject) => {
    const off = session.onMessage((message) => {
      if (message.type === "auth-ok") { off(); resolve(); }
      if (message.type === "auth-fail" || message.type === "denied") { off(); reject(new Error(message.reason)); }
    });
    client.send(address, { type: "auth", secret });
  });

  return session;
}

// A minimal reflector: an ECDH socket that routes terminal-addressed messages
// to the agent.
async function withTerminal(agent, fn) {
  const serverKeys = SecureWebSocketServer.generateKeys();
  const httpServer = createServer();
  const wss = new WebSocketServer({ noServer: true });
  httpServer.on("upgrade", (req, socket, head) =>
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req)));

  wss.on("connection", (socket, request) => {
    SecureWebSocketServer.create(socket, serverKeys, (envelope, connection) => {
      if (envelope.to !== agent.publicKey) return;
      agent.receive(envelope.message, envelope.from, (inner) => {
        connection.send(JSON.stringify({
          type: "MESSAGE", from: agent.publicKey, to: envelope.from, message: inner,
        }));
      }, { remoteAddress: request.socket.remoteAddress });
    }).catch(() => {});
  });

  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const port = httpServer.address().port;
  try {
    await fn(`ws://127.0.0.1:${port}/`);
  } finally {
    for (const client of wss.clients) client.terminate();
    wss.close();
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
  }
}

const secret = terminal.makeSecret();
const agent = await terminal.createTerminalAgent({
  publicKey: "terminal-address", secret, allow: ["git"], root: repo,
});

test("the git service runs reads over the terminal", async () => {
  await withTerminal(agent, async (url) => {
    const session = await openSession(url, agent.publicKey, secret);
    const git = svc.createGit({ run: svc.createTerminalRunner(session), repo: "." });

    const refs = await git.forEachRef();
    assert.ok(refs.some((r) => r.name === "refs/heads/main" && r.oid === commit));

    const commits = await git.log({ rev: "refs/heads/main" });
    assert.equal(commits[0].oid, commit);
    assert.equal(commits[0].subject, "first");

    const entries = await git.lsTree({ rev: commit });
    assert.deepEqual(entries, [
      { mode: "100644", type: "blob", oid: blob, size: 6, path: "hello.txt" },
    ]);

    session.close();
  });
});

test("a denied client cannot run git over the terminal", async () => {
  await withTerminal(agent, async (url) => {
    const handlers = new Set();
    const emit = (m) => { for (const h of handlers) h(m); };
    const client = await connectSecure({
      url, timeout: 5000,
      onMessage: (envelope) => {
        if (envelope.from === agent.publicKey && envelope.message) emit(envelope.message);
      },
    });
    const reply = new Promise((resolve) => {
      handlers.add((m) => { if (m.type === "auth-fail") resolve(m); });
    });
    client.send(agent.publicKey, { type: "auth", secret: "wrong" });
    const message = await reply;
    assert.equal(message.type, "auth-fail");
    client.close();
  });
});
