const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function loopbackHostname(value: string): boolean {
  try {
    return LOOPBACK_HOSTS.has(new URL(value).hostname);
  } catch {
    return false;
  }
}

/** Rejects DNS-rebinding, cross-site, and form-post requests to the unauthenticated local server. */
export function isTrustedLocalRequest(
  method: string,
  host: string | undefined,
  origin: string | undefined,
  contentType: string | undefined,
): boolean {
  if (!host || !loopbackHostname(`http://${host}`) || (origin && !loopbackHostname(origin))) return false;
  return ["GET", "HEAD", "OPTIONS"].includes(method) || contentType?.split(";", 1)[0].trim().toLowerCase() === "application/json";
}
