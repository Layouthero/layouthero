// Secret redaction helpers — C5-02.
// Shared by the broker and the job cost meter so diagnostics, error messages
// and cost records can never carry credentials.

export function isSecretKey(key: string): boolean {
  const lower = key.toLowerCase();
  return (
    lower.includes("secret") ||
    lower.includes("token") ||
    lower.includes("api_key") ||
    lower.includes("apikey") ||
    lower.includes("password") ||
    lower.includes("credential") ||
    lower.includes("private_key") ||
    lower.includes("auth")
  );
}

export function redactSecretString(value: string): string {
  const secretPatterns = [
    /\bsk-[A-Za-z0-9_-]{12,}\b/g,
    /\bAIza[0-9A-Za-z_-]{20,}\b/g,
    /\bghp_[0-9A-Za-z]{20,}\b/g,
    /\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi,
    // userinfo credentials in URLs (user:pass@host)
    /\/\/[^/\s:@]+:[^/\s@]+@/g,
    // secret-like query parameters (?api_key=..., ?token=...)
    /([?&](?:api[_-]?key|access[_-]?token|token|key)=)[^&\s]+/gi,
  ];
  let redacted = value;
  for (const pattern of secretPatterns) {
    redacted = redacted.replace(pattern, (match: string, ...args: unknown[]) => {
      // With a capture group the first extra arg is the captured prefix;
      // without one it is the numeric match offset.
      const prefix = typeof args[0] === "string" ? args[0] : undefined;
      if (prefix !== undefined) return `${prefix}[REDACTED]`;
      if (match.startsWith("//")) return "//[REDACTED]@";
      return "[REDACTED]";
    });
  }
  return redacted;
}

/** Redact secret-like keys and values from an object for safe logging/diagnostics. */
export function redactSecrets(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return redactSecretString(value);
  }
  if (Array.isArray(value)) {
    return value.map((v) => redactSecrets(v));
  }
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (isSecretKey(key)) {
        result[key] = "[REDACTED]";
      } else {
        result[key] = redactSecrets(val);
      }
    }
    return result;
  }
  return value;
}
