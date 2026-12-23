import { ensureVisitorCountry } from "@/lib/euConsent";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useLocation, useParams } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import React, { Suspense, useEffect } from "react";
import { lazyWithRetry as lazy } from "@/lib/lazyWithRetry";
import { useCartSync } from "@/hooks/useCartSync";
import { useCartCatalogValidator } from "@/hooks/useCartCatalogValidator";
import { ProductViewTracker } from "@/components/ProductViewTracker";
import { I18nProvider } from "@/i18n/I18nContext";
import { invokeInBackground } from "@/lib/supabaseLazy";
import { LivePricesProvider } from "@/lib/livePrices";
import { getClientId, initClientIdSync } from "@/lib/clientId";
import { captureMetaClickId, captureAdCampaign } from "@/lib/metaAttribution";
import { isInternalTraffic } from "@/hooks/useMetaPixel";
import { PAGE_SHELLS } from "@/lib/pageShell";
import { isPatronesSnapshotCover, PATRONES_FAST_COVER_URL, PATRONES_PRODUCT_SLUG, PATRONES_MOBILE_COVER_URL, PATRONES_COVER_SRCSET, PATRONES_COVER_SIZES } from "@/lib/patronesCover";
import { patronesShellHtml, patronesShellImg } from "@/lib/patronesHero";
import { getPatronesConnection, isPatronesConstrainedConnection } from "@/lib/patronesNetwork";
import { readCachedCover } from "@/lib/coverImage";

const Toaster = React.lazy(() => import("@/components/ui/toaster").then((m) => ({ default: m.Toaster })));
const Index = lazy(() => import("./pages/Index"));
import { CookieConsent } from "@/components/CookieConsent";
const EmailSubscribePopup = lazy(() => import("@/components/EmailSubscribePopup").then((m) => ({ default: m.EmailSubscribePopup })));

