// Provider registry — M3-03.
// Registers, enables/disables, and looks up live provider instances.
// Thread-safe within a single JS event loop; no shared mutable state across providers.

import {
  type Provider,
  type ProviderConfig,
  type ProviderCapability,
} from "./types";
import { ProviderError, ProviderErrorCode } from "./errors";

export interface RegisteredProvider {
  config: ProviderConfig;
  provider: Provider;
  registeredAt: string;
}

export interface ProviderRegistryOptions {
  /** Whether unknown provider lookups throw PROVIDER_NOT_FOUND. Default true. */
  strict?: boolean;
}

export class ProviderRegistry {
  private providers = new Map<string, RegisteredProvider>();
  private strict: boolean;

  constructor(options: ProviderRegistryOptions = {}) {
    this.strict = options.strict ?? true;
  }

  /** Register a provider instance under its config id. Fails if id already exists. */
  register(config: ProviderConfig, provider: Provider): { ok: true } | { ok: false; error: { code: string; message: string } } {
    if (this.providers.has(config.id)) {
      return {
        ok: false,
        error: { code: "PROVIDER_ALREADY_REGISTERED", message: `Provider "${config.id}" is already registered.` },
      };
    }
    this.providers.set(config.id, {
      config,
      provider,
      registeredAt: new Date().toISOString(),
    });
    return { ok: true };
  }

  /** Get a registered provider by id. Returns undefined when not found and strict is off. */
  get(id: string): Provider | undefined {
    const entry = this.providers.get(id);
    if (!entry) {
      if (this.strict) {
        throw new ProviderError(ProviderErrorCode.PROVIDER_NOT_FOUND, `Provider "${id}" is not registered.`);
      }
      return undefined;
    }
    return entry.provider;
  }

  /** Get the full registration entry for a provider. */
  getEntry(id: string): RegisteredProvider | undefined {
    return this.providers.get(id);
  }

  /** List all registered providers. */
  list(): RegisteredProvider[] {
    return Array.from(this.providers.values());
  }

  /** List only enabled providers. */
  listEnabled(): RegisteredProvider[] {
    return this.list().filter((entry) => entry.config.enabled);
  }

  /** Find providers by kind. */
  findByKind(kind: string): RegisteredProvider[] {
    return this.list().filter((entry) => entry.config.kind === kind);
  }

  /** Enable a provider. Returns false if not found. */
  enable(id: string): boolean {
    const entry = this.providers.get(id);
    if (!entry) return false;
    entry.config.enabled = true;
    return true;
  }

  /** Disable a provider. Returns false if not found. */
  disable(id: string): boolean {
    const entry = this.providers.get(id);
    if (!entry) return false;
    entry.config.enabled = false;
    return true;
  }

  /** Remove a provider from the registry. Returns false if not found. */
  remove(id: string): boolean {
    return this.providers.delete(id);
  }

  /** Check whether a provider is registered and enabled. */
  isEnabled(id: string): boolean {
    const entry = this.providers.get(id);
    return entry ? entry.config.enabled : false;
  }

  /** Check whether a provider id is registered. */
  has(id: string): boolean {
    return this.providers.has(id);
  }

  /** Number of registered providers. */
  get size(): number {
    return this.providers.size;
  }

  /** Clear all registrations. */
  clear(): void {
    this.providers.clear();
  }

  /** Resolve an enabled provider, throwing PROVIDER_NOT_FOUND or PROVIDER_DISABLED as appropriate. */
  resolve(id: string): Provider {
    const entry = this.providers.get(id);
    if (!entry) {
      throw new ProviderError(ProviderErrorCode.PROVIDER_NOT_FOUND, `Provider "${id}" is not registered.`);
    }
    if (!entry.config.enabled) {
      throw new ProviderError(ProviderErrorCode.PROVIDER_DISABLED, `Provider "${id}" is disabled.`);
    }
    return entry.provider;
  }

  /** Resolve capabilities for an enabled provider. */
  resolveCapabilities(id: string): ProviderCapability {
    return this.resolve(id).getCapabilities();
  }

  /** Create a default empty registry. */
  static create(): ProviderRegistry {
    return new ProviderRegistry();
  }
}
