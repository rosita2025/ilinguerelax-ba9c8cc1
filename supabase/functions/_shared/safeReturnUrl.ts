// Payment return/cancel links may only point back to this store's own sites,
// so a checkout can never send a buyer to a look-alike page after paying.
const FALLBACK_ORIGIN = "https://ilinguerelax.com";
const EXACT_HOSTS = new Set(["ilinguerelax.com", "www.ilinguerelax.com", "ilinguerelax.lovable.app", "localhost", "127.0.0.1"]);
const HOST_SUFFIXES = [".lovable.app", ".lovableproject.com", ".lovable.dev"];

export function isAllowedReturnUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return false;
    return EXACT_HOSTS.has(u.hostname) || HOST_SUFFIXES.some((s) => u.hostname.endsWith(s));
  } catch {
    return false;
  }
}

/** Origin of the calling page when it is one of our sites; otherwise the store's domain. */
export function safeRequestOrigin(req: Request): string {
  const candidates = [req.headers.get("origin"), req.headers.get("referer")];
  for (const c of candidates) {
    if (c && isAllowedReturnUrl(c)) return new URL(c).origin;
  }
  return FALLBACK_ORIGIN;
}
