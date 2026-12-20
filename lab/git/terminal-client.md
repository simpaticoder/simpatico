---
title: Secure Terminal — Browser Client
date: 2026-02-20
description: The browser half of the secure terminal. It registers with the reflector's key-addressed socket, then talks to the terminal by its public-key address. A small UI to paste the address and secret and run commands.
---

# Secure Terminal — Browser Client

The [terminal](/lab/git/terminal.md) is a peer addressed by a public key. This
is the browser half of module one: a client that registers with the reflector's
key-addressed socket and then sends commands to the terminal's address.

It is its own litmd module because it is **browser-only** — the agent is Node,
the client is the page. They share the protocol constants (compiled from
`terminal.md?module=terminal`) and the transport (`/lib/secure-socket.js`).

> The reflector does not host the terminal. The page works only against a
> key-addressed server where you have mounted `createTerminalAgent` yourself;
> see [terminal](/lab/git/terminal.md#status-lab-only).

See:
[terminal](/lab/git/terminal.md),
[correspondence](/lab/git/correspondence.md),
[secure websocket lab](/lab/websocket/secure-socket.md).

______________________________________________________________________
# How it works

1. **Register.** The client opens the reflector's websocket and completes the
   ECDH handshake, proving ownership of a fresh public key. That key is the
   client's identity — it is what the terminal can admit or deny.
2. **Address.** It sends a `MESSAGE` envelope whose `to` is the terminal's
   public key. The reflector routes it to the agent.
3. **Pair.** The first inner message is `auth` with the startup secret. Until it
   succeeds, every `exec` is answered `denied`.
4. **Run.** `exec` streams `stdout`/`stderr` and ends with `exit`.

Terminal traffic is **plaintext inner messages**: the terminal is local, and
ECDH is used for identity, not secrecy. The reflector stays a blind router for
everything else.

______________________________________________________________________
# The module

```js
/// @module terminal-client
// Browser client for the secure terminal. Registers with the reflector's
// key-addressed socket, then addresses the terminal by public key.

import { connectSecure } from '/lib/secure-socket.js';
import { T } from './terminal.md?module=terminal';

const defaultUrl = () =>
  `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/`;

/**
 * Connect to the terminal by address. Resolves once registered; then `exec`
 * streams the command's output through `onMessage`.
 */
export const connect = async ({
  url = defaultUrl(),
  address,
  secret,
  keys,
  timeout,
} = {}) => {
  if (!address) throw new Error('connect needs an address (the terminal public key)');

  // A session multiplexes terminal replies to any number of handlers, so a
  // runner (see service.md) and a UI can share one connection.
  const handlers = new Set();
  const emit = (message) => { for (const handler of handlers) handler(message); };

  const client = await connectSecure({
    url, keys, timeout,
    onMessage: (envelope) => {
      if (envelope.error) { emit({type: 'router-error', error: envelope.error}); return; }
      if (envelope.from !== address || !envelope.message) return;
      emit(envelope.message);
    },
  });

  const session = {
    publicKey: client.publicKey,
    address,
    /** Register a message handler; returns an unsubscribe function. */
    onMessage(handler) { handlers.add(handler); return () => handlers.delete(handler); },
    /** Send a command; returns its id, echoed on every reply. */
    exec(cmd, args = [], options = {}) {
      const id = options.id ?? crypto.randomUUID();
      client.send(address, {type: T.EXEC, id, cmd, args, ...options});
      return id;
    },
    close() { client.close(); },
  };

  // Wait for the terminal to admit us, so a bad secret or address fails here
  // rather than hanging the first command.
  await new Promise((resolve, reject) => {
    const off = session.onMessage((message) => {
      if (message.type === 'auth-ok') { off(); resolve(); }
      else if (message.type === 'auth-fail') { off(); reject(new Error('denied: ' + message.reason)); }
      else if (message.type === 'router-error') { off(); reject(new Error('router: ' + message.error)); }
    });
    client.send(address, {type: T.AUTH, secret});
  });

  return session;
};

/** Mount a minimal terminal UI into `root`. */
export const mountTerminalUI = (root, {url = defaultUrl(), address = '', secret = ''} = {}) => {
  root.innerHTML = `
    <div class="term-ui">
      <div class="term-row">
        <input class="term-address" size="44" placeholder="terminal public key (address)">
        <input class="term-secret" size="44" placeholder="secret">
        <button class="term-connect">connect</button>
      </div>
      <div class="term-row">
        <input class="term-cmd" size="60" placeholder="git status" disabled>
        <button class="term-run" disabled>run</button>
      </div>
      <div class="term-status"></div>
      <pre class="term-out"></pre>
    </div>`;

  const pick = (selector) => root.querySelector(selector);
  const addressEl = pick('.term-address');
  const secretEl = pick('.term-secret');
  const connectBtn = pick('.term-connect');
  const cmdEl = pick('.term-cmd');
  const runBtn = pick('.term-run');
  const statusEl = pick('.term-status');
  const outEl = pick('.term-out');

  addressEl.value = address;
  secretEl.value = secret;

  let client = null;
  const write = (text) => {
    outEl.textContent += text;
    outEl.scrollTop = outEl.scrollHeight;
  };
  const status = (text, ok) => {
    statusEl.textContent = text;
    statusEl.className = 'term-status' + (ok ? ' ok' : '');
  };

  connectBtn.onclick = async () => {
    connectBtn.disabled = true;
    status('connecting…', false);
    try {
      client = await connect({
        url,
        address: addressEl.value.trim(),
        secret: secretEl.value,
      });
      status('connected as ' + client.publicKey, true);
      cmdEl.disabled = false;
      runBtn.disabled = false;
      cmdEl.focus();
      client.onMessage((message) => {
        switch (message.type) {
          case 'stdout': write(message.data); break;
          case 'stderr': write(message.data); break;
          case 'exit': write(`\n[exit ${message.code}]\n`); break;
          case 'error': write(`\n[error: ${message.message}]\n`); break;
          case 'auth-fail':
          case 'denied':
            status('denied: ' + message.reason, false);
            connectBtn.disabled = false;
            break;
          case 'router-error':
            status('router: ' + message.error, false);
            connectBtn.disabled = false;
            break;
        }
      });
    } catch (err) {
      status('failed: ' + err.message, false);
      connectBtn.disabled = false;
    }
  };

  const run = () => {
    const line = cmdEl.value.trim();
    if (!line || !client) return;
    const [cmd, ...args] = line.split(/\s+/); // no shell: a simple argv split
    write(`\n$ ${line}\n`);
    client.exec(cmd, args);
    cmdEl.value = '';
  };
  runBtn.onclick = run;
  cmdEl.addEventListener('keydown', (event) => { if (event.key === 'Enter') run(); });

  return {get client() { return client; }};
};
```

______________________________________________________________________
# Try it

Paste the **address** and **secret** the server printed at startup, connect, and
run a command. The command line is split on spaces into an argv array — there is
no shell, so quoting is not interpreted.

```css
.term-ui { font-family: monospace; max-width: 60rem; }
.term-row { display: flex; gap: .5rem; margin: .3rem 0; }
.term-ui input { font-family: monospace; padding: .25rem; }
.term-ui button { padding: .25rem .75rem; }
.term-status { min-height: 1.2em; color: #b00; }
.term-status.ok { color: #070; }
.term-out { background: #111; color: #eee; padding: .75rem; min-height: 10rem;
            white-space: pre-wrap; overflow: auto; }
```

```html
<div id="terminal-demo"></div>
```

```js
import { mountTerminalUI } from './terminal-client.md?module=terminal-client';

mountTerminalUI(document.getElementById('terminal-demo'));
```

______________________________________________________________________
# Notes

- The client generates a fresh key each page load, so its identity is ephemeral
  — which is fine here: the terminal authorizes by the *secret*, and its
  `terminalAllowKeys` list is for stable clients.
- A `denied` reply means the secret was wrong, the client is not in
  `terminalAllowKeys`, or the client is not on the local machine.
- `router-error` means the address is not a connected peer (typo, or the server
  restarted with a new address).
- The UI is deliberately plain. It is a probe for module two, where the typed
  git service and the stree visualization take over.
