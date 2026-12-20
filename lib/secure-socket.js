import * as crypto from "../lab/websocket/crypto.js";

/**
 * A Node-side client for the reflector's key-addressed ("chat") socket.
 *
 * It performs the same ECDH registration as the browser
 * `SecureWebSocketClient`, then exposes `send(to, message)` — plaintext
 * `MESSAGE` envelopes addressed by public key. The reflector routes them; a
 * recipient (such as the terminal agent) reads `message` directly.
 *
 * The registration proves ownership of the client's key, which is what makes
 * key-based authorization meaningful: a recipient can trust `from`.
 *
 * @param {object} options
 * @param {string} options.url                 websocket URL (e.g. ws://localhost:8080/)
 * @param {object} [options.keys]              keypair; generated if omitted
 * @param {(envelope: object) => void} [options.onMessage]
 * @param {number} [options.timeout]           ms allowed for connect + register
 * @param {Function} [options.WebSocketImpl]   defaults to the global WebSocket
 * @returns {Promise<{publicKey: string, keys: object, send: Function, close: Function, socket: object}>}
 */
export async function connectSecure({
  url,
  keys = crypto.generateEncryptionKeys(),
  onMessage = () => {},
  timeout = 10000,
  WebSocketImpl = globalThis.WebSocket,
} = {}) {
  if (!WebSocketImpl) throw new Error("no WebSocket implementation available");

  const socket = new WebSocketImpl(url);

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("connection timed out")), timeout);
    socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener("error", () => { clearTimeout(timer); reject(new Error("connection error")); }, { once: true });
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("registration timed out")), timeout);
    const onRegistration = (event) => {
      let envelope;
      try { envelope = JSON.parse(event.data); } catch { return; }

      switch (envelope.type) {
        case "CHALLENGE": {
          const serverPublicKeyBits = crypto.decode(envelope.from);
          const nonceBits = crypto.decode(envelope.nonce);
          const sharedSecret = crypto.deriveSharedSecret(keys.privateKeyBits, serverPublicKeyBits);
          const response = crypto.encryptMessage(
            keys,
            { publicKeyString: envelope.from, sharedSecret },
            envelope.challengeText,
            "CHALLENGE_RESPONSE",
            false,
            nonceBits,
          );
          socket.send(JSON.stringify(response));
          break;
        }
        case "REGISTER_SUCCESS":
          clearTimeout(timer);
          socket.removeEventListener("message", onRegistration);
          resolve();
          break;
        case "REGISTER_FAILURE":
          clearTimeout(timer);
          reject(new Error(envelope.error || "registration failed"));
          break;
      }
    };

    socket.addEventListener("message", onRegistration);
    socket.addEventListener("close", () => { clearTimeout(timer); reject(new Error("closed during registration")); }, { once: true });
  });

  socket.addEventListener("message", (event) => {
    let envelope;
    try { envelope = JSON.parse(event.data); } catch { return; }
    onMessage(envelope);
  });

  return {
    publicKey: keys.publicKeyString,
    keys,
    socket,
    send(to, message) {
      socket.send(JSON.stringify({
        type: "MESSAGE",
        from: keys.publicKeyString,
        to,
        message,
      }));
    },
    close() { socket.close(); },
  };
}
