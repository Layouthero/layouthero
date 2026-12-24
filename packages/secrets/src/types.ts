// Secret storage types — M3-02.
// Scoped encrypted secret storage with endpoint checks and revocation.
// No secrets are ever logged or written to documents.

export type SecretScope = "project" | "global" | "endpoint";

export type SecretKind = "api_key" | "oauth_token" | "personal_access_token" | "password" | "certificate";

export interface SecretEntry {
  /** Unique identifier for the secret. */
  id: string;
  /** Human-readable name/label. */
  name: string;
  /** Kind of secret. */
  kind: SecretKind;
  /** Scope of access: project, global, or endpoint-specific. */
  scope: SecretScope;
  /** Project ID this secret is bound to (for project-scoped secrets). */
  projectId?: string;
  /** Endpoint URL this secret is bound to (for endpoint-scoped secrets). */
  endpoint?: string;
  /** Encrypted secret value (never stored plaintext). */
  encryptedValue: string;
  /** Salt used for encryption, base64-encoded. */
  salt: string;
  /** IV used for encryption, base64-encoded. */
  iv: string;
  /** When the secret was created. */
  createdAt: string;
  /** When the secret was last rotated. */
  rotatedAt?: string;
  /** Expiration date, if any. */
  expiresAt?: string;
  /** Whether the secret is revoked. */
  revoked: boolean;
  /** Revocation reason, if revoked. */
  revokedAt?: string;
  /** Revocation reason. */
  revokeReason?: string;
  /** Last access timestamp (updated on read). */
  lastAccessedAt?: string;
  /** Metadata (non-sensitive). */
  metadata: Record<string, unknown>;
}

export interface SecretDraft {
  name: string;
  kind: SecretKind;
  scope: SecretScope;
  projectId?: string;
  endpoint?: string;
  /** Plaintext secret value — never logged, never stored unencrypted. */
  value: string;
  expiresAt?: string;
  metadata?: Record<string, unknown>;
}

export interface SecretResult {
  id: string;
  name: string;
  kind: SecretKind;
  scope: SecretScope;
  projectId?: string;
  endpoint?: string;
  createdAt: string;
  rotatedAt?: string;
  expiresAt?: string;
  revoked: boolean;
  lastAccessedAt?: string;
  metadata: Record<string, unknown>;
  /** Decrypted value — only returned to authorized callers, never logged. */
  value?: string;
}

export interface SecretStore {
  /** Store a new secret, encrypting the value before persistence. */
  store(draft: SecretDraft): Promise<{ ok: true; entry: SecretResult } | { ok: false; error: SecretError }>;
  /** Retrieve a secret by ID, decrypting the value. */
  get(id: string): Promise<{ ok: true; entry: SecretResult } | { ok: false; error: SecretError }>;
  /** List all secrets (metadata only, no values). */
  list(): Promise<SecretResult[]>;
  /** List secrets filtered by scope and optional project/endpoint. */
  listByScope(
    scope: SecretScope,
    projectId?: string,
    endpoint?: string,
  ): Promise<SecretResult[]>;
  /** Update secret metadata or rotate value. */
  update(id: string, draft: Partial<SecretDraft>): Promise<{ ok: true; entry: SecretResult } | { ok: false; error: SecretError }>;
  /** Revoke a secret (marks as revoked, value becomes unrecoverable). */
  revoke(id: string, reason?: string): Promise<{ ok: true } | { ok: false; error: SecretError }>;
  /** Delete a secret permanently. */
  delete(id: string): Promise<{ ok: true } | { ok: false; error: SecretError }>;
  /** Delete all secrets in a scope, limited to the given project/endpoint. */
  deleteByScope(
    scope: SecretScope,
    projectId?: string,
    endpoint?: string,
  ): Promise<{ ok: true; deleted: number } | { ok: false; error: SecretError }>;
  /** Check if a secret exists and is not revoked. */
  exists(id: string): Promise<boolean>;
  /** Dispose of store resources. */
  dispose(): void;
}

export type SecretErrorCode =
  | "SECRET_NOT_FOUND"
  | "SECRET_REVOKED"
  | "SECRET_EXPIRED"
  | "INVALID_INPUT"
  | "ENCRYPTION_FAILED"
  | "DECRYPTION_FAILED"
  | "STORAGE_ERROR"
  | "SCOPE_MISMATCH"
  | "UNKNOWN_ERROR";

export interface SecretError {
  code: SecretErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export interface EndpointConfig {
  url: string;
  /** Allowed hosts for this endpoint. */
  allowedHosts: string[];
  /** Whether TLS is required. */
  requireTls: boolean;
  /** Allowed authentication schemes. */
  allowedAuthSchemes: string[];
  /** Whether the endpoint is blocked. */
  blocked: boolean;
  /** Block reason, if blocked. */
  blockReason?: string;
  /** SE11: explicit local-profile opt-in for private/local network addresses.
   * Cloud metadata addresses are always blocked regardless of this flag. */
  allowPrivateNetwork?: boolean;
}

export interface EndpointCheckResult {
  allowed: boolean;
  reason?: string;
  endpoint: EndpointConfig;
}

export interface RevocationEntry {
  id: string;
  secretId: string;
  reason?: string;
  revokedAt: string;
  revokedBy: string;
}
