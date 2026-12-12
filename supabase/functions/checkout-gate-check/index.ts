// Public edge function: rate-limits /checkouts opens by client IP.
// Called from the browser BEFORE showing the checkout page. Uses two tables:
//   - checkout_rate_hits: append-only log (ip, ua, slug, created_at).
//   - checkout_ip_bans:   active bans keyed by ip with banned_until.
//
// Response:
//   200 { allowed: true }                              -> permitir
//   200 { allowed: false, reason: "banned"|"rate" }    -> bloquear

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { loadExcludedIps } from "../_shared/teamIps.ts";
import { isCloudflareIp, pickUserAgent } from "../_shared/funnelProxy.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for") || "";
  const first = xff.split(",")[0]?.trim();
  return (
    first ||
    req.headers.get("cf-connecting-ip") ||
    req.headers.get("x-real-ip") ||
    "unknown"
  );
}

// Detecta el origen del visitante (Instagram, Facebook, WhatsApp, TikTok,
// Google, correo, directo…) combinando el UA (apps in-app) y el referer.
function detectSource(ua: string, referer: string | null): string {
  const u = (ua || "").toLowerCase();
  if (u.includes("instagram")) return "instagram";
  if (u.includes("fbav") || u.includes("fban") || u.includes("facebook")) return "facebook";
  if (u.includes("tiktok") || u.includes("bytedance")) return "tiktok";
  if (u.includes("whatsapp") || u.includes("wa/")) return "whatsapp";
  if (u.includes("telegram")) return "telegram";
  if (u.includes("threads")) return "threads";
  if (u.includes("line/")) return "line";
  if (u.includes("kakao")) return "kakao";
  if (u.includes("gsa/") || u.includes("googleapp")) return "google-app";

  const r = (referer || "").toLowerCase();
  if (!r) return "direct";
  try {
    const h = new URL(r).hostname.replace(/^www\./, "");
    if (h.includes("instagram") || h.includes("l.instagram")) return "instagram";
    if (h.includes("facebook") || h.includes("fb.com") || h.includes("l.facebook") || h.includes("m.facebook")) return "facebook";
    if (h.includes("tiktok")) return "tiktok";
    if (h.includes("whatsapp") || h.includes("wa.me")) return "whatsapp";
    if (h.includes("t.me") || h.includes("telegram")) return "telegram";
    if (h.includes("youtube") || h.includes("youtu.be")) return "youtube";
    if (h.includes("google")) return "google";
    if (h.includes("bing")) return "bing";
    if (h.includes("duckduckgo")) return "duckduckgo";
    if (h.includes("yandex")) return "yandex";
    if (h.includes("mail.") || h.includes("gmail") || h.includes("outlook") || h.includes("yahoo")) return "email";
    if (h.includes("ilinguerelax")) return "internal";
    return h;
  } catch {
    return "direct";
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    const body = (await req.json().catch(() => ({}))) as {
      slug?: string;
      referer?: string;
      country?: string;
      email?: string;
      internal?: boolean;
      campaign?: string | null;
      ad?: string | null;
      ua?: string;
      cid?: string;
    };
    const slug = (body.slug || "").toString().slice(0, 120) || null;
    // Detrás del proxy de Lovable Cloud (Cloudflare) todos los visitantes llegan con la MISMA IP y sin user-agent:
    // se usa el identificador del navegador (`cid`) como «IP» (no mezcla visitas ni se descartan como repetidas) y
    // el user-agent que manda el navegador.
    const rawIp = clientIp(req);
    const viaProxyIp = isCloudflareIp(rawIp);
    const cid = (body.cid || "").toString().replace(/[^A-Za-z0-9._-]/g, "").slice(0, 60);
    const ip = viaProxyIp ? `cf:${cid || "anon"}` : rawIp;
    const ua = pickUserAgent(req.headers.get("user-agent"), body.ua).ua.slice(0, 300);
    // Preferimos el referer que envía el cliente (document.referrer) porque
    // el header HTTP suele venir de nuestro propio dominio. Fallback al header.
    const referer = ((body.referer || req.headers.get("referer") || "") + "").slice(0, 500) || null;
    const source = detectSource(ua, referer);
    // País: cabecera del edge (Cloudflare/Supabase) o el país detectado por IP
    // en el cliente (ipapi.co) como respaldo.
    const headerCountry = viaProxyIp ? "" :
      req.headers.get("cf-ipcountry") ||
      req.headers.get("x-country") ||
      req.headers.get("x-vercel-ip-country") ||
      "";
    const country =
      (headerCountry || body.country || "").toString().trim().toUpperCase().slice(0, 2) || null;
    const campaign = (body.campaign || "").toString().trim().slice(0, 150) || null;
    const ad = (body.ad || "").toString().trim().slice(0, 150) || null;
    const rawEmail = (body.email || "").toString().trim().toLowerCase().slice(0, 200);
    const email = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rawEmail) ? rawEmail : null;

    // Navegador marcado como del equipo (?notrack=1): no se registra en el análisis del checkout.
    if (body.internal === true) return json({ allowed: true, skipped: "internal" });

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false } },
    );

    // IPs del equipo (se registran al usar el panel admin): no se guardan en el análisis.
    if ((await loadExcludedIps(admin)).has(ip)) return json({ allowed: true, skipped: "team_ip" });

    // Si el comprador ya escribió su correo, enriquecemos el último acceso de
    // esa IP en vez de crear otro hit (evita inflar el contador).
    if (email) {
      const since = new Date(Date.now() - 6 * 3600 * 1000).toISOString();
      const { data: last } = await admin
        .from("checkout_rate_hits")
        .select("id")
        .eq("ip", ip)
        // Only fill a visit that has no email yet; never overwrite someone else's.
        .is("email", null)
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(1);
      const lastId = (last as { id: string }[] | null)?.[0]?.id;
      if (lastId) {
        await admin
          .from("checkout_rate_hits")
          .update({ email, ...(country ? { country } : {}), ...(slug ? { slug } : {}) })
          .eq("id", lastId)
          .is("email", null);
        return json({ allowed: true, updated: true });
      }
    }

    // Recargas o doble carga de la página: si esta IP ya abrió este mismo checkout hace menos de 2 minutos, no se duplica.
    const { data: recentSame } = await admin
      .from("checkout_rate_hits")
      .select("id")
      .eq("ip", ip)
      .eq("slug", slug ?? "")
      .gte("created_at", new Date(Date.now() - 120_000).toISOString())
      .limit(1);
    if (slug && (recentSame as unknown[] | null)?.length) return json({ allowed: true, deduped: true });

    // Registrar el acceso para analítica y detección de abuso. Este endpoint
    // nunca bloquea compras: una IP puede ser compartida por una oficina,
    // operadora móvil, VPN o por la vista previa del administrador.
    await admin.from("checkout_rate_hits").insert({ ip, ua, slug, referer, source, country, email, campaign, ad });
    return json({ allowed: true });
  } catch (err) {
    console.error("checkout-gate-check error", err);
    // Fail-open: si el gate server-side falla, no rompemos ventas legítimas.
    return json({ allowed: true, error: (err as Error).message });
  }
});
