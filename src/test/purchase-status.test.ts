import { describe, it, expect } from "vitest";
import { isApprovedGatewayStatus } from "../../supabase/functions/_shared/purchaseStatus";

describe("isApprovedGatewayStatus (/admin/analytics)", () => {
  it("cuenta como cobrada la venta de dLocal Go con estado PAID (antes salía como pendiente)", () => {
    expect(isApprovedGatewayStatus("PAID")).toBe(true);
    expect(isApprovedGatewayStatus("paid")).toBe(true);
  });
  it("sigue aceptando los estados de siempre", () => {
    for (const s of ["approved", "verified", "complete", "completed", "succeeded", "success", "settled", "captured"]) {
      expect(isApprovedGatewayStatus(s)).toBe(true);
    }
  });
  it("no cuenta estados pendientes ni fallidos", () => {
    for (const s of ["pending", "PENDING", "in_process", "authorized", "requires_action", "rejected", "cancelled", "refunded", "expired", "unknown", "", null, undefined]) {
      expect(isApprovedGatewayStatus(s)).toBe(false);
    }
  });
});
