import { getClientId } from "@/lib/clientId";
import { useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";
import { getAdCampaign } from "@/lib/metaAttribution";
import { useParams, Link, useNavigate } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { Lock, ShieldCheck, MessageCircle, ArrowLeft, Zap, BadgeCheck, Users, Clock, Package } from "lucide-react";
import { toast } from "sonner";



import { OrderSummary } from "@/components/checkout/OrderSummary";
import { CheckoutOfferCountdown } from "@/components/checkout/CheckoutOfferCountdown";

const SHOW_OFFER_COUNTDOWN = false;
import { SectionErrorBoundary } from "@/components/SectionErrorBoundary";

import { BuyerInfoForm } from "@/components/checkout/BuyerInfoForm";
// Carga perezosa: PaymentMethodsGroup es enorme; se descarga aparte sin bloquear la primera pintura.
const loadPaymentMethodsGroup = () =>
  import("@/components/checkout/PaymentMethodsGroup").then((m) => ({ default: m.PaymentMethodsGroup }));
const PaymentMethodsGroup = lazy(loadPaymentMethodsGroup);
const ExpressCheckoutBox = lazy(() => import("@/components/checkout/ExpressCheckoutBox"));
// Empieza a descargar los métodos de pago apenas se carga este módulo, en paralelo
// con la consulta del producto, en vez de esperar a que se pinte esa sección.
if (typeof window !== "undefined") void loadPaymentMethodsGroup().catch(() => {});
if (typeof window !== "undefined") prefetchCheckoutMethodsConfig();
import { StickyPayCTA } from "@/components/checkout/StickyPayCTA";
import { UpsellPanel } from "@/components/checkout/UpsellPanel";

import { CheckoutTestimonials } from "@/components/checkout/CheckoutTestimonials";

import { PaymentLogos } from "@/components/checkout/PaymentLogos";


import { useCheckoutPruebaStore, RESTRICTED_COUPONS } from "@/stores/checkoutStore";
import { useRegionTier } from "@/hooks/useRegionTier";
import { CheckoutLanguageProvider, useI18n } from "@/i18n/I18nContext";
import { getCheckoutUI } from "@/i18n/checkoutUI";
import { getCatalogItem, resolveCheckoutSlug, CHECKOUT_CATALOG, type CatalogItem } from "@/config/checkoutCatalog";
import { readCheckoutCache, loadCheckoutProduct } from "@/lib/checkoutProductCache";
import { useAbandonedCheckoutTracker } from "@/hooks/useAbandonedCheckoutTracker";
import { ExitIntentCouponPopup } from "@/components/checkout/ExitIntentCouponPopup";
import { InAppBrowserBanner } from "@/components/checkout/InAppBrowserBanner";
import { supabase } from "@/integrations/supabase/client";
import { subscribeCatalogUpdates } from "@/lib/catalogSync";
import { getStripe } from "@/lib/stripe";
import { trackHotmartEvent, trackBeginCheckout, isInternalTraffic } from "@/hooks/useMetaPixel";
import { prefetchCheckoutMethodsConfig } from "@/hooks/useCheckoutMethodsConfig";
import { getPatronesConnection, isPatronesConstrainedConnection } from "@/lib/patronesNetwork";
import { cn } from "@/lib/utils";
import { buildSupportUrl } from "@/lib/support";
import { authorizeCheckout, evaluateCheckoutGate } from "@/lib/checkoutGate";
import { getCountryInfo } from "@/lib/countryInfo";
import { Skeleton } from "@/components/ui/skeleton";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

function MobileOrderSummarySticky({ slug }: { slug?: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div
      className={cn(
        "lg:hidden z-20 bg-background/95 backdrop-blur border-b",
        expanded ? "relative" : "sticky top-[calc(var(--offer-bar-h,0px)+44px)] sm:top-[calc(var(--offer-bar-h,0px)+52px)]",
      )}
    >
      <div className="max-w-6xl mx-auto px-3 sm:px-4 py-2">
        <SectionErrorBoundary name="order-summary-mobile" extra={{ slug }}>
          <OrderSummary collapsible mainProductId={slug} onExpandedChange={setExpanded} />
        </SectionErrorBoundary>
      </div>
    </div>
  );
}

export default function Checkout() {
  const { slug } = useParams<{ slug?: string }>();
  const navigate = useNavigate();
  const clear = useCheckoutPruebaStore((s) => s.clear);
  const addItem = useCheckoutPruebaStore((s) => s.addItem);
  const removeItem = useCheckoutPruebaStore((s) => s.removeItem);
  const syncItem = useCheckoutPruebaStore((s) => s.syncItem);
  const updateQty = useCheckoutPruebaStore((s) => s.updateQuantity);
  const pruneUnknown = useCheckoutPruebaStore((s) => s.pruneUnknown);
  const setBuyer = useCheckoutPruebaStore((s) => s.setBuyer);
  const items = useCheckoutPruebaStore((s) => s.items);
  const region = useRegionTier();
  const { language: siteLanguage } = useI18n();
  const isPeru = (region.country || "").toUpperCase() === "PE";

  // Anti-fraude: /checkouts/:slug es una URL privada. Solo se permite si el
  // visitante llegó desde una CTA propia, un enlace de recuperación de carrito
  // o un token firmado. Cualquier acceso directo (bot, crawler, link filtrado)
  // se redirige al producto público.
  // Evaluación síncrona del gate: si el cliente ya está autorizado, renderizamos
  // inmediatamente sin pantalla en blanco. El chequeo de rate-limit por IP se
  // hace en segundo plano (fail-open).
  // (sin estado de gate: renderizamos siempre y redirigimos en background si no cumple)
  // Precarga Stripe.js en cuanto abre el checkout para que "Pago rápido" y la tarjeta aparezcan antes.
  useEffect(() => {
    import("@/lib/stripe").then((m) => { try { void m.getStripe(); } catch { /* sin Stripe configurado */ } }).catch(() => {});
  }, []);

  // Una sola vez por checkout abierto: antes se repetía si cambiaba la función `navigate` (cambios de ruta/parámetros).
  // Pago rápido (Apple Pay / Google Pay): en conexión lenta aparece 5 s después, para que primero salgan datos y métodos.
  const [expressReady, setExpressReady] = useState(() => !isPatronesConstrainedConnection(getPatronesConnection()));
  useEffect(() => {
    if (expressReady) return;
    const t = setTimeout(() => setExpressReady(true), 5000);
    return () => clearTimeout(t);
  }, [expressReady]);

  const gateSentForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!slug) return;
    if (gateSentForRef.current === slug) return;
    gateSentForRef.current = slug;
    let cancelled = false;
    (async () => {
      // El gate ya nunca bloquea: solo renueva la ventana de compra.
      evaluateCheckoutGate();

      // Server-side rate limit por IP en segundo plano (fail-open).
      try {
        const { data } = await supabase.functions.invoke("checkout-gate-check", {
          body: {
            slug,
            referer: (typeof document !== "undefined" && document.referrer) || "",
            country: (region.country || "").toUpperCase(),
            internal: isInternalTraffic(),
            ua: typeof navigator !== "undefined" ? navigator.userAgent : undefined,
            cid: getClientId(),
            ...getAdCampaign(),
          },
        });
        const res = data as { allowed?: boolean; reason?: string } | null;
        // Este endpoint es solo observacional. Nunca se expulsa a un comprador
        // legítimo por compartir IP o por volver a abrir su carrito.
        if (res && res.allowed === false && !cancelled) authorizeCheckout(slug);
      } catch { /* fail-open */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  // Cuando el comprador escribe su correo, lo asociamos al acceso ya
  // registrado (misma IP) para poder ver en /admin/checkout-abuse quién
  // dejó datos y no completó la compra. No crea hits nuevos.
  // Cupón de bienvenida (NEW10, 10 %): quien se suscribió con el popup lo tiene guardado en `ilr_buyer`, pero nunca se aplicaba solo y
  // el campo «Cupón» está dentro del resumen plegado (en celular casi nadie lo encuentra). Se aplica UNA vez por visita (también con ?cupon=CODIGO).
  const applyCouponStore = useCheckoutPruebaStore((s) => s.applyCoupon);
  const couponNow = useCheckoutPruebaStore((s) => s.coupon);
  // Cupones con condiciones (PERU30: solo Perú y solo con Patrones): el producto entra al carrito y el país se detecta DESPUÉS de montar la página,
  // así que se vuelve a intentar cuando cambia el carrito o llega el país (en vez de rendirse al primer intento).
  const cartCount = useCheckoutPruebaStore((s) => s.items.length);
  const [countryTick, setCountryTick] = useState(0);
  useEffect(() => {
    const h = () => setCountryTick((t) => t + 1);
    window.addEventListener("ilr-country", h);
    return () => window.removeEventListener("ilr-country", h);
  }, []);
  useEffect(() => {
    try {
      if (couponNow || sessionStorage.getItem("ilr_coupon_auto") === "1") return;
      const fromUrl = new URLSearchParams(window.location.search).get("cupon");
      let code = (fromUrl || "").trim().toUpperCase();
      if (!code) {
        const saved = JSON.parse(localStorage.getItem("ilr_buyer") || "{}") as { coupon?: string };
        code = String(saved?.coupon || "").trim().toUpperCase();
      }
      if (!code) return;
      if (applyCouponStore(code)) {
        sessionStorage.setItem("ilr_coupon_auto", "1");
        toast.success(code === "NEW10" ? "Tu cupón NEW10 (10 % de descuento) ya está aplicado" : `Cupón ${code} aplicado`);
      } else if (!RESTRICTED_COUPONS[code]) {
        sessionStorage.setItem("ilr_coupon_auto", "1");
      }
    } catch { /* sin almacenamiento */ }
  }, [couponNow, applyCouponStore, cartCount, countryTick]);

  const buyerEmail = useCheckoutPruebaStore((s) => s.buyer.email);
  const identifiedRef = useRef<string | null>(null);
  useEffect(() => {
    const email = (buyerEmail || "").trim().toLowerCase();
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return;
    if (identifiedRef.current === email) return;
    identifiedRef.current = email;
    const tid = setTimeout(() => {
      supabase.functions
        .invoke("checkout-gate-check", {
          body: { slug, email, country: (region.country || "").toUpperCase(), internal: isInternalTraffic(), ua: typeof navigator !== "undefined" ? navigator.userAgent : undefined, cid: getClientId() },
        })
        .catch(() => {});
    }, 1200);
    return () => clearTimeout(tid);
  }, [buyerEmail, slug, region.country]);



  // Prewarm: cargar stripe.js y despertar el edge function `create-checkout-prueba`
  // en cuanto se abre /checkouts, para que al mostrar el iframe ya esté caliente
  // (evita el cold start de 1-3 s en la primera compra del día).
  useEffect(() => {
    // Conexión lenta: nada especulativo; Stripe y sus funciones se piden cuando el cliente realmente las necesita.
    if (isPatronesConstrainedConnection(getPatronesConnection())) return;
    let warm = false;
    const warmup = async () => {
      if (warm) return;
      warm = true;
      try { getStripe(); } catch {}
      try {
        await fetch(`https://opyitzdvvurdyyyzkwwv.supabase.co/functions/v1/create-checkout-prueba`, { 
          method: "OPTIONS", 
          mode: "cors" 
        });
      } catch {}
      // La función que cotiza/crea el pago también se calienta, y el formulario de tarjeta se descarga antes.
      try {
        void fetch(`https://opyitzdvvurdyyyzkwwv.supabase.co/functions/v1/create-express-intent`, { method: "OPTIONS", mode: "cors" });
      } catch {}
      void import("@/components/checkout/StripePaymentElementBox").catch(() => {});
    };
    
    // Idle callback to avoid blocking the main thread
    if ('requestIdleCallback' in window) {
      (window as any).requestIdleCallback(warmup);
    } else {
      setTimeout(warmup, 1000);
    }
  }, []);

  // Recuperación de carrito estilo Shopify: /checkouts/:slug?r=<b64>
  // decodifica {b:{n,e,p}, c:[{id,q}]} y rellena datos + carrito en cualquier
  // dispositivo desde el enlace del email de carrito abandonado.
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const r = params.get("r");
      if (!r) return;
      const b64 = r.replace(/-/g, "+").replace(/_/g, "/");
      const padded = b64 + "===".slice((b64.length + 3) % 4);
      const json = decodeURIComponent(escape(atob(padded)));
      const payload = JSON.parse(json) as {
        b?: { n?: string; e?: string; p?: string };
        c?: Array<{ id?: string; q?: number }>;
      };
      if (payload?.b) {
        setBuyer({
          fullName: payload.b.n || "",
          email: (payload.b.e || "").trim(),
          phone: payload.b.p || "",
        });
        try {
          localStorage.setItem("ilr_buyer", JSON.stringify({
            name: payload.b.n || "",
            email: payload.b.e || "",
            phone: payload.b.p || "",
          }));
        } catch { /* ignore */ }
      }
      if (Array.isArray(payload?.c)) {
        for (const c of payload.c) {
          if (!c?.id) continue;
          const cat = getCatalogItem(c.id) || Object.values(CHECKOUT_CATALOG).find((x) => x.id === c.id);
          if (cat) {
            addItem({
              id: cat.id,
              name: cat.name,
              price: cat.price,
              image: cat.image,
              description: cat.description,
              regionPrices: cat.regionPrices,
              pricePen: cat.pricePen,
              quantity: Math.max(1, Number(c.q) || 1),
            }, { silent: true });
          }
        }
      }
      // Limpiar el parámetro para que un refresh no vuelva a duplicar.
      params.delete("r");
      const clean = window.location.pathname + (params.toString() ? `?${params}` : "");
      window.history.replaceState(null, "", clean);
      toast.success("Cart recovered ✨");
    } catch { /* payload inválido, ignora */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const staticItem = getCatalogItem(slug);
  const [dbItem, setDbItem] = useState<CatalogItem | null>(null);
  const [adminUpsells, setAdminUpsells] = useState<CatalogItem["upsells"] | null>(null);
  const [loadingDb, setLoadingDb] = useState(false);
  const [dbMissing, setDbMissing] = useState(false);
  // InitiateCheckout is fired below (once catalogItem is resolved) so we can
  // include product_id + value + currency in the tracked event — this is what
  // powers the "Continuar pago" counter in /admin/live for every SKU.


  // Always live-load product + upsells from admin (`digital_products` +
  // `product_upsells`) so /checkouts/:slug mirrors /admin/products/:sku
  // exactly, con o sin upsell. Static catalog only serves as a fallback shell.
  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    // Resolve the admin SKU automatically for every product:
    // 1) explicit `adminSku` in the static catalog,
    // 2) otherwise derive it from `productPath` (/products/<sku>),
    // 3) otherwise fall back to the URL slug itself.
    // This keeps /checkouts/:slug in sync with /admin/products/:sku for every
    // product (price, image, upsells, with or without upsell) with zero manual
    // wiring per SKU.
    const derivedFromPath = staticItem?.productPath?.replace(/^\/products\//, "") || null;
    const adminSku = staticItem?.adminSku ?? derivedFromPath ?? resolveCheckoutSlug(slug);

    // Instant paint from cache (localStorage + sessionStorage, 15 min TTL) so
    // ads traffic never sees a skeleton while the fresh data loads behind it.
    const cached = readCheckoutCache(adminSku);
    if (cached?.item) {
      setDbItem(cached.item);
      setAdminUpsells(cached.upsells ?? null);
      setLoadingDb(false);
    }

    const load = async () => {
      if (!cached?.item) setLoadingDb(true);

      const { item, upsells, missing } = await loadCheckoutProduct(adminSku);
      if (cancelled) return;

      setAdminUpsells(upsells);

      if (missing || !item) {
        setDbMissing(!staticItem);
        setLoadingDb(false);
        return;
      }

      setDbItem({
        ...item,
        id: staticItem?.id ?? item.id,
        productPath: staticItem?.productPath ?? item.productPath,
        regionPrices: {
          latam: item.regionPrices?.latam ?? staticItem?.regionPrices?.latam ?? item.price,
          global: item.regionPrices?.global ?? item.price,
          tienda: item.regionPrices?.tienda ?? staticItem?.regionPrices?.tienda ?? item.price,
        },
      });
      setDbMissing(false);
      setLoadingDb(false);
    };

    load();
    const unsubscribe = subscribeCatalogUpdates({ sku: adminSku, onUpdate: load });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [slug, staticItem]);

  // Merge: DB takes precedence for price/image/name; admin upsells always win
  // over static ones once they've been fetched (including the "empty" state).
  const mergedFromStatic: CatalogItem | null = staticItem
    ? { ...staticItem, ...(adminUpsells !== null ? { upsells: adminUpsells.length ? adminUpsells : undefined } : {}) }
    : null;
  const catalogItem = dbItem ?? mergedFromStatic;

  // «Agrega a tu pedido y ahorra»: se mantiene estable (memo) y se entrega a PaymentMethodsGroup, que lo muestra debajo del método de pago, justo antes del botón de pagar.
  const upsellSlot = useMemo(
    () =>
      catalogItem?.upsells?.length ? (
        <SectionErrorBoundary name="upsell-panel" extra={{ slug: catalogItem.id }}>
          <UpsellPanel upsells={catalogItem.upsells} mainProductId={catalogItem.id} />
        </SectionErrorBoundary>
      ) : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [catalogItem?.id, catalogItem?.upsells],
  );
  // El checkout debe hablar el idioma del PÚBLICO OBJETIVO del producto
  // (ej. "Coreano para Hispanohablantes" = español), no el idioma detectado
  // del visitante — mismo criterio ya aplicado en la página de producto.
  // Mientras el producto no ha cargado, o si el valor guardado no es uno de
  // los 4 idiomas de interfaz soportados, usa el idioma del sitio como
  // respaldo (evita pasarle a getCheckoutUI un valor inválido).
  // Bloque de confianza del pie del checkout (igual para todos los países).
const TRUST_COPY = {
  es: { secureTitle: "Pago cifrado", secureSub: "Protegido por Stripe", guaranteeTitle: "7 días", guaranteeSub: "Garantía de devolución", supportTitle: "Soporte", supportSub: "WhatsApp 24h" },
  en: { secureTitle: "Encrypted", secureSub: "Protected by Stripe", guaranteeTitle: "7 days", guaranteeSub: "Money-back guarantee", supportTitle: "Support", supportSub: "WhatsApp 24h" },
  pt: { secureTitle: "Pagamento criptografado", secureSub: "Protegido pela Stripe", guaranteeTitle: "7 dias", guaranteeSub: "Garantia de reembolso", supportTitle: "Suporte", supportSub: "WhatsApp 24h" },
  fr: { secureTitle: "Paiement chiffré", secureSub: "Protégé par Stripe", guaranteeTitle: "7 jours", guaranteeSub: "Satisfait ou remboursé", supportTitle: "Support", supportSub: "WhatsApp 24h" },
  it: { secureTitle: "Pagamento cifrato", secureSub: "Protetto da Stripe", guaranteeTitle: "7 giorni", guaranteeSub: "Garanzia rimborso", supportTitle: "Assistenza", supportSub: "WhatsApp 24h" },
};

const SUPPORTED_UI_LANGS: readonly string[] = ["es", "en", "fr", "pt", "it"];
  const learnerLang = catalogItem?.learnerLanguage;
  // Último idioma resuelto para este producto: se usa de inmediato en la próxima
  // visita mientras carga el catálogo, para que los textos no cambien de idioma
  // a mitad de carga (inglés/español/italiano/…).
  const langMemoryKey = `ilr_checkout_lang_${slug || "default"}`;
  const rememberedLang = (() => {
    try {
      const v = localStorage.getItem(langMemoryKey);
      return v && SUPPORTED_UI_LANGS.includes(v) ? v : null;
    } catch { return null; }
  })();
  const language = (
    slug === "patrones-ingles" || catalogItem?.adminSku === "patrones-especiales-alfabeto-combinaciones-secretas-ingles"
      // El idioma lo define la CATEGORÍA del producto (a quién enseña), no el país del comprador:
      // Patrones = hispanohablantes que aprenden inglés → español, también si viven en EE. UU.
      ? "es"
      : learnerLang && SUPPORTED_UI_LANGS.includes(learnerLang)
        ? learnerLang
        : (rememberedLang ?? siteLanguage)
  ) as typeof siteLanguage;
  useEffect(() => {
    if (!catalogItem) return;
    try { localStorage.setItem(langMemoryKey, language); } catch { /* sin almacenamiento */ }
  }, [catalogItem, language, langMemoryKey]);
  const t = getCheckoutUI(language);
  const slugUnknown = !!slug && !catalogItem && !loadingDb && dbMissing;
  const upsellsFingerprint = JSON.stringify(catalogItem?.upsells?.map((u) => [u.id, u.price, u.pricePen, u.originalPrice]) ?? []);


  // Auto-load product from URL slug (Shopify-style). Also live-syncs price/image/upsells
  // when the admin edits the catalog and pushes an update — without dropping items or state.
  useEffect(() => {
    if (!catalogItem) return;
    // Cada /checkouts/:slug corresponde a un solo producto principal. Conserva
    // únicamente ese producto y sus upsells disponibles para impedir que un
    // artículo físico o un SKU legacy de una visita anterior reaparezca aquí.
    const validIds = new Set([
      catalogItem.id,
      ...(catalogItem.upsells?.map((upsell) => upsell.id) ?? []),
    ]);
    pruneUnknown(validIds);

    const freshItems = useCheckoutPruebaStore.getState().items;
    const existing = freshItems.find((i) => i.id === catalogItem.id);
    if (!existing) {
      addItem({ ...catalogItem, quantity: 1 }, { silent: true });
    } else {
      // Same product already in cart → refresh mutable fields, force qty=1
      // (digital products are single-unit).
      syncItem(catalogItem);
      if (existing.quantity !== 1) updateQty(catalogItem.id, 1);
    }
    // Fingerprint intentionally includes price + region prices + upsell prices so
    // any admin edit refreshes the cart line immediately.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    catalogItem?.id,
    catalogItem?.price,
    catalogItem?.pricePen,
    catalogItem?.regionPrices?.latam,
    catalogItem?.regionPrices?.global,
    catalogItem?.regionPrices?.tienda,
    catalogItem?.image,
    catalogItem?.name,
    upsellsFingerprint,
    pruneUnknown,
  ]);

  // Safety net: the main product cannot be removed from the checkout. If the
  // buyer taps the trash by mistake, we re-add it automatically — silently,
  // sin ningún aviso al comprador (antes se mostraba un toast que generaba
  // confusión y no aportaba nada útil).
  useEffect(() => {
    if (!catalogItem) return;
    const hasMain = items.some((i) => i.id === catalogItem.id);
    if (hasMain) return;
    addItem({ ...catalogItem, quantity: 1 }, { silent: true });
  }, [items, catalogItem, addItem]);

  // Shopify-style abandoned checkout tracking: saves buyer info if they
  // fill name+email but leave without completing card payment.
  useAbandonedCheckoutTracker(slug, catalogItem?.name, language);

  // Fire InitiateCheckout for every /checkouts/:slug (Pixel + CAPI + funnel_events).
  // Includes product_id + value + currency so /admin/live cuenta "Continuar pago"
  // por producto para TODOS los SKUs de la tienda (no solo Hotmart).
  const initiatedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!catalogItem) return;
    const sku = catalogItem.adminSku || catalogItem.id;
    if (!sku || initiatedRef.current === sku) return;
    initiatedRef.current = sku;

    const tier = (region.tier || "global") as "peru" | "latam" | "tienda" | "global";
    const priceForTier =
      tier === "peru" && catalogItem.pricePen != null
        ? Number(catalogItem.pricePen)
        : Number(
            catalogItem.regionPrices?.[tier === "peru" ? "latam" : tier] ??
            catalogItem.price
          );
    const currency = tier === "peru" ? "PEN" : "USD";
    const cartTotal = items.reduce((sum, it) => {
      const p = tier === "peru" && it.pricePen != null
        ? Number(it.pricePen)
        : Number(it.regionPrices?.[tier === "peru" ? "latam" : tier] ?? it.price);
      return sum + p * (it.quantity || 1);
    }, 0);
    // Meta Pixel: InitiateCheckout
    // Forzamos USD para Ads (Facebook/Instagram) según requerimiento.
    // Usamos el precio USD base del tier para mantener consistencia en reportes.
    const initiateValue = catalogItem.regionPrices?.[tier === "peru" ? "latam" : tier] ?? catalogItem.price;

    trackHotmartEvent("InitiateCheckout", {
      content_name: catalogItem.name,
      content_ids: [sku],
      content_type: "product",
      value: initiateValue,
      currency: "USD",
      num_items: items.length || 1,
    });
    // GA4-style alias for the same funnel step, linked to the same SKU.
    trackBeginCheckout({
      content_name: catalogItem.name,
      content_ids: [sku],
      content_type: "product",
      value: initiateValue,
      currency: "USD",
      num_items: items.length || 1,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogItem?.adminSku, catalogItem?.id]);

  // Determine loading state: only block the UI on initial load if we don't have
  // the main product yet. Once catalogItem is present, we keep the UI visible
  // and receptive to user input, even if background syncs happen.
  const isInitialLoading = loadingDb && !catalogItem && !slugUnknown;

  if (isInitialLoading) {
    return (
      <div className="min-h-screen bg-secondary/30">
        <Helmet>
          <title>Loading Checkout... | iLingue Relax</title>
        </Helmet>
        <header className="sticky top-0 z-30 w-full bg-background/80 backdrop-blur-md border-b border-border/50 h-[44px] sm:h-[48px]">
          <div className="max-w-6xl mx-auto h-full px-4 flex items-center">
            <Skeleton className="h-6 w-32" />
          </div>
        </header>
        <div className="max-w-6xl mx-auto px-4 py-2 sm:py-4">
          <div className="grid lg:grid-cols-[1fr_380px] gap-4 lg:gap-6 items-start">
            <div className="space-y-4 lg:space-y-6">
              <Card className="p-6">
                <div className="space-y-4">
                  <Skeleton className="h-8 w-48" />
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              </Card>
              <Card className="p-6">
                <div className="space-y-4">
                  <Skeleton className="h-8 w-48" />
                  <div className="grid grid-cols-2 gap-4">
                    <Skeleton className="h-24 rounded-xl" />
                    <Skeleton className="h-24 rounded-xl" />
                  </div>
                </div>
              </Card>
            </div>
            <div className="space-y-4 lg:space-y-6">
              <Card className="p-6">
                <div className="space-y-4">
                  <Skeleton className="h-6 w-32" />
                  <div className="space-y-2">
                    <Skeleton className="h-20 w-full" />
                    <Skeleton className="h-20 w-full" />
                  </div>
                  <Skeleton className="h-8 w-full" />
                </div>
              </Card>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (slugUnknown) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-2xl font-bold">Product not found</h1>
          <p className="text-muted-foreground">
            The product <code className="px-1.5 py-0.5 rounded bg-muted">{slug}</code> is not active in the catalog.
          </p>
          <p className="text-xs text-muted-foreground">
            Verify it exists in <code>/admin/products</code> and is marked as <strong>active</strong>. The admin SKU must match the URL <code>/checkouts/&lt;sku&gt;</code>.
          </p>
          <Link to="/products" className="inline-block px-4 py-2 bg-primary text-primary-foreground rounded-md font-medium">
            View all products
          </Link>
        </div>
      </div>
    );
  }



  if (slugUnknown) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <header className="border-b bg-background/95 backdrop-blur sticky top-0 z-30">
          <div className="max-w-6xl mx-auto px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2">
            <span
              className="text-base sm:text-xl font-bold tracking-tight whitespace-nowrap"
              style={{ fontFamily: "Plus Jakarta Sans, sans-serif" }}
            >
              iLingue <span className="text-primary">Relax</span>
            </span>
          </div>
        </header>
        
        <div className="flex-1 flex items-center justify-center p-4 text-center">
          <Card className="max-w-md w-full p-8 space-y-6">
            <div className="space-y-2">
              <h1 className="text-2xl font-bold">Product not found</h1>
              <p className="text-muted-foreground">
                The product with ID <code className="bg-muted px-1 rounded">{slug}</code> does not exist or is unavailable.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <Button asChild>
                <Link to="/">Back to shop</Link>
              </Button>
              <Button variant="ghost" onClick={() => window.location.reload()}>
                Retry connection
              </Button>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  if (slugUnknown) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <header className="border-b bg-background/95 backdrop-blur sticky top-0 z-30">
          <div className="max-w-6xl mx-auto px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2">
            <span
              className="text-base sm:text-xl font-bold tracking-tight whitespace-nowrap"
              style={{ fontFamily: "Plus Jakarta Sans, sans-serif" }}
            >
              iLingue <span className="text-primary">Relax</span>
            </span>
          </div>
        </header>
        
        <div className="flex-1 flex items-center justify-center p-4 text-center">
          <Card className="max-w-md w-full p-8 space-y-6">
            <div className="space-y-2">
              <h1 className="text-2xl font-bold">Product not found</h1>
              <p className="text-muted-foreground">
                The product with ID <code className="bg-muted px-1 rounded">{slug}</code> does not exist or is unavailable.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <Button asChild>
                <Link to="/">Back to shop</Link>
              </Button>
              <Button variant="ghost" onClick={() => window.location.reload()}>
                Retry connection
              </Button>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background overflow-x-hidden max-w-full">
      <CheckoutLanguageProvider language={language}>
      <SectionErrorBoundary name="checkout-root">
        <InAppBrowserBanner />
        {loadingDb && !catalogItem && (
          <div className="max-w-6xl mx-auto px-3 sm:px-4 py-3 sm:py-5 lg:py-8 space-y-6">
            <header className="flex items-center justify-between gap-4 py-4 border-b">
              <Skeleton className="h-8 w-40" />
              <Skeleton className="h-6 w-24" />
            </header>
            <div className="grid lg:grid-cols-[minmax(0,1fr)_400px] gap-5">
              <div className="space-y-6">
                <Card className="p-6 space-y-4">
                  <Skeleton className="h-6 w-48" />
                  <div className="grid gap-4">
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                  </div>
                </Card>
                <Card className="p-6 space-y-4">
                  <Skeleton className="h-6 w-48" />
                  <div className="space-y-3">
                    <Skeleton className="h-12 w-full" />
                    <Skeleton className="h-12 w-full" />
                    <Skeleton className="h-12 w-full" />
                  </div>
                </Card>
              </div>
              <aside className="hidden lg:block space-y-6">
                <Card className="p-6 space-y-4">
                  <Skeleton className="h-6 w-32" />
                  <div className="space-y-2">
                    <Skeleton className="h-16 w-full" />
                    <Skeleton className="h-16 w-full" />
                  </div>
                  <div className="pt-4 border-t space-y-2">
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-3/4" />
                  </div>
                </Card>
              </aside>
            </div>
          </div>
        )}

        {catalogItem && (
          <>
            <Helmet>
              <title>{`Checkout · iLingue Relax · ${isPeru ? "PE" : "GLOBAL"}`}</title>
              <meta name="robots" content="noindex, nofollow" />
              <link rel="preconnect" href="https://js.stripe.com" crossOrigin="anonymous" />
              <link rel="preconnect" href="https://api.stripe.com" crossOrigin="anonymous" />
              <link rel="preconnect" href="https://m.stripe.network" crossOrigin="anonymous" />
              <link rel="preconnect" href="https://m.stripe.com" crossOrigin="anonymous" />
              <link rel="preconnect" href="https://checkout.stripe.com" crossOrigin="anonymous" />
              <link rel="preconnect" href="https://opyitzdvvurdyyyzkwwv.supabase.co" crossOrigin="anonymous" />
              <link rel="preconnect" href="https://www.paypal.com" crossOrigin="anonymous" />
              <link rel="dns-prefetch" href="https://q.stripe.com" />
              <link rel="preload" as="script" href="https://js.stripe.com/v3" crossOrigin="anonymous" />
            </Helmet>

            {/* Cuenta regresiva del cupón NEW10: apagada (el cupón se entrega por el popup de correo).
                Para volver a mostrarla, poner SHOW_OFFER_COUNTDOWN en true. */}
            {SHOW_OFFER_COUNTDOWN && !items.some((i) => i.isPhysical) && (
              <CheckoutOfferCountdown productSlug={catalogItem?.id ?? slug ?? "checkout"} language={language} />
            )}

            <header className="border-b bg-background/95 backdrop-blur sticky top-[var(--offer-bar-h,0px)] z-30">
              <div className="max-w-6xl mx-auto px-3 sm:px-4 py-1.5 sm:py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  {catalogItem?.productPath && (
                    <Link
                      to={catalogItem.productPath}
                      className="flex items-center justify-center gap-1 min-h-11 min-w-11 -ml-2 pl-2 text-[11px] sm:text-xs text-muted-foreground hover:text-primary whitespace-nowrap"
                      aria-label={t.returnToProduct || "Volver al producto"}
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{t.returnToProduct || "Volver al producto"}</span>
                    </Link>
                  )}
                  <span
                    className="text-base sm:text-xl font-bold tracking-tight whitespace-nowrap"
                    style={{ fontFamily: "Plus Jakarta Sans, sans-serif" }}
                  >
                    iLingue <span className="text-primary">Relax</span>
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-muted-foreground whitespace-nowrap">
                  <Lock className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                  <span className="hidden sm:inline font-medium">
                    {isPeru ? t.stripeSslMP : t.stripeSSL}
                  </span>
                  <span className="sm:hidden font-medium">SSL</span>
                </div>
              </div>
            </header>

            <MobileOrderSummarySticky slug={catalogItem?.id} />

            <div className="max-w-6xl min-w-0 mx-auto px-3 sm:px-4 py-2 sm:py-4 lg:py-6 pb-24 lg:pb-6 grid lg:grid-cols-[minmax(0,1fr)_400px] gap-4 lg:gap-6">
              <div className="min-w-0 space-y-3 sm:space-y-4">
                {items.some(i => i.isPhysical) && items.some(i => !i.isPhysical) && (
                  <div className="bg-amber-50 dark:bg-amber-900/10 border border-amber-200 dark:border-amber-900/30 rounded-xl p-4 flex gap-3 items-start">
                    <Package className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div className="text-sm text-amber-900 dark:text-amber-200">
                      <p className="font-bold">Mixed Order</p>
                      <p>Your cart contains physical and digital products. Digital access is instant after payment, while physical items require shipping details.</p>
                    </div>
                  </div>
                )}
                <div className="bg-emerald-50 dark:bg-emerald-900/10 border border-emerald-200 dark:border-emerald-900/30 rounded-xl p-3 flex gap-2.5 items-center mb-1">
                  <BadgeCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  <p className="text-[11px] sm:text-xs text-emerald-900 dark:text-emerald-100 font-medium leading-tight">
                    {(() => {
                      // Mismo cuadro, mismo alto — solo cambia el texto según
                      // el país real del visitante (sin agregar scroll). Si
                      // todavía no se detecta el país, se usa el genérico.
                      const countryName = (() => {
                        try { return new Intl.DisplayNames([language], { type: "region" }).of((region.country || "").toUpperCase()); } catch { return undefined; }
                      })() || getCountryInfo(region.country)?.name;
                      if (!countryName) return t.verifiedReviewNotice;
                      return language === "en"
                        ? `Verified buyers in ${countryName}: ⭐⭐⭐⭐⭐ 5.0/5.0. Fast digital delivery, no delays.`
                        : language === "pt"
                        ? `Compradores verificados no(a) ${countryName}: ⭐⭐⭐⭐⭐ 5.0/5.0. Entrega digital rápida, sem atrasos.`
                        : language === "fr"
                        ? `Acheteurs vérifiés en ${countryName} : ⭐⭐⭐⭐⭐ 5.0/5.0. Livraison numérique rapide, sans délai.`
                        : language === "it"
                        ? `Acquirenti verificati in ${countryName}: ⭐⭐⭐⭐⭐ 5.0/5.0. Consegna digitale rapida, senza ritardi.`
                        : `Compradores verificados en ${countryName}: ⭐⭐⭐⭐⭐ 5.0/5.0. Envío digital rápido, sin demoras.`;
                    })()}
                  </p>
                </div>

                {expressReady && (
                <SectionErrorBoundary name="express-checkout">
                  <Suspense fallback={null}>
                    <ExpressCheckoutBox language={language} />
                  </Suspense>
                </SectionErrorBoundary>
                )}

                <SectionErrorBoundary name="buyer-info">
                  <div id="buyer-info-section">
                    <BuyerInfoForm />
                  </div>
                </SectionErrorBoundary>

                {/* Orden del checkout (a pedido de la dueña): datos → método de pago → «Agrega a tu pedido y ahorra» (upsell) → botón de pagar.
                    El Pago rápido sigue arriba. El upsell se muestra dentro de PaymentMethodsGroup (`upsellSlot`), justo antes del botón de pagar. */}
                <div id="payment-methods-section">
                  <SectionErrorBoundary name="payment-methods">
                    <Suspense
                      fallback={
                        <div className="py-8 flex items-center justify-center text-sm text-muted-foreground gap-2">
                          <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                          Cargando métodos de pago…
                        </div>
                      }
                    >
                      <PaymentMethodsGroup parentSku={catalogItem?.adminSku ?? catalogItem?.id ?? slug ?? null} upsellSlot={upsellSlot} />
                    </Suspense>
                  </SectionErrorBoundary>
                </div>


                {/* Testimonios solo en computadora: en celular alargan mucho
                    la página justo después del botón de pago y bajan la
                    conversión (la mayoría del tráfico es móvil). */}
                <div className="hidden lg:block">
                  <SectionErrorBoundary name="checkout-testimonials">
                    <CheckoutTestimonials />
                  </SectionErrorBoundary>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1">
                  {(() => {
                    const L = TRUST_COPY[language as keyof typeof TRUST_COPY] ?? TRUST_COPY.es;
                    const cell = "flex flex-col items-center gap-0.5 rounded-xl border border-emerald-200/70 bg-emerald-50/60 px-1.5 py-2 text-center dark:border-emerald-900/50 dark:bg-emerald-950/20";
                    return (
                      <>
                        <div className={cell}>
                          <ShieldCheck className="w-4 h-4 text-emerald-600" />
                          <span className="text-xs font-bold leading-tight text-foreground">{L.secureTitle}</span>
                          <span className="text-[11px] leading-tight text-muted-foreground">{L.secureSub}</span>
                        </div>
                        <div className={cell}>
                          <BadgeCheck className="w-4 h-4 text-emerald-600" />
                          <span className="text-xs font-bold leading-tight text-foreground">{L.guaranteeTitle}</span>
                          <span className="text-[11px] leading-tight text-muted-foreground">{L.guaranteeSub}</span>
                        </div>
                        <a href={buildSupportUrl({ language, country: (region.country || "").toUpperCase(), reason: "question" })} target="_blank" rel="noopener noreferrer" className={cn(cell, "hover:border-emerald-400")}>
                          <MessageCircle className="w-4 h-4 text-emerald-600" />
                          <span className="text-xs font-bold leading-tight text-foreground">{L.supportTitle}</span>
                          <span className="text-[11px] leading-tight text-muted-foreground">{L.supportSub}</span>
                        </a>
                      </>
                    );
                  })()}
                </div>
              </div>

              <aside className="hidden lg:block lg:sticky lg:top-24 lg:self-start space-y-6">
                <SectionErrorBoundary name="order-summary-desktop" extra={{ slug: catalogItem?.id }}>
                  <OrderSummary mainProductId={catalogItem?.id} />
                </SectionErrorBoundary>

                <div className="bg-card border border-border rounded-2xl p-6 shadow-sm">
                  <div className="flex items-center gap-2 mb-4">
                    <Lock className="w-5 h-5 text-primary" />
                    <h3 className="font-bold text-lg">{language === "en" ? "Secure Checkout" : language === "fr" ? "Paiement sécurisé" : language === "it" ? "Pagamento sicuro" : language === "pt" ? "Checkout seguro" : "Checkout Seguro"}</h3>
                  </div>
                  <div className="pt-6 border-t border-border/50">
                    <p className="text-xs text-muted-foreground mb-3 font-medium uppercase tracking-wider">
                      {language === "en" ? "Accepted payment methods:" : language === "fr" ? "Moyens de paiement acceptés :" : language === "it" ? "Metodi di pagamento accettati:" : language === "pt" ? "Métodos de pagamento aceitos:" : "Métodos de pago aceptados:"}
                    </p>
                    <PaymentLogos />
                  </div>
                </div>
              </aside>
            </div>

            <StickyPayCTA />
            <ExitIntentCouponPopup language={language} />
          </>

        )}
      </SectionErrorBoundary>
      </CheckoutLanguageProvider>
    </div>
  );
}

