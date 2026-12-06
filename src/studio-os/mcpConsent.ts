export function getMcpConsentId(query: string): string | null {
  const values = new URLSearchParams(query).getAll("mcp_consent");
  return values.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(values[0]) ? values[0] : null;
}

export function verifyMcpConsentCallback(raw: string, displayedHost: string): string {
  const url = new URL(raw);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.host !== displayedHost ||
    (url.protocol !== "https:" && !(loopback && url.protocol === "http:"))) {
    throw new Error("Unexpected OAuth callback");
  }
  return url.href;
}
