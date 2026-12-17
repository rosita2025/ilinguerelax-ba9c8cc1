import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

const fromMock = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: (...a: unknown[]) => fromMock(...a) },
}));
vi.mock("@/lib/catalogSync", () => ({ subscribeCatalogUpdates: () => () => {} }));

import { useAdminPricing } from "@/hooks/useAdminPricing";

const SKU = "patrones-test";
const row = {
  price_usd: 23, price_usd_latam: 13, price_usd_tienda: 23, local_prices: null,
  compare_at_price_usd: 59, compare_at_price_usd_latam: 35, compare_at_price_usd_tienda: 59, compare_at_price_pen: null,
  name: "Patrones", description: null, hotmart_url: null, store_enabled: true, cover_image_url: null, active: true,
  rating: 4.9, review_count: 6, local_usd_prices: null, local_compare_at_prices: null, gallery_images: null,
  gallery_metadata: null, learner_language: null,
};

function queryReturning(results: Array<{ data: unknown }>) {
  let i = 0;
  fromMock.mockImplementation(() => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => results[Math.min(i++, results.length - 1)] }) }),
  }));
}

describe("useAdminPricing: reutiliza la consulta de index.html y reintenta", () => {
  beforeEach(() => {
    fromMock.mockReset();
    localStorage.clear();
    delete (window as unknown as { __pdyn?: unknown }).__pdyn;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (window as unknown as { __pdyn?: unknown }).__pdyn;
  });

  it("usa la respuesta adelantada de index.html sin volver a consultar", async () => {
    (window as unknown as { __pdyn: unknown }).__pdyn = { sku: SKU, p: Promise.resolve(row), used: false };
    queryReturning([{ data: null }]);
    const { result } = renderHook(() => useAdminPricing(SKU));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.priceLatamUsd).toBe(13);
    expect(result.current.priceGlobalUsd).toBe(23);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("si la consulta adelantada falla (null), consulta normalmente", async () => {
    (window as unknown as { __pdyn: unknown }).__pdyn = { sku: SKU, p: Promise.resolve(null), used: false };
    queryReturning([{ data: row }]);
    const { result } = renderHook(() => useAdminPricing(SKU));
    await waitFor(() => expect(result.current.priceGlobalUsd).toBe(23));
    expect(fromMock).toHaveBeenCalledTimes(1);
  });

  it("ignora la consulta adelantada de OTRO producto", async () => {
    (window as unknown as { __pdyn: unknown }).__pdyn = { sku: "otro", p: Promise.resolve({ ...row, price_usd: 99 }), used: false };
    queryReturning([{ data: row }]);
    const { result } = renderHook(() => useAdminPricing(SKU));
    await waitFor(() => expect(result.current.priceGlobalUsd).toBe(23));
  });

  it("reintenta cuando falla y deja el precio listo en cuanto responde", async () => {
    vi.useFakeTimers();
    queryReturning([{ data: null }, { data: row }]);
    const { result } = renderHook(() => useAdminPricing(SKU));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(result.current.priceGlobalUsd).toBeNull();
    expect(fromMock).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    expect(fromMock).toHaveBeenCalledTimes(2);
    expect(result.current.priceGlobalUsd).toBe(23);
    expect(result.current.missing).toBe(false);
  });
});
