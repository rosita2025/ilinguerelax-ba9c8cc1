import fs from "node:fs";
import { describe, expect, it } from "vitest";

const src = fs.readFileSync("src/components/checkout/PaymentMethodsGroup.tsx", "utf8");

describe("pagos manuales: si el pedido no se guarda, no se sigue como si todo estuviera bien", () => {
  it("Yape/Plin, Binance y SPEI revisan el error del guardado en manual_payments", () => {
    for (const metodo of ["yape_plin", "binance_pay", "clabe_mx"]) {
      expect(src).toContain(`provider: "${metodo}", skus: s.items.map((i) => i.id), reason: \`manual_payment_not_saved:`);
    }
  });
  it("ya no queda ningún insert de pago pendiente sin revisar el error", () => {
    expect(src).not.toMatch(/\n {6}await supabase\.from\("manual_payments"\)\.insert\(\{/);
  });
});
