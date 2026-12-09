import { createStripeClient } from "./stripe.ts";

/**
 * OXXO pendiente leído DIRECTAMENTE de Stripe (no depende del webhook ni de lo que haya quedado guardado):
 * un PaymentIntent de OXXO en `requires_action` = la persona generó su código y falta que pague en la tienda
 * (la ficha vale 3 días; después Stripe lo cancela y deja de aparecer aquí).
 * Sirve para: (1) /admin/checkout-abuse (no mostrar «sin código» a quien SÍ lo generó), (2) send-cart-reminders (no mandar
 * «recupera tu carrito» a quien está pagando) y (3) dejar el `payment_pending` en la base aunque el webhook no lo haya registrado
 * (así también funciona el correo único de «pendiente» y se cierra solo cuando paga).
 * Cualquier fallo (clave, red, conector) devuelve vacío: nunca rompe a quien lo llama.
 */
export type OxxoPending = {
  email: string;
  paymentIntent: string;
  orderNumber: string;
  amount: number;
  currency: string;
  createdAt: string;
  productName: string;
  skus: string;
};

export async function listOxxoPending(days = 5): Promise<Map<string, OxxoPending>> {
  const out = new Map<string, OxxoPending>();
  try {
    const stripe = createStripeClient("live");
    const since = Math.floor(Date.now() / 1000) - days * 86400;
    let startingAfter: string | undefined;
    for (let page = 0; page < 5; page++) {
      const res = await stripe.paymentIntents.list({
        limit: 100,
        created: { gte: since },
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      });
      for (const pi of res.data) {
        if (pi.status !== "requires_action") continue;
        if (!(pi.payment_method_types || []).includes("oxxo")) continue;
        const md = (pi.metadata || {}) as Record<string, string>;
        const email = String(md.customer_email || pi.receipt_email || "").trim().toLowerCase();
        if (!email || out.has(email)) continue;
        out.set(email, {
          email,
          paymentIntent: pi.id,
          orderNumber: `ILR-ST-${String(pi.id).slice(-8).toUpperCase()}`,
          amount: Number((pi.amount / 100).toFixed(2)),
          currency: String(pi.currency || "mxn").toUpperCase(),
          createdAt: new Date(pi.created * 1000).toISOString(),
          productName: String(md.items_summary || pi.description || "").slice(0, 300),
          skus: String(md.skus || ""),
        });
      }
      if (!res.has_more || !res.data.length) break;
      startingAfter = res.data[res.data.length - 1].id;
    }
  } catch (e) {
    console.warn("[oxxoPending] no se pudo leer Stripe:", (e as Error)?.message);
  }
  return out;
}

/** Deja el `payment_pending` de cada OXXO pendiente en `order_events` (idempotente: mismo número de pedido que usa el cobro). */
// deno-lint-ignore no-explicit-any
export async function recordOxxoPendingEvents(admin: any, pending: Map<string, OxxoPending>): Promise<void> {
  try {
    for (const p of pending.values()) {
      const { data: exists } = await admin.from("order_events").select("id").eq("order_number", p.orderNumber).eq("event", "payment_pending").limit(1);
      if (exists && exists.length) continue;
      await admin.from("order_events").insert({
        order_number: p.orderNumber,
        customer_email: p.email,
        provider: "stripe",
        event: "payment_pending",
        status: "pending",
        method: "oxxo",
        reference: p.paymentIntent,
        amount: p.amount,
        currency: p.currency,
        created_at: p.createdAt,
        metadata: { productName: p.productName, skus: p.skus, source: "stripe-oxxo-sync" },
      });
    }
  } catch (e) {
    console.warn("[oxxoPending] no se pudo guardar el pendiente:", (e as Error)?.message);
  }
}
