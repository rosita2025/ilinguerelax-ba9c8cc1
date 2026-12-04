import { adminCorsHeaders, assertAdminCsrf } from "../_shared/adminCsrf.ts";
import { sendShippingEmail, normalizeTracking } from "../_shared/shippingEmails.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = adminCorsHeaders;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const csrfBlock = await assertAdminCsrf(req);
  if (csrfBlock) return csrfBlock;

  try {
    const { adminKey, action, orderId, trackingNumber, shippingProvider, source, shippingProofUrl, notifyCustomer } = await req.json().catch(() => ({}));
    const expected = Deno.env.get("ADMIN_REVIEW_KEY");
    if (!expected || adminKey !== expected) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    /** Busca el nombre real del cliente en las tablas del pedido. */
    const resolveCustomerName = async (orderNumber: string): Promise<string | null> => {
      const pick = (v: unknown) => {
        const s = String(v ?? "").trim();
        return s && s.toLowerCase() !== "cliente" ? s : null;
      };
      const { data: ship } = await admin
        .from("physical_shipments").select("customer_name").eq("order_number", orderNumber).maybeSingle();
      if (pick(ship?.customer_name)) return pick(ship?.customer_name);

      const { data: manual } = await admin
        .from("manual_payments").select("buyer_name").eq("order_number", orderNumber).maybeSingle();
      if (pick(manual?.buyer_name)) return pick(manual?.buyer_name);

      const { data: digital } = await admin
        .from("digital_email_sends").select("customer_name").eq("order_id", orderNumber)
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (pick(digital?.customer_name)) return pick(digital?.customer_name);

      const { data: events } = await admin
        .from("order_events").select("metadata").eq("order_number", orderNumber)
        .order("created_at", { ascending: false }).limit(20);
      for (const ev of events ?? []) {
        const m = (ev as { metadata?: Record<string, unknown> }).metadata ?? {};
        const candidate = m.customer_name ?? m.name ?? m.buyer_name
          ?? (m.buyer as Record<string, unknown> | undefined)?.name
          ?? (m.shipping as Record<string, unknown> | undefined)?.name;
        if (pick(candidate)) return pick(candidate);
      }
      return null;
    };

    // Acción: Actualizar tracking
    if (action === "update_tracking" && orderId) {
      if (!trackingNumber && !shippingProvider && !shippingProofUrl) {
        throw new Error("Tracking number, provider, or proof URL is required");
      }

      // Validación en servidor: el número no puede ser una URL genérica.
      let trackingCode: string | null = null;
      let trackingLink: string | null = null;
      if (trackingNumber) {
        const norm = normalizeTracking(trackingNumber);
        if (norm.error || !norm.code) {
          return new Response(JSON.stringify({ ok: false, error: norm.error ?? "Número de seguimiento inválido." }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        if (!String(shippingProvider ?? "").trim()) {
          return new Response(JSON.stringify({ ok: false, error: "Selecciona el transportista antes de guardar el seguimiento." }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        trackingCode = norm.code;
        trackingLink = norm.url;
      }

      const table = source === "manual" ? "manual_payments" :
                    source === "shopify" ? "shopify_sales" :
                    source === "gateway" ? "physical_shipments" : null;

      if (!table) throw new Error("Source table not supported for tracking updates");

      const idField = table === "shopify_sales" ? "id" : "order_number";

      // Guardamos el tracking anterior para distinguir "enviado" de "actualizado".
      const { data: prevRow } = await admin
        .from(table)
        .select("tracking_number")
        .eq(idField, orderId)
        .maybeSingle();
      const prevTracking = String((prevRow as { tracking_number?: string | null } | null)?.tracking_number ?? "").trim();

      const patch: Record<string, unknown> = {
        tracking_number: trackingCode,
        shipping_provider: shippingProvider || null,
        shipping_proof_url: shippingProofUrl || null,
      };

      if (table === "physical_shipments") {
        // Los pedidos pagados por pasarela pueden no tener aún fila de envío
        // (pagos anteriores a esta función): la creamos al guardar el tracking.
        patch.status = trackingCode ? "shipped" : "pending";
        const { data: existingShipment } = await admin
          .from("physical_shipments")
          .select("order_number")
          .eq("order_number", orderId)
          .maybeSingle();
        if (!existingShipment) {
          const { data: ev } = await admin
            .from("order_events")
            .select("customer_email,provider")
            .eq("order_number", orderId)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          patch.order_number = orderId;
          patch.email = ev?.customer_email ?? null;
          patch.provider = ev?.provider ?? "gateway";
          const { error: insError } = await admin.from("physical_shipments").insert(patch);
          if (insError) throw insError;
        } else {
          const { error: updError } = await admin
            .from("physical_shipments")
            .update(patch)
            .eq("order_number", orderId);
          if (updError) throw updError;
        }
      } else {
        const { error: updateError } = await admin
          .from(table)
          .update(patch)
          .eq(idField, orderId);

        if (updateError) throw updateError;
      }


      // Log event with more metadata
      await admin.from("order_events").insert({
        order_number: String(orderId),
        event: "tracking_updated",
        status: trackingCode ? "shipped" : "pending",
        provider: source === "gateway" ? "gateway" : source,
        reference: trackingCode || null,
        detail: [shippingProvider, trackingCode].filter(Boolean).join(" · ").slice(0, 500) || null,
        metadata: {
          trackingNumber: trackingCode,
          trackingUrl: trackingLink,
          shippingProvider,
          shippingProofUrl,
          source,
          updated_at: new Date().toISOString(),
        },
      });

      // Notificación al cliente: envío nuevo o tracking actualizado.
      let emailResult: Record<string, unknown> = { sent: false, skipped: "no_tracking" };
      if (trackingCode && notifyCustomer !== false) {
        try {
          const selectCols = table === "manual_payments"
            ? "buyer_email, buyer_name"
            : table === "shopify_sales"
              ? "customer_email, customer_name"
              : "email, customer_name";
          const { data: orderData } = (await admin
            .from(table)
            .select(selectCols)
            .eq(idField, orderId)
            .maybeSingle()) as { data: any };

          const email = orderData?.buyer_email || orderData?.customer_email || orderData?.email;
          const name = await resolveCustomerName(String(orderId));

          if (email) {
            emailResult = <any>await sendShippingEmail(admin, {
              kind: prevTracking && prevTracking !== trackingCode
                ? "tracking_updated"
                : "tracking_new",
              orderNumber: String(orderId),
              email: String(email),
              name,
              trackingNumber: trackingCode,
              trackingUrl: trackingLink,
              shippingProvider,
            });
          } else {
            emailResult = { sent: false, skipped: "no_email" };
          }
        } catch (emailError) {
          console.error("Error sending tracking email:", emailError);
          emailResult = { sent: false, error: String((emailError as Error)?.message ?? emailError) };
        }
      }


      return new Response(JSON.stringify({ ok: true, email: emailResult }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Acción: Reenviar manualmente el correo de tracking
    if (action === "resend_tracking_email" && orderId) {
      const table = source === "manual" ? "manual_payments"
        : source === "shopify" ? "shopify_sales"
        : "physical_shipments";
      const idField = table === "shopify_sales" ? "id" : "order_number";
      const selectCols = table === "manual_payments"
        ? "buyer_email, buyer_name, tracking_number, shipping_provider"
        : table === "shopify_sales"
          ? "customer_email, customer_name, tracking_number, shipping_provider"
          : "email, customer_name, tracking_number, shipping_provider, status";

      const { data: orderData } = (await admin
        .from(table)
        .select(selectCols)
        .eq(idField, orderId)
        .maybeSingle()) as { data: any };

      const email = orderData?.buyer_email || orderData?.customer_email || orderData?.email;
      if (!email) {
        return new Response(JSON.stringify({ ok: false, error: "El pedido no tiene correo registrado." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const tracking = orderData?.tracking_number || trackingNumber || null;
      const result = await sendShippingEmail(admin, {
        kind: tracking
          ? (orderData?.status === "delivered" ? "delivered" : "tracking_new")
          : "pre_notice",
        orderNumber: String(orderId),
        email: String(email),
        name: await resolveCustomerName(String(orderId)),
        trackingNumber: tracking,
        shippingProvider: orderData?.shipping_provider || shippingProvider || null,
      });

      return new Response(JSON.stringify({ ok: result.sent, ...result }), {
        status: result.sent ? 200 : 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }


    const [manual, shopify, hotmart, digital, funnel, emailLog, products, access, paidEvents, shipments] = await Promise.all([
      admin.from("manual_payments").select("*").neq("status", "spei_sin_confirmar").order("created_at", { ascending: false }).limit(200),
      admin.from("shopify_sales").select("*").order("created_at", { ascending: false }).limit(200),
      admin.from("hotmart_purchases").select("*").order("created_at", { ascending: false }).limit(200),
      admin.from("digital_email_sends").select("*").order("created_at", { ascending: false }).limit(200),
      admin.from("funnel_events").select("*").in("event_name", ["Purchase", "purchase", "mp_pending", "mp_in_process"]).order("created_at", { ascending: false }).limit(300),
      admin.from("email_send_log").select("*").order("created_at", { ascending: false }).limit(300),
      admin.from("digital_products").select("sku,name,bonus_name,bonus_drive_url,bonuses,active,drive_url,updated_at,is_physical").limit(500),
      admin.from("download_token_access").select("id,token_id,action,sku,ip,created_at").order("created_at", { ascending: false }).limit(300),
      admin.from("order_events").select("order_number,customer_email,provider,method,amount,currency,metadata,created_at")
        .eq("event", "payment_paid").order("created_at", { ascending: false }).limit(300),
      admin.from("physical_shipments").select("*").order("created_at", { ascending: false }).limit(300),
    ]);

    // Pedidos pagados por pasarela (Stripe, dLocal…) que no viven en
    // manual_payments ni shopify_sales: se arman desde order_events.
    const skipOrders = new Set<string>([
      ...((manual.data ?? []) as { order_number: string | null }[])
        .map((m) => String(m.order_number ?? "").toUpperCase()).filter(Boolean),
      ...((shopify.data ?? []) as { shopify_order_id: string | null }[])
        .map((s) => String(s.shopify_order_id ?? "").toUpperCase()).filter(Boolean),
    ]);
    const shipmentByOrder = new Map<string, Record<string, unknown>>(
      ((shipments.data ?? []) as { order_number: string }[]).map((s) => [String(s.order_number).toUpperCase(), s as never]),
    );
    // dLocal: mostrar el precio en USD del pedido (guardado en order_created),
    // no el importe local (CLP, MXN...) ni una conversión con tipo de cambio.
    const dlocalNums = [...new Set(((paidEvents.data ?? []) as { order_number: string | null; provider: string | null }[])
      .filter((e) => String(e.provider ?? "").toLowerCase().startsWith("dlocal"))
      .map((e) => String(e.order_number ?? "")).filter(Boolean))];
    const dlocalUsd = new Map<string, number>();
    if (dlocalNums.length > 0) {
      const { data: created } = await admin.from("order_events")
        .select("order_number,amount,currency").eq("event", "order_created").in("order_number", dlocalNums);
      for (const r of (created ?? []) as { order_number: string; amount: number | null; currency: string | null }[]) {
        if (String(r.currency ?? "").toUpperCase() === "USD" && Number(r.amount) > 0 && !dlocalUsd.has(r.order_number)) {
          dlocalUsd.set(r.order_number, Number(r.amount));
        }
      }
    }
    const seenGateway = new Set<string>();
    const gateway = ((paidEvents.data ?? []) as {
      order_number: string | null; customer_email: string | null; provider: string | null;
      method: string | null; amount: number | null; currency: string | null;
      metadata: { skus?: string[] } | null; created_at: string;
    }[])
      .filter((e) => {
        const key = String(e.order_number ?? "").toUpperCase();
        if (!key || skipOrders.has(key) || seenGateway.has(key)) return false;
        seenGateway.add(key);
        return true;
      })
      .map((e) => {
        const ship = shipmentByOrder.get(String(e.order_number).toUpperCase()) as
          | { tracking_number?: string; shipping_provider?: string; shipping_proof_url?: string; shipping_address?: unknown; customer_name?: string; status?: string }
          | undefined;
        return {
          order_number: e.order_number,
          created_at: e.created_at,
          customer_email: e.customer_email,
          customer_name: ship?.customer_name ?? null,
          provider: e.provider,
          method: e.method,
          amount: dlocalUsd.get(String(e.order_number)) ?? e.amount,
          currency: dlocalUsd.has(String(e.order_number)) ? "USD" : e.currency,
          amount_local: e.amount,
          currency_local: e.currency,
          skus: Array.isArray(e.metadata?.skus) ? e.metadata!.skus : [],
          tracking_number: ship?.tracking_number ?? null,
          shipping_provider: ship?.shipping_provider ?? null,
          shipping_proof_url: ship?.shipping_proof_url ?? null,
          shipping_address: ship?.shipping_address ?? null,
          status: ship?.status === "shipped" ? "shipped" : "paid",
        };
      });


    const accessRows = access.data ?? [];
    const tokenIds = [...new Set(accessRows.map((r: { token_id: string }) => r.token_id))];
    let tokenMap = new Map<string, {
      order_number: string; email: string; download_count: number; max_downloads: number;
      expires_at: string; revoked: boolean;
    }>();
    if (tokenIds.length) {
      const { data: toks } = await admin
        .from("download_tokens")
        .select("id,order_number,email,download_count,max_downloads,expires_at,revoked")
        .in("id", tokenIds);
      tokenMap = new Map((toks ?? []).map((t: { id: string }) => [t.id, t as never]));
    }
    const providerByOrder = new Map<string, string>();
    for (const d of (digital.data ?? []) as { order_id: string | null; provider: string | null }[]) {
      if (d.order_id && d.provider) providerByOrder.set(String(d.order_id).toUpperCase(), d.provider);
    }
    for (const m of (manual.data ?? []) as { order_number: string | null; method: string | null }[]) {
      if (m.order_number && !providerByOrder.has(String(m.order_number).toUpperCase())) {
        providerByOrder.set(String(m.order_number).toUpperCase(), m.method || "manual");
      }
    }
    const tokenAccess = accessRows.map((r: {
      id: number; token_id: string; action: string; sku: string | null; ip: string | null; created_at: string;
    }) => {
      const tok = tokenMap.get(r.token_id);
      const order = tok?.order_number ?? null;
      return {
        id: r.id,
        created_at: r.created_at,
        action: r.action,
        sku: r.sku,
        ip: r.ip,
        order_number: order,
        email: tok?.email ?? null,
        provider: order ? (providerByOrder.get(order.toUpperCase()) ?? null) : null,
        download_count: tok?.download_count ?? null,
        max_downloads: tok?.max_downloads ?? null,
        expires_at: tok?.expires_at ?? null,
        revoked: tok?.revoked ?? null,
      };
    });

    return new Response(
      JSON.stringify({
        manual: manual.data ?? [],
        shopify: shopify.data ?? [],
        hotmart: hotmart.data ?? [],
        digital: digital.data ?? [],
        funnel: funnel.data ?? [],
        emailLog: emailLog.data ?? [],
        products: products.data ?? [],
        gateway,
        tokenAccess,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );

  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});