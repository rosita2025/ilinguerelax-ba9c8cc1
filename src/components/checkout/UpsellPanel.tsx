import { useEffect, useMemo } from "react";
import { Check, Tag } from "lucide-react";
import { useCheckoutPruebaStore, itemPrice, type PruebaItem } from "@/stores/checkoutStore";
import { useI18n } from "@/i18n/I18nContext";
import { useLocalCurrency } from "@/hooks/useLocalCurrency";
import { useLocalOverrides } from "@/lib/livePrices";
import { formatCurrencyAmount } from "@/i18n";
import { useRegionTier } from "@/hooks/useRegionTier";
import { trackHotmartEvent } from "@/hooks/useMetaPixel";
import type { UpsellItem } from "@/config/checkoutCatalog";

interface Props {
  upsells: UpsellItem[];
  /** SKU of the main product. Bundle discount only applies when it's in the cart. */
  mainProductId?: string;
}

/**
 * Muestra el precio en moneda local si aplica; si no, en USD.
 * Si el item tiene un `pen` nativo (precio real en soles) y el visitante es
 * de Perú, muestra ese precio EXACTO — así el panel y el resumen del pedido
 * nunca discrepan (evita el bug del 75 vs 29.75 soles).
 */
function Price({
  usd,
  pen,
  strike = false,
  emphasis = false,
  added = false,
  prefix = "",
  sku,
}: {
  usd: number;
  pen?: number;
  strike?: boolean;
  emphasis?: boolean;
  added?: boolean;
  prefix?: string;
  sku?: string;
}) {
  const { country } = useRegionTier();
  const overrides = useLocalOverrides(sku);
  const local = useLocalCurrency(usd, (overrides as any)?.local_prices, (overrides as any)?.local_usd_prices);
  const isPeru = country === "PE";

  let label: string;
  if (isPeru && typeof pen === "number" && pen > 0) {
    label = formatCurrencyAmount(pen, "PEN");
  } else if (!local.isUsd && !local.loading) {
    label = local.formatted;
  } else {
    label = formatCurrencyAmount(usd, "USD");
  }

  if (strike) {
    return (
      <p className="text-[11px] text-muted-foreground line-through leading-none">
        {label}
      </p>
    );
  }

  return (
    <p
      className={`font-black leading-tight ${
        emphasis ? "text-base sm:text-lg" : "text-sm"
      } ${added ? "text-primary" : "text-foreground"}`}
    >
      {prefix}
      {label}
    </p>
  );
}

function SavingsBadge({ usd }: { usd: number }) {
  const local = useLocalCurrency(usd);
  const { language } = useI18n();
  const label = !local.isUsd && !local.loading ? local.formatted : `$${usd.toFixed(2)}`;
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 px-2.5 py-1 text-[11px] font-bold whitespace-nowrap">
      <Tag className="w-3 h-3" /> {pick(language, "Ahorras", "Save", "Économisez", "Risparmi", "Você economiza")} {label}
    </span>
  );
}

function SavingsInline({ usd }: { usd: number }) {
  const local = useLocalCurrency(usd);
  const { language } = useI18n();
  const label = !local.isUsd && !local.loading ? local.formatted : `$${usd.toFixed(2)}`;
  return (
    <p className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 leading-none">
      {pick(language, "Ahorras", "Save", "Économisez", "Risparmi", "Você economiza")} {label}
    </p>
  );
}

const pick = (language: string, es: string, en: string, fr: string, it: string, pt: string) =>
  language === "en" ? en : language === "fr" ? fr : language === "it" ? it : language === "pt" ? pt : es;

