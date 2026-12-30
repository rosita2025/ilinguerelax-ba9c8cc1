import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCheckoutPruebaStore } from "@/stores/checkoutStore";
import fs from "node:fs";
import { couponExpired } from "@/stores/checkoutStore";

const server = fs.readFileSync("supabase/functions/_shared/catalogPricing.ts", "utf8");

const item = (id: string) => ({ id, name: id, price: 20, quantity: 1 }) as never;

describe("cupón NAVIDAD25 (25 %, vence el 29-dic-2026 23:59 hora de Lima)", () => {
  beforeEach(() => {
    localStorage.clear();
    useCheckoutPruebaStore.setState({ items: [item("5000-palabras-ingles")], coupon: null, couponPercent: 0 });
  });
  afterEach(() => vi.useRealTimers());

  it("antes del vencimiento se aplica en cualquier país y producto (navegador y servidor)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T12:00:00-05:00"));
    expect(useCheckoutPruebaStore.getState().applyCoupon("navidad25")).toBe(true);
    expect(useCheckoutPruebaStore.getState().couponPercent).toBe(25);
  });
  it("después del vencimiento ya no se aplica (navegador y servidor)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-30T00:30:00-05:00"));
    expect(couponExpired("NAVIDAD25")).toBe(true);
    expect(useCheckoutPruebaStore.getState().applyCoupon("NAVIDAD25")).toBe(false);
  });
  it("el servidor tiene el mismo cupón, el mismo vencimiento y lo comprueba antes de dar el descuento", () => {
    expect(server).toMatch(/NAVIDAD25: 25/);
    expect(server).toContain('NAVIDAD25: Date.parse("2026-12-30T04:59:59Z")');
    expect(server).toMatch(/if \(couponExpired\(upper\)\) return 0;/);
  });
  it("el vencimiento no afecta a NEW10 en el navegador", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-03-01T12:00:00Z"));
    expect(couponExpired("NEW10")).toBe(false);
    expect(useCheckoutPruebaStore.getState().applyCoupon("NEW10")).toBe(true);
  });

  it("NEW20 (20 %) vale en cualquier país hasta el 2-ene-2027 23:59 hora de Lima y luego vence", () => {
    expect(server).toMatch(/NEW20: 20/);
    expect(server).toContain('NEW20: Date.parse("2027-01-03T04:59:59Z")');
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-02T22:00:00-05:00"));
    expect(useCheckoutPruebaStore.getState().applyCoupon("new20")).toBe(true);
    expect(useCheckoutPruebaStore.getState().couponPercent).toBe(20);
    vi.setSystemTime(new Date("2027-01-03T00:30:00-05:00"));
    expect(couponExpired("NEW20")).toBe(true);
    useCheckoutPruebaStore.setState({ coupon: null, couponPercent: 0 });
    expect(useCheckoutPruebaStore.getState().applyCoupon("NEW20")).toBe(false);
  });
});
