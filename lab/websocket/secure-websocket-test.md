---
title: Secure WebSocket Test
date: 2026-10-01
description: Exercising the secure websocket client against the server.
---

# Secure Web Socket test


```js
import SecureWebSocketClient from "/lab/websocket/SecureWebSocketClient.js";
import * as crypto from "/lab/websocket/crypto.js";

// A client is a keypair plus its contact map; the server routes by publicKeyString.
const keys = crypto.generateEncryptionKeys();
const user = {
  publicKeyString: keys.publicKeyString,
  privateKeyBits: keys.privateKeyBits,
  contacts: {},
};

const socket = await SecureWebSocketClient.create(user, () => {});

console.log("registered:", socket.isRegistered);
```