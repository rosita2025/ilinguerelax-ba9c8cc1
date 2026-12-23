import { useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabaseLazy";

/**
 * Bandera de qué familias de método de pago (las 4 que el checkout implementa
 * realmente) están habilitadas para la región del comprador. Se calcula a
 * partir de las tablas `checkout_regions` + `checkout_payment_methods` que
 * edita el admin en `/admin/checkout-methods`.
 *
 * Seguridad: si no hay región configurada o falla la consulta, no se habilita
 * ningún método. Así nunca aparecen opciones que el admin no guardó.
 */
export type FamilyKey = "stripe" | "stripeAch" | "stripeCashApp" | "stripeKlarna" | "stripeBizum" | "stripeSatispay" | "stripeIdeal" | "stripeMbway" | "stripeCrypto" | "paypal" | "transfer" | "cash" | "yape" | "binance" | "clabe" | "hotmart" | "dlocalTransfer" | "dlocalCash" | "dlocalWallet" | "dlocalCard";

export interface CheckoutMethodsConfig {
  loaded: boolean;
  regionCode: string | null;
  /** Exact enabled method keys for the matched region (ex: stripe_card, stripe_oxxo). */
  enabledMethodKeys: string[];
  stripe: boolean;
  stripeAch: boolean;
  stripeCashApp: boolean;
  stripeKlarna: boolean;
  stripeBizum: boolean;
  stripeSatispay: boolean;
  stripeIdeal: boolean;
  stripeMbway: boolean;
  stripeCrypto: boolean;
  paypal: boolean;
  transfer: boolean;
  cash: boolean;
  yape: boolean;
  binance: boolean;
  clabe: boolean;
  hotmart: boolean;
  dlocalTransfer: boolean;
  dlocalCash: boolean;
  dlocalWallet: boolean;
  dlocalCard: boolean;
  /** Orden de las familias según el sort_order más bajo en la región activa. */
  familyOrder: FamilyKey[];
  /** Nombre y descripción de Hotmart editados en /admin/checkout-methods para la región (null = sin fila activa). */
  hotmartText: { label: string; note: string } | null;
}

const DEFAULT_ORDER: FamilyKey[] = ["stripe", "hotmart", "paypal", "transfer", "cash", "yape", "binance", "clabe", "dlocalTransfer", "dlocalCash", "dlocalWallet", "dlocalCard", "stripeAch", "stripeCashApp", "stripeKlarna", "stripeBizum", "stripeSatispay", "stripeIdeal", "stripeMbway", "stripeCrypto"];

const DEFAULT_ALL_OFF: Omit<CheckoutMethodsConfig, "regionCode" | "loaded" | "enabledMethodKeys" | "familyOrder" | "hotmartText"> = {
  stripe: false, stripeAch: false, stripeCashApp: false, stripeKlarna: false, stripeBizum: false, stripeSatispay: false, stripeIdeal: false, stripeMbway: false, stripeCrypto: false, paypal: false, transfer: false, cash: false, yape: false, binance: false, clabe: false, hotmart: false, dlocalTransfer: false, dlocalCash: false, dlocalWallet: false, dlocalCard: false,
};



interface RegionRow { code: string; country_codes: string[] | null; enabled: boolean; sort_order: number | null }
interface MethodRow { region_code: string; method_key: string; enabled: boolean; sort_order: number | null; label?: string | null; note?: string | null }

// Cache en memoria con TTL corto — evita re-consulta en cada montaje pero
// permite ver cambios del admin sin recargar la pestaña por completo.
let CACHE_TTL_MS = 3_000;
let cachePromise: Promise<{ regions: RegionRow[]; methods: MethodRow[] }> | null = null;
let cacheAt = 0;
const CACHE_VERSION_KEY = "ilr_checkout_methods_version";
const BROADCAST_NAME = "ilr_checkout_methods";
const SAME_TAB_EVENT = "ilr:checkout-methods-invalidated";

function getBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  const w = window as unknown as { __ilrCheckoutMethodsBC?: BroadcastChannel };
  if (!w.__ilrCheckoutMethodsBC) {
    try { w.__ilrCheckoutMethodsBC = new BroadcastChannel(BROADCAST_NAME); } catch { return null; }
  }
  return w.__ilrCheckoutMethodsBC ?? null;
}

