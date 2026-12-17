import { describe, it, expect } from "vitest";
import { buildPaidSupportUrl } from "@/lib/support";

describe("WhatsApp «no me llegó el correo»", () => {
  const decode = (u: string) => decodeURIComponent(u.split("?text=")[1]);
  it("pide el producto por WhatsApp con pedido y correo", () => {
    const url = buildPaidSupportUrl({ language: "es", orderNumber: "ILR-ST-ABC123", email: "ana@hotmail.com", noEmail: true });
    expect(url.startsWith("https://wa.me/")).toBe(true);
    const text = decode(url);
    expect(text).toContain("NO me llegó el correo");
    expect(text).toContain("#ILR-ST-ABC123");
    expect(text).toContain("ana@hotmail.com");
  });
  it("sin noEmail conserva el mensaje de «ya pagué»", () => {
    const text = decode(buildPaidSupportUrl({ language: "es", orderNumber: "X1", email: "a@b.com" }));
    expect(text).toContain("ya pagué");
    expect(text).not.toContain("NO me llegó el correo");
  });
  it("funciona en inglés", () => {
    expect(decode(buildPaidSupportUrl({ language: "en", orderNumber: "X1", noEmail: true }))).toContain("did NOT arrive");
  });
});
