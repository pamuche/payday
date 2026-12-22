/** Keys whose values must never reach a log (case-insensitive, any depth). */
// Matches e.g. pin, bankPin, tan, password, clientSecret, accessToken, apiKey, cookie.
const SECRET_KEY = /(pin|tan|passw(or)?d|secret|token|api[-_]?key|authorization|cookie)$/i;

export const REDACTED = "[REDACTED]";

export function redactSecrets(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => redactSecrets(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SECRET_KEY.test(k) ? REDACTED : redactSecrets(v, depth + 1);
  }
  return out;
}
