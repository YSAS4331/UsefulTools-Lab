export const stopInitMessagePropagation = event => {
  if (!event || typeof event.stopImmediatePropagation !== "function") {
    throw new TypeError("Invalid initialization message event.");
  }
  event.stopImmediatePropagation();
};

export const captureMessagePortApi = (MessagePortCtor = MessagePort) => {
  const prototype = MessagePortCtor.prototype;
  const api = Object.freeze({
    addEventListener: prototype.addEventListener,
    removeEventListener: prototype.removeEventListener,
    postMessage: prototype.postMessage,
    start: prototype.start,
    close: prototype.close
  });
  for (const method of ["addEventListener", "removeEventListener", "postMessage", "start", "close"]) {
    if (typeof api[method] !== "function") throw new TypeError("Invalid MessagePort API.");
  }
  return api;
};

export const createSecureMessageChannel = (port, {
  sessionId, runId = 0, role, onMessage, onError = console.error, cryptoApi = crypto, portApi
} = {}) => {
  if (!port || !["parent", "child"].includes(role) || typeof sessionId !== "string") {
    throw new TypeError("Invalid secure channel options.");
  }
  const nativePortApi = portApi || captureMessagePortApi();
  const subtle = cryptoApi.subtle;
  const subtleGenerateKey = subtle.generateKey.bind(subtle);
  const subtleExportKey = subtle.exportKey.bind(subtle);
  const subtleImportKey = subtle.importKey.bind(subtle);
  const subtleDeriveBits = subtle.deriveBits.bind(subtle);
  const subtleDeriveKey = subtle.deriveKey.bind(subtle);
  const subtleEncrypt = subtle.encrypt.bind(subtle);
  const subtleDecrypt = subtle.decrypt.bind(subtle);
  const protocol = "web-playground-secure-v1";
  const outboundDirection = role === "parent" ? "parent-to-child" : "child-to-parent";
  const inboundDirection = role === "parent" ? "child-to-parent" : "parent-to-child";
  let txKey, rxKey, localKeyPair, peerReady = false, disposed = false;
  let txSequence = 0, rxSequence = 0;
  const txNoncePrefix = cryptoApi.getRandomValues(new Uint8Array(4));
  let sendQueue = Promise.resolve();
  let receiveQueue = Promise.resolve();
  let readyResolve, readyReject;
  let localReadyResolve, localReadyReject;
  const localReady = new Promise((resolve, reject) => { localReadyResolve = resolve; localReadyReject = reject; });
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  const encode = value => {
    if (value instanceof ArrayBuffer) {
      let binary = "";
      for (const byte of new Uint8Array(value)) binary += String.fromCharCode(byte);
      return { __webPlaygroundBinary: btoa(binary) };
    }
    if (ArrayBuffer.isView(value)) return encode(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    if (Array.isArray(value)) return value.map(encode);
    if (value && typeof value === "object") {
      const result = {};
      for (const [key, item] of Object.entries(value)) result[key] = encode(item);
      return result;
    }
    return value;
  };
  const decode = value => {
    if (Array.isArray(value)) return value.map(decode);
    if (value && typeof value === "object") {
      if (Object.keys(value).length === 1 && typeof value.__webPlaygroundBinary === "string") {
        const binary = atob(value.__webPlaygroundBinary);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return bytes.buffer;
      }
      const result = {};
      for (const [key, item] of Object.entries(value)) result[key] = decode(item);
      return result;
    }
    return value;
  };
  const aadFor = (sequence, direction) => new TextEncoder().encode(JSON.stringify([
    protocol, sessionId, runId, direction, sequence
  ]));
  const send = payload => {
    const task = sendQueue.then(async () => {
      await ready;
      if (disposed) throw new Error("Secure channel is closed.");
      const sequence = txSequence + 1;
      const nonce = new Uint8Array(12);
      nonce.set(txNoncePrefix, 0);
      new DataView(nonce.buffer).setBigUint64(4, BigInt(sequence));
      const plaintext = new TextEncoder().encode(JSON.stringify(encode(payload)));
      const ciphertext = await subtleEncrypt({
        name: "AES-GCM", iv: nonce, additionalData: aadFor(sequence, outboundDirection), tagLength: 128
      }, txKey, plaintext);
      txSequence = sequence;
      nativePortApi.postMessage.call(port, {
        __secureChannel: protocol, sessionId, runId, sequence,
        nonce: nonce.buffer, ciphertext
      });
    });
    sendQueue = task.catch(() => {});
    return task;
  };
  const processPortMessage = async event => {
    const message = event.data;
    try {
      if (!message || typeof message !== "object" || message.sessionId !== sessionId) return;
      if (message.__secureChannel === "hello") {
        await localReady;
        if (peerReady || message.protocol !== protocol || message.runId !== runId ||
            !message.publicKey || message.publicKey.kty !== "EC" ||
            message.publicKey.crv !== "P-256" || "d" in message.publicKey) return;
        const peerKey = await subtleImportKey(
          "jwk", message.publicKey, { name: "ECDH", namedCurve: "P-256" }, false, []
        );
        const secret = await subtleDeriveBits(
          { name: "ECDH", public: peerKey }, localKeyPair.privateKey, 256
        );
        const material = await subtleImportKey("raw", secret, "HKDF", false, ["deriveKey"]);
        const salt = new TextEncoder().encode(sessionId);
        const derive = direction => subtleDeriveKey({
          name: "HKDF", hash: "SHA-256", salt,
          info: new TextEncoder().encode(protocol + "/" + direction)
        }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
        const p2c = await derive("parent-to-child");
        const c2p = await derive("child-to-parent");
        txKey = role === "parent" ? p2c : c2p;
        rxKey = role === "parent" ? c2p : p2c;
        peerReady = true;
        readyResolve();
        return;
      }
      if (message.__secureChannel !== protocol || !peerReady ||
          message.runId !== runId || !Number.isSafeInteger(message.sequence) ||
          message.sequence !== rxSequence + 1 ||
          !(message.nonce instanceof ArrayBuffer) || message.nonce.byteLength !== 12 ||
          !(message.ciphertext instanceof ArrayBuffer)) return;
      const sequence = message.sequence;
      const plaintext = await subtleDecrypt({
        name: "AES-GCM", iv: new Uint8Array(message.nonce),
        additionalData: aadFor(sequence, inboundDirection), tagLength: 128
      }, rxKey, message.ciphertext);
      rxSequence = sequence;
      await onMessage?.({ data: decode(JSON.parse(new TextDecoder().decode(plaintext))) });
    } catch (error) {
      onError?.(error);
    }
  };
  const onPortMessage = event => {
    receiveQueue = receiveQueue.then(() => processPortMessage(event)).catch(error => onError?.(error));
  };
  const start = async () => {
    try {
      localKeyPair = await subtleGenerateKey(
        { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]
      );
      localReadyResolve();
      const publicKey = await subtleExportKey("jwk", localKeyPair.publicKey);
      nativePortApi.postMessage.call(port, { __secureChannel: "hello", protocol, sessionId, runId, publicKey });
    } catch (error) {
      localReadyReject(error);
      readyReject(error);
      onError?.(error);
    }
  };
  nativePortApi.addEventListener.call(port, "message", onPortMessage);
  nativePortApi.start.call(port);
  start();
  return {
    ready, send,
    close() {
      disposed = true;
      nativePortApi.removeEventListener.call(port, "message", onPortMessage);
      nativePortApi.close.call(port);
    }
  };
};