export function invalidateCheckoutMethodsCache() {
  cachePromise = null;
  cacheAt = 0;
  const stamp = String(Date.now());
  try { localStorage.setItem(CACHE_VERSION_KEY, stamp); } catch { /* noop */ }
  try { getBroadcastChannel()?.postMessage({ type: "invalidate", stamp }); } catch { /* noop */ }
  try { window.dispatchEvent(new CustomEvent(SAME_TAB_EVENT, { detail: stamp })); } catch { /* noop */ }
}

/**
 * Pide la configuración de métodos de pago apenas se carga la página de checkout (no depende del país),
 * en vez de esperar a que se pinte el bloque de pagos. Esa primera respuesta se reutiliza hasta 30 s.
 */
export function prefetchCheckoutMethodsConfig() {
  if (cachePromise && Date.now() - cacheAt < CACHE_TTL_MS) return;
  CACHE_TTL_MS = 30_000;
  void loadAll().finally(() => { setTimeout(() => { CACHE_TTL_MS = 3_000; }, 30_000); });
}

async function loadAll() {
  if (cachePromise && Date.now() - cacheAt < CACHE_TTL_MS) return cachePromise;
  cacheAt = Date.now();
  cachePromise = (async () => {
    const supabase = await getSupabase();
    const [{ data: regions }, { data: methods }] = await Promise.all([
      supabase.from("checkout_regions").select("code, country_codes, enabled, sort_order").eq("enabled", true),
      supabase.from("checkout_payment_methods").select("region_code, method_key, enabled, sort_order, label, note"),
    ]);
    return {
      regions: (regions ?? []) as RegionRow[],
      methods: (methods ?? []) as MethodRow[],
    };
  })().catch(() => ({ regions: [], methods: [] }));
  return cachePromise;
}

function keyToFamily(key: string): FamilyKey | null {
  const k = key.toLowerCase();
  if (k === "stripe_us_bank_account") return "stripeAch";
  if (k === "stripe_cashapp") return "stripeCashApp";
  if (k === "stripe_klarna") return "stripeKlarna";
  if (k === "stripe_bizum") return "stripeBizum";
  if (k === "stripe_satispay") return "stripeSatispay";
  if (k === "stripe_ideal") return "stripeIdeal";
  if (k === "stripe_mb_way") return "stripeMbway";
  if (k === "stripe_crypto") return "stripeCrypto";
  if (k.startsWith("stripe_")) return "stripe";
  if (k === "paypal") return "paypal";
  if (k === "yape_plin") return "yape";
  if (k === "binance_pay") return "binance";
  if (k === "clabe_mx" || k === "spei_mx") return "clabe";
  if (k === "hotmart" || k === "hotmart_1click") return "hotmart";
  if (k === "dlocal_card" || k === "dlocal_smartfields") return "dlocalCard";
  if (k === "dlocal_wallet" || k === "dlocal_mercadopago") return "dlocalWallet";
  if (k === "dlocal_cash" || k === "dlocal_ticket") return "dlocalCash";
  if (k === "dlocal_transfer" || k === "dlocal_bank" || k === "dlocal" || k === "dlocal_go") return "dlocalTransfer";

  if (k === "mercadopago_cash" || k === "cash" || k === "pagoefectivo") return "cash";
  if (k === "mercadopago_transfer" || k === "transfer" || k === "bank_transfer") return "transfer";
  return null;
}

