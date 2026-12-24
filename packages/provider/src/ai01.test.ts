// AI01 — local model profile, capability detection, allowlisted loopback endpoint,
// image gating and consent-only cloud fallback. The fake local provider is a real
// HTTP server bound to 127.0.0.1; no real model service is contacted.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MockProvider,
  ProviderConnectionLog,
  ProviderErrorCode,
  connectLocalModel,
  createDefaultMockConfig,
  createLocalModelGateway,
  type LocalModelProfile,
  type Provider,
  type ProviderConfig,
  type ProviderProposeInput,
} from "./index";

const ctx = {
  actor_id: "owner-1",
  document_id: "doc-1",
  project_id: "proj-1",
  revision: 1,
};

interface FakeLocalServer {
  baseUrl: string;
  address: string;
  requests: Array<{ method: string; url: string; body: unknown }>;
  close(): Promise<void>;
}

const servers: FakeLocalServer[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    await server.close();
  }
  delete (globalThis as { navigator?: unknown }).navigator;
  vi.restoreAllMocks();
});

async function startFakeLocalModel(options: {
  supportsImages: boolean;
  model?: string;
  proposeStatus?: number;
}): Promise<FakeLocalServer> {
  const requests: FakeLocalServer["requests"] = [];
  const httpServer = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      let body: unknown = null;
      try {
        body = raw.length > 0 ? JSON.parse(raw) : null;
      } catch {
        body = raw;
      }
      const method = req.method ?? "GET";
      const url = req.url ?? "/";
      requests.push({ method, url, body });
      if (method === "GET" && url === "/v1/capabilities") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            model: options.model ?? "fake-local-text",
            supports_images: options.supportsImages,
            supports_text: true,
            max_context_tokens: 2048,
            streaming: false,
            tools: ["read", "propose"],
          }),
        );
        return;
      }
      if (method === "POST" && url === "/v1/propose") {
        const status = options.proposeStatus ?? 200;
        res.writeHead(status, { "Content-Type": "application/json" });
        if (status !== 200) {
          res.end(JSON.stringify({ error: { message: "local model failure" } }));
          return;
        }
        res.end(
          JSON.stringify({
            proposal_id: "local-prop-1",
            summary: "Local model proposal",
            operations: [],
            diagnostics: [],
          }),
        );
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found" } }));
    });
  });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  const address = httpServer.address() as AddressInfo;
  const hostPort = `127.0.0.1:${address.port}`;
  const baseUrl = `http://${hostPort}`;
  const fake: FakeLocalServer = {
    baseUrl,
    address: hostPort,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      }),
  };
  servers.push(fake);
  return fake;
}

function makeProfile(server: FakeLocalServer, overrides: Partial<LocalModelProfile> = {}): LocalModelProfile {
  return {
    id: "local-1",
    name: "Fake Local Model",
    endpoint: `${server.baseUrl}/v1`,
    model: "fake-local-text",
    allowed_addresses: [server.address],
    ...overrides,
  };
}

function makeCloudProvider(
  id: string,
  supportsImages: boolean,
): { provider: Provider; calls: () => number } {
  const config: ProviderConfig = createDefaultMockConfig(id, true);
  const base = new MockProvider(config);
  let count = 0;
  const baseCaps = base.getCapabilities();
  const provider: Provider = {
    id,
    name: "Fake Cloud Model",
    kind: "remote",
    enabled: true,
    getCapabilities: () => ({
      ...baseCaps,
      metadata: {
        ...baseCaps.metadata,
        supports_images: supportsImages,
        media_inputs: supportsImages ? ["text", "image"] : ["text"],
      },
    }),
    read: (input, signal) => base.read(input, signal),
    propose: async (input, signal) => {
      count += 1;
      return base.propose(input, signal);
    },
    apply: (input, signal) => base.apply(input, signal),
    render: (input, signal) => base.render(input, signal),
    streamPropose: (input, handler, signal) => base.streamPropose(input, handler, signal),
    streamRender: (input, handler, signal) => base.streamRender(input, handler, signal),
    cancel: (signal) => base.cancel(signal),
    dispose: () => base.dispose(),
  };
  return { provider, calls: () => count };
}

