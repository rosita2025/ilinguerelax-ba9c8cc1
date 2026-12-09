/**
 * Etiquetas de «qué método pulsó / con cuál pagó» para /admin/checkout-abuse («Visitantes del checkout»).
 * Antes todo lo de Stripe salía como «Stripe» (tarjeta, OXXO, Klarna…), lo que confundía: ahora cada método tiene su nombre real
 * (Tarjeta, OXXO, Transferencia, Efectivo, Yape, SPEI…). La clave viene de `captureAbandonedCheckout(método)` (p. ej. `card`, `stripe_oxxo`,
 * `dlocal_transfer`, `yape`, `clabe`).
 */
export type MethodTag = { label: string; className: string };

const BLUE = "bg-blue-500/10 text-blue-700 border-blue-500/30";
const TEAL = "bg-teal-500/10 text-teal-700 border-teal-500/30";
const INDIGO = "bg-indigo-500/10 text-indigo-700 border-indigo-500/30";

// El orden importa: lo más específico primero (p. ej. «stripe_oxxo» debe ser OXXO y no «Stripe»).
export const METHOD_TAGS: Array<[RegExp, MethodTag]> = [
  [/oxxo/, { label: "OXXO", className: "bg-red-500/10 text-red-700 border-red-500/30" }],
  [/hotmart/, { label: "Hotmart", className: "bg-orange-500/10 text-orange-700 border-orange-500/30" }],
  [/binance/, { label: "Binance", className: "bg-yellow-500/10 text-yellow-700 border-yellow-500/30" }],
  [/yape|plin/, { label: "Yape / Plin", className: "bg-purple-500/10 text-purple-700 border-purple-500/30" }],
  [/paypal/, { label: "PayPal", className: "bg-sky-500/10 text-sky-700 border-sky-500/30" }],
  [/clabe|spei/, { label: "SPEI", className: "bg-emerald-500/10 text-emerald-700 border-emerald-500/30" }],
  [/ach_us|ach.*wire/, { label: "ACH / Wire", className: BLUE }],
  [/bre[-_]?b/, { label: "Bre-B", className: BLUE }],
  [/sepa_eu/, { label: "Transferencia SEPA", className: BLUE }],
  [/gbp_uk/, { label: "Transferencia Reino Unido", className: BLUE }],
  [/cad_ca/, { label: "Transferencia Canadá", className: BLUE }],
  [/cny_cn/, { label: "SWIFT China", className: BLUE }],
  [/whop_?addi|addi/, { label: "Addi (cuotas)", className: TEAL }],
  [/whop/, { label: "Whop (billetera)", className: TEAL }],
  [/dlocal_?transfer|dlocal_?bank/, { label: "Transferencia (dLocal Go)", className: TEAL }],
  [/dlocal_?cash|dlocal_?ticket/, { label: "Efectivo (dLocal Go)", className: TEAL }],
  [/dlocal_?wallet|dlocal_?mercadopago/, { label: "Billetera (dLocal Go)", className: TEAL }],
  [/dlocal_?card|dlocal_?smartfields/, { label: "Tarjeta (dLocal Go)", className: TEAL }],
  [/dlocal/, { label: "dLocal Go", className: TEAL }],
  [/mercadopago/, { label: "Mercado Pago", className: BLUE }],
  [/^transfer$|bank_transfer/, { label: "Transferencia (Mercado Pago)", className: BLUE }],
  [/^cash$|pagoefectivo/, { label: "Efectivo (Mercado Pago)", className: BLUE }],
  // Tarjeta por Stripe (la que sale por defecto): «card», «stripe_card» o solo «stripe».
  [/^(card|stripe|stripe_card)$/, { label: "Tarjeta", className: INDIGO }],
  // Otros métodos de Stripe (Link, Apple/Google Pay, Klarna, Cash App, Bizum, iDEAL…).
  [/stripe|card|link|apple|google|klarna|ach|cashapp|bizum|ideal|satispay|mbway|crypto/, { label: "Stripe (otro método)", className: INDIGO }],
];

export const methodTagFor = (m?: string | null): MethodTag | null => {
  const k = (m || "").toLowerCase();
  if (!k || k === "not_selected") return null;
  const hit = METHOD_TAGS.find(([re]) => re.test(k));
  return hit ? hit[1] : { label: k, className: "bg-muted text-foreground border-border" };
};

/** Nombre de la pasarela con la que se pagó (viene de los pagos confirmados). */
export const paidLabel = (p?: { provider: string; method: string } | null): MethodTag | null => {
  if (!p) return null;
  const text = `${p.provider} ${p.method}`;
  if (/oxxo/.test(text)) return methodTagFor("oxxo");
  if (/yape|plin/.test(text)) return methodTagFor("yape");
  if (/binance/.test(text)) return methodTagFor("binance");
  if (/spei|clabe/.test(text)) return methodTagFor("clabe");
  if (/ach_us|ach.*wire/.test(text)) return methodTagFor("ach_us");
  if (/bre[-_]?b/.test(text)) return methodTagFor("bre_b_co");
  if (/sepa_eu|gbp_uk|cad_ca|cny_cn/.test(text)) return methodTagFor(text.match(/sepa_eu|gbp_uk|cad_ca|cny_cn/)![0]);
  if (/shopify/.test(text)) return { label: "Shopify", className: "bg-lime-500/10 text-lime-700 border-lime-500/30" };
  if (/manual|transfer/.test(text)) return { label: "Transferencia manual", className: "bg-slate-500/10 text-slate-700 border-slate-500/30" };
  // Stripe con tarjeta (o sin método guardado): «Tarjeta», no solo «Stripe».
  if (/^stripe$/i.test(p.provider) && /^(card|link|apple|google|)/i.test(p.method || "")) return methodTagFor("card");
  return methodTagFor(p.provider) ?? methodTagFor(p.method);
};
