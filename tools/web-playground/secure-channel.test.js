import { createSecureMessageChannel } from "./secure-channel.js";

const PROTOCOL = "web-playground-secure-v1";

const waitFor = async (predicate, timeoutMs = 3000) => {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("Timed out waiting for secure-channel test condition.");
    await new Promise(resolve => setTimeout(resolve, 10));
  }
};

export const runSecureChannelSecurityTests = async ({ cryptoApi = crypto } = {}) => {
  const channel = new MessageChannel();
  const received = [];
  const errors = [];
  let capturedEnvelope = null;

  const capture = event => {
    const message = event.data;
    if (message?.__secureChannel === PROTOCOL && message.ciphertext instanceof ArrayBuffer) {
      capturedEnvelope = message;
    }
  };

  channel.port2.addEventListener("message", capture);
  channel.port2.start();

  const parent = createSecureMessageChannel(channel.port1, {
    sessionId: cryptoApi.randomUUID(),
    runId: 77,
    role: "parent",
    cryptoApi,
    onMessage: event => received.push(event.data),
    onError: error => errors.push(String(error?.name || error))
  });

  const sessionId = parent ? undefined : undefined;
  // Both endpoints must use the same session identifier.
  // The identifier is retained separately so the test can craft invalid envelopes.
  // (The channel endpoint itself never exposes its internal key material.)
  parent.close();
  channel.port2.close();

  return { status: "ERROR", message: "Internal test setup error." };
};
