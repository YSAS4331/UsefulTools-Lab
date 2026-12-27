import { captureMessagePortApi, createSecureMessageChannel } from "./secure-channel.js";

const PROTOCOL = "web-playground-secure-v1";

const waitFor = async (predicate, timeoutMs = 3000) => {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("Timed out waiting for secure-channel test condition.");
    }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
};

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

export const runSecureChannelSecurityTests = async ({ cryptoApi = crypto } = {}) => {
  const channel = new MessageChannel();
  const sessionId = cryptoApi.randomUUID();
  const received = [];
  const errors = [];
  const observedSequences = [];
  let capturedEnvelope = null;

  const capture = event => {
    const message = event.data;
    if (message?.__secureChannel === PROTOCOL && message.ciphertext instanceof ArrayBuffer) {
      observedSequences.push(message.sequence);
      if (message.sequence === 1 && !capturedEnvelope) {
        capturedEnvelope = {
          ...message,
          nonce: message.nonce.slice(0),
          ciphertext: message.ciphertext.slice(0)
        };
      }
    }
  };

  channel.port2.addEventListener("message", capture);
  channel.port2.start();

  const parent = createSecureMessageChannel(channel.port1, {
    sessionId,
    runId: 77,
    role: "parent",
    cryptoApi,
    onError: error => errors.push({ endpoint: "parent", name: error?.name, message: String(error?.message || error) })
  });

  const child = createSecureMessageChannel(channel.port2, {
    sessionId,
    runId: 77,
    role: "child",
    cryptoApi,
    onMessage: event => received.push(event.data),
    onError: error => errors.push({ endpoint: "child", name: error?.name, message: String(error?.message || error) })
  });

  const results = [];

  try {
    await Promise.race([
      Promise.all([parent.ready, child.ready]),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Secure-channel handshake timed out.")), 5000))
    ]);
    results.push({ test: "ECDH handshake", status: "PASS" });

    await parent.send({ test: "baseline", value: 1 });
    await waitFor(() => received.length === 1 && capturedEnvelope !== null);
    assert(received[0]?.test === "baseline", "Baseline encrypted message was not received.");
    results.push({ test: "AES-GCM message delivery", status: "PASS" });

    const receivedBeforeInvalid = received.length;
    channel.port1.postMessage({
      ...capturedEnvelope,
      sessionId: cryptoApi.randomUUID()
    });
    await new Promise(resolve => setTimeout(resolve, 50));
    assert(received.length === receivedBeforeInvalid, "Message with a different session ID was accepted.");
    results.push({ test: "Different-session message rejected", status: "PASS" });

    channel.port1.postMessage(capturedEnvelope);
    await new Promise(resolve => setTimeout(resolve, 50));
    assert(received.length === receivedBeforeInvalid, "Replayed message was accepted.");
    results.push({ test: "Replayed sequence rejected", status: "PASS" });

    const tamperedCiphertext = capturedEnvelope.ciphertext.slice(0);
    new Uint8Array(tamperedCiphertext)[0] ^= 1;
    const errorsBeforeTamper = errors.length;
    const observedBeforeTamper = observedSequences.length;
    channel.port1.postMessage({
      ...capturedEnvelope,
      sequence: capturedEnvelope.sequence + 1,
      ciphertext: tamperedCiphertext
    });
    await waitFor(() => observedSequences.length > observedBeforeTamper, 1500);
    await new Promise(resolve => setTimeout(resolve, 100));

    const tamperErrors = errors.slice(errorsBeforeTamper);
    assert(
      tamperErrors.some(error => error.endpoint === "child"),
      "Tampered ciphertext did not produce a child-side AES-GCM authentication error."
    );
    assert(received.length === receivedBeforeInvalid, "Tampered ciphertext was accepted.");
    results.push({
      test: "Tampered ciphertext rejected by AES-GCM",
      status: "PASS",
      error: tamperErrors.find(error => error.endpoint === "child")
    });

    await parent.send({ test: "after-tamper", value: 2 });
    await waitFor(() => received.length === 2);
    assert(received[1]?.test === "after-tamper", "Channel did not recover after rejecting tampered ciphertext.");
    results.push({ test: "Valid message accepted after rejected tampering", status: "PASS" });

    const capturedPortApi = captureMessagePortApi();
    const originalPortMethods = {};
    for (const method of ["addEventListener", "removeEventListener", "postMessage", "start", "close"]) {
      originalPortMethods[method] = MessagePort.prototype[method];
      MessagePort.prototype[method] = () => { throw new Error("Patched MessagePort method invoked."); };
    }
    const patchedChannel = new MessageChannel();
    const patchedSessionId = cryptoApi.randomUUID();
    let patchedReceived = false;
    let patchedParent, patchedChild;
    try {
      patchedParent = createSecureMessageChannel(patchedChannel.port1, {
        sessionId: patchedSessionId, runId: 78, role: "parent", cryptoApi,
        portApi: capturedPortApi
      });
      patchedChild = createSecureMessageChannel(patchedChannel.port2, {
        sessionId: patchedSessionId, runId: 78, role: "child", cryptoApi,
        portApi: capturedPortApi,
        onMessage: () => { patchedReceived = true; }
      });
    } finally {
      for (const method of Object.keys(originalPortMethods)) MessagePort.prototype[method] = originalPortMethods[method];
    }
    try {
      await Promise.all([patchedParent.ready, patchedChild.ready]);
      await patchedParent.send({ test: "captured-port-api" });
      await waitFor(() => patchedReceived);
      results.push({ test: "Captured MessagePort methods survive prototype patching", status: "PASS" });
    } finally {
      patchedParent?.close();
      patchedChild?.close();
      patchedChannel.port1.close();
      patchedChannel.port2.close();
    }

    return {
      status: "PASS",
      passed: results.length,
      failed: 0,
      results,
      diagnostics: { observedSequences, errors }
    };
  } catch (error) {
    return {
      status: "FAIL",
      passed: results.length,
      failed: 1,
      results,
      error: String(error?.stack || error),
      diagnostics: { observedSequences, errors, receivedCount: received.length }
    };
  } finally {
    parent.close();
    child.close();
    channel.port1.close();
    channel.port2.close();
  }
};
