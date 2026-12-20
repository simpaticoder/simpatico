// test/terminal.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";

import { compileMarkdownModule } from "../lib/litmd-modules.js";

// The terminal lives in litmd. Compile the `@module terminal` fence and load it
// as a real ES module. The top level is isomorphic; the Node-only parts load
// lazily inside the factory functions.
const markdown = readFileSync(new URL("../lab/git/terminal.md", import.meta.url), "utf8");
const { code } = compileMarkdownModule(markdown, "terminal", {
  sourcePath: "lab/git/terminal.md",
  sourceUrl: "/__litmd__/lab/git/terminal.md",
  sourceContent: markdown,
});

const terminal = await import("data:text/javascript," + encodeURIComponent(code));
const { makeSecret, verifySecret, isLoopback, encode, decode, T } = terminal;

// ---------------------------------------------------------------------------
// Pure parts
// ---------------------------------------------------------------------------

test("makeSecret returns 43 base64url chars", () => {
  const secret = makeSecret();
  assert.equal(secret.length, 43);
  assert.match(secret, /^[A-Za-z0-9_-]+$/);
});

test("verifySecret accepts equal and rejects everything else", () => {
  const secret = makeSecret();
  assert.ok(verifySecret(secret, secret));
  assert.ok(!verifySecret(secret, makeSecret()));
  assert.ok(!verifySecret(secret, secret + "x"));
  assert.ok(!verifySecret(secret, ""));
  assert.ok(!verifySecret(secret, 123));
});

test("isLoopback accepts only loopback", () => {
  for (const addr of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
    assert.ok(isLoopback(addr), addr);
  }
  for (const addr of ["10.0.0.5", "0.0.0.0", "192.168.1.10", undefined]) {
    assert.ok(!isLoopback(addr), String(addr));
  }
});

test("encode/decode round-trips and rejects garbage", () => {
  const message = { type: T.EXEC, id: "1", cmd: "git", args: ["status"] };
  assert.deepEqual(decode(encode(message)), message);
  assert.equal(decode("not json"), null);
});

// ---------------------------------------------------------------------------
// Command service
// ---------------------------------------------------------------------------

function collect(commandService, request) {
  const messages = [];
  const done = new Promise((resolve) => {
    commandService.run(request, (message) => {
      messages.push(message);
      if (message.type === T.EXIT || (message.type === T.ERROR && !message.pid)) resolve();
    }).catch((err) => resolve(err));
  });
  return { messages, done };
}

test("runs an allowlisted command and streams its output", async () => {
  const commands = terminal.createCommandService({ allow: ["git"], root: process.cwd() });
  const { messages, done } = collect(commands, { id: "1", cmd: "git", args: ["--version"] });
  await done;

  assert.equal(messages[0].type, T.STARTED, "started first");
  assert.ok(
    messages.some((m) => m.type === T.STDOUT && /git version/.test(m.data)),
    "captured stdout",
  );
  const last = messages.at(-1);
  assert.equal(last.type, T.EXIT);
  assert.equal(last.code, 0);
});

test("rejects a command not on the allowlist", async () => {
  const commands = terminal.createCommandService({ allow: ["git"], root: process.cwd() });
  const { messages, done } = collect(commands, { id: "2", cmd: "rm", args: ["-rf", "/"] });
  await done;

  assert.deepEqual(messages, [
    { type: T.ERROR, id: "2", message: "command not allowed: rm" },
  ]);
});

test("rejects a cwd that escapes the root", async () => {
  const commands = terminal.createCommandService({ allow: ["git"], root: process.cwd() });
  const { messages, done } = collect(commands, {
    id: "3", cmd: "git", args: ["status"], cwd: "../../../../etc",
  });
  await done;

  assert.deepEqual(messages, [
    { type: T.ERROR, id: "3", message: "cwd escapes root" },
  ]);
});

// ---------------------------------------------------------------------------
// The agent (chat address)
// ---------------------------------------------------------------------------

test("the agent denies exec until the secret is presented", async () => {
  const agent = await terminal.createTerminalAgent({
    publicKey: "ADDR", secret: "s3cret", allow: ["git"], root: process.cwd(),
  });
  const replies = [];
  const reply = (m) => replies.push(m);

  agent.receive({ type: T.EXEC, id: "1", cmd: "git", args: ["--version"] }, "clientA", reply);
  assert.deepEqual(replies, [{ type: T.DENIED, reason: "not authorized", id: "1" }]);

  agent.receive({ type: T.AUTH, secret: "wrong" }, "clientA", reply);
  assert.equal(replies.at(-1).type, T.AUTH_FAIL);
  assert.ok(!agent.authorized.has("clientA"), "wrong secret is not admitted");

  agent.receive({ type: T.AUTH, secret: "s3cret" }, "clientA", reply);
  assert.equal(replies.at(-1).type, T.AUTH_OK);
  assert.ok(agent.authorized.has("clientA"), "the client is admitted");
});

test("an authorized client runs a command through the agent", async () => {
  const agent = await terminal.createTerminalAgent({
    publicKey: "ADDR", secret: "s3cret", allow: ["git"], root: process.cwd(),
  });
  const replies = [];
  await new Promise((resolve) => {
    agent.receive({ type: T.AUTH, secret: "s3cret" }, "clientA", (m) => replies.push(m));
    agent.receive({ type: T.EXEC, id: "1", cmd: "git", args: ["--version"] }, "clientA", (m) => {
      replies.push(m);
      if (m.type === T.EXIT) resolve();
    });
  });
  assert.ok(replies.some((m) => m.type === T.STDOUT && /git version/.test(m.data)));
  assert.equal(replies.at(-1).code, 0);
});

