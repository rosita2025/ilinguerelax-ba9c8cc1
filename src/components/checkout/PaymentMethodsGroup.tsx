import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, memo } from "react";
import { useNavigate } from "react-router-dom";
import { CreditCard, Building2, Banknote, Loader2, Lock, Smartphone, Copy, Check, MessageCircle, Wallet } from "lucide-react";
import { EmbeddedCheckoutProvider, EmbeddedCheckout } from "@stripe/react-stripe-js";
import { supabase } from "@/integrations/supabase/client";
import { captureEmailContact } from "@/lib/captureContact";
import { getStripe, getStripeEnvironment } from "@/lib/stripe";
import { useCheckoutPruebaStore, calcTotals, itemPrice, calcTotalsPen, formatPen } from "@/stores/checkoutStore";
import { useRegionTier } from "@/hooks/useRegionTier";
import { useLocalCurrency, useSkuOverridesResolver, sumItemsLocal, formatLocalDirect } from "@/hooks/useLocalCurrency";
import { useCheckoutMethodsConfig, type FamilyKey } from "@/hooks/useCheckoutMethodsConfig";
import { useBinancePayConfig } from "@/hooks/useBinancePayConfig";

import { isBuyerValid, BUYER_ERRORS_EVENT, CLEAR_INVALID_EMAIL_EVENT } from "@/components/checkout/BuyerInfoForm";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/i18n/I18nContext";
import { getCheckoutUI } from "@/i18n/checkoutUI";
import { formatCurrencyAmount, formatAmountLocalized, exchangeRates } from "@/i18n";

import { mapStripeError, type MappedStripeError, type Lang as StripeLang } from "@/lib/stripeErrorMap";
import { invokeWithRetry } from "@/lib/invokeWithRetry";
import { trackPaymentError, logCheckoutAction } from "@/hooks/useMetaPixel";
import { trackAbandonedCheckoutNow } from "@/hooks/useAbandonedCheckoutTracker";
import { usePurchaseTracking } from "@/hooks/usePurchaseTracking";
import hotmartLogo from "@/assets/hotmart-logo.png.asset.json";
import hotmartLogoFull from "@/assets/hotmart-logo-full.webp";
import paypalLogo from "@/assets/paypal-logo.png";
import { PAYPAL_UNAVAILABLE } from "@/lib/paymentAvailability";
import { MANUAL_BANKS, isManualBankId, manualBankFor, bankAmount, bankTitle, bankNote, bankText, type ManualBankId } from "@/lib/manualBankTransfers";
import { YAPE_PHONE, YAPE_NAME, CLABE_NUMBER, CLABE_HOLDER, CLABE_BANK, ACH_HOLDER, ACH_ROUTING, ACH_ACCOUNT, ACH_ACCOUNT_TYPE, ACH_BANK, BREB_KEY, BREB_HOLDER, splitOffers, buildManualWaMessage } from "@/lib/manualPaymentDetails";
import yapeLogo from "@/assets/yape-logo.webp";
import oxxoLogo from "@/assets/oxxo-logo.webp";
import speiLogo from "@/assets/spei-logo.webp";
import { SPEI_INTENT_DELAY_MS, SPEI_INTENT_NOTE, SPEI_UNCONFIRMED, speiIntentOrderNumber, speiIntentSignature } from "@/lib/speiIntent";
import mercadopagoLogo from "@/assets/mercadopago-logo.webp";
import nequiLogo from "@/assets/nequi-logo.webp";
import addiLogo from "@/assets/addi-logo.webp";
import cardBrandsStrip from "@/assets/card-brands-strip.webp";
import stripeLogo from "@/assets/stripe-logo.webp";

// Formulario de pago nuevo (tipo Payment Element). ACTIVO para TODOS los países.
// Para volver al formulario anterior en una prueba: agregar ?pe=0 al enlace del checkout
// (o poner PAYMENT_ELEMENT_ENABLED en false para apagarlo para todos).
export const PAYMENT_ELEMENT_ENABLED = true;
const isPaymentElementMode = (): boolean => {
  try {
    const flag = new URLSearchParams(window.location.search).get("pe");
    if (flag === "0") return false;
    if (flag === "1") return true;
  } catch { /* sin URL: usar el valor por defecto */ }
  return PAYMENT_ELEMENT_ENABLED;
};
// Tarjeta: se paga con "Pagar con tarjeta", que abre la página de pago seguro de Stripe con el correo ya puesto (sin el
// formulario embebido con Link, que confundía). Para ver el formulario embebido en una prueba: agregar ?form=1 al enlace.
const isCardHostedOnly = (): boolean => {
  try { return new URLSearchParams(window.location.search).get("form") !== "1"; } catch { return true; }
};
const StripePaymentElementBox = React.lazy(() => import("@/components/checkout/StripePaymentElementBox"));
/** Firma del carrito (productos, cantidades y cupón): si cambia con el pago de Whop abierto, se vuelve a crear con el precio nuevo. */
const whopCartSig = (list: { id: string; quantity: number }[], coupon?: string | null) =>
  list.map((i) => `${i.id}x${i.quantity}`).join(",") + "|" + (coupon ?? "");
const WhopCheckoutPanel = lazy(() => import("@/components/checkout/WhopCheckoutPanel"));
import { WHOP_COUNTRIES, type WhopKind } from "@/lib/whopCountries";
import { DLOCAL_COUNTRY_CODES, dlocalNeedsDocument, dlocalDocumentInfo, dlocalSupports, dlocalRails, dlocalBadges, getDlocalCountry, validateDlocalMethod, isDlocalMethodId, auditDlocalCheckout, RESTRICTED_CURRENCY_COUNTRIES } from "@/lib/dlocalCoverage";
import { DlocalSmartFields } from "@/components/checkout/DlocalSmartFields";
import { mapDlocalStatus } from "@/lib/dlocalErrorMap";
import { saveDlocalPending, clearDlocalPending } from "@/lib/dlocalPending";
import { extractEdgeErrorMessage, looksTechnical } from "@/lib/edgeError";
import { getPaymentPayload } from "@/lib/paymentGatewayRouter";
import { useCountryTierRouting } from "@/hooks/useCountryTierRouting";
import { useCheckoutTotal } from "@/hooks/useCheckoutTotal";
import { useDisplayTotal } from "@/stores/checkoutDisplayTotal";


type Method = "card" | "stripe_ach" | "stripe_cashapp" | "stripe_klarna" | "stripe_bizum" | "stripe_satispay" | "stripe_ideal" | "stripe_mbway" | "stripe_crypto" | "transfer" | "cash" | "yape" | "binance" | "clabe" | "ach_us" | "bre_b_co" | ManualBankId | "paypal" | "hotmart" | "dlocal_transfer" | "dlocal_cash" | "dlocal_wallet" | "dlocal_card" | "stripe_oxxo" | "whop_addi" | "hotmart_separator";

const STRIPE_METHODS: Method[] = ["card", "stripe_ach", "stripe_cashapp", "stripe_klarna", "stripe_bizum", "stripe_satispay", "stripe_ideal", "stripe_mbway", "stripe_crypto"];
const isStripeMethod = (m: Method | null | undefined): boolean => !!m && (STRIPE_METHODS as string[]).includes(m);

interface HotmartCountryPrice { amount: number; currency: string }
interface HotmartConfig {
  fallbackUrl: string | null;
  urlsByCountry: Record<string, string>;
  pricesByCountry: Record<string, HotmartCountryPrice>;
  /** Países donde el admin NO vende este producto por Hotmart (`hotmart_excluded_countries`). */
  excluded: string[];
}

interface PaymentMethodRow {
  id: Method;
  icon?: React.ElementType;
  title: string;
  sub: string;
  badge?: string | React.ReactNode;
  badges?: { label: string; bg: string; color: string }[];
  methodKey?: string;
  isSeparator?: boolean;
}

// Antes usaban una ruta temporal de Lovable (asset borrado del CDN) que no
// sobrevivía al publicar; ahora usan archivos propios del proyecto.
import { buildSupportUrl, rememberPendingOrder } from "@/lib/support";
import { SupportWhatsApp } from "@/components/checkout/SupportWhatsApp";
import { VisaBadge, MastercardBadge, AmexBadge, ApplePayBadge } from "@/components/checkout/CardBrandBadges";
import visaLogoAsset from "@/assets/payment-logos/visa.png.asset.json";
import mastercardLogoAsset from "@/assets/payment-logos/mastercard.png.asset.json";
import { metaRequestData } from "@/lib/metaAttribution";
const visaLogo = visaLogoAsset.url;
const mastercardLogo = mastercardLogoAsset.url;
const applePayLogo = "/__l5e/assets-v1/a38f0d22-72e4-4393-ace6-856f1b5379e6/apple-pay.svg";


function LogoBadge({ src, alt, bg = "#ffffff" }: { src: string; alt: string; bg?: string }) {
  return (
    <span
      className="inline-flex items-center justify-center h-5 w-9 sm:h-4 sm:w-7 rounded border border-neutral-200 dark:border-neutral-700 shrink-0"
      style={{ background: bg }}
    >
      <img src={src} alt={alt} className="max-h-3.5 max-w-[28px] sm:max-h-2.5 sm:max-w-[20px] object-contain" />
    </span>
  );
}

function GooglePayBadge() {
  return (
    <span
      className="inline-flex items-center justify-center h-5 w-9 sm:h-4 sm:w-7 rounded border border-neutral-200 dark:border-neutral-700 shrink-0 bg-white"
      role="img"
      aria-label="Google Pay"
    >
      <span className="text-[9px] sm:text-[8px] font-bold leading-none tracking-tight text-blue-600" aria-hidden="true">
        GPay
      </span>
    </span>
  );
}


function LinkBadge() {
  return (
    <span
      className="inline-flex items-center justify-center h-5 w-9 sm:h-4 sm:w-7 rounded border border-neutral-200 dark:border-neutral-700 shrink-0"
      style={{ background: "#f8fafc" }}
    >
      <span className="text-[8px] font-bold tracking-tight leading-none text-neutral-400" aria-hidden="true">
        Link
      </span>
    </span>
  );
}

// Texto por idioma (es por defecto).
/** Países donde NO se ofrece Hotmart (a pedido de la dueña, 22-dic: Perú; el comprador paga con la tienda). */
const HOTMART_HIDDEN_COUNTRIES = new Set(["PE"]);
// Bre-B (Colombia) apagado: la llave @CB9CI9T68 no figura activa en los bancos (3 pedidos, 0 pagos). Poner en false cuando haya una llave probada.
const BREB_UNAVAILABLE = true;
/** Impuesto que Hotmart YA incluye en su total, verificado en su checkout: MX 16 % de IVA ($44,64 de $323,64) y CL 19 % ($2.667 de $16.706). */
const HOTMART_TAX_PCT: Record<string, number> = { MX: 16, CL: 19 };

const pick = (language: string, es: string, en: string, fr: string, it: string, pt: string) =>
  language === "en" ? en : language === "fr" ? fr : language === "it" ? it : language === "pt" ? pt : es;

/** Nombre corto del método para la barra fija («Pagar con OXXO · MXN 184,50»): nunca largo; las transferencias van como «transferencia». */
function methodShortName(id: string, language: string): string {
  const transfer = pick(language, "transferencia", "bank transfer", "virement", "bonifico", "transferência");
  if (isManualBankId(id)) return transfer;
  switch (id) {
    case "card": return pick(language, "tarjeta", "card", "carte", "carta", "cartão");
    case "stripe_oxxo": return "OXXO";
    case "yape": return "Yape";
    case "binance": return "Binance";
    case "clabe": return "SPEI";
    case "bre_b_co": return "Bre-B";
    case "ach_us": return pick(language, "transferencia ACH", "ACH transfer", "virement ACH", "bonifico ACH", "transferência ACH");
    case "stripe_ach": case "dlocal_transfer": case "transfer": return transfer;
    case "dlocal_cash": case "cash": return pick(language, "efectivo", "cash", "espèces", "contanti", "dinheiro");
    case "dlocal_wallet": return pick(language, "billetera", "wallet", "portefeuille", "portafoglio", "carteira");
    case "whop_addi": return "Addi";
    case "stripe_cashapp": return "Cash App";
    case "stripe_klarna": return "Klarna";
    case "stripe_bizum": return "Bizum";
    case "stripe_satispay": return "Satispay";
    case "stripe_ideal": return "iDEAL";
    case "stripe_mbway": return "MB WAY";
    case "stripe_crypto": return "cripto";
    case "paypal": return "PayPal";
    case "mercadopago": return "Mercado Pago";
    case "hotmart": return "Hotmart";
    default: return pick(language, "tarjeta", "card", "carte", "carta", "cartão");
  }
}

// Europa: no se ofrece Hotmart (en Europa se paga con Stripe: tarjeta, billeteras y métodos locales).
// Klarna en el formulario de pago: EE. UU. (USD) y estos 10 países del euro. Mantener igual que KLARNA_EUR en create-express-intent.
const KLARNA_COUNTRIES = new Set(["US", "AT", "BE", "DE", "ES", "FI", "FR", "IE", "IT", "NL", "PT"]);
// El servidor acepta Klarna solo en USD (EE. UU.) o EUR (los 10 países del euro): se ofrece únicamente con esa moneda.
const klarnaAvailable = (country: string, currency: string): boolean => {
  const cur = String(currency || "").toUpperCase();
  return country === "US" ? cur === "USD" : KLARNA_COUNTRIES.has(country) && cur === "EUR";
};
const HOSTED_ALT_ID = "__hosted_link";
const EUROPE_COUNTRIES = new Set(["AL","AD","AT","BA","BE","BG","BY","CH","CY","CZ","DE","DK","EE","ES","FI","FR","GB","GR","HR","HU","IE","IS","IT","LI","LT","LU","LV","MC","MD","ME","MK","MT","NL","NO","PL","PT","RO","RS","SE","SI","SK","SM","UA","VA","XK"]);

const LATAM_COUNTRIES = new Set(["AR", "BO", "BR", "CL", "CO", "CR", "DO", "EC", "SV", "GT", "HN", "MX", "NI", "PA", "PE", "PY", "PR", "UY", "VE"]);

/**
 * Antes, solo la fila principal de tarjeta (Stripe) mostraba los logos
 * reales de Visa/Mastercard/Apple Pay/Google Pay/Link — el resto de las
 * filas (Hotmart, transferencias, etc.) siempre usaban una pastilla de
 * texto genérico ("Visa/MC" en gris plano), incluso en los mismos países.
 * Esto se veía visiblemente menos profesional en Latinoamérica que en
 * EE.UU./Europa. Esta función centraliza el criterio: si la etiqueta es una
 * marca con logo real disponible, se usa el logo; si es un método local sin
 * logo (OXXO, SPEI, PIX, Yape...) se usa la pastilla de color, que ahí sí
 * es la mejor opción (esas marcas no tienen un logo monocromo estándar).
 */
function renderMethodBadge(badge: MethodBadge) {
  if (badge.label === "Visa") return <VisaBadge key={badge.label} />;
  if (badge.label === "Mastercard") return <MastercardBadge key={badge.label} />;
  if (badge.label === "American Express") return <AmexBadge key={badge.label} />;
  if (badge.label === "Apple Pay") return <ApplePayBadge key={badge.label} />;
  if (badge.label === "Hotmart") return <LogoBadge key={badge.label} src={hotmartLogo.url} alt="Hotmart" />;
  if (badge.label === "Mercado Pago") return <LogoBadge key={badge.label} src={mercadopagoLogo} alt="Mercado Pago" />;
  if (badge.label === "Google Pay") return <GooglePayBadge key={badge.label} />;
  if (badge.label === "Link") return <LinkBadge key={badge.label} />;
  return <BankBadge key={badge.label} {...badge} />;
}

function BankBadge({ label, bg }: { label: string; bg: string; color?: string }) {
  return (
    <span className="inline-flex items-center gap-1 h-5 px-1.5 sm:h-4 sm:px-1 rounded border border-neutral-200 bg-neutral-50/50 text-neutral-500 dark:border-neutral-700 dark:bg-neutral-800/50 dark:text-neutral-400 text-[9px] sm:text-[8px] font-medium tracking-tight leading-none shrink-0">
      <span className="w-1 h-1 rounded-full shrink-0" style={{ background: bg }} aria-hidden="true" />
      {label}
    </span>
  );
}

/** Agrupación visual de métodos para reducir la saturación del checkout. */
type MethodSection = "cards" | "transfer" | "cash" | "wallet" | "other";

const SECTION_ORDER: MethodSection[] = ["cards", "transfer", "cash", "wallet", "other"];
// México: tarjeta arriba como en el resto de países, luego efectivo (OXXO) y transferencia (SPEI).
const MX_SECTION_ORDER: MethodSection[] = ["cards", "cash", "transfer", "wallet", "other"];
function methodSection(id: string): MethodSection {
  if (["card", "dlocal_card", "stripe_bizum", "stripe_satispay", "stripe_ideal", "stripe_mbway", "stripe_crypto", "stripe_klarna", "whop_addi"].includes(id)) return "cards";
  if (["transfer", "stripe_ach", "dlocal_transfer", "clabe", "ach_us", "bre_b_co"].includes(id) || isManualBankId(id)) return "transfer";
  if (["cash", "dlocal_cash", "stripe_oxxo"].includes(id)) return "cash";
  if (["yape", "binance", "paypal", "dlocal_wallet", "stripe_cashapp", "stripe_crypto"].includes(id)) return "wallet";
  return "other";
}

const SECTION_LABELS: Record<MethodSection, Record<string, string>> = {
  cards: { es: "Tarjetas", en: "Cards", pt: "Cartões", fr: "Cartes", it: "Carte" },
  transfer: { es: "Transferencias bancarias", en: "Bank Transfers", pt: "Transferências bancárias", fr: "Virements bancaires", it: "Bonifici bancari" },
  cash: { es: "Pago en efectivo", en: "Cash Payments", pt: "Pagamento em dinheiro", fr: "Paiement en espèces", it: "Pagamento in contanti" },
  wallet: { es: "Billeteras digitales", en: "Digital Wallets", pt: "Carteiras digitais", fr: "Portefeuilles numériques", it: "Portafogli digitali" },
  other: { es: "O paga por otra plataforma", en: "Or pay via another platform", pt: "Ou pague por outra plataforma", fr: "Ou payez via une autre plateforme", it: "Oppure paga con un'altra piattaforma" },
};

function sectionLabel(section: MethodSection, language: string) {
  return SECTION_LABELS[section][language] ?? SECTION_LABELS[section].es;
}





const WHATSAPP_URL = "https://wa.me/12512724704";

// dLocal Go — moneda de cobro por país (cuando dLocal la soporta).
const DLOCAL_CURRENCY_BY_COUNTRY: Record<string, string> = {
  MX: "MXN", CO: "COP", BR: "BRL", AR: "ARS", CL: "CLP", PE: "PEN",
  UY: "UYU", EC: "USD", CR: "CRC", GT: "GTQ", PA: "USD", DO: "DOP",
  BO: "BOB", PY: "PYG", SV: "USD", HN: "HNL", NI: "NIO", PR: "USD",
  US: "USD",
};

// Rails locales de dLocal Go, separados por tipo (transferencia / efectivo).
// La cobertura real por país vive en src/lib/dlocalCoverage.ts
const DLOCAL_COUNTRIES = DLOCAL_COUNTRY_CODES;

// Binance Pay values are loaded from `binance_pay_configs` via `useBinancePayConfig`.
// See admin panel at /admin/binance-config.


type MethodBadge = { label: string; bg: string; color: string };