// Monta contenido secundario cuando el navegador está libre (no compite con la carga de la página).
const IdleMount = ({ children, timeout = 2500 }: { children: React.ReactNode; timeout?: number }) => {
  const [ready, setReady] = React.useState(false);
  useEffect(() => {
    const w = window as typeof window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (typeof w.requestIdleCallback === "function") {
      const id = w.requestIdleCallback(() => setReady(true), { timeout });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(() => setReady(true), 1500);
    return () => window.clearTimeout(t);
  }, [timeout]);
  return ready ? <>{children}</> : null;
};

import { BrevoChatToggle } from "@/components/BrevoChatToggle";
import AdminSubdomainGate from "@/components/admin/AdminSubdomainGate";
import { AutoTranslate } from "@/components/AutoTranslate";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";

const Products = lazy(() => import("./pages/Products"));
const Product5000 = lazy(() => import("./pages/Product5000"));
const Product8000 = lazy(() => import("./pages/Product8000"));
const Product5000Book = lazy(() => import("./pages/Product5000Book"));
const Product8000Book = lazy(() => import("./pages/Product8000Book"));
const ProductSpanish5000 = lazy(() => import("./pages/ProductSpanish5000"));
const ProductSpanish5000Digital = lazy(() => import("./pages/ProductSpanish5000Digital"));
const ProductSpanish3000VerbsBook = lazy(() => import("./pages/ProductSpanish3000VerbsBook"));
const ProductSpanishGrammarPatterns = lazy(() => import("./pages/ProductSpanishGrammarPatterns"));
const ProductSpanish1000Verbs = lazy(() => import("./pages/ProductSpanish1000Verbs"));
const ProductSpanish500Questions = lazy(() => import("./pages/ProductSpanish500Questions"));
const Product1000Verbos = lazy(() => import("./pages/Product1000Verbos"));
const Product500Preguntas = lazy(() => import("./pages/Product500Preguntas"));

const ProductPatronesEspeciales = lazy(() => import("./pages/ProductPatronesEspeciales"));
const ProductInglesIngenieriaCivil = lazy(() => import("./pages/ProductInglesIngenieriaCivil"));
const ProductPuppyPlanner = lazy(() => import("./pages/ProductPuppyPlanner"));
const ProductCoreanoRelax = lazy(() => import("./pages/ProductCoreanoRelax"));
const ProductCoreano100Mapas = lazy(() => import("./pages/ProductCoreano100Mapas"));
const ProductComparisonSpanish = lazy(() => import("./pages/ProductComparisonSpanish"));
// Páginas de descarga heredadas eliminadas: ahora todo pasa por /mi-descarga?t=<token>

const MiDescarga = lazy(() => import("./pages/MiDescarga"));
const ProductEstructurasGramaticalesIngles = lazy(() => import("./pages/ProductEstructurasGramaticalesIngles"));
const VistaPreviaPatrones = lazy(() => import("./pages/VistaPreviaPatrones"));
const VistaPreviaCoreano = lazy(() => import("./pages/VistaPreviaCoreano"));
const PaymentSuccess = lazy(() => import("./pages/PaymentSuccess"));
const HotmartSuccess = lazy(() => import("./pages/HotmartSuccess"));
const HotmartPending = lazy(() => import("./pages/HotmartPending"));
const HotmartCreditPending = lazy(() => import("./pages/HotmartCreditPending"));
const AboutPage = lazy(() => import("./pages/AboutPage"));
const CradyStoryPage = lazy(() => import("./pages/CradyStoryPage"));
const ContactPage = lazy(() => import("./pages/ContactPage"));
const FAQPage = lazy(() => import("./pages/FAQPage"));
const PrivacyPage = lazy(() => import("./pages/PrivacyPage"));
const TermsPage = lazy(() => import("./pages/TermsPage"));
const CopyrightPage = lazy(() => import("./pages/CopyrightPage"));
const TrademarkPage = lazy(() => import("./pages/TrademarkPage"));
const LicensesPage = lazy(() => import("./pages/LicensesPage"));
const ShippingPage = lazy(() => import("./pages/ShippingPage"));
const ReturnsPage = lazy(() => import("./pages/ReturnsPage"));
const Blog = lazy(() => import("./pages/Blog"));
const BlogPost = lazy(() => import("./pages/BlogPost"));
const NotFound = lazy(() => import("./pages/NotFound"));
const AdminReviews = lazy(() => import("./pages/AdminReviews"));

const AdminSEO = lazy(() => import("./pages/AdminSEO"));
const AdminIndexing = lazy(() => import("./pages/AdminIndexing"));


const AdminHome = lazy(() => import("./pages/AdminHome"));
const AdminLive = lazy(() => import("./pages/AdminLive"));
const AdminCheckoutMethods = lazy(() => import("./pages/AdminCheckoutMethods"));
const AdminBinanceConfig = lazy(() => import("./pages/AdminBinanceConfig"));
const AdminDlocal = lazy(() => import("./pages/AdminDlocal"));
const AdminManualPayments = lazy(() => import("./pages/AdminManualPayments"));
const AdminProducts = lazy(() => import("./pages/AdminProducts"));
const AdminProductEdit = lazy(() => import("./pages/AdminProductEdit"));
const AdminMonedas = lazy(() => import("./pages/AdminMonedas"));
const AdminEmailTest = lazy(() => import("./pages/AdminEmailTest"));
const AdminPhysicalOrders = lazy(() => import("./pages/AdminPhysicalOrders"));

const AdminPurchasesStatus = lazy(() => import("./pages/AdminPurchasesStatus"));
const AdminMetaCompras = lazy(() => import("./pages/AdminMetaCompras"));
const AdminCheckoutAbuse = lazy(() => import("./pages/AdminCheckoutAbuse"));
const AdminPaymentErrors = lazy(() => import("./pages/AdminPaymentErrors"));


const AdminNewsletterDrip = lazy(() => import("./pages/AdminNewsletterDrip"));
const AdminLaunches = lazy(() => import("./pages/AdminLaunches"));
const AdminAudiences = lazy(() => import("./pages/AdminAudiences"));
const AdminMarketingHub = lazy(() => import("./pages/AdminMarketingHub"));


const AdminGa4Compare = lazy(() => import("./pages/AdminGa4Compare"));
const AdminBotReport = lazy(() => import("./pages/AdminBotReport"));
const AdminEmailRules = lazy(() => import("./pages/AdminEmailRules"));
const AdminAnalytics = lazy(() => import("./pages/AdminAnalytics"));
const AdminSimple = lazy(() => import("./pages/AdminSimple"));
const AdminSecurityAudit = lazy(() => import("./pages/AdminSecurityAudit"));

const ProductDynamic = lazy(() => import("./pages/ProductDynamic"));
const LandingVentasSEO = lazy(() => import("./pages/LandingVentasSEO.tsx"));
const LearnCategory = lazy(() => import("./pages/LearnCategory"));

// Solo para /admin: los clientes no descargan ni la puerta del panel ni los tooltips.
const AdminGate = React.lazy(() => import("@/components/admin/AdminShell"));
const DejarResena = lazy(() => import("./pages/DejarResena"));
const AmazonRedirect = lazy(() => import("./pages/AmazonRedirect"));
const Checkout = lazy(() => import("./pages/Checkout"));
const CheckoutReturn = lazy(() => import("./pages/CheckoutReturn"));
const CheckoutSuccess = lazy(() => import("./pages/CheckoutSuccess"));
const CheckoutFailure = lazy(() => import("./pages/CheckoutFailure"));
const CheckoutPending = lazy(() => import("./pages/CheckoutPending"));
const CheckoutPendienteManual = lazy(() => import("./pages/CheckoutPendienteManual"));
const RecoverCart = lazy(() => import("./pages/RecoverCart"));
const OrderStatus = lazy(() => import("./pages/OrderStatus"));

const queryClient = new QueryClient();

const CartSyncEffects = () => {
  useCartSync();
  useCartCatalogValidator();
  return null;
};

// El panel /admin no usa carrito, chat ni popups de la tienda: no se montan allí
// para que el admin abra más rápido y no haga consultas de más.
const useIsAdminPath = () => useLocation().pathname.startsWith("/admin");

const CartSyncWrapper = ({ children }: { children: React.ReactNode }) => {
  const isAdmin = useIsAdminPath();
  return <>{!isAdmin && <CartSyncEffects />}{children}</>;
};

const PublicOnly = ({ children }: { children: React.ReactNode }) => {
  const isAdmin = useIsAdminPath();
  return isAdmin ? null : <>{children}</>;
};

const FUNNEL_SESSION_KEY = "ilr_funnel_sid";
const FUNNEL_SESSION_TOUCHED_KEY = "ilr_funnel_sid_touched";
const FUNNEL_REF_KEY = "ilr_funnel_ref";
const SESSION_TIMEOUT_MS = 30 * 60 * 1000;
const getSid = () => {
  try {
    const now = Date.now();
    let sid = localStorage.getItem(FUNNEL_SESSION_KEY);
    const lastSeen = Number(localStorage.getItem(FUNNEL_SESSION_TOUCHED_KEY) || "0");
    if (!sid || !lastSeen || now - lastSeen > SESSION_TIMEOUT_MS) {
      sid = `${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
      localStorage.setItem(FUNNEL_SESSION_KEY, sid);
    }
    localStorage.setItem(FUNNEL_SESSION_TOUCHED_KEY, String(now));
    return sid;
  } catch { return "anon"; }
};

const getAttributionReferrer = () => {
  try {
    const params = new URLSearchParams(window.location.search);
    const utmSource = params.get("utm_source");
    if (utmSource) {
      const ref = `utm:${utmSource}:${params.get("utm_campaign") || ""}`;
      localStorage.setItem(FUNNEL_REF_KEY, ref);
      return ref;
    }
    const saved = localStorage.getItem(FUNNEL_REF_KEY);
    if (saved) return saved;
    const referrer = document.referrer || null;
    if (referrer) {
      const refHost = new URL(referrer).hostname.replace(/^www\./, "");
      const ownHost = window.location.hostname.replace(/^www\./, "");
      if (refHost !== ownHost && !refHost.includes("lovable")) {
        localStorage.setItem(FUNNEL_REF_KEY, referrer);
        return referrer;
      }
    }
  } catch { /* noop */ }
  return null;
};

const RouteTracker = () => {
  const location = useLocation();
  useEffect(() => { initClientIdSync(); ensureVisitorCountry(); }, []);
  // Captura el fbclid del anuncio en cualquier página (home, blog, productos).
  useEffect(() => { captureMetaClickId(); captureAdCampaign(); }, [location.search]);
  useEffect(() => {

    if (location.pathname.startsWith("/admin")) return;
    // Visitas del propio admin / pruebas: no cuentan como visitante en Live.
    if (isInternalTraffic()) return;
    try {
      invokeInBackground("log-funnel-event", {
        body: {
          event_name: "PageView",
          session_id: getSid(),
          client_id: getClientId(),
          page_path: location.pathname,
          country: localStorage.getItem("ilr_country"),
          referrer: getAttributionReferrer(),
          // El proxy del backend puede quitar el user-agent: lo mandamos también aquí (si no, se cuenta como bot).
          ua: typeof navigator !== "undefined" ? navigator.userAgent : null,
        },
      });
    } catch (_) { /* noop */ }
  }, [location.pathname]);
  return null;
};

// Mismo esqueleto que el de index.html (#app-shell): al cargar una página no se pasa a una pantalla en blanco con
// un círculo, sino que la maqueta ya visible se mantiene hasta que aparece el contenido real.
const PageFallback = () => {
  const { pathname } = useLocation();
  const isPatrones = pathname === `/products/${PATRONES_PRODUCT_SLUG}`;
  const cached = isPatrones ? readCachedCover(PATRONES_PRODUCT_SLUG) : null;
  const customCover = cached && !isPatronesSnapshotCover(cached);
  const constrained = isPatronesConstrainedConnection(getPatronesConnection());
  const cover = customCover ? cached : constrained ? PATRONES_MOBILE_COVER_URL : PATRONES_FAST_COVER_URL;
  const variant = pathname.startsWith("/admin") ? "r-admin" : /^\/checkouts\/(?!success|return|failure|pending|pendiente)/.test(pathname) ? "r-checkout" : undefined;
  if (variant) {
    return (
      <div id="app-shell" className={variant} aria-hidden="true">
        <div className="bar"><span className="logo">iLingue <b>Relax</b></span></div>
        <div className="adm"><div className="side"><i /><i /><i /><i /><i /><i /><i /></div><div className="main"><i className="t" /><div className="row"><i /><i /><i /><i /></div><i className="big" /></div></div>
        <div className="chk"><i className="sum" /><i className="in" /><i className="in" /><i className="pay" /><i className="pay" /><i className="pay" /></div>
      </div>
    );
  }
  const pageShell = PAGE_SHELLS[pathname.replace(/\/$/, "")];
  if (pageShell) return <div id="app-shell" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pageShell }} />;
  if (isPatrones) {
    // Igual que la pantalla del HTML inicial: el título y los bonos no desaparecen mientras baja el código de la página.
    const img = !customCover && !constrained ? patronesShellImg(cover, PATRONES_COVER_SRCSET, PATRONES_COVER_SIZES) : patronesShellImg(cover);
    return <div id="app-shell" aria-hidden="true" dangerouslySetInnerHTML={{ __html: patronesShellHtml(img) }} />;
  }
  return (
    <div id="app-shell" aria-hidden="true">
      <div className="bar"><span className="logo">iLingue <b>Relax</b></span></div>
      <div className="box" />
      <div className="line" />
      <div className="line s" />
    </div>
  );
};

const CheckoutSlugRedirect = () => {
  const { slug } = useParams();
  return <Navigate to={slug ? `/checkouts/${slug}` : "/checkouts"} replace />;
};

const RouteErrorBoundary = ({ children }: { children: React.ReactNode }) => {
  const location = useLocation();
  return <AppErrorBoundary resetKey={location.pathname}>{children}</AppErrorBoundary>;
};



const App = () => (
  <HelmetProvider>
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
          <LivePricesProvider>
            <Suspense fallback={null}><Toaster /></Suspense>
            <Sonner />
            <BrowserRouter>
            <RouteErrorBoundary>
              <CartSyncWrapper>
                <AdminSubdomainGate />
                <RouteTracker />
                <PublicOnly><ProductViewTracker /></PublicOnly>
                <AutoTranslate />
                <PublicOnly><BrevoChatToggle /></PublicOnly>
                <PublicOnly><CookieConsent /></PublicOnly>
                <PublicOnly><IdleMount><Suspense fallback={null}><EmailSubscribePopup /></Suspense></IdleMount></PublicOnly>
                
                <Suspense fallback={<PageFallback />}>
                  <Routes>
                  <Route path="/" element={<Index />} />
                  <Route path="/metodo" element={<LandingVentasSEO />} />
                  <Route path="/products" element={<Products />} />
                  <Route path="/aprender" element={<LearnCategory />} />
                  <Route path="/aprender/:pair" element={<LearnCategory />} />
                  <Route path="/learn" element={<Navigate to="/aprender" replace />} />
                  <Route path="/learn/:pair" element={<LearnCategory />} />
                  <Route path="/products/5-000-palabras-en-ingles-con-pronunciacion-espanol-y-fonetica-uk-usa" element={<Product5000 />} />
                  <Route path="/products/8-000-palabras-en-ingles-con-pronunciacion-espanol-y-fonetica-uk-usa" element={<Product8000 />} />
                  <Route path="/products/5-000-palabras-libro-fisico" element={<Product5000Book />} />
                  <Route path="/products/8-000-palabras-libro-fisico" element={<Product8000Book />} />
                  <Route path="/products/5-000-spanish-words-with-english-pronunciation-physical" element={<ProductSpanish5000 />} />
                  <Route path="/products/5-000-spanish-words-with-english-pronunciation" element={<ProductComparisonSpanish />} />
                  <Route path="/products/5-000-words-spanish-with-pronunciation-english-nwna" element={<ProductSpanish5000Digital />} />
                  {/* "5-000-spanish-words-with-english-pronunciation-digital" ya NO tiene
                      una ruta propia aquí a propósito: cae en el catch-all /products/:slug
                      de más abajo, que renderiza ProductDynamic — el mismo componente que
                      usa "cmb7", con el mismo diseño y todas las mejoras de conversión ya
                      aplicadas. El SKU en el admin ya coincide exacto con este slug. */}
                  {/* Landing propia de Spanish Relax (digital, inglés): misma lógica de precio y compra, página dedicada. */}
                  <Route path="/products/5-000-spanish-words-with-english-pronunciation-digital" element={<ProductDynamic forcedSlug="5-000-spanish-words-with-english-pronunciation-digital" />} />
                  <Route path="/products/3-000-spanish-verbs-mastery-physical-book-preorder" element={<ProductSpanish3000VerbsBook />} />
                  <Route path="/products/spanish-grammar-patterns-a1-c1-mastery-preorder" element={<ProductSpanishGrammarPatterns />} />
                  <Route path="/products/1-000-verbs-in-spanish-past-present-future-with-english-pronunciation" element={<ProductSpanish1000Verbs />} />
                  <Route path="/products/500-questions-in-spanish-with-english-pronunciation" element={<ProductSpanish500Questions />} />
                  <Route path="/products/1-000-verbos-esenciales-en-ingles-presente-pasado-futuro-con-pronunciacion" element={<Product1000Verbos />} />
                  <Route path="/products/500-preguntas-en-ingles-con-pronunciacion-para-hispanohablantes" element={<Product500Preguntas />} />
                  
                  <Route path="/products/patrones-especiales-alfabeto-combinaciones-secretas-ingles" element={<ProductPatronesEspeciales />} />
                  <Route path="/products/1-000-palabras-ingles-mas-utilizadas-en-ingenieria-civil-n6mm" element={<ProductInglesIngenieriaCivil />} />
                  <Route path="/products/puppy-planner" element={<ProductPuppyPlanner />} />
                  <Route path="/products/100-mapas-mentales-para-aprender-coreano-hangul-c1" element={<ProductCoreano100Mapas />} />
                  <Route path="/products/1-000-palabras-esenciales-para-aprender-coreano" element={<ProductCoreanoRelax />} />
                 <Route path="/descarga/coreano-100-mapas" element={<Navigate to="/mi-descarga" replace />} />
                <Route path="/descarga/patrones-ingles" element={<Navigate to="/mi-descarga" replace />} />
                 <Route path="/descarga/8000-ingles" element={<Navigate to="/mi-descarga" replace />} />

                 <Route path="/mi-descarga" element={<MiDescarga />} />
                  <Route path="/products/estructuras-gramaticales-ingles-a1-c1" element={<ProductEstructurasGramaticalesIngles />} />
                  <Route path="/vista-previa/patrones-especiales" element={<VistaPreviaPatrones />} />
                  <Route path="/vista-previa/coreano-100-mapas-mentales" element={<VistaPreviaCoreano />} />
                  <Route path="/vista-previa/coreano-1000-palabras" element={<VistaPreviaCoreano />} />
                  <Route path="/payment-success" element={<PaymentSuccess />} />
                  <Route path="/hotmart-success" element={<HotmartSuccess />} />
                  <Route path="/hotmart-pending" element={<HotmartPending />} />
                  <Route path="/hotmart-credit-pending" element={<HotmartCreditPending />} />
                  <Route path="/sobre-nosotros" element={<AboutPage />} />
                  <Route path="/historia-de-crady" element={<CradyStoryPage />} />
                  <Route path="/contacto" element={<ContactPage />} />
                  <Route path="/contact" element={<Navigate to="/contacto" replace />} />
                  <Route path="/about" element={<Navigate to="/sobre-nosotros" replace />} />

                  <Route path="/faq" element={<FAQPage />} />
                  <Route path="/privacidad" element={<PrivacyPage />} />
                  <Route path="/condiciones" element={<TermsPage />} />
                  <Route path="/copyright" element={<CopyrightPage />} />
                  <Route path="/trademark" element={<TrademarkPage />} />
                  <Route path="/aviso-trademark" element={<TrademarkPage />} />
                  <Route path="/licencias-y-avisos-legales" element={<LicensesPage />} />
                  <Route path="/licenses" element={<LicensesPage />} />
                  <Route path="/envios-y-entregas" element={<ShippingPage />} />
                  <Route path="/shipping-and-delivery" element={<ShippingPage />} />
                  <Route path="/devoluciones-y-reembolsos" element={<ReturnsPage />} />
                  <Route path="/returns-and-refunds" element={<ReturnsPage />} />
                  <Route path="/blog" element={<Blog />} />
                  <Route path="/blog/:slug" element={<BlogPost />} />
                  <Route path="/dejar-resena" element={<DejarResena />} />
                  <Route path="/admin" element={<AdminGate><AdminHome /></AdminGate>} />
                  <Route path="/admin/live" element={<AdminGate><AdminLive /></AdminGate>} />
                  <Route path="/admin/reviews" element={<AdminGate><AdminReviews /></AdminGate>} />
                  
                  <Route path="/admin/seo" element={<AdminGate><AdminSEO /></AdminGate>} />
                  <Route path="/admin/indexing" element={<AdminGate><AdminIndexing /></AdminGate>} />

                  
                  
                  <Route path="/admin/checkout-methods" element={<AdminGate><AdminCheckoutMethods /></AdminGate>} />
                  <Route path="/admin/binance-config" element={<AdminGate><AdminBinanceConfig /></AdminGate>} />
                  <Route path="/admin/dlocal" element={<AdminGate><AdminDlocal /></AdminGate>} />
                  <Route path="/admin/manual-payments" element={<AdminGate><AdminManualPayments /></AdminGate>} />
                  <Route path="/admin/productos" element={<AdminGate><AdminProducts /></AdminGate>} />
                  <Route path="/admin/productos/:sku" element={<AdminGate><AdminProductEdit /></AdminGate>} />
                  <Route path="/admin/monedas" element={<AdminGate><AdminMonedas /></AdminGate>} />
                  <Route path="/admin/orders" element={<AdminGate><AdminEmailTest /></AdminGate>} />
                  <Route path="/admin/orders-physical" element={<AdminGate><AdminPhysicalOrders /></AdminGate>} />
                  
                  <Route path="/admin/purchases-status" element={<AdminGate><AdminPurchasesStatus /></AdminGate>} />
                  <Route path="/admin/meta-compras" element={<AdminGate><AdminMetaCompras /></AdminGate>} />
                  <Route path="/admin/checkout-abuse" element={<AdminGate><AdminCheckoutAbuse /></AdminGate>} />
                  <Route path="/admin/payment-errors" element={<AdminGate><AdminPaymentErrors /></AdminGate>} />
                  <Route path="/admin/email-rules" element={<AdminGate><AdminEmailRules /></AdminGate>} />
                  
                  
                  <Route path="/admin/newsletter-drip" element={<AdminGate><AdminNewsletterDrip /></AdminGate>} />
                  <Route path="/admin/lanzamientos" element={<AdminGate><AdminLaunches /></AdminGate>} />
                  <Route path="/admin/audiencias" element={<AdminGate><AdminAudiences /></AdminGate>} />
                  <Route path="/admin/marketing-drips" element={<AdminGate><AdminMarketingHub /></AdminGate>} />

                  
                  <Route path="/admin/ga4-compare" element={<AdminGate><AdminGa4Compare /></AdminGate>} />
                  <Route path="/admin/bot-report" element={<AdminGate><AdminBotReport /></AdminGate>} />
                  <Route path="/admin/analytics" element={<AdminGate><AdminAnalytics /></AdminGate>} />
                  <Route path="/admin/simple" element={<AdminGate><AdminSimple /></AdminGate>} />
                  <Route path="/admin/seguridad" element={<AdminGate><AdminSecurityAudit /></AdminGate>} />
                  
                  <Route path="/admin/checkouts" element={<Navigate to="/admin" replace />} />
                  <Route path="/checkouts" element={<NotFound />} />
                  <Route path="/checkouts/:slug" element={<Checkout />} />
                  <Route path="/checkout" element={<NotFound />} />
                  <Route path="/checkout/:slug" element={<CheckoutSlugRedirect />} />
                  <Route path="/checkouts/prueba-1" element={<NotFound />} />
                  <Route path="/checkouts/return" element={<CheckoutReturn />} />
                  <Route path="/checkouts/success" element={<CheckoutSuccess />} />
                  <Route path="/checkouts/failure" element={<CheckoutFailure />} />
                  <Route path="/checkouts/pending" element={<CheckoutPending />} />
                  <Route path="/checkouts/pendiente-manual" element={<CheckoutPendienteManual />} />
                  <Route path="/recuperar-carrito" element={<RecoverCart />} />
                  <Route path="/mi-pedido" element={<OrderStatus />} />
                  <Route path="/order-status" element={<OrderStatus />} />
                  {/* Unificado: todo el seguimiento vive en /mi-pedido */}
                  <Route path="/mi-transaccion" element={<Navigate to="/mi-pedido" replace />} />
                  <Route path="/transaction-status" element={<Navigate to="/mi-pedido" replace />} />
                  <Route path="/amazon" element={<AmazonRedirect />} />
                  {/* Dynamic product page — catches any /products/:slug not matched above (products created in /admin/productos). */}
                  <Route path="/products/:slug" element={<ProductInglesIngenieriaCivil />} />
                  {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
                  <Route path="*" element={<NotFound />} />
                  </Routes>
                </Suspense>
              </CartSyncWrapper>
            </RouteErrorBoundary>
          </BrowserRouter>
          </LivePricesProvider>
      </QueryClientProvider>
    </I18nProvider>
  </HelmetProvider>
);

export default App;