export function UpsellPanel({ upsells, mainProductId }: Props) {
  const items = useCheckoutPruebaStore((s) => s.items);
  const addItem = useCheckoutPruebaStore((s) => s.addItem);
  const removeItem = useCheckoutPruebaStore((s) => s.removeItem);
  const syncItem = useCheckoutPruebaStore((s) => s.syncItem);
  const { language } = useI18n();

  // Bundle discount only applies while the main product stays in the cart.
  // If the buyer removes the main product, upsells stay in the cart but are
  // charged at their normal (non-bundle) price = originalPrice when it exists.
  const mainInCart = mainProductId
    ? items.some((i) => i.id === mainProductId)
    : true;

  // El upsell parte del MISMO precio que el visitante ve en el producto (LATAM, global o tienda) y sobre ese
  // precio se aplica el descuento del upsell (ej. 17 USD − 15 % = 14,45 USD), no sobre el precio global.
  const { tier } = useRegionTier();
  const originalOf = (u: UpsellItem): number =>
    u.regionPrices
      ? itemPrice(
          { id: u.id, name: u.name, price: u.regionPrices.global, quantity: 1, image: u.image, regionPrices: u.regionPrices } as PruebaItem,
          tier,
        )
      : (u.originalPrice ?? u.price);
  const bundleOf = (u: UpsellItem): number => {
    if (!u.regionPrices) return u.price;
    const pct = u.discountPct ?? 0;
    return pct > 0 ? Math.round(originalOf(u) * (1 - pct / 100) * 100) / 100 : originalOf(u);
  };
  const effectivePrice = (u: UpsellItem) => (mainInCart ? bundleOf(u) : originalOf(u));

  // Keep any upsell already in the cart repriced to the effective price so the
  // order total reflects the bundle rule in real time (add/remove main product).
  useEffect(() => {
    upsells.forEach((u) => {
      const inCart = items.find((i) => i.id === u.id);
      if (!inCart) return;
      const target = effectivePrice(u);
      if (inCart.price !== target) {
        syncItem({
          id: u.id,
          name: u.name,
          price: target,
          pricePen: u.pricePen,
          image: u.image,
          description: u.description,
        });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainInCart, upsells, items.length]);

  const totalSavings = useMemo(() => {
    if (!mainInCart) return 0;
    return upsells.reduce((sum, u) => {
      const added = items.some((i) => i.id === u.id);
      if (added && originalOf(u) > bundleOf(u)) {
        return sum + (originalOf(u) - bundleOf(u));
      }
      return sum;
    }, 0);
  }, [upsells, items, mainInCart, tier]);

  if (!upsells?.length) return null;

  const title = pick(language, "Agrega a tu pedido y ahorra", "Add to your order and save", "Ajoutez à votre commande et économisez", "Aggiungi al tuo ordine e risparmia", "Adicione ao seu pedido e economize");
  const subtitle = pick(
    language,
    "Marca la casilla de los que quieras sumar. El total se actualiza al instante.",
    "Tick the box of the ones you want. Your total updates instantly.",
    "Cochez ceux que vous voulez ajouter. Le total se met à jour tout de suite.",
    "Spunta quelli che vuoi aggiungere. Il totale si aggiorna subito.",
    "Marque a caixa dos que quiser adicionar. O total é atualizado na hora.",
  );

  return (
    <section aria-labelledby="upsell-title" className="rounded-xl border border-border bg-card p-3 sm:p-4 space-y-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id="upsell-title" className="font-bold text-sm sm:text-base leading-tight">
            {title}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground leading-snug">{subtitle}</p>
        </div>
        {totalSavings > 0 && <SavingsBadge usd={totalSavings} />}
      </div>

      <div className="space-y-2" role="group" aria-labelledby="upsell-title">
        {upsells.map((u) => {
          const added = items.some((i) => i.id === u.id);
          const shownPrice = effectivePrice(u);
          const hasDiscount = mainInCart && originalOf(u) > bundleOf(u);
          const percentOff = hasDiscount
            ? Math.round(((originalOf(u) - bundleOf(u)) / originalOf(u)) * 100)
            : 0;

          return (
            <button
              key={u.id}
              type="button"
              role="checkbox"
              aria-checked={added}
              onClick={() => {
                if (added) {
                  removeItem(u.id);
                } else {
                  addItem({
                    id: u.id,
                    name: u.name,
                    price: shownPrice,
                    pricePen: u.pricePen,
                    image: u.image,
                    description: u.description,
                    quantity: 1,
                  });
                  // Antes no se avisaba a Facebook Ads cuando alguien
                  // agregaba un upsell — el algoritmo no tenía esa señal
                  // intermedia. Siempre en USD, como el resto del pixel.
                  // Al vivir en este componente compartido, cubre todos los
                  // productos (y los nuevos) sin tocarlos uno por uno.
                  trackHotmartEvent("AddToCart", {
                    content_name: u.name,
                    content_ids: [u.id],
                    content_type: "product",
                    value: shownPrice,
                    currency: "USD",
                    num_items: 1,
                  });
                }
              }}
              className={`w-full text-left flex items-center gap-3 rounded-lg border-2 p-2.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${
                added
                  ? "border-primary bg-primary/5"
                  : "border-border bg-background hover:border-primary/50"
              }`}
            >
              {/* Casilla: vacía = sin agregar; con ✓ = agregado. Sin íconos «+» que parezcan un botón. */}
              <span
                aria-hidden="true"
                className={`shrink-0 w-6 h-6 rounded-md border-2 flex items-center justify-center transition ${
                  added
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-muted-foreground/50 bg-background"
                }`}
              >
                {added && <Check className="w-4 h-4" strokeWidth={3} />}
              </span>

              <div className="relative shrink-0">
                <img
                  src={u.image}
                  alt=""
                  className="w-12 h-12 rounded-md object-cover bg-muted"
                  loading="lazy"
                />
                {hasDiscount && (
                  <span className="absolute -top-1.5 -right-1.5 bg-accent text-accent-foreground text-[10px] font-black leading-none px-1 py-0.5 rounded shadow">
                    -{percentOff}%
                  </span>
                )}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <p className="font-semibold text-[13px] leading-tight">
                    {u.name}
                  </p>
                  {u.badge && (
                    <span className="text-[10px] font-bold uppercase tracking-wide bg-accent/15 text-accent px-1.5 py-0.5 rounded">
                      {u.badge}
                    </span>
                  )}
                </div>
                <p
                  className={`mt-0.5 text-[11px] font-semibold ${
                    added ? "text-primary" : "text-muted-foreground"
                  }`}
                >
                  {added
                    ? pick(language, "✓ Agregado a tu pedido", "✓ Added to your order", "✓ Ajouté à votre commande", "✓ Aggiunto al tuo ordine", "✓ Adicionado ao seu pedido")
                    : pick(language, "Agregar a mi pedido", "Add to my order", "Ajouter à ma commande", "Aggiungi al mio ordine", "Adicionar ao meu pedido")}
                </p>
              </div>

              <div className="text-right shrink-0">
                {hasDiscount && <Price usd={originalOf(u)} strike sku={u.id} />}
                <Price usd={shownPrice} pen={u.pricePen} emphasis added={added} prefix="+" sku={u.id} />
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
