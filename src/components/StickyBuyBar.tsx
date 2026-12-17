import { useState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Check, Shield, Star, ArrowRight, Clock, Loader2, Mail, ShoppingCart, Zap, TrendingUp, X, Lock, Quote } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { motion, AnimatePresence } from "framer-motion";
import { trackHotmartEvent } from "@/hooks/useMetaPixel";
import { formatAmountLocalized, detectCurrency } from "@/i18n";
import { PaymentBadgesStrip } from "@/components/PaymentBadgesStrip";
import { LaunchOfferBar } from "@/components/LaunchOfferBar";
import { CountryFlag } from "@/components/CountryFlag";
import { useRegionTier } from "@/hooks/useRegionTier";


interface StickyBuyBarProps {
  sku?: string;
  price: string;
  originalPrice?: string;
  rating?: number;
  reviewCount?: number;
  buyUrl?: string;
  onBuyClick?: () => void;
  ctaText?: string;
  productName?: string;
  disabled?: boolean;
  showReviews?: boolean;
  isLoading?: boolean;
  lang?: "es" | "en" | "it";
  showEmailSubscription?: boolean;
  onSubscribe?: (email: string) => Promise<void>;
  isSubscribed?: boolean;
  secondaryCtaText?: string;
  onSecondaryClick?: () => void;
  isSecondaryLoading?: boolean;
  ctaClassName?: string;
  isPhysical?: boolean;
  /** "course" = videolecciones grabadas (no PDF). Por defecto "pdf". */
  productKind?: "pdf" | "course";
  /** Disables pulsing/scaling animations for accessibility (e.g. older audiences) */
  calmMode?: boolean;
  /** Currency code label shown next to price (e.g. "USD", "COP", "ARS"). Defaults to "USD". */
  currencyCode?: string;
  /** Allow user to dismiss the sticky bar (shows an X button). */
  dismissible?: boolean;
  /** Country flag emoji shown next to the price (e.g. "🇺🇸", "🇨🇦"). */
  flag?: string;
  /** The exact USD value for tracking (avoids string parsing errors). */
  usdValue?: number;
  /** Regional USD overrides for specific currencies. */
  localUsdPrices?: Record<string, number> | null;
  /** Short high-conversion testimonials to rotate. */
  testimonials?: string[];
  goesToInternalCheckout?: boolean;
  /** Barra baja en celular/tableta: sin el nombre del producto ni la tira de logos de pago (ya salen en la página). */
  compactMobile?: boolean;
}

