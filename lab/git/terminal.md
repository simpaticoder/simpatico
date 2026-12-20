---
title: Secure Terminal
date: 2026-02-20
description: A localhost-only command terminal over a websocket, gated by a per-startup secret. No shell, argv only, allowlisted commands, cwd confined to a root. The transport for the git tool.
---

# Secure Terminal

This is module one of the git tool: the way a command line is *invoked*. It is a
tool type — "run a command and stream its result" — with the smallest security
story that is still honest.

The design rules:

1. **Localhost only.** The agent refuses any sender whose remote address is not
   loopback, so the terminal stays local even when the reflector is public.
2. **A secret per startup.** The server mints a fresh random secret, prints it
   once, and every connection must present it. It dies with the process.
3. **No shell, ever.** Commands run as `spawn(cmd, args, {shell: false})`, so an
   argument can never be reinterpreted as shell syntax.
4. **An allowlist.** Only named binaries run; default is `git`.
5. **A confined root.** `cwd` may not escape the configured repository root.

See:
[correspondence](/lab/git/correspondence.md),
[demo](/lab/git/demo.md),
[secure websocket lab](/lab/websocket/secure-socket.md).

______________________________________________________________________
# Status: lab only

Nothing mounts this agent for you. `reflector.js` contains no terminal code and
`reflector-core.js` has no config key that enables one (`enableTerminal` does
not exist); the reflector only routes opaque key-addressed messages. The agent
has to be started by hand — mount `createTerminalAgent` on your own key-addressed
router, or use `createTerminalServer` — and it refuses any sender that is not on
the local machine regardless.

______________________________________________________________________
# What this is not

- **Not a PTY.** There is no interactive shell, no terminal emulation, no job
  control. A command is a request/stream/exit, not a session.
- **Not a general remote executor.** It is a local development tool. The secret
  is a convenience gate for "did you start this process?", not a hardened
  authentication system.
- **Not the git API.** This layer knows nothing about git. The typed git service
  is a later module that builds on this transport.

If a real PTY is ever wanted, it belongs behind the same secret and the same
loopback check, and it should be opt-in — the argv path stays the default.

______________________________________________________________________
# Protocol

All messages are JSON, one object per frame. Client to server:

| message | fields | meaning |
|---------|--------|---------|
| `auth` | `secret` | first message; must arrive within the auth window |
| `exec` | `id`, `cmd`, `args[]`, `cwd?`, `env?`, `input?` | run a command |

Server to client:

| message | fields | meaning |
|---------|--------|---------|
| `auth-ok` | — | authenticated; further messages accepted |
| `auth-fail` | `reason` | rejected; the socket closes |
| `started` | `id`, `pid` | the process launched |
| `stdout` | `id`, `data` | a chunk of standard output (UTF-8) |
| `stderr` | `id`, `data` | a chunk of standard error |
| `exit` | `id`, `code`, `signal` | the process ended |
| `error` | `id`, `message` | spawn failure or a rejected request |

Every `exec` carries a client-chosen `id`, echoed on every reply, so a single
socket can interleave several commands.

______________________________________________________________________
# The module

The top level is isomorphic — no `node:` imports — so the pure parts can be
verified in the browser, and the Node-only parts load lazily. The leading `///`
means litmd renders this without executing it; a server compiles it at
`terminal.md?module=terminal`.