// Etiqueta corta de ayuda por método (solo presentación).
const methodHint = (id: string, language: string): { text: string; cls: string } | null => {
  const L = (es: string, en: string, fr: string, it: string, pt: string) =>
    language === "en" ? en : language === "fr" ? fr : language === "it" ? it : language === "pt" ? pt : es;
  if (["yape", "dlocal_wallet", "clabe", "stripe_cashapp", "stripe_bizum", "stripe_satispay", "stripe_mbway"].includes(id))
    return { text: L("Pago rápido", "Fast pay", "Paiement rapide", "Pagamento rapido", "Pagamento rápido"), cls: "bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200" };
  if (id === "paypal")
    return { text: L("Billetera", "Wallet", "Portefeuille", "Portafoglio", "Carteira"), cls: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200" };
  if (id === "binance" || id === "stripe_crypto")
    return { text: L("Cripto", "Crypto", "Crypto", "Cripto", "Cripto"), cls: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-200" };
  if (id === "stripe_oxxo")
    return { text: L("Pago en efectivo", "Cash payment", "Paiement en espèces", "Pagamento in contanti", "Pagamento em dinheiro"), cls: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200" };
  if (id === "cash" || id === "dlocal_cash")
    return { text: L("Sin tarjeta", "No card", "Sans carte", "Senza carta", "Sem cartão"), cls: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200" };
  if (id === "stripe_klarna" || id === "whop_addi")
    return { text: L("En cuotas", "Pay later", "En plusieurs fois", "A rate", "Parcelado"), cls: "bg-pink-100 text-pink-800 dark:bg-pink-900/40 dark:text-pink-200" };
  if (["transfer", "dlocal_transfer", "stripe_ach", "stripe_ideal", "ach_us", "bre_b_co"].includes(id) || isManualBankId(id))
    return { text: L("Desde tu banco", "From your bank", "Depuis votre banque", "Dalla tua banca", "Do seu banco"), cls: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200" };
  return null;
};

// Color del icono de cada tipo de método (solo presentación): ayuda a distinguirlos de un vistazo.
const methodTone = (id: string): string => {
  if (id === "card" || id.startsWith("stripe")) return "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300";
  if (id === "transfer" || id === "dlocal_transfer" || id === "clabe" || id === "ach_us" || id === "bre_b_co" || isManualBankId(id)) return "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300";
  if (id === "cash" || id === "dlocal_cash") return "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300";
  if (id === "yape" || id === "dlocal_wallet" || id === "dlocal_card") return "bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300";
  if (id === "paypal") return "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300";
  if (id === "binance") return "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300";
  return "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400";
};

const getStripeVisibleMethodsBase = (language: string): Record<string, Omit<PaymentMethodRow, "id" | "methodKey" | "badge">> => ({
  stripe_apple_pay: {
    icon: Smartphone,
    title: "Apple Pay",
    sub: (language === "es" ? "Paga con Touch ID / Face ID desde tu iPhone, iPad o Mac (Safari)." : "Pay with Touch ID / Face ID from your iPhone, iPad or Mac (Safari)."),
    badges: [{ label: " Pay", bg: "#000000", color: "#ffffff" }],
  },
  stripe_google_pay: {
    icon: Smartphone,
    title: "Google Pay",
    sub: "Pay with your Google account from Android or Chrome.",
    badges: [{ label: "G Pay", bg: "#ffffff", color: "#1F2937" }],
  },
  stripe_oxxo: {
    icon: Banknote,
    title: "OXXO",
    sub: "Pay at OXXO stores (Mexico) through Stripe's secure form.",
    badges: [{ label: "OXXO", bg: "#E31E24", color: "#ffffff" }],
  },
  stripe_boleto: {
    icon: Banknote,
    title: "Boleto",
    sub: (language === "es" ? "Voucher bancario para Brasil dentro de Stripe." : "Bank voucher for Brazil inside Stripe."),
    badges: [{ label: "Boleto", bg: "#1F2937", color: "#ffffff" }],
  },
  stripe_pix: {
    icon: Smartphone,
    title: "Pix",
    sub: (language === "es" ? "Transferencia instantánea para Brasil dentro de Stripe." : "Instant bank transfer for Brazil inside Stripe."),
    badges: [{ label: "Pix", bg: "#32BCAD", color: "#06211F" }],
  },
  stripe_ideal: {
    icon: Building2,
    title: "iDEAL",
    sub: (language === "es" ? "Banca online de Países Bajos dentro de Stripe." : "Online banking from Netherlands inside Stripe."),
    badges: [{ label: "iDEAL", bg: "#CC0066", color: "#ffffff" }],
  },
  stripe_bancontact: {
    icon: Building2,
    title: "Bancontact",
    sub: (language === "es" ? "Pago local de Bélgica dentro de Stripe." : "Local payment from Belgium inside Stripe."),
    badges: [{ label: "Bancontact", bg: "#005498", color: "#ffffff" }],
  },
  stripe_sepa_debit: {
    icon: Banknote,
    title: "SEPA débito directo",
    sub: (language === "es" ? "Débito bancario para zona euro dentro de Stripe." : "Bank debit for Eurozone inside Stripe."),
    badges: [{ label: "SEPA", bg: "#003399", color: "#ffffff" }],
  },
  stripe_giropay: {
    icon: Building2,
    title: "Giropay",
    sub: (language === "es" ? "Banca online de Alemania dentro de Stripe." : "Online banking from Germany inside Stripe."),
    badges: [{ label: "Giropay", bg: "#0B5AA6", color: "#ffffff" }],
  },
  stripe_sofort: {
    icon: Building2,
    title: "Sofort",
    sub: (language === "es" ? "Transferencia instantánea dentro de Stripe." : "Instant transfer inside Stripe."),
    badges: [{ label: "Sofort", bg: "#EE3423", color: "#ffffff" }],
  },
  stripe_eps: {
    icon: Building2,
    title: "EPS",
    sub: (language === "es" ? "Banca online de Austria dentro de Stripe." : "Online banking from Austria inside Stripe."),
    badges: [{ label: "EPS", bg: "#C8102E", color: "#ffffff" }],
  },
  stripe_p24: {
    icon: Building2,
    title: "Przelewy24 (P24)",
    sub: (language === "es" ? "Banca online de Polonia dentro de Stripe." : "Online banking from Poland inside Stripe."),
    badges: [{ label: "P24", bg: "#D71920", color: "#ffffff" }],
  },
  stripe_blik: {
    icon: Smartphone,
    title: "BLIK",
    sub: (language === "es" ? "Pago móvil de Polonia dentro de Stripe." : "Mobile payment from Poland inside Stripe."),
    badges: [{ label: "BLIK", bg: "#111827", color: "#ffffff" }],
  },
  stripe_multibanco: {
    icon: Banknote,
    title: "Multibanco",
    sub: (language === "es" ? "Pago local de Portugal dentro de Stripe." : "Local payment from Portugal inside Stripe."),
    badges: [{ label: "Multibanco", bg: "#1F4E79", color: "#ffffff" }],
  },
  stripe_mb_way: {
    icon: Smartphone,
    title: "MB WAY",
    sub: (language === "es" ? "Pago móvil de Portugal dentro de Stripe." : "Mobile payment from Portugal inside Stripe."),
    badges: [{ label: "MB WAY", bg: "#00A3E0", color: "#001B2D" }],
  },
  stripe_twint: {
    icon: Smartphone,
    title: "TWINT",
    sub: (language === "es" ? "Pago móvil de Suiza dentro de Stripe." : "Mobile payment from Switzerland inside Stripe."),
    badges: [{ label: "TWINT", bg: "#FF5A00", color: "#ffffff" }],
  },
  stripe_mobilepay: {
    icon: Smartphone,
    title: "MobilePay",
    sub: (language === "es" ? "Pago móvil de Dinamarca/Finlandia dentro de Stripe." : "Mobile payment from Denmark/Finland inside Stripe."),
    badges: [{ label: "MobilePay", bg: "#5A78FF", color: "#ffffff" }],
  },
  stripe_bacs_debit: {
    icon: Banknote,
    title: "Bacs débito directo",
    sub: (language === "es" ? "Débito bancario de Reino Unido dentro de Stripe." : "Bank debit from United Kingdom inside Stripe."),
    badges: [{ label: "Bacs", bg: "#1F2937", color: "#ffffff" }],
  },
  stripe_acss_debit: {
    icon: Banknote,
    title: (language === "es" ? "Débito bancario Canadá" : "Canada Bank Debit"),
    sub: (language === "es" ? "Débito preautorizado de Canadá dentro de Stripe." : "Pre-authorized debit from Canada inside Stripe."),
    badges: [{ label: "ACSS", bg: "#D80621", color: "#ffffff" }],
  },
  stripe_afterpay_clearpay: {
    icon: CreditCard,
    title: "Afterpay / Clearpay",
    sub: (language === "es" ? "Compra ahora y paga en cuotas dentro de Stripe." : "Buy now and pay in installments inside Stripe."),
    badges: [{ label: "Afterpay", bg: "#B2FCE4", color: "#0A0A0A" }],
  },
  stripe_affirm: {
    icon: CreditCard,
    title: "Affirm",
    sub: (language === "es" ? "Compra ahora y paga después dentro de Stripe." : "Buy now and pay later inside Stripe."),
    badges: [{ label: "Affirm", bg: "#4A4AF4", color: "#ffffff" }],
  },
  stripe_alipay: {
    icon: Smartphone,
    title: "Alipay",
    sub: (language === "es" ? "Pago local de Asia dentro de Stripe." : "Local payment from Asia inside Stripe."),
    badges: [{ label: "Alipay", bg: "#1677FF", color: "#ffffff" }],
  },
  stripe_wechat_pay: {
    icon: Smartphone,
    title: "WeChat Pay",
    sub: (language === "es" ? "Pago local de China dentro de Stripe." : "Local payment from China inside Stripe."),
    badges: [{ label: "WeChat", bg: "#07C160", color: "#001B0A" }],
  },
  stripe_grabpay: {
    icon: Smartphone,
    title: "GrabPay",
    sub: (language === "es" ? "Pago local del sudeste asiático dentro de Stripe." : "Local payment from Southeast Asia inside Stripe."),
    badges: [{ label: "GrabPay", bg: "#00B14F", color: "#ffffff" }],
  },
  stripe_paynow: {
    icon: Smartphone,
    title: "PayNow",
    sub: (language === "es" ? "Pago local de Singapur dentro de Stripe." : "Local payment from Singapore inside Stripe."),
    badges: [{ label: "PayNow", bg: "#7B1FA2", color: "#ffffff" }],
  },
  stripe_konbini: {
    icon: Banknote,
    title: "Konbini",
    sub: (language === "es" ? "Pago en tiendas de conveniencia de Japón dentro de Stripe." : "Payment at convenience stores in Japan inside Stripe."),
    badges: [{ label: "Konbini", bg: "#D32F2F", color: "#ffffff" }],
  },
});

// Italian presentation only; payment methods and availability remain unchanged.

// (la base se genera en inglés y aquí se pasa a italiano).
const IT_METHOD_TEXT: Record<string, string> = {
  "Pay with Touch ID / Face ID from your iPhone, iPad or Mac (Safari).": "Paga con Touch ID / Face ID da iPhone, iPad o Mac (Safari).",
  "Pay with your Google account from Android or Chrome.": "Paga con il tuo account Google da Android o Chrome.",
  "Pay at OXXO stores (Mexico) through Stripe's secure form.": "Paga nei negozi OXXO (Messico) tramite il modulo sicuro di Stripe.",
  "Bank voucher for Brazil inside Stripe.": "Voucher bancario per il Brasile tramite Stripe.",
  "Instant bank transfer for Brazil inside Stripe.": "Bonifico istantaneo per il Brasile tramite Stripe.",
  "Online banking from Netherlands inside Stripe.": "Home banking dei Paesi Bassi tramite Stripe.",
  "Local payment from Belgium inside Stripe.": "Pagamento locale del Belgio tramite Stripe.",
  "SEPA débito directo": "Addebito diretto SEPA",
  "Bank debit for Eurozone inside Stripe.": "Addebito bancario per l'area euro tramite Stripe.",
  "Online banking from Germany inside Stripe.": "Home banking della Germania tramite Stripe.",
  "Instant transfer inside Stripe.": "Bonifico istantaneo tramite Stripe.",
  "Online banking from Austria inside Stripe.": "Home banking dell'Austria tramite Stripe.",
  "Online banking from Poland inside Stripe.": "Home banking della Polonia tramite Stripe.",
  "Mobile payment from Poland inside Stripe.": "Pagamento mobile della Polonia tramite Stripe.",
  "Local payment from Portugal inside Stripe.": "Pagamento locale del Portogallo tramite Stripe.",
  "Mobile payment from Portugal inside Stripe.": "Pagamento mobile del Portogallo tramite Stripe.",
  "Mobile payment from Switzerland inside Stripe.": "Pagamento mobile della Svizzera tramite Stripe.",
  "Mobile payment from Denmark/Finland inside Stripe.": "Pagamento mobile di Danimarca/Finlandia tramite Stripe.",
  "Bacs débito directo": "Addebito diretto Bacs",
  "Bank debit from United Kingdom inside Stripe.": "Addebito bancario del Regno Unito tramite Stripe.",
  "Canada Bank Debit": "Addebito bancario Canada",
  "Pre-authorized debit from Canada inside Stripe.": "Addebito preautorizzato del Canada tramite Stripe.",
  "Buy now and pay in installments inside Stripe.": "Acquista ora e paga a rate tramite Stripe.",
  "Buy now and pay later inside Stripe.": "Acquista ora e paga dopo tramite Stripe.",
  "PayPal processed within Stripe's secure form.": "PayPal elaborato nel modulo sicuro di Stripe.",
  "Local payment from Asia inside Stripe.": "Pagamento locale dall'Asia tramite Stripe.",
  "Local payment from China inside Stripe.": "Pagamento locale dalla Cina tramite Stripe.",
  "Local payment from Southeast Asia inside Stripe.": "Pagamento locale dal Sud-est asiatico tramite Stripe.",
  "Local payment from Singapore inside Stripe.": "Pagamento locale da Singapore tramite Stripe.",
  "Payment at convenience stores in Japan inside Stripe.": "Pagamento nei convenience store del Giappone tramite Stripe.",
};

const getStripeVisibleMethods = (language: string): Record<string, Omit<PaymentMethodRow, "id" | "methodKey" | "badge">> => {
  const base = getStripeVisibleMethodsBase(language === "it" ? "en" : language);
  if (language !== "it") return base;
  return Object.fromEntries(
    Object.entries(base).map(([k, v]) => [
      k,
      { ...v, title: typeof v.title === "string" ? (IT_METHOD_TEXT[v.title] ?? v.title) : v.title, sub: typeof v.sub === "string" ? (IT_METHOD_TEXT[v.sub] ?? v.sub) : v.sub },
    ]),
  ) as Record<string, Omit<PaymentMethodRow, "id" | "methodKey" | "badge">>;
};

export const PaymentMethodsGroup = memo(function PaymentMethodsGroup({ parentSku, upsellSlot }: { parentSku?: string | null; /** «Agrega a tu pedido y ahorra»: se muestra debajo del método de pago, justo antes del botón de pagar (ver `upsellInRow`). */ upsellSlot?: React.ReactNode } = {}) {
  const navigate = useNavigate();
  const { items, buyer, coupon, couponPercent, selectedMethod, setSelectedMethod } = useCheckoutPruebaStore();
  const region = useRegionTier();
  const countryCode = (region.country || "").toUpperCase();
  const isLatam = ["AR", "BO", "BR", "CL", "CO", "CR", "DO", "EC", "SV", "GT", "HN", "MX", "PA", "PY", "PE", "PR", "UY"].includes(countryCode);
  const { language } = useI18n();
  const t = getCheckoutUI(language);
  const overridesFor = useSkuOverridesResolver();
  const shippingCostUSD = 8; // Tarifa plana única: $8 USD para todo el mundo

  const { 
    subtotalLocal, 
    discountLocal, 
    shippingLocal, 
    totalLocal, 
    currency 
  } = useCheckoutTotal(
    items, 
    couponPercent, 
    region.tier, 
    countryCode, 
    shippingCostUSD, 
    overridesFor
  );

  const totals = useMemo(() => calcTotals(items, couponPercent, region.tier), [items, couponPercent, region.tier]);
  const { total, subtotal } = totals;
  
  // Lógica de envío centralizada
  const shippingUsd = items.some((i) => i.isPhysical) ? shippingCostUSD : 0;
  const grandTotalUsd = total + shippingUsd;
  const totalUsd = useMemo(() => grandTotalUsd.toFixed(2), [grandTotalUsd]);
  
  const penTotals = calcTotalsPen(items, couponPercent, countryCode);
  const isRestricted = RESTRICTED_CURRENCY_COUNTRIES.has(countryCode);
  const local = useLocalCurrency(total); // For overrides and loading state
  void local;

  const [isFallingBackToUsd, setIsFallingBackToUsd] = useState(false);

  // Si el país tiene restricciones o se elige un método global,
  // forzamos el precio en USD para que coincida con el cobro real.
  const isGlobalGateway = selectedMethod && (
    selectedMethod.startsWith("stripe") || 
    selectedMethod.startsWith("dlocal") || 
    selectedMethod === "card" || 
    selectedMethod === "binance" ||
    selectedMethod === "clabe" ||
    selectedMethod === "ach_us" ||
    selectedMethod === "yape" ||
    selectedMethod === "transfer"
  );
  
  const showUsdOnly = isFallingBackToUsd;
  const localTotalLabel = formatLocalDirect(totalLocal, countryCode);
  const currentUsdRef = totalLocal / (exchangeRates[currency] || 1);

  const penBadge = (penTotals && !isGlobalGateway) ? formatPen(penTotals.total + shippingLocal) : null;
  const isActuallyShowingLocal = !region.loading && !local.loading;
  
  // Badge principal: SIEMPRE en moneda local del país EXCEPTO en países restringidos (AR/HN) 
  // o cuando se usa un gateway global, donde se fuerza USD.
  const priceBadge = penBadge ?? localTotalLabel;
  // Usamos el usdReference calculado por sumItemsLocal que ya contempla el USD Regional.
  // Solo moneda local en el precio (sin "· $10" en dólares): evita confundir dólares con moneda local.
  const usdSuffix = "";
  const finalPriceLabel = isActuallyShowingLocal ? `${priceBadge}${usdSuffix}` : "...";
  // Botón de pago de los métodos MANUALES (Yape, SPEI, ACH, Bre-B, transferencias…): «Pagar con Yape · S/ 33,75».
  // Al tocarlo se registra el pedido como pendiente, se avisa por correo y se abre WhatsApp para enviar el comprobante
  // (es lo que antes hacía «Ya pagué»; solo cambia el texto). El precio es el mismo que muestra su panel.
  const payWith = (name: string, price: string = finalPriceLabel) =>
    `${pick(language, "Pagar con", "Pay with", "Payer avec", "Paga con", "Pagar com")} ${name} · ${price}`;
  
  // Loading state detection for pricing across all components
  const pricingIsLoading = region.loading || local.loading;
  const localBadge = "";



  const { trackPurchase } = usePurchaseTracking();
  const [selected, setSelected] = useState<Method | null>(null);

  // La barra fija de compra (StickyPayCTA) dice «Pagar con {método} · {precio}»: se publica aquí el método elegido y su precio
  // (el mismo del botón; en las transferencias con Wise es el monto en la moneda de la cuenta).
  const publishPay = useDisplayTotal((st) => st.set);
  useEffect(() => {
    let price: string | null = isActuallyShowingLocal ? finalPriceLabel : null;
    if (selected && isManualBankId(selected)) {
      price = formatCurrencyAmount(bankAmount(MANUAL_BANKS[selected], local, Number(totalUsd)), MANUAL_BANKS[selected].currency);
    }
    publishPay({ price, methodName: selected ? methodShortName(selected, language) : null });
  }, [selected, finalPriceLabel, isActuallyShowingLocal, local, totalUsd, language, publishPay]);
  // Método que el comprador tocó ANTES de llenar sus datos: se queda marcado y se confirma solo cuando los datos están completos (antes lo rebotaba al formulario sin marcar nada).
  const [earlyMethod, setEarlyMethod] = useState<Method | null>(null);
  const [selectedCardRow, setSelectedCardRow] = useState<string | null>(null);
  const [dlocalDocument, setDlocalDocument] = useState("");
  const [mpLoading, setMpLoading] = useState<Method | null>(null);
  // Whop (billetera / Nequi en Colombia): pedido creado por el servidor + plan que se abre en su checkout incrustado.
  const [whopSession, setWhopSession] = useState<{ kind: WhopKind; sig: string; checkoutConfiguration: string; orderId: string; email: string; phone?: string; name?: string; country?: string } | null>(null);
  const [whopBroken, setWhopBroken] = useState(false);
  // ¿Whop está listo en el servidor? Optimista; un «no» se recuerda 10 min para no parpadear en cada carga.
  const [whopReady, setWhopReady] = useState<boolean>(() => {
    try { const t = Number(sessionStorage.getItem("ilr_whop_unavailable") || 0); return !(t && Date.now() - t < 10 * 60 * 1000); } catch { return true; }
  });
  const [showStripe, setShowStripe] = useState(false);
  const [stripeLoading, setStripeLoading] = useState(false);
  const [stripeError, setStripeError] = useState<MappedStripeError | null>(null);
  const [hostedLoading, setHostedLoading] = useState(false);
  // Regreso desde la página de Stripe sin pagar: cuántas veces pasó en esta sesión (la tarjeta se permite reintentar solo 2 veces más).
  const MAX_CARD_RETRIES = 2;
  const [stripeBackCount, setStripeBackCount] = useState(() => {
    try { return Number(sessionStorage.getItem("ilr_stripe_back") || "0") || 0; } catch { return 0; }
  });
  const [showStripeBack, setShowStripeBack] = useState(false);
  useEffect(() => {
    try {
      const u = new URL(window.location.href);
      if (u.searchParams.get("stripe") !== "cancelado") return;
      const n = (Number(sessionStorage.getItem("ilr_stripe_back") || "0") || 0) + 1;
      sessionStorage.setItem("ilr_stripe_back", String(n));
      setStripeBackCount(n);
      setShowStripeBack(true);
      u.searchParams.delete("stripe");
      window.history.replaceState(null, "", u.toString());
    } catch { /* sin almacenamiento */ }
  }, []);
  const cardRetriesLeft = Math.max(0, MAX_CARD_RETRIES + 1 - stripeBackCount);

  // `selectedMethod` en el store se guarda en localStorage. Sin este reinicio,
  // un método elegido en una visita anterior (abandonada) podría quedar
  // "pegado" y ocultar la barra fija de pago en una compra nueva, antes de
  // que el comprador haya elegido nada esta vez.
  useEffect(() => {
    useCheckoutPruebaStore.getState().setSelectedMethod(null);
  }, []);

  const [stripeRetryKey, setStripeRetryKey] = useState(0);
  const [stripeFrameMounted, setStripeFrameMounted] = useState(false);
  const [stripeElapsed, setStripeElapsed] = useState(0);
  const [stripeAutoRetried, setStripeAutoRetried] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedBinance, setCopiedBinance] = useState(false);
  const [copiedClabe, setCopiedClabe] = useState(false);
  const [copiedBreb, setCopiedBreb] = useState(false);
  const [copiedBank, setCopiedBank] = useState<string | null>(null);
  const [copiedAch, setCopiedAch] = useState<"routing" | "account" | null>(null);
  const [hotmartCfg, setHotmartCfg] = useState<HotmartConfig>({ fallbackUrl: null, urlsByCountry: {}, pricesByCountry: {}, excluded: [] });
  const [methodError, setMethodError] = useState<{ method: Method; message: string } | null>(null);
  // Aviso «el precio de Hotmart no incluye impuestos» (un solo botón OK) al tocar la fila de Hotmart.
  const [hotmartNoticeOpen, setHotmartNoticeOpen] = useState(false);
  const [cfgReload, setCfgReload] = useState(0);

  useEffect(() => {
    if (!parentSku) { setHotmartCfg({ fallbackUrl: null, urlsByCountry: {}, pricesByCountry: {}, excluded: [] }); return; }
    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase
          .from("digital_products")
          .select("hotmart_url, hotmart_urls_by_country, hotmart_prices_by_country, hotmart_excluded_countries")
          .eq("sku", parentSku)
          .maybeSingle();
        if (cancelled || !data) return;
        const row = data as unknown as {
          hotmart_url: string | null;
          hotmart_urls_by_country: Record<string, string> | null;
          hotmart_prices_by_country: Record<string, HotmartCountryPrice> | null;
          hotmart_excluded_countries: string[] | null;
        };
        setHotmartCfg({
          fallbackUrl: row.hotmart_url,
          urlsByCountry: row.hotmart_urls_by_country ?? {},
          pricesByCountry: row.hotmart_prices_by_country ?? {},
          excluded: (row.hotmart_excluded_countries ?? []).map((c) => String(c).toUpperCase()),
        });
      } catch { /* noop */ }
    })();
    return () => { cancelled = true; };
  }, [parentSku, cfgReload]);


  const redirectingRef = useRef(false);
  const stripeAnchorRef = useRef<HTMLDivElement | null>(null);
  const paymentElementMode = useMemo(isPaymentElementMode, []);
  const [peUnavailable, setPeUnavailable] = useState(false);
  const cardHostedOnly = useMemo(isCardHostedOnly, []);
  // Si el formulario nuevo no carga, se vuelve solo al anterior.
  const peActive = paymentElementMode && !peUnavailable;
  const stripeContainerRef = useRef<HTMLDivElement | null>(null);
  const hasPhysicalItems = items.some(i => i.isPhysical);
  const valid = isBuyerValid(buyer, hasPhysicalItems);

  const requestBuyerInfo = () => {
    window.dispatchEvent(new CustomEvent(BUYER_ERRORS_EVENT));
  };

  const stripePromise = (() => {
    try { return getStripe(); } catch { return null; }
  })();

  useEffect(() => {
    const reset = () => { redirectingRef.current = false; setMpLoading(null); };
    window.addEventListener("pageshow", reset);
    window.addEventListener("focus", reset);
    return () => {
      window.removeEventListener("pageshow", reset);
      window.removeEventListener("focus", reset);
    };
  }, []);
  useEffect(() => {
    // Al cargar el checkout, nos aseguramos que el store y el estado local estén sincronizados
    if (selected) setSelectedMethod(selected);
  }, [selected, setSelectedMethod]);

  const cartSignature = JSON.stringify({
    items: items.map((i) => ({ id: i.id, price: itemPrice(i, region.tier), q: i.quantity })),
    coupon, couponPercent, tier: region.tier,
  });
  const prevSig = useRef(cartSignature);
  useEffect(() => {
    if (prevSig.current !== cartSignature) {
      prevSig.current = cartSignature;
      // El PaymentIntent guardado corresponde al total anterior: al agregar o
      // quitar un upsell hay que descartarlo para que Stripe cobre el nuevo total.
      useCheckoutPruebaStore.getState().setClientSecret(null);
      setShowStripe(false);
      setStripeRetryKey((k) => k + 1);
    }
  }, [cartSignature]);

  // Precios siempre frescos para el callback de Stripe (evita closures stale
  // que enviaban el monto sin el upsell recién agregado).
  const pricingRef = useRef({ currentUsdRef, localTotalLabel, totalLocal, currency });
  pricingRef.current = { currentUsdRef, localTotalLabel, totalLocal, currency };

  const captureAbandonedCheckout = useCallback(async (paymentMethod?: string, force = false) => {
    const s = useCheckoutPruebaStore.getState();
    if (!isBuyerValid(s.buyer)) return false;
    return trackAbandonedCheckoutNow({
      email: s.buyer.email.trim().toLowerCase(),
      name: s.buyer.fullName.trim(),
      phone: s.buyer.phone ?? "",
      productType: s.items[0]?.id || "checkout",
      language,
      country: (region.country || localStorage.getItem("ilr_country") || "").toUpperCase().slice(0, 2),
      items: s.items,
      paymentMethod,
      force,
      currency: "USD", // Forzado a USD para Ads/Tracking
    });
  }, [language, region.country]);

  const fetchClientSecret = useCallback(async (): Promise<string> => {
    const s = useCheckoutPruebaStore.getState();
    // Return early if we already have a secret in the store to avoid double fetching
    if (s.clientSecret) return s.clientSecret;

    if (!isBuyerValid(s.buyer)) throw new Error(t.completeYourData);
    // No bloquea el checkout: la captura del carrito viaja en segundo plano.
    void captureAbandonedCheckout(selected || "stripe", true);
    setStripeLoading(true);
    setStripeError(null);
    const parts = s.buyer.fullName.trim().split(/\s+/);
    const firstName = parts[0].slice(0, 50);
    const lastName = (parts.slice(1).join(" ") || parts[0]).slice(0, 50);
    const toAbsUrl = (u?: string) => {
      if (!u) return undefined;
      if (/^https?:\/\//i.test(u)) return u;
      try { return new URL(u, window.location.origin).toString(); } catch { return undefined; }
    };
    try {
      const country = (region.country || localStorage.getItem("ilr_country") || "PE").toUpperCase().slice(0, 2);
      const initiallyRestricted = RESTRICTED_CURRENCY_COUNTRIES.has(country);

      /**
       * Refresca el PaymentIntent solicitando un nuevo clientSecret si el actual falla
       * o si la conexión fue inestable.
       */
      const refreshPaymentIntent = async () => {
        useCheckoutPruebaStore.getState().setClientSecret(null);
        return fetchSecret();
      };

      const fetchSecret = async (retryForRestricted = false) => {
        const live = pricingRef.current;
        const pricing = {
          priceUsd: live.currentUsdRef,
          currencyCode: live.currency,
          priceLabel: live.localTotalLabel,
          exchangeRate: live.currentUsdRef > 0 ? live.totalLocal / live.currentUsdRef : 1,
          finalPriceAmount: live.totalLocal,
        };

        const payload = getPaymentPayload(
          pricing,
          selected === "stripe_ach" ? "stripe" : selected === "stripe_cashapp" ? "stripe" : "stripe",
          country
        );

        const { data, error } = await invokeWithRetry<{ clientSecret?: string }>("create-checkout-prueba", {
          body: {
            environment: getStripeEnvironment(),
            items: s.items.map((i) => ({
              id: i.id, name: i.name, price: itemPrice(i, region.tier),
              quantity: i.quantity, image: toAbsUrl(i.image), description: i.description,
            })),
            currency: payload.currency,
            amount: payload.amount,
            stripePaymentMethod: selected === "stripe_ach" ? "us_bank_account" : selected === "stripe_cashapp" ? "cashapp" : selected === "stripe_klarna" ? "klarna" : selected === "stripe_bizum" ? "bizum" : selected === "stripe_satispay" ? "satispay" : selected === "stripe_ideal" ? "ideal" : selected === "stripe_mbway" ? "mb_way" : selected === "stripe_crypto" ? "crypto" : "card",
            couponPercent: s.couponPercent,
            couponCode: s.coupon ?? undefined,
            contact: {
              email: s.buyer.email.trim(),
              phone: (s.buyer.phone ?? "").trim().slice(0, 20) || undefined,
              firstName, lastName,
              country,
              address: (s.buyer.address ?? "").slice(0, 160) || undefined,
              city: (s.buyer.city ?? "").slice(0, 80) || undefined,
              state: (s.buyer.state ?? "").slice(0, 80) || undefined,
              zip: (s.buyer.zip ?? "").slice(0, 24) || undefined,
            },
            returnUrl: `${window.location.origin}/checkouts/return?session_id={CHECKOUT_SESSION_ID}`,
            isRestrictedRetry: retryForRestricted || initiallyRestricted,
          },
        }, { attempts: 3, baseDelayMs: 500 });
        
        if (error || !data?.clientSecret) {
          const detail = (error as any)?.edgeDetail || (error as any)?.detail;
          const stripeReason = (data as any)?.reason || (error as any)?.reason;
          const msg = detail || (error as { message?: string } | null)?.message || t.errorPayment;
          
          console.error("[Stripe] Create session failed:", { error, data, stripeReason });

          // Fallback logic for currency restrictions
          const isCurrencyError = msg.toLowerCase().includes("currency") || 
                                 msg.toLowerCase().includes("adaptive pricing") ||
                                 (stripeReason || "").toLowerCase().includes("currency");

          if (isCurrencyError && !retryForRestricted && !initiallyRestricted) {
            console.warn("[Stripe] Fallback to USD triggered...");
            setIsFallingBackToUsd(true);
            return fetchSecret(true); // Recursive retry for restricted
          }
          
          throw new Error(msg);
        }
        const secret = data.clientSecret;
        // Store secret globally so retry logic can clear it
        useCheckoutPruebaStore.getState().setClientSecret(secret);
        return secret;
      };

      const clientSecret = await fetchSecret();


      captureEmailContact({
        email: s.buyer.email.trim().toLowerCase(),
        name: s.buyer.fullName.trim(),
        metadata: { phone: s.buyer.phone ?? "", processor: "stripe" },
      });
      return clientSecret;

    } catch (err) {
      const mapped = mapStripeError(err, language as StripeLang);
      setStripeError(mapped);

      // Si Stripe rechazó el correo, se borra el valor guardado para no repetir el error.
      const rawMessage = (err as any)?.message || "";
      const rawCode = (err as any)?.code || (err as any)?.stripe_code || "";
      const isRealEmailFormatError = rawCode === "email_invalid"
        || rawCode === "parameter_invalid_email"
        || /invalid.{0,12}email|email.{0,12}invalid/i.test(rawMessage);
      if (isRealEmailFormatError) {
        useCheckoutPruebaStore.getState().setBuyer({ email: "" });
        window.dispatchEvent(new CustomEvent(CLEAR_INVALID_EMAIL_EVENT));
      }
      
      
      // Auto-fallback UI if it's a currency error
      if (mapped.code === "currency_restricted" && !isFallingBackToUsd) {
        setIsFallingBackToUsd(true);
      }
      
      try {
        const s2 = useCheckoutPruebaStore.getState();
        const totals = calcTotals(s2.items, s2.couponPercent, region.tier);
        // Prioritize the detailed edge error attached by invokeWithRetry
        const edgeDetail = (err as any)?.edgeDetail;
        const detail = edgeDetail || await extractEdgeErrorMessage(err);
        const raw = err instanceof Error ? err.message : String(err);
        trackPaymentError({
          provider: selected === "card" ? "stripe_card" : String(selected),
          skus: s2.items.map((i) => i.id),
          reason: detail && !looksTechnical(detail) ? detail : (detail || raw),
          value: totals.total,
          currency: "USD", // Forzado a USD para Ads/Tracking
          content_name: `Stripe Error: ${detail || raw}`, // Incluimos el error en el tracking para el admin
        });
      } catch { /* noop */ }
      throw err;

    } finally {
      setStripeLoading(false);
    }
    // Depend only on region.tier/country — buyer/items are read fresh from
    // the store inside the callback, so the reference stays stable across
    // typing and avoids remounting the EmbeddedCheckoutProvider (blank screen).
  }, [region.tier, region.country, selected, language, t.completeYourData, t.errorPayment, captureAbandonedCheckout]);

  // Memoize the options object per cart signature. A new object reference on
  // every render forces Stripe to remount the iframe → blank/duplicated form.
  const stripeOptions = useMemo(() => ({ fetchClientSecret }), [fetchClientSecret]);


  const payMercado = async (paymentType: "cash" | "transfer") => {
    if (!valid) { requestBuyerInfo(); return; }
    if (redirectingRef.current) return;
    const s = useCheckoutPruebaStore.getState();
    const totals = calcTotals(s.items, s.couponPercent, region.tier);
    redirectingRef.current = true;
    setMpLoading(paymentType);
    setMethodError(null);
    
    try {
      void captureAbandonedCheckout(`mercadopago_${paymentType}`, true);
      captureEmailContact({
        email: s.buyer.email.trim().toLowerCase(),
        name: s.buyer.fullName.trim(),
        metadata: { phone: s.buyer.phone ?? "", processor: "mercadopago", paymentType },
      });

      const pricing = {
        priceUsd: currentUsdRef,
        currencyCode: currency,
        priceLabel: localTotalLabel,
        exchangeRate: totalLocal / currentUsdRef,
        finalPriceAmount: totalLocal,
      };
      const payload = getPaymentPayload(pricing, "mercadopago", countryCode);

      const mpOrderId = `ILR-MP-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      // Mercado Pago cobra en soles: el WhatsApp de "pago pendiente" lleva ese importe.
      rememberPendingOrder({
        orderNumber: mpOrderId,
        name: s.buyer.fullName.trim(),
        email: s.buyer.email.trim(),
        product: s.items.map((i) => i.name).join(" + "),
        amountLabel: countryCode === "PE" ? localTotalLabel : undefined,
        method: paymentType === "cash" ? "Mercado Pago · Efectivo" : "Mercado Pago · Transferencia",
      });
      const { data, error } = await invokeWithRetry<{ init_point?: string }>("create-mercadopago-preference", {
        body: {
          orderId: mpOrderId,
          items: s.items.map((i) => {
            const abs = i.image && /^https?:\/\//i.test(i.image)
              ? i.image
              : (() => { try { return i.image ? new URL(i.image, window.location.origin).toString() : undefined; } catch { return undefined; } })();
            return { id: i.id, name: i.name, price: itemPrice(i, region.tier), quantity: i.quantity, image: abs, description: i.description };
          }),
          couponPercent: s.couponPercent,
          couponCode: s.coupon ?? undefined,
          payerEmail: s.buyer.email.trim(),
          payerName: s.buyer.fullName.trim(),
          payerPhone: s.buyer.phone ?? undefined,
          expectedTotalUsd: Number(currentUsdRef.toFixed(2)),
          currency: payload.currency,
          amount: Number(payload.amount),
          returnUrl: `${window.location.origin}/checkouts/return`,
          successUrl: `${window.location.origin}/checkouts/success`,
          failureUrl: `${window.location.origin}/checkouts/failure`,
          pendingUrl: `${window.location.origin}/checkouts/pending`,
          autoReturn: "approved",
          paymentType,
        },
      }, { attempts: 3, baseDelayMs: 500 });

      if (error || !data?.init_point) {
        throw new Error((error as { message?: string } | null)?.message || t.mpError);
      }

      window.location.assign(data.init_point);
    } catch (err) {
      redirectingRef.current = false;
      setMpLoading(null);
      
      const errorMessage = err instanceof Error ? err.message : String(err);
      
      try {
        const s3 = useCheckoutPruebaStore.getState();
        const totals = calcTotals(s3.items, s3.couponPercent, region.tier);
        trackPaymentError({
          provider: `mercadopago_${paymentType}`,
          skus: s3.items.map((i) => i.id),
          reason: errorMessage,
          value: totals.total,
          currency: "USD",
        });
      } catch { /* noop */ }

      setMethodError({
        method: paymentType === "transfer" ? "transfer" : "cash",
        message: errorMessage,
      });

      toast({
        title: t.mpError,
        description: errorMessage,
        variant: "destructive",
      });
    }
  };

  // dLocal Go — pagos locales de LatAm (OXXO/SPEI, PSE/Nequi, Pix, tarjetas).
  // Cobra en la moneda local del país cuando dLocal la soporta; si no, USD.
  // PayPal directo: el servidor crea la orden (precio calculado allí) y el cliente aprueba el pago en paypal.com.
  const payPaypal = async () => {
    if (!valid) { requestBuyerInfo(); return; }
    if (redirectingRef.current) return;
    const s = useCheckoutPruebaStore.getState();
    const ctry = (region.country || localStorage.getItem("ilr_country") || "US").toUpperCase().slice(0, 2);
    redirectingRef.current = true;
    setMpLoading("paypal");
    try {
      void captureAbandonedCheckout("paypal", true);
      try { sessionStorage.setItem("ilr_paypal_pending", JSON.stringify({ email: s.buyer.email.trim(), at: Date.now() })); } catch { /* sin almacenamiento */ }
      const { data, error } = await invokeWithRetry<{ approveUrl?: string; orderId?: string }>("paypal-order-create", {
        body: {
          items: s.items.map((i) => ({ id: i.id, quantity: i.quantity })),
          couponCode: s.coupon ?? undefined,
          country: ctry,
          currency: String(currency || "USD"),
          payerEmail: s.buyer.email.trim(),
          payerName: s.buyer.fullName.trim(),
          payerPhone: (s.buyer.phone ?? "").trim() || undefined,
          returnUrl: `${window.location.origin}/checkouts/return?provider=paypal`,
          cancelUrl: window.location.href,
        },
      }, { attempts: 2, baseDelayMs: 500 });
      if (error || !data?.approveUrl) {
        // invokeWithRetry ya leyó el cuerpo de la respuesta (solo se puede leer una vez): su texto va en edgeDetail.
        const e = error as { status?: number; message?: string; edgeDetail?: string } | null;
        const detail = e?.edgeDetail && !/^HTTP \d+$/.test(e.edgeDetail) ? e.edgeDetail : await extractEdgeErrorMessage(error);
        // Sin texto del servidor casi siempre es que la función aún no está desplegada o no responde: se deja la pista a la vista.
        throw new Error(detail || `${t.errorPayment} (Ref: paypal-order-create ${[e?.status, e?.message].filter(Boolean).join(" · ") || `respuesta sin enlace de PayPal${data ? ` (campos: ${Object.keys(data).join(",") || "ninguno"})` : ""}`})`);
      }
      window.location.assign(data.approveUrl);
    } catch (err) {
      redirectingRef.current = false;
      setMpLoading(null);
      const rawReason = err instanceof Error ? err.message : String(err);
      try {
        trackPaymentError({ provider: "paypal", skus: s.items.map((i) => i.id), reason: rawReason, value: 0, currency: "USD" });
      } catch { /* noop */ }
      const friendly = rawReason; // incluye "(Ref: …)" para poder ver la causa real
      setMethodError({ method: "paypal", message: friendly });
      toast({ title: t.errorPayment, description: friendly, variant: "destructive" });
    }
  };

  /** Abre el checkout de Whop para la billetera. Devuelve false si no está disponible (sin configurar, Whop no responde…): se usa dLocal. */
  const payWhop = async (kind: WhopKind = "wallet"): Promise<boolean> => {
    const s = useCheckoutPruebaStore.getState();
    const rowId: Method = kind === "installments" ? "whop_addi" : "dlocal_wallet";
    setMpLoading(rowId);
    try {
      const { data, error } = await supabase.functions.invoke("whop-create-order", {
        body: {
          // `price` es solo una pista (como en dLocal y Stripe): el servidor valida contra el catálogo; sirve para ofertas fuera del catálogo.
          items: s.items.map((i) => ({ id: i.id, quantity: i.quantity, price: itemPrice(i, region.tier) })),
          couponCode: s.coupon ?? undefined,
          payerEmail: s.buyer.email.trim(),
          payerName: s.buyer.fullName.trim(),
          payerPhone: (s.buyer.phone ?? "").trim() || undefined,
          country: (region.country || country || "CO").toUpperCase().slice(0, 2),
          method: kind,
        },
      });
      const d = data as { checkoutConfiguration?: string; orderId?: string } | null;
      if (error || !d?.checkoutConfiguration || !d?.orderId) {
        logCheckoutAction("whop_no_disponible", country);
        return false;
      }
      void captureAbandonedCheckout(rowId, true);
      logCheckoutAction("whop_iniciado", `${kind}:${d.orderId}`);
      setWhopSession({
        kind,
        sig: whopCartSig(s.items, s.coupon),
        checkoutConfiguration: d.checkoutConfiguration,
        orderId: d.orderId,
        email: s.buyer.email.trim(),
        phone: (s.buyer.phone ?? "").trim() || undefined,
        name: s.buyer.fullName.trim() || undefined,
        country: (region.country || country || "").toUpperCase().slice(0, 2) || undefined,
      });
      window.setTimeout(() => document.querySelector<HTMLElement>(`[data-method-row="${rowId}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
      return true;
    } catch {
      return false;
    } finally {
      setMpLoading(null);
    }
  };

  const payDlocal = async (kind: "transfer" | "cash" | "wallet") => {
    const dlMethod: Method = kind === "cash" ? "dlocal_cash" : kind === "wallet" ? "dlocal_wallet" : "dlocal_transfer";
    if (!valid) { requestBuyerInfo(); return; }
    if (redirectingRef.current) return;
    // Los rieles de dLocal Go en efectivo Y transferencia (OXXO, SPEI vía
    // dLocal, y equivalentes) exigen un documento de identidad por
    // regulación. Antes nunca se pedía, así que dLocal rechazaba la
    // solicitud con error 400 en TODOS los intentos. Esto NO aplica a
    // Stripe, ni a los métodos manuales aparte (CLABE propia, Yape/Plin,
    // Binance) — esos no lo necesitan.
    const needsDoc = (kind === "cash" || kind === "transfer") && dlocalNeedsDocument(region.country);
    const docInfo = dlocalDocumentInfo(region.country);
    const docClean = docInfo.normalize(dlocalDocument);
    if (needsDoc && (!docClean || !docInfo.isValid(docClean))) {
      logCheckoutAction(docClean ? "dlocal_documento_invalido" : "dlocal_falta_documento", `${region.country}:${kind}`);
      setMethodError({
        method: dlMethod,
        message: language === "en"
          ? (docClean ? "That ID number doesn't look right. Check it and try again." : "Please enter your ID document above to continue.")
          : language === "it" ? "Inserisci qui sopra il tuo documento d'identità per continuare."
          : docClean ? `Revisa tu ${docInfo.label}: ${docInfo.hint}` : `Ingresa tu ${docInfo.label} arriba para continuar.`,
      });
      return;
    }
    logCheckoutAction("dlocal_pago_iniciado", `${region.country}:${kind}`);
    const s = useCheckoutPruebaStore.getState();
    const totals = calcTotals(s.items, s.couponPercent, region.tier);
    const ctry = (region.country || localStorage.getItem("ilr_country") || "PE").toUpperCase().slice(0, 2);
    // Guardia final: nunca crear una orden con un método fuera de la cobertura
    // activa de /admin/dlocal para el país real del comprador.
    const coverage = validateDlocalMethod(ctry, dlMethod);
    if (!coverage.ok) {
      setSelected(null);
      setMethodError({ method: dlMethod, message: coverage.reason || (language === "en" ? "Method not available in your country." : language === "it" ? "Metodo non disponibile nel tuo paese." : "Método no disponible en tu país.") });
      toast({
        title: language === "en" ? "Method not available" : language === "it" ? "Metodo non disponibile" : "Método no disponible",
        description: coverage.reason || (language === "en" ? "Choose another payment method for your country." : language === "it" ? "Scegli un altro metodo di pagamento per il tuo paese." : "Elige otro método de pago para tu país."),
        variant: "destructive",
      });
      return;
    }
    const pricing = {
      priceUsd: currentUsdRef,
      currencyCode: currency,
      priceLabel: localTotalLabel,
      exchangeRate: totalLocal / currentUsdRef,
      finalPriceAmount: totalLocal,
    };
    const payload = getPaymentPayload(pricing, "dlocal", ctry);
    const dlCurrency = payload.currency;
    const dlAmount = Number(payload.amount);
    redirectingRef.current = true;
    setMpLoading(dlMethod);
    const dlOrderId = `ILR-DL-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    try {
      // Auditoría y contactos NO bloquean la creación del pago: se disparan en
      // paralelo y el comprador se va al link de dLocal apenas esté listo.
      void captureAbandonedCheckout(dlMethod, true);
      // Guardamos el pedido en curso: si dLocal rechaza la transacción, la
      // pantalla de retorno puede consultar el estado real y mostrar un
      // mensaje claro en vez de dejar al comprador en un error sin salida.
      saveDlocalPending(dlOrderId, s.buyer.email.trim());
      captureEmailContact({
        email: s.buyer.email.trim().toLowerCase(),
        name: s.buyer.fullName.trim(),
        metadata: { phone: s.buyer.phone ?? "", processor: "dlocalgo" },
      });

      const returnUrl = `${window.location.origin}/checkouts/return?provider=dlocal&order=${encodeURIComponent(dlOrderId)}`;
      const { data, error } = await invokeWithRetry<{ redirect_url?: string }>("dlocal-create-payment", {
        body: {
          orderId: dlOrderId,
          items: s.items.map((i) => ({ id: i.id, name: i.name, price: itemPrice(i, region.tier), quantity: i.quantity })),
          couponPercent: s.couponPercent,
          couponCode: s.coupon ?? undefined,
          payerEmail: s.buyer.email.trim(),
          payerName: s.buyer.fullName.trim(),
          payerPhone: (s.buyer.phone ?? "").trim() || undefined,
          payerDocument: needsDoc ? docClean : undefined,
          // Mismos datos que enviamos a Stripe: necesarios para despachar libros físicos.
          payerAddress: (s.buyer.address ?? "").trim().slice(0, 160) || undefined,
          payerCity: (s.buyer.city ?? "").trim().slice(0, 80) || undefined,
          payerState: (s.buyer.state ?? "").trim().slice(0, 80) || undefined,
          payerZip: (s.buyer.zip ?? "").trim().slice(0, 24) || undefined,
          country: ctry,
          paymentType: kind,
          currency: dlCurrency,
          amount: Number(dlAmount.toFixed(2)),
          expectedTotalUsd: Number(totals.total.toFixed(2)),
          // Aprobado y rechazado vuelven al puente: ahí resolvemos el estado real.
          successUrl: returnUrl,
          backUrl: returnUrl,
        },
      }, { attempts: 3, baseDelayMs: 500 });
      if (error || !data?.redirect_url) {
        if ((error as any)?.is_provider_down || (error as any)?.provider_status === 502) {
          const downtime = mapDlocalStatus("dlocal_downtime", language);
          throw new Error(downtime.message);
        }
        const detail = await extractEdgeErrorMessage(error);
        throw new Error(detail || t.errorPayment);
      }
      logCheckoutAction("dlocal_redirigido", `${ctry}:${kind}`);
      window.location.assign(data.redirect_url);
    } catch (err) {
      redirectingRef.current = false;
      setMpLoading(null);
      clearDlocalPending();
      logCheckoutAction("dlocal_error_creando", `${ctry}:${kind}`);
      const rawReason = err instanceof Error ? err.message : String(err);
      try {
        trackPaymentError({
          provider: "dlocalgo",
          skus: s.items.map((i) => i.id),
          reason: rawReason,
          value: totals.total,
          currency: "USD", // Forzado a USD para Ads/Tracking
        });
      } catch { /* noop */ }
      // Mensaje claro + siguiente paso: nunca dejamos un error técnico crudo.
      const fallback = mapDlocalStatus("dlocal_create_failed", language);
      const friendly = looksTechnical(rawReason) ? fallback.message : rawReason;
      setMethodError({ method: dlMethod, message: friendly });
      toast({
        title: fallback.title,
        description: friendly,
        variant: "destructive",
      });
    }

  };

  const redirectToHotmart = useCallback(async () => {
    if (!valid) { requestBuyerInfo(); return; }
    
    const c = (region.country || "").toUpperCase();
    const url = hotmartCfg.urlsByCountry[c] || hotmartCfg.fallbackUrl || null;
    if (!url) {
      setMethodError({
        method: "hotmart",
        message:
          language === "en" ? "We couldn't open the Hotmart checkout. Please try again."
          : language === "it" ? "Impossibile aprire il pagamento con Hotmart. Riprova." : language === "pt" ? "Não conseguimos abrir o checkout da Hotmart. Tente nuevamente."
          : language === "fr" ? "Impossible d'ouvrir le paiement Hotmart. Réessaie."
          : "No pudimos abrir el pago con Hotmart. Inténtalo de nuevo.",
      });
      return;
    }
    if (redirectingRef.current) return;
    
    setMpLoading("hotmart");
    setMethodError(null);
    redirectingRef.current = true;

    try {
      await Promise.race([
        captureAbandonedCheckout("hotmart", true),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
      window.location.replace(url);
    } catch (err) {
      redirectingRef.current = false;
      setMpLoading(null);
      const errorMessage = err instanceof Error ? err.message : String(err);
      setMethodError({ method: "hotmart", message: errorMessage });
      toast({ title: "Error Hotmart", description: errorMessage, variant: "destructive" });
    }
  }, [hotmartCfg, region.country, valid, captureAbandonedCheckout, language, requestBuyerInfo]);



  // Las ofertas («Agrega a tu pedido y ahorra») salen solo en el panel `upsellSlot`, debajo de los métodos
  // (como el order bump de Hotmart). Ya NO hay popup previo al pago: lo quitó la dueña, repetía las mismas ofertas.

  const handleSelect = (m: Method) => {
    // No usar el `valid` capturado en el render: si el comprador acaba de
    // escribir su email y toca un método de pago de inmediato, el blur que
    // guarda el dato y el click pueden llegar en el mismo ciclo de React,
    // y este closure todavía vería el valor viejo ("inválido"), dejando la
    // tarjeta de método como congelada/gris sin razón aparente. Leer el
    // estado más reciente directo del store evita esa carrera.
    const freshBuyer = useCheckoutPruebaStore.getState().buyer;
    const freshValid = isBuyerValid(freshBuyer, hasPhysicalItems);
    if (!freshValid) { setEarlyMethod(m); requestBuyerInfo(); return; }
    if (isDlocalMethodId(m)) {
      const v = validateDlocalMethod(country, m);
      if (!v.ok) {
        setMethodError({ method: m, message: v.reason || "Método no disponible en tu país." });
        return;
      }
    }
    void captureAbandonedCheckout(m, true);
    autoOpenBusy.current = false;
    if (m !== selected) setShowStripe(false);
    setSelected(m);
    setSelectedMethod(m);
    if (!["card", "stripe_ach", "stripe_cashapp", "stripe_klarna", "stripe_bizum", "stripe_satispay", "stripe_ideal", "stripe_mbway", "stripe_crypto"].includes(m)) setShowStripe(false);
    // Hotmart: al tocar la fila sale el aviso de impuestos; con «OK» se abre Hotmart (el botón de pagar también lo abre).
    if (m === "hotmart") setHotmartNoticeOpen(true);
    // Al colapsar el iframe de Stripe la página se encoge y el scroll salta
    // hacia arriba. Reancla la vista sobre el método recién elegido (PayPal,
    // Binance, Yape…) para que el comprador siga viendo lo que tocó.
    if (typeof window !== "undefined") {
      window.setTimeout(() => {
        const el = document.querySelector<HTMLElement>(`[data-method-row="${m}"]`);
        el?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    }
  };

  // Los datos ya están completos y había un método tocado de antemano: se confirma ese método.
  useEffect(() => {
    if (valid && earlyMethod) {
      const m = earlyMethod;
      setEarlyMethod(null);
      handleSelect(m);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valid, earlyMethod]);


  const handleBuyNow = async () => {
    // Misma corrección que en handleSelect: leer el estado más reciente
    // directo del store, no el `valid` capturado en el render.
    const freshBuyer = useCheckoutPruebaStore.getState().buyer;
    const freshValid = isBuyerValid(freshBuyer, hasPhysicalItems);
    if (!freshValid) { requestBuyerInfo(); return; }
    
    // Validar Asia para productos físicos
    const isAsia = ["CN", "JP", "KR", "IN", "SG", "MY", "TH", "VN", "PH", "ID"].includes(countryCode);
    if (hasPhysicalItems && isAsia) {
      toast({
        title: language === "en" ? "Shipping Unavailable" : language === "it" ? "Spedizione non disponibile" : "Envío no disponible",
        description: `${t.shippingNoticeAsia} ${t.digitalAlternativeSuggest}`,
        variant: "destructive",
      });
      return;
    }

    if (!selected) {
      toast({ title: t.selectMethod, variant: "destructive" });
      return;
    }

    try {
      // Hotmart: guarda carrito abandonado y luego redirige (esperando máx 2s).
      if (selected === "hotmart") { await redirectToHotmart(); return; }
      
      // Cada método vuelve a capturar el carrito en segundo plano, así que aquí
      // no esperamos: el clic en "Continuar" ya no paga la espera de la auditoría.
      void captureAbandonedCheckout(selected, true);

      if (selected === "card" && cardHostedOnly) {
        logCheckoutAction("stripe_enlace_pago");
        await payWithHostedFallback();
        return;
      }
      if (["card", "stripe_ach", "stripe_cashapp", "stripe_klarna", "stripe_bizum", "stripe_satispay", "stripe_ideal", "stripe_mbway", "stripe_crypto"].includes(selected)) {
        setShowStripe(true); 
        // Force fresh fetch on "Continuar" to handle stale sessions
        useCheckoutPruebaStore.getState().setClientSecret(null);
        // Scroll to stripe anchor
        setTimeout(() => {
          stripeAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 100);
        return; 
      }
      if (selected === "paypal") { await payPaypal(); return; }
      if (selected === "stripe_oxxo") { logCheckoutAction("stripe_oxxo_iniciado", country); await payWithHostedFallback("oxxo"); return; }
      if (selected === "dlocal_transfer") { await payDlocal("transfer"); return; }
      if (selected === "dlocal_cash") { await payDlocal("cash"); return; }
      if (selected === "dlocal_wallet") {
        // Colombia con Whop encendido en /admin/checkout-methods: Nequi por Whop; si no está disponible, dLocal Go como siempre.
        if (whopEnabled && (await payWhop("wallet"))) return;
        await payDlocal("wallet");
        return;
      }
      if (selected === "whop_addi") {
        // Addi (cuotas, solo Colombia) no tiene reemplazo en dLocal: si Whop no responde se avisa y se elige otro método.
        if (!(await payWhop("installments"))) {
          toast({ title: language === "en" ? "Addi is not available right now" : "Addi no está disponible ahora", description: language === "en" ? "Choose another payment method." : "Elige otro método de pago.", variant: "destructive" });
        }
        return;
      }
      if (selected === "transfer") { await payMercado("transfer"); return; }
      if (selected === "cash") { await payMercado("cash"); return; }
      
      // yape → el comprador usa el botón «Pagar con Yape» del panel manual
    } catch (err) {
      console.error("handleBuyNow error:", err);
      toast({
        title: t.errorPayment,
        description: err instanceof Error ? err.message : "Ocurrió un error inesperado.",
        variant: "destructive"
      });
    }
  };

  const retryStripe = useCallback(() => {
    console.log("[Stripe] Manual retry triggered - clearing state and refreshing intent");
    setStripeError(null);
    setStripeLoading(true);
    setStripeFrameMounted(false);
    setStripeElapsed(0);
    
    // Ejecuta el refresco del PaymentIntent sin recargar página
    // Primero limpiamos el secret para forzar la regeneración en la Edge Function
    useCheckoutPruebaStore.getState().setClientSecret(null);
    setStripeRetryKey((k) => k + 1);
  }, []);

  // Fallback anti-AdBlock: crea una sesión HOSPEDADA de Stripe (página
  // completa en checkout.stripe.com, no un iframe) con exactamente el mismo
  // carrito, precios por región y moneda que el checkout embebido.
  const payWithHostedFallback = async (method: unknown = "card") => {
    const isOxxo = method === "oxxo";
    // OXXO: el botón y una pantalla de espera muestran de inmediato que se está generando la ficha (la respuesta de Stripe tarda 1-3 s).
    if (isOxxo) setMpLoading("stripe_oxxo");
    const toAbsUrl = (u?: string) => {
      if (!u) return undefined;
      if (/^https?:\/\//i.test(u)) return u;
      try { return new URL(u, window.location.origin).toString(); } catch { return undefined; }
    };
    const s = useCheckoutPruebaStore.getState();
    const parts = s.buyer.fullName.trim().split(/\s+/);
    const firstName = parts[0].slice(0, 50);
    const lastName = (parts.slice(1).join(" ") || parts[0]).slice(0, 50);
    setHostedLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("create-checkout-hosted", {
        body: {
          environment: getStripeEnvironment(),
          items: s.items.map((i) => ({
            id: i.id, name: i.name, price: itemPrice(i, region.tier),
            quantity: i.quantity, image: toAbsUrl(i.image), description: i.description,
          })),
          currency: isOxxo ? "mxn" : (currency || "USD").toLowerCase(),
          stripePaymentMethod: isOxxo ? "oxxo" : undefined,
          couponPercent: s.couponPercent,
          couponCode: s.coupon ?? undefined,
          contact: {
            email: s.buyer.email.trim(),
            phone: (s.buyer.phone ?? "").trim().slice(0, 20) || undefined,
            firstName, lastName,
            country,
            address: (s.buyer.address ?? "").slice(0, 160) || undefined,
            city: (s.buyer.city ?? "").slice(0, 80) || undefined,
            state: (s.buyer.state ?? "").slice(0, 80) || undefined,
            zip: (s.buyer.zip ?? "").slice(0, 24) || undefined,
          },
          // OXXO: al volver NO está pagado todavía (el cliente paga en la tienda), así que va a «pago pendiente».
          returnUrl: `${window.location.origin}/checkouts/return?${isOxxo ? "method=oxxo&" : ""}session_id={CHECKOUT_SESSION_ID}`,
          // Al volver de la página de Stripe sin pagar (rechazo o cancelación) se muestra el aviso con otras opciones.
          cancelUrl: (() => { try { const u = new URL(window.location.href); u.searchParams.set("stripe", "cancelado"); return u.toString(); } catch { return window.location.href; } })(),
          isRestrictedRetry: RESTRICTED_CURRENCY_COUNTRIES.has(country),
          meta: metaRequestData(),
        },
      });
      // OXXO directo: la ficha ya está creada con el nombre y el correo del checkout; se va a «pago pendiente» con el número y el enlace.
      if (isOxxo && data?.oxxo?.url && /^https:\/\/[a-z0-9.-]*stripe\.com\//i.test(String(data.oxxo.url))) {
        const q = new URLSearchParams({ status: "pending", reason: "oxxo_pending", oxxo_url: String(data.oxxo.url), oxxo_ref: String(data.oxxo.number ?? "").slice(0, 60) });
        if (data.oxxo.expires_at) q.set("oxxo_exp", String(data.oxxo.expires_at));
        window.location.href = `/checkouts/pending?${q.toString()}`;
        return;
      }
      if (data?.url) {
        window.location.href = data.url; // la espera sigue visible hasta que el navegador cambie de página
        return;
      }
      if (isOxxo) setMpLoading(null);
      console.error("Hosted fallback failed:", error);
      // El mensaje genérico de Supabase («non-2xx») no dice nada: se lee el motivo real que devolvió la función.
      const detail = (await extractEdgeErrorMessage(error)) || (error as any)?.message || "";
      try { trackPaymentError({ provider: isOxxo ? "stripe_oxxo" : "stripe_hosted", skus: s.items.map((i) => i.id), reason: String(detail).slice(0, 300), value: 0, currency: isOxxo ? "MXN" : "USD" }); } catch { /* noop */ }
      toast({
        title: isOxxo ? (language === "en" ? "We could not create your OXXO voucher" : "No pudimos generar tu ficha de OXXO") : t.errorPayment,
        description: (isOxxo ? (PAYPAL_UNAVAILABLE ? (language === "en" ? "Choose card or SPEI. " : "Elige tarjeta o SPEI. ") : (language === "en" ? "Choose card, SPEI or PayPal. " : "Elige tarjeta, SPEI o PayPal. ")) : "") + (detail ? `(${String(detail).slice(0, 140)})` : "No se pudo abrir la página de pago."),
        variant: "destructive",
      });
    } catch (err) {
      if (isOxxo) setMpLoading(null);
      console.error("Hosted fallback failed:", err);
      try { trackPaymentError({ provider: isOxxo ? "stripe_oxxo" : "stripe_hosted", skus: s.items.map((i) => i.id), reason: String(err instanceof Error ? err.message : err).slice(0, 300), value: 0, currency: isOxxo ? "MXN" : "USD" }); } catch { /* noop */ }
      toast({ title: t.errorPayment, description: err instanceof Error ? err.message : "No se pudo abrir la página de pago.", variant: "destructive" });
    } finally {
      setHostedLoading(false);
    }
  };

  useEffect(() => {
    const handleOnline = () => {
      if (stripeError && (stripeError.code === "network" || stripeError.code === "timeout")) {
        console.log("[Stripe] Network back online, auto-retrying...");
        retryStripe();
      }
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [stripeError, retryStripe]);

  useEffect(() => {
    if (peActive) return; // el formulario nuevo no usa el iframe de Embedded Checkout
    if (!(showStripe && selected && ["card", "stripe_ach", "stripe_cashapp", "stripe_klarna", "stripe_bizum", "stripe_satispay", "stripe_ideal", "stripe_mbway", "stripe_crypto"].includes(selected))) return;
    setStripeFrameMounted(false);
    setStripeElapsed(0);
    const container = stripeContainerRef.current;
    if (!container) return;

    const markMounted = () => {
      if (container.querySelector('iframe[name="embedded-checkout"]')) {
        setStripeFrameMounted(true);
        return true;
      }
      return false;
    };

    if (markMounted()) return;
    const observer = new MutationObserver(markMounted);
    observer.observe(container, { childList: true, subtree: true });

    const startedAt = Date.now();
    const tick = window.setInterval(() => {
      const s = Math.floor((Date.now() - startedAt) / 1000);
      setStripeElapsed(s);
      // Auto-retry silently once at 45s if the iframe never mounted
      if (s === 45 && !stripeAutoRetried) {
        setStripeAutoRetried(true);
        setStripeRetryKey((k) => k + 1);
      }
      // Hard failure at 90s → show retry UI. If the iframe never mounted even
      // after the silent retry at 45s, the most likely cause is an ad blocker
      // (AdBlock/uBlock/Brave) blocking the embedded Stripe iframe — show the
      // specific guidance and log a dedicated reason so we can measure impact.
      if (s >= 90) {
        window.clearInterval(tick);
        if (!container.querySelector('iframe[name="embedded-checkout"]')) {
          setStripeError(mapStripeError(new Error("iframe_blocked: timeout took too long to open"), language as StripeLang));
          try {
            const s2 = useCheckoutPruebaStore.getState();
            trackPaymentError({
              provider: selected === "card" ? "stripe_card" : String(selected),
              skus: s2.items.map((i) => i.id),
              reason: "iframe_blocked_suspected",
              value: calcTotals(s2.items, s2.couponPercent, region.tier).total,
              currency: "USD",
              content_name: "Stripe iframe blocked suspected (adblock timeout 90s)",
            });
          } catch { /* noop */ }
        }
      }
    }, 1000);

    return () => {
      observer.disconnect();
      window.clearInterval(tick);
    };
  }, [showStripe, selected, stripeRetryKey, language, stripeAutoRetried, peActive]);

  const handleManualPaid = async () => {
    if (!valid) { requestBuyerInfo(); return; }
    const s = useCheckoutPruebaStore.getState();
    const orderNumber = `ILR-YP-${Math.floor(1000 + Math.random() * 9000)}`;
    const amountText = penBadge ?? (local.loading ? `USD $${totalUsd}` : local.formatted);
    const productList = s.items.map((i) => `• ${i.name} x${i.quantity}`).join("\n");
    const msg = buildManualWaMessage({
      methodLabel: "Yape / Plin",
      orderNumber,
      name: s.buyer.fullName.trim(),
      email: s.buyer.email.trim(),
      amountText: amountText,
      items: s.items,
      parentSku,
    });
    const waUrl = `https://wa.me/12512724704?text=${encodeURIComponent(msg)}`;

    setMpLoading("yape");
    setMethodError(null);

    try {
      const { error: insertError } = await supabase.from("manual_payments").insert({
        order_number: orderNumber,
        buyer_name: s.buyer.fullName.trim(),
        buyer_email: s.buyer.email.trim().toLowerCase(),
        buyer_phone: s.buyer.phone ?? null,
        buyer_country: (region.country || "").toUpperCase() || null,
        amount_usd: Number(totalUsd),
        amount_local: penTotals ? penTotals.total : (local.loading || local.isUsd ? null : Number(totalLocal.toFixed(2))),
        currency_local: penTotals ? "PEN" : (currency || "USD"),
        method: "yape_plin",
        items: s.items.map((i) => ({ sku: i.id, name: i.name, quantity: i.quantity, price: i.price })),
        status: "pending",
      });
      if (insertError) {
        // Antes se ignoraba el error: el comprador veía «pendiente» y abría WhatsApp aunque el pedido NO se hubiera guardado.
        trackPaymentError({ provider: "yape_plin", skus: s.items.map((i) => i.id), reason: `manual_payment_not_saved: ${insertError.message}`, value: Number(totalUsd), currency: "USD" });
        throw new Error("No pudimos guardar tu pedido. Todavía no hagas el pago; si ya lo hiciste, escríbenos por WhatsApp con tu comprobante.");
      }

      supabase.functions.invoke("send-transactional-email", {
        body: {
          templateName: "admin-manual-pending",
          idempotencyKey: `manual-pending-${orderNumber}`,
          templateData: {
            orderNumber,
            customerName: s.buyer.fullName.trim(),
            customerEmail: s.buyer.email.trim().toLowerCase(),
            customerPhone: s.buyer.phone ?? "",
            customerCountry: (region.country || "").toUpperCase(),
            productName: s.items.map((i) => i.name).join(" + "),
            amount: penTotals ? penTotals.total : (local.loading || local.isUsd ? Number(totalUsd) : Number(totalLocal.toFixed(2))),
            currency: penTotals ? "PEN" : (currency || "USD"),
            method: "Yape/Plin",
            orderDate: new Date().toISOString(),
          },
        },
      }).catch((err) => console.warn("[admin-manual-pending] notify failed", err));

      supabase.functions.invoke("send-transactional-email", {
        body: {
          templateName: "customer-manual-pending",
          recipientEmail: s.buyer.email.trim().toLowerCase(),
          idempotencyKey: `customer-manual-pending-${orderNumber}`,
          templateData: {
            orderNumber,
            customerName: s.buyer.fullName.trim().split(" ")[0] || s.buyer.fullName.trim(),
            productName: s.items.map((i) => i.name).join(" + "),
            amount: penTotals ? penTotals.total : (local.loading || local.isUsd ? Number(totalUsd) : Number(totalLocal.toFixed(2))),
            currency: penTotals ? "PEN" : (currency || "USD"),
            amountUsd: Number(totalUsd),
            method: "Yape/Plin",
            orderDate: new Date().toISOString(),
          },
        },
      }).catch((err) => console.warn("[customer-manual-pending] notify failed", err));

      captureEmailContact({
        email: s.buyer.email.trim().toLowerCase(),
        name: s.buyer.fullName.trim(),
        metadata: { phone: s.buyer.phone ?? "", processor: "manual", paymentType: "yape_plin", orderNumber },
      });

      window.open(waUrl, "_blank", "noopener,noreferrer");
      const q = new URLSearchParams({
        order: orderNumber,
        name: s.buyer.fullName.trim(),
        email: s.buyer.email.trim(),
        amount: amountText,
        method: "Yape/Plin",
        products: s.items.map((i) => `${i.name} x${i.quantity}`).join(" | "),
        m: "yape",
        extras: splitOffers(s.items, parentSku).extras.map((i) => i.name).join(" | "),
      }).toString();
      navigate(`/checkouts/pendiente-manual?${q}`);
    } catch (err) {
      setMpLoading(null);
      const errorMessage = err instanceof Error ? err.message : String(err);
      setMethodError({ method: "yape", message: errorMessage });
      toast({ title: "Error Yape/Plin", description: errorMessage, variant: "destructive" });
    }
  };



  const copyPhone = async () => {
    try {
      await navigator.clipboard.writeText(YAPE_PHONE);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* noop */ }
  };

  const copyBinance = async () => {
    try {
      await navigator.clipboard.writeText(binanceCfg.address);
      setCopiedBinance(true);
      setTimeout(() => setCopiedBinance(false), 1800);
    } catch { /* noop */ }
  };

  const handleBinancePaid = async () => {
    if (!valid) { requestBuyerInfo(); return; }
    const s = useCheckoutPruebaStore.getState();
    const orderNumber = `ILR-BN-${Math.floor(1000 + Math.random() * 9000)}`;
    const amountText = local.loading ? `USD $${totalUsd}` : local.formatted;
    const productList = s.items.map((i) => `• ${i.name} x${i.quantity}`).join("\n");
    const msg = buildManualWaMessage({
      methodLabel: "Binance Pay",
      orderNumber,
      name: s.buyer.fullName.trim(),
      email: s.buyer.email.trim(),
      amountText: `${amountText} (USD $${totalUsd})`,
      items: s.items,
      parentSku,
      extraLines: [`🔗 Red: ${binanceCfg.network}`],
    });
    const waUrl = `https://wa.me/12512724704?text=${encodeURIComponent(msg)}`;

    setMpLoading("binance");
    setMethodError(null);

    try {
      const { error: insertError } = await supabase.from("manual_payments").insert({
        order_number: orderNumber,
        buyer_name: s.buyer.fullName.trim(),
        buyer_email: s.buyer.email.trim().toLowerCase(),
        buyer_phone: s.buyer.phone ?? null,
        buyer_country: (region.country || "").toUpperCase() || null,
        amount_usd: Number(totalUsd),
        amount_local: local.loading ? null : Math.round(Number(local.amount ?? totalUsd) * 100) / 100,
        currency_local: local.currency || "USD",
        method: "binance_pay",
        items: s.items.map((i) => ({ sku: i.id, name: i.name, quantity: i.quantity, price: i.price })),
        status: "pending",
      });
      if (insertError) {
        // Antes se ignoraba el error: el comprador veía «pendiente» y abría WhatsApp aunque el pedido NO se hubiera guardado.
        trackPaymentError({ provider: "binance_pay", skus: s.items.map((i) => i.id), reason: `manual_payment_not_saved: ${insertError.message}`, value: Number(totalUsd), currency: "USD" });
        throw new Error("No pudimos guardar tu pedido. Todavía no hagas el pago; si ya lo hiciste, escríbenos por WhatsApp con tu comprobante.");
      }

      supabase.functions.invoke("send-transactional-email", {
        body: {
          templateName: "admin-manual-pending",
          idempotencyKey: `manual-pending-${orderNumber}`,
          templateData: {
            orderNumber,
            customerName: s.buyer.fullName.trim(),
            customerEmail: s.buyer.email.trim().toLowerCase(),
            customerPhone: s.buyer.phone ?? "",
            customerCountry: (region.country || "").toUpperCase(),
            productName: s.items.map((i) => i.name).join(" + "),
            amount: local.loading ? Number(totalUsd) : Number(local.amount ?? totalUsd),
            currency: local.currency || "USD",
            method: "Binance Pay",
            orderDate: new Date().toISOString(),
          },
        },
      }).catch((err) => console.warn("[admin-manual-pending] binance notify failed", err));

      supabase.functions.invoke("send-transactional-email", {
        body: {
          templateName: "customer-manual-pending",
          recipientEmail: s.buyer.email.trim().toLowerCase(),
          idempotencyKey: `customer-manual-pending-${orderNumber}`,
          templateData: {
            orderNumber,
            customerName: s.buyer.fullName.trim().split(" ")[0] || s.buyer.fullName.trim(),
            productName: s.items.map((i) => i.name).join(" + "),
            amount: local.loading ? Number(totalUsd) : Number(local.amount ?? totalUsd),
            currency: local.currency || "USD",
            amountUsd: Number(totalUsd),
            method: "Binance Pay",
            binancePayId: binanceCfg.pay_id,
            binanceAddress: binanceCfg.address,
            binanceNetwork: binanceCfg.network,
            orderDate: new Date().toISOString(),
          },
        },
      }).catch((err) => console.warn("[customer-manual-pending] binance notify failed", err));

      captureEmailContact({
        email: s.buyer.email.trim().toLowerCase(),
        name: s.buyer.fullName.trim(),
        metadata: { phone: s.buyer.phone ?? "", processor: "manual", paymentType: "binance_pay", orderNumber },
      });

      window.open(waUrl, "_blank", "noopener,noreferrer");
      const q = new URLSearchParams({
        order: orderNumber,
        name: s.buyer.fullName.trim(),
        email: s.buyer.email.trim(),
        amount: `${amountText} (USD $${totalUsd})`,
        method: "Binance Pay",
        products: s.items.map((i) => `${i.name} x${i.quantity}`).join(" | "),
        m: "binance",
        extras: splitOffers(s.items, parentSku).extras.map((i) => i.name).join(" | "),
      }).toString();
      navigate(`/checkouts/pendiente-manual?${q}`);
    } catch (err) {
      setMpLoading(null);
      const errorMessage = err instanceof Error ? err.message : String(err);
      setMethodError({ method: "binance", message: errorMessage });
      toast({ title: "Error Binance", description: errorMessage, variant: "destructive" });
    }
  };

  // SPEI (México): quien copia la CLABE y paga en su banco muchas veces no vuelve a pulsar «Ya pagué» (sobre todo gente mayor), y el
  // pedido se perdía como «carrito abandonado». Con la CLABE a la vista unos segundos (datos completos y total estable) se deja un
  // registro «sin confirmar» que SOLO ve el admin en Pagos manuales; «Ya pagué» sigue igual y, al llegar, lo reemplaza.
  useEffect(() => {
    if (selectedMethod !== "clabe" || !valid || local.loading || items.length === 0) return;
    const email = buyer.email.trim().toLowerCase();
    const sig = speiIntentSignature(email, totalUsd, items.map((i) => i.id));
    const timer = window.setTimeout(() => {
      try {
        if (sessionStorage.getItem("ilr_spei_intent") === sig) return;
        sessionStorage.setItem("ilr_spei_intent", sig);
      } catch { /* sin almacenamiento: se guarda igual */ }
      void (async () => {
        try {
          await supabase.from("manual_payments").insert({
            order_number: speiIntentOrderNumber(),
            buyer_name: buyer.fullName.trim(),
            buyer_email: email,
            buyer_phone: buyer.phone ?? null,
            buyer_country: (region.country || "MX").toUpperCase() || null,
            amount_usd: Number(totalUsd),
            amount_local: local.loading ? null : Math.round(Number(local.amount ?? totalUsd) * 100) / 100,
            currency_local: local.currency || "MXN",
            method: "clabe_mx",
            items: items.map((i) => ({ sku: i.id, name: i.name, quantity: i.quantity, price: i.price })),
            status: SPEI_UNCONFIRMED,
            notes: SPEI_INTENT_NOTE,
          });
        } catch (err) {
          console.warn("[spei-intent] no se pudo registrar", err);
        }
      })();
    }, SPEI_INTENT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [selectedMethod, valid, local.loading, local.amount, local.currency, totalUsd, items, buyer.email, buyer.fullName, buyer.phone, region.country]);

  const copyClabe = async () => {
    try {
      await navigator.clipboard.writeText(CLABE_NUMBER);
      setCopiedClabe(true);
      setTimeout(() => setCopiedClabe(false), 1800);
    } catch { /* noop */ }
  };

  const handleClabePaid = async () => {
    if (!valid) { requestBuyerInfo(); return; }
    const s = useCheckoutPruebaStore.getState();
    const orderNumber = `ILR-MX-${Math.floor(1000 + Math.random() * 9000)}`;
    const amountText = local.loading ? `USD $${totalUsd}` : local.formatted;
    const productList = s.items.map((i) => `• ${i.name} x${i.quantity}`).join("\n");
    const msg = buildManualWaMessage({
      methodLabel: "SPEI / CLABE (México)",
      orderNumber,
      name: s.buyer.fullName.trim(),
      email: s.buyer.email.trim(),
      amountText: `${amountText} (USD $${totalUsd})`,
      items: s.items,
      parentSku,
    });
    const waUrl = `https://wa.me/12512724704?text=${encodeURIComponent(msg)}`;

    setMpLoading("clabe");
    setMethodError(null);

    try {
      const { error: insertError } = await supabase.from("manual_payments").insert({
        order_number: orderNumber,
        buyer_name: s.buyer.fullName.trim(),
        buyer_email: s.buyer.email.trim().toLowerCase(),
        buyer_phone: s.buyer.phone ?? null,
        buyer_country: (region.country || "MX").toUpperCase() || null,
        amount_usd: Number(totalUsd),
        amount_local: local.loading ? null : Math.round(Number(local.amount ?? totalUsd) * 100) / 100,
        currency_local: local.currency || "MXN",
        method: "clabe_mx",
        items: s.items.map((i) => ({ sku: i.id, name: i.name, quantity: i.quantity, price: i.price })),
        status: "pending",
      });
      if (insertError) {
        trackPaymentError({ provider: "clabe_mx", skus: s.items.map((i) => i.id), reason: `manual_payment_not_saved: ${insertError.message}`, value: Number(totalUsd), currency: "USD" });
        throw new Error("No pudimos guardar tu pedido. Todavía no hagas el pago; si ya lo hiciste, escríbenos por WhatsApp con tu comprobante.");
      }

      supabase.functions.invoke("send-transactional-email", {
        body: {
          templateName: "admin-manual-pending",
          idempotencyKey: `manual-pending-${orderNumber}`,
          templateData: {
            orderNumber,
            customerName: s.buyer.fullName.trim(),
            customerEmail: s.buyer.email.trim().toLowerCase(),
            customerPhone: s.buyer.phone ?? "",
            customerCountry: (region.country || "MX").toUpperCase(),
            productName: s.items.map((i) => i.name).join(" + "),
            amount: local.loading ? Number(totalUsd) : Number(local.amount ?? totalUsd),
            currency: local.currency || "MXN",
            method: "SPEI / CLABE (México)",
            orderDate: new Date().toISOString(),
          },
        },
      }).catch((err) => console.warn("[admin-manual-pending] clabe notify failed", err));

      supabase.functions.invoke("send-transactional-email", {
        body: {
          templateName: "customer-manual-pending",
          recipientEmail: s.buyer.email.trim().toLowerCase(),
          idempotencyKey: `customer-manual-pending-${orderNumber}`,
          templateData: {
            orderNumber,
            customerName: s.buyer.fullName.trim().split(" ")[0] || s.buyer.fullName.trim(),
            productName: s.items.map((i) => i.name).join(" + "),
            amount: local.loading ? Number(totalUsd) : Number(local.amount ?? totalUsd),
            currency: local.currency || "MXN",
            amountUsd: Number(totalUsd),
            method: "SPEI / CLABE (México)",
            orderDate: new Date().toISOString(),
            clabeNumber: CLABE_NUMBER,
            clabeHolder: "Carmen Rosa Aliaga Domínguez",
            clabeBank: "STP (SPEI)",
          },
        },
      }).catch((err) => console.warn("[customer-manual-pending] clabe notify failed", err));

      captureEmailContact({
        email: s.buyer.email.trim().toLowerCase(),
        name: s.buyer.fullName.trim(),
        metadata: { phone: s.buyer.phone ?? "", processor: "manual", paymentType: "clabe_mx", orderNumber },
      });

      window.open(waUrl, "_blank", "noopener,noreferrer");
      const q = new URLSearchParams({
        order: orderNumber,
        name: s.buyer.fullName.trim(),
        email: s.buyer.email.trim(),
        amount: `${amountText} (USD $${totalUsd})`,
        method: "SPEI / CLABE (México)",
        products: s.items.map((i) => `${i.name} x${i.quantity}`).join(" | "),
        m: "clabe",
        extras: splitOffers(s.items, parentSku).extras.map((i) => i.name).join(" | "),
      }).toString();
      navigate(`/checkouts/pendiente-manual?${q}`);
    } catch (err) {
      setMpLoading(null);
      const errorMessage = err instanceof Error ? err.message : String(err);
      setMethodError({ method: "clabe", message: errorMessage });
      toast({ title: "Error SPEI", description: errorMessage, variant: "destructive" });
    }
  };






  const copyAch = async (kind: "routing" | "account") => {
    try {
      await navigator.clipboard.writeText(kind === "routing" ? ACH_ROUTING : ACH_ACCOUNT);
      setCopiedAch(kind);
      toast({ title: kind === "routing" ? (language === "es" ? "Número de ruta copiado" : "Routing number copied") : (language === "es" ? "Número de cuenta copiado" : "Account number copied"), description: language === "es" ? "Pégalo en la app de tu banco." : "Paste it in your bank app." });
      setTimeout(() => setCopiedAch(null), 2000);
    } catch { /* noop */ }
  };

  const copyBreb = async () => {
    try {
      await navigator.clipboard.writeText(BREB_KEY);
      setCopiedBreb(true);
      toast({ title: language === "en" ? "Bre-B key copied" : "Llave Bre-B copiada", description: language === "en" ? "Paste it in your bank app." : "Pégala en la app de tu banco." });
      setTimeout(() => setCopiedBreb(false), 2000);
    } catch { /* noop */ }
  };

  const copyBankValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value.replace(/\s+/g, ""));
      setCopiedBank(key);
      toast({ title: bankText("copied", language) });
      setTimeout(() => setCopiedBank(null), 2000);
    } catch { /* noop */ }
  };

  const handleManualBankPaid = async (bid: ManualBankId) => {
    if (!valid) { requestBuyerInfo(); return; }
    const bank = MANUAL_BANKS[bid];
    const s = useCheckoutPruebaStore.getState();
    const orderNumber = `${bank.orderPrefix}-${Math.floor(1000 + Math.random() * 9000)}`;
    const amountBank = bankAmount(bank, local, Number(totalUsd));
    const amountText = `${formatCurrencyAmount(amountBank, bank.currency)}`;
    const productList = s.items.map((i) => `• ${i.name} x${i.quantity}`).join("\n");
    const accountLines = [`Titular: ${bank.holder}`, ...bank.fields.map((f) => `${f.label}: ${f.value}`)].join("\n");
    const msg = buildManualWaMessage({
      methodLabel: bank.methodLabel,
      orderNumber,
      name: s.buyer.fullName.trim(),
      email: s.buyer.email.trim(),
      amountText: `${amountText} (USD $${totalUsd})`,
      items: s.items,
      parentSku,
    });
    const waUrl = `https://wa.me/12512724704?text=${encodeURIComponent(msg)}`;

    setMpLoading(bid);
    setMethodError(null);

    try {
      // Si el pago pendiente no se guarda, no se le muestran datos al cliente como si todo estuviera bien.
      const { error: insertError } = await supabase.from("manual_payments").insert({
        order_number: orderNumber,
        buyer_name: s.buyer.fullName.trim(),
        buyer_email: s.buyer.email.trim().toLowerCase(),
        buyer_phone: s.buyer.phone ?? null,
        buyer_country: (region.country || "").toUpperCase() || null,
        amount_usd: Number(totalUsd),
        amount_local: amountBank,
        currency_local: bank.currency,
        method: bid,
        items: s.items.map((i) => ({ sku: i.id, name: i.name, quantity: i.quantity, price: i.price })),
        status: "pending",
      });
      if (insertError) throw new Error(insertError.message);

      supabase.functions.invoke("send-transactional-email", {
        body: {
          templateName: "admin-manual-pending",
          idempotencyKey: `manual-pending-${orderNumber}`,
          templateData: {
            orderNumber,
            customerName: s.buyer.fullName.trim(),
            customerEmail: s.buyer.email.trim().toLowerCase(),
            customerPhone: s.buyer.phone ?? "",
            customerCountry: (region.country || "").toUpperCase(),
            productName: s.items.map((i) => i.name).join(" + "),
            amount: amountBank,
            currency: bank.currency,
            method: bank.methodLabel,
            orderDate: new Date().toISOString(),
          },
        },
      }).catch((err) => console.warn("[admin-manual-pending] bank notify failed", err));

      supabase.functions.invoke("send-transactional-email", {
        body: {
          templateName: "customer-manual-pending",
          recipientEmail: s.buyer.email.trim().toLowerCase(),
          idempotencyKey: `customer-manual-pending-${orderNumber}`,
          templateData: {
            orderNumber,
            customerName: s.buyer.fullName.trim().split(" ")[0] || s.buyer.fullName.trim(),
            productName: s.items.map((i) => i.name).join(" + "),
            amount: amountBank,
            currency: bank.currency,
            amountUsd: Number(totalUsd),
            method: bank.methodLabel,
            orderDate: new Date().toISOString(),
            bankTitle: bank.methodLabel,
            bankHolder: bank.holder,
            bankLines: bank.fields.map((f) => ({ label: f.label, value: f.value })),
            bankName: bank.bank,
            bankHint: bankNote(bid, "es"),
          },
        },
      }).catch((err) => console.warn("[customer-manual-pending] bank notify failed", err));

      captureEmailContact({
        email: s.buyer.email.trim().toLowerCase(),
        name: s.buyer.fullName.trim(),
        metadata: { phone: s.buyer.phone ?? "", processor: "manual", paymentType: bid, orderNumber },
      });

      window.open(waUrl, "_blank", "noopener,noreferrer");
      const q = new URLSearchParams({
        order: orderNumber,
        name: s.buyer.fullName.trim(),
        email: s.buyer.email.trim(),
        amount: `${amountText} (USD $${totalUsd})`,
        method: bank.methodLabel,
        products: s.items.map((i) => `${i.name} x${i.quantity}`).join(" | "),
        m: bid,
        extras: splitOffers(s.items, parentSku).extras.map((i) => i.name).join(" | "),
      }).toString();
      navigate(`/checkouts/pendiente-manual?${q}`);
    } catch (err) {
      setMpLoading(null);
      const errorMessage = err instanceof Error ? err.message : String(err);
      setMethodError({ method: bid, message: errorMessage });
      toast({ title: "Error", description: errorMessage, variant: "destructive" });
    }
  };

  const handleBrebPaid = async () => {
    if (!valid) { requestBuyerInfo(); return; }
    const s = useCheckoutPruebaStore.getState();
    const orderNumber = `ILR-CO-${Math.floor(1000 + Math.random() * 9000)}`;
    const amountText = local.loading ? `USD $${totalUsd}` : local.formatted;
    const amountLocal = local.loading ? Number(totalUsd) : Number(local.amount ?? totalUsd);
    const currencyLocal = local.loading ? "USD" : (local.currency || "COP");
    const productList = s.items.map((i) => `• ${i.name} x${i.quantity}`).join("\n");
    const msg = buildManualWaMessage({
      methodLabel: "transferencia Bre-B (Colombia)",
      orderNumber,
      name: s.buyer.fullName.trim(),
      email: s.buyer.email.trim(),
      amountText: `${amountText} (USD $${totalUsd})`,
      items: s.items,
      parentSku,
    });
    const waUrl = `https://wa.me/12512724704?text=${encodeURIComponent(msg)}`;

    setMpLoading("bre_b_co");
    setMethodError(null);

    try {
      // Si el pago pendiente no se guarda, no se le muestran datos al cliente como si todo estuviera bien.
      const { error: insertError } = await supabase.from("manual_payments").insert({
        order_number: orderNumber,
        buyer_name: s.buyer.fullName.trim(),
        buyer_email: s.buyer.email.trim().toLowerCase(),
        buyer_phone: s.buyer.phone ?? null,
        buyer_country: (region.country || "CO").toUpperCase() || null,
        amount_usd: Number(totalUsd),
        amount_local: amountLocal,
        currency_local: currencyLocal,
        method: "bre_b_co",
        items: s.items.map((i) => ({ sku: i.id, name: i.name, quantity: i.quantity, price: i.price })),
        status: "pending",
      });
      if (insertError) throw new Error(insertError.message);

      supabase.functions.invoke("send-transactional-email", {
        body: {
          templateName: "admin-manual-pending",
          idempotencyKey: `manual-pending-${orderNumber}`,
          templateData: {
            orderNumber,
            customerName: s.buyer.fullName.trim(),
            customerEmail: s.buyer.email.trim().toLowerCase(),
            customerPhone: s.buyer.phone ?? "",
            customerCountry: (region.country || "CO").toUpperCase(),
            productName: s.items.map((i) => i.name).join(" + "),
            amount: amountLocal,
            currency: currencyLocal,
            method: "Bre-B (Colombia)",
            orderDate: new Date().toISOString(),
          },
        },
      }).catch((err) => console.warn("[admin-manual-pending] bre-b notify failed", err));

      supabase.functions.invoke("send-transactional-email", {
        body: {
          templateName: "customer-manual-pending",
          recipientEmail: s.buyer.email.trim().toLowerCase(),
          idempotencyKey: `customer-manual-pending-${orderNumber}`,
          templateData: {
            orderNumber,
            customerName: s.buyer.fullName.trim().split(" ")[0] || s.buyer.fullName.trim(),
            productName: s.items.map((i) => i.name).join(" + "),
            amount: amountLocal,
            currency: currencyLocal,
            amountUsd: Number(totalUsd),
            method: "Bre-B (Colombia)",
            orderDate: new Date().toISOString(),
            brebKey: BREB_KEY,
            brebHolder: BREB_HOLDER,
          },
        },
      }).catch((err) => console.warn("[customer-manual-pending] bre-b notify failed", err));

      captureEmailContact({
        email: s.buyer.email.trim().toLowerCase(),
        name: s.buyer.fullName.trim(),
        metadata: { phone: s.buyer.phone ?? "", processor: "manual", paymentType: "bre_b_co", orderNumber },
      });

      window.open(waUrl, "_blank", "noopener,noreferrer");
      const q = new URLSearchParams({
        order: orderNumber,
        name: s.buyer.fullName.trim(),
        email: s.buyer.email.trim(),
        amount: `${amountText} (USD $${totalUsd})`,
        method: "Bre-B (Colombia)",
        products: s.items.map((i) => `${i.name} x${i.quantity}`).join(" | "),
        m: "bre_b_co",
        extras: splitOffers(s.items, parentSku).extras.map((i) => i.name).join(" | "),
      }).toString();
      navigate(`/checkouts/pendiente-manual?${q}`);
    } catch (err) {
      setMpLoading(null);
      const errorMessage = err instanceof Error ? err.message : String(err);
      setMethodError({ method: "bre_b_co", message: errorMessage });
      toast({ title: "Error Bre-B", description: errorMessage, variant: "destructive" });
    }
  };

  const handleAchPaid = async () => {
    if (!valid) { requestBuyerInfo(); return; }
    const s = useCheckoutPruebaStore.getState();
    const orderNumber = `ILR-US-${Math.floor(1000 + Math.random() * 9000)}`;
    const amountText = `USD $${totalUsd}`;
    const productList = s.items.map((i) => `• ${i.name} x${i.quantity}`).join("\n");
    const msg = buildManualWaMessage({
      methodLabel: "transferencia ACH / Wire (Estados Unidos)",
      orderNumber,
      name: s.buyer.fullName.trim(),
      email: s.buyer.email.trim(),
      amountText: amountText,
      items: s.items,
      parentSku,
    });
    const waUrl = `https://wa.me/12512724704?text=${encodeURIComponent(msg)}`;

    setMpLoading("ach_us");
    setMethodError(null);

    try {
      // Si el pago pendiente no se guarda, no se le muestran datos al cliente como si todo estuviera bien.
      const { error: insertError } = await supabase.from("manual_payments").insert({
        order_number: orderNumber,
        buyer_name: s.buyer.fullName.trim(),
        buyer_email: s.buyer.email.trim().toLowerCase(),
        buyer_phone: s.buyer.phone ?? null,
        buyer_country: (region.country || "US").toUpperCase() || null,
        amount_usd: Number(totalUsd),
        amount_local: Number(totalUsd),
        currency_local: "USD",
        method: "ach_us",
        items: s.items.map((i) => ({ sku: i.id, name: i.name, quantity: i.quantity, price: i.price })),
        status: "pending",
      });
      if (insertError) throw new Error(insertError.message);

      supabase.functions.invoke("send-transactional-email", {
        body: {
          templateName: "admin-manual-pending",
          idempotencyKey: `manual-pending-${orderNumber}`,
          templateData: {
            orderNumber,
            customerName: s.buyer.fullName.trim(),
            customerEmail: s.buyer.email.trim().toLowerCase(),
            customerPhone: s.buyer.phone ?? "",
            customerCountry: (region.country || "US").toUpperCase(),
            productName: s.items.map((i) => i.name).join(" + "),
            amount: Number(totalUsd),
            currency: "USD",
            method: "ACH / Wire (USA)",
            orderDate: new Date().toISOString(),
          },
        },
      }).catch((err) => console.warn("[admin-manual-pending] ach notify failed", err));

      supabase.functions.invoke("send-transactional-email", {
        body: {
          templateName: "customer-manual-pending",
          recipientEmail: s.buyer.email.trim().toLowerCase(),
          idempotencyKey: `customer-manual-pending-${orderNumber}`,
          templateData: {
            orderNumber,
            customerName: s.buyer.fullName.trim().split(" ")[0] || s.buyer.fullName.trim(),
            productName: s.items.map((i) => i.name).join(" + "),
            amount: Number(totalUsd),
            currency: "USD",
            amountUsd: Number(totalUsd),
            method: "ACH / Wire (USA)",
            orderDate: new Date().toISOString(),
            achHolder: ACH_HOLDER,
            achRouting: ACH_ROUTING,
            achAccount: ACH_ACCOUNT,
            achAccountType: ACH_ACCOUNT_TYPE,
            achBank: ACH_BANK,
          },
        },
      }).catch((err) => console.warn("[customer-manual-pending] ach notify failed", err));

      captureEmailContact({
        email: s.buyer.email.trim().toLowerCase(),
        name: s.buyer.fullName.trim(),
        metadata: { phone: s.buyer.phone ?? "", processor: "manual", paymentType: "ach_us", orderNumber },
      });

      window.open(waUrl, "_blank", "noopener,noreferrer");
      const q = new URLSearchParams({
        order: orderNumber,
        name: s.buyer.fullName.trim(),
        email: s.buyer.email.trim(),
        amount: amountText,
        method: "ACH / Wire (USA)",
        products: s.items.map((i) => `${i.name} x${i.quantity}`).join(" | "),
        m: "ach_us",
        extras: splitOffers(s.items, parentSku).extras.map((i) => i.name).join(" | "),
      }).toString();
      navigate(`/checkouts/pendiente-manual?${q}`);
    } catch (err) {
      setMpLoading(null);
      const errorMessage = err instanceof Error ? err.message : String(err);
      setMethodError({ method: "ach_us", message: errorMessage });
      toast({ title: "Error ACH", description: errorMessage, variant: "destructive" });
    }
  };

  // Métodos locales de Perú (Mercado Pago transferencias/efectivo + Yape/Plin manual)
  // SOLO se muestran cuando el visitante está en Perú. Fuera de Perú, únicamente Stripe.
  const isPeru = (region.country || "").toUpperCase() === "PE";

  // Marcas de tarjeta / wallets visibles por región. Stripe activa el método real
  // automáticamente según el país del comprador; nosotros solo mostramos los
  // logos correctos para que el cliente reconozca sus opciones y confíe.
  const country = (region.country || "").toUpperCase();
  const cardSubtitle = isPeru
    ? t.cardSubtitlePeru(localBadge)
    : t.cardSubtitleGlobal(local.currency || (language === "en" ? "your local currency" : language === "it" ? "la tua valuta locale" : language === "pt" ? "sua moeda local" : language === "fr" ? "votre monnaie locale" : "tu moneda local"), localBadge);

  const isUsa = country === "US";
  const methodsConfig = useCheckoutMethodsConfig(country);
  // La lista de métodos solo se muestra cuando ya se conoce el país Y la configuración de ese país (evita que salga primero Tarjeta + Hotmart y luego cambie).
  const methodsReady = methodsConfig.loaded && !region.loading;
  // Si PayPal está disponible, se "despierta" su función en cuanto carga el checkout: el primer clic ya no paga el arranque en frío.
  useEffect(() => {
    if (!methodsConfig.paypal || PAYPAL_UNAVAILABLE) return;
    try {
      void fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/paypal-order-create`, { method: "OPTIONS", mode: "cors" }).catch(() => {});
    } catch { /* sin red */ }
  }, [methodsConfig.paypal]);

  const binanceCfg = useBinancePayConfig(methodsConfig.regionCode);

  // Hotmart 1-clic: resuelve URL y precio local por país
  const hotmartResolvedUrl = hotmartCfg.urlsByCountry[country] || hotmartCfg.fallbackUrl || null;
  // Hotmart se ofrece SOLO en Latinoamérica (no en España, EE. UU. ni el resto), con enlace cargado en el producto y sin que el admin
  // haya excluido ese país (`hotmart_excluded_countries`). Sin interruptor de método: es una opción adicional.
  const hotmartAvailable = LATAM_COUNTRIES.has(country) && !HOTMART_HIDDEN_COUNTRIES.has(country) && !!hotmartResolvedUrl && !hotmartCfg.excluded.includes(country);
  const hotmartResolvedPrice = hotmartCfg.pricesByCountry[country] || null;
  // Si el precio configurado está en USD, conviértelo a la moneda local del país (igual que el resto del checkout).
  const hotmartUsdForLocal = hotmartResolvedPrice && hotmartResolvedPrice.currency === "USD"
    ? hotmartResolvedPrice.amount
    : total;
  const hotmartLocal = useLocalCurrency(hotmartUsdForLocal);
  const hotmartPriceLabel = hotmartResolvedPrice
    ? (hotmartResolvedPrice.currency === "USD"
        ? (hotmartLocal.loading || hotmartLocal.isUsd
            ? `USD ${formatCurrencyAmount(hotmartResolvedPrice.amount, "USD")}`
            : hotmartLocal.formatted)
        : `${hotmartResolvedPrice.currency} ${formatAmountLocalized(hotmartResolvedPrice.amount, Number.isInteger(hotmartResolvedPrice.amount) ? 0 : 2)}`)
    : priceBadge;

  // Métodos locales reales que ofrece Hotmart en cada país (se muestran en la
  // tarjeta para que el comprador sepa que puede pagar con su rail habitual).
  const HOTMART_LOCAL_METHODS: Record<string, { es: string; en: string; pt: string; fr: string }> = {
    MX: {
      es: "OXXO, transferencia bancaria (SPEI) y tarjeta",
      en: "OXXO, bank transfer (SPEI) and card",
      pt: "OXXO, transferência bancária (SPEI) e cartão",
      fr: "OXXO, virement bancaire (SPEI) et carte",
    },
    AR: {
      es: "pago en efectivo (Rapipago / Pago Fácil) y tarjeta en cuotas",
      en: "cash payment (Rapipago / Pago Fácil) and card in installments",
      pt: "pagamento em dinheiro (Rapipago / Pago Fácil) e cartão parcelado",
      fr: "paiement en espèces (Rapipago / Pago Fácil) et carte en plusieurs fois",
    },
    CO: {
      es: "Nequi, PSE, Efecty y tarjeta",
      en: "Nequi, PSE, Efecty and card",
      pt: "Nequi, PSE, Efecty e cartão",
      fr: "Nequi, PSE, Efecty et carte",
    },
    BR: {
      es: "Pix, boleto y tarjeta",
      en: "Pix, boleto and card",
      pt: "Pix, boleto e cartão",
      fr: "Pix, boleto et carte",
    },
    PE: {
      es: "PagoEfectivo, transferencia y tarjeta",
      en: "PagoEfectivo, transfer and card",
      pt: "PagoEfectivo, transferência e cartão",
      fr: "PagoEfectivo, virement et carte",
    },
    CL: {
      es: "transferencia bancaria y tarjeta",
      en: "bank transfer and card",
      pt: "transferência bancária e cartão",
      fr: "virement bancaire et carte",
    },
  };
  // Etiquetas visuales de los rails locales que Hotmart ofrece en cada país.
  const HOTMART_BADGES: Record<string, MethodBadge[]> = {
    MX: [
      { label: "Mercado Pago", bg: "#00A6E0", color: "#00263A" },
      { label: "Visa", bg: "#ffffff", color: "#1F2937" },
      { label: "Mastercard", bg: "#ffffff", color: "#1F2937" },
      { label: "PayPal", bg: "#003087", color: "#ffffff" },
    ],
    AR: [
      { label: "Cupón de Pago", bg: "#E4002B", color: "#ffffff" },
      { label: "Mercado Pago", bg: "#00A6E0", color: "#00263A" },
      { label: "Rapipago", bg: "#F5A623", color: "#1F2937" },
      { label: "Cuotas", bg: "#1F2937", color: "#ffffff" },
      { label: "PayPal", bg: "#003087", color: "#ffffff" },
    ],
    CO: [
      { label: "PSE", bg: "#0B5AA6", color: "#ffffff" },
      { label: "Baloto", bg: "#111827", color: "#F5D000" },
      { label: "Nequi", bg: "#200020", color: "#DA0081" },
      { label: "Efecty", bg: "#FFD400", color: "#1F2937" },
      { label: "PayPal", bg: "#003087", color: "#ffffff" },
    ],
    BR: [
      { label: "Pix", bg: "#32BCAD", color: "#06211F" },
      { label: "Boleto Bancário", bg: "#1F2937", color: "#ffffff" },
      { label: "Débito Bancário", bg: "#374151", color: "#ffffff" },
      { label: "PayPal", bg: "#003087", color: "#ffffff" },
    ],
    PE: [
      { label: "PagoEfectivo", bg: "#EC0928", color: "#ffffff" },
      { label: "Transferencia", bg: "#0F766E", color: "#ffffff" },
      { label: "Visa", bg: "#ffffff", color: "#1F2937" },
      { label: "Mastercard", bg: "#ffffff", color: "#1F2937" },
    ],
    CL: [
      { label: "Sencillito", bg: "#111827", color: "#00C08B" },
      { label: "Transferencia", bg: "#0F766E", color: "#ffffff" },
      { label: "Visa", bg: "#ffffff", color: "#1F2937" },
      { label: "Mastercard", bg: "#ffffff", color: "#1F2937" },
      { label: "PayPal", bg: "#003087", color: "#ffffff" },
    ],
    PT: [
      { label: "Multibanco", bg: "#1F4E79", color: "#ffffff" },
      { label: "MB WAY", bg: "#00A3E0", color: "#001B2D" },
      { label: "Visa", bg: "#ffffff", color: "#1F2937" },
      { label: "Mastercard", bg: "#ffffff", color: "#1F2937" },
      { label: "PayPal", bg: "#003087", color: "#ffffff" },
    ],
    GB: [
      { label: "Direct Debit", bg: "#111827", color: "#ffffff" },
      { label: "Visa", bg: "#ffffff", color: "#1F2937" },
      { label: "Mastercard", bg: "#ffffff", color: "#1F2937" },
      { label: "PayPal", bg: "#003087", color: "#ffffff" },
    ],
    EC: [
      { label: "Transferencia", bg: "#0F766E", color: "#ffffff" },
      { label: "Visa", bg: "#ffffff", color: "#1F2937" },
      { label: "Mastercard", bg: "#ffffff", color: "#1F2937" },
      { label: "PayPal", bg: "#003087", color: "#ffffff" },
    ],
    UY: [
      { label: "Redpagos", bg: "#E4002B", color: "#ffffff" },
      { label: "Abitab", bg: "#F5A623", color: "#1F2937" },
      { label: "Visa", bg: "#ffffff", color: "#1F2937" },
      { label: "Mastercard", bg: "#ffffff", color: "#1F2937" },
      { label: "PayPal", bg: "#003087", color: "#ffffff" },
    ],
  };
  const SEPA_COUNTRIES = ["ES", "FR", "DE", "IT", "NL", "BE", "AT", "IE", "FI", "GR", "LU", "SK", "SI", "EE", "LV", "LT", "CY", "MT"];
  const hotmartBadgesBase: MethodBadge[] = HOTMART_BADGES[country]
    ?? (SEPA_COUNTRIES.includes(country)
      ? [
          { label: "SEPA", bg: "#003399", color: "#ffffff" },
          { label: "Visa", bg: "#ffffff", color: "#1F2937" },
      { label: "Mastercard", bg: "#ffffff", color: "#1F2937" },
          { label: "PayPal", bg: "#003087", color: "#ffffff" },
        ]
      : [
          { label: "Visa", bg: "#ffffff", color: "#1F2937" },
      { label: "Mastercard", bg: "#ffffff", color: "#1F2937" },
          { label: "PayPal", bg: "#003087", color: "#ffffff" },
        ]);
  // PayPal propio está apagado (cuenta restringida): en Hotmart el comprador puede pagar con PayPal y con Mercado Pago, así que
  // ambas etiquetas salen siempre en la fila de Hotmart (después de los rails locales del país).
  const hotmartBadges: MethodBadge[] = (() => {
    const out = [...hotmartBadgesBase];
    if (!out.some((b) => b.label === "Mercado Pago")) out.unshift({ label: "Mercado Pago", bg: "#00A6E0", color: "#00263A" });
    if (!out.some((b) => b.label === "PayPal")) out.push({ label: "PayPal", bg: "#003087", color: "#ffffff" });
    return out;
  })();


  // Nombre y descripción de Hotmart editables por región en /admin/checkout-methods.
  // Si siguen con los textos por defecto del panel, se usa el texto automático (precio + impuestos + 1 clic).
  const hotmartCustomNote = (() => {
    const raw = (methodsConfig.hotmartText?.note ?? "").trim();
    return !raw || /^redirige al enlace de hotmart/i.test(raw) ? "" : raw;
  })();

  const hotmartMethodsHint = (() => {

    const entry = HOTMART_LOCAL_METHODS[country];
    if (!entry) return null;
    return entry[(language as "es" | "en" | "pt" | "fr")] ?? entry.es;
  })();
  // Hotmart cobra con tarjeta (y Mercado Pago donde existe). PayPal tiene su propia fila.
  const hotmartPayLabel = language === "en" ? "PayPal, Mercado Pago and cards"
    : language === "pt" ? "PayPal, Mercado Pago e cartões"
    : language === "fr" ? "PayPal, Mercado Pago et cartes"
    : language === "it" ? "PayPal, Mercado Pago e carte"
    : "PayPal, Mercado Pago y tarjetas";
  const hotmartTaxNote = language === "en"
    ? "+ taxes (not included)"
    : language === "it" ? "+ imposte (non incluse)" : language === "pt"
    ? "+ impostos (não incluídos)"
    : language === "fr"
    ? "+ taxes (non incluses)"
    : "+ impuestos (no incluidos)";

  // Whop se usa SIEMPRE en Colombia, Chile y Argentina (sin interruptor del admin). Se asume listo hasta que el sondeo diga lo contrario;
  // si el servidor no lo tiene configurado, el checkout vuelve solo a dLocal Go (ver el efecto del sondeo).
  const whopEnabled = !!WHOP_COUNTRIES[country] && whopReady && !whopBroken;
  // Si el comprador agrega una oferta (upsell) o cambia el cupón con el pago de Whop ya abierto, el precio de Whop quedaría viejo:
  // se cierra y se vuelve a crear con el carrito nuevo.
  const whopSigNow = whopCartSig(items, coupon);
  const whopPanelOpen = !!whopSession && whopEnabled && (whopSession.kind === "wallet" ? selected === "dlocal_wallet" : selected === "whop_addi");
  useEffect(() => {
    if (!whopSession || whopSession.sig === whopSigNow) return;
    const kind = whopSession.kind;
    setWhopSession(null);
    const stillOnRow = selected === (kind === "installments" ? "whop_addi" : "dlocal_wallet");
    if (stillOnRow) void payWhop(kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [whopSigNow]);
  useEffect(() => {
    if (!WHOP_COUNTRIES[country]) return;
    let alive = true;
    void (async () => {
      try {
        const { data, error } = await supabase.functions.invoke("whop-create-order", { body: { probe: true, country } });
        const ok = !error && (data as { available?: boolean } | null)?.available === true;
        if (!alive) return;
        setWhopReady(ok);
        try { if (ok) sessionStorage.removeItem("ilr_whop_unavailable"); else sessionStorage.setItem("ilr_whop_unavailable", String(Date.now())); } catch { /* sin sessionStorage */ }
      } catch { /* sin respuesta: se queda como está */ }
    })();
    return () => { alive = false; };
  }, [country]);

  // México con OXXO elegido: abre ya la conexión con la página de Stripe para que el salto sea más rápido.
  useEffect(() => {
    if (selected !== "stripe_oxxo" || typeof document === "undefined") return;
    for (const origin of ["https://checkout.stripe.com", "https://payments.stripe.com"]) {
      if (document.head.querySelector(`link[rel="preconnect"][href="${origin}"]`)) continue;
      const l = document.createElement("link");
      l.rel = "preconnect";
      l.href = origin;
      l.crossOrigin = "";
      document.head.appendChild(l);
    }
  }, [selected]);
  const enabledStripeKeys = new Set(methodsConfig.enabledMethodKeys.filter((k) => k.startsWith("stripe_")));
  const primaryCardBadges: MethodBadge[] = [
    { label: "Visa", bg: "#ffffff", color: "#1F2937" },
    { label: "Mastercard", bg: "#ffffff", color: "#1F2937" },
    { label: "American Express", bg: "#2E77BC", color: "#ffffff" },
    { label: "Apple Pay", bg: "#000000", color: "#ffffff" },
    { label: "Google Pay", bg: "#ffffff", color: "#1F2937" },
    ...(enabledStripeKeys.has("stripe_link") ? [{ label: "Link", bg: "#00D66F", color: "#0A2540" }] : []),
  ];
  const STRIPE_VISIBLE_METHODS = getStripeVisibleMethods(language);
  const dynamicStripeRows: PaymentMethodRow[] = methodsConfig.enabledMethodKeys
    // Apple Pay / Google Pay / Link salen como botones rápidos DENTRO del formulario de tarjeta de
    // Stripe; una fila aparte hacía dos botones para lo mismo.
    .filter((key) => !!STRIPE_VISIBLE_METHODS[key] && key !== "stripe_link" && key !== "stripe_apple_pay" && key !== "stripe_google_pay" && key !== "stripe_oxxo" /* OXXO tiene su propia fila (página de Stripe, sin documento) */ && key !== "stripe_sepa_debit" /* SEPA tarda días en cobrar */ && key !== "stripe_ideal" && key !== "stripe_mb_way" && key !== "stripe_satispay" && key !== "stripe_crypto" /* ahora son filas propias */)
    // México: de Stripe solo se ofrecen tarjeta y OXXO; ningún otro método de Stripe aunque el admin lo tenga encendido para esa región.
    .filter(() => country !== "MX")
    .map((key) => ({ id: "card", methodKey: key, badge: finalPriceLabel, ...STRIPE_VISIBLE_METHODS[key] }));
  const allMethods: PaymentMethodRow[] = [
    { 
      id: "card", 
      icon: CreditCard, 
      title: isPeru ? t.cardTitlePeru : t.cardTitleGlobal, 
      sub: isFallingBackToUsd 
        ? (language === "en" ? "Paying in USD for compatibility (International transaction)." : language === "it" ? "Pagamento in USD per compatibilità (transazione internazionale)." : "Pagando en USD por compatibilidad (Transacción internacional).")
        : cardSubtitle, 
      badge: isFallingBackToUsd ? `USD $${totalUsd}` : finalPriceLabel 
    },

    ...dynamicStripeRows,
    { id: "stripe_ach", icon: Building2, title: (language === "es" ? "Transferencia bancaria ACH" : "ACH Bank Transfer"), sub: (language === "es" ? "Paga desde una cuenta bancaria de Estados Unidos dentro de Stripe." : "Pay from a US bank account inside Stripe."), badge: finalPriceLabel },
    { id: "stripe_cashapp", icon: Smartphone, title: "Cash App Pay", sub: (language === "es" ? "Paga con Cash App dentro del formulario seguro de Stripe." : "Pay with Cash App within Stripe's secure form."), badge: finalPriceLabel },
    { id: "stripe_klarna", icon: Wallet, title: pick(language, "Klarna — Paga en cuotas", "Klarna — Pay in installments", "Klarna — Payez en plusieurs fois", "Klarna — Paga a rate", "Klarna — Pague em parcelas"), sub: pick(language, "Divide tu compra en cuotas con Klarna.", "Split your purchase into installments with Klarna.", "Payez en plusieurs fois avec Klarna.", "Dividi l'acquisto a rate con Klarna.", "Divida sua compra em parcelas com a Klarna."), badge: finalPriceLabel },
    { id: "stripe_bizum", icon: Smartphone, title: "Bizum", sub: pick(language, "Paga con Bizum desde la app de tu banco.", "Pay with Bizum from your bank app.", "Payez avec Bizum depuis l'app de votre banque.", "Paga con Bizum dall'app della tua banca.", "Pague com Bizum pelo app do seu banco."), badge: finalPriceLabel },
    { id: "stripe_satispay", icon: Smartphone, title: "Satispay", sub: pick(language, "Paga con Satispay desde tu app.", "Pay with Satispay from your app.", "Payez avec Satispay depuis votre app.", "Paga con Satispay dalla tua app.", "Pague com Satispay pelo seu app."), badge: finalPriceLabel },
    { id: "stripe_ideal", icon: Building2, title: "iDEAL", sub: pick(language, "Paga desde tu banco online.", "Pay from your online bank.", "Payez depuis votre banque en ligne.", "Paga dalla tua banca online.", "Pague pelo seu banco online."), badge: finalPriceLabel },
    { id: "stripe_mbway", icon: Smartphone, title: "MB WAY", sub: pick(language, "Paga con MB WAY desde tu móvil.", "Pay with MB WAY from your phone.", "Payez avec MB WAY depuis votre mobile.", "Paga con MB WAY dal tuo cellulare.", "Pague com MB WAY pelo celular."), badge: finalPriceLabel },
    { id: "stripe_crypto", icon: Wallet, title: pick(language, "Stablecoins / Cripto (USDC)", "Stablecoins / Crypto (USDC)", "Stablecoins / Crypto (USDC)", "Stablecoin / Cripto (USDC)", "Stablecoins / Cripto (USDC)"), sub: pick(language, "Paga con USDC desde tu billetera cripto. Se cobra en dólares.", "Pay with USDC from your crypto wallet. Charged in US dollars.", "Payez en USDC depuis votre portefeuille crypto. Débité en dollars.", "Paga con USDC dal tuo wallet cripto. Addebito in dollari.", "Pague com USDC pela sua carteira cripto. Cobrado em dólares."), badge: "USDC" },
    
    { id: "transfer", icon: Building2, title: t.bankTransfer, sub: t.bankTransferSub(localBadge), badge: finalPriceLabel },
    { id: "cash", icon: Banknote, title: t.cashPayment, sub: t.cashPaymentSub(localBadge), badge: finalPriceLabel },
    { id: "yape", icon: Smartphone, title: t.yapePlin, sub: t.yapePlinSub, badge: finalPriceLabel },
    {
      id: "binance",
      icon: Wallet,
      title: language === "en" || language === "fr" ? "Binance Pay (USDT · Crypto)" : "Binance Pay (USDT · Cripto)",
      sub: language === "en" ? "USDT / Binance Pay · 1-24h verification by Supervisor Rosa"
        : language === "pt" ? "USDT / Binance Pay · Verificação 1-24h pela Supervisora Rosa"
        : language === "fr" ? "USDT / Binance Pay · Vérification 1-24h par la Superviseure Rosa"
        : language === "it" ? "USDT / Binance Pay · Verifica in 1-24h dalla Supervisora Rosa"
        : "USDT / Binance Pay · Verificación 1-24h por Supervisora Rosa",
      badge: finalPriceLabel,
    },
    {
      id: "clabe",
      icon: Building2,
      title: language === "en" ? "SPEI · Bank transfer"
        : language === "pt" ? "SPEI · Transferência"
        : language === "fr" ? "SPEI · Virement"
        : "SPEI · Transferencia",
      sub: language === "en" ? "Pay from your bank app · verified in 1-24h"
        : language === "pt" ? "Pague pelo app do seu banco · verificado em 1-24h"
        : language === "fr" ? "Payez depuis votre banque · vérifié en 1-24h"
        : "Paga desde tu app del banco · verificado en 1-24 h",
      badge: finalPriceLabel,

    },
    {
      id: "ach_us",
      icon: Building2,
      title: language === "en" ? "Bank transfer (ACH / Wire · USA)"
        : language === "pt" ? "Transferência bancária (ACH / Wire · EUA)"
        : language === "fr" ? "Virement bancaire (ACH / Wire · États-Unis)"
        : language === "it" ? "Bonifico bancario (ACH / Wire · USA)"
        : "Transferencia bancaria (ACH / Wire · EE. UU.)",
      sub: language === "en" ? "Pay from your US bank account · verified in 1-24h"
        : language === "pt" ? "Pague da sua conta bancária dos EUA · verificado em 1-24h"
        : language === "fr" ? "Payez depuis votre compte bancaire américain · vérifié en 1-24h"
        : language === "it" ? "Paga dal tuo conto bancario USA · verificato in 1-24h"
        : "Paga desde tu cuenta bancaria de EE. UU. · verificado en 1-24 h",
      badge: finalPriceLabel,
    },
    {
      id: "bre_b_co",
      icon: Building2,
      title: language === "en" ? "Bre-B transfer" : "Transferencia Bre-B",
      sub: language === "en" ? "Pay from your bank app with our Bre-B key · verified in 1-24h" : "Paga desde la app de tu banco con nuestra llave Bre-B · verificado en 1-24 h",
      badge: finalPriceLabel,
    },
    ...(["sepa_eu", "gbp_uk", "cad_ca", "cny_cn"] as ManualBankId[]).map((bid) => ({
      id: bid,
      icon: Building2,
      title: bankTitle(bid, language),
      sub: bankText("sub", language),
      badge: finalPriceLabel,
    })),
    {
      id: "dlocal_transfer",
      icon: Building2,
      title: language === "en" ? "Transfer"
        : language === "pt" ? "Transferência"
        : language === "fr" ? "Virement"
        : language === "it" ? "Bonifico"
        : "Transferencia",
      sub: (dlocalRails(country, "transfer").length
        ? `${dlocalRails(country, "transfer").join(" · ")} — `
        : "") + (language === "en" ? "Pay from your bank or wallet in local currency. Instant confirmation."
        : language === "pt" ? "Pague pelo seu banco ou carteira em moeda local. Confirmação imediata."
        : language === "fr" ? "Payez depuis votre banque en monnaie locale. Confirmation immédiate."
        : language === "it" ? "Paga dalla tua banca in valuta locale. Conferma immediata."
        : "Paga desde tu banco o billetera en moneda local. Confirmación inmediata."),
      badge: finalPriceLabel,

      badges: dlocalBadges(country, "transfer", 6).length
        ? dlocalBadges(country, "transfer", 6)
        : [{ label: "Transfer", bg: "#0F766E", color: "#ffffff" }],
    },
    {
      id: "dlocal_cash",
      icon: Banknote,
      title: language === "en" ? "Cash payment"
        : language === "pt" ? "Pagamento em dinheiro"
        : language === "fr" ? "Paiement en espèces"
        : language === "it" ? "Pagamento in contanti"
        : "Pago en efectivo",
      sub: (dlocalRails(country, "cash").length
        ? `${dlocalRails(country, "cash").join(" · ")} — `
        : "") + (language === "en" ? "Get a voucher and pay cash at a nearby store or agent."
        : language === "pt" ? "Gere um voucher e pague em dinheiro em uma loja ou agente."
        : language === "fr" ? "Recevez un bon et payez en espèces dans un point de vente."
        : language === "it" ? "Genera un voucher e paga in contanti in un punto vendita vicino."
        : "Genera un cupón y paga en efectivo en una tienda o agente cercano."),
      badge: finalPriceLabel,

      badges: dlocalBadges(country, "cash", 6).length
        ? dlocalBadges(country, "cash", 6)
        : [{ label: "Cash", bg: "#F5A623", color: "#1F2937" }],
    },
    {
      // OXXO de Stripe (solo México, en pesos): nombre y correo, sin documento de identidad. Se enciende en /admin/checkout-methods.
      id: "stripe_oxxo",
      icon: Banknote,
      title: "OXXO",
      sub: language === "en" ? "Get a voucher and pay cash at any OXXO. No ID needed."
        : language === "pt" ? "Gere um voucher e pague em dinheiro em qualquer OXXO."
        : "Paga en efectivo en cualquier OXXO.",
      badge: finalPriceLabel,
      badges: [{ label: "OXXO", bg: "#E31E24", color: "#ffffff" }],
    },
    {
      id: "dlocal_wallet",
      icon: Wallet,
      // Donde Mercado Pago está disponible (México, Argentina, Brasil, Perú…) la fila se llama Mercado Pago y usa su logo
      // (el cobro lo gestiona dLocal Go por detrás).
      // Con Whop (Colombia, Chile, Argentina) la fila es la de Whop: Nequi y Addi en Colombia, Mercado Pago en Chile y Argentina.
      title: whopEnabled ? (country === "CO" ? "Nequi" : country === "AR" ? "Mercado Pago · MODO" : "Mercado Pago")
        : dlocalRails(country, "wallet").includes("Mercado Pago") ? "Mercado Pago"
        // Con las marcas que la gente reconoce (Nequi · Daviplata, Yape, Zinli…) en vez de «Billetera digital» genérico.
        : dlocalRails(country, "wallet").length ? dlocalRails(country, "wallet").slice(0, 2).join(" · ")
        : (getDlocalCountry(country)?.walletLabel
        ? `${getDlocalCountry(country)!.walletLabel}`
        : language === "en" ? "Digital wallet"
        : language === "pt" ? "Carteira digital"
        : language === "fr" ? "Portefeuille numérique"
        : language === "it" ? "Portafoglio digitale"
        : "Billetera digital"),
      sub: whopEnabled
        ? (country === "CO"
          ? (language === "en" ? "Pay from your Nequi app. Instant confirmation." : "Paga desde tu app de Nequi. Confirmación inmediata.")
          : country === "AR"
            ? (language === "en" ? "Pay with Mercado Pago or MODO. Instant confirmation." : "Paga con Mercado Pago o MODO. Confirmación inmediata.")
            : (language === "en" ? "Pay with your Mercado Pago account. Instant confirmation." : "Paga con tu cuenta de Mercado Pago. Confirmación inmediata."))
        : (dlocalRails(country, "wallet").length
        ? `${dlocalRails(country, "wallet").join(" · ")} — `
        : "") + (language === "en" ? "Pay from your wallet app in local currency. Instant confirmation."
        : language === "pt" ? "Pague pela sua carteira digital em moeda local. Confirmação imediata."
        : language === "fr" ? "Payez depuis votre portefeuille en monnaie locale. Confirmation immédiate."
        : language === "it" ? "Paga dal tuo portafoglio digitale in valuta locale. Conferma immediata."
        : "Paga desde tu billetera digital en moneda local. Confirmación inmediata."),
      badge: finalPriceLabel,

      badges: whopEnabled
        ? (country === "CO" ? [{ label: "Nequi", bg: "#200020", color: "#DA0081" }] : country === "AR" ? [{ label: "MODO", bg: "#00A859", color: "#ffffff" }] : [])
        : dlocalBadges(country, "wallet", 6),
    },
    {
      // Addi (cuotas, solo Colombia): fila aparte de la billetera Nequi, también cobrada por Whop.
      id: "whop_addi",
      icon: CreditCard,
      title: "Addi",
      sub: language === "en" ? "Split your purchase into installments with Addi." : "Paga en cuotas con Addi. Sin tarjeta de crédito.",
      badge: finalPriceLabel,
      badges: [{ label: "Addi", bg: "#00E5A8", color: "#04250F" }],
    },
    {
      id: "dlocal_card",
      icon: CreditCard,
      title: language === "en" ? "Debit / credit card"
        : language === "pt" ? "Cartão de débito / crédito"
        : language === "fr" ? "Carte bancaire"
        : language === "it" ? "Carta di debito / credito"
        : "Tarjeta de débito / crédito",
      sub: language === "en" ? "Pay in local currency with your card. Secure fields by dLocal."
        : language === "pt" ? "Pague em moeda local com seu cartão. Campos seguros da dLocal."
        : language === "fr" ? "Payez en monnaie locale par carte. Champs sécurisés dLocal."
        : language === "it" ? "Paga in valuta locale con la carta. Campi sicuri di dLocal."
        : "Paga en tu moneda local con tu tarjeta. Campos seguros de dLocal.",
      badge: finalPriceLabel,

      badges: [
        { label: "Visa", bg: "#1A1F71", color: "#ffffff" },
        { label: "Mastercard", bg: "#EB001B", color: "#ffffff" },
      ],
    },
    {
      id: "paypal",
      icon: Wallet,
      title: "PayPal",
      sub: language === "en" ? "Pay with your PayPal account or card · secure"
        : language === "pt" ? "Pague com sua conta PayPal ou cartão · seguro"
        : language === "fr" ? "Payez avec votre compte PayPal ou carte · sécurisé"
        : language === "it" ? "Paga con il tuo conto PayPal o carta · sicuro"
        : "Paga con tu cuenta PayPal o con tarjeta · seguro",
      badge: finalPriceLabel,
    },
    {
      id: "hotmart_separator",
      title: language === "en" ? "OR PAY VIA ANOTHER PLATFORM"
        : language === "pt" ? "OU PAGUE POR OUTRA PLATAFORMA"
        : language === "fr" ? "OU PAYEZ VIA UNE AUTRE PLATEFORME"
        : language === "it" ? "OPPURE PAGA CON UN'ALTRA PIATTAFORMA"
        : "O PAGA POR OTRA PLATAFORMA",
      isSeparator: true,
      icon: CreditCard,
      sub: "",
      badge: "",
    },
    {
      id: "hotmart",
      icon: CreditCard,
      title: isPeru
        ? (language === "en" ? "Hotmart (1-click)"
          : language === "pt" ? "Hotmart (1 clique)"
          : language === "fr" ? "Hotmart (1 clic)"
          : language === "it" ? "Hotmart (1 clic)"
          : "Hotmart (1 clic)")
        : (language === "en" ? "Hotmart · PayPal & more (1-click)"
          : language === "pt" ? "Hotmart · PayPal e mais (1 clique)"
          : language === "fr" ? "Hotmart · PayPal et plus (1 clic)"
          : language === "it" ? "Hotmart · PayPal e altro (1 clic)"
          : "Hotmart · PayPal y más (1 clic)"),
      sub: `${hotmartPayLabel} · ${hotmartPriceLabel} · ${hotmartTaxNote}`,

      badge: hotmartPriceLabel,
      badges: hotmartBadges,

    },
  ];


  // Métodos habilitados dinámicamente desde /admin/checkout-methods.
  // Perú conserva sus rails locales (transfer/cash/yape) por defecto; el resto
  // del mundo cae en la región GLOBAL. Si el admin desactiva un método, aquí
  // deja de aparecer. Antes de cargar la config no mostramos opciones para
  // evitar que aparezcan fugazmente todos los métodos legacy.
  const filteredByAdmin = methodsReady
    ? allMethods.filter((m) => {
        if (m.id === "card" && cardRetriesLeft <= 0) return false; // ya se intentó la tarjeta 3 veces: solo quedan los otros métodos
        if (m.id === "card") {
          if (m.methodKey) return enabledStripeKeys.has(m.methodKey);
          return methodsConfig.regionCode && methodsConfig.enabledMethodKeys.length > 0
            ? enabledStripeKeys.has("stripe_card")
            : methodsConfig.stripe;
        }
        if (m.id === "stripe_ach") return isUsa && methodsConfig.stripeAch;
        if (m.id === "stripe_cashapp") return isUsa && methodsConfig.stripeCashApp;
        if (m.id === "stripe_bizum") return methodsConfig.stripeBizum && country === "ES"; // Bizum: solo España
        if (m.id === "stripe_satispay") return methodsConfig.stripeSatispay && country === "IT"; // Satispay: solo Italia
        if (m.id === "stripe_ideal") return methodsConfig.stripeIdeal && country === "NL"; // iDEAL: solo Países Bajos
        if (m.id === "stripe_mbway") return methodsConfig.stripeMbway && country === "PT"; // MB WAY: solo Portugal
        if (m.id === "stripe_crypto") return methodsConfig.stripeCrypto && (EUROPE_COUNTRIES.has(country) || country === "US"); // Stablecoins: Europa y EE. UU. (se cobra en USD)
        if (m.id === "stripe_klarna") return methodsConfig.stripeKlarna && klarnaAvailable(country, String(currency)); // Solo donde el formulario de pago lo acepta (igual que create-express-intent)
        
        // Rails locales de Perú (transferencia BCP/Interbank, efectivo, Yape/Plin)
        // SOLO deben verse desde Perú. Un comprador en México no puede pagar a
        // cuentas peruanas: para MX el rail local es SPEI/CLABE.
        if (m.id === "transfer") return methodsConfig.transfer && isPeru;
        if (m.id === "cash") return methodsConfig.cash && isPeru;
        if (m.id === "yape") return methodsConfig.yape && isPeru;
        if (m.id === "binance") return methodsConfig.binance && (country === "PE" || !LATAM_COUNTRIES.has(country)) && country !== "ES"; // sin Binance en Latinoamérica (Perú lo conserva)
        if (m.id === "clabe") return country === "MX";
        if (isManualBankId(m.id)) return manualBankFor(country)?.id === m.id; // Wise manual: SEPA (euros), Reino Unido, Canadá y China
        if (m.id === "bre_b_co") return !BREB_UNAVAILABLE && country === "CO"; // Bre-B manual: solo Colombia (llave Bre-B en COP)
        if (m.id === "ach_us") return country === "US"; // ACH / Wire manual: solo compradores en EE. UU. (cuenta estadounidense, transferencia nacional)
        if (m.id === "paypal") return !PAYPAL_UNAVAILABLE && methodsConfig.paypal; // PayPal directo: se activa por región en /admin/checkout-methods

        // dLocal Go: solo se muestra el rail que realmente existe en el país del cliente.
        // México: la transferencia de dLocal Go no se muestra (queda SPEI manual, OXXO y tarjeta).
        // Mexico y Colombia: sin la transferencia de dLocal Go (Mexico usa SPEI; Colombia usa Bre-B manual, porque la de dLocal falla con 400).
        if (m.id === "dlocal_transfer") return country !== "MX" && country !== "CO" && methodsConfig.dlocalTransfer && dlocalSupports(country, "transfer") && !getDlocalCountry(country)?.transferComingSoon;
        // OXXO de Stripe (sin documento): si está encendido en México, reemplaza al OXXO de dLocal, que sí pide documento.
        // México: el OXXO es SIEMPRE el de Stripe (sin documento de identidad); no depende de un interruptor del admin.
        if (m.id === "stripe_oxxo") return country === "MX";
        // México: el OXXO de dLocal Go (que pide CURP o RFC) no se muestra nunca.
        if (m.id === "dlocal_cash") return country !== "MX" && methodsConfig.dlocalCash && dlocalSupports(country, "cash") && !getDlocalCountry(country)?.cashComingSoon;
        // Tarjeta dLocal DESACTIVADA. Billetera digital sigue activa.
        if (m.id === "dlocal_card") return false;
        // Con Whop encendido, la billetera es la de Whop (reemplaza a la de dLocal Go en Colombia, Chile y Argentina).
        // México: sin Mercado Pago ni otra billetera de dLocal Go.
        if (m.id === "dlocal_wallet") return country !== "MX" && (whopEnabled || methodsConfig.dlocalWallet && dlocalSupports(country, "wallet") && !getDlocalCountry(country)?.walletComingSoon);



        // Hotmart: opción adicional solo en Latinoamérica (ver `hotmartAvailable`).
        if (m.id === "whop_addi") return whopEnabled && !!WHOP_COUNTRIES[country]?.installments;
        if (m.id === "hotmart" || m.id === "hotmart_separator") return hotmartAvailable;


        return true;
      })
    : [];
  // Aplica el orden configurado en /admin/checkout-methods (según sort_order
  // más bajo de cada familia en la región activa).
  const familyOf = (id: Method) => id === "card" ? "stripe" : id === "stripe_ach" ? "stripeAch" : id === "stripe_cashapp" ? "stripeCashApp" : id === "stripe_klarna" ? "stripeKlarna" : id === "stripe_bizum" ? "stripeBizum" : id === "stripe_satispay" ? "stripeSatispay" : id === "stripe_ideal" ? "stripeIdeal" : id === "stripe_mbway" ? "stripeMbway" : id === "stripe_crypto" ? "stripeCrypto" : id === "dlocal_transfer" ? "dlocalTransfer" : id === "dlocal_cash" ? "dlocalCash" : id === "dlocal_wallet" ? "dlocalWallet" : id === "dlocal_card" ? "dlocalCard" : id;
  const orderIndex = (id: Method) => {
    const fam = familyOf(id);
    const i = methodsConfig.familyOrder.indexOf(fam as FamilyKey);
    return i === -1 ? 99 : i;
  };
  const sortedByAdmin = [...filteredByAdmin].sort((a, b) => orderIndex(a.id) - orderIndex(b.id));
  // Hotmart sube una posición: se muestra justo después de la tarjeta (Stripe)
  // para darle más visibilidad sin desplazar el método principal.
  const orderedByAdmin = (() => {
    const hIdx = sortedByAdmin.findIndex((m) => m.id === "hotmart");
    if (hIdx <= 1) return sortedByAdmin;
    const copy = [...sortedByAdmin];
    const [h] = copy.splice(hIdx, 1);
    copy.splice(1, 0, h);
    return copy;
  })();
  // Si el admin configuró explícitamente la región (methodsConfig.loaded con
  // regionCode), respetamos exactamente lo que habilitó, sin forzar el filtro
  // legacy card+paypal fuera de Perú. Perú siempre oculta paypal directo.
  // Mientras carga la configuración no se muestra ningún método (antes aparecían un instante solo Tarjeta y Hotmart y
  // luego cambiaba la lista entera): se muestra un esqueleto y la lista sale ya completa y en su orden.
  const visibleMethods = orderedByAdmin.length > 0
    ? orderedByAdmin
    : methodsReady
      ? allMethods.filter(m => m.id === 'card' || m.id === 'hotmart')
      : [];
  // Orden de secciones para que el checkout se lea de arriba a abajo sin saltos:
  // tarjetas → transferencias → efectivo → billeteras → otros (Hotmart al final).
  // México: SPEI (transferencia) y OXXO (efectivo) van primero y la tarjeta después: las tarjetas mexicanas fallan o las bloquea Stripe
  // con frecuencia (riesgo «máximo», banco que rechaza) y estos rails no pasan por Radar.
  const sectionOrder = country === "MX" ? MX_SECTION_ORDER : SECTION_ORDER;
  const methods = [...visibleMethods].sort(
    (a, b) => sectionOrder.indexOf(methodSection(a.id)) - sectionOrder.indexOf(methodSection(b.id)),
  );
  // Colombia: tarjeta, Nequi, Addi, transferencia, efectivo y PayPal (orden pedido por el dueño; lo demás va después).
  if (country === "CO") {
    const CO_ORDER = ["card", "dlocal_wallet", "whop_addi", "bre_b_co", "dlocal_cash", "paypal"]; // bre_b_co solo sale si BREB_UNAVAILABLE = false
    const coRank = (id: string) => { const i = CO_ORDER.indexOf(id); return i === -1 ? CO_ORDER.length : i; };
    methods.sort((x, y) => coRank(x.id) - coRank(y.id));
  }
  const stripeMethodAvailable = methods.some((m) => ["card", "stripe_ach", "stripe_cashapp", "stripe_klarna", "stripe_bizum", "stripe_satispay", "stripe_ideal", "stripe_mbway", "stripe_crypto"].includes(m.id));

  // Si el banco rechaza la tarjeta se ofrecen otras opciones según el país:
  // LATAM → dLocal primero; Europa → enlace de pago seguro de Stripe y PayPal; resto → PayPal y enlace.
  const stripeAlternatives = (() => {
    const isLatamDlocal = !!getDlocalCountry(country);
    const isEurope = EUROPE_COUNTRIES.has(country);
    const hostedTitle = ({ es: "Enlace de pago seguro", en: "Secure payment link", pt: "Link de pagamento seguro", fr: "Lien de paiement sécurisé", it: "Link di pagamento sicuro" } as Record<string, string>)[language] ?? "Secure payment link";
    const order = (id: string): number => {
      if (isLatamDlocal) return ({ dlocal_card: 0, dlocal_wallet: 1, dlocal_transfer: 2, dlocal_cash: 3, paypal: 4, [HOSTED_ALT_ID]: 5, hotmart: 6 } as Record<string, number>)[id] ?? 7;
      if (isEurope) return ({ [HOSTED_ALT_ID]: 0, paypal: 1 } as Record<string, number>)[id] ?? 5;
      return ({ paypal: 0, [HOSTED_ALT_ID]: 1, hotmart: 2 } as Record<string, number>)[id] ?? 5;
    };
    const stripeIds = ["card", "stripe_ach", "stripe_cashapp", "stripe_klarna", "stripe_bizum", "stripe_satispay", "stripe_ideal", "stripe_mbway", "stripe_crypto"];
    return [
      ...methods.filter((x) => !(x as any).isSeparator && !stripeIds.includes(x.id)).map((x) => ({ id: x.id as string, title: x.title })),
      { id: HOSTED_ALT_ID, title: hostedTitle },
    ]
      .sort((a, b) => order(a.id) - order(b.id))
      .slice(0, 4);
  })();



  // Fuera de Perú solo hay un método (Stripe). Auto-seleccionarlo y auto-abrir
  // el formulario embebido en cuanto el comprador completa sus datos, para
  // reducir clics y maximizar conversión (adultos mayores, jóvenes, adultos).
  useEffect(() => {
    if (!isPeru && stripeMethodAvailable && !(total <= 0 && items.length > 0)) {
      // Solo autoseleccionar Stripe si el comprador NO ha elegido ya otro
      // método explícitamente (ej: PayPal, Binance). Antes forzaba "card"
      // en cada render y borraba la selección de PayPal al hacer click.
      if (!selected) {
        // La tarjeta es la opción recomendada y queda elegida de entrada en todos los países (México incluido).
        setSelected("card");
        setSelectedCardRow(`card-${isPeru ? t.cardTitlePeru : t.cardTitleGlobal}`);
      }
      const isStripeSel = selected && ["card", "stripe_ach", "stripe_cashapp", "stripe_klarna", "stripe_bizum", "stripe_satispay", "stripe_ideal", "stripe_mbway", "stripe_crypto"].includes(selected);
      // En Perú el formulario lo abre el efecto de abajo (con el aviso de upsell).
      if (!isPeru && isStripeSel && valid && stripePromise && !showStripe) setShowStripe(true);
    }
  }, [isPeru, stripeMethodAvailable, selected, valid, stripePromise, showStripe, total, items.length, t.cardTitlePeru, t.cardTitleGlobal]);

  // Perú: al elegir tarjeta, el formulario de Stripe se abre solo, sin tener que pulsar
  // ningún botón (fuera de Perú esto ya ocurre arriba). Se conserva el aviso
  // "¿Te gustaría agregar…?" una sola vez por sesión, antes de abrir el formulario.
  const autoOpenBusy = useRef(false);
  useEffect(() => {
    if (!isPeru) return;
    const isStripeSel = !!selected && ["card", "stripe_ach", "stripe_cashapp", "stripe_klarna", "stripe_bizum", "stripe_satispay", "stripe_ideal", "stripe_mbway", "stripe_crypto"].includes(selected);
    if (!isStripeSel || !valid || !stripePromise || showStripe || autoOpenBusy.current) return;
    if (total <= 0 && items.length > 0) return;
    autoOpenBusy.current = true;
    const openNow = () => {
      autoOpenBusy.current = false;
      useCheckoutPruebaStore.getState().setClientSecret(null);
      setShowStripe(true);
    };
    void (async () => {
      try {
        openNow();
      } catch {
        openNow();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPeru, selected, valid, stripePromise, showStripe, total, items.length]);

  // Validación automática: el método dLocal seleccionado y sus etiquetas deben
  // coincidir siempre con la cobertura activa de /admin/dlocal para el país
  // detectado. Si el país cambia y el método deja de estar cubierto, se
  // deselecciona automáticamente y se avisa al comprador.
  useEffect(() => {
    if (!methodsConfig.loaded) return;
    const shown = methods
      .filter((m) => isDlocalMethodId(m.id))
      .map((m) => ({ methodId: m.id as string, labels: (m.badges ?? []).map((b) => b.label) }));
    const problems = auditDlocalCheckout(country, shown);
    if (problems.length && import.meta.env.DEV) {
      console.warn("[dLocal] Cobertura desincronizada con /admin/dlocal:", problems);
    }
    if (selected && isDlocalMethodId(selected)) {
      const v = validateDlocalMethod(country, selected);
      const stillVisible = methods.some((m) => m.id === selected);
      if (!v.ok || !stillVisible) {
        setSelected(null);
        setMethodError({
          method: selected,
          message: v.reason || "Este método de pago no está disponible para tu país. Elige otro.",
        });
      }
    }
  }, [country, methods, methodsConfig.loaded, selected]);


  // Cuando se abre el iframe de Stripe, hacer scroll hasta él para que el
  // comprador VEA el formulario de tarjeta y no crea que "no pasó nada".
  useEffect(() => {
    if (showStripe && selected && ["card", "stripe_ach", "stripe_cashapp", "stripe_klarna", "stripe_bizum", "stripe_satispay", "stripe_ideal", "stripe_mbway", "stripe_crypto"].includes(selected)) {
      const id = window.setTimeout(() => {
        stripeAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 250);
      return () => window.clearTimeout(id);
    }
  }, [showStripe, selected]);


  const wasValidRef = useRef(valid);
  const methodsAnchorRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!wasValidRef.current && valid) {
      methodsAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    wasValidRef.current = valid;
  }, [valid]);

  const isFree = total <= 0 && items.length > 0 && !!coupon && couponPercent >= 100;
  const isInvalidZero = total <= 0 && items.length > 0 && !isFree;
  const [freeLoading, setFreeLoading] = useState(false);
  const submitFreeOrder = async () => {
    if (!valid) { requestBuyerInfo(); return; }
    setFreeLoading(true);
    const s = useCheckoutPruebaStore.getState();
    const orderId = `ilr-free-${Date.now()}`;
    try {
      // El correo de confirmación/entrega ya NO se dispara desde el navegador:
      // la página de éxito resuelve el pedido con `order-delivery` (service-role)
      // y genera el enlace privado /mi-descarga?t=<token>.
      captureEmailContact({
        email: s.buyer.email.trim().toLowerCase(),
        name: s.buyer.fullName.trim(),
        metadata: { processor: "free-coupon", coupon: s.coupon ?? "" },
      });

    } catch (e) {
      console.error("free order confirmation failed", e);
    } finally {
      // No se dispara "Purchase" aquí: la navegación de abajo lleva a
      // /checkouts/success, que ya dispara ese evento una sola vez (con su
      // propio control de duplicados). Dispararlo también aquí generaba 2
      // eventos de compra falsos para el mismo pedido.
      navigate(`/checkouts/success?session_id=${encodeURIComponent(orderId)}&status=approved&external_reference=${encodeURIComponent(orderId)}`);
    }
  };

  // ¿Se ve el botón general de pagar al final de la lista? (con tarjeta, transferencias manuales, Whop y dLocal tarjeta el botón de pagar va DENTRO de la fila elegida).
  const genericPayVisible = !whopPanelOpen && !!selected && selected !== "yape" && selected !== "binance" && selected !== "clabe" && selected !== "ach_us" && selected !== "bre_b_co" && !isManualBankId(selected) && selected !== "dlocal_card" && !["card", "stripe_ach", "stripe_cashapp", "stripe_klarna", "stripe_bizum", "stripe_satispay", "stripe_ideal", "stripe_mbway", "stripe_crypto"].includes(selected);

  return (
    <div id="payment-methods" ref={methodsAnchorRef} className="space-y-2 scroll-mt-24">


      {isFree && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 dark:border-emerald-800 p-4 space-y-3">
          <p className="text-sm text-emerald-800 dark:text-emerald-200">
            {language === "en"
              ? "Your coupon covers 100% of the order. No payment is required — just confirm to receive your products by email."
              : language === "pt"
              ? "Seu cupom cobre 100% do pedido. Não é necessário pagar — confirme para receber seus produtos por email."
              : language === "fr"
              ? "Votre coupon couvre 100% de la commande. Aucun paiement requis — confirmez pour recevoir vos produits par email."
              : "Tu cupón cubre el 100% del pedido. No hay que pagar — confirma para recibir tus productos por correo."}
          </p>
          <button
            type="button"
            onClick={submitFreeOrder}
            disabled={freeLoading || !valid}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-3 disabled:opacity-60"
          >
            {freeLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            {language === "en" ? "Confirm free order" : language === "pt" ? "Confirmar pedido grátis" : language === "fr" ? "Confirmer la commande gratuite" : "Confirmar pedido gratis"}
          </button>
        </div>
      )}

      {isInvalidZero && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-800 p-4">
          <p className="text-sm text-amber-900 dark:text-amber-100 font-medium">
            {language === "en"
              ? "The total cannot be $0. Please add a product before paying."
              : language === "pt"
              ? "O total não pode ser $0. Adicione um produto antes de pagar."
              : language === "fr"
              ? "Le total ne peut pas être $0. Ajoutez un produit avant de payer."
              : "El total no puede ser $0. Agrega un producto antes de pagar."}
          </p>
        </div>
      )}

      {methodError && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
          <p className="font-semibold">
            {language === "en" ? "We couldn't open this payment method"
              : language === "pt" ? "Não conseguimos abrir este método de pagamento"
              : language === "fr" ? "Impossible d'ouvrir ce moyen de paiement"
              : language === "it" ? "Impossibile aprire questo metodo di pagamento"
              : "No pudimos abrir este método de pago"}
          </p>
          <p className="mt-1 text-xs">{methodError.message}</p>
          <SupportWhatsApp variant="error" language={language} country={(country || "").toUpperCase()} method={methodError.method} amountLabel={local.formatted || undefined} error={methodError.message} />
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                const m = methodError.method;
                setMethodError(null);
                if (m === "hotmart") { setCfgReload((n) => n + 1); void redirectToHotmart(); }
                else if (m === "transfer") { payMercado("transfer"); }
                else if (m === "cash") { payMercado("cash"); }
                else if (m === "paypal") { void payPaypal(); }
              }}
              className="inline-flex items-center gap-2 rounded-md bg-red-700 px-3 py-2 text-xs font-semibold text-white hover:bg-red-800"
            >
              <Loader2 className="w-3.5 h-3.5" />
              {language === "en" ? "Try again" : language === "pt" ? "Tentar novamente" : language === "fr" ? "Réessayer" : "Intentar de nuevo"}
            </button>
            <a
              href={buildSupportUrl({ language, country: (country || "").toUpperCase(), method: methodError.method, amountLabel: local.formatted || undefined, error: methodError.message, reason: "error" })}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-md bg-[#25D366] px-3 py-2 text-xs font-semibold text-white hover:bg-[#20b858]"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              {language === "en" ? "Contact us on WhatsApp" : language === "pt" ? "Fale conosco no WhatsApp" : language === "fr" ? "Contactez-nous sur WhatsApp" : "Escríbenos por WhatsApp"}
            </a>
          </div>
        </div>
      )}



      {!isFree && !isInvalidZero && (
        <div className="flex items-center gap-2 mb-4 px-1">
          <Smartphone className="w-5 h-5 text-teal-600 dark:text-teal-400" />
          <h3 className="font-bold text-neutral-800 dark:text-neutral-100 uppercase tracking-tight">
            {t.paymentMethod}
          </h3>
        </div>
      )}

      {!isFree && !isInvalidZero && !valid && (
        <div className="mb-3 px-3 py-2.5 rounded-lg border border-primary/30 bg-primary/5">
          <p className="text-xs font-semibold text-neutral-800 dark:text-neutral-100 text-center">
            {earlyMethod
              ? (language === "en" ? "✅ Great choice. Complete your name, email and WhatsApp above and we continue with it."
                : language === "pt" ? "✅ Ótima escolha. Complete seu nome, e-mail e WhatsApp acima e continuamos com ela."
                : language === "fr" ? "✅ Bon choix. Complétez votre nom, e-mail et WhatsApp ci-dessus et on continue avec celui-ci."
                : "✅ Buena elección. Completa tu nombre, correo y WhatsApp arriba y seguimos con ese método.")
              : (language === "en" ? "👇 Choose how to pay. We only need your name, email and WhatsApp to continue."
                : language === "pt" ? "👇 Escolha como pagar. Só precisamos do seu nome, e-mail e WhatsApp para continuar."
                : language === "fr" ? "👇 Choisissez comment payer. Il nous faut seulement votre nom, e-mail et WhatsApp pour continuer."
                : "👇 Elige cómo pagar. Solo necesitamos tu nombre, correo y WhatsApp para continuar.")}
          </p>
        </div>
      )}

      {!isFree && !isInvalidZero && !methodsReady && (
        <div className="space-y-2" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[58px] animate-pulse rounded-xl border-2 border-neutral-200 bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900" />
          ))}
        </div>
      )}
      {showStripeBack && !isFree && (
        <div role="status" className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100">
          <p className="text-sm font-semibold">
            {pick(language,
              "No se completó el pago con tarjeta.",
              "The card payment was not completed.",
              "Le paiement par carte n'a pas abouti.",
              "Il pagamento con carta non è andato a buon fine.",
              "O pagamento com cartão não foi concluído.")}
          </p>
          <p className="mt-0.5 text-xs">
            {cardRetriesLeft > 0
              ? pick(language,
                  `Puedes intentarlo otra vez con la tarjeta (${cardRetriesLeft} ${cardRetriesLeft === 1 ? "intento" : "intentos"} más) o elegir otro método:`,
                  `You can try the card again (${cardRetriesLeft} more ${cardRetriesLeft === 1 ? "try" : "tries"}) or choose another method:`,
                  `Tu peux réessayer avec la carte (${cardRetriesLeft} essai${cardRetriesLeft === 1 ? "" : "s"} de plus) ou choisir un autre moyen :`,
                  `Puoi riprovare con la carta (${cardRetriesLeft} tentativ${cardRetriesLeft === 1 ? "o" : "i"} in più) o scegliere un altro metodo:`,
                  `Você pode tentar o cartão de novo (mais ${cardRetriesLeft} tentativa${cardRetriesLeft === 1 ? "" : "s"}) ou escolher outro método:`)
              : pick(language,
                  "Para proteger tu compra, la tarjeta ya no está disponible. Elige otro método:",
                  "To protect your purchase, the card is no longer available. Choose another method:",
                  "Pour protéger ton achat, la carte n'est plus disponible. Choisis un autre moyen :",
                  "Per proteggere il tuo acquisto, la carta non è più disponibile. Scegli un altro metodo:",
                  "Para proteger sua compra, o cartão não está mais disponível. Escolha outro método:")}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {stripeAlternatives.filter((a) => a.id !== HOSTED_ALT_ID).map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => {
                  const alt = methods.find((x) => x.id === a.id);
                  if (!alt) return;
                  setSelectedCardRow(`${alt.id}-${alt.title}`);
                  handleSelect(alt.id);
                }}
                className="rounded-md border border-emerald-600 bg-white px-3 py-2 text-sm font-semibold text-emerald-800 transition hover:bg-emerald-50 dark:bg-neutral-950 dark:text-emerald-200"
              >
                {a.title}
              </button>
            ))}
          </div>
          <SupportWhatsApp variant="error" language={language} country={(country || "").toUpperCase()} method="card" error="Stripe no completó el pago con tarjeta" />
        </div>
      )}
      {!isFree && !isInvalidZero && methods.map((m, idx) => {
        const primaryCardTitle = isPeru ? t.cardTitlePeru : t.cardTitleGlobal;
        const isStripeRow = ["card", "stripe_ach", "stripe_cashapp", "stripe_klarna", "stripe_bizum", "stripe_satispay", "stripe_ideal", "stripe_mbway", "stripe_crypto"].includes(m.id);
        const isPrimaryCard = m.id === "card" && m.title === primaryCardTitle;
        // For USA extra rows (Cash App, US Bank) — highlight only the clicked one.
        const rowKey = `${m.id}-${m.title}`;
        const isSelected = (valid && selected === m.id && (!isStripeRow || selectedCardRow === rowKey)) || (!valid && earlyMethod === m.id);
        const isLoading = mpLoading === m.id;
        const Icon = m.icon;
        // Logo oficial en lugar del ícono genérico (PayPal, Yape, y OXXO / SPEI en México).
        const rowLogo: { src: string; alt: string } | null =
          m.id === "paypal" ? { src: paypalLogo, alt: "PayPal" }
          : m.id === "yape" ? { src: yapeLogo, alt: "Yape" }
          : m.id === "clabe" ? { src: speiLogo, alt: "SPEI" }
          : (m.id === "dlocal_cash" || m.id === "stripe_oxxo") && country === "MX" ? { src: oxxoLogo, alt: "OXXO" }
          : m.id === "dlocal_wallet" && country === "CO" ? { src: nequiLogo, alt: "Nequi" } // Colombia: el logo de Nequi sale con o sin Whop
          : m.id === "whop_addi" ? { src: addiLogo, alt: "Addi" }
          : m.id === "dlocal_wallet" && (dlocalRails(country, "wallet").includes("Mercado Pago") || (whopEnabled && country !== "CO")) ? { src: mercadopagoLogo, alt: "Mercado Pago" }
          : null;
        const section = methodSection(m.id);
        const prev = idx > 0 ? methods[idx - 1] : null;
        const showSectionHeader = !prev || methodSection(prev.id) !== section;
        if ((m as any).isSeparator) {
          if (idx === methods.length - 1) return null;
          return (
            <div key={rowKey} className="flex items-center gap-2 pt-1 mt-1 border-t border-neutral-200/70 dark:border-neutral-800 pt-2.5">
              <span className="text-[10px] font-bold text-neutral-500 uppercase tracking-widest">
                {t.acceptedMethods}
              </span>
            </div>
          );
        }
        return (
          <React.Fragment key={rowKey}>
          <div
            data-method-row={m.id}
            className={cn(
              "rounded-xl border-2 overflow-hidden transition-all scroll-mt-24",
              isSelected
                ? "border-primary bg-primary/5 shadow-sm"
                : "border-neutral-200 bg-background hover:border-primary/40 dark:border-neutral-700",
            )}
          >
            <button
              type="button"
              onClick={() => { setSelectedCardRow(rowKey); handleSelect(m.id); }}
              disabled={isLoading}
              className={cn(
                "w-full text-left flex items-center transition-colors",
                "focus:outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background rounded-xl",
                m.id === "hotmart"
                  ? "px-3 py-2 sm:px-4 sm:py-2.5 gap-3"
                  : "px-2.5 py-2 sm:px-3 sm:py-2.5 gap-2 sm:gap-2.5",
                isSelected
                  ? "bg-neutral-200/60 dark:bg-neutral-800"
                  : "hover:bg-neutral-100 dark:hover:bg-neutral-800/60",
                !valid && "cursor-pointer",
              )}
            >
              {rowLogo && (
                <div className="rounded-lg flex items-center justify-center shrink-0 w-8 h-8 sm:w-9 sm:h-9 overflow-hidden">
                  {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <img src={rowLogo.src} alt={rowLogo.alt} width={36} height={36} className="w-full h-full object-contain" />}
                </div>
              )}
              {m.id !== "hotmart" && !rowLogo && (
                <div className={cn(
                  "rounded-lg flex items-center justify-center shrink-0 w-8 h-8 sm:w-9 sm:h-9",
                  isSelected
                    ? "bg-primary text-primary-foreground"
                    : methodTone(m.id),
                )}>
                  {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Icon className="w-5 h-5" />}
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-[13px] sm:text-sm flex items-center gap-2 flex-nowrap min-w-0 text-neutral-800 dark:text-neutral-100">
                  {m.id === "hotmart" ? (
                    <>
                      {/* Solo el logo completo (sin texto de nombre al lado): la descripción va debajo. */}
                      <img src={hotmartLogoFull} alt="Hotmart" width={165} height={48} className="h-6 sm:h-7 w-auto object-contain shrink-0" />
                    </>
                  ) : (
                    <span className="min-w-0 truncate">{m.title}</span>
                  )}
                  {isPrimaryCard && !isSelected && (
                    <span className="text-[11px] font-bold px-1.5 py-0.5 rounded shrink-0 bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
                      {language === "en" ? "Recommended" : language === "fr" ? "Recommandé" : language === "it" ? "Consigliato" : "Recomendado"}
                    </span>
                  )}
                  {!isPrimaryCard && !isSelected && (() => {
                    const h = methodHint(m.id, language);
                    return h ? <span className={cn("text-[11px] font-bold px-1.5 py-0.5 rounded shrink-0", h.cls)}>{h.text}</span> : null;
                  })()}
                  {m.badge && isSelected && (
                    <span className={cn(
                      "text-[10px] font-medium px-1.5 py-0.5 rounded shrink-0",
                      isSelected
                        ? "bg-neutral-800 text-neutral-100 dark:bg-neutral-100 dark:text-neutral-900"
                        : "bg-neutral-200 text-neutral-800 dark:bg-neutral-700 dark:text-neutral-100"
                    )}>
                      {m.badge}
                    </span>
                  )}
                </div>
                {isPrimaryCard ? (
                  // Tira de marcas (Visa, Mastercard, Amex, Apple Pay, Google Pay) + "by Stripe", todo junto.
                  <div className="mt-1 flex items-center gap-1 flex-nowrap min-w-0">
                    <img src={cardBrandsStrip} alt="Visa, Mastercard, American Express, Apple Pay, Google Pay" height={20} className="h-[17px] sm:h-5 w-auto shrink-0" />
                    <span className="text-[10px] font-medium text-neutral-500 dark:text-neutral-400">by</span>
                    <img src={stripeLogo} alt="Stripe" height={14} className="h-3 sm:h-[14px] w-auto shrink-0" />
                  </div>
                ) : null}

                {isPrimaryCard ? null : m.id === "stripe_ach" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap">
                    <BankBadge label="ACH" bg="#0F766E" color="#ffffff" />
                    <BankBadge label="US Bank" bg="#1F2937" color="#ffffff" />
                  </div>
                ) : m.id === "stripe_cashapp" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap">
                    <BankBadge label="Cash App" bg="#00D632" color="#001B0A" />
                  </div>
                ) : m.id === "stripe_crypto" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap"><BankBadge label="USDC" bg="#2775CA" color="#ffffff" /><BankBadge label="Stablecoins" bg="#1F2937" color="#ffffff" /></div>
                ) : m.id === "stripe_satispay" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap"><BankBadge label="Satispay" bg="#F93B33" color="#ffffff" /></div>
                ) : m.id === "stripe_ideal" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap"><BankBadge label="iDEAL" bg="#CC0066" color="#ffffff" /></div>
                ) : m.id === "stripe_mbway" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap"><BankBadge label="MB WAY" bg="#D0121A" color="#ffffff" /></div>
                ) : m.id === "stripe_bizum" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap">
                    <BankBadge label="Bizum" bg="#05C3DD" color="#001B22" />
                  </div>
                ) : m.id === "stripe_klarna" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap">
                    <BankBadge label="Klarna" bg="#FFA8CD" color="#0A0A0A" />
                    <BankBadge label={pick(language, "En cuotas", "Installments", "En plusieurs fois", "A rate", "Parcelas")} bg="#1F2937" color="#ffffff" />
                  </div>
                ) : m.id === "hotmart" ? (
                  <p className="mt-1 text-[11px] sm:text-xs leading-snug text-neutral-600 dark:text-neutral-300">{hotmartCustomNote || m.sub}</p>

                ) : (m.id === "dlocal_cash" || m.id === "dlocal_wallet" || m.id === "stripe_oxxo" || m.id === "whop_addi") && rowLogo ? null : m.badges?.length ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap">
                    {m.badges.map(renderMethodBadge)}

                  </div>
                ) : m.id === "transfer" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap">
                    <BankBadge label="BCP" bg="#00447C" color="#FF9E1B" />
                    <BankBadge label="BBVA" bg="#004481" color="#ffffff" />
                    <BankBadge label="Interbank" bg="#00953B" color="#ffffff" />
                    <BankBadge label="Scotiabank" bg="#EC111A" color="#ffffff" />
                  </div>
                ) : m.id === "cash" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap">
                    <BankBadge label="PagoEfectivo" bg="#EC0928" color="#ffffff" />
                    <BankBadge label="Western Union" bg="#FFDD00" color="#000000" />
                  </div>
                ) : m.id === "yape" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap">
                    <BankBadge label="Yape" bg="#742282" color="#ffffff" />
                    <BankBadge label="Plin" bg="#00BFB3" color="#ffffff" />
                  </div>
                ) : m.id === "binance" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap">
                    <BankBadge label="Binance" bg="#F0B90B" color="#0A0A0A" />
                    <BankBadge label="USDT" bg="#26A17B" color="#ffffff" />
                    <BankBadge label="Pay ID" bg="#1F2937" color="#ffffff" />
                  </div>
                ) : m.id === "clabe" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap">
                    <BankBadge label="SPEI" bg="#0A2540" color="#ffffff" />
                    <BankBadge label="CLABE" bg="#006341" color="#ffffff" />
                    <BankBadge label="MXN" bg="#ffffff" color="#0A2540" />
                  </div>
                ) : isManualBankId(m.id) ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap">
                    {MANUAL_BANKS[m.id].badges.map((b, bi) => (
                      <BankBadge key={b} label={b} bg={bi === 0 ? "#0A2540" : bi === 1 && MANUAL_BANKS[m.id].badges.length === 3 ? "#1D4ED8" : "#ffffff"} color={bi === 0 || (bi === 1 && MANUAL_BANKS[m.id].badges.length === 3) ? "#ffffff" : "#0A2540"} />
                    ))}
                  </div>
                ) : m.id === "bre_b_co" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap">
                    <BankBadge label="Bre-B" bg="#0A2540" color="#ffffff" />
                    <BankBadge label="Llave" bg="#1D4ED8" color="#ffffff" />
                    <BankBadge label="COP" bg="#ffffff" color="#0A2540" />
                  </div>
                ) : m.id === "ach_us" ? (
                  <div className="mt-1 flex items-center gap-1 flex-wrap">
                    <BankBadge label="ACH" bg="#0A2540" color="#ffffff" />
                    <BankBadge label="Wire" bg="#1D4ED8" color="#ffffff" />
                    <BankBadge label="USD" bg="#ffffff" color="#0A2540" />
                  </div>
                ) : (
                  <div className="text-[11px] leading-snug text-neutral-500 dark:text-neutral-400 mt-0.5 line-clamp-2">{m.sub}</div>
                )}


              </div>
              <div className={cn(
                "w-4 h-4 rounded-full border-2 shrink-0 transition-colors",
                isSelected
                  ? "border-primary bg-primary"
                  : "border-neutral-300 dark:border-neutral-600",
              )} />
            </button>




            {isStripeRow && valid && selected === m.id && selectedCardRow === rowKey && selected === "card" && cardHostedOnly && (
              <div ref={stripeAnchorRef} className="border-t border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-3 sm:p-4 scroll-mt-24 space-y-3">
                <p className="text-sm text-neutral-700 dark:text-neutral-200">
                  {pick(language,
                    "Te llevamos a la página de pago seguro de Stripe para que ingreses tu tarjeta de crédito o débito. Al terminar vuelves aquí.",
                    "We take you to Stripe's secure payment page to enter your credit or debit card. When you finish you come back here.",
                    "Nous vous menons à la page de paiement sécurisée de Stripe pour saisir votre carte. Ensuite, vous revenez ici.",
                    "Ti portiamo alla pagina di pagamento sicura di Stripe per inserire la carta di credito o debito. Poi torni qui.",
                    "Levamos você à página de pagamento segura da Stripe para inserir seu cartão. Depois você volta aqui.")}
                </p>
              </div>
            )}

            {isStripeRow && valid && selected === m.id && selectedCardRow === rowKey && showStripe && stripePromise && peActive && !(selected === "card" && cardHostedOnly) && (
              <div ref={stripeAnchorRef} className="border-t border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-3 sm:p-4 scroll-mt-24">
                <React.Suspense fallback={null}>
                  <StripePaymentElementBox
                    method={selected === "stripe_bizum" ? "bizum" : selected === "stripe_satispay" ? "satispay" : selected === "stripe_ideal" ? "ideal" : selected === "stripe_mbway" ? "mb_way" : selected === "stripe_crypto" ? "crypto" : selected === "stripe_klarna" ? "klarna" : "card"}
                    language={language}
                    country={(country || "").toUpperCase().slice(0, 2)}
                    currency={String(currency)}
                    canPay={valid}
                    onNeedBuyerInfo={requestBuyerInfo}
                    onBeforePay={() => { void captureAbandonedCheckout(selected || "stripe", true); }}
                    onUnavailable={() => setPeUnavailable(true)}
                    onHostedFallback={payWithHostedFallback}
                    hostedLoading={hostedLoading}
                    alternatives={stripeAlternatives}
                    onPickAlternative={(id) => {
                      if (id === HOSTED_ALT_ID) { void payWithHostedFallback(); return; }
                      const alt = methods.find((x) => x.id === id);
                      if (!alt) return;
                      setSelectedCardRow(`${alt.id}-${alt.title}`);
                      handleSelect(alt.id);
                    }}
                  />
                </React.Suspense>
              </div>
            )}

            {isStripeRow && valid && selected === m.id && selectedCardRow === rowKey && showStripe && stripePromise && !peActive && !(selected === "card" && cardHostedOnly) && (
              <div ref={stripeAnchorRef} className="border-t border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 scroll-mt-24">
                <div className="mt-4 animate-in fade-in slide-in-from-top-2 duration-300">
                  {isFallingBackToUsd && (
                    <Alert className="mb-4 bg-teal-50 border-teal-200 dark:bg-teal-950/30 dark:border-teal-900/50">
                      <AlertCircle className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                      <AlertTitle className="text-teal-800 dark:text-teal-300 font-semibold">
                        {language === "en" ? `Optimized payment for ${countryCode}` : `Pago optimizado para ${countryCode}`}
                      </AlertTitle>
                      <AlertDescription className="text-teal-700 dark:text-teal-400 text-sm">
                        {language === "en" 
                          ? "Paying in USD to ensure international bank compatibility." 
                          : "Pagando en USD para garantizar la compatibilidad con tu banco internacional."}
                      </AlertDescription>
                    </Alert>
                  )}

                  {stripeError ? (
                    <div className="p-6 bg-red-50 dark:bg-red-950/20 rounded-xl border border-red-100 dark:border-red-900/30 flex flex-col items-center text-center gap-4">
                      <AlertCircle className="h-10 w-10 text-red-500" />
                      <div className="space-y-1">
                        <h3 className="font-bold text-red-900 dark:text-red-200 text-lg">{stripeError.title}</h3>
                        <p className="text-red-700 dark:text-red-300 text-sm max-w-xs">{stripeError.message}</p>
                      </div>
                      {stripeError.retryable && (
                        <Button
                          onClick={() => {
                            if (stripeError.code === "currency_restricted") {
                              console.log("[Stripe] Falling back to USD due to currency restriction");
                              setIsFallingBackToUsd(true);
                            }
                            retryStripe();
                          }}
                          className="bg-red-600 hover:bg-red-700 text-white gap-2"
                        >
                          <RefreshCw className="h-4 w-4" />
                          {stripeError.code === "currency_restricted" ? "Intentar en USD" : t.tryAgain}
                        </Button>
                      )}
                      {(stripeError.code === "iframe_blocked" || stripeError.code === "timeout") && (
                        <Button
                          onClick={payWithHostedFallback}
                          disabled={hostedLoading}
                          variant="outline"
                          className="gap-2 border-red-300 text-red-800 dark:text-red-200"
                        >
                          {hostedLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                          {language === "en"
                            ? "Pay on Stripe's secure page"
                            : language === "pt"
                              ? "Pagar na página segura da Stripe"
                              : language === "fr"
                                ? "Payer sur la page sécurisée Stripe"
                                : "Pagar en página segura de Stripe"}
                        </Button>
                      )}
                    </div>
                  ) : (
                    <div ref={stripeContainerRef} className="relative min-h-[560px] sm:min-h-[500px] bg-white dark:bg-neutral-950 -mx-px">
                      {(stripeLoading || !stripeFrameMounted) && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/80 dark:bg-neutral-900/80 z-10 rounded-xl backdrop-blur-sm">
                          <Loader2 className="h-8 w-8 animate-spin text-teal-600 mb-3" />
                          <p className="text-sm font-medium text-neutral-600 dark:text-neutral-400">
                            {stripeElapsed > 5
                              ? pick(language, "Configurando conexión segura...", "Setting up secure connection...", "Connexion sécurisée en cours...", "Connessione sicura in corso...", "Configurando conexão segura...")
                              : pick(language, "Abriendo formulario de Stripe...", "Opening Stripe form...", "Ouverture du formulaire Stripe...", "Apertura del modulo Stripe...", "Abrindo formulário do Stripe...")}
                          </p>
                        </div>
                      )}
                      <EmbeddedCheckoutProvider stripe={stripePromise} options={stripeOptions}>
                        <EmbeddedCheckout />
                      </EmbeddedCheckoutProvider>
                    </div>
                  )}
                </div>
              </div>
            )}

            {m.id === "dlocal_card" && isSelected && valid && (
              <div className="border-t border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-4">
                <DlocalSmartFields
                  country={country}
                  currency={currency}
                  amount={totalLocal}
                  expectedTotalUsd={Number(totalUsd)}
                  items={items.map((i) => ({ id: i.id, name: i.name, price: itemPrice(i, region.tier), quantity: i.quantity }))}
                  couponPercent={couponPercent}
                  couponCode={coupon ?? undefined}
                  payerName={buyer.fullName}
                  payerEmail={buyer.email}
                  payerPhone={buyer.phone ?? undefined}
                  payerAddress={buyer.address ?? undefined}
                  payerCity={buyer.city ?? undefined}
                  payerState={buyer.state ?? undefined}
                  payerZip={buyer.zip ?? undefined}
                  language={language}
                  onPaid={(orderId) => {
                    // No se dispara "Purchase" aquí: ver mismo comentario en
                    // submitFreeOrder — /checkouts/success ya lo dispara una
                    // sola vez, con control de duplicados propio.
                    navigate(`/checkouts/success?session_id=${encodeURIComponent(orderId)}&status=approved&external_reference=${encodeURIComponent(orderId)}`);
                  }}
                  onError={(message) => setMethodError({ method: "dlocal_card", message })}
                />
              </div>
            )}

            {m.id === "yape" && isSelected && valid && (
              <div className="border-t border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-4 space-y-4">
                <div className="bg-[#742282]/5 dark:bg-[#742282]/10 border border-[#742282]/20 dark:border-[#742282]/30 rounded-xl p-4 sm:p-5 space-y-4">
                  <div className="flex items-center gap-3 text-[#742282] dark:text-[#a356b1]">
                    <div className="w-10 h-10 rounded-full bg-[#742282]/10 dark:bg-[#742282]/20 flex items-center justify-center shrink-0">
                      <Smartphone className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="font-bold text-base leading-tight">Yape o Plin (Perú)</p>
                      <p className="text-xs opacity-80">Pago inmediato sin comisiones</p>
                    </div>
                  </div>

                  <div className="space-y-3 bg-white/50 dark:bg-black/20 p-4 rounded-lg border border-[#742282]/10">
                    <div className="text-center">
                      <p className="text-[10px] uppercase tracking-wider font-bold text-[#742282]/70 dark:text-[#a356b1]/70">Número de celular</p>
                      <button
                        type="button"
                        onClick={copyPhone}
                        className="inline-flex items-center gap-2 text-2xl font-mono font-bold text-[#742282] dark:text-[#c484d3] hover:opacity-80 transition"
                      >
                        {YAPE_PHONE}
                        {copied ? <Check className="w-5 h-5 text-emerald-600 shrink-0" /> : <Copy className="w-5 h-5 shrink-0" />}
                      </button>
                      <p className="text-[10px] text-neutral-500 mt-0.5">{copied ? t.copied : t.tapToCopy}</p>
                    </div>
                    
                    <div className="pt-3 border-t border-[#742282]/10 text-center">
                      <p className="text-[10px] uppercase tracking-wider font-bold text-[#742282]/70 dark:text-[#a356b1]/70">Titular</p>
                      <p className="font-bold text-sm text-neutral-900 dark:text-neutral-100">{YAPE_NAME}</p>
                    </div>
                  </div>

                  <div className="rounded-lg bg-white/50 dark:bg-black/20 p-3 text-center border border-[#742282]/10">
                    <p className="text-xs text-[#742282]/70 dark:text-[#a356b1]/70 uppercase tracking-wider font-bold">{t.amountToPay}</p>
                    <p className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
                      {region.loading ? (
                        <Skeleton className="h-8 w-32 mx-auto" />
                      ) : (
                        // El MISMO monto del botón «Pagar con Yape», del resumen y del pedido guardado (antes se redondeaba a soles enteros y podía faltar algún céntimo).
                        finalPriceLabel
                      )}
                    </p>
                    <p className="text-[11px] text-neutral-500 mt-1">{t.sendEquivalentSoles}</p>
                  </div>

                  <div className="flex items-start gap-3 bg-white/40 dark:bg-black/10 p-3 rounded-lg text-[13px] leading-relaxed text-[#742282]/90 dark:text-[#c484d3]/90 italic">
                    <MessageCircle className="w-4 h-4 mt-0.5 shrink-0 text-[#25D366]" />
                    <p>
                      <strong>Importante:</strong> Envía tu captura de pantalla a <span className="font-bold">hola@ilinguerelax.com</span> o por WhatsApp para habilitar tu descarga al instante.
                    </p>
                  </div>
                </div>

                <button data-pay-action
                  type="button"
                  onClick={handleManualPaid}
                  className="w-full bg-[#742282] hover:bg-[#5e1b69] text-white font-bold py-4 rounded-xl transition-colors shadow-lg max-lg:hidden"
                >
                  {payWith("Yape")}
                </button>

                <p className="text-[11px] text-center text-neutral-500 leading-relaxed">{t.yapeVerifiedBy}</p>
              </div>
            )}

            {m.id === "binance" && isSelected && valid && (
              <div className="border-t border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-4 space-y-4">
                <div className="bg-[#F0B90B]/5 dark:bg-[#F0B90B]/10 border border-[#F0B90B]/20 dark:border-[#F0B90B]/30 rounded-xl p-4 sm:p-5 space-y-4 text-center">
                  <div className="flex flex-col items-center gap-2 text-[#b38a08] dark:text-[#F0B90B]">
                    <div className="w-12 h-12 rounded-full bg-[#F0B90B]/10 dark:bg-[#F0B90B]/20 flex items-center justify-center shrink-0 mb-1">
                      <Wallet className="w-6 h-6" />
                    </div>
                    <p className="font-bold text-lg leading-tight">Binance Pay / USDT</p>
                    <p className="text-xs opacity-80">Red: {binanceCfg.network} • {binanceCfg.holder_name}</p>
                  </div>

                  <div className="flex justify-center py-2">
                    <div className="relative group">
                      <img
                        src={binanceCfg.qr_url}
                        alt="Binance Pay QR"
                        className="w-44 h-44 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white object-contain p-2 shadow-sm"
                        loading="lazy"
                      />
                      <div className="absolute inset-0 bg-black/0 group-hover:bg-black/5 transition-colors rounded-xl pointer-events-none" />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
                    {binanceCfg.pay_id && (
                      <div className="rounded-lg bg-white/50 dark:bg-black/20 p-3 border border-[#F0B90B]/10">
                        <p className="text-[10px] uppercase tracking-wider font-bold text-[#b38a08]/70">Binance Pay ID</p>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(binanceCfg.pay_id).catch(() => {});
                            toast({ description: t.copied });
                          }}
                          className="w-full inline-flex items-center justify-between gap-2 text-base font-mono font-bold text-neutral-900 dark:text-neutral-100 hover:opacity-80 transition"
                        >
                          <span>{binanceCfg.pay_id}</span>
                          <Copy className="w-3.5 h-3.5 shrink-0 opacity-50" />
                        </button>
                      </div>
                    )}

                    <div className="rounded-lg bg-white/50 dark:bg-black/20 p-3 border border-[#F0B90B]/10 overflow-hidden">
                      <p className="text-[10px] uppercase tracking-wider font-bold text-[#b38a08]/70">Wallet Address</p>
                      <button
                        type="button"
                        onClick={copyBinance}
                        className="w-full inline-flex items-center justify-between gap-2 text-[13px] font-mono font-bold text-neutral-900 dark:text-neutral-100 hover:opacity-80 transition"
                      >
                        <span className="truncate">{binanceCfg.address.slice(0, 8)}...{binanceCfg.address.slice(-6)}</span>
                        {copiedBinance ? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0 opacity-50" />}
                      </button>
                    </div>
                  </div>



                  <div className="rounded-lg bg-[#F0B90B]/10 p-3 text-center border border-[#F0B90B]/20">
                    <p className="text-xs text-[#b38a08] uppercase tracking-wider font-bold">{t.amountToPay}</p>
                    <p className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
                      {region.loading ? (
                        <Skeleton className="h-8 w-32 mx-auto" />
                      ) : (() => {
                        const pricing = {
                          priceUsd: currentUsdRef,
                          currencyCode: currency,
                          priceLabel: localTotalLabel,
                          exchangeRate: totalLocal / currentUsdRef,
                          finalPriceAmount: totalLocal,
                        };
                        const payload = getPaymentPayload(pricing, "binance", countryCode);
                        return `USD $${payload.amountUsdt || payload.amount}`;
                      })()}
                    </p>
                  </div>

                  <div className="flex items-start gap-3 bg-white/40 dark:bg-black/10 p-3 rounded-lg text-[13px] leading-relaxed text-[#b38a08] dark:text-[#F0B90B]/80 italic text-left">
                    <MessageCircle className="w-4 h-4 mt-0.5 shrink-0 text-[#25D366]" />
                    <p>
                      <strong>{(language === "es" ? "Importante:" : "Important:")}</strong> {(language === "es" ? "Envía tu captura de pantalla a " : "Send your screenshot to ")}<span className="font-bold">hola@ilinguerelax.com</span> {(language === "es" ? "o por WhatsApp para validar tu pago de inmediato." : "or via WhatsApp to validate your payment immediately.")}
                    </p>
                  </div>
                </div>

                <button data-pay-action
                  type="button"
                  onClick={handleBinancePaid}
                  className="w-full bg-[#F0B90B] hover:bg-[#d9a409] text-neutral-900 font-bold py-4 rounded-xl transition-colors shadow-lg max-lg:hidden"
                >
                  {payWith("Binance")}
                </button>


                <p className="text-[11px] text-center text-neutral-500 leading-relaxed">{t.yapeVerifiedBy}</p>
              </div>
            )}

            {(m.id === "dlocal_cash" || m.id === "dlocal_transfer") && isSelected && valid && dlocalNeedsDocument(country) && (
              <div className="border-t border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-4 space-y-3">
                <div className="rounded-lg bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/30 p-3">
                  <p className="text-xs text-amber-800 dark:text-amber-300">
                    {language === "en"
                      ? "Your bank needs your ID number to issue the payment. Only once, then you pay."
                      : "El banco pide tu número de documento para generar el pago. Solo una vez; después pagas. (Con billetera digital no se pide)."}
                  </p>
                </div>
                {(() => {
                  const di = dlocalDocumentInfo(country);
                  const es = language === "es" || !["en", "it", "pt", "fr"].includes(language as string);
                  return (
                    <div>
                      <label htmlFor="dlocal-document" className="text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1 block">
                        {es ? di.label : (language === "en" ? "ID document" : "Documento")}
                      </label>
                      <input
                        id="dlocal-document"
                        type="text"
                        inputMode="text"
                        autoComplete="off"
                        autoCapitalize="characters"
                        value={dlocalDocument}
                        onChange={(e) => setDlocalDocument(di.normalize(e.target.value))}
                        placeholder={di.placeholder}
                        className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
                      />
                      {es && <p className="mt-1 text-[11px] text-neutral-500">{di.hint}</p>}
                    </div>
                  );
                })()}
              </div>
            )}

            {(m.id === "dlocal_wallet" ? whopSession?.kind === "wallet" : m.id === "whop_addi" && whopSession?.kind === "installments") && isSelected && whopEnabled && whopSession && (
              <Suspense fallback={<div className="p-4 text-center text-xs text-neutral-500">Abriendo el pago seguro…</div>}>
                <WhopCheckoutPanel
                  checkoutConfiguration={whopSession.checkoutConfiguration}
                  orderId={whopSession.orderId}
                  email={whopSession.email}
                  phone={whopSession.phone}
                  name={whopSession.name}
                  country={whopSession.country}
                  language={language}
                  onFail={() => {
                    const kind = whopSession.kind;
                    setWhopSession(null);
                    redirectingRef.current = false;
                    if (kind === "installments") {
                      // Addi no tiene reemplazo en dLocal: se avisa y se elige otro método.
                      setSelected(null);
                      toast({ title: language === "en" ? "Addi is not available right now" : "Addi no está disponible ahora", description: language === "en" ? "Choose another payment method." : "Elige otro método de pago.", variant: "destructive" });
                      return;
                    }
                    setWhopBroken(true);
                    window.setTimeout(() => { void payDlocal("wallet"); }, 600);
                  }}
                />
              </Suspense>
            )}

            {isManualBankId(m.id) && isSelected && valid && (() => {
              const bank = MANUAL_BANKS[m.id];
              const bid = m.id;
              const amountBank = bankAmount(bank, local, Number(totalUsd));
              const sameAsShop = !local.loading && local.currency === bank.currency;
              return (
                <div className="border-t border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-4 space-y-3">
                  <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/30 rounded-xl p-4 space-y-3">
                    <p className="font-bold text-base leading-tight text-amber-800 dark:text-amber-400">{bankText("heading", language)}</p>

                    <div className="space-y-2 bg-white/60 dark:bg-black/20 p-3 rounded-lg border border-amber-100 dark:border-amber-900/20">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider font-bold text-amber-700/70 dark:text-amber-500/50">{bankText("holder", language)}</p>
                        <p className="font-bold text-sm text-neutral-900 dark:text-neutral-100">{bank.holder}</p>
                      </div>
                      {bank.fields.map((f) => (
                        <div key={f.label} className="flex justify-between items-center gap-2 pt-2 border-t border-amber-100 dark:border-amber-900/10">
                          <div className="min-w-0">
                            <p className="text-[10px] uppercase tracking-wider font-bold text-amber-700/70 dark:text-amber-500/50">{f.label}</p>
                            <p className="font-mono font-bold text-base tracking-wide text-neutral-900 dark:text-neutral-100 break-all">{f.value}</p>
                          </div>
                          {f.copy && (
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-amber-600 hover:text-amber-700 hover:bg-amber-100 shrink-0" onClick={() => copyBankValue(`${bid}-${f.label}`, f.value)} aria-label={`${bankText("copied", language)}: ${f.label}`}>
                              {copiedBank === `${bid}-${f.label}` ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                            </Button>
                          )}
                        </div>
                      ))}
                      <div className="pt-2 border-t border-amber-100 dark:border-amber-900/10">
                        <p className="text-[10px] uppercase tracking-wider font-bold text-amber-700/70 dark:text-amber-500/50">{bankText("bank", language)}</p>
                        <p className="text-xs text-neutral-700 dark:text-neutral-300">{bank.bank}</p>
                      </div>
                    </div>

                    <div className="rounded-lg bg-white/60 dark:bg-black/20 p-3 text-center border border-amber-100 dark:border-amber-900/10">
                      <p className="text-[10px] text-amber-700/70 dark:text-amber-500/50 uppercase tracking-wider font-bold">{t.amountToPay}</p>
                      <p className="text-2xl font-bold text-neutral-900 dark:text-neutral-100" data-testid="bank-amount">
                        {region.loading ? <Skeleton className="h-8 w-32 mx-auto" /> : formatCurrencyAmount(amountBank, bank.currency)}
                      </p>
                      {!sameAsShop && !local.loading && !local.isUsd && (
                        <p className="text-[11px] text-neutral-500">{bankText("shopPrice", language)}: {local.formatted}</p>
                      )}
                    </div>

                    <p className="text-xs text-amber-900/80 dark:text-amber-300/80">{bankNote(bid, language)} {bankText("exact", language)}</p>
                  </div>

                  <button data-pay-action
                    type="button"
                    onClick={() => handleManualBankPaid(bid)}
                    disabled={mpLoading === bid}
                    className="w-full bg-[#0A2540] hover:bg-[#081e33] text-white font-bold py-4 rounded-xl transition-colors shadow-lg disabled:opacity-60 max-lg:hidden"
                  >
                    {payWith(pick(language, "transferencia", "bank transfer", "virement", "bonifico", "transferência"), formatCurrencyAmount(amountBank, bank.currency))}
                  </button>
                </div>
              );
            })()}

            {m.id === "bre_b_co" && isSelected && valid && (
              <div className="border-t border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-4 space-y-3">
                <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/30 rounded-xl p-4 space-y-3">
                  <p className="font-bold text-base leading-tight text-amber-800 dark:text-amber-400">{language === "en" ? "Send it to our Bre-B key" : "Transfiere a nuestra llave Bre-B"}</p>

                  <div className="flex justify-between items-center gap-2 bg-white/60 dark:bg-black/20 p-3 rounded-lg border border-amber-100 dark:border-amber-900/20">
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-wider font-bold text-amber-700/70 dark:text-amber-500/50">{language === "en" ? "Bre-B key" : "Llave Bre-B"}</p>
                      <p className="font-mono font-bold text-lg tracking-wide text-neutral-900 dark:text-neutral-100 break-all">{BREB_KEY}</p>
                      <p className="text-xs text-neutral-600 dark:text-neutral-400">{BREB_HOLDER}</p>
                    </div>
                    <Button variant="ghost" size="icon" className="h-9 w-9 text-amber-600 hover:text-amber-700 hover:bg-amber-100 shrink-0" onClick={copyBreb} aria-label={language === "en" ? "Copy Bre-B key" : "Copiar llave Bre-B"}>
                      {copiedBreb ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    </Button>
                  </div>

                  <div className="rounded-lg bg-white/60 dark:bg-black/20 p-3 text-center border border-amber-100 dark:border-amber-900/10">
                    <p className="text-[10px] text-amber-700/70 dark:text-amber-500/50 uppercase tracking-wider font-bold">{t.amountToPay}</p>
                    <p className="text-2xl font-bold text-neutral-900 dark:text-neutral-100" data-testid="breb-amount">
                      {region.loading ? (
                        <Skeleton className="h-8 w-32 mx-auto" />
                      ) : (
                        local.loading || local.isUsd ? `USD $${totalUsd}` : local.formatted
                      )}
                    </p>
                  </div>

                  <p className="text-xs text-amber-900/80 dark:text-amber-300/80">{language === "en" ? "Send the exact amount, then tap the button below: we open WhatsApp so you can send your receipt." : "Envía el monto exacto y luego toca el botón de abajo: te abrimos WhatsApp para enviar tu comprobante."}</p>
                </div>

                <button data-pay-action
                  type="button"
                  onClick={handleBrebPaid}
                  disabled={mpLoading === "bre_b_co"}
                  className="w-full bg-[#0A2540] hover:bg-[#081e33] text-white font-bold py-4 rounded-xl transition-colors shadow-lg disabled:opacity-60 max-lg:hidden"
                >
                  {payWith("Bre-B")}
                </button>
              </div>
            )}

            {m.id === "ach_us" && isSelected && valid && (
              <div className="border-t border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-4 space-y-4">
                <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/30 rounded-xl p-4 sm:p-5 space-y-4">
                  <div className="flex items-center gap-3 text-amber-800 dark:text-amber-400">
                    <div className="w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-900/40 flex items-center justify-center shrink-0">
                      <Building2 className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="font-bold text-base leading-tight">{(language === "es" ? "Instrucciones de pago ACH / Wire" : "ACH / Wire payment instructions")}</p>
                      <p className="text-xs opacity-80">{(language === "es" ? "Transfiere desde tu cuenta bancaria de Estados Unidos" : "Transfer from your US bank account")}</p>
                    </div>
                  </div>

                  <div className="space-y-3 bg-white/50 dark:bg-black/20 p-4 rounded-lg border border-amber-100 dark:border-amber-900/20">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider font-bold text-amber-700/70 dark:text-amber-500/50">{(language === "es" ? "Titular de la cuenta" : "Account holder")}</p>
                      <p className="font-bold text-sm text-neutral-900 dark:text-neutral-100">{ACH_HOLDER}</p>
                    </div>

                    <div>
                      <p className="text-[10px] uppercase tracking-wider font-bold text-amber-700/70 dark:text-amber-500/50 pt-2 border-t border-amber-100 dark:border-amber-900/10">{(language === "es" ? "Tipo de cuenta" : "Account type")}</p>
                      <p className="font-bold text-sm text-neutral-900 dark:text-neutral-100">{ACH_ACCOUNT_TYPE}</p>
                    </div>

                    <div className="flex justify-between items-start gap-2 pt-2 border-t border-amber-100 dark:border-amber-900/10">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider font-bold text-amber-700/70 dark:text-amber-500/50">{(language === "es" ? "Número de ruta (ACH y Wire)" : "Routing number (ACH & Wire)")}</p>
                        <p className="font-mono font-bold text-base tracking-wider text-neutral-900 dark:text-neutral-100">{ACH_ROUTING}</p>
                      </div>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-amber-600 hover:text-amber-700 hover:bg-amber-100 shrink-0" onClick={() => copyAch("routing")} aria-label={(language === "es" ? "Copiar número de ruta" : "Copy routing number")}>
                        {copiedAch === "routing" ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      </Button>
                    </div>

                    <div className="flex justify-between items-start gap-2 pt-2 border-t border-amber-100 dark:border-amber-900/10">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider font-bold text-amber-700/70 dark:text-amber-500/50">{(language === "es" ? "Número de cuenta" : "Account number")}</p>
                        <p className="font-mono font-bold text-base tracking-wider text-neutral-900 dark:text-neutral-100">{ACH_ACCOUNT}</p>
                      </div>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-amber-600 hover:text-amber-700 hover:bg-amber-100 shrink-0" onClick={() => copyAch("account")} aria-label={(language === "es" ? "Copiar número de cuenta" : "Copy account number")}>
                        {copiedAch === "account" ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      </Button>
                    </div>

                    <div className="pt-2 border-t border-amber-100 dark:border-amber-900/10">
                      <p className="text-[10px] uppercase tracking-wider font-bold text-amber-700/70 dark:text-amber-500/50">{(language === "es" ? "Banco receptor" : "Receiving bank")}</p>
                      <p className="font-bold text-sm text-neutral-900 dark:text-neutral-100">{ACH_BANK}</p>
                    </div>
                  </div>

                  <div className="rounded-lg bg-white/50 dark:bg-black/20 p-3 text-center border border-amber-100 dark:border-amber-900/10">
                    <p className="text-xs text-amber-700/70 dark:text-amber-500/50 uppercase tracking-wider font-bold">{t.amountToPay}</p>
                    <p className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">USD ${totalUsd}</p>
                  </div>

                  <div className="flex items-start gap-3 bg-white/40 dark:bg-black/10 p-3 rounded-lg text-[13px] leading-relaxed text-amber-900/80 dark:text-amber-300/80">
                    <MessageCircle className="w-4 h-4 mt-0.5 shrink-0" />
                    <p>
                      <strong>{(language === "es" ? "Solo desde EE. UU.:" : "US only:")}</strong> {(language === "es" ? "esta cuenta recibe transferencias nacionales de Estados Unidos (ACH o Wire nacional). No sirve para transferencias internacionales." : "this account only receives domestic US transfers (ACH or domestic Wire). It does not work for international transfers.")}
                    </p>
                  </div>

                  <div className="flex items-start gap-3 bg-white/40 dark:bg-black/10 p-3 rounded-lg text-[13px] leading-relaxed text-amber-900/80 dark:text-amber-300/80 italic">
                    <MessageCircle className="w-4 h-4 mt-0.5 shrink-0" />
                    <p>
                      <strong>{(language === "es" ? "Importante:" : "Important:")}</strong> {(language === "es" ? "Envía tu comprobante de transferencia a " : "Send your transfer proof to ")}<span className="font-bold">hola@ilinguerelax.com</span> {(language === "es" ? "o por WhatsApp para validar tu pedido." : "or via WhatsApp to validate your order.")}
                    </p>
                  </div>
                </div>

                <button data-pay-action
                  type="button"
                  onClick={handleAchPaid}
                  disabled={mpLoading === "ach_us"}
                  className="w-full bg-[#0A2540] hover:bg-[#081e33] text-white font-bold py-4 rounded-xl transition-colors shadow-lg disabled:opacity-60 max-lg:hidden"
                >
                  {payWith(pick(language, "transferencia ACH", "ACH transfer", "virement ACH", "bonifico ACH", "transferência ACH"))}
                </button>

                <p className="text-[11px] text-center text-neutral-500 leading-relaxed">{t.yapeVerifiedBy}</p>
              </div>
            )}

            {m.id === "clabe" && isSelected && valid && (
              <div className="border-t border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-4 space-y-4">
                <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/30 rounded-xl p-4 sm:p-5 space-y-4">
                  <div className="flex items-center gap-3 text-amber-800 dark:text-amber-400">
                    <div className="w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-900/40 flex items-center justify-center shrink-0">
                      <Building2 className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="font-bold text-base leading-tight">Instrucciones de pago SPEI</p>
                      <p className="text-xs opacity-80">Transfiere desde tu app bancaria en México</p>
                    </div>
                  </div>

                  <div className="space-y-3 bg-white/50 dark:bg-black/20 p-4 rounded-lg border border-amber-100 dark:border-amber-900/20">
                    <div className="flex justify-between items-start gap-2 group">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider font-bold text-amber-700/70 dark:text-amber-500/50">Titular de la cuenta</p>
                        <p className="font-bold text-sm text-neutral-900 dark:text-neutral-100">{CLABE_HOLDER}</p>
                      </div>
                    </div>
                    
                    <div className="flex justify-between items-start gap-2 pt-2 border-t border-amber-100 dark:border-amber-900/10">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider font-bold text-amber-700/70 dark:text-amber-500/50">CLABE Interbancaria</p>
                        <p className="font-mono font-bold text-base tracking-wider text-neutral-900 dark:text-neutral-100">{CLABE_NUMBER}</p>
                      </div>
                      <Button 
                        variant="ghost" 
                        size="icon" 
                        className="h-8 w-8 text-amber-600 hover:text-amber-700 hover:bg-amber-100 shrink-0"
                        onClick={() => {
                          navigator.clipboard.writeText(CLABE_NUMBER);
                          setCopiedClabe(true);
                          toast({ title: "CLABE copiada", description: "Pégala en tu app bancaria." });
                          setTimeout(() => setCopiedClabe(false), 2000);
                        }}
                      >
                        {copiedClabe ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      </Button>
                    </div>

                    <div className="pt-2 border-t border-amber-100 dark:border-amber-900/10">
                      <p className="text-[10px] uppercase tracking-wider font-bold text-amber-700/70 dark:text-amber-500/50">{(language === "es" ? "Banco Receptor" : "Receiving Bank")}</p>
                      <p className="font-bold text-sm text-neutral-900 dark:text-neutral-100">{CLABE_BANK}</p>
                    </div>
                  </div>

                  <div className="rounded-lg bg-white/50 dark:bg-black/20 p-3 text-center border border-amber-100 dark:border-amber-900/10">
                    <p className="text-xs text-amber-700/70 dark:text-amber-500/50 uppercase tracking-wider font-bold">{t.amountToPay}</p>
                    <p className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
                      {region.loading ? (
                        <Skeleton className="h-8 w-32 mx-auto" />
                      ) : (
                        local.loading || local.isUsd ? `USD $${totalUsd}` : local.formatted
                      )}
                    </p>
                  </div>

                  <div className="flex items-start gap-3 bg-white/40 dark:bg-black/10 p-3 rounded-lg text-[13px] leading-relaxed text-amber-900/80 dark:text-amber-300/80 italic">
                    <MessageCircle className="w-4 h-4 mt-0.5 shrink-0" />
                    <p>
                      <strong>{(language === "es" ? "Importante:" : "Important:")}</strong> {(language === "es" ? "Envía tu comprobante de transferencia a " : "Send your transfer proof to ")}<span className="font-bold">hola@ilinguerelax.com</span> {(language === "es" ? "o por WhatsApp para validar tu pedido inmediatamente." : "or via WhatsApp to validate your order immediately.")}
                    </p>
                  </div>
                </div>

                <button data-pay-action
                  type="button"
                  onClick={handleClabePaid}
                  className="w-full bg-[#0A2540] hover:bg-[#081e33] text-white font-bold py-4 rounded-xl transition-colors shadow-lg max-lg:hidden"
                >
                  {payWith("SPEI")}
                </button>

                <p className="text-[11px] text-center text-neutral-500 leading-relaxed">{t.yapeVerifiedBy}</p>
              </div>
            )}




          </div>
          </React.Fragment>
        );
      })}

      {/* Estructura como Hotmart: Tus datos → Método de pago → «Agrega a tu pedido y ahorra» (sección propia, nunca dentro de una fila de pago) → botón de pagar. */}
      {!!upsellSlot && <div className="pt-3">{upsellSlot}</div>}

      {!valid && (
        <p className="text-xs text-center text-muted-foreground pt-2">
          {t.enableMethods}
        </p>
      )}

      {/* Ayuda por WhatsApp con el pedido ya escrito (referencia, producto, correo, país, monto y método). */}
      {!isFree && !isInvalidZero && (
        <div className="pt-3">
          <SupportWhatsApp language={language} country={(country || "").toUpperCase()} method={selected || undefined} amountLabel={local.formatted || undefined} />
        </div>
      )}

      {/* Tarjeta con la página segura de Stripe: su botón de pagar va AL FINAL, después de «Agrega a tu pedido y ahorra» (antes estaba dentro de la fila de tarjeta). */}
      {valid && selected === "card" && cardHostedOnly && (
        <div className="pt-3 space-y-2">
        <button
          data-pay-action
          type="button"
          disabled={hostedLoading}
          onClick={() => {
            logCheckoutAction("stripe_enlace_pago");
            void captureAbandonedCheckout("card", true);
            void payWithHostedFallback();
          }}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-md bg-emerald-600 text-base font-bold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 max-lg:hidden"
        >
          {hostedLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
          {payWith(methodShortName("card", language))}
        </button>
        <p className="text-center text-[11px] text-neutral-500 dark:text-neutral-400">
          {pick(language, "Pago seguro procesado por Stripe", "Secure payment processed by Stripe", "Paiement sécurisé traité par Stripe", "Pagamento sicuro elaborato da Stripe", "Pagamento seguro processado pela Stripe")}
        </p>
        </div>
      )}

      {/* Con tarjeta no hay botón aparte (el de pagar es el de Stripe) y sin método elegido tampoco.
          Para transferencia, efectivo, dLocal Go y Hotmart se mantiene, sin monto en USD. */}
      {/* Con el pago de Whop abierto el botón es el de Whop: se oculta este para no tener dos botones. */}
      {genericPayVisible && (
        <button
          data-pay-action
          type="button"
          onClick={handleBuyNow}
          disabled={mpLoading !== null}
          className={cn(
            "max-lg:hidden w-full mt-4 py-4 rounded-xl font-bold text-white text-base transition-colors",
            "bg-[hsl(142,72%,42%)] hover:bg-[hsl(142,72%,36%)]",
            "flex items-center justify-center gap-2",
            !valid && "cursor-pointer",
          )}
        >
          {mpLoading ? (
            <><Loader2 className="w-5 h-5 animate-spin" /> {t.redirecting}</>
          ) : (
            <><Lock className="w-4 h-4" /> {selected ? payWith(methodShortName(selected, language)) : t.buyNow}</>
          )}
        </button>
      )}

      <Dialog open={hotmartNoticeOpen} onOpenChange={setHotmartNoticeOpen}>
        <DialogContent className="max-w-sm sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {pick(language, "Pagar con Hotmart", "Pay with Hotmart", "Payer avec Hotmart", "Paga con Hotmart", "Pagar com a Hotmart")}
            </DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-base text-neutral-700 dark:text-neutral-300">
                {HOTMART_TAX_PCT[country] ? (
                  <>
                    <p className="font-semibold text-neutral-900 dark:text-neutral-100">
                      {pick(
                        language,
                        `Hotmart suma ${HOTMART_TAX_PCT[country]} % de IVA.`,
                        `Hotmart adds ${HOTMART_TAX_PCT[country]}% VAT.`,
                        `Hotmart ajoute ${HOTMART_TAX_PCT[country]} % de TVA.`,
                        `Hotmart aggiunge il ${HOTMART_TAX_PCT[country]}% di IVA.`,
                        `A Hotmart soma ${HOTMART_TAX_PCT[country]}% de IVA.`,
                      )}
                    </p>
                    <p>
                      {pick(language, "Su total sale más alto.", "Its total is higher.", "Son total est plus élevé.", "Il totale è più alto.", "O total sai mais alto.")}
                    </p>
                  </>
                ) : country === "AR" ? (
                  <>
                    <p className="font-semibold text-neutral-900 dark:text-neutral-100">
                      {pick(
                        language,
                        "Mercado Pago suma impuestos locales (IVA e IIBB): entre 20 % y 24 % extra.",
                        "Mercado Pago adds local taxes (VAT and IIBB): 20% to 24% extra.",
                        "Mercado Pago ajoute des taxes locales (TVA et IIBB) : 20 % à 24 % en plus.",
                        "Mercado Pago aggiunge imposte locali (IVA e IIBB): dal 20% al 24% in più.",
                        "O Mercado Pago soma impostos locais (IVA e IIBB): de 20% a 24% a mais.",
                      )}
                    </p>
                    <p>
                      {pick(language, "El total lo confirma Mercado Pago.", "Mercado Pago confirms the total.", "Mercado Pago confirme le total.", "Il totale lo conferma Mercado Pago.", "O total é confirmado pelo Mercado Pago.")}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-semibold text-neutral-900 dark:text-neutral-100">
                      {pick(language, "Hotmart suma los impuestos de tu país.", "Hotmart adds your country's taxes.", "Hotmart ajoute les taxes de ton pays.", "Hotmart aggiunge le imposte del tuo paese.", "A Hotmart soma os impostos do seu país.")}
                    </p>
                    <p>
                      {pick(language, "El total puede ser más alto.", "The total may be higher.", "Le total peut être plus élevé.", "Il totale può essere più alto.", "O total pode ser maior.")}
                    </p>
                  </>
                )}
                <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                  {finalPriceLabel && finalPriceLabel !== "..."
                    ? pick(language, `Aquí pagas ${finalPriceLabel}, sin impuestos extra.`, `Here you pay ${finalPriceLabel}, no extra taxes.`, `Ici tu paies ${finalPriceLabel}, sans taxes en plus.`, `Qui paghi ${finalPriceLabel}, senza imposte extra.`, `Aqui você paga ${finalPriceLabel}, sem impostos extras.`)
                    : pick(language, "Aquí no hay impuestos extra.", "Here there are no extra taxes.", "Ici il n'y a pas de taxes en plus.", "Qui non ci sono imposte extra.", "Aqui não há impostos extras.")}
                </p>
                {splitOffers(items, parentSku).extras.length > 0 && (
                  <p className="text-xs text-amber-800 dark:text-amber-300">
                    {pick(
                      language,
                      "Hotmart cobra solo el producto principal, sin las ofertas que agregaste.",
                      "Hotmart charges only the main product, without the offers you added.",
                      "Hotmart ne facture que le produit principal, sans les offres ajoutées.",
                      "Hotmart addebita solo il prodotto principale, senza le offerte aggiunte.",
                      "A Hotmart cobra só o produto principal, sem as ofertas adicionadas.",
                    )}
                  </p>
                )}
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="!flex-col gap-2 sm:space-x-0">
            <Button
              type="button"
              className="w-full"
              onClick={() => {
                setHotmartNoticeOpen(false);
                handleSelect("card");
              }}
            >
              {pick(language, "Pagar aquí (sin impuestos)", "Pay here (no taxes)", "Payer ici (sans taxes)", "Paga qui (senza imposte)", "Pagar aqui (sem impostos)")}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => {
                setHotmartNoticeOpen(false);
                void redirectToHotmart();
              }}
            >
              {pick(language, "Ir a Hotmart (con impuestos)", "Go to Hotmart (with taxes)", "Aller sur Hotmart (avec taxes)", "Vai su Hotmart (con imposte)", "Ir para a Hotmart (com impostos)")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {mpLoading === "stripe_oxxo" && (
        <div className="fixed inset-0 z-[80] flex flex-col items-center justify-center gap-3 bg-white/90 px-6 text-center backdrop-blur-sm dark:bg-neutral-950/90" role="status" aria-live="polite">
          <Loader2 className="h-9 w-9 animate-spin text-emerald-600" />
          <p className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
            {language === "en" ? "Opening Stripe's secure page…" : "Abriendo la página segura de Stripe…"}
          </p>
          <p className="text-sm text-neutral-600 dark:text-neutral-300">
            {language === "en" ? "There you enter your name, accept and see your OXXO code. Please do not close this window." : "Ahí escribes tu nombre, aceptas y ves tu código de OXXO. No cierres esta ventana."}
          </p>
          <ul className="mt-1 space-y-1 text-left text-sm text-neutral-700 dark:text-neutral-200">
            <li>{language === "en" ? "✓ Secure payment processed by Stripe" : "✓ Pago seguro procesado por Stripe"}</li>
            <li>{language === "en" ? "✓ Nothing is charged now: you pay in cash at the store" : "✓ No se cobra nada ahora: pagas en efectivo en la tienda"}</li>
            <li>{language === "en" ? "✓ No card and no ID needed" : "✓ Sin tarjeta y sin identificación"}</li>
            <li>{language === "en" ? "✓ Your access arrives by email once OXXO confirms" : "✓ Tu acceso llega a tu correo cuando OXXO confirme el pago"}</li>
          </ul>
        </div>
      )}

    </div>
  );
});

