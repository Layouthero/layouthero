// B2-AI: a cancel token aborts the in-flight local request (not only the next one) and the
// gateway never falls back to cloud after a user cancellation. Real HTTP server on 127.0.0.1.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  MockProvider,
  ProviderErrorCode,
  createCancelToken,
  createDeclaredLocalModelProvider,
  createDefaultMockConfig,
  createLocalModelGateway,
  type LocalModelProfile,
} from "./index";

const ctx = { actor_id: "owner-1", document_id: "doc-1", project_id: "proj-1", revision: 1 };
const servers: http.Server[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function slowServer(): Promise<{ profile: LocalModelProfile; state: { received: boolean; closedEarly: boolean } }> {
  const state = { received: false, closedEarly: false };
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      state.received = true;
      setTimeout(() => res.end(JSON.stringify({ proposal_id: "late", summary: "" })), 5000);
    });
    res.on("close", () => {
      if (!res.writableFinished) state.closedEarly = true;
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    state,
    profile: {
      id: "slow",
      name: "Slow",
      endpoint: `http://127.0.0.1:${port}`,
      model: "slow-model",
      allowed_addresses: [`127.0.0.1:${port}`],
    },
  };
}

async function untilReceived(state: { received: boolean }): Promise<void> {
  for (let i = 0; i < 100 && !state.received; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  expect(state.received).toBe(true);
}

describe("local provider cancellation", () => {
  it("aborts the in-flight request with REQUEST_CANCELLED", async () => {
    const { profile, state } = await slowServer();
    const provider = createDeclaredLocalModelProvider(profile);
    const token = createCancelToken();
    const pending = provider.propose({ prompt: "x", context: ctx }, token);
    const assertion = expect(pending).rejects.toMatchObject({ code: ProviderErrorCode.REQUEST_CANCELLED });
    await untilReceived(state);
    token.cancel();
    await assertion;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(state.closedEarly).toBe(true);
  });

  it("gateway reports a cancellation and never tries the consented cloud fallback", async () => {
    const { profile, state } = await slowServer();
    const local = createDeclaredLocalModelProvider(profile);
    const cloud = new MockProvider(createDefaultMockConfig());
    let cloudCalls = 0;
    const originalPropose = cloud.propose.bind(cloud);
    cloud.propose = async (...args) => {
      cloudCalls += 1;
      return originalPropose(...args);
    };
    const gateway = createLocalModelGateway({
      local: { provider: local, endpoint: profile.endpoint },
      cloud: { id: "cloud", provider: cloud, endpoint: "https://cloud.example.test" },
      publicNetworkAvailable: () => true,
    });
    gateway.grantCloudFallbackConsent("owner-1");
    const token = createCancelToken();
    const pending = gateway.propose({ prompt: "x", context: ctx }, token);
    await untilReceived(state);
    token.cancel();
    const outcome = await pending;
    expect(outcome).toMatchObject({ ok: false, error: { code: ProviderErrorCode.REQUEST_CANCELLED } });
    expect(cloudCalls).toBe(0);
  });
});