```js
/// @module terminal

// ---------------------------------------------------------------------------
// Secret
// ---------------------------------------------------------------------------

const b64url = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A fresh, high-entropy secret. Printed once at startup, then forgotten. */
export const makeSecret = () =>
  b64url(globalThis.crypto.getRandomValues(new Uint8Array(32)));

/**
 * Compare two secrets without leaking length or content through timing.
 * Length is folded into the accumulator and the loop runs to the longer
 * input, so equal and unequal inputs take the same number of steps.
 */
export const verifySecret = (expected, given) => {
  if (typeof expected !== 'string' || typeof given !== 'string') return false;
  const a = new TextEncoder().encode(expected);
  const b = new TextEncoder().encode(given);
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
};

/** Only loopback clients may reach the terminal. */
export const isLoopback = (addr) =>
  addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';

// ---------------------------------------------------------------------------
// Protocol
// ---------------------------------------------------------------------------

export const T = Object.freeze({
  AUTH: 'auth', AUTH_OK: 'auth-ok', AUTH_FAIL: 'auth-fail', DENIED: 'denied',
  EXEC: 'exec', STARTED: 'started', STDOUT: 'stdout', STDERR: 'stderr',
  EXIT: 'exit', ERROR: 'error',
});

export const encode = (message) => JSON.stringify(message);

export const decode = (data) => {
  try { return JSON.parse(typeof data === 'string' ? data : String(data)); }
  catch { return null; }
};

// ---------------------------------------------------------------------------
// Command service (Node, loaded lazily)
// ---------------------------------------------------------------------------

/**
 * Build a command runner. No shell is ever involved: `spawn(cmd, args)` with
 * `shell: false`, so arguments cannot be reinterpreted. `cmd` must be in the
 * allowlist, and `cwd` must stay inside `root`.
 *
 * @param {{allow?: string[], root?: string, timeoutMs?: number}} options
 * @returns {{run: (request: object, send: (message: object) => void) => Promise<object>}}
 */
export const createCommandService = ({allow = ['git'], root = '.', timeoutMs = 30000} = {}) => {
  const allowed = new Set(allow);

  const run = async (request, send) => {
    const {id, cmd, args = [], cwd, env, input} = request;

    if (!allowed.has(cmd)) {
      send({type: T.ERROR, id, message: `command not allowed: ${cmd}`});
      return;
    }
    if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) {
      send({type: T.ERROR, id, message: 'args must be an array of strings'});
      return;
    }

    const {spawn} = await import('node:child_process');
    const path = (await import('node:path')).default;
    const base = path.resolve(root);
    let workdir = base;
    if (cwd) {
      const resolved = path.resolve(base, cwd);
      if (resolved !== base && !resolved.startsWith(base + path.sep)) {
        send({type: T.ERROR, id, message: 'cwd escapes root'});
        return;
      }
      workdir = resolved;
    }

    const child = spawn(cmd, args, {
      cwd: workdir,
      env: env ? {...process.env, ...env} : process.env,
      shell: false,
    });

    send({type: T.STARTED, id, pid: child.pid});
    child.stdout.on('data', (d) => send({type: T.STDOUT, id, data: d.toString('utf8')}));
    child.stderr.on('data', (d) => send({type: T.STDERR, id, data: d.toString('utf8')}));

    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    if (input !== undefined) child.stdin.end(String(input));
    child.on('error', (err) => {
      clearTimeout(timer);
      send({type: T.ERROR, id, message: err.message});
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      send({type: T.EXIT, id, code, signal});
    });

    return child;
  };

  return {run};
};

// ---------------------------------------------------------------------------
// The agent: the terminal as a chat address
// ---------------------------------------------------------------------------

/**
 * The terminal modeled as a chat address. It is a server-hosted peer: the
 * router delivers inner messages addressed to `publicKey`, and `receive`
 * decides whether to serve them. A client presents the secret once, and its
 * public key is remembered; anyone else is denied.
 *
 * `receive(inner, fromKey, reply, context)` is transport-agnostic: the caller
 * supplies `reply` (which wraps an inner message and sends it back to
 * `fromKey`) and a `context` carrying the sender's `remoteAddress`. If a remote
 * address is given and is not loopback, the client is denied — the terminal is
 * for the local machine even when the reflector is public.
 *
 * @param {object} options
 * @param {string} options.publicKey          the terminal's address
 * @param {string} [options.secret]           the pairing secret
 * @param {string[]} [options.allow]          allowlisted binaries
 * @param {string} [options.root]             cwd root
 * @param {string[]|null} [options.allowKeys] client keys admitted without pairing
 */
export const createTerminalAgent = async ({
  publicKey,
  secret = makeSecret(),
  allow = ['git'],
  root = process.cwd(),
  allowKeys = null,
} = {}) => {
  const commands = createCommandService({allow, root});
  const authorized = new Set(allowKeys ?? []);

  const receive = (inner, fromKey, reply, context = {}) => {
    if (!inner || typeof inner !== 'object') return;

    if (context.remoteAddress && !isLoopback(context.remoteAddress)) {
      reply({type: T.DENIED, reason: 'not local', ...(inner.id === undefined ? {} : {id: inner.id})});
      return;
    }

    if (inner.type === T.AUTH) {
      if (verifySecret(secret, inner.secret)) {
        authorized.add(fromKey);
        reply({type: T.AUTH_OK});
      } else {
        authorized.delete(fromKey);
        reply({type: T.AUTH_FAIL, reason: 'bad secret'});
      }
      return;
    }

    if (!authorized.has(fromKey)) {
      reply({type: T.DENIED, reason: 'not authorized', ...(inner.id === undefined ? {} : {id: inner.id})});
      return;
    }

    if (inner.type === T.EXEC) commands.run(inner, reply);
  };

  return {
    publicKey, secret, allow, root, authorized, receive,
    /** Admit a client key without pairing. */
    grant: (key) => authorized.add(key),
    /** Revoke a client key. */
    deny: (key) => authorized.delete(key),
  };
};

// ---------------------------------------------------------------------------
// Standalone server core (Node, loaded lazily)
// ---------------------------------------------------------------------------

/**
 * The transport core: a no-server WebSocketServer plus the auth handshake and
 * command handling. It owns no HTTP server, so it can be mounted on an existing
 * one — a host server routes upgrades for `path` here — or wrapped by
 * `createTerminalServer`. The WebSocketServer implementation is injected so
 * this module stays free of bare dependencies.
 */
export const createTerminalCore = async ({
  WebSocketServer,
  secret = makeSecret(),
  path: wsPath = '/terminal',
  allow = ['git'],
  root = process.cwd(),
  authTimeoutMs = 5000,
} = {}) => {
  if (!WebSocketServer) {
    throw new Error('createTerminalCore needs a WebSocketServer implementation');
  }

  const commands = createCommandService({allow, root});
  const wss = new WebSocketServer({noServer: true});

  wss.on('connection', (ws) => {
    let authed = false;
    const send = (message) => {
      if (ws.readyState === ws.OPEN) ws.send(encode(message));
    };
    const timer = setTimeout(() => {
      if (!authed) { send({type: T.AUTH_FAIL, reason: 'timeout'}); ws.close(); }
    }, authTimeoutMs);

    ws.on('message', (raw) => {
      const message = decode(raw.toString());
      if (!message) return;

      if (!authed) {
        if (message.type === T.AUTH && verifySecret(secret, message.secret)) {
          authed = true;
          clearTimeout(timer);
          send({type: T.AUTH_OK});
        } else {
          send({type: T.AUTH_FAIL, reason: 'bad secret'});
          ws.close();
        }
        return;
      }

      if (message.type === T.EXEC) commands.run(message, send);
    });

    ws.on('close', () => clearTimeout(timer));
  });

  return {
    secret, path: wsPath, root, allow, wss,
    /** Does this request target the terminal? */
    matches(url) {
      try { return new URL(url, 'http://localhost').pathname === wsPath; }
      catch { return false; }
    },
    /** Accept or refuse an upgrade on an existing HTTP server. */
    handleUpgrade(req, socket, head) {
      if (!isLoopback(req.socket.remoteAddress)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    },
    close() {
      for (const client of wss.clients) client.terminate();
      wss.close();
    },
  };
};

/**
 * A standalone terminal server on its own localhost port, for use outside the
 * reflector.
 */
export const createTerminalServer = async ({
  WebSocketServer,
  secret,
  host = '127.0.0.1',
  port = 8787,
  path: wsPath = '/terminal',
  allow = ['git'],
  root = process.cwd(),
  authTimeoutMs = 5000,
  log = console,
} = {}) => {
  const core = await createTerminalCore({
    WebSocketServer, secret, path: wsPath, allow, root, authTimeoutMs,
  });
  const {createServer} = await import('node:http');
  const httpServer = createServer((req, res) => { res.writeHead(404); res.end('not found\n'); });

  httpServer.on('upgrade', (req, socket, head) => {
    if (core.matches(req.url)) core.handleUpgrade(req, socket, head);
    else socket.destroy();
  });

  return {
    ...core,
    host, port,
    async start() {
      await new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(port, host, resolve);
      });
      const actual = httpServer.address();
      log.log(`terminal listening on ws://${host}:${actual.port}${core.path}`);
      return {port: actual.port, secret: core.secret};
    },
    async stop() {
      core.close();
      httpServer.closeAllConnections?.();
      await new Promise((resolve) => httpServer.close(resolve));
    },
    url() { return `ws://${host}:${httpServer.address().port}${core.path}`; },
  };
};

