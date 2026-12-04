import { describe, expect, it } from "vitest";
import { SPEI_UNCONFIRMED, speiIntentOrderNumber, speiIntentSignature, visibleSpeiRows } from "@/lib/speiIntent";
import { SPEI_REMINDER_STEPS, SPEI_SUBJECTS, buildSpeiReminderHtml, speiWhatsappUrl } from "../../supabase/functions/_shared/speiReminder";

const row = (id: string, email: string, status: string, at: string, method = "clabe_mx") => ({ id, buyer_email: email, status, method, created_at: at });

describe("SPEI sin confirmar", () => {
  it("la firma no cambia con mayúsculas, espacios ni el orden de los productos", () => {
    expect(speiIntentSignature(" A@x.com ", "51.860", ["b", "a"])).toBe(speiIntentSignature("a@x.com", 51.86, ["A", "B"]));
    expect(speiIntentSignature("a@x.com", 51.86, ["a"])).not.toBe(speiIntentSignature("a@x.com", 52.86, ["a"]));
  });

  it("el número de pedido tiene prefijo propio (no choca con ILR-MX-####) y es distinto cada vez", () => {
    const a = speiIntentOrderNumber(1_800_000_000_000, 0.1);
    const b = speiIntentOrderNumber(1_800_000_000_123, 0.7);
    expect(a).toMatch(/^ILR-MXS-[0-9A-Z]{7}$/);
    expect(a).not.toBe(b);
  });

  it("se oculta el «sin confirmar» de quien ya avisó después con «Ya pagué» y solo queda el último de cada correo", () => {
    const rows = [
      row("1", "a@x.com", SPEI_UNCONFIRMED, "2026-12-04T13:10:00Z"),
      row("2", "a@x.com", "pending", "2026-12-04T13:30:00Z"), // avisó después
      row("3", "b@x.com", SPEI_UNCONFIRMED, "2026-12-04T13:00:00Z"),
      row("4", "B@x.com", SPEI_UNCONFIRMED, "2026-12-04T13:20:00Z"), // el último de b
      row("5", "c@x.com", SPEI_UNCONFIRMED, "2026-12-04T13:40:00Z"),
      row("6", "c@x.com", "verified", "2026-12-04T10:00:00Z", "yape_plin"), // otro método: no lo oculta
    ];
    expect(visibleSpeiRows(rows).map((r) => r.id)).toEqual(["2", "4", "5", "6"]);
  });

  it("el correo propio de SPEI manda a WhatsApp, avisa que quizá ya pagó y escapa el nombre", () => {
    const html = buildSpeiReminderHtml({ name: "<b>Pedro</b> Ramírez", email: "p@x.mx", productNames: ["Patrones <script>"], step: 30, recoverUrl: "https://ilinguerelax.com/recuperar-carrito?t=abc" });
    expect(html).toContain(speiWhatsappUrl("p@x.mx"));
    expect(html).toContain("Si ya hiciste la transferencia");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>Pedro</b>");
    expect(html).not.toMatch(/carrito te est[aá] esperando/i);
    expect(speiWhatsappUrl("p@x.mx")).toContain("wa.me/12512724704");
  });

  it("solo se manda al minuto 30 y al día 1 (nunca el de 7 días con cupón)", () => {
    expect([...SPEI_REMINDER_STEPS]).toEqual([30, 1440]);
    expect(SPEI_SUBJECTS[30]).toBeTruthy();
    expect(SPEI_SUBJECTS[1440]).toBeTruthy();
    expect(SPEI_SUBJECTS[10080]).toBeUndefined();
  });
});