const StickyBuyBarBase = ({
  price,
  originalPrice,
  rating,
  reviewCount,
  buyUrl,
  onBuyClick,
  ctaText = "COMPRAR AHORA",
  productName,
  disabled = false,
  showReviews = true,
  isLoading = false,
  lang = "es",
  showEmailSubscription = false,
  onSubscribe,
  isSubscribed = false,
  secondaryCtaText,
  onSecondaryClick,
  isSecondaryLoading = false,
  ctaClassName,
  isPhysical = false,
  productKind = "pdf",
  calmMode = false,
  currencyCode = "USD",
  dismissible = false,
  flag,
  sku,
  usdValue,
  localUsdPrices,
  testimonials,
  goesToInternalCheckout: forceInternal = false,
  compactMobile = false,
}: StickyBuyBarProps & { sku?: string }) => {
  const tr = (en: string, es: string, it: string) => (lang === "it" ? it : lang === "en" ? en : es);
  const [currentTestimonialIndex, setCurrentTestimonialIndex] = useState(0);

  useEffect(() => {
    // Track TikTok ViewContent when the bar is shown
    try {
      const currency = detectCurrency((flag ? currencyCode : "US").toUpperCase());
      const regionalUsd = localUsdPrices && localUsdPrices[currency];
      const finalUsdValue = typeof regionalUsd === "number" && regionalUsd > 0 
        ? regionalUsd 
        : (usdValue || parseFloat(String(price).replace(/[^\d.,]/g, "").replace(",", ".")));

      trackHotmartEvent("ViewContent", {
        content_ids: sku ? [sku] : undefined,
        content_name: productName,
        content_type: "product",
        value: finalUsdValue || undefined,
        currency: "USD",
        product_id: sku,
        __skipFunnelLog: true // Don't spam funnel logs for sticky bar views
      });
    } catch {}

    if (!testimonials || testimonials.length <= 1) return;
    const interval = setInterval(() => {
      setCurrentTestimonialIndex((prev) => (prev + 1) % testimonials.length);
    }, 4000);
    return () => clearInterval(interval);
  }, [testimonials]);

  // Long currencies (COP$119.900, AR$35.990) need extra-tight layout on mobile
  const isLongPrice = price.length > 7;
  const isVeryLongPrice = price.length > 10;
  // Compute savings = originalPrice - price (keeps the currency symbol from `price`)
  const parseNum = (s?: string) => {
    if (!s) return NaN;
    const cleaned = s.replace(/[^\d.,-]/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
    return parseFloat(cleaned);
  };
  const priceNum = parseNum(price);
  const origNum = parseNum(originalPrice);
  const savings = isFinite(priceNum) && isFinite(origNum) && origNum > priceNum ? origNum - priceNum : 0;
  const symbol = (price.match(/^[^\d]+/)?.[0] || "$").trim();
  const savingsLabel = savings > 0
    ? `${symbol}${formatAmountLocalized(savings, savings % 1 === 0 ? 0 : 2)}`
    : "";
  const [stickyEmail, setStickyEmail] = useState("");
  const [stickySubmitting, setStickySubmitting] = useState(false);
  const [pulse, setPulse] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [clickLock, setClickLock] = useState(false);
  // Hide entirely on checkout / admin / thank-you routes so it can never
  // navigate the user to *another* checkout while one is already in progress.
  const isOnCheckout = typeof window !== "undefined" && (() => {
    const p = window.location.pathname.toLowerCase();
    return p.startsWith("/checkout") || p.startsWith("/checkouts") ||
           p.startsWith("/admin") || p.includes("success") ||
           p.startsWith("/gracias") || p.startsWith("/thank");
  })();
  const [priceFlash, setPriceFlash] = useState(false);
  // Bandera del país del visitante (el mismo país por IP que decide el precio), como imagen. Antes dependía de la moneda
  // y para PEN, MXN, CRC… salía un globo 🌎. Mientras no se sabe el país, no se muestra bandera.
  const { country: visitorCountry, loading: countryLoading } = useRegionTier();
  const flagCode = !countryLoading && /^[A-Za-z]{2}$/.test(visitorCountry || "") ? visitorCountry : "";
  const flagBadge = flagCode ? (
    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-muted px-1.5 shadow-sm">
      <CountryFlag code={flagCode} label={`${currencyCode} country flag`} />
    </span>
  ) : null;

  // Subtle pulse every 6s to grab attention without being annoying
  useEffect(() => {
    if (calmMode) return; // skip pulsing entirely in calm mode
    const id = setInterval(() => {
      setPulse(true);
      setTimeout(() => setPulse(false), 1200);
    }, 6000);
    return () => clearInterval(id);
  }, [calmMode]);

  // Auto re-open the sticky bar 25s after the user dismisses it,
  // so customers always come back to the price/CTA without losing the page.
  useEffect(() => {
    if (!dismissed) return;
    const id = setTimeout(() => setDismissed(false), 20000); // Wait 20s before returning automatically
    return () => clearTimeout(id);
  }, [dismissed]);

  // Auto-collapse to floating circle when user scrolls down (gives back page space),
  // auto-expand again when user scrolls back up. Only when the bar is dismissible.
  useEffect(() => {
    if (!dismissible) return;
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      const dy = y - lastY;
      if (dy > 8 && y > 400) {
        setDismissed(true);
      } else if (dy < -8) {
        setDismissed(false);
      }
      lastY = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [dismissible]);


  // Publish the sticky bar's real height as a CSS variable so floating
  // buttons (WhatsApp, ScrollToTop) can position themselves safely above it
  // and never overlap — regardless of email form, product name length, etc.
  // Note: We use z-70 for the bar and z-60 for floating buttons.
  // The bottom position is handled via --sticky-bar-h + offset in those components.
  const barRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = barRef.current;
    const root = document.documentElement;
    const setVar = (h: number) => {
      root.style.setProperty("--sticky-bar-h", `${Math.round(h)}px`);
    };
    if (!el) {
      setVar(0);
      return () => root.style.removeProperty("--sticky-bar-h");
    }
    setVar(el.getBoundingClientRect().height);
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) setVar(entry.contentRect.height);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--sticky-bar-h");
    };
  }, [dismissed]);

  // When the price changes (e.g. user selects a different bundle), pop the bar
  // open and flash it so they see the new total immediately.
  useEffect(() => {
    setDismissed(false);
    setPriceFlash(true);
    const id = setTimeout(() => setPriceFlash(false), 1400);
    return () => clearTimeout(id);
  }, [price]);

  const handleBuy = () => {
    if (disabled || isLoading || clickLock) return;
    // Short single-click guard (1.2s) — swallows accidental double-taps
    // without making the button feel sluggish.
    setClickLock(true);
    setTimeout(() => setClickLock(false), 1200);
    // Only fire the pixel AddToCart when the sticky bar takes the user to our
    // OWN checkout (/checkout or /checkouts/:slug). If it navigates to Hotmart
    // (or any external URL), we do NOT fire — Hotmart has its own Pixel
    // 24959578143733255 embedded in its checkout and firing here would
    // duplicate the event.
    const goesToInternalCheckout = (() => {
      if (onBuyClick) return false; // onBuyClick handler fires its own AddToCart
      if (forceInternal) return true;
      if (isPhysical) return true; // physical products on this site use internal checkout
      if (!buyUrl) return false;
      try {
        const url = new URL(buyUrl, window.location.origin);
        if (url.origin !== window.location.origin) return false; // external (Hotmart etc.)
        const p = url.pathname.toLowerCase();
        return p.startsWith("/checkout") || p.startsWith("/checkouts");
      } catch { return false; }
    })();
    // NOTE: AddToCart pixel is ONLY fired if navigating to our OWN checkout,
    // AND only when this component handles the click itself (no onBuyClick).
    // Cuando se pasa onBuyClick, la página de producto (handleBuy) ya dispara
    // su propio AddToCart para el mismo clic — dispararlo también aquí
    // generaba 2 eventos por cada compra iniciada desde la barra fija.
    // Hotmart has its own pixel 24959578143733255 embedded in its checkout.
    if (goesToInternalCheckout && !onBuyClick) {
      try {
        // Detect current currency to find regional USD override
        const currency = detectCurrency((flag ? currencyCode : "US").toUpperCase());
        const regionalUsd = localUsdPrices && localUsdPrices[currency];
        const finalUsdValue = typeof regionalUsd === "number" && regionalUsd > 0 
          ? regionalUsd 
          : (usdValue || parseFloat(String(price).replace(/[^\d.,]/g, "").replace(",", ".")));

        trackHotmartEvent("AddToCart", {
          content_ids: sku ? [sku] : undefined,
          content_name: productName,
          content_type: "product",
          value: finalUsdValue || undefined,
          currency: "USD", // Forzado a USD para Ads
          product_id: sku,
        });
      } catch {}
    }
    if (onBuyClick) {
      onBuyClick();
      return; // Direct execution, do not open drawers or navigate elsewhere
    } else if (buyUrl) {
      window.location.assign(buyUrl);
    }
  };

  // Preconnect + prefetch checkout URL on hover/touch so navigation is instant.
  const warmupCheckout = () => {
    if (!buyUrl || typeof document === "undefined") return;
    try {
      const url = new URL(buyUrl, window.location.origin);
      const key = `__ilr_prefetch_${url.href}`;
      if ((window as any)[key]) return;
      (window as any)[key] = true;
      const pre = document.createElement("link");
      pre.rel = "preconnect";
      pre.href = url.origin;
      document.head.appendChild(pre);
      if (url.origin === window.location.origin) {
        const pf = document.createElement("link");
        pf.rel = "prefetch";
        pf.href = url.pathname + url.search;
        document.head.appendChild(pf);
      }
    } catch {}
  };

  // Never render on checkout / admin / thank-you routes
  if (isOnCheckout) return null;

  // Render stars with partial fill
  const renderStars = () => {
    const effectiveRating = rating != null ? rating : 4.65;
    const fullStars = Math.floor(effectiveRating);
    const hasPartial = effectiveRating % 1 !== 0;
    
    return (
      <div className="flex items-center gap-0.5">
        {[...Array(5)].map((_, i) => (
          <Star
            key={i}
            className={`w-3.5 h-3.5 ${
              i < fullStars
                ? "fill-amber-400 text-amber-400"
                : i === fullStars && hasPartial
                ? "fill-amber-400/60 text-amber-400"
                : "text-muted-foreground/30"
            }`}
          />
        ))}
      </div>
    );
  };

  if (dismissed) {
    return (
      <div ref={barRef} className="fixed bottom-4 right-4 z-[50] flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={() => setDismissed(false)}
          aria-label={tr("Show buy bar", "Mostrar barra de compra", "Mostra la barra di acquisto")}
          className={`w-20 h-20 rounded-full bg-gradient-to-br from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 text-white shadow-[0_8px_28px_rgba(16,185,129,0.55)] flex flex-col items-center justify-center gap-0.5 font-extrabold ring-2 ring-white/40 transition-transform hover:scale-105 active:scale-95 hidden md:flex ${calmMode ? '' : 'animate-pulse'} ${priceFlash ? 'ring-4 ring-amber-300 scale-110' : ''}`}
        >
          <ShoppingCart className="w-5 h-5" />
          {flagCode && <CountryFlag code={flagCode} label={`${currencyCode} country flag`} />}
          <span className="text-[11px] leading-none whitespace-nowrap">{price}</span>
        </button>
        {/* {isPhysical && (
          <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-bold shadow-md whitespace-nowrap animate-pulse">
            {tr("Only 12 books left", "Solo 12 libros quedan", "Ne restano solo 12")}
          </span>
        )} */}
      </div>
    );
  }

  return (
    <div ref={barRef} className="fixed bottom-0 left-0 right-0 z-[70] bg-background/95 backdrop-blur-sm border-t-2 border-primary/20 shadow-[0_-8px_30px_rgba(0,0,0,0.25)]">
      {dismissible && (
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label={tr("Hide buy bar", "Ocultar barra", "Nascondi la barra")}
          className="absolute top-1 right-1 z-40 w-7 h-7 rounded-full bg-foreground/10 hover:bg-foreground/20 text-foreground flex items-center justify-center"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
      <div className="container px-2 sm:px-4 py-2 lg:py-3 w-full max-w-full overflow-hidden">
        {/* Mobile & Tablet: Vertical Stack Layout */}
        <div className="flex lg:hidden flex-col gap-1.5">
          {/* Product name (mobile) */}
          {productName && !compactMobile && (
            <p className="text-xs font-semibold text-foreground leading-tight line-clamp-2">
              {productName}
            </p>
          )}
          {/* Row 1: Price */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-col gap-0.5 min-w-0 flex-shrink">
              <div className="flex items-baseline gap-1.5 flex-wrap">
                {isLoading ? (
                  <div className="h-6 w-24 bg-foreground/10 animate-pulse rounded" />
                ) : (
                  <>
                    <span className={`${isVeryLongPrice ? 'text-base' : isLongPrice ? 'text-lg' : 'text-xl'} sm:text-2xl font-black text-foreground tabular-nums leading-none whitespace-nowrap`}>{price}</span>
                    {originalPrice && (
                      <span className="text-[11px] sm:text-xs text-muted-foreground line-through tabular-nums whitespace-nowrap opacity-70">{originalPrice}</span>
                    )}
                    <span className="inline-flex items-center gap-1 shrink-0">
                      {flagBadge}
                      <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20">{currencyCode}</span>
                    </span>
                  </>
                )}
              </div>
            </div>
            {savingsLabel && (
              <span className="inline-flex items-center text-[9px] sm:text-[10px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1.5 sm:px-2 py-0.5 rounded-full whitespace-nowrap flex-shrink-0">
                {tr(`Save ${savingsLabel}`, `Ahorras ${savingsLabel}`, `Risparmi ${savingsLabel}`)}
              </span>
            )}
          </div>
          {/* Row: Reviews or Mini-Testimonials */}
          {testimonials && testimonials.length > 0 ? (
            <div className="flex flex-col items-center gap-0.5 min-h-[34px]">
              <div className="flex items-center gap-1 text-[10px]">
                {renderStars()}
                <span className="text-foreground font-bold tabular-nums">
                  {rating != null ? rating.toFixed(2) : "4.65"}
                </span>
                <span className="text-muted-foreground">
                  ({reviewCount != null ? reviewCount : 800})
                </span>
                <span className="ml-1 inline-flex items-center gap-0.5 text-[9px] font-black uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-accent/15 text-accent border border-accent/25">
                  <TrendingUp className="w-2.5 h-2.5" />
                  {tr("Most popular", "Más popular", "Il più popolare")}
                </span>
              </div>
              <AnimatePresence mode="wait">
                <motion.div
                  key={currentTestimonialIndex}
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -5 }}
                  className="flex items-center gap-1.5 text-[10px] font-bold text-emerald-600 italic leading-tight"
                >
                  <Quote className="w-2.5 h-2.5 shrink-0 fill-emerald-600/10" />
                  <span className="truncate">{testimonials[currentTestimonialIndex]}</span>
                </motion.div>
              </AnimatePresence>
            </div>
          ) : showReviews && (

            <div className="flex items-center gap-1.5 text-[11px]">
              {renderStars()}
              <span className="text-foreground font-bold tabular-nums">
                {rating != null ? rating.toFixed(2) : "4.65"}
              </span>
              <span className="text-muted-foreground">
                ({reviewCount != null ? reviewCount : 800} {tr("reviews", "reseñas", "recensioni")})
              </span>
            </div>
          )}
          
          {/* Row: Email or Button */}
          {showEmailSubscription && !isSubscribed ? (
            <form onSubmit={async (e) => {
              e.preventDefault();
              if (onSubscribe && stickyEmail) {
                setStickySubmitting(true);
                await onSubscribe(stickyEmail);
                setStickySubmitting(false);
              }
            }} className="flex gap-2 w-full">
              <Input type="email" placeholder="tu@correo.com" value={stickyEmail} onChange={(e) => setStickyEmail(e.target.value)} className="flex-1 h-12" required />
              <Button type="submit" variant="hero" className="h-12 whitespace-nowrap" disabled={stickySubmitting}>
                {stickySubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Mail className="w-4 h-4 mr-1" /> Suscribirme</>}
              </Button>
            </form>
          ) : isSubscribed ? (
            <div className="flex items-center justify-center gap-2 py-2 text-green-600 font-semibold">
              <Check className="w-5 h-5" /> ¡Suscrito! Te avisaremos.
            </div>
          ) : (
            <div className="flex flex-col gap-1.5 w-full">
              <Button
                type="button"
                size="default"
                className={`relative z-10 w-full h-12 rounded-full bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 text-white shadow-[0_4px_20px_rgba(16,185,129,0.5)] ${isVeryLongPrice ? 'text-[13px]' : isLongPrice ? 'text-sm' : 'text-base'} font-extrabold transition-all hover:scale-[1.02] active:scale-[0.98] touch-manipulation px-3 sm:px-4 ${pulse ? 'animate-pulse ring-4 ring-emerald-400/40' : ''} ${disabled ? 'bg-amber-500/50 cursor-not-allowed' : ''} ${ctaClassName || ''}`}
                onClick={handleBuy}
                onMouseEnter={warmupCheckout}
                onTouchStart={warmupCheckout}
                onFocus={warmupCheckout}
                disabled={disabled || isLoading}
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 ml-2 animate-spin" />
                    {productKind === "course" ? tr("Loading...", "Cargando...", "Caricamento...") : tr("Loading...", "Cargando...", "Caricamento...")}
                  </>
                ) : (
                  <>
                    <span className="min-w-0 truncate">{ctaText}</span>
                    {disabled && <Clock className="w-4 h-4 ml-2" />}
                  </>
                )}
              </Button>
              {!disabled && !compactMobile && <PaymentBadgesStrip className="justify-center flex-nowrap overflow-hidden" />}
              {/* Mobile trust microcopy */}
              {!disabled && !secondaryCtaText && (
                <div className={`flex items-center justify-center text-[10px] text-muted-foreground ${productKind === "course" ? "flex-wrap gap-x-3 gap-y-1" : "gap-3"}`}>
                  <span className="flex items-center gap-1">
                    <Shield className="w-3 h-3 text-emerald-600" />
                    {tr("Secure", "Pago Seguro", "Pagamento sicuro")}
                  </span>
                  <span className="flex items-center gap-1">
                    <Check className="w-3 h-3 text-emerald-600" />
                    {isPhysical
                      ? (tr("Printed book", "Libro impreso", "Libro stampato"))
                      : productKind === "course"
                        ? (tr("Recorded video lessons", "Videolecciones grabadas", "Videolezioni registrate"))
                        : (tr("PDF · not a live course", "PDF · no son clases", "PDF · non è un corso dal vivo"))}
                  </span>

                  <span className="flex items-center gap-1">
                    <TrendingUp className="w-3 h-3 text-emerald-600" />
                    {tr("7-day guarantee", "Garantía 7 días", "Garanzia di 7 giorni")}
                  </span>
                </div>
              )}
              {/* Country picker moved to global Footer to avoid duplication */}

              {secondaryCtaText && onSecondaryClick && (
                <Button
                  type="button"
                  size="default"
                  className="w-full h-10 rounded-full text-sm font-bold bg-amber-400 hover:bg-amber-500 text-amber-950 shadow-lg"
                  onClick={onSecondaryClick}
                  disabled={isSecondaryLoading}
                >
                  {isSecondaryLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin mr-2" />
                  ) : (
                    <ShoppingCart className="w-4 h-4 mr-1.5" />
                  )}
                  {secondaryCtaText}
                  <ArrowRight className="w-4 h-4 ml-1.5" />
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Desktop: Horizontal Layout */}
        <div className="hidden lg:flex items-center justify-between gap-3">
          {/* Product Name & Trust Badges */}
          <div className="flex items-center gap-4 flex-wrap">
            {productName && (
              <span className="text-base font-semibold text-foreground truncate max-w-[300px]">
                {productName}
              </span>
            )}

            {/* Verified Badge */}
            <div className="flex items-center gap-1.5 text-sm">
              <div className="w-5 h-5 rounded-full bg-green-500 flex items-center justify-center">
                <Check className="w-3 h-3 text-white" />
              </div>
              <span className="text-muted-foreground">{tr("Verified Purchase", "Compra Verificada", "Acquisto verificato")}</span>
            </div>

            {/* Secure Badge */}
            <div className="flex items-center gap-1.5 text-sm">
              <Shield className="w-4 h-4 text-primary" />
              <span className="text-muted-foreground">{tr("Secure Payment", "Pago Seguro", "Pagamento sicuro")}</span>
            </div>

            {/* Reviews or Mini-Testimonials */}
            {testimonials && testimonials.length > 0 ? (
              <div className="flex items-center gap-3 text-sm h-6">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={currentTestimonialIndex}
                    initial={{ opacity: 0, x: 10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    className="flex items-center gap-2 font-bold text-emerald-600 italic bg-emerald-500/5 px-3 py-1 rounded-full border border-emerald-500/10"
                  >
                    <Quote className="w-3 h-3 shrink-0 fill-emerald-600/10" />
                    <span>{testimonials[currentTestimonialIndex]}</span>
                  </motion.div>
                </AnimatePresence>
                {showReviews && (
                  <div className="flex items-center gap-1 text-xs text-muted-foreground">
                    {renderStars()}
                    <span className="text-foreground font-bold tabular-nums">{rating != null ? rating.toFixed(2) : "4.65"}</span>
                    <span>({reviewCount != null ? reviewCount : 800}+)</span>
                    <span className="ml-1 inline-flex items-center gap-0.5 text-[10px] font-black uppercase tracking-wide px-2 py-0.5 rounded-full bg-accent/15 text-accent border border-accent/25">
                      <TrendingUp className="w-3 h-3" />
                      {tr("Most popular", "Más popular", "Il più popolare")}
                    </span>
                  </div>
                )}

              </div>
            ) : showReviews && (
              <div className="flex items-center gap-1.5 text-sm">
                {renderStars()}
                <span className="text-foreground font-medium">
                  {rating != null ? rating.toFixed(2) : "4.65"}
                </span>
                <span className="text-muted-foreground">
                  ({reviewCount != null ? reviewCount : 800} {tr("reviews", "reseñas", "recensioni")})
                </span>
              </div>
            )}
          </div>

          {/* Price & CTA */}
          <div className="flex items-center gap-4">
            {/* Price */}
            <div className="text-right">
              <div className="flex items-baseline gap-2 whitespace-nowrap">
                {isLoading ? (
                  <div className="h-8 w-32 bg-foreground/10 animate-pulse rounded" />
                ) : (
                  <>
                    <span className="text-3xl font-black text-foreground">{price}</span>
                    {originalPrice && (
                      <span className="text-base text-muted-foreground line-through opacity-70">{originalPrice}</span>
                    )}
                    {savingsLabel && (
                      <span className="text-xs font-bold text-emerald-600 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded">
                        {tr(`Save ${savingsLabel}`, `Ahorras ${savingsLabel}`, `Risparmi ${savingsLabel}`)}
                      </span>
                    )}
                    {flagBadge}
                    <span className="text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/20">{currencyCode}</span>
                  </>
                )}
              </div>
            </div>


            {/* Buy Button with 100% secure badge */}
            <div className="flex flex-col items-center gap-1">
              <Button
              size="default"
              className={`whitespace-nowrap h-14 rounded-full bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 text-white shadow-[0_6px_24px_rgba(16,185,129,0.5)] text-base px-8 font-extrabold tracking-wide transition-all hover:scale-[1.03] active:scale-[0.98] ${pulse ? 'ring-4 ring-emerald-400/40 scale-[1.02]' : ''} ${disabled ? 'bg-amber-500/50 cursor-not-allowed' : ''} ${ctaClassName || ''}`}
              onClick={handleBuy}
              onMouseEnter={warmupCheckout}
              onTouchStart={warmupCheckout}
              onFocus={warmupCheckout}
              disabled={disabled || isLoading}
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-5 h-5 ml-2 animate-spin" />
                  {productKind === "course" ? tr("Loading...", "Cargando...", "Caricamento...") : tr("Loading...", "Cargando...", "Caricamento...")}
                </>
              ) : (
                <>
                  {ctaText}
                    {disabled && <Clock className="w-5 h-5 ml-2" />}
                </>
              )}
              </Button>
              {!disabled && <PaymentBadgesStrip className="justify-center" />}
            </div>
            {secondaryCtaText && onSecondaryClick && (
              <Button
                size="default"
                className="whitespace-nowrap h-12 rounded-full text-base px-6 font-bold bg-amber-400 hover:bg-amber-500 text-amber-950 shadow-xl"
                onClick={onSecondaryClick}
                disabled={isSecondaryLoading}
              >
                {isSecondaryLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin mr-2" />
                ) : (
                  <ShoppingCart className="w-5 h-5 mr-2" />
                )}
                {secondaryCtaText}
                <ArrowRight className="w-4 h-4 ml-2" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

/** Barra de compra fija + cinta superior de precio de lanzamiento (todas las páginas de producto). */
export const StickyBuyBar = (props: StickyBuyBarProps & { sku?: string }) => {
  const onExcluded =
    typeof window !== "undefined" &&
    (() => {
      const p = window.location.pathname.toLowerCase();
      return p.startsWith("/checkout") || p.startsWith("/checkouts") || p.startsWith("/admin") || p.includes("success") || p.startsWith("/gracias") || p.startsWith("/thank");
    })();
  const showTopBar = !onExcluded;
  return (
    <>
      {showTopBar && <LaunchOfferBar price={props.price} originalPrice={props.originalPrice} lang={props.lang} isPhysical={props.isPhysical} />}
      <StickyBuyBarBase {...props} />
    </>
  );
};