// ---------------------------------------------------------------------------
// Client (global WebSocket, or a provided implementation)
// ---------------------------------------------------------------------------

/**
 * Connect and authenticate. `onMessage` receives decoded server messages; the
 * caller drives the conversation (e.g. waits for `auth-ok`, then `exec`).
 */
export const connectTerminal = ({
  url,
  secret,
  onMessage = () => {},
  WebSocketImpl = globalThis.WebSocket,
} = {}) => {
  if (!WebSocketImpl) throw new Error('no WebSocket implementation available');
  const ws = new WebSocketImpl(url);

  ws.addEventListener('open', () => ws.send(encode({type: T.AUTH, secret})));
  ws.addEventListener('message', (event) => onMessage(decode(event.data)));

  return {
    ws,
    exec(cmd, args = [], options = {}) {
      const id = options.id ?? globalThis.crypto.randomUUID();
      ws.send(encode({type: T.EXEC, id, cmd, args, ...options}));
      return id;
    },
    close() { ws.close(); },
  };
};
```

______________________________________________________________________
# Two ways to attach

The agent is a peer with a **public key** as its address: clients reach it
through the same key-addressed router that carries chat. Whoever mounts the
agent generates the address and prints the secret at startup:

```
Secure terminal address: <publicKey>
Secret: <secret>
```

A client registers with the reflector (proving its own key), then sends inner
messages addressed to the terminal's key. The first is `auth`; until it
succeeds, every `exec` is answered `denied`. This is the "chat address" model:
the terminal is a peer you address, not a path you visit.

To run that model you must mount the agent yourself; see
`test/git-over-terminal.test.js` for the complete path (a `SecureWebSocketServer`
that forwards messages addressed to `agent.publicKey`). The module also ships a
**standalone server** (`createTerminalServer`) on its own localhost port, with a
plain (non-addressed) protocol and `connectTerminal` as its client.

______________________________________________________________________
# Verification: the pure parts

The secret, the comparison, the loopback test, and the codec are all
isomorphic, so they run here in the browser.

```js
import {makeSecret, verifySecret, isLoopback, encode, decode, T}
  from './terminal.md?module=terminal';

