import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * OXXO (iLingue, México): la dueña pidió DOS veces que OXXO use la página de Stripe (que pide el nombre y muestra el código)
 * y que quien genera su código quede como PAGO PENDIENTE, no como «carrito abandonado». Estas pruebas protegen esa regla
 * (las funciones del servidor son de Deno y no se pueden importar aquí: se revisa el código fuente).
 */
const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../../", p), "utf8");

describe("OXXO por la página de Stripe + pago pendiente", () => {
  it("la ficha directa está apagada", () => {
    expect(read("supabase/functions/create-checkout-hosted/index.ts")).toMatch(/const OXXO_DIRECT_VOUCHER = false;/);
  });

  it("stripe-webhook registra el OXXO pendiente al recibir checkout.session.completed sin pagar", () => {
    const s = read("supabase/functions/stripe-webhook/index.ts");
    expect(s).toMatch(/async function recordOxxoPending/);
    expect(s).toMatch(/eventType === "checkout\.session\.completed"\) await recordOxxoPending/);
    expect(s).toMatch(/event: "payment_pending"[\s\S]*method: "oxxo"/);
  });

  it("quien tiene un OXXO pendiente no recibe «carrito abandonado»", () => {
    const s = read("supabase/functions/send-cart-reminders/index.ts");
    expect(s).toMatch(/\.eq\("event", "payment_pending"\)\s*\.eq\("method", "oxxo"\)/);
  });

  it("sin enlace de ficha propio no se manda recordatorio de OXXO", () => {
    expect(read("supabase/functions/process-pending-reminders/index.ts")).toMatch(/isOxxo && !oxxoData\.voucherUrl/);
  });

  it("el admin muestra «Pago pendiente · OXXO» y no «Abandonó el carrito»", () => {
    expect(read("src/pages/AdminCheckoutAbuse.tsx")).toMatch(/Pago pendiente · OXXO/);
    expect(read("supabase/functions/manage-checkout-abuse/index.ts")).toMatch(/\.status = "pending"/);
  });
});
