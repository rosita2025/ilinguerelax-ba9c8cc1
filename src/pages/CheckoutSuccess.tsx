import { useEffect, useRef, useState } from "react";
import { savesCardForFutureUse } from "@/lib/cardSaving";
import { useSearchParams, Link } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { CheckCircle2, Mail, MessageCircle, ShoppingBag, Package, Download, Gift } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCheckoutPruebaStore, calcTotals, itemPrice } from "@/stores/checkoutStore";
import { useRegionTier } from "@/hooks/useRegionTier";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/i18n/I18nContext";
import { buildPaidSupportUrl } from "@/lib/support";
import { getCheckoutStrings } from "@/i18n/checkoutStatus";
import { useToast } from "@/hooks/use-toast";
import { trackHotmartEvent } from "@/hooks/useMetaPixel";
import { loadCheckoutProduct } from "@/lib/checkoutProductCache";
import { getStripeEnvironment } from "@/lib/stripe";

interface UpsellOffer {
  id: string;
  name: string;
  price: number;
  originalPrice?: number;
  image: string;
}

interface DeliveryItem {
  sku: string;
  name: string;
  cover_image_url: string | null;
  available: boolean;
  bonus_count: number;
}


export default function CheckoutSuccess() {
  const [sp] = useSearchParams();
  const paymentId = sp.get("payment_id") || sp.get("collection_id") || sp.get("session_id");
  const status = sp.get("status") || sp.get("collection_status") || "approved";
  const externalRef = sp.get("external_reference") || sp.get("preference_id");
  const paypalToken = sp.get("token") || sp.get("PayerID");
  // dLocal Go vuelve por /checkouts/return, que ya confirmó el pago contra la
  // API y redirige aquí con ?provider=dlocal&order=ILR-DL-xxx. Sin este caso el
  // comprador de dLocal caía en la pantalla "confirmación privada" y nunca veía
  // sus descargas.
  const dlocalOrder = (sp.get("provider") || "").toLowerCase() === "dlocal" ? sp.get("order") : null;
  // PayPal directo vuelve con ?provider=paypal&order=ILR-PP-xxx (el servidor ya confirmó el cobro).
  const paypalOrder = (sp.get("provider") || "").toLowerCase() === "paypal" ? sp.get("order") : null;
  const provider = dlocalOrder
    ? "dlocalgo"
    : paypalOrder
    ? "paypal"
    : sp.get("session_id")
    ? "stripe"
    : (paypalToken || sp.get("paypal_order"))
    ? "paypal"
    : sp.get("payment_id") || sp.get("collection_id")
    ? "mercadopago"
    : "unknown";


  const store = useCheckoutPruebaStore();
  const region = useRegionTier();
  // Snapshot items/buyer/totals at mount — the effect below clears the cart
  // after sending the confirmation email, and we still want the summary shown.
  const [snapshot] = useState(() => ({
    items: store.items,
    buyer: store.buyer,
    couponPercent: store.couponPercent,
    coupon: store.coupon,
  }));
  const items = snapshot.items;
  const buyer = snapshot.buyer;
  const couponPercent = snapshot.couponPercent;
  const coupon = snapshot.coupon;
  const clear = store.clear;
  const { subtotal, discount, total } = calcTotals(items, couponPercent, region.tier);
  const sentRef = useRef(false);
  const { language } = useI18n();
  const t = getCheckoutStrings(language);
  const { toast } = useToast();
  const [delivery, setDelivery] = useState<DeliveryItem[]>([]);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [deliveryLoading, setDeliveryLoading] = useState(false);
  const [stripeCustomerId, setStripeCustomerId] = useState<string | null>(null);
  const [upsellOffer, setUpsellOffer] = useState<UpsellOffer | null>(null);
  const [upsellState, setUpsellState] = useState<"idle" | "charging" | "done" | "auth_required" | "error">("idle");
  // El navegador NO puede confirmar por sí solo que un pago es real (la URL
  // se puede fabricar a mano). Solo el servidor lo sabe con certeza, y
  // order-delivery ya verifica esto antes de devolver algo. Usamos esa misma
  // respuesta para decidir si el pixel de Facebook debe disparar "Purchase"
  // — antes se disparaba solo con datos del navegador, permitiendo que
  // visitas sin pago real (pruebas, bots, links compartidos) contaran como
  // compras falsas en los reportes de anuncios.
  const [serverVerifiedPaid, setServerVerifiedPaid] = useState(false);


  // Build a friendly order number: ILR-<PROVIDER>-<6 chars>
  // Deterministic from the payment reference so the same payment always maps
  // to the same order number across refreshes and the confirmation email.
  const providerCode = provider === "stripe" ? "ST" : provider === "paypal" ? "PP" : provider === "mercadopago" ? "MP" : "OR";
  const rawRef = String(paymentId || externalRef || paypalToken || "").replace(/[^a-zA-Z0-9]/g, "");
  const refTail = rawRef ? rawRef.slice(-6).toUpperCase().padStart(6, "0") : Math.random().toString(36).slice(2, 8).toUpperCase();
  // Con dLocal usamos el número real del pedido (el mismo que conocen el
  // webhook y el historial), no uno derivado del navegador.
  const localOrderNumber = dlocalOrder ? dlocalOrder.toUpperCase() : paypalOrder ? paypalOrder.toUpperCase() : `ILR-${providerCode}-${refTail}`;
  // Stripe: el número real del pedido lo calcula el servidor a partir del id de la sesión/pago (el mismo que usa el webhook,
  // el correo, /admin/orders y el evento Purchase de Facebook). Hasta que responda se muestra el provisional.
  const [serverOrderNumber, setServerOrderNumber] = useState<string | null>(null);
  const orderNumber = serverOrderNumber || localOrderNumber;

  // Gate: only real buyers with an approved payment reference should see the
  // confirmation. A visitor without a valid reference OR without buyer info in
  // the session store is treated as public/unknown and gets a neutral screen.
  const hasPaymentRef = Boolean(paymentId || externalRef || paypalToken || sp.get("paypal_order") || dlocalOrder || paypalOrder);
  const hasBuyerContext = Boolean(buyer.email) && items.length > 0;
  const initialVerified =
    hasPaymentRef &&
    hasBuyerContext &&
    (provider === "stripe" || provider === "paypal" || provider === "mercadopago" || provider === "dlocalgo") &&
    status !== "rejected" && status !== "failure";

  // Freeze verification at mount so clearing the cart after sending the
  // confirmation email doesn't flip the screen to "private confirmation".
  const [isVerifiedBuyer] = useState(initialVerified);

  const [resending, setResending] = useState(false);

  const idemKey = `digital:${(orderNumber || paymentId || externalRef || buyer.email || "").toLowerCase()}`;

  // La entrega digital la dispara SOLO el webhook firmado de la pasarela.
  // Desde el navegador únicamente se puede pedir un reenvío del pedido ya
  // pagado y entregado, al mismo correo registrado.
  const resendDigital = async () => {
    setResending(true);
    try {
      const { data, error } = await supabase.functions.invoke("request-digital-resend", {
        body: { orderId: orderNumber, email: buyer.email },
      });
      if (error) throw error;
      if ((data as any)?.sent === false) {
        toast({
          title: "Aún no disponible",
          description: "Estamos confirmando tu pago. Recibirás los enlaces en unos minutos.",
        });
      } else {
        toast({ title: "Email reenviado", description: `Enviado a ${buyer.email}` });
      }
    } catch (e: any) {
      toast({ title: "No se pudo reenviar", description: e?.message || "Intenta más tarde", variant: "destructive" });
    } finally {
      setResending(false);
    }
  };


  // Global Meta Pixel: fire Purchase once per order (dedupe via sessionStorage).
  // Uses trackHotmartEvent so it goes to Pixel 24959578143733255 (browser)
  // + Meta CAPI (server) + funnel_events (internal analytics).
  //
  // Se dispara solo cuando `serverVerifiedPaid` es true (el backend ya
  // confirmó el pago real vía order-delivery) — no basta con que la URL o el
  // carrito del navegador "parezcan" una compra aprobada. Antes, cualquier
  // visita a esta página con datos de comprador en el carrito (una prueba,
  // un bot, un link compartido) contaba como una compra real ante Facebook,
  // inflando el valor total reportado sin que hubiera pago de por medio.
  useEffect(() => {
    if (!isVerifiedBuyer || !serverVerifiedPaid) return;
    const key = `fbq-purchase:${orderNumber}`;
    if (sessionStorage.getItem(key)) return;
    try {
      trackHotmartEvent("Purchase", {
        value: Number(total.toFixed(2)),
        currency: "USD", // Forzado a USD para Ads
        content_ids: items.map((i) => i.id),
        content_type: "product",
        content_name: items.map((i) => i.name).join(" + "),
        num_items: items.reduce((n, i) => n + (i.quantity || 1), 0),
        order_id: orderNumber,
        email: buyer.email,
        method: provider,
      });
      sessionStorage.setItem(key, "1");
    } catch { /* ignore */ }
  }, [isVerifiedBuyer, serverVerifiedPaid, orderNumber, total, items]);


  useEffect(() => {
    if (sentRef.current) return;
    if (!isVerifiedBuyer) return;
    const key = `order-email-sent:${paymentId || externalRef || buyer.email}`;
    if (sessionStorage.getItem(key)) {
      const t = setTimeout(() => clear(), 500);
      return () => clearTimeout(t);
    }
    sentRef.current = true;
    sessionStorage.setItem(key, "1");





    (async () => {
      // Los correos ("Gracias por tu compra" + aviso al admin) y la entrega
      // digital los envía ÚNICAMENTE el webhook firmado de la pasarela, tras
      // confirmar el pago real. Desde el navegador ya no se dispara ningún
      // correo: era un canal abierto que permitía enviar mensajes con la marca
      // del dominio a cualquier dirección, y además generaba un segundo número
      // de pedido para la misma compra.
      setTimeout(() => clear(), 1500);
    })();


    return () => {};

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Enlaces de descarga (producto + bonos + upsells). El backend sólo los
  // devuelve si el pedido tiene un pago confirmado; nunca se piden por SKU.
  useEffect(() => {
    if (!isVerifiedBuyer || !buyer.email || !localOrderNumber) return;
    setDeliveryLoading(true);
    let cancelled = false;
    // El webhook de la pasarela puede tardar unos segundos en registrar el pago: se consulta varias veces antes de rendirse.
    const MAX_ATTEMPTS = 8;
    const run = async () => {
      for (let attempt = 0; attempt < MAX_ATTEMPTS && !cancelled; attempt++) {
        try {
          const body: Record<string, unknown> = { email: buyer.email };
          if (provider === "stripe" && paymentId) body.sessionId = paymentId;
          else body.orderId = localOrderNumber;
          const { data, error } = await supabase.functions.invoke("order-delivery", { body });
          if (error) throw error;
          if (cancelled) return;
          if (data?.orderNumber) setServerOrderNumber(String(data.orderNumber));
          const deliveredItems = (data?.items ?? []) as DeliveryItem[];
          if (data?.paid === true || deliveredItems.length > 0) {
            setDelivery(deliveredItems);
            setDownloadUrl((data?.downloadUrl ?? null) as string | null);
            setStripeCustomerId((data?.stripeCustomerId ?? null) as string | null);
            // El servidor confirma el pago (paid:true) aunque el pedido no traiga
            // archivos descargables todavía (p. ej. entrega retenida o solo físico).
            setServerVerifiedPaid(true);
            return;
          }
        } catch (e) {
          console.error("order-delivery failed", e);
        }
        await new Promise((r) => setTimeout(r, 2500));
      }
    };
    void run().finally(() => { if (!cancelled) setDeliveryLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Upsell post-compra de 1 clic: solo si el pago fue con Stripe (hay
  // stripeCustomerId) y el producto principal tiene upsells que el cliente
  // NO compró en el checkout original. Guardamos TODOS los pendientes en una
  // cola, y si el cliente no compra el primero, mostramos el siguiente.
  const [upsellQueue, setUpsellQueue] = useState<UpsellOffer[]>([]);

  // Compradores sin upsell de 1 clic (Europa, LATAM, dLocal, transferencias…: la tarjeta no se guarda o
  // el pago no fue con Stripe): se les muestra la misma oferta como enlace a la página del producto.
  // Es la oferta "posterior a la compra" también para quien pagó con Pago rápido y nunca vio el popup.
  const [linkOffers, setLinkOffers] = useState<UpsellOffer[]>([]);

  useEffect(() => {
    if (delivery.length === 0) return;
    const buyerCountry = buyer.country || (() => { try { return localStorage.getItem("ilr_country") || ""; } catch { return ""; } })();
    // En Europa y LATAM la tarjeta no se guarda, así que no hay upsell de 1 clic que ofrecer.
    const oneClick = !!stripeCustomerId && !(buyerCountry && !savesCardForFutureUse(buyerCountry));
    const mainSku = delivery[0]?.sku;
    if (!mainSku) return;
    const purchased = new Set(delivery.map((d) => d.sku.toLowerCase()));
    loadCheckoutProduct(mainSku)
      .then(({ upsells }) => {
        const pending = (upsells ?? [])
          .filter((u) => u && !purchased.has(String(u.id).toLowerCase()))
          .map((u) => ({
            id: u.id,
            name: u.name,
            price: u.price,
            originalPrice: u.originalPrice,
            image: u.image,
          }));
        if (oneClick) {
          setUpsellQueue(pending);
          if (pending[0]) setUpsellOffer(pending[0]);
        } else {
          setLinkOffers(pending.slice(0, 2));
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stripeCustomerId, delivery]);

  const skipUpsell = () => {
    setUpsellQueue((prev) => {
      const rest = prev.slice(1);
      setUpsellOffer(rest[0] ?? null);
      setUpsellState("idle");
      return rest;
    });
  };


  const chargeUpsell = async () => {
    if (!upsellOffer || !stripeCustomerId || upsellState === "charging") return;
    setUpsellState("charging");
    try {
      const country = (buyer.country || (() => { try { return localStorage.getItem("ilr_country") || ""; } catch { return ""; } })() || "US")
        .slice(0, 2).toUpperCase();
      const { data, error } = await supabase.functions.invoke("charge-saved-payment-method", {
        body: {
          environment: getStripeEnvironment(),
          stripeCustomerId,
          upsellSku: upsellOffer.id,
          upsellName: upsellOffer.name,
          amountUsd: upsellOffer.price,
          currency: "usd",
          customerEmail: buyer.email,
          customerName: buyer.fullName || buyer.email,
          customerPhone: buyer.phone ?? "",
          customerCountry: country,
          originalOrderId: orderNumber,
          sessionId: paymentId,
        },
      });
      if (error) throw error;
      if ((data as any)?.success) {
        setUpsellState("done");
      } else if ((data as any)?.error === "authentication_required") {
        setUpsellState("auth_required");
      } else {
        setUpsellState("error");
      }
    } catch (e) {
      console.error("upsell 1-clic falló", e);
      setUpsellState("error");
    }
  };



  // Localized copy for the public / unverified screen (IP-based via useI18n)
  const publicCopy = {
    it: { title: "Conferma d'ordine privata", body: "Questa pagina mostra i dettagli di un ordine recente ed è disponibile solo per gli acquirenti verificati con un pagamento approvato su Stripe o PayPal.", cta: "Vai al negozio" },
    es: {
      title: "Página privada de confirmación",
      body: "Esta página muestra los detalles de un pedido reciente y solo está disponible para compradores verificados con un pago aprobado en Stripe o PayPal.",
      cta: "Ir a la tienda",
    },
    en: {
      title: "Private order confirmation",
      body: "This page shows details of a recent order and is only available to verified buyers with an approved payment in Stripe or PayPal.",
      cta: "Go to store",
    },
    fr: {
      title: "Confirmation de commande privée",
      body: "Cette page affiche les détails d'une commande récente et n'est accessible qu'aux acheteurs vérifiés avec un paiement approuvé sur Stripe ou PayPal.",
      cta: "Aller à la boutique",
    },
    pt: {
      title: "Confirmação de pedido privada",
      body: "Esta página mostra os detalhes de um pedido recente e está disponível apenas para compradores verificados com um pagamento aprovado no Stripe ou PayPal.",
      cta: "Ir para a loja",
    },
  } as const;
  const pc = (publicCopy as any)[language] || publicCopy.es;

  if (!isVerifiedBuyer) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Helmet>
          <title>{pc.title}</title>
          <meta name="robots" content="noindex, nofollow" />
        </Helmet>
        <header className="border-b bg-background/95">
          <div className="max-w-3xl mx-auto px-4 py-4">
            <Link to="/" className="text-xl font-bold tracking-tight" style={{ fontFamily: "Plus Jakarta Sans, sans-serif" }}>
              iLingue <span className="text-primary">Relax</span>
            </Link>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center px-4 py-16">
          <div className="max-w-md text-center space-y-5">
            <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center mx-auto">
              <ShoppingBag className="w-8 h-8 text-muted-foreground" />
            </div>
            <h1 className="text-2xl font-bold">{pc.title}</h1>
            <p className="text-muted-foreground text-sm">{pc.body}</p>
            <Button asChild size="lg">
              <Link to="/">{pc.cta}</Link>
            </Button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>{t.metaSuccess}</title>
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>

      <header className="border-b bg-background/95">
        <div className="max-w-3xl mx-auto px-4 py-4">
          <Link
            to="/"
            className="text-xl font-bold tracking-tight"
            style={{ fontFamily: "Plus Jakarta Sans, sans-serif" }}
          >
            iLingue <span className="text-primary">Relax</span>
          </Link>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-10 space-y-8">
        {/* Hero confirmation */}
        <section className="text-center space-y-3">
          <div className="w-20 h-20 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-11 h-11 text-green-600 dark:text-green-400" />
          </div>
          <p className="text-sm text-muted-foreground uppercase tracking-wider">
            {t.orderNumber} <span className="font-mono font-semibold text-foreground">{orderNumber}</span>
          </p>
          <h1 className="text-3xl md:text-4xl font-bold">
            {t.thanks(buyer.fullName ? buyer.fullName.split(" ")[0] : undefined)}
          </h1>
          <p className="text-muted-foreground max-w-md mx-auto">
            {t.successIntro(buyer.email || undefined)}
          </p>
        </section>

        {/* What's next */}
        <section className="rounded-xl border bg-card p-5 space-y-4">
          <h2 className="font-semibold text-base">{t.whatsNext}</h2>
          <ul className="space-y-3 text-sm">
            <li className="flex gap-3">
              <Mail className="w-5 h-5 text-primary shrink-0 mt-0.5" />
              <div>
                <div className="font-medium">{t.checkInbox}</div>
                <div className="text-muted-foreground">{t.checkInboxDesc}</div>
              </div>
            </li>
            <li className="flex gap-3">
              <Package className="w-5 h-5 text-primary shrink-0 mt-0.5" />
              <div>
                <div className="font-medium">{t.accessProduct}</div>
                <div className="text-muted-foreground">{t.accessProductDesc}</div>
              </div>
            </li>
            <li className="flex gap-3">
              <MessageCircle className="w-5 h-5 text-primary shrink-0 mt-0.5" />
              <div>
                <div className="font-medium">{t.needHelp}</div>
                <div className="text-muted-foreground">
                  {t.messageUsOn}{" "}
                  <a
                    href={buildPaidSupportUrl({ language, orderNumber, method: provider === "paypal" ? "PayPal" : "", email: buyer.email })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary underline"
                  >
                    WhatsApp +1 251 272 4704
                  </a>
                </div>
              </div>
            </li>
          </ul>
        </section>

        {/* Physical items: show shipping eligibility and confirmed payment method */}
        {items.some(i => i.isPhysical) && (
          <section className="rounded-xl border border-primary/20 bg-primary/5 p-5 space-y-4">
            <div className="flex items-center gap-3 text-left">
              <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                <ShoppingBag className="w-5 h-5 text-primary" />
              </div>
              <div>
                <h2 className="font-semibold text-base">{t.shippingEligibility}</h2>
                <p className="text-sm text-muted-foreground">{t.shippingEligibilityDesc}</p>
                <div className="mt-2 space-y-2">
                  <div className="flex items-center gap-2 text-xs text-emerald-600 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {t.digitalDeliveredFirst}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-amber-600 font-medium animate-pulse">
                    <div className="w-1.5 h-1.5 rounded-full bg-amber-600" />
                    {t.physicalInProgress}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <div className="w-1.5 h-1.5 rounded-full bg-muted-foreground/30" />
                    {t.trackingComingSoon}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3 border-t pt-4 text-left">
              <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5 text-primary" />
              </div>
              <div>
                <h2 className="font-semibold text-base">{t.paymentMethodConfirmed}</h2>
                <p className="text-sm text-muted-foreground">
                  {provider === "stripe" ? "Tarjeta / Stripe" : 
                   provider === "paypal" ? "PayPal" : 
                   provider === "mercadopago" ? "Mercado Pago" : 
                   provider === "dlocalgo" ? "dLocal Go" : "Método seleccionado"}
                </p>
              </div>
            </div>
          </section>
        )}


        {/* Digital delivery — download links from admin/products */}
        {(deliveryLoading || delivery.length > 0) && (
          <section className="rounded-xl border-2 border-emerald-500/40 bg-emerald-50/50 dark:bg-emerald-500/5 p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Download className="w-5 h-5 text-emerald-600" />
              <h2 className="font-semibold text-base text-emerald-900 dark:text-emerald-100">
                Tu material digital ya está listo
              </h2>
            </div>
            <p className="text-sm text-muted-foreground">
              Tu libro físico está en camino, pero puedes empezar a estudiar ahora mismo con la versión digital.
            </p>
            {deliveryLoading && (
              <p className="text-sm text-muted-foreground">Cargando enlaces…</p>
            )}
            <div className="space-y-3">
              {delivery.map((d) => (
                <div key={d.sku} className="rounded-lg border bg-card p-4 space-y-2">
                  <div className="flex items-center gap-3">
                    {d.cover_image_url && (
                      <img src={d.cover_image_url} alt={d.name} className="w-12 h-12 rounded object-cover" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-sm truncate">{d.name}</div>
                      {d.bonus_count > 0 && (
                        <div className="flex items-center gap-1.5 text-xs text-primary">
                          <Gift className="w-3.5 h-3.5" />
                          {d.bonus_count} {d.bonus_count === 1 ? "bono incluido" : "bonos incluidos"}
                        </div>
                      )}
                    </div>
                  </div>
                  {!d.available && (
                    <p className="text-xs text-muted-foreground">
                      Te enviaremos el enlace de descarga a <strong>{buyer.email}</strong> en unos minutos.
                    </p>
                  )}
                </div>
              ))}
            </div>
            {downloadUrl && (
              <Button asChild size="sm" className="gap-1.5">
                <a href={downloadUrl}>
                  <Download className="w-4 h-4" /> Abrir mis descargas
                </a>
              </Button>
            )}
            <p className="text-xs text-muted-foreground">
              Por seguridad los archivos se abren desde tu página privada de descargas; el enlace es
              personal, tiene caducidad y queda registrado.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button size="sm" variant="outline" onClick={resendDigital} disabled={resending} className="gap-1.5">
                <Mail className="w-4 h-4" /> {resending ? "Reenviando…" : "Reenviar enlaces a mi correo"}
              </Button>
              <span className="text-xs text-muted-foreground">
                También te lo enviamos automáticamente a <strong>{buyer.email}</strong>.
              </span>
            </div>
            {/* Hotmail / Outlook / Yahoo suelen mandar el correo a spam o no entregarlo: pedirlo por WhatsApp (sin API: abre el chat con el mensaje listo). */}
            <div className="rounded-lg border border-emerald-500/30 bg-background/60 p-3 space-y-2">
              <p className="text-xs text-muted-foreground">
                ¿No te llegó el correo? Con Hotmail, Outlook o Yahoo a veces cae en <strong>Spam / Correo no deseado</strong>. Si no lo ves, te lo enviamos por WhatsApp.
              </p>
              <Button asChild size="sm" className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white">
                <a
                  href={buildPaidSupportUrl({ language, orderNumber, method: provider === "paypal" ? "PayPal" : "", email: buyer.email, noEmail: true })}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <MessageCircle className="w-4 h-4" /> No me llegó · pedirlo por WhatsApp
                </a>
              </Button>
            </div>
          </section>
        )}


        {/* Upsell post-compra de 1 clic (solo pagos con tarjeta/Stripe) */}
        {upsellOffer && stripeCustomerId && upsellState !== "done" && upsellState !== "auth_required" && (
          <section className="rounded-xl border-2 border-primary/40 bg-primary/5 p-5 space-y-4">
            <h2 className="font-semibold text-base">
              {language === "en" ? "Add it with 1 click" : language === "it" ? "Aggiungilo con 1 clic" : language === "pt" ? "Adicione com 1 clique" : language === "fr" ? "Ajoutez en 1 clic" : "Agrégalo con 1 clic"}
            </h2>
            <div className="flex items-center gap-4">
              <img src={upsellOffer.image} alt={upsellOffer.name} className="w-16 h-16 rounded-lg object-cover shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="font-medium text-sm">{upsellOffer.name}</div>
                <div className="text-sm mt-0.5">
                  {upsellOffer.originalPrice && (
                    <span className="text-muted-foreground line-through mr-2">${upsellOffer.originalPrice.toFixed(2)}</span>
                  )}
                  <span className="font-bold">${upsellOffer.price.toFixed(2)} USD</span>
                </div>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <Button onClick={chargeUpsell} disabled={upsellState === "charging"} className="w-full sm:w-auto gap-1.5">
                {upsellState === "charging"
                  ? (language === "en" ? "Processing…" : language === "it" ? "Elaborazione…" : "Procesando…")
                  : (language === "en" ? "Add with 1 click" : language === "it" ? "Aggiungi con 1 clic" : language === "pt" ? "Adicionar com 1 clique" : language === "fr" ? "Ajouter en 1 clic" : "Agregar con 1 clic")}
              </Button>
              {upsellQueue.length > 1 && (
                <Button variant="ghost" onClick={skipUpsell} disabled={upsellState === "charging"} className="w-full sm:w-auto">
                  {language === "en" ? "No thanks, show me another" : language === "it" ? "No grazie, mostrane un altro" : language === "pt" ? "Não, obrigado, outro" : language === "fr" ? "Non merci, un autre" : "No gracias, ver otro"}
                </Button>
              )}
            </div>
            {upsellState === "error" && (
              <p className="text-xs text-destructive">
                {language === "en" ? "We couldn't process the charge. You can buy it separately from the store." : language === "it" ? "Non siamo riusciti a elaborare l'addebito. Puoi acquistarlo separatamente dal negozio." : "No pudimos procesar el cobro. Puedes comprarlo por separado desde la tienda."}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {language === "en" ? "Charged to the same card you just used. No need to enter it again." : language === "it" ? "Viene addebitato sulla stessa carta che hai appena usato. Non devi inserirla di nuovo." : "Se cobra a la misma tarjeta que acabas de usar. Sin volver a escribirla."}
            </p>
          </section>
        )}
        {/* Oferta posterior a la compra para quien no tiene el cobro de 1 clic: enlace al producto (sin prometer un precio distinto) */}
        {linkOffers.length > 0 && (
          <section className="rounded-xl border-2 border-primary/40 bg-primary/5 p-5 space-y-3">
            <h2 className="font-semibold text-base">
              {language === "en" ? "Complete your learning" : language === "it" ? "Completa il tuo apprendimento" : language === "pt" ? "Complete seu aprendizado" : language === "fr" ? "Complétez votre apprentissage" : "Completa tu aprendizaje"}
            </h2>
            <ul className="space-y-3">
              {linkOffers.map((o) => (
                <li key={o.id} className="flex items-center gap-3">
                  <img src={o.image} alt="" className="w-14 h-14 rounded-lg object-cover shrink-0" loading="lazy" />
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-sm leading-tight">{o.name}</div>
                  </div>
                  <Button asChild size="sm" className="shrink-0">
                    <Link to={`/products/${o.id}?utm_source=checkout-success&utm_medium=postpurchase&utm_campaign=upsell-success`}>
                      {language === "en" ? "See it" : language === "it" ? "Scopri" : language === "pt" ? "Ver" : language === "fr" ? "Voir" : "Verlo"}
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {upsellState === "done" && (
          <section className="rounded-xl border border-emerald-500/40 bg-emerald-50/50 dark:bg-emerald-500/5 p-5">
            <p className="text-sm font-medium text-emerald-700 dark:text-emerald-300">
              {language === "en" ? "Added! The download link was sent to your email." : language === "it" ? "Aggiunto! Il link per il download è stato inviato alla tua email." : "¡Agregado! El enlace de descarga fue enviado a tu correo."}
            </p>
          </section>
        )}
        {upsellState === "auth_required" && (
          <section className="rounded-xl border p-5">
            <p className="text-sm text-muted-foreground">
              {language === "en"
                ? "Your bank requires extra verification for automatic charges. You can buy this product separately from the store."
                : language === "it" ? "La tua banca richiede una verifica aggiuntiva per gli addebiti automatici. Puoi acquistare questo prodotto separatamente dal negozio." : "Tu banco pide una verificación adicional para cargos automáticos. Puedes comprar este producto por separado desde la tienda."}
            </p>
          </section>
        )}

        {/* Order summary */}
        {items.length > 0 && (
          <section className="rounded-xl border bg-card p-5 space-y-4">
            <h2 className="font-semibold text-base">{t.orderSummary}</h2>
            <ul className="divide-y">
              {items.map((i) => (
                <li key={i.id} className="flex items-center gap-3 py-3">
                  <img src={i.image} alt={i.name} className="w-14 h-14 rounded-lg object-cover" />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{i.name}</div>
                    <div className="text-xs text-muted-foreground">{t.qty} {i.quantity}</div>
                  </div>
                  <div className="text-sm font-medium">${(itemPrice(i, region.tier) * i.quantity).toFixed(2)}</div>
                </li>
              ))}
            </ul>
            <div className="space-y-1 text-sm border-t pt-3">
              <div className="flex justify-between text-muted-foreground">
                <span>{t.subtotal}</span><span>${subtotal.toFixed(2)}</span>
              </div>
              {discount > 0 && (
                <div className="flex justify-between text-green-600">
                  <span>{t.discount} {coupon && `(${coupon})`}</span><span>-${discount.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-base pt-1">
                <span>{t.totalPaid}</span><span>${total.toFixed(2)} USD</span>
              </div>
            </div>
          </section>
        )}

        {/* Payment reference */}
        {(paymentId || externalRef) && (
          <details className="rounded-lg border bg-muted/30 p-3 text-xs">
            <summary className="cursor-pointer text-muted-foreground font-medium">{t.paymentReference}</summary>
            <div className="mt-2 space-y-1 text-muted-foreground">
              {paymentId && <div>{t.paymentId}: <code className="break-all">{paymentId}</code></div>}
              {status && <div>{t.paymentStatus}: <code>{status}</code></div>}
              {externalRef && <div>{t.paymentRef}: <code className="break-all">{externalRef}</code></div>}
            </div>
          </details>
        )}

        <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
          <Button asChild size="lg" className="gap-2">
            <Link to="/"><ShoppingBag className="w-4 h-4" /> {t.continueShopping}</Link>
          </Button>
          <Button asChild variant="outline" size="lg">
            <a href={buildPaidSupportUrl({ language, orderNumber, method: provider === "paypal" ? "PayPal" : "", email: buyer.email })} target="_blank" rel="noopener noreferrer">{t.contactSupport}</a>
          </Button>
        </div>
      </main>
    </div>
  );
}
