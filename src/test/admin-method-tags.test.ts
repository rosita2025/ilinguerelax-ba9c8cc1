import { describe, it, expect } from "vitest";
import { methodTagFor, paidLabel } from "@/lib/adminMethodTags";

describe("etiquetas de método en /admin/checkout-abuse", () => {
  it("OXXO y tarjeta ya no salen los dos como «Stripe»", () => {
    expect(methodTagFor("stripe_oxxo")?.label).toBe("OXXO");
    expect(methodTagFor("card")?.label).toBe("Tarjeta");
    expect(methodTagFor("stripe")?.label).toBe("Tarjeta");
    expect(methodTagFor("stripe_klarna")?.label).toBe("Stripe (otro método)");
  });

  it("transferencias y efectivo dicen lo que son", () => {
    expect(methodTagFor("dlocal_transfer")?.label).toBe("Transferencia (dLocal Go)");
    expect(methodTagFor("dlocal_cash")?.label).toBe("Efectivo (dLocal Go)");
    expect(methodTagFor("dlocal_wallet")?.label).toBe("Billetera (dLocal Go)");
    expect(methodTagFor("transfer")?.label).toBe("Transferencia (Mercado Pago)");
    expect(methodTagFor("yape")?.label).toBe("Yape / Plin");
    expect(methodTagFor("clabe")?.label).toBe("SPEI");
    expect(methodTagFor("ach_us")?.label).toBe("ACH / Wire");
    expect(methodTagFor("bre_b_co")?.label).toBe("Bre-B");
    expect(methodTagFor("sepa_eu")?.label).toBe("Transferencia SEPA");
  });

  it("sin método no hay etiqueta", () => {
    expect(methodTagFor("")).toBeNull();
    expect(methodTagFor("not_selected")).toBeNull();
  });

  it("quien pagó con Stripe y tarjeta sale «Tarjeta»; con OXXO sale OXXO", () => {
    expect(paidLabel({ provider: "stripe", method: "card" })?.label).toBe("Tarjeta");
    expect(paidLabel({ provider: "stripe", method: "oxxo" })?.label).toBe("OXXO");
    expect(paidLabel({ provider: "manual", method: "yape_plin" })?.label).toBe("Yape / Plin");
  });
});