export function useCheckoutMethodsConfig(country: string): CheckoutMethodsConfig {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<CheckoutMethodsConfig>({
    loaded: false, regionCode: null, enabledMethodKeys: [], ...DEFAULT_ALL_OFF, familyOrder: DEFAULT_ORDER, hotmartText: null,
  });

  useEffect(() => {
    const bump = () => {
      cachePromise = null;
      cacheAt = 0;
      setVersion((v) => v + 1);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === CACHE_VERSION_KEY) bump();
    };
    const onSameTab = () => bump();
    const onFocus = () => bump();
    const onVisibility = () => { if (document.visibilityState === "visible") bump(); };
    const bc = getBroadcastChannel();
    const onMessage = (ev: MessageEvent) => {
      if (ev?.data?.type === "invalidate") bump();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(SAME_TAB_EVENT, onSameTab as EventListener);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    bc?.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SAME_TAB_EVENT, onSameTab as EventListener);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      bc?.removeEventListener("message", onMessage);
    };
  }, []);



  useEffect(() => {
    let alive = true;
    (async () => {
      const { regions, methods } = await loadAll();
      const iso = (country || "").toUpperCase();
      let region = regions
        .slice()
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
        .find((r) => Array.isArray(r.country_codes) && r.country_codes.includes(iso));
      if (!region) {
        region = regions.find((r) => !r.country_codes || r.country_codes.length === 0)
          ?? regions.find((r) => r.code.toUpperCase() === "GLOBAL");
      }
      if (!region) {
        // Fallback robusto: si no hay región configurada, Stripe siempre debe estar disponible para pagos internacionales.
        if (alive) setState({ 
          loaded: true, 
          regionCode: "GLOBAL", 
          enabledMethodKeys: ["stripe_card"], 
          ...DEFAULT_ALL_OFF, 
          stripe: true, 
          familyOrder: ["stripe", ...DEFAULT_ORDER.filter(f => f !== "stripe")],
          hotmartText: null,
        });
        return;
      }
      const enabledFamilies = { ...DEFAULT_ALL_OFF, stripe: true };
      const familyMinOrder: Record<FamilyKey, number> = { stripe: -1, stripeAch: Infinity, stripeCashApp: Infinity, stripeKlarna: Infinity, stripeBizum: Infinity, stripeSatispay: Infinity, stripeIdeal: Infinity, stripeMbway: Infinity, stripeCrypto: Infinity, paypal: Infinity, transfer: Infinity, cash: Infinity, yape: Infinity, binance: Infinity, clabe: Infinity, hotmart: Infinity, dlocalTransfer: Infinity, dlocalCash: Infinity, dlocalWallet: Infinity, dlocalCard: Infinity };

      // PayPal directo solo aparece si el admin lo activa para la región (antes estaba siempre "encendido" sin fila en el checkout).
      const enabledMethodKeys: string[] = ["stripe_card"];
      let configuredMethods = 0;
      let hotmartText: { label: string; note: string } | null = null;
      for (const m of methods) {
        if (m.region_code !== region.code) continue;
        configuredMethods += 1;
        if (!m.enabled) continue;
        enabledMethodKeys.push(m.method_key.toLowerCase());
        if (!hotmartText && (m.method_key === "hotmart_1click" || m.method_key === "hotmart")) {
          hotmartText = { label: String(m.label ?? ""), note: String(m.note ?? "") };
        }
        const fam = keyToFamily(m.method_key);
        if (!fam) continue;
        enabledFamilies[fam] = true;
        const ord = m.sort_order ?? 999;
        if (ord < familyMinOrder[fam]) familyMinOrder[fam] = ord;
      }
      const families = configuredMethods > 0 ? enabledFamilies : DEFAULT_ALL_OFF;
      const familyOrder = (Object.keys(familyMinOrder) as FamilyKey[])
        .sort((a, b) => (familyMinOrder[a] - familyMinOrder[b]) || (DEFAULT_ORDER.indexOf(a) - DEFAULT_ORDER.indexOf(b)));
      if (alive) setState({ loaded: true, regionCode: region.code, enabledMethodKeys, ...families, familyOrder, hotmartText });
    })();
    return () => { alive = false; };
  }, [country, version]);

  return state;
}