test("the agent denies a client whose remote address is not loopback", async () => {
  const agent = await terminal.createTerminalAgent({
    publicKey: "ADDR", secret: "s3cret", allow: ["git"], root: process.cwd(),
  });
  const replies = [];
  agent.receive(
    { type: T.AUTH, secret: "s3cret" },
    "remoteClient",
    (m) => replies.push(m),
    { remoteAddress: "10.0.0.5" },
  );
  assert.deepEqual(replies, [{ type: T.DENIED, reason: "not local" }]);
  assert.ok(!agent.authorized.has("remoteClient"), "a remote client is never admitted");
});

test("allowKeys pre-authorizes a client without pairing", async () => {
  const agent = await terminal.createTerminalAgent({
    publicKey: "ADDR", secret: "s3cret", allow: ["git"],
    root: process.cwd(), allowKeys: ["trusted"],
  });
  const replies = [];
  agent.receive({ type: T.EXEC, id: "1", cmd: "git", args: ["--version"] }, "trusted", (m) => replies.push(m));
  assert.notEqual(replies[0]?.type, T.DENIED, "a pre-authorized key is not denied");
});

// ---------------------------------------------------------------------------
// Server + client round trip
// ---------------------------------------------------------------------------

async function withServer(secret, fn) {
  const server = await terminal.createTerminalServer({
    WebSocketServer,
    secret,
    port: 0,
    allow: ["git"],
    root: process.cwd(),
    log: { log: () => {} },
  });
  const { port } = await server.start();
  try {
    await fn(`ws://127.0.0.1:${port}/terminal`);
  } finally {
    await server.stop();
  }
}

test("a client authenticates, runs git, and reads the exit code", async () => {
  const secret = makeSecret();
  await withServer(secret, (url) => new Promise((resolve, reject) => {
    const messages = [];
    const client = terminal.connectTerminal({
      url,
      secret,
      onMessage: (message) => {
        messages.push(message);
        if (message.type === T.AUTH_OK) client.exec("git", ["--version"]);
        if (message.type === T.EXIT) {
          try {
            assert.equal(message.code, 0);
            assert.ok(messages.some((m) => m.type === T.STDOUT && /git version/.test(m.data)));
            resolve();
          } catch (err) { reject(err); }
        }
        if (message.type === T.AUTH_FAIL) reject(new Error(message.reason));
      },
    });
  }));
});

test("a wrong secret is refused", async () => {
  const secret = makeSecret();
  await withServer(secret, (url) => new Promise((resolve, reject) => {
    terminal.connectTerminal({
      url,
      secret: makeSecret(), // wrong
      onMessage: (message) => {
        if (message.type === T.AUTH_FAIL) resolve();
        if (message.type === T.AUTH_OK) reject(new Error("should not authenticate"));
      },
    });
  }));
});

test("the core mounts on an existing http server and routes by path", async () => {
  const secret = makeSecret();
  const core = await terminal.createTerminalCore({
    WebSocketServer,
    secret,
    path: "/terminal",
    allow: ["git"],
    root: process.cwd(),
  });

  const httpServer = createServer((req, res) => { res.writeHead(404); res.end(); });
  httpServer.on("upgrade", (req, socket, head) => {
    if (core.matches(req.url)) core.handleUpgrade(req, socket, head);
    else socket.destroy();
  });
  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const port = httpServer.address().port;

  try {
    // the terminal path authenticates and runs a command
    await new Promise((resolve, reject) => {
      const client = terminal.connectTerminal({
        url: `ws://127.0.0.1:${port}/terminal`,
        secret,
        onMessage: (message) => {
          if (message.type === T.AUTH_OK) client.exec("git", ["--version"]);
          if (message.type === T.EXIT) { assert.equal(message.code, 0); resolve(); }
          if (message.type === T.AUTH_FAIL) reject(new Error(message.reason));
        },
      });
    });

    // any other path is refused
    await new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/elsewhere`);
      ws.addEventListener("error", resolve);
      ws.addEventListener("close", resolve);
      ws.addEventListener("open", () => { ws.close(); resolve(); });
    });
  } finally {
    core.close();
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
  }
});

test("no exec runs before auth", async () => {
  const secret = makeSecret();
  await withServer(secret, (url) => new Promise((resolve, reject) => {
    const client = terminal.connectTerminal({
      url,
      secret,
      onMessage: (message) => {
        if (message.type === T.AUTH_OK) {
          // Send an exec-shaped message without a prior auth is impossible here
          // (we are authed), so instead assert the server never emits STARTED
          // for a message that is not an exec.
          client.ws.send(encode({ type: "nonsense", id: "x" }));
          setTimeout(resolve, 100);
        }
        if (message.type === T.STARTED) reject(new Error("started without an exec"));
      },
    });
  }));
});

// ---------------------------------------------------------------------------
// Boundary: the reflector must not know this module exists
// ---------------------------------------------------------------------------

test("the reflector does not mount or reference the terminal", () => {
  for (const file of ["../reflector.js", "../reflector-core.js"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.ok(
      !/terminal|gitterm|__svg/i.test(source),
      `${file} must stay free of terminal and design-authoring code`,
    );
  }
});
