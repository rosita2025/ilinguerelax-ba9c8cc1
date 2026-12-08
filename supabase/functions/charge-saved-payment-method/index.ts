import { z } from "npm:zod@3.25.76";
import { type StripeEnv, createStripeClient } from "../_shared/stripe.ts";
import { invokeInternalFunction } from "../_shared/invokeInternal.ts";
import { resolveServerPricing } from "../_shared/catalogPricing.ts";

const ZERO_DECIMAL_CURRENCIES = new Set([
  "bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga",
  "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf",
]);
function toStripeAmount(amount: number, currency: string): number {
  const isZeroDecimal = ZERO_DECIMAL_CURRENCIES.has(currency.toLowerCase());
  return Math.round(isZeroDecimal ? amount : amount * 100);
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const BodySchema = z.object({
  environment: z.enum(["sandbox", "live"]).default("sandbox"),
  stripeCustomerId: z.string().min(1),
  upsellSku: z.string().min(1),
  upsellName: z.string().min(1),
  amountUsd: z.number().positive(),
  currency: z.string().length(3).default("usd"),
  customerEmail: z.string().email(),
  customerName: z.string().min(1),
  customerPhone: z.string().optional().default(""),
  customerCountry: z.string().length(2),
  originalOrderId: z.string().optional(),
  // Sesión (cs_) o pago (pi_) de Stripe de la compra original: prueba que quien
  // pide el cobro es el comprador que acaba de pagar con esa tarjeta.
  sessionId: z.string().trim().regex(/^(cs|pi)_[A-Za-z0-9_]{8,200}$/),
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const raw = await req.json();
    const parsed = BodySchema.safeParse(raw);
    if (!parsed.success) {
      return new Response(
        JSON.stringify({ error: "Invalid input", details: parsed.error.flatten().fieldErrors }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    const body = parsed.data;
    const stripe = createStripeClient(body.environment as StripeEnv);

    // 1) La compra original debe existir, estar pagada, ser reciente y ser de
    //    este mismo Customer y correo.
    let origCustomer = "";
    let origEmail = "";
    let origCreated = 0;
    let origPaid = false;
    try {
      if (body.sessionId.startsWith("cs_")) {
        const cs = await stripe.checkout.sessions.retrieve(body.sessionId);
        origCustomer = String(cs.customer ?? "");
        origEmail = String(cs.customer_details?.email ?? cs.customer_email ?? "");
        origCreated = cs.created;
        origPaid = cs.payment_status === "paid";
      } else {
        const pi = await stripe.paymentIntents.retrieve(body.sessionId);
        origCustomer = String(pi.customer ?? "");
        origEmail = String(pi.receipt_email ?? "");
        origCreated = pi.created;
        origPaid = pi.status === "succeeded";
      }
    } catch (_) { /* inválida */ }
    const ageOk = origCreated > 0 && Date.now() / 1000 - origCreated < 24 * 3600;
    const emailOk = !origEmail || origEmail.trim().toLowerCase() === body.customerEmail.trim().toLowerCase();
    if (!origPaid || !ageOk || !emailOk || !origCustomer || origCustomer !== body.stripeCustomerId) {
      return new Response(JSON.stringify({ error: "forbidden" }), {
        status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 2) El precio sale del catálogo del servidor, nunca del navegador.
    let serverUsd: number;
    try {
      const pricing = await resolveServerPricing({
        items: [{ id: body.upsellSku, quantity: 1, price: body.amountUsd }],
        country: body.customerCountry,
        currency: "USD",
      });
      serverUsd = pricing.totalUsd;
      if (!(serverUsd > 0) || pricing.items.length !== 1) throw new Error("bad");
    } catch (_) {
      return new Response(JSON.stringify({ error: "invalid_product" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Busca el método de pago guardado más reciente de este Customer.
    const paymentMethods = await stripe.paymentMethods.list({
      customer: body.stripeCustomerId,
      type: "card",
      limit: 1,
    });
    const paymentMethodId = paymentMethods.data[0]?.id;
    if (!paymentMethodId) {
      return new Response(
        JSON.stringify({ error: "no_saved_card", message: "No se encontró una tarjeta guardada para este cliente." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const currency = "usd";
    const amount = toStripeAmount(serverUsd, currency);

    let paymentIntent;
    try {
      paymentIntent = await stripe.paymentIntents.create({
        amount,
        currency,
        customer: body.stripeCustomerId,
        payment_method: paymentMethodId,
        off_session: true,
        confirm: true,
        description: `Upsell 1-clic: ${body.upsellName}`,
        receipt_email: body.customerEmail,
        metadata: {
          source: "post-purchase-upsell",
          sku: body.upsellSku,
          original_order: body.originalOrderId ?? "",
          original_ref: body.sessionId,
        },
      }, { idempotencyKey: `post-upsell:${body.sessionId}:${body.upsellSku}` });
    } catch (chargeErr) {
      const e = chargeErr as { code?: string; message?: string };
      // El banco pidió verificación extra (3D Secure) — no se puede cobrar
      // automático. Le avisamos al frontend para que ofrezca pagar aparte.
      if (e.code === "authentication_required") {
        return new Response(
          JSON.stringify({ error: "authentication_required", message: "El banco requiere verificación adicional. Paga este upsell por separado." }),
          { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      throw chargeErr;
    }

    if (paymentIntent.status !== "succeeded") {
      return new Response(
        JSON.stringify({ error: "not_succeeded", status: paymentIntent.status }),
        { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Cobro exitoso → entrega el upsell igual que cualquier compra digital.
    const deliveryBody = {
      customerEmail: body.customerEmail,
      customerName: body.customerName,
      customerPhone: body.customerPhone,
      customerCountry: body.customerCountry,
      orderId: paymentIntent.id,
      skus: [body.upsellSku],
      amount: serverUsd,
      currency: "USD",
      provider: "stripe",
      idempotencyKey: `post-upsell:${paymentIntent.id}`,
    };
    const { error: digitalErr } = await invokeInternalFunction("send-digital-ilinguerelax", deliveryBody);
    if (digitalErr) {
      console.error("[charge-saved-payment-method] delivery failed after successful charge:", digitalErr);
    }

    return new Response(JSON.stringify({ success: true, paymentIntentId: paymentIntent.id }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("charge-saved-payment-method error:", err);
    const e = err as { message?: string };
    return new Response(
      JSON.stringify({ error: "charge_failed", message: e?.message?.slice(0, 200) ?? "No se pudo procesar el cobro." }),
      { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