const imageInput: ProviderProposeInput = {
  prompt: "Describe the selected image",
  context: ctx,
  images: [
    {
      id: "img-1",
      media_type: "image/png",
      data_base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      width: 1,
      height: 1,
    },
  ],
};

describe("AI01 — local model profile validation", () => {
  it("rejects a loopback endpoint that is not in the explicit allowlist without network access", async () => {
    const server = await startFakeLocalModel({ supportsImages: true });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const profile = makeProfile(server, { allowed_addresses: ["127.0.0.1:1"] });
    await expect(connectLocalModel(profile)).rejects.toMatchObject({
      code: ProviderErrorCode.LOCAL_ENDPOINT_NOT_ALLOWED,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(server.requests).toHaveLength(0);
  });

  it("rejects a non-loopback endpoint even when allowlisted and makes no request", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const profile: LocalModelProfile = {
      id: "local-remote",
      name: "Not Local",
      endpoint: "https://api.example.com/v1",
      model: "some-model",
      allowed_addresses: ["api.example.com:443"],
    };
    await expect(connectLocalModel(profile)).rejects.toMatchObject({
      code: ProviderErrorCode.LOCAL_ENDPOINT_NOT_LOOPBACK,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("AI01 — capability detection", () => {
  it("detects text-only capabilities from the local probe", async () => {
    const server = await startFakeLocalModel({ supportsImages: false });
    const log = new ProviderConnectionLog();
    const connection = await connectLocalModel(makeProfile(server), { log });

    expect(connection.capabilities.supports_images).toBe(false);
    expect(connection.capabilities.media_inputs).toEqual(["text"]);
    expect(connection.capabilities.model).toBe("fake-local-text");
    expect(connection.capabilities.max_context_tokens).toBe(2048);
    expect(connection.capabilities.metadata["supports_images"]).toBe(false);
    expect(connection.capabilities.detected_from).toBe("probe");

    const probe = server.requests.filter((r) => r.url === "/v1/capabilities");
    expect(probe).toHaveLength(1);
    expect(probe[0]!.method).toBe("GET");

    const entries = log.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      provider_id: "local-1",
      kind: "local",
      action: "capability_probe",
      outcome: "ok",
      reason: "supports_images=false",
    });
  });

  it("detects image support when the local model reports it", async () => {
    const server = await startFakeLocalModel({ supportsImages: true });
    const connection = await connectLocalModel(makeProfile(server));
    expect(connection.capabilities.supports_images).toBe(true);
    expect(connection.capabilities.media_inputs).toEqual(["text", "image"]);
  });
});

describe("AI01 — allowed local model run with disconnected public network", () => {
  it("runs a task on the permitted local model while navigator reports offline", async () => {
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: false },
      configurable: true,
    });
    const server = await startFakeLocalModel({ supportsImages: false });
    const log = new ProviderConnectionLog();
    const connection = await connectLocalModel(makeProfile(server), { log });
    const cloud = makeCloudProvider("cloud-1", true);
    const gateway = createLocalModelGateway({
      local: connection,
      cloud: { id: "cloud-1", provider: cloud.provider, endpoint: "https://cloud.example/v1" },
      log,
    });

    const outcome = await gateway.propose({
      prompt: "Make the heading bold",
      context: ctx,
    });

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.via).toBe("local");
      expect(outcome.output.proposal_id).toBe("local-prop-1");
      expect(outcome.cloud_fallback).toBe("not_needed");
    }
    expect(cloud.calls()).toBe(0);
    const proposes = server.requests.filter((r) => r.url === "/v1/propose");
    expect(proposes).toHaveLength(1);
    expect(proposes[0]!.method).toBe("POST");

    const snapshot = log.snapshot();
    expect(snapshot.schema).toBe("layouthero.connection-log.v1");
    const actions = snapshot.entries.map((e) => `${e.action}:${e.outcome}`);
    expect(actions).toEqual(["capability_probe:ok", "propose:ok"]);
    expect(snapshot.entries.every((e) => e.kind === "local")).toBe(true);
    expect(snapshot.entries.every((e) => e.endpoint.startsWith("http://127.0.0.1:"))).toBe(true);
  });
});

