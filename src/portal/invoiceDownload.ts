/** Recognize only our Studio OS share URLs. Never send a third-party URL or a client-supplied domain to the invoice RPC. */
export function studioInvoiceToken(fileUrl: string, currentOrigin: string): string | null {
  try {
    const url = new URL(fileUrl, currentOrigin);
    const officialOrigin = url.origin === "https://www.thechantingstudio.in" || url.origin === "https://thechantingstudio.in";
    if (!(url.origin === currentOrigin || officialOrigin) || url.username || url.password) return null;
    return /^\/i\/([a-f0-9]{32}|[a-f0-9]{36})\/?$/i.exec(url.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}
