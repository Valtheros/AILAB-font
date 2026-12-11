import { getIPFromHeader } from "@better-auth/core/utils/ip";

export function parseTrustedProxies(raw = process.env.TRUSTED_PROXY_IPS): string[] {
  return (raw ?? "").split(/[\s,]+/).filter(Boolean);
}

/**
 * Resolves a rate-limit key from X-Forwarded-For using Better Auth's
 * right-to-left TRUSTED_PROXY_IPS boundary. Returns null when no forwarding
 * header is present so unrelated headerless requests do not share one bucket,
 * and returns a dedicated marker when a non-empty forwarding header fails validation.
 */
export function getRateLimitClientIpKey(
  request: { headers: { get(name: string): string | null } },
  trustedProxies = parseTrustedProxies(),
): string | null {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (!forwardedFor || !forwardedFor.trim()) {
    return null;
  }

  return getIPFromHeader(forwardedFor, { trustedProxies }) ?? "untrusted-forwarded-ip";
}
