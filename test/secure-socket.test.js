// test/secure-socket.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";

import SecureWebSocketServer from "../lab/websocket/SecureWebSocketServer.js";
import { connectSecure } from "../lib/secure-socket.js";

// A minimal stand-in for the reflector's socket: a ws server that wraps every
// connection in the ECDH handshake and records the MESSAGE envelopes it sees.
async function withSocketServer(fn) {
  const serverKeys = SecureWebSocketServer.generateKeys();
  const received = [];
  const httpServer = createServer();
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });
  wss.on("connection", (socket) => {
    SecureWebSocketServer.create(socket, serverKeys, (data) => received.push(data))
      .catch(() => {});
  });

  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const port = httpServer.address().port;
  try {
    await fn(`ws://127.0.0.1:${port}/`, received);
  } finally {
    for (const client of wss.clients) client.terminate();
    wss.close();
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
  }
}

test("a node client registers with the reflector socket", async () => {
  await withSocketServer(async (url) => {
    const client = await connectSecure({ url, timeout: 5000 });
    assert.match(client.publicKey, /^[A-Za-z0-9_-]{43}$/, "gets a public key");
    client.close();
  });
});

test("a client sends a key-addressed MESSAGE the server can route", async () => {
  await withSocketServer(async (url, received) => {
    const client = await connectSecure({ url, timeout: 5000 });
    client.send("RECIPIENT_ADDRESS", { hello: "world" });

    await new Promise((resolve) => setTimeout(resolve, 100));
    const envelope = received.find((m) => m.type === "MESSAGE");
    assert.ok(envelope, "server saw a MESSAGE envelope");
    assert.equal(envelope.from, client.publicKey);
    assert.equal(envelope.to, "RECIPIENT_ADDRESS");
    assert.deepEqual(envelope.message, { hello: "world" });
    client.close();
  });
});
