import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Stripe: cada compra crea un cliente (Clientes nuevos)", () => {
  it("la página de Stripe (tarjeta y OXXO) crea el cliente en vez de dejarlo como invitado", () => {
    const src = readFileSync("supabase/functions/create-checkout-hosted/index.ts", "utf8");
    expect(src).toContain('customer_creation: "always"');
    // Si Stripe rechazara el parámetro, la compra se reintenta sin crear cliente (nunca debe fallar por esto).
    expect(src).toContain("useCustomerCreation = false");
    // Nunca se reutiliza un cliente existente por correo (podría exponer tarjetas guardadas de otra persona).
    expect(src).not.toMatch(/customers\.list\(/);
  });
  it("Pago rápido sigue creando un cliente nuevo por compra", () => {
    const src = readFileSync("supabase/functions/create-express-intent/index.ts", "utf8");
    expect(src).toMatch(/stripe\.customers\.create\(\{ email, name: fullName \}\)/);
  });
});
