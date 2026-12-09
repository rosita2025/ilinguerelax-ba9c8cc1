import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * Política de correos (iLingue, a pedido de la dueña: «mucho spam»). Las funciones son de Deno y no se pueden importar aquí:
 * se revisa el código fuente.
 *  - Pago pendiente (OXXO con código, transferencia, Yape, ACH, SPEI, Bre-B…): UN solo correo y nada de «carrito abandonado» mientras espera.
 *  - Pasados 4 días sin pagar cuenta como abandono: máximo 2 correos de carrito en la semana (día 1 y día 7, en cart_reminder_config).
 */
const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../../", p), "utf8");

describe("política de correos: pendiente una vez, abandono máximo 2 por semana", () => {
  it("los recordatorios de pago pendiente son UNO solo", () => {
    const s = read("supabase/functions/process-pending-reminders/index.ts");
    expect(s).toMatch(/const STEP_DAYS = \[1\] as const;/);
    expect(s).toMatch(/const isLast = false;/);
  });

  it("los pagos manuales no se inscriben en recordatorios (ya recibieron su correo al pulsar pagar)", () => {
    expect(read("supabase/functions/process-pending-reminders/index.ts")).not.toMatch(/\.from\("manual_payments"\)\s*\.select\("order_number, buyer_email/);
  });

  it("carrito abandonado: espera 4 días con un pago pendiente (manual, dLocal u OXXO)", () => {
    const s = read("supabase/functions/send-cart-reminders/index.ts");
    expect(s).toMatch(/const pendingWindowMs = 4 \* 24 \* 60 \* 60 \* 1000;/);
    expect(s).toMatch(/Date\.now\(\) - 96 \* 60 \* 60 \* 1000/);
    // Solo el pago manual YA aprobado marca el carrito como convertido para siempre; el pendiente no.
    expect(s).toMatch(/st !== "pending"/);
  });

  it("el correo de pendiente tiene mensaje propio para OXXO sin enlace de ficha", () => {
    expect(read("supabase/functions/_shared/transactional-email-templates/customer-pending-reminder.tsx")).toMatch(/OXXO_NO_LINK_MESSAGE/);
  });
});