describe("AI01 — image and cloud fallback restrictions", () => {
  it("blocks images to a text-only local model and does not switch to cloud without consent", async () => {
    const server = await startFakeLocalModel({ supportsImages: false });
    const log = new ProviderConnectionLog();
    const connection = await connectLocalModel(makeProfile(server), { log });
    const cloud = makeCloudProvider("cloud-1", true);
    const gateway = createLocalModelGateway({
      local: connection,
      cloud: { id: "cloud-1", provider: cloud.provider, endpoint: "https://cloud.example/v1" },
      log,
    });

    const outcome = await gateway.propose(imageInput);

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe(ProviderErrorCode.UNSUPPORTED_CAPABILITY);
      expect(outcome.cloud_fallback).toBe("not_consented");
    }
    expect(server.requests.filter((r) => r.url === "/v1/propose")).toHaveLength(0);
    expect(cloud.calls()).toBe(0);
    expect(gateway.getCloudFallbackConsent().state).toBe("none");

    const entries = log.list();
    expect(
      entries.some(
        (e) =>
          e.provider_id === "local-1" &&
          e.action === "propose" &&
          e.outcome === "blocked" &&
          e.reason === "image_input_unsupported",
      ),
    ).toBe(true);
    expect(
      entries.some(
        (e) =>
          e.provider_id === "cloud-1" &&
          e.action === "fallback" &&
          e.outcome === "blocked" &&
          e.reason === "cloud_fallback_requires_consent",
      ),
    ).toBe(true);
  });

  it("uses cloud for an image request only after explicit consent and still never sends the image to the text-only local model", async () => {
    const server = await startFakeLocalModel({ supportsImages: false });
    const log = new ProviderConnectionLog();
    const connection = await connectLocalModel(makeProfile(server), { log });
    const cloud = makeCloudProvider("cloud-1", true);
    const gateway = createLocalModelGateway({
      local: connection,
      cloud: { id: "cloud-1", provider: cloud.provider, endpoint: "https://cloud.example/v1" },
      log,
    });

    const consent = gateway.grantCloudFallbackConsent("owner-1");
    expect(consent.state).toBe("granted");
    expect(consent.granted_by).toBe("owner-1");

    const outcome = await gateway.propose(imageInput);

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.via).toBe("cloud");
      expect(outcome.cloud_fallback).toBe("attempted_ok");
    }
    expect(server.requests.filter((r) => r.url === "/v1/propose")).toHaveLength(0);
    expect(cloud.calls()).toBe(1);
    expect(
      log.list().some(
        (e) => e.provider_id === "cloud-1" && e.action === "fallback" && e.outcome === "ok",
      ),
    ).toBe(true);
  });

  it("does not fall back to cloud when local fails after consent is revoked", async () => {
    const server = await startFakeLocalModel({ supportsImages: false, proposeStatus: 500 });
    const log = new ProviderConnectionLog();
    const connection = await connectLocalModel(makeProfile(server), { log });
    const cloud = makeCloudProvider("cloud-1", true);
    const gateway = createLocalModelGateway({
      local: connection,
      cloud: { id: "cloud-1", provider: cloud.provider, endpoint: "https://cloud.example/v1" },
      log,
    });
    gateway.grantCloudFallbackConsent("owner-1");
    const revoked = gateway.revokeCloudFallbackConsent();
    expect(revoked.state).toBe("revoked");

    const outcome = await gateway.propose({ prompt: "Update spacing", context: ctx });

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.cloud_fallback).toBe("consent_revoked");
    }
    expect(cloud.calls()).toBe(0);
    expect(server.requests.filter((r) => r.url === "/v1/propose")).toHaveLength(1);
  });
});