const secret = makeSecret();
assertEquals(43, secret.length, 'base64url of 32 bytes is 43 chars');
assert(verifySecret(secret, secret), 'a secret verifies against itself');
assert(!verifySecret(secret, makeSecret()), 'a different secret fails');
assert(!verifySecret(secret, secret + 'x'), 'a longer secret fails');
assert(!verifySecret(secret, ''), 'an empty secret fails');
assert(!verifySecret(secret, 123), 'a non-string fails');

assert(isLoopback('127.0.0.1'), 'ipv4 loopback');
assert(isLoopback('::1'), 'ipv6 loopback');
assert(isLoopback('::ffff:127.0.0.1'), 'mapped loopback');
assert(!isLoopback('10.0.0.5'), 'a LAN address is not loopback');

const message = {type: T.EXEC, id: '1', cmd: 'git', args: ['status']};
assertEquals(message, decode(encode(message)), 'the codec round-trips');
assertEquals(null, decode('not json'), 'bad input decodes to null');
```

______________________________________________________________________
# Running it

Two local ways, both started by hand. Neither exists in the deployed server: the
reflector has no terminal route, no mount point, and no config key for one.

**Key-addressed (the router model).** Mount `createTerminalAgent` on a
key-addressed socket server and point the `bin/gitterm.js` client at it.
`test/git-over-terminal.test.js` is the smallest complete example:

```bash
node bin/gitterm.js connect \
  --address <printed public key> \
  --secret  <printed secret> \
  --url ws://127.0.0.1:PORT/ -- git status
```

**Plain websocket (the standalone server).** `createTerminalServer` listens on
`127.0.0.1:8787/terminal` by default and speaks the raw protocol;
`connectTerminal` is its client. `test/terminal.test.js` exercises both sides.

In both cases the secret is fresh unless you pass one (`SIMP_TERMINAL_SECRET` is
the CLI convention), the agent refuses non-loopback senders, runs only
allowlisted binaries with `spawn(cmd, args, {shell: false})`, and confines `cwd`
to `root`. A client that does not pair (and is not in `terminalAllowKeys`) gets
`denied`; an address that is not connected gets a `RECIPIENT_NOT_AVAILABLE`
router error.

The **browser client** is its own module,
[terminal-client](/lab/git/terminal-client.md): it registers with the same
socket and addresses the terminal by key from the page.

Node-side behavior — the command runner, the allowlist, the root confinement,
the agent's deny logic, and live registration/message round-trips — is covered
in `test/terminal.test.js` and `test/secure-socket.test.js`.
