// Admin edge function: gestión de bans e historial del checkout gate.
// Acciones:
//   - list_bans:  bans activos + próximos a expirar
//   - list_hits:  últimos N hits (con filtros opcionales por ip)
//   - unban:      elimina un ban por ip
//   - stats:      totales por ip en las últimas 24 h

import { assertAdminCsrf } from "../_shared/adminCsrf.ts";
import { registerTeamIp, loadExcludedIps } from "../_shared/teamIps.ts";
import { getPurchasedEmails, getClientSidePurchaseEmails, markCartsConverted } from "../_shared/purchasedEmails.ts";
import { listOxxoPending, recordOxxoPendingEvents } from "../_shared/oxxoPending.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-admin-csrf, x-admin-2fa, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const guard = await assertAdminCsrf(req);
  if (guard) return guard;

  const json = (b: unknown, status = 200) =>
    new Response(JSON.stringify(b), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      ip?: string;
      limit?: number;
      range?: string;
      tz_offset?: number;
      only_real?: boolean;
    };
    const action = body.action || "list_bans";
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false } },
    );

    // Quien usa este panel es del equipo: su IP se guarda para no contarla como visita.
    void registerTeamIp(admin, req);

    if (action === "list_bans") {
      const { data, error } = await admin
        .from("checkout_ip_bans")
        .select("*")
        .order("banned_until", { ascending: false })
        .limit(200);
      if (error) throw error;
      return json({ bans: data || [] });
    }

    if (action === "list_hits") {
      let q = admin
        .from("checkout_rate_hits")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(Math.min(body.limit || 100, 500));
      if (body.ip) q = q.eq("ip", body.ip);
      const { data, error } = await q;
      if (error) throw error;
      return json({ hits: data || [] });
    }

    if (action === "purge_team") {
      // Limpia lo ya guardado de las IPs del equipo: borra sus aperturas de checkout y marca como "no real"
      // sus eventos de funnels / visitas en vivo (así dejan de contarse).
      const ips = [...(await loadExcludedIps(admin))];
      if (!ips.length) return json({ ok: true, checkout_deleted: 0, funnel_marked: 0, ips: 0 });
      let checkoutDeleted = 0;
      let funnelMarked = 0;
      for (let i = 0; i < ips.length; i += 50) {
        const chunk = ips.slice(i, i + 50);
        const { count: c1 } = await admin.from("checkout_rate_hits").delete({ count: "exact" }).in("ip", chunk);
        checkoutDeleted += c1 ?? 0;
        const { count: c2 } = await admin
          .from("funnel_events")
          .update({ is_bot: true, bot_reason: "team_ip" }, { count: "exact" })
          .in("ip", chunk)
          .eq("is_bot", false);
        funnelMarked += c2 ?? 0;
      }
      return json({ ok: true, checkout_deleted: checkoutDeleted, funnel_marked: funnelMarked, ips: ips.length });
    }

    if (action === "delete_visitor") {
      // Borra de la lista las visitas de una IP en el rango pedido (pruebas propias, duplicados…).
      const ip = String(body.ip ?? "").trim();
      if (!ip) return json({ error: "missing ip" }, 400);
      const range = String(body.range ?? "24h");
      const tz = Number.isFinite(Number(body.tz_offset)) ? Math.max(-840, Math.min(840, Number(body.tz_offset))) : 0;
      const nowMs = Date.now();
      const startOfTodayMs = Math.floor((nowMs - tz * 60_000) / 86_400_000) * 86_400_000 + tz * 60_000;
      let sinceMs = nowMs - 24 * 3600 * 1000;
      let untilMs = nowMs + 60_000;
      if (range === "today") sinceMs = startOfTodayMs;
      else if (range === "yesterday") { sinceMs = startOfTodayMs - 86_400_000; untilMs = startOfTodayMs; }
      const { error, count } = await admin
        .from("checkout_rate_hits")
        .delete({ count: "exact" })
        .eq("ip", ip)
        .gte("created_at", new Date(sinceMs).toISOString())
        .lt("created_at", new Date(untilMs).toISOString());
      if (error) throw error;
      return json({ ok: true, deleted: count ?? 0 });
    }

    if (action === "mark_purchased") {
      // Marca a mano que una persona YA COMPRÓ (por ejemplo por Hotmart cuando su aviso no llegó): deja un pedido pagado en
      // `order_events`, que es lo que usan este panel, /admin/purchases-status y los recordatorios para saber que ya compró.
      const email = String(body.email ?? "").trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "invalid email" }, 400);
      const tx = String(body.transaction ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 24);
      const orderNumber = tx ? `ILR-HM-${tx}` : `ILR-HM-M${Date.now().toString(36).toUpperCase()}`;
      const { data: already } = await admin.from("order_events").select("id").eq("order_number", orderNumber).eq("event", "payment_paid").limit(1);
      if (already && already.length) return json({ ok: true, already: true, order_number: orderNumber });
      const amount = Number(body.amount);
      const currency = /^[A-Za-z]{3}$/.test(String(body.currency ?? "")) ? String(body.currency).toUpperCase() : null;
      const { error } = await admin.from("order_events").insert({
        order_number: orderNumber,
        customer_email: email,
        provider: "hotmart",
        event: "payment_paid",
        status: "PAID",
        method: "Hotmart",
        reference: tx || orderNumber,
        detail: "Marcada como compra a mano desde Checkout · anti-abuso (el aviso de Hotmart no llegó).",
        amount: Number.isFinite(amount) && amount > 0 ? amount : null,
        currency: Number.isFinite(amount) && amount > 0 ? currency : null,
        metadata: { manual: true, source: "admin_checkout_abuse" },
      });
      if (error) throw error;
      return json({ ok: true, order_number: orderNumber });
    }

    if (action === "unban") {
      if (!body.ip) return json({ error: "missing ip" }, 400);
      const { error } = await admin.from("checkout_ip_bans").delete().eq("ip", body.ip);
      if (error) throw error;
      return json({ ok: true });
    }

    if (action === "stats") {
      // Rango: "today" (desde las 00:00 de hoy), "yesterday" (el día completo de ayer) o "24h" (por defecto).
      // El día se corta con la hora local del administrador (tz_offset = minutos, como Date.getTimezoneOffset()).
      const range = String(body.range ?? "24h");
      const tzOffsetMin = Number.isFinite(Number(body.tz_offset)) ? Math.max(-840, Math.min(840, Number(body.tz_offset))) : 0;
      const nowMs = Date.now();
      const localNow = nowMs - tzOffsetMin * 60_000;
      const startOfTodayMs = Math.floor(localNow / 86_400_000) * 86_400_000 + tzOffsetMin * 60_000;
      let sinceMs = nowMs - 24 * 3600 * 1000;
      let untilMs = nowMs + 60_000;
      if (range === "today") sinceMs = startOfTodayMs;
      else if (range === "yesterday") { sinceMs = startOfTodayMs - 86_400_000; untilMs = startOfTodayMs; }
      const since = new Date(sinceMs).toISOString();
      const until = new Date(untilMs).toISOString();
      const { data: rawData, error } = await admin
        .from("checkout_rate_hits")
        .select("ip, slug, created_at, source, referer, ua, country, email, city, campaign, ad")
        .gte("created_at", since)
        .lt("created_at", until)
        .limit(5000);
      if (error) throw error;
      // Solo tráfico real (anuncios de Meta/TikTok, redes sociales y orgánico): se ocultan las visitas
      // "directas" sin origen y las que vienen de nuestro propio sitio (pruebas del equipo).
      const onlyReal = body.only_real !== false;
      const isRealSource = (src: string | null) => !!src && src !== "direct" && src !== "internal";
      // Las IPs del equipo (cualquier navegador o país desde el que se haya entrado al panel) nunca cuentan.
      const teamIps = await loadExcludedIps(admin);
      const notTeam = (rawData || []).filter((r) => !teamIps.has(String((r as { ip: string }).ip)));
      const data = onlyReal ? notTeam.filter((r) => isRealSource((r as { source: string | null }).source)) : notTeam;
      const hiddenVisits = (rawData || []).length - data.length;

      // Resolvemos el país/ciudad real de las IPs que aún no lo tienen
      // (visitas antiguas o cabeceras sin geo). Guardamos el resultado para
      // no volver a consultar la misma IP.
      const unknown = [
        ...new Set(
          (data || [])
            .filter((r) => !(r as { country: string | null }).country)
            .map((r) => (r as { ip: string }).ip)
            .filter((ip) => ip && ip !== "unknown" && !ip.startsWith("127.") && !ip.startsWith("192.168.") && !ip.startsWith("10.")),
        ),
      ].slice(0, 250);

      const resolved = new Map<string, { country: string; city: string | null }>();
      if (unknown.length) {
        await Promise.all(
          unknown.map(async (ip) => {
            try {
              const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`);
              if (!res.ok) return;
              const geo = (await res.json()) as {
                success?: boolean;
                country_code?: string;
                city?: string;
              };
              if (!geo?.success || !geo.country_code) return;
              const country = geo.country_code.toUpperCase().slice(0, 2);
              const city = (geo.city || "").slice(0, 80) || null;
              resolved.set(ip, { country, city });
              await admin
                .from("checkout_rate_hits")
                .update({ country, city, geo_checked_at: new Date().toISOString() })
                .eq("ip", ip)
                .is("country", null);
            } catch (_e) {
              // Si el servicio de geo falla, seguimos mostrando el resto.
            }
          }),
        );
      }

      type Agg = { ip: string; count: number; raw: number; first: string; last: string; slugs: Set<string>; sources: Set<string>; referers: Set<string>; campaigns: Set<string>; ua: string | null; country: string | null; city: string | null; email: string | null };
      const byIp = new Map<string, Agg>();
      const bySource = new Map<string, number>();
      const byCountry = new Map<string, number>();
      // Una "apertura" = una vez que la persona abrió el checkout. Si la misma IP abre el mismo checkout otra vez
      // en menos de 2 minutos (recarga, doble carga de la página) se cuenta como una sola.
      const sortedHits = [...(data || [])].sort((x, y) => String((x as { created_at: string }).created_at).localeCompare(String((y as { created_at: string }).created_at)));
      const lastOpenAt = new Map<string, number>();
      let totalOpens = 0;
      // Resumen por campaña + producto (slug del checkout): aperturas y personas distintas.
      const pairAgg = new Map<string, { campaign: string | null; slug: string | null; opens: number; ips: Set<string> }>();
      for (const row of sortedHits) {
        const r = row as { ip: string; slug: string | null; created_at: string; source: string | null; referer: string | null; ua: string | null; country: string | null; city: string | null; email: string | null; campaign?: string | null; ad?: string | null };
        const openKey = `${r.ip}|${r.slug ?? ""}`;
        const ts = new Date(r.created_at).getTime();
        const isRepeat = ts - (lastOpenAt.get(openKey) ?? -Infinity) < 120_000;
        lastOpenAt.set(openKey, ts);
        const pairKey = `${r.campaign || ""}|${r.slug || ""}`;
        const pair = pairAgg.get(pairKey) || { campaign: r.campaign || null, slug: r.slug || null, opens: 0, ips: new Set<string>() };
        if (!isRepeat) pair.opens += 1;
        pair.ips.add(r.ip);
        pairAgg.set(pairKey, pair);
        const geo = resolved.get(r.ip);
        if (geo) {
          r.country = r.country || geo.country;
          r.city = r.city || geo.city;
        }
        const cur = byIp.get(r.ip) || { ip: r.ip, count: 0, raw: 0, first: r.created_at, last: r.created_at, slugs: new Set(), sources: new Set(), referers: new Set(), campaigns: new Set(), ua: r.ua, country: r.country, city: r.city, email: r.email };

        cur.raw += 1;
        if (!isRepeat) { cur.count += 1; totalOpens += 1; }
        if (r.created_at > cur.last) cur.last = r.created_at;
        if (r.created_at < cur.first) cur.first = r.created_at;
        if (r.slug) cur.slugs.add(r.slug);
        if (r.source) cur.sources.add(r.source);
        if (r.referer) cur.referers.add(r.referer);
        if (r.campaign || r.ad) cur.campaigns.add([r.campaign, r.ad].filter(Boolean).join(" · "));
        if (!cur.ua && r.ua) cur.ua = r.ua;
        if (!cur.country && r.country) cur.country = r.country;
        if (!cur.city && r.city) cur.city = r.city;
        if (!cur.email && r.email) cur.email = r.email;
        byIp.set(r.ip, cur);
        if (isRepeat) continue;
        const src = r.source || "direct";
        bySource.set(src, (bySource.get(src) || 0) + 1);
        const c = (r.country || "").toUpperCase();
        if (c) byCountry.set(c, (byCountry.get(c) || 0) + 1);
      }

      // Backfill de correo: si en las últimas 24 h la IP no dejó correo pero esa
      // misma IP sí lo escribió antes (visita previa), lo recuperamos para saber
      // quién es. No inventa datos: solo reutiliza correos reales de esa IP.
      const ipsSinEmail = [...byIp.values()].filter((x) => !x.email).map((x) => x.ip).slice(0, 200);
      if (ipsSinEmail.length) {
        const { data: prev } = await admin
          .from("checkout_rate_hits")
          .select("ip, email, created_at")
          .in("ip", ipsSinEmail)
          .not("email", "is", null)
          .order("created_at", { ascending: false })
          .limit(500);
        for (const p of (prev || []) as { ip: string; email: string }[]) {
          const agg = byIp.get(p.ip);
          if (agg && !agg.email) agg.email = p.email;
        }
      }


      // Cruce REAL con compras (entregas digitales, pagos aprobados, Shopify,
      // pagos manuales verificados y carritos ya convertidos). Antes se leía
      // solo la tabla legacy `abandoned_carts`, por lo que clientes que SÍ
      // compraron aparecían como "abandonó el carrito" (y recibían correos de
      // recuperación → los marcaban como spam).
      const emails = [...new Set([...byIp.values()].map((x) => (x.email || "").toLowerCase()).filter(Boolean))];
      const purchased = await getPurchasedEmails(admin, emails);
      // Señal informativa (NO fuente de verdad): navegador disparó "Purchase"
      // en funnel_events. Sirve para detectar falsos positivos — evento de
      // compra del navegador sin orden confirmada en la pasarela.
      const clientSidePurchase = await getClientSidePurchaseEmails(admin, emails);
      // Auto-corrección: si compró, su carrito abierto queda como convertido
      // para que ninguna secuencia de abandono le vuelva a escribir.
      if (purchased.size) void markCartsConverted(admin, [...purchased]);

      const openCarts = new Map<string, number>();
      // Datos del carrito abierto (nombre, teléfono, cuándo empezó y última actividad) para el seguimiento por WhatsApp.
      const cartInfo = new Map<string, { name: string; phone: string; started: string | null; last_activity: string | null; recover_url: string | null }>();
      if (emails.length) {
        const { data: carts } = await admin
          .from("persistent_carts")
          .select("email, converted, buyer, created_at, last_activity, cart_token")
          .in("email", emails)
          .eq("converted", false);
        for (const c of (carts || []) as { email: string; buyer: { name?: string; phone?: string } | null; created_at: string | null; last_activity: string | null; cart_token: string | null }[]) {
          const k = (c.email || "").toLowerCase();
          openCarts.set(k, 0);
          cartInfo.set(k, {
            name: String(c.buyer?.name || "").slice(0, 120),
            phone: String(c.buyer?.phone || "").slice(0, 40),
            started: c.created_at,
            last_activity: c.last_activity,
            recover_url: c.cart_token ? `https://ilinguerelax.com/recuperar-carrito?t=${encodeURIComponent(c.cart_token)}` : null,
          });
        }
        const { data: sends } = await admin
          .from("cart_reminder_sends")
          .select("email")
          .in("email", emails);
        for (const s of (sends || []) as { email: string }[]) {
          const k = (s.email || "").toLowerCase();
          if (openCarts.has(k)) openCarts.set(k, (openCarts.get(k) || 0) + 1);
        }
      }

      // Último método de pago que el cliente pulsó (se guarda al elegirlo: Stripe, PayPal, Hotmart, Binance, Yape, dLocal…)
      // y proveedores con los que llegó a crear un pedido.
      const methodByEmail = new Map<string, string>();
      const providersByEmail = new Map<string, Set<string>>();
      if (emails.length) {
        const { data: contacts } = await admin
          .from("email_contacts")
          .select("email, metadata, updated_at")
          .in("email", emails)
          .eq("source", "abandoned_cart");
        for (const c of (contacts || []) as { email: string; metadata: { payment_method?: string } | null }[]) {
          const m = String(c.metadata?.payment_method ?? "").trim().toLowerCase();
          if (m) methodByEmail.set((c.email || "").toLowerCase(), m);
        }
        const { data: evs } = await admin
          .from("order_events")
          .select("customer_email, provider")
          .in("customer_email", emails)
          .gte("created_at", since)
          .limit(2000);
        for (const e of (evs || []) as { customer_email: string | null; provider: string | null }[]) {
          const k = (e.customer_email || "").toLowerCase();
          if (!k || !e.provider) continue;
          if (!providersByEmail.has(k)) providersByEmail.set(k, new Set());
          providersByEmail.get(k)!.add(String(e.provider).toLowerCase());
        }
      }

      // Clics en WhatsApp y popups (eventos "CheckoutAction" guardados por IP): para saber, sobre todo de quien
      // no llenó datos, qué hizo en lugar de pagar.
      const actionsByIp = new Map<string, Record<string, number>>();
      const allIps = [...byIp.keys()].filter((ip) => ip && ip !== "unknown");
      for (let i = 0; i < allIps.length; i += 100) {
        const { data: acts } = await admin
          .from("funnel_events")
          .select("ip, provider")
          .eq("event_name", "CheckoutAction")
          .eq("is_bot", false)
          .in("ip", allIps.slice(i, i + 100))
          .gte("created_at", since)
          .lt("created_at", until)
          .limit(2000);
        for (const a of (acts || []) as { ip: string; provider: string | null }[]) {
          const key = String(a.provider ?? "").split(":")[0];
          if (!key) continue;
          const cur = actionsByIp.get(a.ip) ?? {};
          cur[key] = (cur[key] ?? 0) + 1;
          actionsByIp.set(a.ip, cur);
        }
      }

      // Con qué pasarela PAGÓ quien compró (último pago confirmado, sin límite de fecha).
      const paidByEmail = new Map<string, { provider: string; method: string }>();
      if (purchased.size) {
        const buyers = [...purchased];
        for (let i = 0; i < buyers.length; i += 50) {
          const chunk = buyers.slice(i, i + 50);
          const orFilter = chunk.map((e) => `customer_email.ilike.${e.replace(/[%_]/g, (c) => `\\${c}`)}`).join(",");
          const { data: paidRows } = await admin
            .from("order_events")
            .select("customer_email, provider, method, status, event, created_at")
            .or(orFilter)
            .order("created_at", { ascending: false })
            .limit(1000);
          for (const r of (paidRows || []) as { customer_email: string | null; provider: string | null; method: string | null; status: string | null; event: string | null }[]) {
            const st = String(r.status ?? "").toLowerCase();
            const ev = String(r.event ?? "").toLowerCase();
            const isPaid = ["paid", "approved", "completed", "succeeded"].includes(st) || ev.includes("paid") || ev.includes("approved");
            const k = String(r.customer_email ?? "").toLowerCase();
            if (!isPaid || !k || paidByEmail.has(k)) continue;
            paidByEmail.set(k, { provider: String(r.provider ?? "").toLowerCase(), method: String(r.method ?? "").toLowerCase() });
          }
        }
      }

      const top = [...byIp.values()]
        .map((x) => {
          const key = (x.email || "").toLowerCase();
          const status: "purchased" | "abandoned" | "browsing" | "anonymous" = !key
            ? "anonymous"
            : purchased.has(key)
              ? "purchased"
              : openCarts.has(key)
                ? "abandoned"
                : "browsing";

          return {
            ip: x.ip,
            count: x.count,
            raw_count: x.raw,
            first: x.first,
            last: x.last,
            // Tiempo entre la primera y la última vez que abrió el checkout (24 h).
            duration_sec: Math.max(0, Math.round((new Date(x.last).getTime() - new Date(x.first).getTime()) / 1000)),
            cart: cartInfo.get(key) ?? null,
            payment_method: methodByEmail.get(key) ?? null,
            actions: actionsByIp.get(x.ip) ?? {},
            paid_by: status === "purchased" ? (paidByEmail.get(key) ?? null) : null,
            providers: [...(providersByEmail.get(key) ?? [])],
            slugs: [...x.slugs].slice(0, 5),
            sources: [...x.sources],
            referers: [...x.referers].slice(0, 3),
            campaigns: [...x.campaigns].slice(0, 3),
            ua: x.ua,
            country: x.country,
            city: x.city,
            email: x.email,
            status,
            // true = el navegador reportó "Purchase" pero NO hay orden
            // confirmada en la pasarela → posible pago fallido / falso positivo.
            client_purchase_event: !!key && clientSidePurchase.has(key) && status !== "purchased",
            reminders: openCarts.get(key) ?? 0,
          };
        })
        .sort((a, b) => b.count - a.count)
        .slice(0, 100);
      // Quien dejó su correo en el checkout de CUALQUIER producto debe salir en la lista, aunque su visita esté oculta o no registrada.
      // Se completan tres fuentes: (A) visitas con correo que «Solo tráfico real» ocultó (origen «directo»), (B) carritos guardados
      // y (C) contactos de «carrito abandonado» del rango. Las IPs del equipo siguen excluidas.
      try {
        const known = new Set(top.map((r) => (r.email || "").toLowerCase()).filter(Boolean));
        type Extra = { email: string; ip: string; first: string; last: string; country: string | null; city: string | null; ua: string | null; slugs: Set<string>; sources: Set<string>; cart: typeof top[number]["cart"]; converted: boolean };
        const extras = new Map<string, Extra>();
        const touch = (email: string, ip: string, at: string, patch: Partial<Extra> = {}) => {
          const em = email.trim().toLowerCase();
          if (!em || known.has(em)) return;
          const cur = extras.get(em) ?? { email: em, ip, first: at, last: at, country: null, city: null, ua: null, slugs: new Set<string>(), sources: new Set<string>(), cart: null, converted: false };
          if (at > cur.last) cur.last = at;
          if (at < cur.first) cur.first = at;
          if (ip && !ip.startsWith("carrito:") && !ip.startsWith("compra:") && (cur.ip.startsWith("carrito:") || cur.ip.startsWith("compra:"))) cur.ip = ip;
          cur.country = cur.country || patch.country || null;
          cur.city = cur.city || patch.city || null;
          cur.ua = cur.ua || patch.ua || null;
          for (const sl of patch.slugs ?? []) cur.slugs.add(sl);
          for (const so of patch.sources ?? []) cur.sources.add(so);
          cur.cart = cur.cart ?? patch.cart ?? null;
          cur.converted = cur.converted || !!patch.converted;
          extras.set(em, cur);
        };
        // A) visitas con correo ocultas por el filtro de origen
        for (const r of notTeam as { ip: string; slug: string | null; created_at: string; source: string | null; ua: string | null; country: string | null; city: string | null; email: string | null }[]) {
          if (!r.email) continue;
          touch(r.email, r.ip || `carrito:${r.email}`, r.created_at, { country: r.country, city: r.city, ua: r.ua, slugs: new Set(r.slug ? [r.slug] : []), sources: new Set(r.source ? [r.source] : []) });
        }
        // B) carritos guardados
        const { data: cartRows } = await admin
          .from("persistent_carts")
          .select("*")
          .or(`and(last_activity.gte.${since},last_activity.lt.${until}),and(created_at.gte.${since},created_at.lt.${until})`)
          .limit(500);
        for (const c of (cartRows || []) as Record<string, unknown>[]) {
          const buyer = (c.buyer ?? {}) as { name?: string; phone?: string };
          const items = Array.isArray(c.items) ? (c.items as Record<string, unknown>[]) : [];
          const last = String(c.last_activity ?? c.created_at ?? new Date().toISOString());
          touch(String(c.email ?? ""), `carrito:${String(c.email ?? "").toLowerCase()}`, last, {
            slugs: new Set(items.map((i) => String(i.slug ?? i.id ?? i.sku ?? "")).filter(Boolean)),
            converted: c.converted === true,
            cart: {
              name: String(buyer.name ?? "").slice(0, 120),
              phone: String(buyer.phone ?? "").slice(0, 40),
              started: (c.created_at as string | null) ?? null,
              last_activity: (c.last_activity as string | null) ?? null,
              recover_url: c.cart_token ? `https://ilinguerelax.com/recuperar-carrito?t=${encodeURIComponent(String(c.cart_token))}` : null,
            },
          });
        }
        // C) contactos de carrito abandonado
        const { data: contactRows } = await admin
          .from("email_contacts")
          .select("email, metadata, updated_at")
          .eq("source", "abandoned_cart")
          .gte("updated_at", since)
          .lt("updated_at", until)
          .limit(500);
        for (const c of (contactRows || []) as { email: string; metadata: { payment_method?: string } | null; updated_at: string }[]) {
          touch(c.email, `carrito:${String(c.email).toLowerCase()}`, c.updated_at);
          const m = String(c.metadata?.payment_method ?? "").trim().toLowerCase();
          if (m && !methodByEmail.has(String(c.email).toLowerCase())) methodByEmail.set(String(c.email).toLowerCase(), m);
        }
        // D) COMPRAS confirmadas del rango (pagos aprobados por la pasarela y pagos manuales verificados): quien compró SIEMPRE sale
        // en la lista como «Compró», aunque su visita no se registrara (Pago rápido, Apple Pay, otro dispositivo) o la ocultara el filtro.
        const paidExtra = new Map<string, { provider: string; method: string }>();
        const { data: paidEvs } = await admin
          .from("order_events")
          .select("customer_email, provider, method, status, event, created_at")
          .gte("created_at", since)
          .lt("created_at", until)
          .or("status.in.(paid,approved,completed,succeeded),event.ilike.%paid%,event.ilike.%approved%")
          .limit(1000);
        for (const r of (paidEvs || []) as { customer_email: string | null; provider: string | null; method: string | null; created_at: string }[]) {
          const em = String(r.customer_email ?? "").trim().toLowerCase();
          if (!em) continue;
          touch(em, `compra:${em}`, r.created_at, { converted: true });
          if (!paidExtra.has(em)) paidExtra.set(em, { provider: String(r.provider ?? "").toLowerCase(), method: String(r.method ?? "").toLowerCase() });
        }
        const { data: manualPaid } = await admin
          .from("manual_payments")
          .select("buyer_email, method, status, created_at")
          .eq("status", "verified")
          .gte("created_at", since)
          .lt("created_at", until)
          .limit(500);
        for (const r of (manualPaid || []) as { buyer_email: string | null; method: string | null; created_at: string }[]) {
          const em = String(r.buyer_email ?? "").trim().toLowerCase();
          if (!em) continue;
          touch(em, `compra:${em}`, r.created_at, { converted: true });
          if (!paidExtra.has(em)) paidExtra.set(em, { provider: "manual", method: String(r.method ?? "").toLowerCase() });
        }
        if (extras.size) {
          const boughtExtra = await getPurchasedEmails(admin, [...extras.keys()]);
          for (const x of extras.values()) {
            const hasVisit = !x.ip.startsWith("carrito:") && !x.ip.startsWith("compra:");
            top.push({
              ip: x.ip,
              count: hasVisit ? 1 : 0,
              raw_count: hasVisit ? 1 : 0,
              first: x.first,
              last: x.last,
              duration_sec: Math.max(0, Math.round((new Date(x.last).getTime() - new Date(x.first).getTime()) / 1000)),
              cart: x.cart,
              payment_method: methodByEmail.get(x.email) ?? null,
              actions: {},
              paid_by: paidExtra.get(x.email) ?? null,
              providers: [...(providersByEmail.get(x.email) ?? [])],
              slugs: [...x.slugs].slice(0, 5),
              sources: [...x.sources],
              referers: [],
              campaigns: [],
              ua: x.ua,
              country: x.country,
              city: x.city,
              email: x.email,
              status: boughtExtra.has(x.email) || x.converted ? "purchased" : "abandoned",
              client_purchase_event: false,
              reminders: 0,
            });
          }
        }
      } catch (e) {
        console.error("checkout-abuse: no se pudieron completar visitantes con correo", e);
      }
      // PAGO PENDIENTE (no es abandono): quien ya pulsó pagar con un método que se paga fuera de la página y quedó esperando —
      // OXXO con su código generado, transferencia/efectivo/billetera de dLocal Go o Mercado Pago, y pagos manuales (Yape, SPEI, ACH,
      // Bre-B, transferencias Wise) ya enviados— sale «Pendiente» y no «Abandonó el carrito». La tarjeta NO: si pulsó tarjeta y no pagó,
      // sigue siendo abandono. OXXO sin código generado tampoco tiene pendiente, así que sigue siendo abandono. Ventana de 4 días.
      try {
        const cand = [...new Set(top.filter((r) => r.email && (r.status === "abandoned" || r.status === "browsing")).map((r) => String(r.email).trim().toLowerCase()))];
        const pendingBy = new Map<string, string>(); // correo → clave del método pendiente
        // OXXO: se le pregunta a STRIPE (no solo a lo guardado) quién tiene un código generado esperando pago. Así también salen
        // como pendientes los códigos anteriores al webhook y se deja el `payment_pending` en la base.
        let stripeOxxo = new Map<string, { email: string }>();
        if (top.some((r) => r.email && (r.status === "abandoned" || r.status === "browsing") && /oxxo/.test(String((r as { payment_method?: string | null }).payment_method ?? "").toLowerCase()))) {
          const found = await listOxxoPending(5);
          stripeOxxo = found;
          if (found.size) await recordOxxoPendingEvents(admin, found);
        }
        const sincePending = new Date(Date.now() - 96 * 60 * 60 * 1000).toISOString();
        for (let i = 0; i < cand.length; i += 50) {
          const chunk = cand.slice(i, i + 50);
          const orFilter = chunk.map((e) => `customer_email.ilike.${e.replace(/[%_]/g, (c) => `\\${c}`)}`).join(",");
          const { data: pend } = await admin
            .from("order_events")
            .select("customer_email, method, provider")
            .eq("event", "payment_pending")
            .gte("created_at", sincePending)
            .or(orFilter)
            .limit(1000);
          for (const p of (pend || []) as { customer_email: string | null; method: string | null; provider: string | null }[]) {
            const em = String(p.customer_email ?? "").trim().toLowerCase();
            if (em && !pendingBy.has(em)) pendingBy.set(em, String(p.method || p.provider || "").toLowerCase());
          }
          const orManual = chunk.map((e) => `buyer_email.ilike.${e.replace(/[%_]/g, (c) => `\\${c}`)}`).join(",");
          const { data: man } = await admin
            .from("manual_payments")
            .select("buyer_email, method, status")
            .eq("status", "pending")
            .gte("created_at", sincePending)
            .or(orManual)
            .limit(1000);
          for (const m of (man || []) as { buyer_email: string | null; method: string | null }[]) {
            const em = String(m.buyer_email ?? "").trim().toLowerCase();
            if (em && !pendingBy.has(em)) pendingBy.set(em, String(m.method || "manual").toLowerCase());
          }
        }
        for (const r of top) {
          const em = r.email ? String(r.email).trim().toLowerCase() : "";
          if (em && (pendingBy.has(em) || stripeOxxo.has(em)) && (r.status === "abandoned" || r.status === "browsing")) {
            (r as { status: string }).status = "pending";
            (r as { pending_method?: string }).pending_method = pendingBy.get(em) ?? "oxxo";
          }
        }
      } catch (e) {
        console.error("checkout-abuse: no se pudo marcar el pago pendiente", e);
      }
      const sources = [...bySource.entries()]
        .map(([source, count]) => ({ source, count }))
        .sort((a, b) => b.count - a.count);
      const countries = [...byCountry.entries()]
        .map(([country, count]) => ({ country, count }))
        .sort((a, b) => b.count - a.count);

      // Resumen real de las últimas 24 h (lo más importante para decidir).
      const summary = {
        visits: totalOpens,
        visitors: byIp.size,
        with_email: top.filter((r) => !!r.email).length,
        without_email: top.filter((r) => !r.email).length,
        purchased: top.filter((r) => r.status === "purchased").length,
        abandoned: top.filter((r) => r.status === "abandoned").length,
        countries: countries.length,
        generated_at: new Date().toISOString(),
      };
      // Un correo = una fila. Antes salía una fila por IP, así que la misma
      // persona aparecía varias veces. Se queda la visita más reciente y el
      // estado más fuerte (compró > abandonó > navegó).
      const rank: Record<string, number> = { purchased: 3, pending: 2.5, abandoned: 2, browsing: 1, anonymous: 0 };
      // deno-lint-ignore no-explicit-any
      const leadMap = new Map<string, any>();
      for (const r of top) {
        if (!r.email) continue;
        const k = r.email.trim().toLowerCase();
        const row = { email: r.email, country: r.country, city: r.city, status: r.status, pending_method: (r as { pending_method?: string }).pending_method, first: r.first, last: r.last, duration_sec: r.duration_sec, cart: r.cart, slugs: r.slugs, reminders: r.reminders, client_purchase_event: r.client_purchase_event };
        const prev = leadMap.get(k);
        if (!prev) { leadMap.set(k, row); continue; }
        const best = (rank[row.status] ?? 0) > (rank[prev.status] ?? 0) ? row.status : prev.status;
        const newer = String(row.last) > String(prev.last) ? row : prev;
        leadMap.set(k, { ...newer, status: best, first: String(row.first) < String(prev.first) ? row.first : prev.first, duration_sec: Math.max(row.duration_sec ?? 0, prev.duration_sec ?? 0), cart: row.cart ?? prev.cart, slugs: [...new Set([...(prev.slugs || []), ...(row.slugs || [])])].slice(0, 5) });
      }
      const leads = [...leadMap.values()].sort((a, b) => String(b.last).localeCompare(String(a.last)));
      const durations = top.filter((r) => r.count > 1 && r.duration_sec > 0).map((r) => r.duration_sec);
      (summary as Record<string, unknown>).avg_duration_sec = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0;
      summary.with_email = leads.length;
      summary.purchased = leads.filter((l) => l.status === "purchased").length;
      summary.abandoned = leads.filter((l) => l.status === "abandoned").length;
      // Campaña × producto: cuántos abrieron el checkout, dejaron correo y compraron.
      const by_campaign_product = [...pairAgg.values()]
        .map((p) => {
          let withEmail = 0;
          let bought = 0;
          for (const ip of p.ips) {
            const em = (byIp.get(ip)?.email || "").toLowerCase();
            if (!em) continue;
            withEmail += 1;
            if (purchased.has(em)) bought += 1;
          }
          return { campaign: p.campaign, slug: p.slug, opens: p.opens, visitors: p.ips.size, with_email: withEmail, purchased: bought };
        })
        .sort((a, b) => b.purchased - a.purchased || b.opens - a.opens)
        .slice(0, 60);
      return json({ top, sources, countries, summary, leads, by_campaign_product, total: (data || []).length, range, since, until, only_real: onlyReal, hidden_visits: hiddenVisits });

    }

    return json({ error: "unknown action" }, 400);
  } catch (err) {
    console.error("manage-checkout-abuse error", err);
    return json({ error: (err as Error).message }, 500);
  }
});
