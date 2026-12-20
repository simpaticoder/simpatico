#!/usr/bin/env node
// gitterm — talk to the secure terminal by its public-key address.
//
//   gitterm connect --address <terminalPublicKey> [--secret S] \
//                   [--url ws://localhost:8080/] -- cmd args...
//
// The terminal is a peer in the reflector's key-addressed socket, not a path.
// This client registers with the reflector (proving its own key), then sends
// inner messages addressed to the terminal's public key. The secret pairs the
// client; without it (or if the terminal denies), commands are refused.

import { connectSecure } from '../lib/secure-socket.js';

function parseArgs(argv) {
  const options = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') { positional.push(...argv.slice(i + 1)); break; }
    if (arg.startsWith('--')) {
      const [key, value] = arg.slice(2).split('=');
      if (value !== undefined) options[key] = value;
      else options[key] = argv[++i];
    } else {
      positional.push(arg);
    }
  }
  return {options, positional};
}

const [mode, ...rest] = process.argv.slice(2);
const {options, positional} = parseArgs(rest);

if (mode !== 'connect') {
  console.log('usage: gitterm connect --address <terminalPublicKey> [--secret S]');
  console.log('                       [--url ws://localhost:8080/] -- cmd args...');
  process.exit(1);
}

const address = options.address || process.env.SIMP_TERMINAL_ADDRESS;
const secret = options.secret || process.env.SIMP_TERMINAL_SECRET;
const url = options.url || 'ws://localhost:8080/';

if (!address) {
  console.error('gitterm: need --address <terminal public key> (printed by the server)');
  process.exit(2);
}
if (!secret) {
  console.error('gitterm: need --secret or SIMP_TERMINAL_SECRET');
  process.exit(2);
}
if (!positional.length) {
  console.error('gitterm: nothing to run (use `-- cmd args...`)');
  process.exit(2);
}

let exitCode = 0;
let client;

try {
  client = await connectSecure({
    url,
    onMessage: (envelope) => {
      // Router-level errors (e.g. the address is not connected) come back with
      // no `from`, addressed to us.
      if (envelope.error) {
        console.error('gitterm: router error:', envelope.error);
        exitCode = 5;
        client.close();
        return;
      }
      if (envelope.from !== address || !envelope.message) return;
      const inner = envelope.message;
      switch (inner.type) {
        case 'auth-ok':
          client.send(address, {
            type: 'exec',
            id: '1',
            cmd: positional[0],
            args: positional.slice(1),
          });
          break;
        case 'stdout':
          process.stdout.write(inner.data);
          break;
        case 'stderr':
          process.stderr.write(inner.data);
          break;
        case 'exit':
          exitCode = inner.code ?? 0;
          client.close();
          break;
        case 'error':
          console.error('gitterm:', inner.message);
          exitCode = 1;
          client.close();
          break;
        case 'auth-fail':
        case 'denied':
          console.error('gitterm: denied:', inner.reason);
          exitCode = 3;
          client.close();
          break;
      }
    },
  });
} catch (err) {
  console.error('gitterm: could not connect to', url, '-', err.message);
  process.exit(4);
}

client.socket.addEventListener('close', () => process.exit(exitCode));
client.socket.addEventListener('error', () => {
  console.error('gitterm: connection error');
  process.exit(4);
});

client.send(address, {type: 'auth', secret});
